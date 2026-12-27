"""Cierre de semestre (cerrar_semestre.py) y lectura de semestres archivados.

Todo corre sobre un repo de mentira en una carpeta temporal: nunca toca los
datos reales.
"""
import csv
import gzip
import hashlib
import json
import sys
import types
from pathlib import Path

import pytest

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))

import cerrar_semestre as cs  # noqa: E402
import historial  # noqa: E402

CABECERA_RUNS = "run_id,ts_inicio,ts_fin,planes,shard,n_esperadas,n_leidas,n_fallidas,codigos_fallidos,completo,n_paginas,intentos_listado"
BASE_JS = 'const PERIODO_BASE = { year: 2026, sem: 2 };   // semestre actual: 2026-2\n'


def _dia(carpeta: Path, dia: str, run_id: str, filas=3):
    carpeta.mkdir(parents=True, exist_ok=True)
    with open(carpeta / f"{dia}.csv", "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(historial.CAMPOS)
        for i in range(filas):
            w.writerow([run_id, f"{dia}T10:0{i}:00-05:00", f"20159{i}", "CLASE", "(1) Grupo 1", "X", str(10 - i), str(i)])


def _sha_arbol(raiz: Path) -> dict:
    return {p.relative_to(raiz).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in sorted(raiz.rglob("*")) if p.is_file()}


@pytest.fixture
def repo(tmp_path, monkeypatch):
    """Repo mínimo: dos días de 2026-2, uno de 2027-1, textos, runs.csv,
    oferta, resultados de predicción y js/puros.js."""
    _dia(tmp_path / "historial", "2026-08-24", "gh-1")
    _dia(tmp_path / "historial", "2026-08-25", "gh-1")
    _dia(tmp_path / "historial", "2027-01-20", "gh-2")
    (tmp_path / "textos").mkdir()
    for rid in ("gh-1", "gh-2"):
        with gzip.open(tmp_path / "textos" / f"run-{rid}.jsonl.gz", "wt", encoding="utf-8") as f:
            f.write(json.dumps({"codigo": "1", "texto": rid}) + "\n")
    (tmp_path / "runs.csv").write_text(
        "\ufeff" + CABECERA_RUNS + "\n"
        "gh-1,2026-08-24T10:00:00-05:00,,,1/1,1,1,0,,1,1,1\n"
        "gh-2,2027-01-20T10:00:00-05:00,,,1/1,1,1,0,,1,1,1\n", encoding="utf-8", newline="")
    for n in cs.OFERTA:
        (tmp_path / n).write_text(f"oferta {n}\n", encoding="utf-8")
    (tmp_path / "prediccion").mkdir()
    (tmp_path / "prediccion" / "inferencias.json").write_text(
        json.dumps({"base": {"apertura": "2026-08-24T06:52:24-05:00"}}), encoding="utf-8")
    (tmp_path / "prediccion" / "indice.json").write_text("{}", encoding="utf-8")
    (tmp_path / "js").mkdir()
    (tmp_path / "js" / "puros.js").write_text(BASE_JS, encoding="utf-8")
    for n in ("series.json", "series_libre.json"):   # derivados del semestre que se cierra
        (tmp_path / n).write_text('{"version":1,"series":{"1|g":{"t0":1,"c0":5}}}', encoding="utf-8")

    monkeypatch.setattr(cs, "RAIZ", tmp_path)
    monkeypatch.setattr(cs, "SEMESTRES", tmp_path / "semestres")
    monkeypatch.setattr(cs, "TEXTOS", tmp_path / "textos")
    monkeypatch.setattr(cs, "RUNS", tmp_path / "runs.csv")
    monkeypatch.setattr(cs, "PUROS", tmp_path / "js" / "puros.js")
    monkeypatch.setattr(historial, "CARPETA", tmp_path / "historial")
    monkeypatch.setattr(historial, "SEMESTRES", tmp_path / "semestres")
    return tmp_path


def _correr(monkeypatch, *args):
    monkeypatch.setattr(sys, "argv", ["cerrar_semestre.py", *args])
    cs.main()


def test_periodo_siguiente():
    assert cs.periodo_siguiente("2026-2") == "2027-1"
    assert cs.periodo_siguiente("2027-1") == "2027-2"


def test_simular_no_toca_nada(repo, monkeypatch):
    antes = _sha_arbol(repo)
    _correr(monkeypatch, "2026-2", "--simular")
    assert _sha_arbol(repo) == antes


def test_cierre_con_hasta_separa_los_semestres(repo, monkeypatch):
    originales = {n: (repo / "historial" / n).read_bytes() for n in ("2026-08-24.csv", "2026-08-25.csv")}
    _correr(monkeypatch, "2026-2", "--hasta", "2026-12-31")
    dst = repo / "semestres" / "2026-2"

    # historial: lo de 2026-2 se movió intacto; lo de 2027 se quedó
    assert sorted(p.name for p in (dst / "historial").iterdir()) == ["2026-08-24.csv", "2026-08-25.csv"]
    for n, b in originales.items():
        assert (dst / "historial" / n).read_bytes() == b
    assert [p.name for p in historial.particiones()] == ["2027-01-20.csv"]
    assert historial.semestres_archivados() == ["2026-2"]
    assert len(historial.particiones("2026-2")) == 2

    # textos y runs.csv: por corrida
    assert [p.name for p in (dst / "textos").iterdir()] == ["run-gh-1.jsonl.gz"]
    assert [p.name for p in (repo / "textos").iterdir()] == ["run-gh-2.jsonl.gz"]
    vivo = (repo / "runs.csv").read_text(encoding="utf-8")
    assert vivo.startswith("\ufeff" + CABECERA_RUNS) and "gh-2" in vivo and "gh-1" not in vivo
    archivado = (dst / "runs.csv").read_text(encoding="utf-8-sig")
    assert "gh-1" in archivado and "gh-2" not in archivado

    # oferta y modelos copiados (los originales siguen ahí)
    for n in cs.OFERTA:
        assert (dst / n).read_text(encoding="utf-8") == (repo / n).read_text(encoding="utf-8")
    assert (dst / "prediccion" / "inferencias.json").exists()

    # meta, manifiesto verificable y PERIODO_BASE avanzado
    meta = json.loads((dst / "meta.json").read_text(encoding="utf-8"))
    assert meta["lecturas"]["dias"] == 2 and meta["lecturas"]["filas"] == 6
    assert meta["inscripcion"]["apertura"].startswith("2026-08-24")
    for linea in (dst / "manifiesto.sha256").read_text(encoding="utf-8").splitlines():
        h, ruta = linea.split("  ", 1)
        assert hashlib.sha256((dst / ruta).read_bytes()).hexdigest() == h
    assert "year: 2027, sem: 1" in (repo / "js" / "puros.js").read_text(encoding="utf-8")
    # quedó un día de 2027-1 en historial/: las series no se tocan (el bot las regenera)
    assert json.loads((repo / "series_libre.json").read_text(encoding="utf-8"))["series"]


def test_sin_historial_las_series_quedan_vacias(repo, monkeypatch):
    """Si no, la página mezclaría el semestre cerrado con el nuevo:
    series_libre.json está en git y se fusiona con series.json."""
    _correr(monkeypatch, "2026-2")
    assert historial.particiones() == []
    for n in ("series.json", "series_libre.json"):
        d = json.loads((repo / n).read_text(encoding="utf-8"))
        assert d["series"] == {} and d["n_snapshots"] == 0 and d["version"] == 1


def test_no_cierra_dos_veces(repo, monkeypatch):
    _correr(monkeypatch, "2026-2", "--hasta", "2026-12-31")
    with pytest.raises(SystemExit):
        _correr(monkeypatch, "2026-2")


def test_si_algo_falla_deja_todo_como_estaba(repo, monkeypatch):
    antes = _sha_arbol(repo)
    choque = repo / "semestres" / "2026-2" / "textos" / "run-gh-1.jsonl.gz"
    choque.parent.mkdir(parents=True)
    choque.write_text("ya estaba", encoding="utf-8")
    with pytest.raises(SystemExit):
        _correr(monkeypatch, "2026-2", "--hasta", "2026-12-31")
    assert not (repo / "semestres" / "2026-2").exists()
    assert _sha_arbol(repo) == antes


def test_drive_no_devuelve_corridas_archivadas(repo, monkeypatch, tmp_path):
    """bajar_drive.quitar_corridas_archivadas, sin las librerías de Google."""
    for m in ("google", "google.oauth2", "google.oauth2.service_account", "googleapiclient",
              "googleapiclient.discovery", "googleapiclient.errors", "googleapiclient.http"):
        monkeypatch.setitem(sys.modules, m, types.SimpleNamespace(
            service_account=None, build=None, HttpError=Exception, MediaIoBaseDownload=None))
    import importlib
    bd = importlib.import_module("bajar_drive")
    monkeypatch.setattr(bd, "CARPETA_SCRIPT", repo)
    _correr(monkeypatch, "2026-2", "--hasta", "2026-12-31")

    bajado = tmp_path / "runs_drive.csv"   # lo que traería Drive: viejas + nuevas
    bajado.write_text("\ufeff" + CABECERA_RUNS + "\n"
                      "gh-1,2026-08-24T10:00:00-05:00,,,1/1,1,1,0,,1,1,1\n"
                      "gh-3,2027-01-21T10:00:00-05:00,,,1/1,1,1,0,,1,1,1\n", encoding="utf-8")
    bd.quitar_corridas_archivadas(bajado)
    txt = bajado.read_text(encoding="utf-8")
    assert txt.startswith("\ufeff" + CABECERA_RUNS) and "gh-3" in txt and "gh-1" not in txt
