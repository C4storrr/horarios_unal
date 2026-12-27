"""Predicción de la curva de cupos de cada grupo en la inscripción del próximo
semestre, con actualización en tiempo real.

Idea
----
1. Reloj común. Cada inscripción tiene su propio calendario (citas por franjas,
   pausas en la noche, dos o tres días). En vez de medir el tiempo en horas,
   cada lectura se ubica en el *progreso global* p ∈ [0, 1]: qué fracción de
   todos los cupos que se van a tomar ya se tomó. Así un grupo «se llena a
   p = 0,2» significa lo mismo aunque el calendario cambie.

2. Curva previa (antes de abrir). Para cada grupo se predice qué fracción de su
   cupo estará ocupada en 15 puntos de p (0,02 … 1). El modelo combina
   gradient boosting (uno por punto) y una regresión ridge, entrenados con el
   semestre anterior y estas variables: materia, tipología, semestre del plan,
   créditos, prerrequisitos, cuántas materias desbloquea, cuántos grupos tiene
   la materia, profesor, días, hora de inicio y fin, horas por semana, clases a
   las 7 o después de las 6 p. m., sábado, cupo del grupo y su parte del cupo
   total de la materia, edificio y número de componentes.

3. Tiempo real. Con cada lectura nueva se calcula el p actual y se corrige la
   curva de cada grupo con lo que ya se observó: se desplaza la curva previa
   (en escala logit, con contracción hacia la previa) y se ancla en el llenado
   actual, de modo que nunca predice menos ocupación de la que ya hay.

4. Hora del reloj. Para pasar de p a horas se usa el calendario del semestre
   de entrenamiento p₀(h), deformado en tiempo real para que coincida con el
   progreso que se está observando.

Uso
---
  python prediccion/modelo_cupos.py evaluar        # validación cruzada y prueba de tiempo real
  python prediccion/modelo_cupos.py predecir       # curvas previas → prediccion_cupos.json
  python prediccion/modelo_cupos.py tiempo-real    # corrige con las lecturas del semestre en curso

Se aprende con un semestre ya cerrado (semestres/<PERIODO>/, por defecto el
último; --entrenar 2026-2 para fijarlo) y se predice el semestre en curso
(historial/ y horarios.csv; --desde recorta sus lecturas por fecha).
--entrenar-desde/--entrenar-hasta siguen existiendo para recortar por fecha
el semestre de entrenamiento.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import warnings

import numpy as np
import pandas as pd

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from datos import (RAIZ, cargar_historial, cargar_pensum, detectar_calendario,  # noqa: E402
                   semestre_entrenamiento, variables_grupo)

warnings.filterwarnings("ignore")

PJ = np.array([.02, .05, .1, .15, .2, .25, .3, .4, .5, .6, .7, .8, .9, .95, 1.0])
EPS = 0.03
LAMBDA = 2.0           # contracción de la corrección en tiempo real
NUM = ["creditos", "n_dias", "sabado", "hora_ini", "hora_fin", "horas_semana", "temprano", "tarde",
       "n_actividades", "grupos_materia", "sem_plan", "n_req", "desbloquea", "log_cap", "share",
       "n_profesores"]
CAT = ["codigo", "profesor", "tipologia", "dias", "edificio"]
CAT_HGB = ["codigo", "profesor", "tipologia", "dias"]


def logit(y):
    y = np.clip(y, EPS, 1 - EPS)
    return np.log(y / (1 - y))


def sigm(z):
    return 1 / (1 + np.exp(-z))


def monotona(Y):
    """Una curva de ocupación no baja mientras dura la inscripción."""
    return np.maximum.accumulate(np.clip(Y, 0, 1), axis=1)


# ------------------------------------------------------------------ datos
def filtrar_fechas(h: pd.DataFrame, desde: str | None, hasta: str | None) -> pd.DataFrame:
    if desde:
        h = h[h["t"] >= pd.Timestamp(desde, tz="America/Bogota")]
    if hasta:
        h = h[h["t"] < pd.Timestamp(hasta, tz="America/Bogota")]
    return h


def preparar_variables(v: pd.DataFrame, cap: pd.Series) -> pd.DataFrame:
    """Completa la tabla de variables con el cupo inicial de cada grupo."""
    V = v.merge(cargar_pensum(), on="codigo", how="left").set_index("clave")
    V["cap"] = cap.reindex(V.index)
    V = V[V["cap"].fillna(0) > 0].copy()
    V["log_cap"] = np.log1p(V["cap"])
    V["cap_materia"] = V.groupby("codigo")["cap"].transform("sum")
    V["share"] = V["cap"] / V["cap_materia"]
    V["sem_plan"] = V["sem_plan"].fillna(-1)
    for c in ["n_req", "desbloquea"]:
        V[c] = V[c].fillna(0)
    V[NUM] = V[NUM].fillna(V[NUM].median())
    for c in CAT:
        V[c] = V[c].fillna("?").astype(str)
    return V


def cupo_inicial(m: pd.DataFrame, t0: pd.Timestamp) -> pd.Series:
    """Cupos de cada grupo en la última lectura antes de abrir."""
    pre = m.loc[(m.index <= t0) & (m.index > t0 - pd.Timedelta("72h"))].ffill()
    return pre.iloc[-1] if len(pre) else pd.Series(dtype=float)


def dataset_entrenamiento(desde=None, hasta=None, periodo=None):
    """Datos para aprender: historial y oferta del semestre archivado
    `periodo` (por defecto, el último cerrado), recortados por fecha si se
    pide."""
    periodo = semestre_entrenamiento(periodo)
    h = filtrar_fechas(cargar_historial(periodo=periodo), desde, hasta)
    cal, m = detectar_calendario(h)
    cap = cupo_inicial(m, cal.apertura)
    V = preparar_variables(variables_grupo(periodo=periodo), cap)
    win = m.loc[cal.rejilla]
    V = V[[k in win.columns and win[k].notna().all() for k in V.index]]
    C = V["cap"].values
    F = np.clip((C[:, None] - win[V.index].values.T) / C[:, None], 0, 1)
    P = cal.p.values
    idx = [int(np.argmax(P >= pj - 1e-9)) for pj in PJ]
    return V, F[:, idx], F, cal


# ------------------------------------------------------------------ modelo
class ModeloCupos:
    """Ensamble 50/50 de gradient boosting (uno por punto de la curva) y ridge
    (todas las salidas a la vez, en escala logit)."""

    def __init__(self, alpha: float = 1.0):
        self.alpha = alpha

    def fit(self, V: pd.DataFrame, Y: np.ndarray):
        from sklearn.compose import ColumnTransformer
        from sklearn.ensemble import HistGradientBoostingRegressor
        from sklearn.linear_model import Ridge
        from sklearn.pipeline import make_pipeline
        from sklearn.preprocessing import OneHotEncoder, StandardScaler
        self.categorias = {c: pd.Index(sorted(V[c].unique())) for c in CAT_HGB}
        X = self._x_hgb(V)
        cols = [X.columns.get_loc(c) for c in CAT_HGB]
        self.hgb = [HistGradientBoostingRegressor(max_iter=200, learning_rate=0.05, max_leaf_nodes=15,
                                                  min_samples_leaf=10, l2_regularization=1.0,
                                                  categorical_features=cols, random_state=0)
                    .fit(X, Y[:, j]) for j in range(Y.shape[1])]
        ct = ColumnTransformer([("c", OneHotEncoder(handle_unknown="ignore"), CAT),
                                ("n", StandardScaler(), NUM)])
        self.ridge = make_pipeline(ct, Ridge(alpha=self.alpha)).fit(V, logit(Y))
        return self

    def _x_hgb(self, V):
        X = V[CAT_HGB + NUM].copy()
        for c in CAT_HGB:
            X[c] = pd.Categorical(X[c], categories=self.categorias[c]).codes
        return X

    def predict(self, V: pd.DataFrame) -> np.ndarray:
        X = self._x_hgb(V)
        a = np.column_stack([m.predict(X) for m in self.hgb])
        b = sigm(self.ridge.predict(V))
        return monotona(0.5 * a + 0.5 * b)


# ------------------------------------------------------------- tiempo real
def curva(prior: np.ndarray, p) -> np.ndarray:
    return np.interp(p, np.r_[0, PJ], np.r_[0, prior])


def actualizar(prior: np.ndarray, p_obs: np.ndarray, f_obs: np.ndarray, lam: float = LAMBDA):
    """Corrige la curva previa de un grupo con lo observado hasta ahora.

    Devuelve una función p → ocupación que (1) desplaza la previa en logit según
    cuánto se ha desviado el grupo, pesando más lo reciente y contrayendo hacia
    la previa con `lam`, y (2) parte del llenado actual, repartiendo lo que
    falta con la forma de la curva corregida."""
    p_now, f_now = float(p_obs[-1]), float(f_obs[-1])
    w = p_obs / max(p_now, 1e-9)
    d = float(np.sum(w * (logit(f_obs) - logit(curva(prior, p_obs)))) / (np.sum(w) + lam))
    corr = lambda p: sigm(logit(curva(prior, p)) + d)  # noqa: E731
    b_now = float(corr(np.array([p_now]))[0])

    def f(p):
        p = np.asarray(p, dtype=float)
        resto = np.clip((corr(p) - b_now) / max(1 - b_now, 1e-6), 0, 1)
        out = np.where(p <= p_now, np.nan, f_now + (1 - f_now) * resto)
        return np.clip(out, f_now, 1)
    return f, d


def calendario_en_vivo(p0_h: pd.Series, h_now: float, p_now: float):
    """Pronóstico de p(h) para las horas que faltan: el calendario de referencia
    p₀(h), deformado para que pase por el progreso observado ahora."""
    hs, ps = p0_h.index.values, p0_h.values
    h_ref = float(np.interp(p_now, ps, hs))          # en qué hora de referencia íbamos
    def p_de_h(h):
        dh = np.asarray(h, dtype=float) - h_now
        pr = np.interp(h_ref + dh, hs, ps)
        base = np.interp(h_ref, hs, ps)
        return np.clip(p_now + (1 - p_now) * (pr - base) / max(1 - base, 1e-6), p_now, 1)
    return p_de_h


# --------------------------------------------------------------- comandos
def evaluar(args):
    from sklearn.model_selection import GroupKFold, KFold
    V, Y, Ffull, cal = dataset_entrenamiento(args.entrenar_desde, args.entrenar_hasta, args.entrenar)
    C = V["cap"].values
    print(f"Grupos: {len(V)} · apertura detectada {cal.apertura:%Y-%m-%d %H:%M}")
    res = {}
    for nombre, sp in {"grupo_nuevo": KFold(5, shuffle=True, random_state=0).split(V),
                       "materia_nueva": GroupKFold(5).split(V, groups=V["codigo"])}.items():
        pred = np.zeros_like(Y)
        glob = np.zeros_like(Y)
        mat = np.zeros_like(Y)
        for tr, te in sp:
            pred[te] = ModeloCupos().fit(V.iloc[tr], Y[tr]).predict(V.iloc[te])
            glob[te] = Y[tr].mean(0)
            medias = pd.DataFrame(Y[tr]).groupby(V["codigo"].values[tr]).mean()
            for i in te:
                c = V["codigo"].values[i]
                mat[i] = medias.loc[c].values if c in medias.index else Y[tr].mean(0)
        e = lambda Z: float(np.mean(np.mean(np.abs(Z - Y), 1) * C))  # noqa: E731
        res[nombre] = {"media_global": e(glob), "media_materia": e(mat), "modelo": e(pred)}
        print(nombre, {k: round(v, 2) for k, v in res[nombre].items()})
        if nombre == "grupo_nuevo":
            prior_oof = pred
    # prueba de tiempo real
    P = cal.p.values
    tr_res = {}
    for p_now in [0.1, 0.2, 0.3, 0.5, 0.7]:
        it = int(np.argmax(P >= p_now))
        fut = PJ > P[it]
        e_prev, e_act = [], []
        for i in range(len(V)):
            f, _ = actualizar(prior_oof[i], P[:it + 1], Ffull[i, :it + 1])
            e_prev.append(np.mean(np.abs(curva(prior_oof[i], PJ[fut]) - Y[i, fut])) * C[i])
            e_act.append(np.mean(np.abs(f(PJ[fut]) - Y[i, fut])) * C[i])
        tr_res[p_now] = {"horas": float(cal.horas.values[it]), "previa": float(np.mean(e_prev)),
                         "actualizada": float(np.mean(e_act))}
        print(f"p={p_now}: {tr_res[p_now]}")
    out = os.path.join(RAIZ, "prediccion", "evaluacion.json")
    json.dump({"validacion": res, "tiempo_real": tr_res, "n_grupos": len(V)}, open(out, "w"), indent=1)
    print("→", out)


def _calendario_json(cal):
    s = pd.Series(cal.p.values, index=np.round(cal.horas.values, 3))
    s = s[~s.index.duplicated()]
    return s


def predecir(args):
    """Curvas previas de los grupos publicados en horarios.csv."""
    V, Y, _, cal = dataset_entrenamiento(args.entrenar_desde, args.entrenar_hasta, args.entrenar)
    modelo = ModeloCupos().fit(V, Y)
    h_act = filtrar_fechas(cargar_historial(), args.desde, args.hasta)
    m_act = h_act.pivot_table(index="t", columns="clave", values="cupos", aggfunc="min").sort_index().ffill()
    cap = m_act.iloc[-1] if len(m_act) else pd.Series(dtype=float)
    Vn = preparar_variables(variables_grupo(), cap)
    prior = modelo.predict(Vn)
    p0 = _calendario_json(cal)
    salida = {
        "generado": pd.Timestamp.now(tz="America/Bogota").isoformat(),
        "p": PJ.tolist(),
        "calendario": {"horas": p0.index.tolist(), "p": p0.round(4).tolist()},
        "lambda": LAMBDA,
        "grupos": {k: {"cap": int(Vn.at[k, "cap"]), "previa": np.round(prior[i], 4).tolist()}
                   for i, k in enumerate(Vn.index)},
    }
    out = args.salida or os.path.join(RAIZ, "prediccion_cupos.json")
    json.dump(salida, open(out, "w", encoding="utf-8"), ensure_ascii=False)
    print(f"{len(Vn)} grupos → {out}")


def tiempo_real(args):
    """Corrige las curvas previas con las lecturas del semestre en curso."""
    ruta = args.salida or os.path.join(RAIZ, "prediccion_cupos.json")
    pred = json.load(open(ruta, encoding="utf-8"))
    # --hasta sirve para simular «cómo se veía la predicción a tal hora»
    h = filtrar_fechas(cargar_historial(), args.desde, args.hasta)
    try:
        cal, m = detectar_calendario(h, horas_ventana=96)
    except ValueError:
        print("La inscripción todavía no abre: se dejan las curvas previas.")
        return
    t_now = m.index.max()
    win = m.loc[(m.index >= cal.apertura)]
    # progreso actual: lo consumido frente a lo que se espera consumir según las curvas
    claves = [k for k in pred["grupos"] if k in m.columns]
    cap = pd.Series({k: pred["grupos"][k]["cap"] for k in claves})
    esperado = sum(cap[k] * pred["grupos"][k]["previa"][-1] for k in claves)
    consumido = (cap - win[claves].ffill()).clip(lower=0).sum(axis=1)
    p_t = (consumido / max(esperado, 1)).clip(0, 1).cummax()
    h_t = (p_t.index - cal.apertura).total_seconds() / 3600
    p_now, h_now = float(p_t.iloc[-1]), float(h_t[-1])
    p0 = pd.Series(pred["calendario"]["p"], index=pred["calendario"]["horas"])
    p_de_h = calendario_en_vivo(p0, h_now, p_now)
    horas_fut = np.arange(np.ceil(h_now), h_now + 72, 1.0)
    for k in claves:
        g = pred["grupos"][k]
        f_obs = np.clip((g["cap"] - win[k].ffill().values) / g["cap"], 0, 1)
        f, d = actualizar(np.array(g["previa"]), p_t.values, f_obs)
        g["ajuste_logit"] = round(d, 3)
        g["ocupacion_actual"] = round(float(f_obs[-1]), 4)
        g["cupos_pronostico"] = [int(round(g["cap"] * (1 - float(f(p_de_h(hh)))))) for hh in horas_fut]
    pred["tiempo_real"] = {"apertura": cal.apertura.isoformat(), "lectura": t_now.isoformat(),
                           "p": round(p_now, 4), "horas_desde_apertura": round(h_now, 2),
                           "horas_pronostico": (horas_fut - h_now).round(2).tolist()}
    json.dump(pred, open(ruta, "w", encoding="utf-8"), ensure_ascii=False)
    print(f"p = {p_now:.3f} a las {h_now:.1f} h de abrir · {len(claves)} grupos actualizados → {ruta}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("comando", choices=["evaluar", "predecir", "tiempo-real"])
    ap.add_argument("--entrenar", default=None, help="semestre archivado con que se aprende (por defecto, el último)")
    ap.add_argument("--entrenar-desde", default=None, help="recorta por fecha el semestre de entrenamiento")
    ap.add_argument("--entrenar-hasta", default=None)
    ap.add_argument("--desde", default=None, help="inicio del semestre que se predice (AAAA-MM-DD)")
    ap.add_argument("--hasta", default=None, help="solo para simular: ignora lecturas desde esta hora")
    ap.add_argument("--salida", default=None)
    args = ap.parse_args()
    {"evaluar": evaluar, "predecir": predecir, "tiempo-real": tiempo_real}[args.comando](args)


if __name__ == "__main__":
    main()
