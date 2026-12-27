"""Preparación de datos para el modelo de cupos.

Lee el historial de lecturas del SIA, el horario publicado y el pensum
(constante PENSUM de js/01-nucleo.js) y arma:

  · la serie de cupos de cada grupo en el tiempo,
  · la apertura de inscripciones (detectada en los datos, no fijada a mano),
  · el progreso global p(t) de la inscripción (0 al abrir, 1 al terminar),
  · una tabla con las variables de cada grupo (materia, profesor, semestre,
    horario, cupo…).

Todo el código trabaja con la hora de Bogotá.

Dónde están los datos
  · historial/ y horarios.csv: el semestre EN CURSO (lo que el bot lee ahora).
  · semestres/<PERIODO>/historial/ y semestres/<PERIODO>/horarios.csv: los
    semestres ya cerrados (cerrar_semestre.py). Se entrena con estos: el
    historial de un semestre solo tiene sentido junto a la oferta de ESE
    semestre, no con la que esté publicada hoy.
"""
from __future__ import annotations

import glob
import os
import re
import unicodedata
from dataclasses import dataclass

import numpy as np
import pandas as pd

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SEMESTRES = os.path.join(RAIZ, "semestres")
ZONA = "America/Bogota"
DIAS = ["LUNES", "MARTES", "MIÉRCOLES", "JUEVES", "VIERNES", "SÁBADO"]


def _sin_tildes(s: str) -> str:
    s = unicodedata.normalize("NFKD", str(s))
    return "".join(c for c in s if not unicodedata.combining(c))


def normalizar_nombre(s: str) -> str:
    """«JOSÉ SEBASTIÁN Naranjo» y «Jose Sebastian NARANJO» → la misma clave."""
    s = _sin_tildes(s).upper()
    s = re.sub(r"[^A-Z ]", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def codigo_base(c: str) -> str:
    """«1000004-B» → «1000004» (el sufijo marca la sede, no la materia)."""
    return str(c).split("-")[0].strip()


def num_grupo(g: str) -> int:
    m = re.match(r"\((\d+)\)", str(g))
    return int(m.group(1)) if m else -1


# ---------------------------------------------------------------- semestres
def semestres_archivados() -> list[str]:
    """Semestres cerrados con historial ('2026-2', '2027-1'…), en orden."""
    return sorted(os.path.basename(os.path.dirname(c))
                  for c in glob.glob(os.path.join(SEMESTRES, "[0-9][0-9][0-9][0-9]-[12]", "historial"))
                  if os.path.isdir(c))


def semestre_entrenamiento(periodo: str | None = None) -> str:
    """El semestre con que se entrena: el pedido o, si no, el último cerrado."""
    archivados = semestres_archivados()
    if periodo:
        if periodo not in archivados:
            raise FileNotFoundError(f"No hay semestres/{periodo}/historial (archivados: {archivados or 'ninguno'})")
        return periodo
    if not archivados:
        raise FileNotFoundError("No hay semestres archivados: corre primero cerrar_semestre.py")
    return archivados[-1]


def carpeta_semestre(periodo: str) -> str:
    return os.path.join(SEMESTRES, periodo)


# ---------------------------------------------------------------- historial
def cargar_historial(carpeta: str | None = None, periodo: str | None = None) -> pd.DataFrame:
    """Una fila por (lectura, grupo) con los cupos del grupo en esa lectura.

    Sin argumentos lee el semestre en curso (historial/); con periodo, el de
    ese semestre archivado.

    Un grupo puede tener varias filas por lectura (clase + taller + laboratorio);
    manda el componente con menos cupos, que es el que limita la inscripción.
    """
    if carpeta is None:
        carpeta = (os.path.join(carpeta_semestre(periodo), "historial") if periodo
                   else os.path.join(RAIZ, "historial"))
    archivos = sorted(glob.glob(os.path.join(carpeta, "*.csv")))
    if not archivos:
        raise FileNotFoundError(f"No hay CSV en {carpeta}")
    df = pd.concat((pd.read_csv(f, dtype=str) for f in archivos), ignore_index=True)
    df["t"] = pd.to_datetime(df["ts_lectura"], utc=True).dt.tz_convert(ZONA)
    df["cupos"] = pd.to_numeric(df["cupos_disponibles"], errors="coerce")
    df = df.dropna(subset=["cupos"])
    df["codigo"] = df["codigo"].map(codigo_base)
    df["g"] = df["grupo"].map(num_grupo)
    df = df[df["g"] >= 0]
    df["clave"] = df["codigo"] + "|" + df["g"].astype(str)
    # Todas las filas de una misma lectura comparten la hora de inicio de la
    # lectura: así la rejilla de tiempo tiene un punto por lectura y no uno
    # por cada segundo en que se raspó una materia.
    df["t"] = df.groupby("run_id")["t"].transform("min")
    out = (df.groupby(["run_id", "clave"], as_index=False)
             .agg(t=("t", "first"), cupos=("cupos", "min"), codigo=("codigo", "first"), g=("g", "first")))
    return out.sort_values("t").reset_index(drop=True)


@dataclass
class Calendario:
    apertura: pd.Timestamp          # primera lectura con caída fuerte de cupos
    fin: pd.Timestamp               # fin de la ventana principal de inscripción
    rejilla: pd.DatetimeIndex       # instantes de lectura completos dentro de la ventana
    p: pd.Series                    # progreso global p(t) en la rejilla (0 → 1)
    horas: pd.Series                # horas desde la apertura para cada instante


def matriz_cupos(h: pd.DataFrame) -> pd.DataFrame:
    """Tabla tiempo × grupo con los cupos, rellenando hacia adelante los huecos
    de lecturas parciales (una lectura que no alcanzó a leer un grupo no
    significa que el grupo cambió)."""
    m = h.pivot_table(index="t", columns="clave", values="cupos", aggfunc="min").sort_index()
    return m.ffill()


def detectar_calendario(h: pd.DataFrame, horas_ventana: float = 72.0,
                        umbral: float = 0.01) -> tuple[Calendario, pd.DataFrame]:
    """Encuentra la apertura (el primer instante en que la suma de cupos de los
    grupos que se leen siempre cae más de `umbral` frente a las 48 h previas)
    y calcula el progreso global p(t) dentro de la ventana."""
    m = matriz_cupos(h)
    # grupos con cobertura casi completa en todo el periodo
    cobertura = m.notna().mean()
    comunes = cobertura[cobertura >= 0.6].index
    tot = m[comunes].sum(axis=1, min_count=int(len(comunes) * 0.95)).dropna()
    base = tot.rolling("48h").max()
    caida = (base - tot) / base
    apertura = caida[caida > umbral].index.min()
    if pd.isna(apertura):
        raise ValueError("No se detectó la apertura de inscripciones")
    # la caída se nota en la primera lectura posterior: la apertura real fue
    # entre esa lectura y la anterior; tomamos la anterior como origen.
    previas = tot.index[tot.index < apertura]
    t0 = previas.max() if len(previas) else apertura
    fin = t0 + pd.Timedelta(hours=horas_ventana)
    ventana = m.loc[(m.index >= t0) & (m.index <= fin)]
    tv = tot.loc[(tot.index >= t0) & (tot.index <= fin)]
    consumido = tv.iloc[0] - tv
    p = (consumido / consumido.iloc[-1]).clip(0, 1)
    p = p.cummax()  # el progreso no retrocede aunque se liberen cupos
    horas = pd.Series((p.index - t0).total_seconds() / 3600.0, index=p.index)
    return Calendario(t0, fin, p.index, p, horas), m


# ---------------------------------------------------------------- variables
def cargar_pensum(ruta: str | None = None) -> pd.DataFrame:
    """Extrae la constante PENSUM de js/01-nucleo.js (semestre, créditos,
    componente y prerrequisitos de cada materia)."""
    ruta = ruta or os.path.join(RAIZ, "js", "01-nucleo.js")
    txt = open(ruta, encoding="utf-8").read()
    ini = txt.index("const PENSUM = {")
    fin = txt.index("\n};", ini)
    filas = []
    for m in re.finditer(r'"(\d+)":\{([^}]*)\}', txt[ini:fin]):
        cod, cuerpo = m.group(1), m.group(2)
        sem = re.search(r"sem:(\d+)", cuerpo)
        cr = re.search(r"cr:(\d+)", cuerpo)
        comp = re.search(r'comp:"(\w)"', cuerpo)
        req = re.findall(r'"(\d{7})"', cuerpo.split("req:")[1]) if "req:" in cuerpo else []
        filas.append({"codigo": cod, "sem_plan": int(sem.group(1)) if sem else np.nan,
                      "comp": comp.group(1) if comp else "?", "n_req": len(set(req)),
                      "req": sorted(set(req)), "opt": "opt:true" in cuerpo})
    p = pd.DataFrame(filas).drop_duplicates("codigo")
    # cuántas materias del plan piden esta como prerrequisito
    desbloquea: dict[str, int] = {}
    for reqs in p["req"]:
        for r in reqs:
            desbloquea[r] = desbloquea.get(r, 0) + 1
    p["desbloquea"] = p["codigo"].map(desbloquea).fillna(0).astype(int)
    return p.drop(columns=["req"])


def _minutos(hhmm: str) -> float:
    try:
        h, m = str(hhmm).split(":")[:2]
        return int(h) * 60 + int(m)
    except Exception:
        return np.nan


def variables_grupo(ruta_horarios: str | None = None, periodo: str | None = None) -> pd.DataFrame:
    """Una fila por grupo del plan con las variables que describen su oferta.
    Sin argumentos, la oferta publicada hoy; con periodo, la de ese semestre
    archivado."""
    if ruta_horarios is None:
        ruta_horarios = os.path.join(carpeta_semestre(periodo) if periodo else RAIZ, "horarios.csv")
    s = pd.read_csv(ruta_horarios, dtype=str, encoding="utf-8-sig")
    s["codigo"] = s["codigo_asignatura"].map(codigo_base)
    s["g"] = s["grupo"].map(num_grupo)
    s["clave"] = s["codigo"] + "|" + s["g"].astype(str)
    s["ini"] = s["hora_inicio"].map(_minutos)
    s["fin"] = s["hora_fin"].map(_minutos)
    s["dur"] = (s["fin"] - s["ini"]) / 60.0

    def resumir(d: pd.DataFrame) -> pd.Series:
        dias = sorted(set(d["dia"].dropna()) & set(DIAS), key=DIAS.index)
        profes = set()
        for p in d["profesores"].dropna():
            for x in re.split(r"[;,/]| y ", p):
                x = normalizar_nombre(x)
                if x and x not in {"NO INFORMADO", "AMBIGUA", "NA"}:
                    profes.add(x)
        ini = d["ini"].min()
        return pd.Series({
            "codigo": d["codigo"].iloc[0],
            "asignatura": d["asignatura"].iloc[0],
            "tipologia": d["tipologia"].iloc[0],
            "creditos": pd.to_numeric(d["creditos"].iloc[0], errors="coerce"),
            "profesor": sorted(profes)[0] if profes else "SIN DOCENTE",
            "n_profesores": len(profes),
            "profesores": "; ".join(sorted(profes)),
            "n_dias": len(dias),
            "dias": "-".join(d[:2] for d in dias),
            "sabado": int("SÁBADO" in dias),
            "hora_ini": ini / 60.0 if pd.notna(ini) else np.nan,
            "hora_fin": d["fin"].max() / 60.0 if d["fin"].notna().any() else np.nan,
            "horas_semana": d.drop_duplicates(["dia", "ini"])["dur"].sum(),
            "temprano": int(pd.notna(ini) and ini <= 7 * 60),
            "tarde": int(d["fin"].max() >= 18 * 60) if d["fin"].notna().any() else 0,
            "n_actividades": d["actividad"].nunique(),
            "edificio": str(d["edificio"].dropna().iloc[0]).split(" - ")[0] if d["edificio"].notna().any() else "?",
        })

    g = s.groupby("clave").apply(resumir, include_groups=False).reset_index()
    # oferta de la materia: cuántos grupos tiene (competencia entre grupos)
    g["grupos_materia"] = g.groupby("codigo")["clave"].transform("count")
    return g
