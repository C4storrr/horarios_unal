"""¿El índice por docente (orden «?» del generador) predice de verdad?

Todas las pruebas son FUERA DE MUESTRA: para juzgar un grupo, el índice de su
docente se calcula sin ese grupo. Si no, el índice «acertaría» solo porque ya
vio el resultado.

1. Concordancia dentro de la materia. Es exactamente la decisión que toma el
   orden «?»: entre dos grupos de la misma materia con docentes distintos,
   ¿el de mayor índice se llenó antes? 50 % = azar.
2. Placebo. Se barajan los docentes entre los grupos de cada materia y se
   repite todo. Si el índice solo capturara ruido, el real no le ganaría al
   barajado.
3. Elección simulada. Para cada materia, el grupo que escogería «?» frente a un
   grupo al azar: cuánto antes se llenó (puntos de cupo tomado a mitad de la
   inscripción).
4. Error de predicción. ¿Sumar el docente mejora predecir qué tan rápido se
   llena un grupo, frente a usar solo materia + horario + tamaño?

Uso:
  python prediccion/validar_indice.py            # resultados en pantalla
  python prediccion/validar_indice.py --json f   # además los guarda
"""
from __future__ import annotations

import argparse
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from indice_docentes import blup, matrices, reml, respuesta  # noqa: E402
from modelo_cupos import dataset_entrenamiento  # noqa: E402


def datos(desde="2026-07-01", hasta="2027-01-01"):
    V, Y, _, _ = dataset_entrenamiento(desde, hasta)
    vivo = Y[:, -1] >= 0.02          # mismo filtro que indice_docentes.py
    V, Y = V[vivo].copy(), Y[vivo]
    return V, Y, respuesta(Y)


def fuera_de_muestra(y, X, Z, lam, s2):
    """Para cada grupo g: predicción del modelo SIN g, con y sin docente.
    Devuelve (efecto_docente, residuo_real, pred_con, pred_sin) y la lista de
    grupos que tienen al menos un docente con otro grupo (los únicos donde el
    docente aporta información fuera de muestra)."""
    n = len(y)
    efecto = np.zeros(n); resid = np.zeros(n); pcon = np.zeros(n); psin = np.zeros(n)
    otro = np.zeros(n, bool)
    for g in range(n):
        m = np.ones(n, bool); m[g] = False
        Xm, Zm, ym = X[m], Z[m], y[m]
        # columnas de X que quedan sin datos al sacar g (materia de un solo grupo)
        cx = np.abs(Xm).sum(0) > 0
        u, _ = blup(ym, Xm[:, cx], Zm, lam, s2)
        # efectos fijos con el docente descontado (Henderson los da juntos)
        p = cx.sum()
        M = np.block([[Xm[:, cx].T @ Xm[:, cx], Xm[:, cx].T @ Zm],
                      [Zm.T @ Xm[:, cx], Zm.T @ Zm + lam * np.eye(Zm.shape[1])]])
        sol = np.linalg.pinv(M) @ np.concatenate([Xm[:, cx].T @ ym, Zm.T @ ym])
        b = sol[:p]
        bsin = np.linalg.lstsq(Xm[:, cx], ym, rcond=None)[0]
        fijo = X[g, cx] @ b
        efecto[g] = Z[g] @ u
        resid[g] = y[g] - fijo
        pcon[g] = fijo + efecto[g]
        psin[g] = X[g, cx] @ bsin
        docs = np.flatnonzero(Z[g] > 0)
        otro[g] = any((Z[m][:, j] > 0).any() for j in docs)
    return efecto, resid, pcon, psin, otro


def pares(V, efecto, resid, otro, Z):
    """Pares de grupos de la misma materia, docentes distintos, ambos con
    información fuera de muestra: (materia, diferencia de índice, ¿acertó?)."""
    out = []
    for cod, idx in V.reset_index().groupby("codigo").groups.items():
        idx = [i for i in idx if otro[i]]
        for a in range(len(idx)):
            for c in range(a + 1, len(idx)):
                i, j = idx[a], idx[c]
                if (Z[i] > 0).tolist() == (Z[j] > 0).tolist():
                    continue
                if abs(efecto[i] - efecto[j]) < 1e-9 or abs(resid[i] - resid[j]) < 1e-9:
                    continue
                out.append((cod, abs(efecto[i] - efecto[j]), (efecto[i] > efecto[j]) == (resid[i] > resid[j])))
    return out


def concordancia(V, efecto, resid, otro, Z):
    """Pares de grupos de la misma materia, docentes distintos, ambos con
    información fuera de muestra. ¿Mayor índice ⇒ se llenó antes?"""
    acierto = total = 0
    for _, idx in V.reset_index().groupby("codigo").groups.items():
        idx = [i for i in idx if otro[i]]
        for a in range(len(idx)):
            for c in range(a + 1, len(idx)):
                i, j = idx[a], idx[c]
                if (Z[i] > 0).tolist() == (Z[j] > 0).tolist():
                    continue                     # mismo docente: no hay elección
                if abs(efecto[i] - efecto[j]) < 1e-9 or abs(resid[i] - resid[j]) < 1e-9:
                    continue
                total += 1
                acierto += (efecto[i] > efecto[j]) == (resid[i] > resid[j])
    return acierto, total


def eleccion(V, Y, efecto, otro, rng, rep=200):
    """En cada materia con 2+ grupos evaluables: llenado a mitad de la
    inscripción (p = 0,5) del grupo que elige «?» frente a uno al azar."""
    f50 = Y[:, 8]                                  # PJ[8] = 0,5
    dif, n = [], 0
    for _, idx in V.reset_index().groupby("codigo").groups.items():
        idx = [i for i in idx if otro[i]]
        if len(idx) < 2:
            continue
        n += 1
        mejor = idx[int(np.argmax(efecto[idx]))]
        azar = np.mean([f50[rng.choice(idx)] for _ in range(rep)])
        dif.append(f50[mejor] - azar)
    return np.array(dif), n


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", default=None)
    ap.add_argument("--placebos", type=int, default=40)
    a = ap.parse_args()
    rng = np.random.default_rng(0)

    V, Y, y = datos()
    X, Z, nombres = matrices(V)
    lam, s2 = reml(y, X, Z)
    efecto, resid, pcon, psin, otro = fuera_de_muestra(y, X, Z, lam, s2)

    ac, tot = concordancia(V, efecto, resid, otro, Z)
    dif, nm = eleccion(V, Y, efecto, otro, rng)
    ev = otro
    mae_con = np.mean(np.abs(y[ev] - pcon[ev])); mae_sin = np.mean(np.abs(y[ev] - psin[ev]))
    r = np.corrcoef(efecto[ev], resid[ev])[0, 1]

    # Intervalo por remuestreo de MATERIAS (los pares de una materia no son
    # independientes entre sí) y aciertos según la distancia entre índices
    P = pares(V, efecto, resid, otro, Z)
    cods = sorted({c for c, _, _ in P})
    porcod = {c: [h for cc, _, h in P if cc == c] for c in cods}
    boot = []
    for _ in range(2000):
        m = rng.choice(len(cods), len(cods))
        hs = [h for k in m for h in porcod[cods[k]]]
        boot.append(np.mean(hs))
    lo, hi = np.percentile(boot, [2.5, 97.5])
    gaps = np.array([g for _, g, _ in P]); hits = np.array([h for _, _, h in P])
    cortes = np.quantile(gaps, [0, 1 / 3, 2 / 3, 1])
    tercios = []
    for k in range(3):
        sel = (gaps >= cortes[k]) & (gaps <= cortes[k + 1]) if k == 2 else (gaps >= cortes[k]) & (gaps < cortes[k + 1])
        tercios.append((float(hits[sel].mean()), int(sel.sum())))

    # Placebo: docentes barajados dentro de cada materia
    plac = []
    for k in range(a.placebos):
        orden = np.arange(len(V))
        for _, idx in V.reset_index().groupby("codigo").groups.items():
            idx = np.array(idx); orden[idx] = rng.permutation(idx)
        Zp = Z[orden]
        lp, sp = reml(y, X, Zp)
        ep, rp, _, _, op = fuera_de_muestra(y, X, Zp, lp, sp)
        a2, t2 = concordancia(V, ep, rp, op, Zp)
        plac.append(a2 / t2 if t2 else np.nan)
        print(f"  placebo {k + 1}/{a.placebos}: {plac[-1]:.1%}", end="\r")
    plac = np.array(plac)

    res = {
        "grupos": int(len(y)), "evaluables": int(ev.sum()),
        "concordancia": ac / tot, "pares": tot,
        "concordancia_placebo_media": float(np.nanmean(plac)),
        "concordancia_placebo_p95": float(np.nanpercentile(plac, 95)),
        "p_valor_placebo": float((np.sum(plac >= ac / tot) + 1) / (len(plac) + 1)),
        "concordancia_ic95": [float(lo), float(hi)],
        "concordancia_por_tercio_de_distancia": tercios,
        "correlacion_efecto_residuo": float(r),
        "mae_sin_docente": float(mae_sin), "mae_con_docente": float(mae_con),
        "eleccion_materias": nm,
        "eleccion_puntos_f50_media": float(100 * dif.mean()),
        "eleccion_mejor_o_igual": float(np.mean(dif >= 0)),
    }
    print(" " * 40)
    print(f"Grupos: {res['grupos']} · evaluables fuera de muestra: {res['evaluables']}")
    print(f"1. Concordancia en la misma materia: {res['concordancia']:.1%} de {tot} pares (azar = 50 %)")
    print(f"   IC 95 % (remuestreo por materia): {lo:.1%} a {hi:.1%}")
    print("   según qué tan distintos son los índices del par: "
          + " · ".join(f"{t}: {a:.0%} ({n} pares)" for t, (a, n) in zip(["parecidos", "medios", "muy distintos"], tercios)))
    print(f"2. Placebo (docentes barajados): media {res['concordancia_placebo_media']:.1%}, "
          f"p95 {res['concordancia_placebo_p95']:.1%} → p = {res['p_valor_placebo']:.3f}")
    print(f"3. Elegir con «?» vs al azar en {nm} materias: {res['eleccion_puntos_f50_media']:+.1f} puntos de cupo "
          f"tomado a mitad de inscripción; mejor o igual en {res['eleccion_mejor_o_igual']:.0%}")
    print(f"4. Error (logit) sin docente {mae_sin:.3f} → con docente {mae_con:.3f}; r(efecto, residuo) = {r:.2f}")
    if a.json:
        with open(a.json, "w") as f:
            json.dump(res, f, indent=1)


if __name__ == "__main__":
    main()
