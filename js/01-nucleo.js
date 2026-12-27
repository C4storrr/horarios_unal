/* ============================================================================
   Núcleo: utilidades, pensum, estado y carga de datos
   ---------------------------------------------------------------------------
   Parte de la planilla de horarios de la UNAL. Antes todo esto vivia en un
   unico <script> dentro de index.html; se separo por responsabilidad en
   varios archivos js/0N-*.js. OJO: NO son modulos ES. Siguen compartiendo UN
   solo ambito global, igual que cuando era un solo archivo: cada archivo ve
   las constantes, el estado y las funciones de los demas. Por eso el ORDEN de
   carga en index.html importa y debe respetarse (ver los <script> alli).

   Secciones 1-9: helpers generales, PENSUM de Ingeniería Civil, casillas del
   componente flexible, avance del estudiante (APROBADAS), el ESTADO global
   compartido (MATERIAS, HISTORIAL, seleccion, grafico, modoTend...), el rango
   de tiempo de las tendencias, el modelo de carga (ingerirHorarios,
   calcularFamilias), la carga bajo demanda de libre eleccion y cargarDatos().
   Debe cargarse PRIMERO (despues de puros.js): define el estado y las
   constantes que el resto de archivos leen y escriben.
   ========================================================================== */

/* ================= Utilidades ================= */
/* Las funciones puras (color OKLCH, periodo académico, actividades, parseCSV y
   la lógica de choques de horario) viven ahora en js/puros.js, que se carga
   ANTES que este archivo y las deja como globales. Esto permite probarlas con
   Vitest sin DOM. No las redefinas aquí: edítalas en js/puros.js.
   Globales que vienen de puros.js: oklchALineal, colorPlan, aclarar,
   GRADIENTE_PLAN, PERIODO_BASE, etiquetaPeriodo, NOMBRE_POR_DEFECTO,
   ACTIVIDADES, etiquetaAct, firmaDe, etiquetaFam, parseCSV, sesionesChocan,
   paresEnConflicto. */
const $ = s => document.querySelector(s);
const REPO_RAW = "https://raw.githubusercontent.com/aroberto-ux/horarios_unal/main/";
const DIA_HOY = ["DOMINGO","LUNES","MARTES","MIÉRCOLES","JUEVES","VIERNES","SÁBADO"][new Date().getDay()];
const DIAS = ["LUNES","MARTES","MIÉRCOLES","JUEVES","VIERNES","SÁBADO"];
/* Colores de las asignaturas, a juego con el acento verde del sitio: tonos
   de la naturaleza (verde azulado, cielo, ámbar, lima, naranja, verde, azul y
   coral), sin morados ni fucsias, todos de la misma luminosidad para que se
   lean igual sobre negro y sobre blanco. Vecinos en la lista = tonos lejanos,
   así dos materias seguidas no se confunden. La grilla no los usa tal cual:
   los mezcla con el color del texto del tema (ver .bloque en
   css/portfolio-theme.css), así el contraste aguanta en ambos temas. */
const PALETA = ["#2dd4bf","#fbbf24","#38bdf8","#fb923c","#a3e635","#60a5fa","#f87171","#4ade80"];

/* Paleta de los semestres del plan futuro. Se usa en dos sitios que deben
   coincidir visualmente:
     · el puntito de color de la cabecera de cada columna del planeador,
     · el borde derecho y la etiqueta «P1», «P2»… de las cajas de la malla. */
/* (Ya no se usa: ver colorPlan() en js/puros.js. Se deja por si se quiere volver a colores sueltos.) */
const PALETA_PLAN = [
  "#2dd4bf", "#fbbf24", "#38bdf8", "#fb923c", "#a3e635", "#60a5fa",
  "#f87171", "#4ade80", "#5eead4", "#fcd34d", "#7dd3fc", "#fdba74"
];

/* Lee un color del tema actual (variables CSS de portfolio-theme.css). */
function colorTema(nombre, reserva){
  const v = getComputedStyle(document.documentElement).getPropertyValue(nombre).trim();
  return v || reserva || "#8a8794";
}

/* Ajusta Chart.js al tema: texto apagado, retícula fina, Inter y avisos
   (tooltips) con la superficie del tema. Se llama antes de cada gráfica y
   cuando cambia el tema. */
function temaGraficas(){
  if(typeof Chart === "undefined") return;
  const d = Chart.defaults;
  d.color = colorTema("--muted");
  d.borderColor = colorTema("--cuadricula");
  d.font.family = '"Inter", ui-sans-serif, system-ui, sans-serif';
  d.font.size = 11;
  const tt = d.plugins.tooltip;
  tt.backgroundColor = colorTema("--surface");
  tt.titleColor = colorTema("--title");
  tt.bodyColor = colorTema("--text");
  tt.borderColor = colorTema("--border");
  tt.borderWidth = 1;
  tt.cornerRadius = 0;
  tt.padding = 10;
  tt.titleFont = {family:'"IBM Plex Mono", ui-monospace, monospace', size:11, weight:"500"};
  d.plugins.legend.labels.boxWidth = 10;
  d.plugins.legend.labels.boxHeight = 10;
}

/* ---- Analítica: helper único para no repetir el chequeo de gtag ---- */
function evento(nombre, params){
  if(typeof gtag === "function") gtag('event', nombre, params||{});
}

async function traer(nombre){
  const ts = Date.now();
  try{
    const r = await fetch(`${nombre}?ts=${ts}`, {cache:"no-store"});
    if(r.ok) return r;
    throw 0;
  }catch(e){
    const r = await fetch(`${REPO_RAW}${nombre}?ts=${ts}`, {cache:"no-store"});
    if(!r.ok) throw new Error(`No pude leer ${nombre}`);
    return r;
  }
}

/* Misma clave que normalizar_nombre() en prediccion/datos.py: sin tildes,
   en mayúsculas, solo letras y espacios. */
const claveDocente = n => (n||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"")
  .toUpperCase().replace(/[^A-Z ]+/g," ").replace(/\s+/g," ").trim();

/* Opcional: si falta o viene dañado, la página sigue sin las inferencias. */
async function cargarInferencias(){
  try{
    const doc = await (await traer("prediccion/inferencias.json")).json();
    return doc && doc.v ? doc : null;
  }catch(e){ return null; }
}

/* «1000004-B» + «(3) Grupo 3» → «1000004|3»: la clave de los scripts de
   prediccion/ (sin el sufijo de sede, con el número del grupo). */
function claveModelo(codigo, grupo){
  const n = /^\((\d+)\)/.exec(String(grupo||"").trim());
  return n ? `${String(codigo).split("-")[0]}|${Number(n[1])}` : null;
}

/* Opcional: si falta o viene dañado, la página sigue igual, sin barras. */
async function cargarIndiceDoc(){
  try{
    const doc = await (await traer("prediccion/indice.json")).json();
    return doc && doc.d ? new Map(Object.entries(doc.d)) : null;
  }catch(e){ return null; }
}

async function cargarCSV(nombre){ return parseCSV(await (await traer(nombre)).text()); }

/* series.json: el historial ya colapsado por corrida y delta-codificado.
   Pesa ~130 KB contra los 3 MB de cupos_historial.csv, y el CSV crece ~50 KB
   por snapshot. Si el archivo todavía no existe (repo sin regenerar), se
   vuelve al camino viejo para no dejar la página sin datos. */
function expandirSeries(doc){
  const H = new Map();
  const MIN = 60000;
  for(const [k, s] of Object.entries(doc.series||{})){
    const pts = [{t:new Date(s.t0*MIN), cupos:s.c0}];
    let t=s.t0, c=s.c0;
    const dt=s.dt||[], dc=s.dc||[];
    for(let i=0;i<dt.length;i++){
      t+=dt[i]; c+=dc[i];
      pts.push({t:new Date(t*MIN), cupos:c});
    }
    H.set(k, pts);
  }
  return H;
}

async function cargarHistorial(){
  try{
    const doc = await (await traer("series.json")).json();
    if(!doc || !doc.series) throw 0;
    return {historial: expandirSeries(doc), nSnap: doc.n_snapshots || 0};
  }catch(e){
    return cargarHistorialCSV();
  }
}

async function cargarHistorialCSV(){
  const hist = await cargarCSV("cupos_historial.csv");
  const porGrupo = new Map();
  for(const f of hist){
    const cupos = numCupos(f.cupos_disponibles);
    if(cupos===null) continue;
    const ts = f.ts_lectura || f.fecha_hora;
    const t = new Date(ts);
    if(isNaN(+t)) continue;
    const k = `${f.codigo}|${f.grupo}`;
    const corrida = f.run_id || ts;
    if(!porGrupo.has(k)) porGrupo.set(k, new Map());
    const puntos = porGrupo.get(k);
    const previo = puntos.get(corrida);
    if(!previo) puntos.set(corrida, {t, cupos});
    else { previo.cupos = Math.min(previo.cupos, cupos); if(t < previo.t) previo.t = t; }
  }
  const H = new Map();
  for(const [k, puntos] of porGrupo) H.set(k, [...puntos.values()].sort((a,b)=>a.t-b.t));
  return {historial: H, nSnap: new Set(hist.map(f=>f.run_id||f.ts_lectura||f.fecha_hora)).size};
}

/* aMin, deMin y numCupos viven ahora en js/puros.js (funciones puras, con tests). */
const fmtFecha = d => d.toLocaleString("es-CO",{timeZone:"America/Bogota",day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit"});
const fmtFechaCorta = d => d.toLocaleDateString("es-CO",{timeZone:"America/Bogota",day:"numeric",month:"short"});

/* ================= Pensum: Ingeniería Civil (plan 2542) =================
   Transcrito de la malla curricular del 19/04/2016 (Acuerdo 257 de 2008 del
   Consejo Académico; Acuerdo 026 de 2015 del Consejo de Facultad).

   Los prerrequisitos salen de las flechas del diagrama, incluidos los ocho
   conectores numerados que saltan de un extremo a otro de la hoja:
     1 Fund. de ecología → Saneamiento ambiental    5 Cálc. varias var. → Mec. de sólidos
     2 Álgebra lineal    → Estática                 6 Cálc. varias var. → Mec. de fluidos
     3 Álgebra lineal    → Ing. de transporte       7 Estática          → Mec. de fluidos
     4 Cálculo integral  → Ingeniería económica     8 Materiales p/const→ Diseño estructural

   Ojo con el canal horizontal que corre bajo la fila 5: lleva dos líneas
   distintas, Ing. económica → Ing. de transporte y luego Ing. de transporte →
   Preparación y evaluación de proyectos. No es una sola línea de punta a punta.

   Comprobación: los créditos por semestre que salen de esta tabla dan
   18-18-17-18-18-19-18-18-18-18 (+20 de nivelación) = 180, igual que los
   totales impresos al pie de la malla. Aun así, la fuente que manda es el SIA:
   si encuentras una diferencia, corrígela aquí y avísale al repo.

   Campos: sem (0 = nivelación), cr, comp (P/B/C/L), agr (agrupación),
   req (prerrequisitos; un arreglo anidado significa "cualquiera de"),
   ca ({n, comp} = créditos aprobados exigidos de ese componente). */
const MAT = "Matemáticas y estadística", ICB = "Ingeniería civil básica disciplinar";
const PENSUM = {
  /* --- Nivelación --- */
  "1000001":{nom:"Matemáticas básicas",     sem:0, cr:4, comp:"P", agr:"Matemática básica"},
  "1000002":{nom:"Lecto-escritura",         sem:0, cr:4, comp:"P", agr:"Lecto-escritura"},
  "1000044":{nom:"Inglés I",                sem:0, cr:3, comp:"P", agr:"Lengua extranjera"},
  "1000045":{nom:"Inglés II",               sem:0, cr:3, comp:"P", agr:"Lengua extranjera", req:[["1000044","1000052"]]},
  "1000046":{nom:"Inglés III",              sem:0, cr:3, comp:"P", agr:"Lengua extranjera", req:[["1000045","1000049","1000052"]]},
  "1000047":{nom:"Inglés IV",               sem:0, cr:3, comp:"P", agr:"Lengua extranjera", req:[["1000046","1000050","1000053"]]},
  "1000049":{nom:"Inglés II (virtual)",     sem:0, cr:3, comp:"P", agr:"Lengua extranjera", opt:true, req:[["1000044","1000052"]]},
  "1000050":{nom:"Inglés III (virtual)",    sem:0, cr:3, comp:"P", agr:"Lengua extranjera", opt:true, req:[["1000045","1000049","1000052"]]},
  "1000051":{nom:"Inglés IV (virtual)",     sem:0, cr:3, comp:"P", agr:"Lengua extranjera", opt:true, req:[["1000046","1000050","1000053"]]},
  "1000052":{nom:"Inglés intensivo I y II", sem:0, cr:6, comp:"P", agr:"Lengua extranjera", opt:true},
  "1000053":{nom:"Inglés intensivo III y IV",sem:0,cr:6, comp:"P", agr:"Lengua extranjera", opt:true, req:[["1000045","1000049","1000052"]]},

  /* --- Semestre I --- */
  "1000011":{nom:"Fundamentos de ecología", sem:1, cr:3, comp:"B", agr:"Química y biología"},
  "1000004":{nom:"Cálculo diferencial",     sem:1, cr:4, comp:"B", agr:MAT},
  "1000024":{nom:"Principios de química",   sem:1, cr:3, comp:"B", agr:"Química y biología"},
  "2015711":{nom:"Dibujo básico",           sem:1, cr:3, comp:"B", agr:"Expresión gráfica"},
  "2026186":{nom:"Introducción a la ingeniería civil", sem:1, cr:3, comp:"C", agr:ICB},

  /* --- Semestre II --- */
  "1000003":{nom:"Álgebra lineal",          sem:2, cr:4, comp:"B", agr:MAT, req:["1000004"]},
  "1000005":{nom:"Cálculo integral",        sem:2, cr:4, comp:"B", agr:MAT, req:["1000004"]},
  "1000019":{nom:"Fundamentos de mecánica", sem:2, cr:4, comp:"B", agr:"Física", req:["1000004"]},

  /* --- Semestre III --- */
  "1000006":{nom:"Cálculo en varias variables", sem:3, cr:4, comp:"B", agr:MAT, req:["1000005"]},
  "1000013":{nom:"Probabilidad y estadística fundamental", sem:3, cr:3, comp:"B", agr:MAT, req:["1000004"]},
  "2026134":{nom:"Estática",                sem:3, cr:3, comp:"C", agr:ICB, req:["1000019","1000003"]},
  "2015958":{nom:"Geomática básica",        sem:3, cr:4, comp:"C", agr:ICB, req:["2015711","2026186"]},
  "2015703":{nom:"Ingeniería económica",    sem:3, cr:3, comp:"B", agr:"Economía y finanzas", req:["1000005"]},

  /* --- Semestre IV --- */
  "1000007":{nom:"Ecuaciones diferenciales",sem:4, cr:4, comp:"B", agr:MAT, req:["1000006","1000003"]},
  "2015948":{nom:"Dinámica",                sem:4, cr:3, comp:"C", agr:ICB, req:["2026134"]},
  "2015956":{nom:"Geología",                sem:4, cr:3, comp:"C", agr:ICB, req:["2015958"]},
  "2015957":{nom:"Geomática aplicada",      sem:4, cr:4, comp:"C", agr:ICB, req:["2015958"]},

  /* --- Semestre V --- */
  "2015966":{nom:"Mecánica de fluidos",     sem:5, cr:4, comp:"C", agr:ICB, req:["1000007","1000006","2026134"]},
  "2015968":{nom:"Mecánica de sólidos",     sem:5, cr:4, comp:"C", agr:ICB, req:["2026134","1000006"]},
  "2015965":{nom:"Materiales para construcción", sem:5, cr:4, comp:"C", agr:ICB, req:["2015956"]},

  /* --- Semestre VI --- */
  "2015961":{nom:"Hidráulica básica",       sem:6, cr:4, comp:"C", agr:"Hidráulica", req:["2015966"]},
  "2015978":{nom:"Hidrología",              sem:6, cr:3, comp:"C", agr:ICB, req:["2015966","1000013"]},
  "2015941":{nom:"Análisis estructural básico", sem:6, cr:3, comp:"C", agr:"Estructuras", req:["2015968"]},
  "2015969":{nom:"Mecánica de suelos",      sem:6, cr:3, comp:"C", agr:"Geotecnia", req:["2015968"]},
  "2026138":{nom:"Ingeniería de transporte",sem:6, cr:3, comp:"C", agr:"Vías y transporte", req:["2015703","1000003"]},

  /* --- Semestre VII --- */
  "2015954":{nom:"Estructuras hidráulicas", sem:7, cr:3, comp:"C", agr:"Hidráulica", req:["2015961"]},
  "2015938":{nom:"Acueductos",              sem:7, cr:3, comp:"C", agr:"Saneamiento básico", req:["2015961"]},
  "2015940":{nom:"Análisis estructural aplicado", sem:7, cr:3, comp:"C", agr:"Estructuras", req:["2015941"]},
  "2015959":{nom:"Geotecnia",               sem:7, cr:3, comp:"C", agr:"Geotecnia", req:["2015969"]},
  "2015963":{nom:"Ingeniería de tránsito",  sem:7, cr:3, comp:"C", agr:"Vías y transporte", req:["2026138"]},

  /* --- Semestre VIII --- */
  "2015973":{nom:"Saneamiento ambiental",   sem:8, cr:3, comp:"C", agr:"Saneamiento básico", req:["2015938","1000011"]},
  "2015939":{nom:"Alcantarillados",         sem:8, cr:3, comp:"C", agr:"Saneamiento básico", req:["2015938","2015978"]},
  "2015950":{nom:"Diseño estructural",      sem:8, cr:3, comp:"C", agr:"Estructuras", req:["2015940","2015965"]},
  "2015971":{nom:"Pavimentos",              sem:8, cr:3, comp:"C", agr:"Geotecnia", req:["2015959","2015965"]},
  "2015949":{nom:"Diseño geométrico de vías", sem:8, cr:3, comp:"C", agr:"Vías y transporte", req:["2015963","2015957"]},

  /* --- Semestre IX --- */
  "2015955":{nom:"Fundamentos de construcción", sem:9, cr:3, comp:"C", agr:"Construcción", ca:{n:67, comp:"C"}},
  "2026135":{nom:"Ingeniería civil sostenible", sem:9, cr:3, comp:"C", agr:ICB, ca:{n:77, comp:"C"}},
  "2015972":{nom:"Preparación y evaluación de proyectos de infraestructura", sem:9, cr:3, comp:"B", agr:"Economía y finanzas", req:["2026138"]},

  /* --- Semestre X --- */
  "2015296":{nom:"Trabajo de grado",        sem:10, cr:6, comp:"C", agr:"Asignaturas especiales", opt:true, ca:{n:77, comp:"C"}},
  "2015299":{nom:"Trabajo de grado (posgrado MAPI)", sem:10, cr:6, comp:"C", agr:"Asignaturas especiales", opt:true, ca:{n:77, comp:"C"}},

  /* --- Optativas de Construcción de obras civiles (semestre X) --- */
  "2015943":{nom:"Construcción de edificaciones", sem:10, cr:3, comp:"C", agr:"Construcción", opt:true, req:["2015955"]},
  "2015944":{nom:"Construcción de infraestructura vial", sem:10, cr:3, comp:"C", agr:"Construcción", opt:true, req:["2015955"]},
  "2015945":{nom:"Construcción de obras fluviales y litorales", sem:10, cr:3, comp:"C", agr:"Construcción", opt:true, req:["2015955"]},

  /* --- Electiva técnica (semestre V): 28 créditos disciplinares --- */
  "2015977":{nom:"Transporte sostenible",   sem:6, cr:3, comp:"C", agr:"Electiva técnica", opt:true, ca:{n:28, comp:"C"}},
  "2026136":{nom:"Tecnología del concreto", sem:6, cr:3, comp:"C", agr:"Electiva técnica", opt:true, ca:{n:28, comp:"C"}},
  "2024045":{nom:"Taller de proyectos interdisciplinarios", sem:6, cr:3, comp:"C", agr:"Electiva técnica", opt:true, ca:{n:28, comp:"C"}},
  "2015975":{nom:"Taller de experimentación y modelación", sem:6, cr:3, comp:"C", agr:"Electiva técnica", opt:true, ca:{n:28, comp:"C"}},
  "2026137":{nom:"Pacificación del tráfico", sem:6, cr:3, comp:"C", agr:"Electiva técnica", opt:true, ca:{n:28, comp:"C"}},
  "2015952":{nom:"Métodos numéricos para ingeniería civil", sem:6, cr:3, comp:"C", agr:"Electiva técnica", opt:true, ca:{n:28, comp:"C"}},
  "2015967":{nom:"Mecánica de rocas",       sem:6, cr:3, comp:"C", agr:"Electiva técnica", opt:true, ca:{n:28, comp:"C"}},
  "2022760":{nom:"Gestión en construcción", sem:6, cr:3, comp:"C", agr:"Electiva técnica", opt:true, ca:{n:28, comp:"C"}},
  "2015229":{nom:"Colombia contemporánea",  sem:6, cr:3, comp:"C", agr:"Electiva técnica", opt:true, ca:{n:28, comp:"C"}},
  "2016183":{nom:"Análisis de incertidumbre en ingeniería civil", sem:6, cr:3, comp:"C", agr:"Electiva técnica", opt:true, ca:{n:28, comp:"C"}},

  /* --- Herramientas de ingeniería: optativas "A" (sem II) y "B" (sem V) --- */
  "2015734":{nom:"Programación de computadores", sem:2, cr:3, comp:"B", agr:"Herramientas de ingeniería", opt:true},
  "2016375":{nom:"Programación orientada a objetos", sem:2, cr:3, comp:"B", agr:"Herramientas de ingeniería", opt:true},
  "2025971":{nom:"Optimización",            sem:5, cr:3, comp:"B", agr:"Herramientas de ingeniería", opt:true},
  "2025970":{nom:"Modelos y simulación",    sem:5, cr:3, comp:"B", agr:"Herramientas de ingeniería", opt:true},
  "2017293":{nom:"Modelación matemática",   sem:5, cr:3, comp:"B", agr:"Herramientas de ingeniería", opt:true},
  "2015942":{nom:"Aplicación de elementos finitos", sem:5, cr:3, comp:"B", agr:"Herramientas de ingeniería", opt:true},
  "2015970":{nom:"Métodos numéricos",       sem:5, cr:3, comp:"B", agr:"Herramientas de ingeniería", opt:true},
  "2022761":{nom:"SIG para ingeniería civil", sem:5, cr:3, comp:"B", agr:"Herramientas de ingeniería", opt:true},

  /* --- Prácticas: 70 % del plan = 126 créditos --- */
  "2016762":{nom:"Práctica estudiantil I",  sem:10, cr:3, comp:"C", agr:"Asignaturas especiales", opt:true, ca:{n:126, comp:"TOT"}},
  "2016763":{nom:"Práctica estudiantil II", sem:10, cr:6, comp:"C", agr:"Asignaturas especiales", opt:true, ca:{n:126, comp:"TOT"}},
  "1000070":{nom:"Práctica Colombia I",     sem:10, cr:3, comp:"C", agr:"Asignaturas especiales", opt:true, ca:{n:126, comp:"TOT"}},
  "1000071":{nom:"Práctica Colombia II",    sem:10, cr:6, comp:"C", agr:"Asignaturas especiales", opt:true, ca:{n:126, comp:"TOT"}}
};

/* Créditos que exige el plan por componente (Acuerdo 026 de 2015). */
const META = {B:48, C:96, L:36, TOT:180};
const NOMBRE_COMP = {P:"Nivelación", B:"Fundamentación", C:"Disciplinar", L:"Libre elección"};
const ROMANOS = ["Nivel.","I","II","III","IV","V","VI","VII","VIII","IX","X"];
/* ================= Casillas del componente flexible =================
   La malla dibuja 17 casillas que no tienen código fijo: las electivas de
   libre elección y las optativas. Se listan aquí para que el avance incluya
   los 36 créditos de libre elección, que si no quedarían siempre en 0.

   Las que llevan `grupo` sí tienen asignaturas con código en el catálogo
   (herramientas de ingeniería, electiva técnica, construcción de obras
   civiles, trabajo de grado): esas se marcan solas cuando apruebas una de
   ellas, y sus créditos los aporta la asignatura real, no la casilla, para no
   contarlos dos veces. Las de libre elección no tienen código en ninguna
   parte, así que se marcan a mano.

   Suma de libre elección: 2+3+4+3+3+3 + 9 (prof. IX) + 6 (prof. X) + 3 = 36. */
const RANURAS = [
  {id:"ELEC1",  sem:1,  cr:2, comp:"L", agr:"Humanidades",                nom:"Electiva"},
  {id:"ELEC2",  sem:2,  cr:3, comp:"L", agr:"Humanidades",                nom:"Electiva"},
  {id:"ELEC4",  sem:4,  cr:4, comp:"L", agr:"Física",                     nom:"Electiva"},
  {id:"ELEC5",  sem:5,  cr:3, comp:"L", agr:"Herramientas de ingeniería", nom:"Electiva"},
  {id:"ELEC7",  sem:7,  cr:3, comp:"L", agr:"Electiva técnica",           nom:"Electiva"},
  {id:"ELEC8",  sem:8,  cr:3, comp:"L", agr:"Economía y finanzas",        nom:"Electiva"},
  {id:"ELEC10", sem:10, cr:3, comp:"L", agr:"Economía y finanzas",        nom:"Electiva"},
  /* Electivas de profundización: 60 % del plan aprobado = 108 créditos */
  {id:"PROF9A", sem:9,  cr:3, comp:"L", agr:"Profundización", nom:"Electiva de ing. civil", ca:{n:108, comp:"TOT"}},
  {id:"PROF9B", sem:9,  cr:3, comp:"L", agr:"Profundización", nom:"Electiva de ing. civil", ca:{n:108, comp:"TOT"}},
  {id:"PROF9C", sem:9,  cr:3, comp:"L", agr:"Profundización", nom:"Electiva de ing. civil", ca:{n:108, comp:"TOT"}},
  {id:"PROF10A",sem:10, cr:3, comp:"L", agr:"Profundización", nom:"Electiva de ing. civil", ca:{n:108, comp:"TOT"}},
  {id:"PROF10B",sem:10, cr:3, comp:"L", agr:"Profundización", nom:"Electiva de ing. civil", ca:{n:108, comp:"TOT"}},
  /* Optativas: las cubre una asignatura con código del catálogo */
  {id:"HERRA",  sem:2,  cr:3, comp:"B", agr:"Herramientas de ingeniería", nom:"Herramientas de ing. \u00abA\u00bb", grupo:"herr"},
  {id:"HERRB",  sem:5,  cr:3, comp:"B", agr:"Herramientas de ingeniería", nom:"Herramientas de ing. \u00abB\u00bb", grupo:"herr"},
  {id:"ETEC",   sem:6,  cr:3, comp:"C", agr:"Electiva técnica", nom:"Electiva técnica", grupo:"tec",   ca:{n:28, comp:"C"}},
  {id:"COBRAS", sem:10, cr:3, comp:"C", agr:"Construcción", nom:"Construcción de obras civiles", grupo:"const"},
  {id:"TGRADO", sem:10, cr:6, comp:"C", agr:"Asignaturas especiales", nom:"Trabajo de grado", grupo:"grado", ca:{n:77, comp:"C"}}
];
const RANURA = Object.fromEntries(RANURAS.map(r=>[r.id, r]));
const GRUPOS_RANURA = {
  herr : ["2015734","2016375","2025971","2025970","2017293","2015942","2015970","2022761"],
  tec  : ["2015977","2026136","2024045","2015975","2026137","2015952","2015967","2022760","2015229","2016183"],
  const: ["2015943","2015944","2015945"],
  grado: ["2015296","2015299"]
};

/* Tope de créditos por semestre. El SIA lo calcula con el PAPA; 24 es el
   máximo habitual, así que solo sirve de alerta, no de bloqueo. */
const TOPE_CREDITOS = 24;

/* Los códigos del SIA traen sufijos de sede ("1000004-B"). El pensum se
   indexa por el código pelado para que ambos casen. */
/* nc() (código pelado) vive ahora en js/puros.js. */
const plan = c => PENSUM[nc(c)] || null;

/* Materias que dependen de una dada, para medir cuánto desbloquea aprobarla. */
const DEPENDE_DE = (()=>{
  const m = new Map();
  for(const [cod,d] of Object.entries(PENSUM)){
    for(const r of (d.req||[])) for(const p of [].concat(r)){
      if(!m.has(p)) m.set(p, new Set());
      m.get(p).add(cod);
    }
  }
  return m;
})();
/* Cuántas materias se abren, directa o indirectamente, al aprobar una.
   El grafo no cambia en toda la sesión, así que se memoiza: el ordenamiento
   de la lista llama a esto una vez por comparación. */
const CACHE_ALCANCE = new Map();
function alcance(cod){
  const c = nc(cod);
  if(CACHE_ALCANCE.has(c)) return CACHE_ALCANCE.get(c);
  const visto = new Set();
  (function baja(x){
    for(const h of (DEPENDE_DE.get(x) || [])){
      if(visto.has(h)) continue;
      visto.add(h); baja(h);
    }
  })(c);
  CACHE_ALCANCE.set(c, visto.size);
  return visto.size;
}

/* ================= Avance del estudiante ================= */
const avanceAlmacen = {
  leer(){ try{ return new Set(JSON.parse(localStorage.getItem("avanceUNAL")||"[]")); }catch(e){ return new Set(); } },
  guardar(s){ try{ localStorage.setItem("avanceUNAL", JSON.stringify([...s])); }catch(e){} }
};
let APROBADAS = avanceAlmacen.leer();   // códigos pelados

/* Qué asignatura real cubre cada casilla optativa. Si apruebas dos
   herramientas de ingeniería, la primera llena la casilla "A" y la segunda
   la "B"; el orden es el del plan, no importa cuál sea cuál. */
function asignacionRanuras(){
  const mapa = new Map();
  for(const [g, cods] of Object.entries(GRUPOS_RANURA)){
    const hechas = cods.filter(c => APROBADAS.has(c));
    RANURAS.filter(r => r.grupo===g).forEach((r,i)=>{ if(hechas[i]) mapa.set(r.id, hechas[i]); });
  }
  return mapa;
}

/* Créditos aprobados por componente, contando asignaturas y casillas.
   Una casilla optativa cubierta por una asignatura real NO suma: sus créditos
   ya los aportó esa asignatura. */
function creditosAprobados(){
  const t = {P:0, B:0, C:0, L:0, TOT:0};
  const cubiertas = asignacionRanuras();
  for(const id of APROBADAS){
    const d = PENSUM[id] || RANURA[id];
    if(!d) continue;
    if(RANURA[id] && cubiertas.has(id)) continue;
    t[d.comp] = (t[d.comp]||0) + d.cr;
    if(d.comp !== "P") t.TOT += d.cr;   // la nivelación no suma a los 180
  }
  return t;
}

/* Estado de una casilla flexible. Reutiliza el requisito por créditos de las
   electivas de profundización (108) y del trabajo de grado (77 disciplinares). */
function evaluarRanura(r, cubiertas){
  const cubre = cubiertas.get(r.id) || null;
  if(cubre) return {estado:"aprobada", cubre, ca:null};
  if(APROBADAS.has(r.id)) return {estado:"aprobada", cubre:null, ca:null};
  let ca = null;
  if(r.ca){
    const tengo = creditosAprobados()[r.ca.comp] || 0;
    if(tengo < r.ca.n) ca = {...r.ca, tengo, faltan: r.ca.n - tengo};
  }
  return {estado: ca ? "bloqueada" : "libre", cubre:null, ca};
}

/* Códigos de las materias que están en el horario que se está armando. */
const codigosSeleccion = () => new Set(seleccion.map(k => nc(k.split("|")[0])));

/* Diagnóstico de una asignatura frente al plan.
   estado: aprobada | libre | bloqueada | fuera (no está en el pensum) */
function evaluar(codigo){
  const cod = nc(codigo), d = PENSUM[cod];
  if(!d) return {estado:"fuera", cod, faltan:[], simultaneas:[], ca:null};
  if(APROBADAS.has(cod)) return {estado:"aprobada", cod, d, faltan:[], simultaneas:[], ca:null};

  const enHorario = codigosSeleccion();
  const faltan = [], simultaneas = [];
  for(const r of (d.req||[])){
    const ops = [].concat(r);
    if(ops.some(o => APROBADAS.has(o))) continue;
    // el prerrequisito está sin aprobar: ¿lo puso en el mismo semestre?
    const choca = ops.find(o => enHorario.has(o));
    if(choca) simultaneas.push(choca);
    faltan.push(ops);
  }
  let ca = null;
  if(d.ca){
    const tengo = creditosAprobados()[d.ca.comp] || 0;
    if(tengo < d.ca.n) ca = {...d.ca, tengo, faltan: d.ca.n - tengo};
  }
  const bloqueada = faltan.length > 0 || ca !== null;
  return {estado: bloqueada ? "bloqueada" : "libre", cod, d, faltan, simultaneas, ca};
}

const nombrePlan = cod => (PENSUM[nc(cod)]?.nom) || (MATERIAS.get(cod)?.nombre) || cod;
const listaOps = ops => [].concat(ops).map(nombrePlan).join(" o ");
const textoCA = ca => `${ca.n} créditos ${ca.comp==="TOT" ? "del plan" : NOMBRE_COMP[ca.comp].toLowerCase()} aprobados (llevas ${ca.tengo}; faltan ${ca.faltan})`;

const almacen = {
  leer(){ try{ return JSON.parse(localStorage.getItem("miHorarioUNAL")||"[]"); }catch(e){ return []; } },
  guardar(v){ try{ localStorage.setItem("miHorarioUNAL", JSON.stringify(v)); }catch(e){} }
};

/* ================= Estado ================= */
let MATERIAS = new Map();   // codigo -> {codigo,nombre,creditos,tipologia,grupos:Map}
let HISTORIAL = new Map();  // "codigo|grupo" -> [{t:Date, cupos:Number}]
/* Índice por docente (0-100) que calcula prediccion/indice_docentes.py: qué
   tan pronto se llenan sus grupos frente a otros de la misma materia, ya
   descontado el horario y el tamaño del grupo. null si el archivo no está. */
let INDICE_DOC = null;      // clave normalizada -> 0..100
/* Inferencias de prediccion/inferencias.py (fantasmas, escasez, franjas,
   cohortes, liberaciones y lo necesario para la probabilidad de cupo en tu
   cita). null si el archivo no está: la página sigue igual sin ellas. */
let INFER = null;
let seleccion = almacen.leer(); // ["codigo|grupo", ...]
let grafico = null;
let modoTend = "mis";
/* Texto de búsqueda sin tildes ni mayúsculas: «calculo» encuentra «Cálculo».
   La normalización está en js/puros.js (normTexto); aquí solo se le pone nombre. */
const normBusqueda = normTexto;
let ultimaBusqueda = "";   // para no perder el scroll de la lista al repintar
const ABIERTAS = new Set(); // materias que el usuario dejó desplegadas

/* ================= Rango de tiempo =================
   Igual que en las gráficas del dólar: los datos crudos no se tocan, solo se
   recorta la ventana que se dibuja. Todo se mide contra la ÚLTIMA lectura del
   historial (no contra Date.now()), para que el rango no se vacíe cuando el
   workflow lleva un rato sin correr. */
const RANGOS = {"1D":864e5, "1S":7*864e5, "1M":30*864e5, "4M":120*864e5, "max":Infinity};
let rangoTend = (()=>{ try{ const v=localStorage.getItem("rangoTendUNAL"); return RANGOS[v]?v:"1M"; }catch(e){ return "1M"; } })();
/* Rango escrito a mano con los dos campos de fecha. Cuando está puesto manda
   sobre los botones; se guarda aparte para no ensuciar `rangoTend`. */
let rangoPersonal = (()=>{
  try{
    const v = JSON.parse(localStorage.getItem("rangoPersonalUNAL")||"null");
    return (v && v.desde < v.hasta) ? v : null;
  }catch(e){ return null; }
})();
let T_INI = null, T_FIN = null;   // extremos del historial completo

/* Los <input type="date"> hablan en hora local del navegador (para el caso de
   uso, Bogotá). Se construyen a mano para no caer en el parseo UTC de
   new Date("2026-08-01"), que correría el día cinco horas. */
const deInputFecha = (str, finDeDia=false) => {
  const [y,m,d] = String(str||"").split("-").map(Number);
  if(!y || !m || !d) return null;
  return finDeDia ? +new Date(y, m-1, d, 23, 59, 59, 999) : +new Date(y, m-1, d);
};
const aInputFecha = ts => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
};

function ventana(){
  if(rangoPersonal) return {...rangoPersonal, personal:true};
  const hasta = T_FIN ?? Date.now();
  const span  = RANGOS[rangoTend];
  let desde = span===Infinity ? (T_INI ?? hasta-864e5) : hasta-span;
  if(!(desde < hasta)) desde = hasta - 864e5;   // un solo snapshot: evita min==max
  return {desde, hasta, personal:false};
}

/* Recorta una serie a la ventana activa.
   Si el grupo no tuvo lecturas dentro del rango pero sí antes, se ancla un
   punto al inicio de la ventana con el último valor conocido; si no, la línea
   arrancaría en el aire o desaparecería. Hacia la derecha NO se extrapola: una
   lectura que faltó (NA) no es lo mismo que un cupo que no cambió. */
function recortar(serie){
  if(!serie || !serie.length) return [];
  const {desde, hasta} = ventana();
  if(desde <= +serie[0].t && hasta >= +serie[serie.length-1].t) return serie;
  const dentro = serie.filter(p => +p.t >= desde && +p.t <= hasta);
  let previo = null;
  for(const p of serie){ if(+p.t < desde) previo = p; else break; }
  if(previo) dentro.unshift({t:new Date(desde), cupos:previo.cupos, anclado:+previo.t});
  return dentro;
}

/* Etiqueta del eje X según lo ancho que sea el rango. */
function fmtEje(v){
  const {desde, hasta, personal} = ventana();
  const d = new Date(v);
  const span = personal ? (hasta-desde)
             : RANGOS[rangoTend]===Infinity ? (T_FIN-T_INI) : RANGOS[rangoTend];
  const o = span <= 2*864e5  ? {hour:"2-digit", minute:"2-digit"}
          : span <= 10*864e5 ? {day:"2-digit", month:"short", hour:"2-digit"}
          :                    {day:"2-digit", month:"short"};
  return d.toLocaleString("es-CO", {timeZone:"America/Bogota", ...o});
}

function marcarRangos(){
  const disp = (T_FIN!=null && T_INI!=null) ? T_FIN-T_INI : 0;
  for(const b of document.querySelectorAll("#rangoTend button")){
    const r = b.dataset.r, span = RANGOS[r];
    // Con un rango a mano ningún botón queda marcado: manda lo que se escribió
    b.classList.toggle("activo", !rangoPersonal && r===rangoTend);
    const corto = span!==Infinity && disp>0 && span>disp;
    b.classList.toggle("corto", corto);
    b.title = corto ? `El historial solo cubre ${Math.max(1,Math.round(disp/864e5))} d\u00eda(s); se ve todo lo que hay.` : "";
  }
  const {desde, hasta, personal} = ventana();
  const p = $("#periodoTend");
  if(p) p.textContent = (T_FIN==null) ? ""
    : `${fmtFecha(new Date(desde))} \u2192 ${fmtFecha(new Date(hasta))}${personal?" · a medida":""}`;

  // Los campos reflejan siempre la ventana activa, la haya puesto un botón o
  // el propio usuario: así se ve qué días cubre cada atajo.
  const ini = $("#fechaIni"), fin = $("#fechaFin");
  if(ini && fin){
    if(document.activeElement!==ini) ini.value = aInputFecha(desde);
    if(document.activeElement!==fin) fin.value = aInputFecha(hasta);
    if(T_INI!=null){ ini.min = fin.min = aInputFecha(T_INI); }
    if(T_FIN!=null){ ini.max = fin.max = aInputFecha(T_FIN); }
    $("#fechasTend").classList.toggle("activo", !!personal);
  }
}

function fijarRango(r){
  if(!RANGOS[r]) return;
  rangoTend = r;
  rangoPersonal = null;
  try{ localStorage.removeItem("rangoPersonalUNAL"); }catch(e){}
  try{ localStorage.setItem("rangoTendUNAL", r); }catch(e){}
  marcarRangos();
  refrescarSparklines();
  pintarGrafico();
  evento('cambiar_rango_tendencia', {rango:r});
}

/* Aplica lo escrito en los campos de fecha. Si vienen al revés se intercambian
   en vez de rechazarlas: es lo que el usuario quiso decir. El intercambio va
   sobre las cadenas «AAAA-MM-DD» (que en ISO ordenan bien como texto) y no
   sobre los instantes ya calculados: si no, el «23:59:59» del final acabaría
   pegado al inicio y el rango perdería casi dos días. */
function fijarRangoPersonal(){
  let a = $("#fechaIni").value, b = $("#fechaFin").value;
  if(!a || !b) return;                               // campo a medio llenar
  if(a > b) [a, b] = [b, a];
  const desde = deInputFecha(a), hasta = deInputFecha(b, true);
  if(desde==null || hasta==null) return;
  rangoPersonal = {desde, hasta};                    // un mismo día cubre sus 24 h
  try{ localStorage.setItem("rangoPersonalUNAL", JSON.stringify(rangoPersonal)); }catch(e){}
  marcarRangos();
  refrescarSparklines();
  pintarGrafico();
  evento('cambiar_rango_tendencia', {rango:'personalizado'});
}

/* ================= Carga y modelo ================= */

/* Vuelca las filas de un horarios*.csv en MATERIAS.
   `libre` marca las que vienen de horarios_libre.csv (el barrido diario de
   electivas). Si una asignatura ya llegó por el plan se ignora la versión
   libre: la del plan trae la tipología correcta y su historial de cupos es el
   de cada 30 min, no el de una vez al día. */
function ingerirHorarios(filas, libre=false){
  for(const f of filas){
    const cod=f.codigo_asignatura; if(!cod) continue;
    if(libre && MATERIAS.has(cod) && !MATERIAS.get(cod).libre) continue;
    if(!MATERIAS.has(cod)) MATERIAS.set(cod,{codigo:cod,nombre:f.asignatura,creditos:f.creditos,tipologia:f.tipologia,libre,grupos:new Map()});
    const m=MATERIAS.get(cod);
    if(!m.grupos.has(f.grupo)) m.grupos.set(f.grupo,{grupo:f.grupo,profesores:f.profesores,cupos:numCupos(f.cupos_disponibles),sesiones:[],actividades:new Set()});
    const g=m.grupos.get(f.grupo);
    g.actividades.add(f.actividad||"");
    if(f.dia && f.hora_inicio) g.sesiones.push({dia:f.dia.toUpperCase(),ini:aMin(f.hora_inicio),fin:aMin(f.hora_fin),salon:f.salon_nombre||f.salon||"",act:f.actividad||"",ed:f.edificio||"",sc:f.salon||""});
  }
}

/* Familias de componentes: grupos con la misma firma de actividades. */
function calcularFamilias(materias){
  for(const m of materias){
    m.familias = new Map();
    for(const g of m.grupos.values()){
      g.fam = firmaDe(g.actividades);
      if(!m.familias.has(g.fam))
        m.familias.set(g.fam, {clave:g.fam, etiqueta:etiquetaFam(g.actividades), grupos:[]});
      m.familias.get(g.fam).grupos.push(g.grupo);
    }
    /* ¿Hace falta inscribir varios grupos? Solo si NINGÚN grupo por sí solo
       cubre todas las actividades de la asignatura.

       Esto es lo que separa los dos patrones y además absorbe las erratas del
       SIA. Fundamentos de mecánica tiene un grupo mal escrito, «(16) Gruop 16»,
       que solo trae la magistral: si nos fiáramos del número de familias, la
       asignatura entera parecería multicomponente y les pediríamos tres
       inscripciones a los 28 grupos que ya vienen completos. Como existe un
       grupo que cubre {magistral, taller, laboratorio}, la asignatura se
       resuelve con un clic y la errata queda como una alternativa más.

       Modelación matemática, en cambio, no tiene ningún grupo que traiga
       teórica y magistral a la vez: ahí sí son dos inscripciones. */
    const todasAct = new Set();
    for(const g of m.grupos.values()) for(const a of g.actividades) todasAct.add(a);
    m.multi = todasAct.size > 1 &&
      ![...m.grupos.values()].some(g => g.actividades.size === todasAct.size);
  }
}

/* ================= Libre elección: carga bajo demanda =================
   horarios_libre.csv trae CIENTOS de asignaturas y pesa varias veces lo que
   pesa el del plan. Cargarlo siempre castigaría a quien solo quiere ver su
   semestre, así que se trae la primera vez que alguien pide verlas y se queda
   en memoria: la recarga automática cada 10 min lo reutiliza sin volver a
   descargarlo, porque el barrido de electivas es diario y no puede haber
   cambiado. */
let LIBRES = {estado:"no", filas:null, series:null, t:0};
const LIBRES_TTL = 6*60*60*1000;

async function asegurarLibres({repintar=true}={}){
  if(LIBRES.estado==="cargando") return false;
  if(!LIBRES.filas || Date.now()-LIBRES.t > LIBRES_TTL){
    LIBRES.estado="cargando";
    if(repintar) pintarLista();
    try{
      const [filas, doc] = await Promise.all([
        cargarCSV("horarios_libre.csv"),
        // El historial diario es un extra: si aún no existe, las electivas
        // se muestran igual, solo que sin sparkline ni velocidad.
        traer("series_libre.json").then(r=>r.json()).catch(()=>null),
      ]);
      LIBRES.filas = filas; LIBRES.series = doc; LIBRES.t = Date.now();
    }catch(e){
      LIBRES.estado="error";
      if(repintar) pintarLista();
      if(modoTend==="electivas"){ pintarElectivasCupos(); pintarGraficoElectivas(); }
      return false;
    }
  }
  const antes = new Set(MATERIAS.keys());
  ingerirHorarios(LIBRES.filas, true);
  const nuevas = [...MATERIAS.values()].filter(m => !antes.has(m.codigo));
  calcularFamilias(nuevas);
  if(LIBRES.series && LIBRES.series.series)
    for(const [k,v] of expandirSeries(LIBRES.series)) if(!HISTORIAL.has(k)) HISTORIAL.set(k, v);
  for(const m of nuevas) for(const g of m.grupos.values()){
    const h = HISTORIAL.get(`${m.codigo}|${g.grupo}`);
    if(h && h.length) g.cupos = h[h.length-1].cupos;
  }
  COLORES = null;
  LIBRES.estado = "listo";
  if(repintar){ pintarLista(); pintarGenLista(); prepararTendencias(); }
  // Puede que la pestaña de Electivas haya disparado esta carga con
  // repintar:false, o que ya estuviera abierta cuando otro control (el
  // filtro "fuente" o el generador) la disparó: en cualquier caso, si es la
  // vista activa, se refresca con los datos que acaban de llegar.
  if(modoTend==="electivas"){ pintarElectivasCupos(); pintarGraficoElectivas(); }
  return true;
}

/* Cuántas materias hay y de dónde salen. */
function textoConteo(){
  const total = MATERIAS.size;
  const libres = [...MATERIAS.values()].filter(m=>m.libre).length;
  if(LIBRES.estado==="cargando") return `${total-libres} del plan · cargando electivas…`;
  if(LIBRES.estado==="error")    return `${total-libres} del plan · no pude leer las electivas`;
  return libres ? `${total-libres} del plan · ${libres} de libre elección`
                : `${total} materias`;
}

async function cargarDatos(){
  const estado = $("#estado");
  estado.innerHTML = '<span class="punto"></span>Cargando datos…';
  try{
    const [hor, hd, ind, inf] = await Promise.all([cargarCSV("horarios.csv"), cargarHistorial(), cargarIndiceDoc(), cargarInferencias()]);
    INDICE_DOC = ind;
    INFER = inf;

    MATERIAS = new Map();
    COLORES = null;
    ingerirHorarios(hor, false);
    calcularFamilias(MATERIAS.values());

    HISTORIAL = hd.historial;
    SNAPSHOTS = null;   // el reagrupado por corrida se recalcula
    CACHE_DEMANDA.clear();
    const nSnap = hd.nSnap;

    // cupos vigentes = último snapshot si existe
    for(const m of MATERIAS.values()) for(const g of m.grupos.values()){
      const h=HISTORIAL.get(`${m.codigo}|${g.grupo}`);
      if(h && h.length) g.cupos = h[h.length-1].cupos;
    }

    /* Las electivas se recargan ANTES de la limpieza de abajo. Si no, un
       horario con una electiva perdería ese grupo en cada recarga: no estaría
       en MATERIAS todavía y la limpieza lo tomaría por una materia difunta. */
    const faltan = [...seleccion.map(k=>k.split("|")[0]), ...CANDIDATAS]
      .some(c => !MATERIAS.has(c));
    if(faltan || LIBRES.estado==="listo") await asegurarLibres({repintar:false});

    // limpiar selecciones que ya no existen
    seleccion = seleccion.filter(k=>{ const [c,g]=k.split("|"); return MATERIAS.has(c) && MATERIAS.get(c).grupos.has(g); });
    almacen.guardar(seleccion);

    let ult=null; for(const v of HISTORIAL.values()){ const f=v[v.length-1].t; if(!ult||f>ult) ult=f; }
    let pri=null; for(const v of HISTORIAL.values()){ const f=v[0].t; if(!pri||f<pri) pri=f; }
    T_FIN = ult ? +ult : null;  T_INI = pri ? +pri : null;
    marcarRangos();
    estado.innerHTML = `<span class="punto"></span>Actualizado: ${ult?fmtFecha(ult):"—"} <button id="btnRecargar" type="button">recargar</button>`;
    $("#btnRecargar").addEventListener("click", cargarDatos);
    $("#infoSnapshots").textContent = `${nSnap} snapshots · cada 30 min`;
    $("#conteoMaterias").textContent = textoConteo();

    pintarLista(); pintarHorario(); pintarAvance(); pintarCandidatas(); pintarGenLista(); prepararTendencias();
    if(typeof pintarInferencias==="function") pintarInferencias();
    aplicarEnlaceCompartido();
    try{ pintarGrafico(); }catch(e){ msjLienzo("La gráfica falló al dibujarse. Recarga la página para intentar de nuevo."); }
  }catch(e){
    estado.innerHTML = '<span class="punto err"></span>Error al leer los CSV <button id="btnRecargar" type="button">reintentar</button>';
    $("#btnRecargar").addEventListener("click", cargarDatos);
  }
}

/* ================= Lista de materias ================= */
/* El color sale del orden alfabético, pero se calcula UNA vez y las materias
   del plan van primero. Antes se reordenaban todas las claves en cada llamada
   —cientos de veces por repintado con las electivas cargadas— y, peor, al
   traerlas cambiaba el color de media malla, porque cada código nuevo corría
   los índices. */
let COLORES = null;
