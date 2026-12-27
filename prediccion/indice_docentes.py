"""Índice de demanda propia de cada docente.

Pregunta: ¿los grupos de este docente se llenan antes o después de lo que
cabría esperar por la materia, el horario y el tamaño del grupo?

Modelo (mixto, una fila por grupo del plan con historial completo):

    y = materia (efecto fijo) + horario + tamaño + docente (efecto aleatorio) + ruido

  · y es qué tan pronto se llena el grupo: el promedio, a lo largo de la
    inscripción, del logit de la fracción del cupo ya tomada (15 puntos del
    reloj de avance p, los mismos del modelo de cupos).
  · La materia entra como efecto fijo: solo cuentan las diferencias entre
    grupos de la MISMA materia. Un docente que dicta sola una materia no gana ni
    pierde por lo popular que sea esa materia.
  · Horario (hora de inicio y fin, días, sábado, 7 a. m., noche, horas por
    semana) y tamaño (cupo, parte del cupo de la materia, componentes) se
    controlan a la vez.
  · Se excluyen los grupos que no tuvieron ni una inscripción en toda la
    ventana (suelen ser grupos reservados a otro plan o a admisión especial).
  · El efecto del docente se estima con encogimiento (BLUP): con pocos grupos
    queda cerca de cero. La varianza entre docentes sale de los datos (REML).

Salida: para cada docente, la probabilidad de que su efecto sea positivo
(0–100). Con poca información queda cerca de 50. Un grupo con dos docentes
reparte el efecto entre ambos.

Uso:
  python prediccion/indice_docentes.py              # escribe prediccion/indice.json
  python prediccion/indice_docentes.py --informe    # además imprime la validación
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from math import erf, sqrt

import numpy as np
import pandas as pd

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from datos import semestre_entrenamiento  # noqa: E402
from modelo_cupos import dataset_entrenamiento  # noqa: E402

AQUI = os.path.dirname(os.path.abspath(__file__))
HORARIO = ["hora_ini", "hora_fin", "horas_semana", "n_dias", "sabado", "temprano", "tarde"]
TAMANO = ["log_cap", "share", "n_actividades"]
SIN_DOCENTE = {"", "SIN DOCENTE"}


def respuesta(Y: np.ndarray) -> np.ndarray:
    """Qué tan pronto se llena: promedio del logit del llenado sobre la curva."""
    f = np.clip(Y, 0.02, 0.98)
    return np.log(f / (1 - f)).mean(axis=1)


def matrices(V: pd.DataFrame):
    """X (fijos, sin columnas colineales), Z (docentes, multi-pertenencia), nombres."""
    num = V[HORARIO + TAMANO].astype(float)
    num = (num - num.mean()) / num.std().replace(0, 1)
    mat = pd.get_dummies(V["codigo"], prefix="m", dtype=float)
    # la hora no pesa en línea recta (las 7 a. m. y las 6 p. m. castigan las dos):
    # franjas de inicio y par de días como categorías
    franja = pd.cut(V["hora_ini"], [0, 8, 10, 12, 15, 17, 24], right=False,
                    labels=["7", "9", "11", "14", "16", "18"]).astype(str)
    par = V["dias"].where(V["dias"].isin(["LU-MI", "MA-JU", "MI-VI"]), "otro")
    cat = pd.get_dummies(pd.DataFrame({"f": franja, "d": par}), drop_first=True, dtype=float)
    X = np.column_stack([mat.values, cat.values, num.values])          # las dummies de materia hacen de intercepto
    # quita columnas que no aportan rango (p. ej. una variable constante dentro de las materias)
    q, r = np.linalg.qr(X)
    X = X[:, np.abs(np.diag(r)) > 1e-8 * np.abs(np.diag(r)).max()]

    listas = [[p for p in str(s).split("; ") if p not in SIN_DOCENTE] for s in V["profesores"]]
    nombres = sorted({p for l in listas for p in l})
    pos = {n: j for j, n in enumerate(nombres)}
    Z = np.zeros((len(V), len(nombres)))
    for i, l in enumerate(listas):
        for p in l:
            Z[i, pos[p]] = 1 / len(l)
    return X, Z, nombres


def reml(y, X, Z, lambdas=np.exp(np.linspace(np.log(0.05), np.log(200), 80))):
    """Elige λ = σ²_ruido / σ²_docente maximizando la verosimilitud restringida."""
    n, p = X.shape
    mejor = None
    for lam in lambdas:
        H = np.eye(n) + Z @ Z.T / lam
        Hi = np.linalg.inv(H)
        XtHiX = X.T @ Hi @ X
        b = np.linalg.solve(XtHiX, X.T @ Hi @ y)
        r = y - X @ b
        s2 = r @ Hi @ r / (n - p)
        ll = -0.5 * ((n - p) * np.log(s2) + np.linalg.slogdet(H)[1] + np.linalg.slogdet(XtHiX)[1])
        if mejor is None or ll > mejor[0]:
            mejor = (ll, lam, s2)
    return mejor[1], mejor[2]


def blup(y, X, Z, lam, s2):
    """Ecuaciones de Henderson: efecto de cada docente y su varianza de predicción."""
    p, q = X.shape[1], Z.shape[1]
    M = np.block([[X.T @ X, X.T @ Z], [Z.T @ X, Z.T @ Z + lam * np.eye(q)]])
    rhs = np.concatenate([X.T @ y, Z.T @ y])
    Mi = np.linalg.pinv(M)
    sol = Mi @ rhs
    u = sol[p:]
    pev = s2 * np.diag(Mi)[p:]
    return u, np.sqrt(np.maximum(pev, 1e-12))


def phi(z):
    return 0.5 * (1 + np.vectorize(erf)(z / sqrt(2)))


def calcular(periodo=None, entrenar_desde=None, entrenar_hasta=None):
    V, Y, _, _ = dataset_entrenamiento(entrenar_desde, entrenar_hasta, periodo)
    # Un grupo que no perdió ni un cupo en toda la inscripción, mientras sus
    # hermanos de la misma materia se llenaban, casi siempre está reservado
    # (otro plan, admisión especial) y nadie podía inscribirlo: no dice nada
    # del docente, así que se deja fuera.
    vivo = Y[:, -1] >= 0.02
    V, Y = V[vivo], Y[vivo]
    y = respuesta(Y)
    X, Z, nombres = matrices(V)
    lam, s2 = reml(y, X, Z)
    u, se = blup(y, X, Z, lam, s2)
    prob = phi(u / se)
    grupos = (Z > 0).sum(0)
    # grupos que se pueden comparar con otro docente de la misma materia
    otra = np.zeros(len(nombres), int)
    por_mat = {}
    for i, c in enumerate(V["codigo"]):
        por_mat.setdefault(c, set()).update(np.flatnonzero(Z[i]))
    for i, c in enumerate(V["codigo"]):
        for j in np.flatnonzero(Z[i]):
            if len(por_mat[c]) > 1:
                otra[j] += 1
    tabla = pd.DataFrame({"docente": nombres, "efecto": u, "error": se, "prob": prob,
                          "grupos": grupos, "comparables": otra}).set_index("docente")
    return tabla, dict(lam=lam, s2=s2, icc=1 / (1 + lam), n=len(y), y=y, X=X, Z=Z)


def mitades(y, X, Z, lam, s2, repeticiones=50, semilla=0):
    """Confiabilidad: se parten al azar los grupos de cada docente con 2+ grupos
    en dos mitades, se estima el efecto con cada mitad y se correlacionan."""
    rng = np.random.default_rng(semilla)
    con2 = np.flatnonzero((Z > 0).sum(0) >= 2)
    rs = []
    for _ in range(repeticiones):
        A = np.ones(len(y), bool)
        for j in con2:
            filas = np.flatnonzero(Z[:, j] > 0)
            A[rng.choice(filas, len(filas) // 2, replace=False)] = False
        uA, _ = blup(y[A], X[A], Z[A], lam, s2)
        uB, _ = blup(y[~A], X[~A], Z[~A], lam, s2)
        ok = [j for j in con2 if (Z[A, j] > 0).any() and (Z[~A, j] > 0).any()]
        rs.append(np.corrcoef(uA[ok], uB[ok])[0, 1])
    return float(np.mean(rs)), float(np.percentile(rs, 5)), float(np.percentile(rs, 95)), len(ok)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--entrenar", default=None, help="semestre archivado (por defecto, el último)")
    ap.add_argument("--entrenar-desde", default=None)
    ap.add_argument("--entrenar-hasta", default=None)
    ap.add_argument("--salida", default=os.path.join(AQUI, "indice.json"))
    ap.add_argument("--informe", action="store_true")
    a = ap.parse_args()
    periodo = semestre_entrenamiento(a.entrenar)
    tabla, info = calcular(periodo, a.entrenar_desde, a.entrenar_hasta)
    doc = {"v": 1, "periodo": periodo, "n_grupos": info["n"], "icc": round(info["icc"], 3),
           "d": {k: int(round(100 * r.prob)) for k, r in tabla.iterrows()}}
    with open(a.salida, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(tabla)} docentes · {info['n']} grupos · ICC {info['icc']:.2f} → {a.salida}")
    if a.informe:
        r, lo, hi, k = mitades(info["y"], info["X"], info["Z"], info["lam"], info["s2"])
        print(f"λ = {info['lam']:.2f} · σ ruido = {sqrt(info['s2']):.2f} · σ docente = {sqrt(info['s2'] / info['lam']):.2f}")
        print(f"confiabilidad entre mitades: r = {r:.2f} (90 %: {lo:.2f} a {hi:.2f}) sobre {k} docentes")
        print(tabla.prob.describe().round(2))
        print(tabla.sort_values("prob").round(2).to_string())


if __name__ == "__main__":
    main()
