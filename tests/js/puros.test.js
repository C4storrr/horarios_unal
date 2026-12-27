/* Pruebas de las funciones puras de js/puros.js.
   Se escriben con el runner nativo de Node (node:test + node:assert), que no
   necesita instalar nada: ejecuta  npm run test:node  (o  node --test tests/js/).
   Vitest también reconoce este estilo, así que  npm test  los corre igual una
   vez instalado. */
const { test } = require("node:test");
const assert = require("node:assert/strict");

const {
  parseCSV, sesionesChocan, paresEnConflicto,
  colorPlan, aclarar, etiquetaPeriodo, PERIODO_BASE, esPeriodoPasado, periodoTras,
  etiquetaAct, firmaDe, etiquetaFam,
  aMin, deMin, numCupos, nc, normTexto,
  icsUTC, primerDia, fechaISOLocal, escICS, plegarICS, geoInterseccion,
  metricasSemana, claveOrden, compararClaves, crearTopK,
  interpTabla, avanceDeHoras, probCupo, probConjunta
} = require("../../js/puros.js");

/* ---------------- parseCSV ---------------- */
test("parseCSV: cabecera y filas básicas", () => {
  const filas = parseCSV("cod,nombre\n1000,Cálculo\n2000,Física\n");
  assert.deepEqual(filas, [
    { cod: "1000", nombre: "Cálculo" },
    { cod: "2000", nombre: "Física" }
  ]);
});

test("parseCSV: quita el BOM inicial", () => {
  const filas = parseCSV("\uFEFFa,b\n1,2\n");
  assert.deepEqual(Object.keys(filas[0]), ["a", "b"]);
});

test("parseCSV: respeta comas dentro de comillas", () => {
  const filas = parseCSV('cod,nom\n1,"Pérez, Juan"\n');
  assert.equal(filas[0].nom, "Pérez, Juan");
});

test("parseCSV: comillas escapadas con doble comilla", () => {
  // Nota: el parser descarta filas de una sola columna (filter f.length>1),
  // por eso el caso se prueba con dos columnas.
  const filas = parseCSV('a,b\n"dijo ""hola""",x\n');
  assert.equal(filas[0].a, 'dijo "hola"');
  assert.equal(filas[0].b, "x");
});

test("parseCSV: recorta espacios de cabecera y celdas", () => {
  const filas = parseCSV(" cod , nombre \n 1 , Cálculo \n");
  assert.deepEqual(filas[0], { cod: "1", nombre: "Cálculo" });
});

test("parseCSV: tolera salto final sin fila vacía extra", () => {
  const filas = parseCSV("a,b\n1,2\n");
  assert.equal(filas.length, 1);
});

/* ---------------- choques de horario ---------------- */
const ses = (k, dia, ini, fin) => ({ k, dia, ini, fin });

test("sesionesChocan: se solapan el mismo día", () => {
  assert.equal(sesionesChocan(ses("a", "LUNES", 600, 720), ses("b", "LUNES", 660, 780)), true);
});

test("sesionesChocan: adyacentes NO chocan (fin == ini)", () => {
  assert.equal(sesionesChocan(ses("a", "LUNES", 600, 720), ses("b", "LUNES", 720, 840)), false);
});

test("sesionesChocan: distinto día no choca", () => {
  assert.equal(sesionesChocan(ses("a", "LUNES", 600, 720), ses("b", "MARTES", 600, 720)), false);
});

test("paresEnConflicto: ignora sesiones de la misma selección (mismo k)", () => {
  // Dos sesiones del MISMO grupo que se solapan no deben contar como conflicto.
  const pares = paresEnConflicto([
    ses("MAT|1", "LUNES", 600, 720),
    ses("MAT|1", "LUNES", 660, 780)
  ]);
  assert.deepEqual(pares, []);
});

test("paresEnConflicto: detecta choque entre selecciones distintas", () => {
  const pares = paresEnConflicto([
    ses("MAT|1", "LUNES", 600, 720),
    ses("FIS|1", "LUNES", 660, 780)
  ]);
  assert.deepEqual(pares, [[0, 1]]);
});

test("paresEnConflicto: sin solape devuelve lista vacía", () => {
  const pares = paresEnConflicto([
    ses("MAT|1", "LUNES", 600, 720),
    ses("FIS|1", "LUNES", 720, 840),
    ses("QUI|1", "MARTES", 600, 720)
  ]);
  assert.deepEqual(pares, []);
});

/* ---------------- color del plan (OKLCH) ---------------- */
test("colorPlan: devuelve hex de 6 dígitos válido", () => {
  const c = colorPlan(0, 6);
  assert.match(c, /^#[0-9a-f]{6}$/);
});

test("colorPlan: determinista para los mismos argumentos", () => {
  assert.equal(colorPlan(2, 6), colorPlan(2, 6));
});

test("colorPlan: el primero (verde) difiere del último (azul-morado)", () => {
  assert.notEqual(colorPlan(0, 6), colorPlan(5, 6));
});

test("aclarar: f=0 deja el color igual, f=1 lo lleva a blanco", () => {
  assert.equal(aclarar("#000000", 0), "rgb(0,0,0)");
  assert.equal(aclarar("#000000", 1), "rgb(255,255,255)");
});

/* ---------------- periodo académico ---------------- */
/* Relativas a PERIODO_BASE: cerrar_semestre.py lo avanza cada semestre y la
   prueba no tiene que tocarse. */
const sig = (p) => { const [y, s] = p.split("-").map(Number); return s === 1 ? `${y}-2` : `${y + 1}-1`; };
const BASE = `${PERIODO_BASE.year}-${PERIODO_BASE.sem}`;

test("etiquetaPeriodo: parte del semestre actual y avanza de uno en uno", () => {
  assert.equal(etiquetaPeriodo(0), BASE);
  assert.equal(etiquetaPeriodo(1), sig(BASE));
  assert.equal(etiquetaPeriodo(2), sig(sig(BASE)));
  assert.equal(etiquetaPeriodo(3), sig(sig(sig(BASE))));
});

test("etiquetaPeriodo: el año cambia tras el segundo semestre", () => {
  const n = PERIODO_BASE.sem === 1 ? 2 : 1;   // pasos hasta el primer -1 siguiente
  assert.equal(etiquetaPeriodo(n), `${PERIODO_BASE.year + 1}-1`);
});

test("esPeriodoPasado: solo los periodos anteriores al actual", () => {
  assert.equal(esPeriodoPasado(BASE), false);
  assert.equal(esPeriodoPasado(sig(BASE)), false);
  assert.equal(esPeriodoPasado(`${PERIODO_BASE.year - 1}-2`), true);
  assert.equal(esPeriodoPasado("Mi semestre de intercambio"), false); // nombre libre
  assert.equal(esPeriodoPasado(""), false);
  assert.equal(esPeriodoPasado(null), false);
});

test("periodoTras: sigue a la columna anterior aunque la base haya avanzado", () => {
  assert.equal(periodoTras("2026-2", 5), "2027-1");
  assert.equal(periodoTras("2027-1", 0), "2027-2");
  assert.equal(periodoTras(" 2027-2 ", 0), "2028-1");
  // nombre libre o ausente → el que toca por posición
  assert.equal(periodoTras("Intercambio", 1), etiquetaPeriodo(1));
  assert.equal(periodoTras(undefined, 0), etiquetaPeriodo(0));
});

/* ---------------- actividades / familias ---------------- */
test("etiquetaAct: mapea las conocidas y formatea las demás", () => {
  assert.equal(etiquetaAct("CLASE MAGISTRAL"), "Magistral");
  assert.equal(etiquetaAct("CLASE TEORICA"), "Teoría");
  assert.equal(etiquetaAct(""), "Clase");
  assert.equal(etiquetaAct("CLASE TUTORIA"), "Tutoria");
});

test("firmaDe: ordena las actividades para una firma estable", () => {
  assert.equal(
    firmaDe(["CLASE TALLER", "CLASE MAGISTRAL"]),
    firmaDe(["CLASE MAGISTRAL", "CLASE TALLER"])
  );
});

test("etiquetaFam: une los componentes legibles con +", () => {
  assert.equal(
    etiquetaFam(["CLASE MAGISTRAL", "CLASE LABORATORIO"]),
    "Laboratorio + Magistral"
  );
});

/* ---------------- horas en minutos ---------------- */
test("aMin / deMin: conversión ida y vuelta", () => {
  assert.equal(aMin("08:00"), 480);
  assert.equal(aMin("13:45"), 825);
  assert.equal(aMin("00:00"), 0);
  assert.equal(deMin(480), "08:00");
  assert.equal(deMin(825), "13:45");
  assert.equal(deMin(0), "00:00");
});

test("deMin: rellena con ceros a la izquierda", () => {
  assert.equal(deMin(65), "01:05");
});

/* ---------------- cupos ---------------- */
test("numCupos: 0 es un dato real (grupo agotado)", () => {
  assert.equal(numCupos("0"), 0);
  assert.equal(numCupos(0), 0);
});

test("numCupos: NA y vacío son null (dato desconocido)", () => {
  assert.equal(numCupos("NA"), null);
  assert.equal(numCupos(""), null);
  assert.equal(numCupos("  "), null);
  assert.equal(numCupos(null), null);
  assert.equal(numCupos(undefined), null);
});

test("numCupos: números normales y basura", () => {
  assert.equal(numCupos("25"), 25);
  assert.equal(numCupos(" 12 "), 12);
  assert.equal(numCupos("abc"), null);
});

/* ---------------- códigos y normalización ---------------- */
test("nc: quita el sufijo de sede y normaliza mayúsculas", () => {
  assert.equal(nc("1000004-B"), "1000004");
  assert.equal(nc("  1000004-b "), "1000004");
  assert.equal(nc("2015181"), "2015181");
  assert.equal(nc(null), "");
});

test("normTexto: sin tildes, en minúsculas y con espacios colapsados", () => {
  assert.equal(normTexto("Cálculo"), "calculo");
  assert.equal(normTexto("  ÁLGEBRA   LINEAL "), "algebra lineal");
  assert.equal(normTexto("Pérez Niño"), "perez nino");
  assert.equal(normTexto(null), "");
});

/* ---------------- .ics ---------------- */
test("icsUTC: Bogotá (UTC-5) se escribe sumando 5 horas en UTC", () => {
  // 08:00 local -> 13:00Z el mismo día
  assert.equal(icsUTC(2026, 2, 9, 8 * 60), "20260209T130000Z");
});

test("icsUTC: cruce de medianoche al pasar a UTC", () => {
  // 20:00 local -> 01:00Z del día siguiente
  assert.equal(icsUTC(2026, 2, 9, 20 * 60), "20260210T010000Z");
});

test("primerDia: encuentra el primer lunes en/desde la fecha dada", () => {
  // 2026-02-09 es lunes (getDay()===1): se queda igual.
  assert.deepEqual(primerDia("2026-02-09", 1), { y: 2026, mo: 2, d: 9 });
  // Desde ese lunes, el primer miércoles (3) es el 11.
  assert.deepEqual(primerDia("2026-02-09", 3), { y: 2026, mo: 2, d: 11 });
  // Desde un martes (10), el primer lunes es el 16 de la semana siguiente.
  assert.deepEqual(primerDia("2026-02-10", 1), { y: 2026, mo: 2, d: 16 });
});

test("fechaISOLocal: formatea en YYYY-MM-DD con ceros", () => {
  assert.equal(fechaISOLocal(new Date(2026, 0, 5)), "2026-01-05");
});

test("escICS: escapa comas, puntos y coma, barras y saltos de línea", () => {
  assert.equal(escICS("A, B; C"), "A\\, B\\; C");
  assert.equal(escICS("x\\y"), "x\\\\y");
  assert.equal(escICS("l1\nl2"), "l1\\nl2");
});

test("plegarICS: líneas cortas no se tocan", () => {
  assert.equal(plegarICS("SUMMARY:Cálculo"), "SUMMARY:Cálculo");
});

test("plegarICS: líneas largas se cortan con continuación (espacio inicial)", () => {
  const linea = "X".repeat(200);
  const out = plegarICS(linea);
  assert.ok(out.includes("\r\n "), "debe insertar continuación de línea");
  // Al quitar los cortes se recupera el contenido original.
  assert.equal(out.replace(/\r\n /g, ""), linea);
});

/* ---------------- geometría: intersección de circunferencias ---------------- */
test("geoInterseccion: dos círculos que se cruzan dan 2 puntos", () => {
  // Centros en (0,0) y (2,0), ambos radio 2: se cruzan en (1, ±√3).
  const pts = geoInterseccion(0, 0, 2, 2, 0, 2);
  assert.equal(pts.length, 2);
  const xs = pts.map(p => p[0]);
  const ys = pts.map(p => p[1]).sort((a, b) => a - b);
  assert.ok(xs.every(x => Math.abs(x - 1) < 1e-9));
  assert.ok(Math.abs(ys[0] + Math.sqrt(3)) < 1e-9);
  assert.ok(Math.abs(ys[1] - Math.sqrt(3)) < 1e-9);
});

test("geoInterseccion: círculos tangentes dan 1 punto", () => {
  // Centros en (0,0) y (4,0), radio 2 cada uno: tangentes en (2,0).
  const pts = geoInterseccion(0, 0, 2, 4, 0, 2);
  assert.equal(pts.length, 1);
  assert.ok(Math.abs(pts[0][0] - 2) < 1e-9 && Math.abs(pts[0][1]) < 1e-9);
});

test("geoInterseccion: sin intersección (muy lejos o uno dentro del otro)", () => {
  assert.deepEqual(geoInterseccion(0, 0, 1, 10, 0, 1), []); // separados
  assert.deepEqual(geoInterseccion(0, 0, 5, 0, 0, 1), []);  // concéntricos distinto radio
  assert.deepEqual(geoInterseccion(0, 0, 2, 0, 0, 2), []);  // concéntricos (d===0)
});

/* ---------------- Orden de horarios del generador ---------------- */
const sx = (dia, h0, h1) => ({ dia, ini: h0 * 60, fin: h1 * 60 });

test("metricasSemana: huecos, extremos y promedios por día", () => {
  const m = metricasSemana([sx("LU", 7, 9), sx("LU", 11, 13), sx("MI", 9, 11)]);
  assert.equal(m.dias, 2);
  assert.equal(m.huecos, 120);
  assert.equal(m.huecoMax, 120);
  assert.equal(m.ini, 7 * 60);
  assert.equal(m.fin, 13 * 60);
  assert.equal(m.iniProm, 8 * 60);      // (7 + 9) / 2
  assert.equal(m.jornada, 6 * 60 + 2 * 60);
  assert.equal(metricasSemana([]).dias, 0);
});

test("metricasSemana: sesiones solapadas no cuentan hueco negativo", () => {
  const m = metricasSemana([sx("LU", 7, 10), sx("LU", 9, 11), sx("LU", 12, 13)]);
  assert.equal(m.huecos, 60);
});

test("claveOrden «tarde»: a igual peor día, gana el que entra tarde más días", () => {
  const unDia = metricasSemana([sx("LU", 7, 9), sx("MA", 7, 9), sx("MI", 7, 9)]);
  const variosTarde = metricasSemana([sx("LU", 7, 9), sx("MA", 11, 13), sx("MI", 11, 13)]);
  assert.ok(compararClaves(claveOrden("tarde", variosTarde), claveOrden("tarde", unDia)) < 0);
});

test("claveOrden: los docentes priorizados van antes que el criterio", () => {
  const malo = metricasSemana([sx("LU", 7, 9), sx("LU", 14, 16)]);
  const bueno = metricasSemana([sx("LU", 7, 9), sx("LU", 9, 11)]);
  assert.ok(compararClaves(claveOrden("huecos", malo, { prio: 1 }), claveOrden("huecos", bueno, { prio: 0 })) < 0);
  assert.ok(compararClaves(claveOrden("huecos", bueno), claveOrden("huecos", malo)) < 0);
});

test("claveOrden «huecos»: a igual hueco total, gana el de menos días", () => {
  const dos = metricasSemana([sx("LU", 7, 9), sx("MI", 7, 9)]);
  const tres = metricasSemana([sx("LU", 7, 9), sx("MI", 7, 9), sx("VI", 7, 9)]);
  assert.ok(compararClaves(claveOrden("huecos", dos), claveOrden("huecos", tres)) < 0);
});

test("crearTopK: guarda los k mejores, ordenados y estables", () => {
  const top = crearTopK(3);
  const datos = [5, 1, 9, 3, 7, 1, 2];
  datos.forEach((v, i) => top.agregar([v], `${v}#${i}`));
  assert.deepEqual(top.orden(), ["1#1", "1#5", "2#6"]);
  assert.ok(top.lleno);
  assert.deepEqual(top.peorClave(), [2]);
  assert.ok(top.admite([1]) && !top.admite([2]) && !top.admite([4]));
});

test("crearTopK: coincide con ordenar todo y cortar (aleatorio)", () => {
  let x = 12345;
  const azar = () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let r = 0; r < 20; r++) {
    const k = 1 + Math.floor(azar() * 10), n = Math.floor(azar() * 60);
    const v = Array.from({ length: n }, () => [Math.floor(azar() * 8), Math.floor(azar() * 8)]);
    const top = crearTopK(k);
    v.forEach((c, i) => top.agregar(c, i));
    const esperado = v.map((c, i) => ({ c, i })).sort((a, b) => compararClaves(a.c, b.c) || a.i - b.i).slice(0, k).map((o) => o.i);
    assert.deepEqual(top.orden(), esperado);
  }
});

/* ---------------- Probabilidad de cupo en tu cita ---------------- */
test("interpTabla: interpola y se queda en los extremos", () => {
  assert.equal(interpTabla([0, 10], [0, 1], 5), 0.5);
  assert.equal(interpTabla([0, 10], [0, 1], -3), 0);
  assert.equal(interpTabla([0, 10], [0, 1], 99), 1);
  assert.equal(interpTabla([0, 2, 4], [0, 1, 3], 3), 2);
});

test("avanceDeHoras: 0 antes de abrir y nunca pasa de 1", () => {
  const cal = { h: [0, 10, 20], p: [0, 0.5, 1] };
  assert.equal(avanceDeHoras(cal, -1), 0);
  assert.equal(avanceDeHoras(cal, 5), 0.25);
  assert.equal(avanceDeHoras(cal, 50), 1);
});

test("probCupo: baja a medida que avanza la inscripción y con grupos más llenos", () => {
  const pj = [0.1, 0.5, 1], calib = { coef: [1.2, 0.3], intercepto: -0.5 };
  const lento = [0.05, 0.2, 0.4], rapido = [0.5, 1, 1];
  const a = probCupo(rapido, pj, 30, calib, 0.05), b = probCupo(rapido, pj, 30, calib, 0.6);
  assert.ok(a > b, "más avance, menos probabilidad");
  assert.ok(probCupo(lento, pj, 30, calib, 0.6) > b, "un grupo lento conserva más cupo");
  assert.ok(a > 0 && a < 1);
  assert.equal(probCupo(null, pj, 30, calib, 0.5), null);
  assert.equal(probCupo(lento, pj, 0, calib, 0.5), null);
});

test("probConjunta: multiplica y cuenta los grupos sin dato", () => {
  const r = probConjunta([0.5, 0.8, null]);
  assert.ok(Math.abs(r.p - 0.4) < 1e-12);
  assert.equal(r.sinDato, 1);
});

test("claveOrden «cupo»: más probable va primero", () => {
  const m = metricasSemana([]);
  assert.ok(compararClaves(claveOrden("cupo", m, { cupo: 0.9 }), claveOrden("cupo", m, { cupo: 0.2 })) < 0);
});
