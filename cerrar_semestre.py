"""
Cierra un semestre: archiva sus datos en semestres/<PERIODO>/ y deja el repo
listo para el siguiente.

    python cerrar_semestre.py 2026-2 --simular   # muestra qué haría, sin tocar nada
    python cerrar_semestre.py 2026-2             # lo hace
    python cerrar_semestre.py 2027-1 --hasta 2027-06-30
        # solo archiva hasta ese día (si el bucle ya empezó a leer el siguiente)

Qué hace
  · MUEVE   historial/AAAA-MM-DD.csv → semestres/P/historial/
  · MUEVE   textos/run-*.jsonl.gz    → semestres/P/textos/
  · MUEVE   las filas de runs.csv    → semestres/P/runs.csv
            (runs.csv queda con la cabecera, listo para el semestre nuevo)
  · COPIA   la oferta publicada: horarios, grupos y catálogo, del plan y de
            libre elección (los originales siguen sirviendo a la página
            hasta que el SIA publique la oferta nueva y el bot la reescriba)
  · COPIA   lo que publicaba prediccion/ al cerrar (lo que mostraba la página;
            cada JSON dice en "periodo" con qué semestre se entrenó)
  · ESCRIBE meta.json, manifiesto.sha256 y LEEME.md
  · VACÍA   series.json y series_libre.json si historial/ quedó vacío (si no,
            la página mezclaría el semestre cerrado con el nuevo)
  · AVANZA  PERIODO_BASE en js/puros.js al semestre siguiente

Nada se borra. Cada archivo movido o copiado se compara por sha256 antes y
después; si algo no cuadra, el script se detiene. Para comprobarlo después:

    cd semestres/2026-2 && sha256sum -c manifiesto.sha256

Los modelos de prediccion/ entrenan con el ÚLTIMO semestre archivado (ver
prediccion/datos.py → semestre_entrenamiento()), así que tras cerrar un
semestre basta con volver a correrlos (ver semestres/README.md).
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import re
import shutil
import sys
from datetime import datetime
from pathlib import Path

import historial

RAIZ = Path(__file__).resolve().parent
SEMESTRES = RAIZ / "semestres"
TEXTOS = RAIZ / "textos"
RUNS = RAIZ / "runs.csv"
PUROS = RAIZ / "js" / "puros.js"

# Lo que describe la oferta del semestre. Se copia: la página lo sigue usando.
OFERTA = ["horarios.csv", "grupos.csv", "catalogo.json",
          "horarios_libre.csv", "grupos_libre.csv", "catalogo_libre.json"]
# Resultados de los modelos entrenados con este semestre.
PREDICCION = ["prediccion/indice.json", "prediccion/inferencias.json",
              "prediccion/evaluacion.json", "prediccion/validacion_indice.json"]

RE_PERIODO = re.compile(r"^(\d{4})-([12])$")
RE_BASE = re.compile(r"const PERIODO_BASE = \{ year: (\d{4}), sem: ([12]) \};"
                     r"(\s*)// semestre actual: \d{4}-[12]")


def periodo_siguiente(p: str) -> str:
    y, s = map(int, RE_PERIODO.match(p).groups())
    return f"{y}-2" if s == 1 else f"{y + 1}-1"


def larga(ruta: Path) -> Path:
    r"""En Windows, la ruta con prefijo \\?\ para saltarse el tope de 260
    caracteres (semestres/2026-2/textos/run-gh-….jsonl.gz lo pasa en cuanto
    el repo vive en una carpeta algo profunda). En Linux/Mac, la misma ruta."""
    if os.name != "nt":
        return ruta
    s = str(ruta.resolve())
    return ruta if s.startswith("\\\\?\\") else Path("\\\\?\\" + s)


def sha256(ruta: Path) -> str:
    h = hashlib.sha256()
    with open(larga(ruta), "rb") as f:
        for bloque in iter(lambda: f.read(1 << 20), b""):
            h.update(bloque)
    return h.hexdigest()


def dia_bogota(ts: str) -> str:
    try:
        return datetime.fromisoformat(ts).astimezone(historial.TZ_BOGOTA).date().isoformat()
    except (ValueError, TypeError):
        return ""


class Archivador:
    """Lleva la cuenta de lo movido y copiado para el manifiesto, y de lo
    movido para poder devolverlo a su sitio si algo falla a mitad."""

    def __init__(self, destino: Path, simular: bool):
        self.destino = destino
        self.simular = simular
        self.manifiesto: dict[str, str] = {}
        self.movidos: list[tuple[Path, Path]] = []

    def deshacer(self):
        """Devuelve cada archivo movido a su sitio y borra lo creado."""
        for src, dst in reversed(self.movidos):
            if larga(dst).exists() and not larga(src).exists():
                larga(src.parent).mkdir(parents=True, exist_ok=True)
                shutil.move(str(larga(dst)), str(larga(src)))
        if larga(self.destino).exists():
            shutil.rmtree(larga(self.destino))

    def _registrar(self, dst: Path, firma: str):
        self.manifiesto[dst.relative_to(self.destino).as_posix()] = firma

    def mover(self, src: Path, dst: Path):
        if self.simular:
            return
        antes = sha256(src)
        larga(dst.parent).mkdir(parents=True, exist_ok=True)
        if larga(dst).exists():
            raise RuntimeError(f"{dst} ya existe; no lo piso.")
        shutil.move(str(larga(src)), str(larga(dst)))
        self.movidos.append((src, dst))
        despues = sha256(dst)
        if antes != despues:
            raise RuntimeError(f"{dst} cambió al moverlo (sha256 distinto).")
        self._registrar(dst, despues)

    def copiar(self, src: Path, dst: Path):
        if self.simular:
            return
        larga(dst.parent).mkdir(parents=True, exist_ok=True)
        shutil.copy2(larga(src), larga(dst))
        antes, despues = sha256(src), sha256(dst)
        if antes != despues:
            raise RuntimeError(f"{dst} no quedó idéntico a {src}.")
        self._registrar(dst, despues)

    def escribir(self, dst: Path, texto: str):
        if self.simular:
            return
        larga(dst.parent).mkdir(parents=True, exist_ok=True)
        larga(dst).write_text(texto, encoding="utf-8", newline="\n")
        self._registrar(dst, sha256(dst))


# ------------------------------------------------------------------ runs.csv
def partir_runs(hasta: str | None) -> tuple[str, list[list[str]], list[list[str]], list[str]]:
    """(cabecera cruda, filas a archivar, filas que se quedan, campos)."""
    if not RUNS.exists():
        return "", [], [], []
    texto = RUNS.read_text(encoding="utf-8-sig")
    filas = list(csv.reader(texto.splitlines()))
    if not filas:
        return "", [], [], []
    campos, cuerpo = filas[0], filas[1:]
    if hasta is None:
        return texto.splitlines()[0], cuerpo, [], campos
    i_ts = campos.index("ts_inicio")
    archivar = [f for f in cuerpo if len(f) > i_ts and dia_bogota(f[i_ts]) and dia_bogota(f[i_ts]) <= hasta]
    quedan = [f for f in cuerpo if f not in archivar]
    return texto.splitlines()[0], archivar, quedan, campos


def escribir_runs(ruta: Path, campos: list[str], filas: list[list[str]]):
    # Mismo formato que escribe sia_scraper.py: UTF-8 con BOM. Saltos LF, que
    # es lo que deja .gitattributes en el árbol de trabajo.
    with open(ruta, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(campos)
        w.writerows(filas)


# ------------------------------------------------------------------ resumen
def resumir_historial(rutas: list[Path]) -> dict:
    filas, corridas, grupos, codigos = 0, set(), set(), set()
    primera = ultima = ""
    for ruta in rutas:
        with open(ruta, encoding="utf-8-sig", newline="") as f:
            for r in csv.DictReader(f):
                filas += 1
                corridas.add(r.get("run_id", ""))
                grupos.add(f"{r.get('codigo')}|{r.get('grupo')}")
                codigos.add(r.get("codigo"))
                ts = r.get("ts_lectura") or ""
                if ts and (not primera or ts < primera):
                    primera = ts
                if ts and ts > ultima:
                    ultima = ts
    return {"primer_dia": rutas[0].stem, "ultimo_dia": rutas[-1].stem, "dias": len(rutas),
            "filas": filas, "corridas": len(corridas - {""}), "grupos": len(grupos),
            "asignaturas": len(codigos - {None, ""}), "primera_lectura": primera,
            "ultima_lectura": ultima}


def entrenamiento_de(ruta: Path) -> dict:
    """«periodo» y «generado» de un JSON de prediccion/ (None si no los trae:
    los anteriores a semestres/ no anotaban el periodo)."""
    try:
        d = json.loads(larga(ruta).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"periodo": None, "generado": None}
    return {"periodo": d.get("periodo"), "generado": d.get("generado")}


def apertura_inferida() -> str | None:
    ruta = RAIZ / "prediccion" / "inferencias.json"
    try:
        return json.loads(ruta.read_text(encoding="utf-8"))["base"]["apertura"]
    except (OSError, KeyError, ValueError):
        return None


def leeme(periodo: str, meta: dict) -> str:
    h = meta["lecturas"]
    ap = meta["inscripcion"].get("apertura") or "no detectada"
    return f"""# Semestre {periodo}

Datos archivados el {meta['cerrado'][:10]} con `python cerrar_semestre.py {periodo}`.
**No los edites a mano**: son la base de entrenamiento de los modelos de
`prediccion/` y su integridad se puede comprobar con

    sha256sum -c manifiesto.sha256

## Qué hay

| Archivo | Qué es |
|---|---|
| `historial/AAAA-MM-DD.csv` | Lecturas de cupos del SIA, un archivo por día (hora de Bogotá). {h['dias']} días, del {h['primer_dia']} al {h['ultimo_dia']}: {h['filas']:,} filas, {h['corridas']} corridas, {h['grupos']} grupos de {h['asignaturas']} asignaturas. |
| `runs.csv` | Una fila por corrida del bot: si leyó todo, qué falló, cuántas páginas. Se cruza con `historial/` por `run_id`. |
| `textos/run-*.jsonl.gz` | Texto crudo de las páginas del SIA. Los usa `tests/test_parser.py` como pruebas de regresión del parser. |
| `horarios.csv`, `grupos.csv`, `catalogo.json` | La oferta del plan tal como quedó publicada al cerrar el semestre. Los modelos cruzan el historial con estos horarios (profesor, franja, edificio…). |
| `*_libre.*` | Lo mismo para las electivas de libre elección. |
| `prediccion/` | Lo que publicaba `prediccion/` al cerrar el semestre (índice por docente, inferencias, validaciones): lo que veía la gente en la página. Cada JSON dice en `periodo` con qué semestre se entrenó (resumido en `meta.json`); los modelos de este semestre completo se rehacen con los comandos de abajo. |
| `meta.json` | Resumen en máquina de todo lo anterior. |

Apertura de inscripciones detectada en los datos: {ap}.

## Cómo se usa

Los scripts de `prediccion/` entrenan por defecto con el **último** semestre
archivado. Para fijar otro:

    python prediccion/inferencias.py --entrenar {periodo}
    python prediccion/indice_docentes.py --entrenar {periodo}

Para compactar estas lecturas en un `series.json` (el formato que lee la
página) dentro de esta carpeta, desde la raíz del repo:

    python -c "import historial, sia_scraper as s; historial.CARPETA = historial.carpeta_semestre('{periodo}'); s.OUTPUT_SERIES = historial.SEMESTRES / '{periodo}' / 'series.json'; s.generar_series_json()"
"""


# ------------------------------------------------------------------ puros.js
def avanzar_periodo_base(periodo: str, simular: bool) -> str:
    if not PUROS.exists():
        return "js/puros.js no existe; no se tocó PERIODO_BASE"
    txt = PUROS.read_text(encoding="utf-8")
    m = RE_BASE.search(txt)
    if not m:
        return "no encontré PERIODO_BASE en js/puros.js: actualízalo a mano"
    actual = f"{m.group(1)}-{m.group(2)}"
    if actual != periodo:
        return f"PERIODO_BASE ya es {actual}; no se tocó"
    sig = periodo_siguiente(periodo)
    y, s = sig.split("-")
    nuevo = f"const PERIODO_BASE = {{ year: {y}, sem: {s} }};{m.group(3)}// semestre actual: {sig}"
    if not simular:
        PUROS.write_text(txt[:m.start()] + nuevo + txt[m.end():], encoding="utf-8", newline="\n")
    return f"PERIODO_BASE: {actual} → {sig}"


# ------------------------------------------------------------------ main
def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("periodo", help="semestre que se cierra, p. ej. 2026-2")
    ap.add_argument("--hasta", help="último día (AAAA-MM-DD) que pertenece a este semestre")
    ap.add_argument("--simular", action="store_true", help="solo muestra qué haría")
    a = ap.parse_args()

    if not RE_PERIODO.match(a.periodo):
        sys.exit("✗ El periodo va como AAAA-1 o AAAA-2, p. ej. 2026-2")
    if a.hasta and not re.match(r"^\d{4}-\d{2}-\d{2}$", a.hasta):
        sys.exit("✗ --hasta va como AAAA-MM-DD")

    destino = SEMESTRES / a.periodo
    if (destino / "historial").exists() and any((destino / "historial").glob("*.csv")):
        sys.exit(f"✗ {destino.relative_to(RAIZ)} ya tiene historial: ese semestre ya se cerró.")

    dias = [r for r in historial.particiones() if not a.hasta or r.stem <= a.hasta]
    if not dias:
        sys.exit("✗ No hay historial que archivar (historial/ está vacío o --hasta es anterior a todo).")

    cabecera, runs_archivar, runs_quedan, campos = partir_runs(a.hasta)
    ids = {f[0] for f in runs_archivar if f}
    textos = sorted(TEXTOS.glob("run-*.jsonl.gz")) if TEXTOS.is_dir() else []
    if a.hasta:
        textos = [t for t in textos if t.name[len("run-"):-len(".jsonl.gz")] in ids]
    oferta = [RAIZ / n for n in OFERTA if (RAIZ / n).exists()]
    pred = [RAIZ / n for n in PREDICCION if (RAIZ / n).exists()]

    pre = "[simulación] " if a.simular else ""
    print(f"{pre}Cerrando {a.periodo} → {destino.relative_to(RAIZ).as_posix()}/")
    print(f"  historial: {len(dias)} días ({dias[0].stem} a {dias[-1].stem}), se mueven")
    print(f"  textos:    {len(textos)} archivos, se mueven")
    print(f"  runs.csv:  {len(runs_archivar)} corridas se archivan, {len(runs_quedan)} se quedan")
    print(f"  oferta:    {', '.join(p.name for p in oferta)} (copia)")
    print(f"  modelos:   {', '.join(p.name for p in pred)} (copia)")

    resumen = resumir_historial(dias)   # antes de mover: se lee de su sitio
    arch = Archivador(destino, a.simular)
    runs_original = RUNS.read_bytes() if RUNS.exists() else None
    try:
        archivar(a, destino, arch, dias, textos, oferta, pred, cabecera, campos,
                 runs_archivar, runs_quedan, resumen)
    except BaseException as e:
        if a.simular:
            raise
        print(f"\n✗ Falló: {e}\n  Devolviendo todo a su sitio…")
        arch.deshacer()
        if runs_original is not None:
            RUNS.write_bytes(runs_original)
        sys.exit("  Listo: el repo quedó como estaba. Corrige el problema y vuelve a correrlo.")

    print(f"  {vaciar_series(a.simular)}")
    print(f"  {avanzar_periodo_base(a.periodo, a.simular)}")
    if a.simular:
        print("\nNada cambió. Quita --simular para hacerlo.")
        return
    print(f"\n✓ {a.periodo} archivado: {resumen['filas']:,} lecturas en {len(dias)} días, "
          f"{len(arch.manifiesto)} archivos verificados por sha256.")
    print("Siguientes pasos (ver semestres/README.md):")
    print("  1. python prediccion/indice_docentes.py && python prediccion/inferencias.py")
    print("  2. git add -A historial textos runs.csv series_libre.json semestres js/puros.js prediccion && git commit")


SERIES = ["series.json", "series_libre.json"]


def vaciar_series(simular: bool) -> str:
    """series.json y series_libre.json salen del historial del semestre en curso.
    Si quedaron con lo del semestre cerrado, la página lo mezclaría con el nuevo
    (series_libre.json está en git y se fusiona con series.json al traer las
    electivas). Si historial/ quedó vacío se dejan vacíos pero válidos, igual
    que los escribe sia_scraper.generar_series_json(); si quedaron días del
    semestre siguiente (--hasta), el bot los regenera en su próxima corrida."""
    if historial.particiones():
        return "series:    quedan días del semestre siguiente; el bot las regenera"
    existentes = [n for n in SERIES if (RAIZ / n).exists()]
    if simular:
        return f"series:    {', '.join(existentes) or 'ninguna'} quedarían vacías"
    vacia = json.dumps({"version": 1, "unidad_t": "epoch_min",
                        "generado": datetime.now(historial.TZ_BOGOTA).isoformat(timespec="seconds"),
                        "n_snapshots": 0, "t_ini": None, "t_fin": None, "series": {}},
                       ensure_ascii=False, separators=(",", ":"))
    for n in existentes:
        (RAIZ / n).write_text(vacia, encoding="utf-8")
    return f"series:    {', '.join(existentes) or 'ninguna'} vaciadas (se llenan con las lecturas nuevas)"


def archivar(a, destino, arch, dias, textos, oferta, pred, cabecera, campos,
             runs_archivar, runs_quedan, resumen):
    for r in dias:
        arch.mover(r, destino / "historial" / r.name)
    for t in textos:
        arch.mover(t, destino / "textos" / t.name)
    if cabecera:
        if not a.simular:
            dst = destino / "runs.csv"
            larga(dst.parent).mkdir(parents=True, exist_ok=True)
            if not a.hasta:
                arch.mover(RUNS, dst)
            else:
                escribir_runs(larga(dst), campos, runs_archivar)
                arch._registrar(dst, sha256(dst))
            escribir_runs(RUNS, campos, runs_quedan)
    for p in oferta:
        arch.copiar(p, destino / p.name)
    for p in pred:
        arch.copiar(p, destino / "prediccion" / p.name)

    meta = {
        "periodo": a.periodo,
        "siguiente": periodo_siguiente(a.periodo),
        "cerrado": datetime.now(historial.TZ_BOGOTA).isoformat(timespec="seconds"),
        "lecturas": resumen,
        "inscripcion": {"apertura": apertura_inferida(),
                        "fuente": "prediccion/inferencias.json (detectada en los datos)"},
        "corridas_runs_csv": len(runs_archivar),
        "archivos": {"historial": len(dias), "textos": len(textos),
                     "oferta": [p.name for p in oferta],
                     "prediccion": [p.name for p in pred]},
        # Con qué semestre se entrenó cada resultado publicado: durante un
        # semestre la página muestra modelos entrenados con el anterior.
        "prediccion_publicada": {p.name: entrenamiento_de(p) for p in pred},
    }
    arch.escribir(destino / "meta.json", json.dumps(meta, ensure_ascii=False, indent=1) + "\n")
    arch.escribir(destino / "LEEME.md", leeme(a.periodo, meta))
    if not a.simular:
        lineas = [f"{h}  {ruta}" for ruta, h in sorted(arch.manifiesto.items())]
        larga(destino / "manifiesto.sha256").write_text("\n".join(lineas) + "\n",
                                                        encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
