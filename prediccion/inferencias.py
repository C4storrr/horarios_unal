"""Inferencias sobre la oferta y la demanda de cupos (además del índice por
docente). Lee el historial de cupos y la oferta (horarios.csv,
horarios_libre.csv) del último semestre cerrado en semestres/, la malla
(PENSUM en js/01-nucleo.js) y escribe prediccion/inferencias.json, que la
planilla muestra en Tendencias, el catálogo, el generador y la malla.

Qué calcula:
  fantasmas     grupos que no perdieron ni un cupo en la inscripción mientras
                sus hermanos de la misma materia se llenaban (casi siempre son
                grupos reservados para otro plan o para admisión especial).
  materias      para cada materia (del plan y de libre elección): qué parte de
                su cupo se tomó a mitad de la inscripción y cuándo se agotó.
  cuellos       materias del plan que se agotan rápido Y abren muchas otras en
                la malla (contando las que abren indirectamente).
  franjas       cuánto más (o menos) se llenan los grupos según su día y hora,
                comparando solo grupos de la misma materia y del mismo tamaño.
  cohortes      inscritos promedio por materia disciplinar de cada semestre del
                plan (una estimación de cuánta gente cursa cada nivel).
  liberaciones  cupos que reaparecieron después de la inscripción, por semana y
                por materia, sin contar los ajustes masivos.
  cita          lo necesario para que la página calcule la probabilidad de que
                un grupo todavía tenga cupo a la hora de tu cita: la curva
                prevista de cada grupo, el calendario de la inscripción y una
                calibración logística validada fuera de muestra.

Uso:
  python prediccion/inferencias.py              # → prediccion/inferencias.json
  python prediccion/inferencias.py --informe    # además imprime resúmenes
  python prediccion/inferencias.py --desde 2027-01-15
        # cupos de los grupos del semestre nuevo: los de la última lectura
        # desde esa fecha (antes de que abra su inscripción)
  python prediccion/inferencias.py --entrenar 2026-2
        # fija el semestre archivado del que se aprende (por defecto, el último)
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import unicodedata

import numpy as np
import pandas as pd

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from datos import (RAIZ, cargar_historial, carpeta_semestre, codigo_base,  # noqa: E402
                   detectar_calendario, num_grupo, semestre_entrenamiento)
from indice_docentes import blup, reml  # noqa: E402
from modelo_cupos import (PJ, ModeloCupos, cupo_inicial, dataset_entrenamiento,  # noqa: E402
                          filtrar_fechas, logit, preparar_variables)
from datos import variables_grupo  # noqa: E402

AQUI = os.path.dirname(os.path.abspath(__file__))
LLENO = 0.95          # una materia está «agotada» cuando se tomó el 95 % de su cupo
DIAS = ["LUNES", "MARTES", "MIERCOLES", "JUEVES", "VIERNES", "SABADO"]
FRANJAS = [(0, 8, "6–8"), (8, 10, "8–10"), (10, 12, "10–12"), (12, 15, "12–15"),
           (15, 17, "15–17"), (17, 24, "17–22")]


def _sin_tildes(t):
    return "".join(c for c in unicodedata.normalize("NFD", str(t)) if unicodedata.category(c) != "Mn").upper().strip()


def _min(hhmm):
    try:
        h, m = str(hhmm).split(":")[:2]
        return int(h) * 60 + int(m)
    except Exception:
        return np.nan


# ------------------------------------------------------------------ oferta
def oferta(periodo=None):
    """Una fila por sesión de cada grupo (plan y libre) con nombre y tipo.
    Sin periodo, la oferta publicada hoy; con periodo, la archivada."""
    base = carpeta_semestre(periodo) if periodo else RAIZ
    filas = []
    for archivo, tipo in [("horarios.csv", "plan"), ("horarios_libre.csv", "libre")]:
        s = pd.read_csv(os.path.join(base, archivo), dtype=str, encoding="utf-8-sig")
        s["codigo"] = s["codigo_asignatura"].map(codigo_base)
        s["g"] = s["grupo"].map(num_grupo)
        s = s[s["g"] >= 0]
        s["clave"] = s["codigo"] + "|" + s["g"].astype(str)
        s["tipo"] = tipo
        filas.append(s)
    s = pd.concat(filas, ignore_index=True)
    # una materia que aparece en ambos archivos cuenta como del plan
    tipo_cod = s.groupby("codigo")["tipo"].agg(lambda t: "plan" if "plan" in set(t) else "libre")
    s["tipo"] = s["codigo"].map(tipo_cod)
    s["dia_n"] = s["dia"].map(_sin_tildes)
    s["ini"] = s["hora_inicio"].map(_min)
    return s


def pensum():
    """PENSUM de js/01-nucleo.js: semestre, componente y prerrequisitos."""
    txt = open(os.path.join(RAIZ, "js", "01-nucleo.js"), encoding="utf-8").read()
    ini = txt.index("const PENSUM = {")
    fin = txt.index("\n};", ini)
    out = {}
    for m in re.finditer(r'"(\d+)":\{([^}]*)\}', txt[ini:fin]):
        cod, cuerpo = m.group(1), m.group(2)
        sem = re.search(r"sem:(\d+)", cuerpo)
        comp = re.search(r'comp:"(\w)"', cuerpo)
        nom = re.search(r'nom:"([^"]*)"', cuerpo)
        req = re.findall(r'"(\d{7})"', cuerpo.split("req:")[1]) if "req:" in cuerpo else []
        out[cod] = {"nom": nom.group(1) if nom else None, "sem": int(sem.group(1)) if sem else None,
                    "comp": comp.group(1) if comp else "?", "req": sorted(set(req))}
    return out


def descendientes(pen):
    """Cuántas materias del plan quedan bloqueadas (directa o indirectamente)
    si no se aprueba cada una."""
    hijos = {c: set() for c in pen}
    for c, d in pen.items():
        for r in d["req"]:
            hijos.setdefault(r, set()).add(c)
    memo = {}

    def todos(c, pila=()):
        if c in memo:
            return memo[c]
        s = set()
        for h in hijos.get(c, ()):
            if h in pila:
                continue
            s |= {h} | todos(h, pila + (c,))
        memo[c] = s
        return s
    return {c: len(todos(c)) for c in pen}


# --------------------------------------------------------------- llenado
def llenado(m, cal):
    """Cupo al abrir y fracción tomada en la ventana, por grupo."""
    cap = cupo_inicial(m, cal.apertura)
    cap = cap[cap >= 1]
    win = m.loc[cal.rejilla, [c for c in cap.index if c in m.columns]].ffill()
    win = win.loc[:, win.notna().all()]
    C = cap[win.columns].values
    F = np.clip((C[None, :] - win.values) / C[None, :], 0, 1)
    return cap[win.columns], pd.DataFrame(F, index=win.index, columns=win.columns)


def grupos_fantasma(cap, F):
    """Grupos sin ni una inscripción en la ventana mientras sus hermanos de la
    misma materia (con cupo) se llenaron al menos a la mitad en promedio."""
    fin = F.iloc[-1]
    cod = pd.Series([c.split("|")[0] for c in F.columns], index=F.columns)
    out = {}
    for c in F.columns:
        if fin[c] >= 0.02:
            continue
        hermanos = [k for k in F.columns[cod == cod[c]] if k != c]
        if hermanos and fin[hermanos].mean() >= 0.5:
            out[c] = {"cap": int(cap[c]), "hermanos_llenos": round(float(fin[hermanos].mean()), 2)}
    return out


def por_materia(cap, F, cal, fantasmas, nombres, tipos, pen, desc):
    vivos = [c for c in F.columns if c not in fantasmas]
    cod = pd.Series([c.split("|")[0] for c in vivos], index=vivos)
    P = cal.p.values
    H = cal.horas.values
    i50 = int(np.argmax(P >= 0.5))
    out = {}
    for c, ks in cod.groupby(cod).groups.items():
        ks = list(ks)
        ct = cap[ks].sum()
        tomada = (F[ks].values * cap[ks].values[None, :]).sum(1) / ct
        ag = np.flatnonzero(tomada >= LLENO)
        out[c] = {
            "nombre": nombres.get(c, c), "tipo": tipos.get(c, "plan"),
            "sem": (pen.get(c) or {}).get("sem"), "desbloquea": desc.get(c, 0),
            "grupos": len(ks), "cap": int(ct),
            "f50": round(float(tomada[i50]), 3), "f_final": round(float(tomada[-1]), 3),
            "h_agotada": round(float(H[ag[0]]), 1) if len(ag) else None,
            "p_agotada": round(float(P[ag[0]]), 3) if len(ag) else None,
        }
    return out


def cuellos(mats, minimo_f50=0.6, minimo_desc=2):
    """Escasez (parte tomada a mitad de la inscripción) por lo que bloquea."""
    filas = []
    for c, d in mats.items():
        if d["tipo"] != "plan" or d["sem"] is None or d["desbloquea"] < minimo_desc or d["f50"] < minimo_f50:
            continue
        filas.append({"codigo": c, "nombre": d["nombre"], "sem": d["sem"], "desbloquea": d["desbloquea"],
                      "f50": d["f50"], "h_agotada": d["h_agotada"],
                      "puntaje": round(float(d["f50"] * np.log2(1 + d["desbloquea"])), 3)})
    return sorted(filas, key=lambda r: -r["puntaje"])


def franjas(cap, F, cal, fantasmas, ses, pen):
    """Efecto de cada día × franja en la parte tomada a mitad de la
    inscripción, con materia y tamaño fijos. Un grupo con clases en varios
    días reparte su peso entre sus celdas (como los docentes compartidos)."""
    P = cal.p.values
    i50 = int(np.argmax(P >= 0.5))
    plan = set(ses.loc[ses["tipo"] == "plan", "clave"])
    ks = [c for c in F.columns if c in plan and c not in fantasmas]
    y = F[ks].iloc[i50].values
    cod = pd.Series([c.split("|")[0] for c in ks])
    tot_mat = pd.Series(cap[ks].values).groupby(cod.values).transform("sum").values
    num = np.column_stack([np.log(cap[ks].values), cap[ks].values / tot_mat])
    num = (num - num.mean(0)) / num.std(0)
    X = np.column_stack([pd.get_dummies(cod, dtype=float).values, num])
    q, r = np.linalg.qr(X)
    X = X[:, np.abs(np.diag(r)) > 1e-8 * np.abs(np.diag(r)).max()]
    celdas = [(d, f[2]) for d in DIAS for f in FRANJAS]
    pos = {c: j for j, c in enumerate(celdas)}
    Z = np.zeros((len(ks), len(celdas)))
    s = ses[ses["clave"].isin(ks)]
    for i, k in enumerate(ks):
        cs = []
        for _, row in s[s["clave"] == k].iterrows():
            if row["dia_n"] not in DIAS or np.isnan(row["ini"]):
                continue
            hh = row["ini"] / 60
            f = next((f[2] for f in FRANJAS if f[0] <= hh < f[1]), None)
            if f:
                cs.append((row["dia_n"], f))
        cs = sorted(set(cs))
        for c in cs:
            Z[i, pos[c]] = 1 / len(cs)
    usa = Z.sum(0) > 0
    Zu = Z[:, usa]
    lam, s2 = reml(y, X, Zu)
    u, se = blup(y, X, Zu, lam, s2)
    n = (Z > 0).sum(0)
    res, j = [], 0
    for k, c in enumerate(celdas):
        if usa[k]:
            res.append({"dia": c[0], "franja": c[1], "efecto": round(100 * float(u[j]), 1),
                        "ee": round(100 * float(se[j]), 1), "n": int(n[k])})
            j += 1
    return {"dias": DIAS, "franjas": [f[2] for f in FRANJAS], "celdas": res,
            "nota": "puntos porcentuales de cupo tomado a mitad de la inscripción frente a la "
                    "misma materia en otras franjas", "icc": round(1 / (1 + lam), 3)}


def cohortes(mats, pen):
    """Inscritos promedio por materia disciplinar de cada semestre del plan
    (cupo tomado durante la inscripción). Si la materia se agotó, el número
    es un mínimo: hubo más demanda de la que cupo."""
    filas = {}
    for c, d in mats.items():
        p = pen.get(c)
        # Solo disciplinares (componente C): las de fundamentación (cálculo,
        # física, álgebra…) las toman todas las ingenierías y no dicen nada del
        # tamaño de las cohortes de Civil.
        if d["tipo"] != "plan" or not p or p["sem"] in (None, 0) or p["comp"] != "C":
            continue
        r = filas.setdefault(p["sem"], {"sem": p["sem"], "materias": 0, "suma": 0.0, "agotadas": 0})
        r["materias"] += 1
        r["suma"] += d["f_final"] * d["cap"]
        r["agotadas"] += d["f_final"] >= LLENO
    out = []
    for s in sorted(filas):
        r = filas[s]
        out.append({"sem": s, "materias": r["materias"], "inscritos": int(round(r["suma"] / r["materias"])),
                    "agotadas": int(r["agotadas"])})
    return out


def liberaciones(m, cal, nombres, tipos, umbral_masivo=0.15):
    """Cupos que reaparecen después de la ventana principal. Una lectura en la
    que suben a la vez muchos grupos (más del 15 % de los que se leen) se
    trata como ajuste masivo y se reporta aparte."""
    post = m.loc[m.index > cal.fin].ffill()
    d = post.diff().iloc[1:]
    sube = (d > 0).sum(1)
    leidos = post.notna().sum(1).iloc[1:]
    masivo = sube > umbral_masivo * leidos
    inc = d.clip(lower=0).loc[~masivo]
    semana = ((inc.index - cal.apertura).days // 7) + 1
    por_sem = inc.sum(1).groupby(semana).sum()
    cod = pd.Series([c.split("|")[0] for c in inc.columns], index=inc.columns)
    por_mat = inc.T.groupby(cod).sum().T
    eventos = (inc > 0).T.groupby(cod).sum().T.sum(0)
    tot = por_mat.sum(0)
    top = tot[tot > 0].sort_values(ascending=False)
    lect = pd.Series(post.index[1:]).diff().dt.total_seconds().div(3600)
    return {
        "por_semana": [{"semana": int(s), "cupos": int(v)} for s, v in por_sem.items()],
        "masivos": [{"fecha": t.isoformat(), "grupos": int(sube[t])} for t in sube.index[masivo]],
        "materias": [{"codigo": c, "nombre": nombres.get(c, c), "tipo": tipos.get(c, "plan"),
                      "cupos": int(v), "eventos": int(eventos[c])} for c, v in top.head(40).items()],
        "horas_entre_lecturas_mediana": round(float(lect.median()), 1),
        "nota": "Después de la inscripción las lecturas son espaciadas, así que se reporta por "
                "semana y no por hora del día.",
    }


# -------------------------------------------------------- probabilidad de cupo
def calibrar_cita(seed=0, periodo=None):
    """Curvas previas fuera de muestra (5 partes) de los grupos del plan y una
    regresión logística que convierte «llenado previsto» y «tamaño» en la
    probabilidad de que el grupo siga con cupo. Se valida con grupos que la
    calibración no vio."""
    from sklearn.linear_model import LogisticRegression
    from sklearn.metrics import brier_score_loss, roc_auc_score
    from sklearn.model_selection import KFold
    V, Y, _, cal = dataset_entrenamiento(periodo=periodo)
    oof = np.zeros_like(Y)
    for tr, te in KFold(5, shuffle=True, random_state=seed).split(V):
        oof[te] = ModeloCupos().fit(V.iloc[tr], Y[tr]).predict(V.iloc[te])
    C = V["cap"].values.astype(float)

    def rasgos(prev, cap):
        a = logit(np.clip(prev, 0.01, 0.99))
        b = logit(np.clip((cap - 0.5) / cap, 0.5, 0.995))
        return np.column_stack([b - a, b])
    Xg = [rasgos(oof[i], np.full(len(PJ), C[i])) for i in range(len(V))]
    yg = [(Y[i] * C[i] < C[i] - 0.5).astype(int) for i in range(len(V))]
    # Validación: 5 particiones al azar de los GRUPOS (la calibración nunca ve
    # los grupos con que se evalúa); se juntan las predicciones de prueba.
    pT, yT, pBase = [], [], []
    for k in range(5):
        orden = np.random.default_rng(seed + k).permutation(len(V))
        A, B = orden[: len(V) // 2], orden[len(V) // 2:]
        XA, yA = np.vstack([Xg[i] for i in A]), np.concatenate([yg[i] for i in A])
        XB, yB = np.vstack([Xg[i] for i in B]), np.concatenate([yg[i] for i in B])
        pT.append(LogisticRegression(C=10.0).fit(XA, yA).predict_proba(XB)[:, 1])
        yT.append(yB); pBase.append(np.full(len(yB), yA.mean()))
    pB, yB, base = np.concatenate(pT), np.concatenate(yT), np.concatenate(pBase)
    bins = np.linspace(0, 1, 11)
    fiab = []
    for lo, hi in zip(bins[:-1], bins[1:]):
        s = (pB >= lo) & (pB < hi if hi < 1 else pB <= hi)
        if s.sum() >= 30:
            fiab.append({"prevista": round(float(pB[s].mean()), 3), "real": round(float(yB[s].mean()), 3),
                         "n": int(s.sum())})
    ece = sum(f["n"] * abs(f["prevista"] - f["real"]) for f in fiab) / sum(f["n"] for f in fiab)
    valid = {"brier": round(float(brier_score_loss(yB, pB)), 4),
             "brier_sin_modelo": round(float(brier_score_loss(yB, base)), 4),
             "auc": round(float(roc_auc_score(yB, pB)), 3), "error_calibracion": round(float(ece), 3),
             "fiabilidad": fiab, "n": int(len(yB)), "particiones": 5}
    lr = LogisticRegression(C=10.0).fit(np.vstack(Xg), np.concatenate(yg))
    oof_df = pd.DataFrame(oof, index=V.index)
    return {"coef": [round(float(x), 5) for x in lr.coef_[0]], "intercepto": round(float(lr.intercept_[0]), 5)}, \
        valid, oof_df, cal


def curvas_cita(desde, oof, cal, periodo=None):
    """Curva prevista de cada grupo del plan publicado. Para los grupos con
    historial en el semestre de entrenamiento se usa su curva fuera de muestra
    (no la que «ya vio» su resultado).

    Con `desde`, los grupos y cupos son los del semestre en curso (historial/
    y horarios.csv). Sin él es una demostración con los grupos del semestre de
    entrenamiento, que es lo que la página anuncia mientras no hay oferta nueva."""
    V, Y, _, _ = dataset_entrenamiento(periodo=periodo)
    modelo = ModeloCupos().fit(V, Y)
    if desde:
        ha = filtrar_fechas(cargar_historial(), desde, None)
        ma = ha.pivot_table(index="t", columns="clave", values="cupos", aggfunc="min").sort_index().ffill()
        cap = ma.iloc[-1] if len(ma) else pd.Series(dtype=float)
    else:
        _, m = detectar_calendario(cargar_historial(periodo=semestre_entrenamiento(periodo)))
        cap = cupo_inicial(m, cal.apertura)
    Vn = preparar_variables(variables_grupo(periodo=None if desde else semestre_entrenamiento(periodo)), cap)
    Vn = Vn[Vn["cap"] >= 1]
    prev = modelo.predict(Vn)
    out = {}
    for i, k in enumerate(Vn.index):
        c = oof.loc[k].values if (not desde and k in oof.index) else prev[i]
        out[k] = {"cap": int(Vn.at[k, "cap"]), "previa": np.round(c, 3).tolist()}
    return out


# ------------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--desde", default=None, help="inicio de las lecturas del semestre a predecir")
    ap.add_argument("--entrenar", default=None, help="semestre archivado del que se aprende (por defecto, el último)")
    ap.add_argument("--salida", default=os.path.join(AQUI, "inferencias.json"))
    ap.add_argument("--informe", action="store_true")
    a = ap.parse_args()

    periodo = semestre_entrenamiento(a.entrenar)
    h = cargar_historial(periodo=periodo)
    cal, m = detectar_calendario(h)
    ses = oferta(periodo)
    nombres = ses.groupby("codigo")["asignatura"].first().to_dict()
    pen0 = pensum()
    for c, d in pen0.items():          # materias que no están en la oferta actual
        if c not in nombres and d.get("nom"):
            nombres[c] = d["nom"]
    tipos = ses.groupby("codigo")["tipo"].first().to_dict()
    pen = pensum()
    desc = descendientes(pen)

    cap, F = llenado(m, cal)
    fant = grupos_fantasma(cap, F)
    mats = por_materia(cap, F, cal, fant, nombres, tipos, pen, desc)
    cue = cuellos(mats)
    fr = franjas(cap, F, cal, fant, ses, pen)
    coh = cohortes(mats, pen)
    lib = liberaciones(m, cal, nombres, tipos)
    calib, valid, oof, cal2 = calibrar_cita(periodo=periodo)
    curvas = curvas_cita(a.desde, oof, cal2, periodo)
    p0 = pd.Series(cal.p.values, index=np.round(cal.horas.values, 2))
    p0 = p0[~p0.index.duplicated()]

    doc = {
        "v": 1, "periodo": periodo, "generado": pd.Timestamp.now(tz="America/Bogota").isoformat(),
        "base": {"apertura": cal.apertura.isoformat(), "ventana_h": 72, "lleno": LLENO},
        "fantasmas": fant, "materias": mats, "cuellos": cue, "franjas": fr,
        "cohortes": coh, "liberaciones": lib,
        "cita": {"pj": PJ.tolist(), "calendario": {"h": p0.index.tolist(), "p": p0.round(4).tolist()},
                 "calibracion": calib, "validacion": valid, "grupos": curvas,
                 "demo": a.desde is None},
    }
    with open(a.salida, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    print(f"→ {a.salida} ({os.path.getsize(a.salida) / 1024:.0f} KB)")
    if a.informe:
        print(f"Fantasmas: {len(fant)} · materias: {len(mats)} · cuellos: {len(cue)}")
        for r in cue[:8]:
            print("  cuello", r)
        print("Franjas ICC", fr["icc"])
        for c in sorted(fr["celdas"], key=lambda r: r["efecto"])[:4] + sorted(fr["celdas"], key=lambda r: -r["efecto"])[:4]:
            print("  ", c)
        print("Cohortes", coh)
        print("Liberaciones por semana", lib["por_semana"], "masivos", len(lib["masivos"]))
        print("Calibración", valid)


if __name__ == "__main__":
    main()
