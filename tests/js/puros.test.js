/* Pruebas de las funciones puras de js/puros.js.
   Se escriben con el runner nativo de Node (node:test + node:assert), que no
   necesita instalar nada: ejecuta  npm run test:node  (o  node --test tests/js/).
   Vitest también reconoce este estilo, así que  npm test  los corre igual una
   vez instalado. */
const { test } = require("node:test");
const assert = require("node:assert/strict");

const {
  parseCSV, sesionesChocan, paresEnConflicto,
  colorPlan, aclarar, etiquetaPeriodo, etiquetaAct, firmaDe, etiquetaFam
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
test("etiquetaPeriodo: base 2026-2 y avance de semestres", () => {
  assert.equal(etiquetaPeriodo(0), "2026-2"); // semestre actual
  assert.equal(etiquetaPeriodo(1), "2027-1"); // siguiente
  assert.equal(etiquetaPeriodo(2), "2027-2");
  assert.equal(etiquetaPeriodo(3), "2028-1");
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
