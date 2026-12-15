"""Prueba en navegador del orden «?» del generador contra fuerza bruta.

Abre la planilla, arma escenarios al azar (materias, franjas bloqueadas,
docente priorizado) y compara los 400 horarios que muestra el generador con
los 400 mejores que salen de revisar TODAS las combinaciones una por una.
Tienen que coincidir clave por clave: si la poda o el orden de exploración se
saltaran algo, aparecería aquí.

Necesita Playwright y Chrome; no corre con pytest (se salta si no están).
Uso:
  python -m http.server 8000            # en la raíz del repositorio
  python tests/navegador/prueba_orden_indice.py http://localhost:8000/index.html [escenarios]
"""
import asyncio
import json
import sys

ESCENARIO_JS = r"""
async ({semilla, nMat, nBloq, conPrio}) => {
  let x = semilla;
  const azar = () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648;
  const elegir = a => a[Math.floor(azar() * a.length)];
  const mats = [...MATERIAS.values()].filter(m => !m.libre && !m.multi && m.grupos.size >= 2
      && [...m.grupos.values()].every(g => g.sesiones.length));
  const cands = new Set();
  while (cands.size < nMat) cands.add(elegir(mats).codigo);
  CANDIDATAS.clear(); cands.forEach(c => CANDIDATAS.add(c));
  BLOQUEADOS.clear();
  const dias = ["Lunes","Martes","Miércoles","Jueves","Viernes","Sábado"];
  // Franjas en el formato del generador: «Día|minuto». Se toman de los días reales
  const diasReales = [...new Set([...cands].flatMap(c => [...MATERIAS.get(c).grupos.values()].flatMap(g => g.sesiones.map(s => s.dia))))];
  for (let k = 0; k < nBloq; k++) BLOQUEADOS.add(`${elegir(diasReales.length ? diasReales : dias)}|${(7 + Math.floor(azar() * 12)) * 60}`);
  PROF_EVITAR.clear(); PROF_PRIORIZAR.clear();
  if (conPrio) {
    const g = elegir([...MATERIAS.get(elegir([...cands])).grupos.values()]);
    const p = partirDocentes(g.profesores)[0]; if (p) PROF_PRIORIZAR.add(p);
  }
  document.querySelector('#genSoloCupos').checked = false;
  document.querySelector('#genRelleno').value = "0";
  document.querySelector('#genOrden').value = "indice";
  generarHorarios();
  const modo = "indice", prio = normSetProf(PROF_PRIORIZAR);
  // Fuerza bruta con los mismos filtros (franjas bloqueadas, sin cupos=false)
  const ops = [...CANDIDATAS].map(c => MATERIAS.get(c))
    .map(m => ({m, gs: [...m.grupos.values()].filter(g => !chocaBloqueo(g))}));
  const claves = []; let total = 0; const el = [];
  let excedido = false;
  (function bt(i) {
    if (excedido) return;
    if (i === ops.length) { total++; if (total > 2e6) { excedido = true; return; }
      claves.push(claveCombo(modo, el.slice(), prio)); return; }
    for (const g of ops[i].gs) {
      if (el.some(e => chocanGrupos(e.g, g))) continue;
      el.push({m: ops[i].m, g}); bt(i + 1); el.pop();
    }
  })(0);
  if (excedido) return {saltado: "más de 2 millones de combinaciones"};
  claves.sort(compararClaves);
  const esperado = claves.slice(0, GEN_LIMITE);
  const obtenido = RESULTADOS.map(c => claveCombo(modo, c, prio));
  let primeraDif = -1;
  if (esperado.length !== obtenido.length) primeraDif = Math.min(esperado.length, obtenido.length);
  else for (let i = 0; i < esperado.length; i++) if (compararClaves(esperado[i], obtenido[i]) !== 0) { primeraDif = i; break; }
  const est = document.querySelector('#genEstado').textContent;
  return {materias: [...cands].length, bloqueadas: BLOQUEADOS.size, prio: PROF_PRIORIZAR.size,
          validos: total, mostrados: obtenido.length, coincide: primeraDif < 0, primeraDif,
          cortado: /se detuvo/.test(est),
          mejor: esperado[0] ? esperado[0].slice(0, 3) : null};
}
"""

BORDES_JS = r"""
() => {
  const r = {};
  // 1. Grupo con dos docentes: se promedian sus índices
  const claves = [...INDICE_DOC.keys()];
  const g2 = {profesores: claves[0] + " ; " + claves[1], sesiones: []};
  r.dosDocentes = Math.abs(indiceGrupo(g2) - (INDICE_DOC.get(claves[0]) + INDICE_DOC.get(claves[1])) / 2) < 1e-9;
  // 2. Docente sin índice: cuenta 50 (neutro)
  r.sinIndice = indiceGrupo({profesores: "Nadie Inexistente Prueba", sesiones: []}) === 50;
  // 3. Las electivas de relleno no cuentan en el promedio
  const a = {g: {profesores: claves[0], sesiones: []}};
  const b = {g: {profesores: claves[1], sesiones: []}, relleno: true};
  r.rellenoFuera = indiceCombo([a, b]) === INDICE_DOC.get(claves[0]);
  // 4. Tildes y mayúsculas: el nombre del SIA y la clave del índice coinciden
  r.tildes = claveDocente("José Ñúñez  Pérez") === "JOSE NUNEZ PEREZ";
  // 5. Sin archivo de índice: todo vale 50, no se guarda en caché y el orden
  //    cae en huecos y días (se avisa en el estado)
  const guardado = INDICE_DOC; INDICE_DOC = null;
  const g3 = {profesores: claves[2], sesiones: []};
  const sinArchivo = indiceGrupo(g3);
  INDICE_DOC = guardado;
  r.sinArchivoNeutro = sinArchivo === 50;
  r.sinArchivoSinCache = indiceGrupo(g3) === INDICE_DOC.get(claves[2]);
  // 6. Mayor índice ⇒ clave menor (va antes), con huecos iguales
  const m = metricasSemana([]);
  r.mayorPrimero = compararClaves(claveOrden("indice", m, {indice: 80}), claveOrden("indice", m, {indice: 20})) < 0;
  // 7. La prioridad de docente manda sobre el índice
  r.prioridadPrimero = compararClaves(claveOrden("indice", m, {indice: 10, prio: 1}), claveOrden("indice", m, {indice: 99, prio: 0})) < 0;
  return r;
}
"""


async def main(url, n):
    try:
        from playwright.async_api import async_playwright
    except ImportError:
        print("Playwright no está instalado: se salta la prueba.")
        return 0
    fallos = 0
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = await b.new_page()
        await pg.route("**/googletagmanager.com/**", lambda r: r.abort())
        await pg.goto(url)
        await pg.wait_for_function("typeof MATERIAS !== 'undefined' && MATERIAS.size > 0 && INDICE_DOC", timeout=30000)
        bordes = await pg.evaluate(BORDES_JS)
        for k, v in bordes.items():
            print(f"{'ok ' if v else 'FALLA'} borde: {k}")
            fallos += not v
        for s in range(n):
            arg = {"semilla": 1000 + s, "nMat": 2 + s % 4, "nBloq": (s * 3) % 7, "conPrio": s % 3 == 2}
            r = await pg.evaluate(ESCENARIO_JS, arg)
            if "saltado" in r:
                print(f"--   escenario {s:2d}: saltado ({r['saltado']})"); continue
            bien = r["coincide"] or r["cortado"]
            fallos += not r["coincide"]
            print(f"{'ok ' if r['coincide'] else 'FALLA'} escenario {s:2d}: {r['materias']} materias, "
                  f"{r['bloqueadas']} franjas, prio {r['prio']}, {r['validos']:>8} válidos, "
                  f"{r['mostrados']} mostrados{' (cortado)' if r['cortado'] else ''}"
                  + ("" if r["coincide"] else f" · primera diferencia en la posición {r['primeraDif']}"))
        await b.close()
    print(f"\n{'Todo bien' if not fallos else f'{fallos} fallo(s)'}")
    return 1 if fallos else 0


if __name__ == "__main__":
    url = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8000/index.html"
    n = int(sys.argv[2]) if len(sys.argv) > 2 else 30
    sys.exit(asyncio.run(main(url, n)))
