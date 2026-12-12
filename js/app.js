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
const PALETA = ["#2B5DA8","#147A46","#8A4FBF","#B36F06","#0E7C86","#A63D6F","#5A6B2F","#7A4A21"];

/* Paleta de los semestres del plan futuro. Se usa en dos sitios que deben
   coincidir visualmente:
     · el puntito de color de la cabecera de cada columna del planeador,
     · el borde derecho y la etiqueta «P1», «P2»… de las cajas de la malla. */
/* (Ya no se usa: ver colorPlan() en js/puros.js. Se deja por si se quiere volver a colores sueltos.) */
const PALETA_PLAN = [
  "#2B5DA8", "#147A46", "#8A4FBF", "#B36F06", "#0E7C86", "#A63D6F",
  "#5A6B2F", "#7A4A21", "#4B3B8F", "#0A6E4A", "#B3372E", "#3F5B8B"
];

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

const aMin = h => { const [a,b]=h.split(":").map(Number); return a*60+b; };
/* Cupos -> número, o null si el scraper no pudo leerlos ("NA").
   Ojo: "NA" NO es 0. Un 0 significa "grupo agotado" y es un dato real;
   un NA significa "no se sabe" y debe omitirse de las series. */
const numCupos = v => {
  const s = String(v ?? "").trim();
  if(!s || s === "NA") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};
const deMin = m => `${String(Math.floor(m/60)).padStart(2,"0")}:${String(m%60).padStart(2,"0")}`;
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
const nc = c => String(c ?? "").trim().toUpperCase().replace(/-[A-Z0-9]$/,"");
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
let seleccion = almacen.leer(); // ["codigo|grupo", ...]
let grafico = null;
let modoTend = "mis";
/* Texto de búsqueda sin tildes ni mayúsculas: «calculo» encuentra «Cálculo». */
const normBusqueda = s => (s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/\s+/g," ").trim();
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
    const [hor, hd] = await Promise.all([cargarCSV("horarios.csv"), cargarHistorial()]);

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
    privLlamar("hmInvalidar");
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
/* ================= Enlace a Los Estudiantes =================
   No se copia ni un dato suyo: solo se arma la URL de la ficha del docente y
   el usuario decide si va. Así las calificaciones nunca quedan desactualizadas
   en este repositorio, y el tráfico va a quien mantiene esa base de datos.

   Pon LOS_ESTUDIANTES en null para quitar los enlaces de toda la página.

   El patrón de sus URLs es /universidad-nacional/professors/nombre-con-guiones,
   así que basta con normalizar el nombre. Ojo: si el SIA escribe el nombre de
   forma distinta a como está allí (un segundo apellido de más, un nombre de
   pila que allí no aparece), el enlace acaba en un 404 suyo. Por eso el title
   avisa de que la ficha puede no existir. */
const LOS_ESTUDIANTES = "https://losestudiantes.com/universidad-nacional/professors/";

/* El resto de la página interpola los textos del SIA tal cual, pero un nombre
   dentro de un href y de un title sí necesita escaparse. */
function esc(s){
  return String(s??"").replace(/[&<>"']/g, c =>
    ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}

/* Los Estudiantes NO quita los diacríticos: su slug conserva tal cual lo que
   tengan guardado. Comprobado en su propio sitio:

     .../professors/fernando-eli-romero-ordo%C3%B1ez      <- ñ conservada
     .../professors/anibal-alejandro-rojas-hern%C3%A1ndez <- á conservada
     .../professors/pedro-jose-hernandez-castillo         <- sin tilde

   Los dos últimos son el mismo apellido escrito de dos maneras, así que su
   base de datos es inconsistente según quién escribió el nombre y NINGUNA
   regla acierta siempre. Se conserva el nombre tal como lo escribe el SIA,
   que es la única fuente fiable que hay. Afecta a 29 de los 204 docentes del
   plan; si resulta que allí la mayoría está sin tildes, poner esto en true. */
const QUITAR_TILDES = false;

function babel(nombre){
  const base = QUITAR_TILDES
    ? nombre.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    : nombre;
  // \p{L} incluye ñ, á y demás: así solo se sustituyen espacios y signos.
  return base.replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "").replace(/-+/g, "-").toLowerCase();
}

/* Una casilla de profesores puede traer dos docentes separados por «;»
   (pasa en 6 de las 194 del plan), y entonces hacen falta dos enlaces. */
function partirDocentes(txt){
  return (txt||"").split(/\s*[;/]\s*/).map(s=>s.trim()).filter(Boolean);
}

/* El SIA escribe el nombre del grupo de dos maneras:
     "(1) Grupo 1"                                     → asignaturas de un componente
     "(1M) 2015942-1M Aplicaciones de elementos finitos - Magistral"
   La segunda repite el código y el nombre de la asignatura, que ya están al
   lado en el chip y en la cabecera de familia. Aquí se reduce a "Grupo 1M". */
function grupoCorto(g){
  const s = String(typeof g === "string" ? g : (g?.grupo ?? "")).trim();
  const m1 = /^\(([A-Za-z0-9]+)\)/.exec(s);
  return m1 ? `Grupo ${m1[1]}` : s;
}

function enlacesDocentes(txt){
  const nombres = partirDocentes(txt);
  if(!LOS_ESTUDIANTES || !nombres.length) return esc(txt || "Sin profesor asignado");
  return nombres.map(n =>
    `<a class="prof-link" href="${LOS_ESTUDIANTES}${encodeURIComponent(babel(n))}" target="_blank"
        rel="noopener noreferrer"
        title="Ver calificaciones de ${esc(n)} en Los Estudiantes (puede que no tenga ficha)"
        onclick="evento('clic_docente_los_estudiantes',{docente:${JSON.stringify(n)}})"
     >${esc(n)}<span class="prof-flecha" aria-hidden="true">↗</span></a>`
  ).join(" · ");
}

function colorDe(codigo){
  if(!COLORES){
    COLORES = new Map();
    const plan = [...MATERIAS.values()].filter(m=>!m.libre).map(m=>m.codigo).sort();
    plan.forEach((c,i)=> COLORES.set(c, PALETA[i % PALETA.length]));
    const libres = [...MATERIAS.values()].filter(m=>m.libre).map(m=>m.codigo).sort();
    libres.forEach((c,i)=> COLORES.set(c, PALETA[(plan.length+i) % PALETA.length]));
  }
  return COLORES.get(codigo) || PALETA[0];
}
function claseCupos(n){ return n===null?"sindato":(n<=0?"cero":(n<=3?"pocos":"ok")); }
const textoCupos = n => n===null ? "sin dato" : `${n} cupos`;

/* Redibuja solo los mini-gráficos: cambiar de rango no debe re-renderizar la
   lista entera (se perdería el scroll y el texto del buscador). */
function refrescarSparklines(){
  for(const c of document.querySelectorAll("#listaMaterias canvas.spark")){
    const fila = c.closest(".grupo");
    if(fila && fila.dataset.k) sparkline(c, recortar(HISTORIAL.get(fila.dataset.k)));
  }
}

function sparkline(canvas, datos){
  const ctx=canvas.getContext("2d"), W=canvas.width=84*2, H=canvas.height=22*2;
  canvas.style.width="84px"; canvas.style.height="22px";
  ctx.clearRect(0,0,W,H);
  if(!datos||datos.length<2) return;
  const xs=datos.map(p=>+p.t), ys=datos.map(p=>p.cupos);
  const x0=Math.min(...xs), x1=Math.max(...xs), y1=Math.max(...ys,1);
  ctx.lineWidth=2.5; ctx.strokeStyle="#2B5DA8"; ctx.beginPath();
  datos.forEach((p,i)=>{
    const x=4+(W-8)*((+p.t-x0)/((x1-x0)||1));
    const y=H-4-(H-8)*(p.cupos/y1);
    i?ctx.lineTo(x,y):ctx.moveTo(x,y);
  });
  ctx.stroke();
  const u=datos[datos.length-1];
  ctx.fillStyle=u.cupos<=0?"#B3372E":"#147A46";
  ctx.beginPath(); ctx.arc(W-4,H-4-(H-8)*(u.cupos/y1),4,0,7); ctx.fill();
}

function pintarLista(){
  const q = normBusqueda($("#busqueda").value);
  const cont = $("#listaMaterias");
  const desplazamiento = (q===ultimaBusqueda) ? cont.scrollTop : 0;
  ultimaBusqueda = q;
  cont.innerHTML="";

  const orden = $("#orden").value;
  const soloDisp = $("#soloDisponibles").checked;
  const fuente = $("#fuente") ? $("#fuente").value : "plan";
  /* Lo que ya está en el horario o en el generador se ve siempre, sin importar
     el filtro: esconder un grupo que el usuario tiene inscrito sería mentirle
     sobre su propio horario. */
  const fijas = new Set([...seleccion.map(k=>k.split("|")[0]), ...CANDIDATAS]);
  /* Las electivas son cientos y cada una dibuja sus grupos con su sparkline.
     Pintarlas todas de una congela el navegador un par de segundos, así que se
     muestran las primeras y el buscador hace el resto. */
  const TOPE_LIBRES = 80;
  let libresPintadas = 0, libresOcultas = 0;
  /* Las que no están en el pensum (electivas de libre elección) van al final
     cuando se ordena por semestre: no tienen un lugar fijo en la malla. */
  const clave = m => { const d = plan(m.codigo); return d ? d.sem : 99; };
  const materias = [...MATERIAS.values()].sort((a,b)=>{
    if(orden==="alfabetico") return a.nombre.localeCompare(b.nombre,"es");
    if(orden==="prioridad"){
      const da = alcance(a.codigo), db = alcance(b.codigo);
      if(da!==db) return db-da;
      return clave(a)-clave(b) || a.nombre.localeCompare(b.nombre,"es");
    }
    return clave(a)-clave(b) || a.nombre.localeCompare(b.nombre,"es");
  });

  let ocultas = 0;
  for(const m of materias){
    if(!fijas.has(m.codigo)){
      if(m.libre && fuente==="plan") continue;
      if(!m.libre && fuente==="libre") continue;
    }
    const texto=normBusqueda(`${m.nombre} ${m.codigo} ${[...m.grupos.values()].map(g=>g.profesores).join(" ")}`);
    if(q && !texto.includes(q)) continue;
    if(m.libre && !fijas.has(m.codigo)){
      if(libresPintadas >= TOPE_LIBRES){ libresOcultas++; continue; }
      libresPintadas++;
    }

    const ev = evaluar(m.codigo);
    if(soloDisp && (ev.estado==="bloqueada" || ev.estado==="aprobada")){ ocultas++; continue; }

    const div=document.createElement("div");
    div.className="materia"; div.dataset.cod=m.codigo;
    if(ev.estado==="bloqueada") div.classList.add("bloqueada");
    if(ev.estado==="aprobada") div.classList.add("aprobada");
    if(ABIERTAS.has(m.codigo)) div.classList.add("abierta");

    const btn=document.createElement("button");
    btn.innerHTML=`<span class="flecha">▸</span><span class="cod">${m.codigo}</span><span class="nom">${m.nombre}</span>${selloDe(ev)}<span class="cred">${m.creditos} cr</span>`;
    btn.addEventListener("click",()=>{
      // el estado vive en ABIERTAS, no en el DOM: así ningún repintado
      // (buscar, recargar los CSV, agregar un grupo) lo pierde
      if(div.classList.toggle("abierta")){ ABIERTAS.add(m.codigo); evento('ver_detalle_materia', {codigo:m.codigo, nombre:m.nombre}); }
      else ABIERTAS.delete(m.codigo);
    });
    div.appendChild(btn);

    const caja=document.createElement("div"); caja.className="grupos";
    caja.appendChild(bloquePlan(m, ev));
    if(m.multi){
      caja.insertAdjacentHTML("beforeend",
        `<div class="multi-aviso">Esta asignatura se inscribe por componentes: elige un grupo de <b>cada uno</b> de los ${m.familias.size}.</div>`);
    }
    let famActual = null;
    for(const g of ordenarPorFamilia(m)){
      if(m.multi && g.fam!==famActual){
        famActual = g.fam;
        const f = m.familias.get(g.fam);
        caja.insertAdjacentHTML("beforeend",
          `<div class="fam-cab">${f.etiqueta}<span>${f.grupos.length} grupo(s)</span></div>`);
      }
      const k=`${m.codigo}|${g.grupo}`;
      const enSel=seleccion.includes(k);
      const fila=document.createElement("div"); fila.className="grupo"; fila.dataset.k=k;
      // Con varias actividades dentro del grupo, cada sesión dice cuál es
      const varias = g.actividades.size>1;
      const hor=g.sesiones.map(s=>
        `${varias?etiquetaAct(s.act)+": ":""}${s.dia.slice(0,3)} ${deMin(s.ini)}–${deMin(s.fin)}${s.salon?" · "+s.salon:""}`).join("\n");
      const st=statsGrupo(k);
      let vel="";
      if(st && st.vel7>0){
        const est = estimarAgotamiento(st.actual, st.vel7);
        const tt = `Cupos tomados en los últimos 7 días.${est?` A este ritmo se agotaría el ${fmtFechaCorta(est.fecha)}.`:""}`;
        vel=`<span class="vel" title="${tt}">▼${st.vel7} en 7d${est?` · ${textoAgotamiento(est,true)}`:""}</span>`;
      }else if(st && st.vel7<0){
        vel=`<span class="vel sube" title="Cupos liberados en los últimos 7 días">▲${-st.vel7} en 7d</span>`;
      }
      fila.innerHTML=`
        <div>
          <div class="g-nom">${grupoCorto(g)}</div>
          <div class="g-prof">${enlacesDocentes(g.profesores)}</div>
          <div class="g-hor">${hor||"Sin horario publicado"}</div>
        </div>
        <div class="g-der">
          <span class="cupos ${claseCupos(g.cupos)}">${textoCupos(g.cupos)}</span>
          ${vel}
          <canvas class="spark" aria-hidden="true"></canvas>
          <button class="btnAdd ${enSel?"quitar":""}" type="button">${enSel?"Quitar":"Agregar"}</button>
        </div>`;
      sparkline(fila.querySelector("canvas"), recortar(HISTORIAL.get(k)));
      fila.querySelector(".btnAdd").addEventListener("click",()=>alternar(k));
      caja.appendChild(fila);
    }
    div.appendChild(caja);
    cont.appendChild(div);
  }
  if(libresOcultas){
    cont.insertAdjacentHTML("beforeend",
      `<div class="tope-libres">Se muestran ${TOPE_LIBRES} electivas de las ${libresOcultas+TOPE_LIBRES} que hay. Busca por nombre, código o profesor para encontrar el resto.</div>`);
  }
  if($("#conteoMaterias")) $("#conteoMaterias").textContent = textoConteo();
  if(!cont.children.length){
    if(LIBRES.estado==="cargando" && fuente!=="plan")
      cont.innerHTML = '<div class="vacio">Cargando las asignaturas de libre elección…</div>';
    else if(LIBRES.estado==="error" && fuente!=="plan")
      cont.innerHTML = '<div class="vacio">No pude leer <span class="mono">horarios_libre.csv</span>. Puede que el barrido diario de electivas todavía no haya corrido.</div>';
    else cont.innerHTML = ocultas
      ? `<div class="vacio">Ninguna materia disponible coincide con la búsqueda.<br>${ocultas} quedaron fuera por el filtro «solo las que ya puedo ver».</div>`
      : '<div class="vacio">Ninguna materia coincide con la búsqueda.</div>';
  }else if(ocultas){
    cont.insertAdjacentHTML("beforeend", `<div class="vacio">${ocultas} materia(s) ocultas: ya las aprobaste o te falta un prerrequisito.</div>`);
  }
  cont.scrollTop = desplazamiento;
}

/* Grupos ordenados por familia, para poder titular cada bloque de componentes. */
function ordenarPorFamilia(m){
  const orden = [...m.familias.keys()];
  return [...m.grupos.values()].sort((a,b)=>
    orden.indexOf(a.fam)-orden.indexOf(b.fam) || a.grupo.localeCompare(b.grupo,"es",{numeric:true}));
}

/* Sello de estado que acompaña el nombre en la lista. */
function selloDe(ev){
  if(ev.estado==="fuera")    return `<span class="sello fuera" title="No está en el plan obligatorio: cuenta como libre elección">L</span>`;
  const s = ROMANOS[ev.d.sem];
  if(ev.estado==="aprobada") return `<span class="sello apro" title="La marcaste como aprobada">✓ ${s}</span>`;
  if(ev.estado==="libre")    return `<span class="sello libre" title="Cumples los requisitos del plan">${s}</span>`;
  return `<span class="sello bloq" title="Te falta un requisito">⚠ ${s}</span>`;
}

/* Explicación del estado frente al plan + botón para marcarla aprobada. */
function bloquePlan(m, ev){
  const caja = document.createElement("div");
  caja.className = "plan";
  const partes = [];

  if(ev.estado==="fuera"){
    partes.push(`<span class="cadena">No aparece en el plan obligatorio de Ingeniería Civil: se cuenta como libre elección.</span>`);
  }else{
    const d = ev.d;
    partes.push(`<span class="cadena">${ROMANOS[d.sem]} · ${d.agr}${d.opt?" · optativa":""}</span>`);
    if(ev.estado==="aprobada"){
      partes.push(`<span class="hecho">✓ Ya la aprobaste.</span>`);
    }else{
      if(ev.faltan.length){
        partes.push(`<span class="falta">Te falta aprobar:</span> ${ev.faltan.map(listaOps).join(", ")}.`);
      }
      if(ev.ca){
        partes.push(`<span class="falta">Requisito por créditos:</span> ${textoCA(ev.ca)}.`);
      }
      if(ev.simultaneas.length){
        partes.push(`<span class="falta">Ojo:</span> ${ev.simultaneas.map(nombrePlan).join(" y ")} ${ev.simultaneas.length>1?"están":"está"} en este mismo horario; el prerrequisito hay que aprobarlo <em>antes</em>, no en paralelo.`);
      }
      if(!ev.faltan.length && !ev.ca){
        partes.push(`<span class="hecho">✓ Cumples los requisitos para inscribirla.</span>`);
      }
    }
    const abre = alcance(m.codigo);
    if(abre) partes.push(`<span class="cadena">Aprobarla habilita ${abre} asignatura(s) más adelante.</span>`);
  }

  caja.innerHTML = partes.join(" ") + `<div class="acciones"></div>`;
  const acciones = caja.querySelector(".acciones");
  if(ev.estado!=="fuera"){
    const b = document.createElement("button");
    const yaEsta = APROBADAS.has(ev.cod);
    b.type="button"; b.textContent = yaEsta ? "✓ Aprobada — desmarcar" : "Marcar como aprobada";
    b.classList.toggle("marcada", yaEsta);
    b.addEventListener("click", ()=>alternarAprobada(ev.cod));
    acciones.appendChild(b);
  }
  // Cualquier materia del catálogo puede entrar al generador, esté o no en el plan
  const c = document.createElement("button");
  const candidata = CANDIDATAS.has(m.codigo);
  c.type="button"; c.textContent = candidata ? "✓ En el generador — quitar" : "Incluir en el generador";
  c.classList.toggle("marcada", candidata);
  c.addEventListener("click", ()=>alternarCandidata(m.codigo));
  acciones.appendChild(c);
  return caja;
}

/* Marca/desmarca los botones sin reconstruir la lista: así la materia
   desplegada sigue desplegada, no salta el scroll y no se redibujan
   todas las sparklines en cada clic. */
function actualizarBotones(){
  for(const fila of document.querySelectorAll("#listaMaterias .grupo")){
    const enSel = seleccion.includes(fila.dataset.k);
    const b = fila.querySelector(".btnAdd");
    if(!b) continue;
    b.classList.toggle("quitar", enSel);
    b.textContent = enSel ? "Quitar" : "Agregar";
  }
}

/* Familia a la que pertenece un grupo ya seleccionado. */
function famDe(k){
  const [cod,gn] = k.split("|");
  return MATERIAS.get(cod)?.grupos.get(gn)?.fam ?? null;
}

function alternar(k){
  const [cod,gn]=k.split("|");
  const yaEstaba = seleccion.includes(k);
  if(yaEstaba) seleccion=seleccion.filter(x=>x!==k);
  else{
    // Nada de diálogos: si le falta un requisito queda anotado, discreto,
    // en las notas del plan. Puede haber homologaciones que aquí no constan.
    // Un grupo por familia: los componentes de una misma asignatura (magistral,
    // taller, laboratorio…) conviven; las alternativas del mismo componente no.
    const fam = MATERIAS.get(cod)?.grupos.get(gn)?.fam ?? null;
    seleccion = seleccion.filter(x => x.split("|")[0]!==cod || famDe(x)!==fam);
    seleccion.push(k);
  }
  almacen.guardar(seleccion);
  actualizarBotones(); pintarHorario(); pintarAvance();
  if(modoTend==="mis") pintarGrafico();
  evento(yaEstaba ? 'quitar_grupo' : 'agregar_grupo', {
    codigo_asignatura: cod, grupo: gn,
    nombre_asignatura: MATERIAS.get(cod)?.nombre || cod
  });
}

function alternarAprobada(cod){
  cod = nc(cod);
  const seMarca = !APROBADAS.has(cod);
  if(APROBADAS.has(cod)) APROBADAS.delete(cod); else APROBADAS.add(cod);
  avanceAlmacen.guardar(APROBADAS);
  if(seMarca){ for(const s of PLAN) s.items = s.items.filter(x=>x!==cod); planAlmacen.guardar(PLAN); }
  pintarLista(); pintarHorario(); pintarAvance(); pintarGenLista(); pintarPlaneador();
  evento(seMarca ? 'marcar_aprobada' : 'desmarcar_aprobada', {codigo: cod});
}

/* ================= Grilla semanal ================= */
function sesionesSeleccion(){
  const out=[];
  for(const k of seleccion){
    const [c,gn]=k.split("|"); const m=MATERIAS.get(c); if(!m) continue;
    const g=m.grupos.get(gn); if(!g) continue;
    const varias = g.actividades && g.actividades.size>1;
    for(const s of g.sesiones) out.push({...s, k, nombre:m.nombre, grupo:gn, color:colorDe(c),
      etq: (varias || (m.multi && s.act)) ? etiquetaAct(s.act) : ""});
  }
  return out;
}

function pintarHorario(){
  const ses=sesionesSeleccion();
  // créditos
  const cred=[...new Set(seleccion.map(k=>k.split("|")[0]))].reduce((t,c)=>t+Number(MATERIAS.get(c)?.creditos||0),0);
  $("#totalCreditos").textContent=`${cred} créditos`;
  const btnICS = $("#btnExportarICS"); if(btnICS) btnICS.disabled = !seleccion.length;

  // chips
  const chips=$("#chips"); chips.innerHTML="";
  if(!seleccion.length) chips.innerHTML='<span style="color:var(--tinta-suave);font-size:.85rem">Agrega grupos desde la lista de asignaturas.</span>';
  for(const k of seleccion){
    const [c,g]=k.split("|"); const m=MATERIAS.get(c); if(!m) continue;
    const fam = m.multi ? m.familias.get(m.grupos.get(g)?.fam) : null;
    const chip=document.createElement("span"); chip.className="chip";
    chip.innerHTML=`<i style="background:${colorDe(c)}"></i>${m.nombre}${fam?` <b>${fam.etiqueta}</b>`:""} · ${grupoCorto(g)}<button type="button" aria-label="Quitar ${m.nombre}">✕</button>`;
    chip.querySelector("button").addEventListener("click",()=>alternar(k));
    chips.appendChild(chip);
  }

  // conflictos (la detección de solapes está en paresEnConflicto(), js/puros.js)
  const choques=new Set(); const pares=[];
  for(const [i,j] of paresEnConflicto(ses)){
    const a=ses[i],b=ses[j];
    choques.add(i); choques.add(j);
    pares.push(`${a.nombre} y ${b.nombre} se cruzan el ${a.dia.toLowerCase()} ${deMin(Math.max(a.ini,b.ini))}–${deMin(Math.min(a.fin,b.fin))}`);
  }
  const aviso=$("#avisoConflicto");
  const habiaConflicto = aviso.classList.contains("visible");
  aviso.classList.toggle("visible",pares.length>0);
  aviso.textContent = pares.length? "⚠ Conflicto de horario: "+[...new Set(pares)].join(" · ") : "";
  if(pares.length && !habiaConflicto) evento('conflicto_horario', {n_pares: new Set(pares).size});

  pintarAvisosPlan(cred);

  // rango horario
  // Rango fijo 6:00–21:00; solo se amplía si alguna sesión cae fuera de él.
  let minH=6*60, maxH=21*60;
  for(const s of ses){ minH=Math.min(minH,s.ini); maxH=Math.max(maxH,s.fin); }
  minH=Math.floor(minH/60)*60; maxH=Math.ceil(maxH/60)*60;
  const total=maxH-minH, ALTO=Math.max(440, total/60*44);
  window._geom={minH,total};

  const gr=$("#grilla"); gr.innerHTML="";
  gr.style.setProperty("--nh", total/60);   // nº de horas: la usa la hoja impresa
  gr.insertAdjacentHTML("beforeend",'<div class="esquina">HORA</div>'+DIAS.map(d=>`<div class="dia${d===DIA_HOY?" hoy":""}">${d.slice(0,3)}</div>`).join(""));

  const regla=document.createElement("div"); regla.className="reglilla"; regla.style.height=ALTO+"px";
  for(let h=minH+60; h<maxH; h+=60){
    const s=document.createElement("span"); s.textContent=deMin(h); s.style.top=((h-minH)/total*100)+"%"; regla.appendChild(s);
  }
  gr.appendChild(regla);

  for(const d of DIAS){
    const col=document.createElement("div"); col.className="columna"+(d===DIA_HOY?" hoy":"");
    col.style.height=ALTO+"px";
    col.style.setProperty("--paso-hora",(60/total*ALTO)+"px");
    ses.forEach((s,i)=>{
      if(s.dia!==d) return;
      const b=document.createElement("div"); b.className="bloque"+(choques.has(i)?" choque":"");
      b.style.top=((s.ini-minH)/total*100)+"%";
      b.style.height=((s.fin-s.ini)/total*100)+"%";
      b.style.borderColor=s.color; b.style.background=s.color+"1A"; b.style.color=s.color;
      b.title=`${s.nombre}${s.etq?" · "+s.etq:""} ${s.grupo} · ${deMin(s.ini)}–${deMin(s.fin)}${s.salon?" · "+s.salon:""}`;
      b.innerHTML=`<b>${s.nombre}</b>${s.etq?`<span class="etq">${s.etq}</span>`:""}<span class="mono">${deMin(s.ini)}–${deMin(s.fin)}${s.salon?"<br>"+s.salon:""}</span>`;
      col.appendChild(b);
    });
    gr.appendChild(col);
  }

  pintarDetalleImpresion();
  actualizarInsignias();
}

/* Tabla que solo aparece en la hoja impresa: útil para transcribir al SIA */
/* ================= Coherencia del horario con el plan =================
   Tres cosas que la grilla sola no ve:
   1. materias cuyo prerrequisito todavía no está aprobado;
   2. prerrequisito y consecuencia inscritos en el MISMO semestre
      (p. ej. Cálculo integral junto con Cálculo en varias variables);
   3. requisitos por créditos acumulados y tope de carga del semestre. */
function pintarAvisosPlan(creditos){
  const caja = $("#avisoPlan");
  const cods = [...codigosSeleccion()];
  const lineas = [];

  for(const cod of cods){
    const ev = evaluar(cod);
    if(ev.estado!=="bloqueada") continue;
    const nom = `<b>${ev.d.nom}</b>`;
    if(ev.simultaneas.length){
      lineas.push(`${nom} y ${ev.simultaneas.map(nombrePlan).join(", ")} están en el mismo semestre, pero ${ev.simultaneas.length>1?"son prerrequisitos":"es prerrequisito"}: hay que aprobarlo antes.`);
    }
    const soloFaltan = ev.faltan.filter(ops => ![].concat(ops).some(o=>ev.simultaneas.includes(o)));
    if(soloFaltan.length){
      lineas.push(`${nom}: te falta aprobar ${soloFaltan.map(listaOps).join(", ")}.`);
    }
    if(ev.ca) lineas.push(`${nom}: exige ${textoCA(ev.ca)}.`);
  }

  // Componentes sin elegir: con Modelación matemática, tener solo la teórica
  // no basta; la magistral es una inscripción aparte.
  const porMat = new Map();
  for(const k of seleccion){
    const [c,gn] = k.split("|");
    if(!porMat.has(c)) porMat.set(c, new Set());
    const f = MATERIAS.get(c)?.grupos.get(gn)?.fam;
    if(f) porMat.get(c).add(f);
  }
  for(const [c, fams] of porMat){
    const m = MATERIAS.get(c);
    if(!m || !m.multi) continue;
    const faltan = [...m.familias.values()].filter(f => !fams.has(f.clave));
    if(faltan.length)
      lineas.push(`<b>${m.nombre}</b> se inscribe por componentes y te falta elegir ${faltan.map(f=>f.etiqueta.toLowerCase()).join(" y ")}.`);
  }

  const fuera = cods.filter(c => !PENSUM[c]).length;
  if(fuera) lineas.push(`${fuera} asignatura(s) del horario no están en el plan obligatorio: cuentan como libre elección. Te faltan ${Math.max(0, META.L - creditosAprobados().L)} de los ${META.L} créditos L; marca la casilla del semestre que corresponda cuando las apruebes.`);

  if(creditos > TOPE_CREDITOS){
    lineas.push(`Vas en <b>${creditos} créditos</b>. El SIA calcula el tope con tu PAPA y rara vez pasa de ${TOPE_CREDITOS}; revisa que te los permita.`);
  }

  // Un renglón discreto y plegado: el que quiera el detalle lo abre.
  // Se mantiene abierto si el usuario ya lo había desplegado.
  const abierto = caja.open;
  caja.classList.toggle("visible", lineas.length>0);
  caja.innerHTML = lineas.length
    ? `<summary>${lineas.length} ${lineas.length===1?"nota":"notas"} sobre el orden del plan</summary>`+
      `<ul>${lineas.map(l=>`<li>${l}</li>`).join("")}</ul>`
    : "";
  caja.open = abierto;
}

/* ================= Mini-malla y avance ================= */

/* ================= Mapa 3D del avance =================
   El grafo conserva la mini-malla como alternativa accesible. Las posiciones
   son deterministas: el eje X avanza por semestre y cada columna se reparte
   en Y/Z para que las ramas se puedan seguir al girar la escena. */
const AVANCE3D = {
  carga:null, iniciando:false, listo:false, seleccionado:null, mostrarTodas:false,
  nodos:[], porId:new Map(), renderer:null, scene:null, camera:null, controls:null,
  mallas:[], ramas:[], seleccion:null, render:null, resize:null
};

function cargarThreeAvance(){
  if(!AVANCE3D.carga){
    AVANCE3D.carga = Promise.all([import("three"), import("three/addons/controls/OrbitControls.js")])
      .then(([T,O])=>({THREE:T, OrbitControls:O.OrbitControls}))
      .catch(e=>{ AVANCE3D.carga=null; throw e; });
  }
  return AVANCE3D.carga;
}

function construirDatosAvance3D(){
  const nodos=[];
  for(const [id,d] of Object.entries(PENSUM)){
    if(!d.opt) nodos.push({id,tipo:"asig",d,nom:d.nom,sem:d.sem,cr:d.cr,comp:d.comp,agr:d.agr});
  }
  for(const r of RANURAS) nodos.push({id:r.id,tipo:"ranura",r,d:r,nom:r.nom,sem:r.sem,cr:r.cr,comp:r.comp,agr:r.agr});
  nodos.sort((a,b)=>a.sem-b.sem || a.tipo.localeCompare(b.tipo) || a.nom.localeCompare(b.nom,"es"));

  const porSem = new Map();
  for(const n of nodos){
    if(!porSem.has(n.sem)) porSem.set(n.sem,[]);
    porSem.get(n.sem).push(n);
  }
  for(let sem=0; sem<=10; sem++){
    const items=porSem.get(sem)||[];
    const columnas=Math.max(1,Math.ceil(Math.sqrt(items.length)));
    const filas=Math.ceil(items.length/columnas);
    items.forEach((n,i)=>{
      const fila=Math.floor(i/columnas), col=i%columnas;
      n.pos={
        x:(sem-5)*19,
        y:(filas-1)*5.2-fila*10.4,
        z:(col-(columnas-1)/2)*11+(sem%2?2:-2)
      };
    });
  }
  const porId=new Map(nodos.map(n=>[n.id,n]));
  const ramas=[];
  for(const n of nodos){
    if(n.tipo!=="asig") continue;
    for(const requisito of (n.d.req||[])){
      const opciones=[].concat(requisito).map(nc).filter(id=>porId.has(id));
      for(const origen of opciones) ramas.push({origen,destino:n.id,alternativa:opciones.length>1});
    }
  }
  return {nodos,porId,ramas};
}

function textoSemestre3D(sem){ return sem===0 ? "Nivelación" : `Semestre ${ROMANOS[sem]}`; }
function abreviar3D(s,n=24){ s=String(s||""); return s.length>n ? s.slice(0,n-1)+"…" : s; }

function crearEtiquetaAvance3D(THREE, linea1, linea2, {fondo="rgba(255,255,255,.90)", tinta="#182720"}={}){
  const c=document.createElement("canvas"); c.width=384; c.height=104;
  const g=c.getContext("2d");
  g.fillStyle=fondo; g.strokeStyle="rgba(92,107,96,.32)"; g.lineWidth=2;
  g.beginPath(); g.roundRect(2,2,380,100,13); g.fill(); g.stroke();
  g.textAlign="center"; g.textBaseline="middle"; g.fillStyle=tinta;
  g.font="600 27px 'IBM Plex Mono', monospace"; g.fillText(linea1,192,32);
  g.font="600 25px 'Archivo', sans-serif"; g.fillText(abreviar3D(linea2),192,72);
  const tex=new THREE.CanvasTexture(c); tex.colorSpace=THREE.SRGBColorSpace; tex.minFilter=THREE.LinearFilter;
  const s=new THREE.Sprite(new THREE.SpriteMaterial({map:tex,transparent:true,depthTest:true,depthWrite:false}));
  s.scale.set(14.5,3.9,1); s.renderOrder=3;
  return s;
}

function estadoNodoAvance3D(n, cubiertas, enHorario, planIdx){
  const ev=n.tipo==="ranura" ? evaluarRanura(n.r,cubiertas) : evaluar(n.id);
  const candidatas=n.tipo==="ranura" && n.r.grupo ? (GRUPOS_RANURA[n.r.grupo]||[]) : [];
  const cursando=n.tipo==="asig" ? enHorario.has(n.id) : [...enHorario].some(c=>candidatas.includes(c));
  return {ev,cursando,planeada:planIdx.has(n.id) ? planIdx.get(n.id) : null};
}

function mostrarEstadoAvance3D(texto, reintentar=false){
  const e=$("#avance3dEstado"); if(!e) return;
  e.hidden=false; e.replaceChildren(document.createTextNode(texto));
  if(reintentar){
    const b=document.createElement("button"); b.type="button"; b.textContent="Reintentar";
    b.addEventListener("click",()=>{ AVANCE3D.carga=null; iniciarAvance3D(); });
    e.appendChild(b);
  }
}

function planIndiceAvance3D(){
  const m=new Map(); PLAN.forEach((s,i)=>s.items.forEach(id=>m.set(id,i))); return m;
}

function pintarDetalleAvance3D(id){
  const n=AVANCE3D.porId.get(id);
  const titulo=$("#avance3dDetalleTitulo"), meta=$("#avance3dDetalleMeta");
  const estado=$("#avance3dDetalleEstado"), texto=$("#avance3dDetalleTexto");
  const lista=$("#avance3dRequisitos"), boton=$("#avance3dAprobar");
  if(!n){
    titulo.textContent="Selecciona una asignatura"; meta.textContent="Toca uno de los nodos del mapa.";
    estado.hidden=true; texto.textContent="Aquí verás sus créditos, estado y ramas de prerrequisitos.";
    lista.replaceChildren(); boton.hidden=true; return;
  }
  const cubiertas=asignacionRanuras(), enHorario=codigosSeleccion(), planIdx=planIndiceAvance3D();
  const info=estadoNodoAvance3D(n,cubiertas,enHorario,planIdx), ev=info.ev;
  titulo.textContent=n.nom;
  meta.textContent=`${n.id} · ${n.cr} cr · ${textoSemestre3D(n.sem)} · ${NOMBRE_COMP[n.comp]||n.comp}`;
  estado.hidden=false; estado.className=`avance3d-estado-nodo ${ev.estado}`;
  estado.textContent=ev.estado==="aprobada" ? "Aprobada" : ev.estado==="libre" ? "Disponible" : "Bloqueada";
  const notas=[];
  if(info.cursando) notas.push("Está incluida en el horario actual.");
  if(info.planeada!=null) notas.push(`Está planeada en ${etiquetaPeriodo(info.planeada)} (P${info.planeada+1}).`);
  if(n.tipo==="ranura") notas.push("Es una casilla flexible del plan.");
  texto.textContent=notas.join(" ") || `${n.agr||"Plan de estudios"}.`;

  lista.replaceChildren();
  const agregar=(contenido,cumple=false)=>{
    const li=document.createElement("li"); li.textContent=contenido; if(cumple) li.className="cumple"; lista.appendChild(li);
  };
  for(const req of (n.d.req||[])){
    const ops=[].concat(req), cumple=ops.some(x=>APROBADAS.has(nc(x)));
    agregar(`${cumple?"✓ ":"Pendiente: "}${ops.map(nombrePlan).join(" o ")}`,cumple);
  }
  if(n.d.ca){
    const tengo=creditosAprobados()[n.d.ca.comp]||0, cumple=tengo>=n.d.ca.n;
    const comp=n.d.ca.comp==="TOT" ? "del plan" : (NOMBRE_COMP[n.d.ca.comp]||n.d.ca.comp).toLowerCase();
    agregar(`${cumple?"✓ ":"Pendiente: "}${n.d.ca.n} créditos ${comp} (${tengo}/${n.d.ca.n})`,cumple);
  }
  if(!lista.children.length) agregar("No tiene prerrequisitos registrados.",true);

  boton.hidden=false; boton.disabled=false; boton.classList.toggle("desmarcar",ev.estado==="aprobada");
  if(n.tipo==="ranura" && ev.cubre){
    boton.textContent=`Cubierta por ${nombrePlan(ev.cubre)}`; boton.disabled=true;
  }else{
    boton.textContent=ev.estado==="aprobada" ? "Desmarcar aprobada" : "Marcar como aprobada";
    boton.onclick=()=>alternarAprobada(n.id);
  }
}

function actualizarRamasAvance3D(){
  if(!AVANCE3D.listo) return;
  const elegido=AVANCE3D.seleccionado;
  for(const linea of AVANCE3D.ramas){
    const r=linea.userData.rama;
    const entra=elegido && r.destino===elegido;
    const sale=elegido && r.origen===elegido;
    if(entra){ linea.material.color.set(0x147A46); linea.material.opacity=.95; }
    else if(sale){ linea.material.color.set(0x2B72B8); linea.material.opacity=.95; }
    else{
      linea.material.color.set(r.alternativa?0x8A4FBF:0x8B9790);
      linea.material.opacity=AVANCE3D.mostrarTodas?.18:.018;
    }
    linea.visible=entra||sale||AVANCE3D.mostrarTodas;
  }
  if(AVANCE3D.render) AVANCE3D.render();
}

function enfocarNodoAvance3D(id){
  const n=AVANCE3D.porId.get(id); if(!n || !AVANCE3D.camera || !AVANCE3D.controls) return;
  AVANCE3D.controls.target.set(n.pos.x,n.pos.y,n.pos.z);
  AVANCE3D.camera.position.set(n.pos.x,n.pos.y+17,n.pos.z+58);
  AVANCE3D.controls.update(); AVANCE3D.render();
}

function seleccionarNodoAvance3D(id,{enfocar=false}={}){
  AVANCE3D.seleccionado=id;
  const n=AVANCE3D.porId.get(id);
  if(AVANCE3D.seleccion && n){
    AVANCE3D.seleccion.visible=true;
    AVANCE3D.seleccion.position.set(n.pos.x,n.pos.y,n.pos.z);
  }
  const buscador=$("#avance3dBuscar"); if(buscador && buscador.value!==id) buscador.value=id;
  pintarDetalleAvance3D(id); actualizarRamasAvance3D();
  if(enfocar) enfocarNodoAvance3D(id); else if(AVANCE3D.render) AVANCE3D.render();
}

function actualizarVisualesAvance3D(){
  if(!AVANCE3D.listo) return;
  const {THREE}=AVANCE3D.mods, cubiertas=asignacionRanuras(), enHorario=codigosSeleccion(), planIdx=planIndiceAvance3D();
  const colores={aprobada:0x147A46,libre:0x2B72B8,bloqueada:0xB8C0BA};
  for(const n of AVANCE3D.nodos){
    const info=estadoNodoAvance3D(n,cubiertas,enHorario,planIdx); n.info=info;
    const mesh=n.tipo==="asig" ? AVANCE3D.mallas[0] : AVANCE3D.mallas[1];
    mesh.setColorAt(n.meshIndex,new THREE.Color(colores[info.ev.estado]||0xB8C0BA));
  }
  for(const m of AVANCE3D.mallas){ if(m.instanceColor) m.instanceColor.needsUpdate=true; }
  if(AVANCE3D.seleccionado) pintarDetalleAvance3D(AVANCE3D.seleccionado);
  actualizarRamasAvance3D(); AVANCE3D.render();
}

async function iniciarAvance3D(){
  const cont=$("#avance3dEscena"), canvas=$("#avance3dCanvas");
  if(!cont || !canvas || AVANCE3D.iniciando || AVANCE3D.listo) return;
  AVANCE3D.iniciando=true; mostrarEstadoAvance3D("Cargando el mapa 3D…");
  let mods;
  try{ mods=await cargarThreeAvance(); }
  catch(e){
    AVANCE3D.iniciando=false;
    mostrarEstadoAvance3D("No se pudo cargar la vista 3D. La malla completa sigue disponible debajo.",true);
    return;
  }
  if(!canvas.isConnected){ AVANCE3D.iniciando=false; return; }
  const {THREE,OrbitControls}=mods; AVANCE3D.mods=mods;
  let renderer;
  try{ renderer=new THREE.WebGLRenderer({canvas,antialias:true,alpha:true}); }
  catch(e){
    AVANCE3D.iniciando=false;
    mostrarEstadoAvance3D("Este navegador no pudo iniciar WebGL. Usa la malla completa que aparece debajo.");
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
  renderer.outputColorSpace=THREE.SRGBColorSpace;
  const scene=new THREE.Scene();
  const camera=new THREE.PerspectiveCamera(39,1,.5,1000);
  const controls=new OrbitControls(camera,renderer.domElement);
  controls.target.set(0,0,0); controls.enableDamping=false; controls.enablePan=true;
  controls.minDistance=50; controls.maxDistance=520; controls.maxPolarAngle=Math.PI*.94;
  renderer.domElement.style.touchAction=matchMedia("(pointer:coarse)").matches?"pan-y":"none";
  scene.add(new THREE.HemisphereLight(0xffffff,0x9fb0a4,1.35));
  const luz=new THREE.DirectionalLight(0xffffff,1.3); luz.position.set(70,100,120); scene.add(luz);

  const datos=construirDatosAvance3D();
  AVANCE3D.nodos=datos.nodos; AVANCE3D.porId=datos.porId;

  const buscador=$("#avance3dBuscar");
  buscador.replaceChildren(new Option("Buscar asignatura…",""));
  for(let sem=0;sem<=10;sem++){
    const grupo=document.createElement("optgroup"); grupo.label=textoSemestre3D(sem);
    datos.nodos.filter(n=>n.sem===sem).forEach(n=>grupo.appendChild(new Option(`${n.nom} · ${n.id}`,n.id)));
    buscador.appendChild(grupo);
  }
  buscador.onchange=()=>{ if(buscador.value) seleccionarNodoAvance3D(buscador.value,{enfocar:true}); };
  const btnRamas=$("#avance3dRamas");
  btnRamas.onclick=()=>{
    AVANCE3D.mostrarTodas=!AVANCE3D.mostrarTodas;
    btnRamas.setAttribute("aria-pressed",String(AVANCE3D.mostrarTodas));
    btnRamas.textContent=AVANCE3D.mostrarTodas ? "Ocultar ramas no relacionadas" : "Mostrar todas las ramas";
    actualizarRamasAvance3D();
  };

  const porTipo={asig:datos.nodos.filter(n=>n.tipo==="asig"),ranura:datos.nodos.filter(n=>n.tipo==="ranura")};
  const matNodo=new THREE.MeshStandardMaterial({roughness:.48,metalness:.04,vertexColors:true});
  const asig=new THREE.InstancedMesh(new THREE.SphereGeometry(1.5,18,14),matNodo,porTipo.asig.length);
  const ranura=new THREE.InstancedMesh(new THREE.OctahedronGeometry(1.85,0),matNodo.clone(),porTipo.ranura.length);
  const dummy=new THREE.Object3D(); AVANCE3D.dummy=dummy;
  for(const [tipo,mesh] of [["asig",asig],["ranura",ranura]]){
    mesh.userData.ids=[];
    porTipo[tipo].forEach((n,i)=>{
      n.meshIndex=i; mesh.userData.ids[i]=n.id;
      dummy.position.set(n.pos.x,n.pos.y,n.pos.z); dummy.scale.setScalar(1); dummy.updateMatrix(); mesh.setMatrixAt(i,dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate=true; scene.add(mesh);
  }
  AVANCE3D.mallas=[asig,ranura];

  /* Cada rama conserva su propio material para poder ocultarla o resaltarla
     según la asignatura seleccionada. La red completa queda disponible como
     opción, pero no se muestra de entrada para evitar el efecto «telaraña». */
  for(const r of datos.ramas){
    const a=datos.porId.get(r.origen).pos,b=datos.porId.get(r.destino).pos;
    const geo=new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(a.x,a.y,a.z),new THREE.Vector3(b.x,b.y,b.z)]);
    const material=r.alternativa
      ? new THREE.LineDashedMaterial({color:0x8A4FBF,transparent:true,opacity:.18,dashSize:1.5,gapSize:1})
      : new THREE.LineBasicMaterial({color:0x8B9790,transparent:true,opacity:.18});
    const linea=new THREE.Line(geo,material); if(r.alternativa) linea.computeLineDistances();
    linea.userData.rama=r; linea.visible=false; scene.add(linea); AVANCE3D.ramas.push(linea);
  }

  /* Solo los encabezados de semestre permanecen visibles. Los nombres de las
     61 materias aparecen al pasar el puntero o al seleccionarlas. */
  for(let sem=0;sem<=10;sem++){
    const et=crearEtiquetaAvance3D(THREE,sem===0?"NIVELACIÓN":`SEM ${ROMANOS[sem]}`,"",{fondo:"rgba(24,39,32,.90)",tinta:"#FAFBF7"});
    et.scale.set(11,3,1); et.position.set((sem-5)*19,34,-12); scene.add(et);
    const g=new THREE.BufferGeometry().setFromPoints([new THREE.Vector3((sem-5)*19,-30,-17),new THREE.Vector3((sem-5)*19,30,-17)]);
    scene.add(new THREE.Line(g,new THREE.LineBasicMaterial({color:0xC9D3CB,transparent:true,opacity:.42})));
  }
  const aroSel=new THREE.Mesh(new THREE.TorusGeometry(2.75,.28,10,30),new THREE.MeshBasicMaterial({color:0xE09A1A,depthTest:false}));
  aroSel.visible=false; aroSel.renderOrder=5; scene.add(aroSel); AVANCE3D.seleccion=aroSel;

  function render(){ renderer.render(scene,camera); }
  function vistaInicial(){
    const aspecto=Math.max(.45,cont.clientWidth/Math.max(cont.clientHeight,1));
    camera.position.set(0,aspecto<1.05?72:58,aspecto<1.05?365:238);
    controls.target.set(0,0,0); controls.update(); render();
  }
  function medir(){
    const w=cont.clientWidth||400,h=cont.clientHeight||480; if(w<2||h<2) return;
    renderer.setSize(w,h,false); camera.aspect=w/h; camera.updateProjectionMatrix(); render();
  }
  const ro=new ResizeObserver(medir); ro.observe(cont);
  controls.addEventListener("change",render);
  $("#avance3dReset").onclick=vistaInicial;

  const raycaster=new THREE.Raycaster(), puntero=new THREE.Vector2(), tooltip=$("#avance3dTooltip"); let abajo=null;
  function interseccion(e){
    const r=canvas.getBoundingClientRect();
    puntero.x=(e.clientX-r.left)/r.width*2-1; puntero.y=-((e.clientY-r.top)/r.height*2-1);
    raycaster.setFromCamera(puntero,camera);
    return raycaster.intersectObjects(AVANCE3D.mallas,false)[0]||null;
  }
  canvas.addEventListener("pointerdown",e=>{ abajo={x:e.clientX,y:e.clientY}; tooltip.hidden=true; });
  canvas.addEventListener("pointerup",e=>{
    if(!abajo) return; const mov=Math.hypot(e.clientX-abajo.x,e.clientY-abajo.y); abajo=null;
    if(mov>7) return; const hit=interseccion(e); if(!hit) return;
    seleccionarNodoAvance3D(hit.object.userData.ids[hit.instanceId]);
  });
  canvas.addEventListener("pointermove",e=>{
    if(abajo){ tooltip.hidden=true; return; }
    const hit=interseccion(e); canvas.style.cursor=hit?"pointer":"grab";
    if(!hit){ tooltip.hidden=true; return; }
    const id=hit.object.userData.ids[hit.instanceId], n=AVANCE3D.porId.get(id), r=canvas.getBoundingClientRect();
    tooltip.textContent=`${n.nom} · ${textoSemestre3D(n.sem)}`;
    tooltip.style.left=`${e.clientX-r.left}px`; tooltip.style.top=`${e.clientY-r.top}px`; tooltip.hidden=false;
  });
  canvas.addEventListener("pointerleave",()=>{ canvas.style.cursor="grab"; abajo=null; tooltip.hidden=true; });

  AVANCE3D.renderer=renderer; AVANCE3D.scene=scene; AVANCE3D.camera=camera; AVANCE3D.controls=controls;
  AVANCE3D.render=render; AVANCE3D.resize=medir; AVANCE3D.listo=true; AVANCE3D.iniciando=false;
  $("#avance3dEstado").hidden=true;
  medir(); vistaInicial(); actualizarVisualesAvance3D();
}

function actualizarAvance3D(){
  if(AVANCE3D.listo) actualizarVisualesAvance3D();
  else iniciarAvance3D();
}

/* ================= Malla 2D de prerrequisitos ================= */
const MALLA2D={seleccion:null,grafo:null,relaciones:null,relacionesVisibles:false,observer:null,raf:0,clickTimer:null};

function grafoMalla2D(){
  if(MALLA2D.grafo) return MALLA2D.grafo;
  const ids=new Set(Object.entries(PENSUM).filter(([,d])=>!d.opt).map(([id])=>id));
  const padres=new Map(), hijos=new Map(), aristas=[];
  const agrega=(m,k,v)=>{ if(!m.has(k)) m.set(k,new Set()); m.get(k).add(v); };
  for(const [destino,d] of Object.entries(PENSUM)){
    if(d.opt || !ids.has(destino)) continue;
    for(const requisito of (d.req||[])){
      const opciones=[].concat(requisito).map(nc).filter(id=>ids.has(id));
      for(const origen of opciones){
        aristas.push({origen,destino,alternativa:opciones.length>1});
        agrega(padres,destino,origen); agrega(hijos,origen,destino);
      }
    }
  }
  return MALLA2D.grafo={ids,padres,hijos,aristas};
}

function recorrerMalla2D(inicio,mapa){
  const vistos=new Set(), pila=[inicio];
  while(pila.length){
    const actual=pila.pop();
    for(const siguiente of (mapa.get(actual)||[])){
      if(vistos.has(siguiente)) continue;
      vistos.add(siguiente); pila.push(siguiente);
    }
  }
  vistos.delete(inicio); return vistos;
}

function relacionesMalla2D(id){
  const g=grafoMalla2D();
  const prerrequisitos=recorrerMalla2D(id,g.padres);
  const desbloqueadas=recorrerMalla2D(id,g.hijos);
  const aristasPrereq=g.aristas.filter(a=>prerrequisitos.has(a.origen)&&(a.destino===id||prerrequisitos.has(a.destino)));
  const aristasDesbloq=g.aristas.filter(a=>(a.origen===id||desbloqueadas.has(a.origen))&&desbloqueadas.has(a.destino));
  return {prerrequisitos,desbloqueadas,aristasPrereq,aristasDesbloq};
}

function poblarBuscadorMalla2D(){
  const sel=$("#malla2dBuscar"); if(!sel || sel.options.length>1) return;
  for(let sem=0;sem<=10;sem++){
    const grupo=document.createElement("optgroup"); grupo.label=sem===0?"Nivelación":`Semestre ${ROMANOS[sem]}`;
    const items=[];
    for(const [id,d] of Object.entries(PENSUM)) if(!d.opt&&d.sem===sem) items.push({id,nom:d.nom});
    for(const r of RANURAS) if(r.sem===sem) items.push({id:r.id,nom:`${r.nom} · ${r.agr}`});
    items.sort((a,b)=>a.nom.localeCompare(b.nom,"es"));
    for(const it of items) grupo.appendChild(new Option(`${it.nom} · ${it.id}`,it.id));
    sel.appendChild(grupo);
  }
  sel.addEventListener("change",()=>{ if(sel.value) seleccionarMalla2D(sel.value,{centrar:true}); });
  $("#malla2dLimpiar").addEventListener("click",()=>limpiarSeleccionMalla2D());
}

function dibujarConexionesMalla2D(rel){
  cancelAnimationFrame(MALLA2D.raf);
  MALLA2D.raf=requestAnimationFrame(()=>{
    const raiz=$("#mallaRed"), svg=$("#mallaConexiones"), grupo=$("#mallaLineas");
    if(!raiz||!svg||!grupo) return;
    const rr=raiz.getBoundingClientRect(), ancho=raiz.scrollWidth, alto=raiz.offsetHeight;
    svg.setAttribute("viewBox",`0 0 ${ancho} ${alto}`); svg.setAttribute("width",ancho); svg.setAttribute("height",alto);
    grupo.replaceChildren();
    const pinta=(a,tipo)=>{
      const origen=raiz.querySelector(`.caja[data-id="${a.origen}"]`);
      const destino=raiz.querySelector(`.caja[data-id="${a.destino}"]`);
      if(!origen||!destino) return;
      const ro=origen.getBoundingClientRect(), rd=destino.getBoundingClientRect();
      const x1=ro.right-rr.left, y1=ro.top-rr.top+ro.height/2;
      const x2=rd.left-rr.left, y2=rd.top-rr.top+rd.height/2;
      const dx=Math.max(18,(x2-x1)*.52);
      const p=document.createElementNS("http://www.w3.org/2000/svg","path");
      p.setAttribute("d",`M ${x1} ${y1} C ${x1+dx} ${y1}, ${x2-dx} ${y2}, ${x2} ${y2}`);
      p.setAttribute("class",`${tipo}${a.alternativa?" alternativa":""}`); grupo.appendChild(p);
    };
    rel.aristasPrereq.forEach(a=>pinta(a,"prerrequisito"));
    rel.aristasDesbloq.forEach(a=>pinta(a,"desbloquea"));
  });
}

function pintarDetalleMalla2D(id,rel=null){
  const d=PENSUM[id]||RANURA[id], esRanura=!!RANURA[id]; if(!d) return;
  const cubiertas=asignacionRanuras();
  const ev=esRanura?evaluarRanura(d,cubiertas):evaluar(id);
  $("#malla2dDetalleTitulo").textContent=d.nom;
  const estado=ev.estado==="aprobada"?"Aprobada":ev.estado==="libre"?"Disponible":"Bloqueada";
  $("#malla2dDetalleMeta").textContent=`${id} · ${d.cr} cr · ${d.sem===0?"Nivelación":"Semestre "+ROMANOS[d.sem]} · ${estado}`;
  if(rel){
    const directos=grafoMalla2D().padres.get(id)?.size||0, abre=grafoMalla2D().hijos.get(id)?.size||0;
    $("#malla2dResumen").innerHTML=`<b>${rel.prerrequisitos.size}</b> prerrequisitos en la cadena (${directos} directos) · <b>${rel.desbloqueadas.size}</b> materias desbloqueadas (${abre} directas).`;
  }else{
    $("#malla2dResumen").textContent="Haz doble clic sobre una tarjeta para mostrar sus prerrequisitos y las materias que desbloquea.";
  }
  const boton=$("#malla2dAprobar"); boton.hidden=false; boton.disabled=false;
  boton.classList.toggle("desmarcar",ev.estado==="aprobada");
  if(esRanura&&ev.cubre){
    boton.textContent=`Cubierta por ${nombrePlan(ev.cubre)}`; boton.disabled=true;
  }else{
    boton.textContent=ev.estado==="aprobada"?"Desmarcar aprobada":"Marcar como aprobada";
    boton.onclick=()=>alternarAprobada(id);
  }
}

function seleccionarMalla2D(id,{centrar=false,mostrarRelaciones=false,alternar=false}={}){
  const caja=document.querySelector(`#malla .caja[data-id="${id}"]`); if(!caja) return;
  if(alternar&&MALLA2D.seleccion===id){ limpiarSeleccionMalla2D(); return; }
  MALLA2D.seleccion=id; MALLA2D.relacionesVisibles=mostrarRelaciones;
  const rel=mostrarRelaciones?relacionesMalla2D(id):null; MALLA2D.relaciones=rel;
  const malla=$("#malla"); malla.classList.toggle("con-seleccion",mostrarRelaciones);
  malla.querySelectorAll(".caja").forEach(b=>{
    const bid=b.dataset.id;
    b.classList.toggle("seleccionada",bid===id);
    b.classList.toggle("prerrequisito",!!rel&&rel.prerrequisitos.has(bid));
    b.classList.toggle("desbloqueada",!!rel&&rel.desbloqueadas.has(bid));
    b.classList.toggle("no-relacionada",!!rel&&bid!==id&&!rel.prerrequisitos.has(bid)&&!rel.desbloqueadas.has(bid));
  });
  const sel=$("#malla2dBuscar"); if(sel.value!==id) sel.value=id;
  $("#malla2dLimpiar").hidden=false;
  pintarDetalleMalla2D(id,rel);
  if(rel) dibujarConexionesMalla2D(rel); else $("#mallaLineas").replaceChildren();
  if(centrar){
    const scroll=$("#mallaScroll"), rc=caja.getBoundingClientRect(), rs=scroll.getBoundingClientRect();
    scroll.scrollTo({left:Math.max(0,scroll.scrollLeft+rc.left-rs.left-scroll.clientWidth/2+rc.width/2),behavior:"smooth"});
  }
}

/* Un clic marca/desmarca la materia como aprobada; se retrasa un instante para
   no dispararlo en el primer clic de un doble clic (que muestra conexiones). */
function programarAprobarMalla2D(id){
  clearTimeout(MALLA2D.clickTimer);
  MALLA2D.clickTimer=setTimeout(()=>{ MALLA2D.clickTimer=null; alternarAprobada(id); },230);
}
function mostrarRelacionesMalla2D(id){
  clearTimeout(MALLA2D.clickTimer); MALLA2D.clickTimer=null;
  seleccionarMalla2D(id,{mostrarRelaciones:true});
}

function limpiarSeleccionMalla2D(){
  clearTimeout(MALLA2D.clickTimer); MALLA2D.clickTimer=null;
  MALLA2D.seleccion=null; MALLA2D.relaciones=null; MALLA2D.relacionesVisibles=false;
  const malla=$("#malla"); malla.classList.remove("con-seleccion");
  malla.querySelectorAll(".caja").forEach(b=>b.classList.remove("seleccionada","prerrequisito","desbloqueada","no-relacionada"));
  $("#mallaLineas").replaceChildren(); $("#malla2dBuscar").value=""; $("#malla2dLimpiar").hidden=true;
  $("#malla2dDetalleTitulo").textContent="Selecciona una asignatura";
  $("#malla2dDetalleMeta").textContent="Un clic aprueba o desmarca; el doble clic muestra conexiones.";
  $("#malla2dResumen").textContent="Marca tu avance con un clic. Las relaciones aparecen al hacer doble clic sobre una materia.";
  $("#malla2dAprobar").hidden=true;
}

function actualizarMalla2D(){
  poblarBuscadorMalla2D();
  if(!MALLA2D.observer&&window.ResizeObserver){
    MALLA2D.observer=new ResizeObserver(()=>{ if(MALLA2D.relacionesVisibles&&MALLA2D.relaciones) dibujarConexionesMalla2D(MALLA2D.relaciones); });
    MALLA2D.observer.observe($("#mallaRed"));
  }
  if(MALLA2D.seleccion) seleccionarMalla2D(MALLA2D.seleccion,{mostrarRelaciones:MALLA2D.relacionesVisibles});
  else $("#mallaLineas").replaceChildren();
}

/* Marca en una caja de la malla las del plan futuro: borde derecho con el
   color del semestre en «Planear lo que falta», fondo blanqueado con ese
   color y una etiqueta con la inicial del periodo («2026-2» → «P1», etc.).
   En realidad la etiqueta es «P1», «P2»… siguiendo el índice del semestre
   planeado, para no meter texto largo en una caja de 96px. */
function marcarPlanEnCaja(b, pi){
  if(pi == null) return;
  const c = colorPlan(pi, PLAN.length);
  b.classList.add("en-plan");
  b.style.setProperty("--plan-color", c);
  b.style.setProperty("--plan-bg", aclarar(c, 0.64));
  b.dataset.planBadge = `P${pi+1}`;
  b.title = (b.title ? b.title + " · " : "") + `Planeada en ${etiquetaPeriodo(pi)} (semestre ${pi+1} del plan).`;
}

function pintarAvance(){
  const cont = $("#malla"); if(!cont) return;
  const t = creditosAprobados();
  const enHorario = codigosSeleccion();
  const cubiertas = asignacionRanuras();

  /* Mapa id -> índice de semestre planeado. Se reconstruye en cada repintado
     de la malla, así que cualquier cambio del planeador (agregar, quitar,
     autocompletar) se refleja al instante. */
  const planIdx = new Map();
  PLAN.forEach((sem, i) => sem.items.forEach(id => planIdx.set(id, i)));


  // Barras por componente
  const barras = $("#barrasAvance");
  barras.innerHTML = ["B","C","L","TOT"].map(c=>{
    const rot = c==="TOT" ? "Total del plan" : NOMBRE_COMP[c];
    const val = t[c]||0, meta = META[c];
    const pct = Math.min(100, meta ? val/meta*100 : 0);
    return `<div class="barra comp-${c}">
      <div class="rot"><span>${rot}</span><b>${val}/${meta}</b></div>
      <div class="riel"><div class="relleno" style="width:${pct}%"></div></div>
    </div>`;
  }).join("");
  const hechas = [...APROBADAS].filter(id => PENSUM[id] || RANURA[id]).length + cubiertas.size
                 - [...cubiertas.keys()].filter(id => APROBADAS.has(id)).length;
  $("#resumenAvance").textContent = `${t.TOT} de ${META.TOT} créditos · ${hechas} casillas cubiertas`;
  actualizarInsignias();

  // Mini-malla: una columna por semestre, con asignaturas y casillas flexibles
  const porSem = new Map();
  const mete = (sem, item) => { if(!porSem.has(sem)) porSem.set(sem, []); porSem.get(sem).push(item); };
  for(const [cod,d] of Object.entries(PENSUM)){
    if(d.opt) continue;             // las optativas viven en su casilla flexible
    mete(d.sem, {tipo:"asig", cod, d});
  }
  for(const r of RANURAS) mete(r.sem, {tipo:"ranura", r});

  cont.innerHTML="";
  for(let s=0; s<=10; s++){
    const col=document.createElement("div"); col.className="col";
    col.insertAdjacentHTML("beforeend", `<div class="cab">${s===0?"NIVEL.":"SEM "+ROMANOS[s]}</div>`);
    // las asignaturas con código van primero; las casillas flexibles, al final
    const items = (porSem.get(s)||[]).slice().sort((a,b)=>{
      if(a.tipo!==b.tipo) return a.tipo==="asig" ? -1 : 1;
      const na = a.tipo==="asig" ? a.d.nom : a.r.nom;
      const nb = b.tipo==="asig" ? b.d.nom : b.r.nom;
      return na.localeCompare(nb,"es");
    });
    for(const it of items){
      col.appendChild(it.tipo==="asig"
        ? cajaAsignatura(it.cod, it.d, enHorario, planIdx)
        : cajaRanura(it.r, cubiertas, enHorario, planIdx));
    }
    cont.appendChild(col);
  }
  actualizarMalla2D();
}

function cajaAsignatura(cod, d, enHorario, planIdx){
  const ev = evaluar(cod);
  const b = document.createElement("button");
  b.type="button"; b.className=`caja comp-${d.comp}`; b.dataset.id=cod;
  b.classList.add(ev.estado==="aprobada" ? "ok" : ev.estado==="libre" ? "lista" : "bloq");
  if(enHorario.has(cod)) b.classList.add("encurso");
  b.innerHTML=`<span class="n">${d.nom}</span><span class="c">${cod} · ${d.cr} cr</span>`;
  b.title = ev.estado==="aprobada" ? "Aprobada · clic: desmarcar · doble clic: ver conexiones"
    : ev.faltan.length ? "Falta: " + ev.faltan.map(listaOps).join(", ") + " · clic para marcar como aprobada · doble clic para ver conexiones"
    : ev.ca ? "Falta: " + textoCA(ev.ca) + " · clic para marcar como aprobada · doble clic para ver conexiones"
    : "Puedes inscribirla · clic: marcar como aprobada · doble clic: ver conexiones";
  marcarPlanEnCaja(b, planIdx ? planIdx.get(cod) : undefined);
  b.addEventListener("click",e=>{ if(e.detail<2) programarAprobarMalla2D(cod); });
  b.addEventListener("dblclick",e=>{ e.preventDefault(); mostrarRelacionesMalla2D(cod); });
  return b;
}

function cajaRanura(r, cubiertas, enHorario, planIdx){
  const ev = evaluarRanura(r, cubiertas);
  const b = document.createElement("button");
  b.type="button"; b.className=`caja ranura comp-${r.comp}`; b.dataset.id=r.id;
  b.classList.add(ev.estado==="aprobada" ? "ok" : ev.estado==="libre" ? "lista" : "bloq");
  // ¿hay en el horario una materia que podría llenar esta casilla?
  const candidatas = GRUPOS_RANURA[r.grupo] || [];
  if(r.grupo && [...enHorario].some(c => candidatas.includes(c))) b.classList.add("encurso");

  const pie = ev.cubre
    ? `<span class="c">${nombrePlan(ev.cubre)}</span>`
    : `<span class="c">${r.agr} · ${r.cr} cr</span>`;
  b.innerHTML = `<span class="n">${r.nom}</span>${pie}`;

  if(ev.cubre){
    b.title = `Cubierta por ${nombrePlan(ev.cubre)} (${ev.cubre}) · doble clic: ver conexiones`;
  }else{
    b.title = ev.estado==="aprobada" ? "Marcada como aprobada · clic: desmarcar · doble clic: ver conexiones"
      : ev.ca ? "Falta: " + textoCA(ev.ca) + " · clic para marcarla · doble clic para ver conexiones"
      : r.grupo ? "Se marca sola al aprobar una asignatura del grupo · clic para marcarla a mano · doble clic: ver conexiones"
      : "Casilla flexible del plan · clic para marcarla · doble clic: ver conexiones";
  }
  marcarPlanEnCaja(b, planIdx ? planIdx.get(r.id) : undefined);
  b.addEventListener("click",e=>{ if(e.detail<2 && !ev.cubre) programarAprobarMalla2D(r.id); });
  b.addEventListener("dblclick",e=>{ e.preventDefault(); mostrarRelacionesMalla2D(r.id); });
  return b;
}

/* Atajo: dar por cubierto todo lo del plan hasta cierto semestre, casillas
   flexibles incluidas. Las optativas con código se dejan quietas: la casilla
   ya las representa y marcarlas duplicaría el conteo. */
function aprobarHasta(sem){
  for(const [cod,d] of Object.entries(PENSUM)) if(!d.opt && d.sem<=sem) APROBADAS.add(cod);
  for(const r of RANURAS) if(r.sem<=sem) APROBADAS.add(r.id);
  avanceAlmacen.guardar(APROBADAS);
  for(const s of PLAN) s.items = s.items.filter(x=>!APROBADAS.has(x)); planAlmacen.guardar(PLAN);
  pintarLista(); pintarHorario(); pintarAvance(); pintarGenLista(); pintarPlaneador();
  evento('aprobar_hasta_semestre', {semestre: sem});
}

function pintarDetalleImpresion(){
  const cuerpo=$("#cuerpoImpresion"); if(!cuerpo) return;
  const filas=[];
  for(const k of seleccion){
    const [c,gn]=k.split("|"); const m=MATERIAS.get(c); if(!m) continue;
    const g=m.grupos.get(gn); if(!g) continue;
    const hor=g.sesiones.map(s=>`${s.dia.slice(0,3)} ${deMin(s.ini)}–${deMin(s.fin)}`).join("<br>")||"—";
    const sal=[...new Set(g.sesiones.map(s=>s.salon).filter(Boolean))].join(", ")||"—";
    filas.push({nombre:m.nombre, html:`<tr>
      <td class="mono">${m.codigo}</td><td>${m.nombre}</td>
      <td class="mono">${m.creditos||"?"}</td><td class="mono">${grupoCorto(gn)}</td>
      <td>${enlacesDocentes(g.profesores)}</td>
      <td class="mono">${hor}</td><td class="mono">${sal}</td></tr>`});
  }
  filas.sort((a,b)=>a.nombre.localeCompare(b.nombre,"es"));
  cuerpo.innerHTML = filas.map(f=>f.html).join("") ||
    '<tr><td colspan="7">Todavía no hay grupos en el horario.</td></tr>';
  const fecha=new Date().toLocaleDateString("es-CO",{day:"2-digit",month:"long",year:"numeric"});
  $("#metaImpresion").textContent =
    `${filas.length} ${filas.length===1?"grupo":"grupos"} · ${$("#totalCreditos").textContent} · impreso el ${fecha}`;

  // cabecera editorial del poster (solo visible al imprimir)
  const ses=sesionesSeleccion();
  const horas=ses.reduce((t,x)=>t+(x.fin-x.ini),0)/60;
  const set=(id,v)=>{ const e=$(id); if(e) e.textContent=v; };
  set("#pcFecha", fecha);
  set("#pcCred", parseInt($("#totalCreditos").textContent)||0);
  set("#pcGrupos", filas.length);
  set("#pcHoras", horas.toLocaleString("es-CO",{maximumFractionDigits:1}));
  set("#pcDias", new Set(ses.map(x=>x.dia)).size);
  set("#pcFranja", ses.length ? `${deMin(Math.min(...ses.map(x=>x.ini)))}–${deMin(Math.max(...ses.map(x=>x.fin)))}` : "—");
}

/* ================= Resumen por snapshot =================
   El historial viene por grupo, no por corrida. Para poder preguntar «¿qué
   cambió en la lectura de las 6 de la tarde?» hay que reagruparlo: se juntan
   en una misma corrida todos los puntos cuyos instantes están pegados. El
   workflow corre cada 30 minutos y un barrido tarda unos pocos, así que un
   hueco de más de 12 minutos marca corrida nueva sin ambigüedad. */
const SNAP_UMBRAL = 6*60000;
let SNAPSHOTS = null;      // se reconstruye con cada carga de datos
let snapSel = null;        // instante del snapshot que se está mirando
let filtroSnap = "todas";  // "todas" | "plan" | "libre": qué asignaturas listar

function construirSnapshots(){
  if(SNAPSHOTS) return SNAPSHOTS;
  const todos = [];
  for(const [k, serie] of HISTORIAL) for(const p of serie) todos.push({k, t:+p.t, c:p.cupos});
  todos.sort((a,b)=>a.t-b.t);

  const runs = [];
  for(const p of todos){
    let r = runs[runs.length-1];
    if(!r || p.t - r.fin > SNAP_UMBRAL){ r = {ini:p.t, fin:p.t, puntos:new Map()}; runs.push(r); }
    else r.fin = p.t;
    r.puntos.set(p.k, p.c);
  }

  /* Los cambios se miden contra el último valor conocido de cada grupo, no
     contra la corrida inmediatamente anterior: un grupo puede haberse quedado
     sin lectura (NA) y eso no es un cambio de cupos. */
  const ultimo = new Map();
  for(const r of runs){
    r.t = r.ini;
    r.cambios = []; r.nuevos = 0;
    for(const [k,c] of r.puntos){
      const prev = ultimo.get(k);
      if(prev === undefined) r.nuevos++;
      else if(prev !== c) r.cambios.push({k, antes:prev, ahora:c, d:c-prev});
      ultimo.set(k, c);
    }
    r.sinLectura = ultimo.size - r.puntos.size;
    r.estables = r.puntos.size - r.cambios.length - r.nuevos;
    r.tomados   = r.cambios.reduce((t,c)=>t + (c.d<0 ? -c.d : 0), 0);
    r.liberados = r.cambios.reduce((t,c)=>t + (c.d>0 ?  c.d : 0), 0);
    r.materias  = new Set(r.cambios.map(c=>c.k.split("|")[0])).size;
  }
  SNAPSHOTS = runs;
  return runs;
}

const nombreDe = cod => MATERIAS.get(cod)?.nombre || cod;

function pintarSnapshots(){
  const todos = construirSnapshots();
  const {desde, hasta} = ventana();
  // El rango de fechas de arriba también filtra esta lista: es el mismo eje
  const snaps = todos.filter(s => s.t>=desde && s.t<=hasta);
  const sel = $("#selSnap"), lista = $("#snapLista"), meta = $("#snapMeta");

  if(!snaps.length){
    sel.innerHTML = ""; sel.disabled = true;
    $("#snapPrev").disabled = $("#snapNext").disabled = true;
    meta.textContent = "";
    lista.innerHTML = `<div class="snap-nada">No hay snapshots en el rango elegido.${todos.length?` El historial tiene ${todos.length}; prueba a ampliar las fechas.`:""}</div>`;
    return;
  }
  sel.disabled = false;

  // por defecto, el más reciente del rango
  if(snapSel==null || !snaps.some(s=>s.t===snapSel)) snapSel = snaps[snaps.length-1].t;
  const i = snaps.findIndex(s=>s.t===snapSel);
  const s = snaps[i];

  sel.innerHTML = snaps.map((x,j)=>{
    const n = x.cambios.length;
    return `<option value="${x.t}"${x.t===snapSel?" selected":""}>${fmtFecha(new Date(x.t))} · ${n?`${n} cambio(s)`:"sin cambios"}</option>`;
  }).reverse().join("");
  $("#snapPrev").disabled = (i===0);
  $("#snapNext").disabled = (i===snaps.length-1);

  meta.innerHTML =
    `<b>${s.cambios.length}</b> grupo(s) en <b>${s.materias}</b> asignatura(s) · ` +
    `<span class="baja">▼${s.tomados}</span> tomados · <span class="sube">▲${s.liberados}</span> liberados · ` +
    `${s.estables} sin cambio` +
    (s.nuevos ? ` · ${s.nuevos} nuevos` : "") +
    (s.sinLectura ? ` · ${s.sinLectura} sin lectura` : "");

  if(!s.cambios.length){
    lista.innerHTML = `<div class="snap-nada">En esta corrida ningún grupo movió sus cupos.<br>Se leyeron ${s.puntos.size} grupos.</div>`;
    return;
  }

  // agrupar por asignatura y ordenar por cuánto se movió cada una
  const porMat = new Map();
  for(const c of s.cambios){
    const cod = c.k.split("|")[0];
    if(!porMat.has(cod)) porMat.set(cod, []);
    porMat.get(cod).push(c);
  }
  const mats = [...porMat.entries()]
    .map(([cod, cs])=>({cod, cs: cs.sort((a,b)=>Math.abs(b.d)-Math.abs(a.d)),
                        neto: cs.reduce((t,c)=>t+c.d,0),
                        mov: cs.reduce((t,c)=>t+Math.abs(c.d),0)}))
    .sort((a,b)=> b.mov-a.mov || nombreDe(a.cod).localeCompare(nombreDe(b.cod),"es"));

  // Plan o libre elección: se lee del mismo indicador que usa el resto de la
  // página (m.libre). Si el código ya no está en el catálogo actual (un
  // grupo que se cayó de horarios.csv entre snapshots) no se sabe a cuál
  // bando pertenece, así que solo se ve con el filtro en "Todas".
  const matsFiltrados = filtroSnap==="todas" ? mats : mats.filter(m=>{
    const libre = MATERIAS.get(m.cod)?.libre;
    if(libre===undefined) return false;
    return filtroSnap==="libre" ? libre : !libre;
  });

  if(!matsFiltrados.length){
    lista.innerHTML = `<div class="snap-nada">Ningún cambio de ${filtroSnap==="libre"?"libre elección":"asignaturas del plan"} en esta corrida.</div>`;
    return;
  }

  lista.innerHTML = filtroSnap==="todas" ? "" :
    `<div class="snap-filtro-nota">${matsFiltrados.length} de ${mats.length} asignatura(s) · ${filtroSnap==="libre"?"solo libre elección":"solo plan"}</div>`;
  for(const m of matsFiltrados){
    const div = document.createElement("div"); div.className = "snap-mat";
    const signo = m.neto<0 ? "baja" : m.neto>0 ? "sube" : "";
    const cab = document.createElement("button");
    cab.type = "button"; cab.className = "snap-cab";
    cab.title = "Ver la tendencia de esta asignatura";
    cab.innerHTML = `<i style="background:${MATERIAS.has(m.cod)?colorDe(m.cod):"#B7CDBB"}"></i>` +
      `<b>${nombreDe(m.cod)}</b>` +
      `<span class="tot ${signo}">${m.neto>0?"+":""}${m.neto} cupos</span>`;
    cab.addEventListener("click", ()=>{
      if(!MATERIAS.has(m.cod)) return;
      $("#selMateria").value = m.cod;
      fijarModo("materia");
    });
    div.appendChild(cab);
    for(const c of m.cs){
      const g = c.k.slice(m.cod.length+1);
      const cl = c.d<0 ? "baja" : "sube";
      div.insertAdjacentHTML("beforeend",
        `<div class="snap-fila"><span class="g">${g}</span>` +
        `<span class="d ${cl}">${c.antes} → ${c.ahora} <span class="flecha">${c.d<0?"▼":"▲"}${Math.abs(c.d)}</span></span></div>`);
    }
    lista.appendChild(div);
  }
}

function moverSnapshot(paso){
  const {desde, hasta} = ventana();
  const snaps = construirSnapshots().filter(s => s.t>=desde && s.t<=hasta);
  const i = snaps.findIndex(s=>s.t===snapSel);
  const j = i + paso;
  if(j<0 || j>=snaps.length) return;
  snapSel = snaps[j].t;
  pintarSnapshots();
}

/* ================= Tendencias (Chart.js) ================= */
function prepararTendencias(){
  const sel=$("#selMateria"); sel.innerHTML="";
  // Una electiva recién raspada puede no tener todavía ni un punto de
  // historial; ofrecerla aquí solo lleva a una gráfica vacía.
  const conDatos = m => !m.libre ||
    [...m.grupos.keys()].some(g => HISTORIAL.has(`${m.codigo}|${g}`));
  for(const m of [...MATERIAS.values()].filter(conDatos).sort((a,b)=>a.nombre.localeCompare(b.nombre))){
    const o=document.createElement("option"); o.value=m.codigo; o.textContent=`${m.nombre} (${m.codigo})`;
    sel.appendChild(o);
  }
}

/* ================= Generador de horarios =================
   Producto cartesiano de los grupos de cada materia candidata, podado con
   backtracking: en cuanto un grupo choca con lo ya elegido se corta la rama,
   así no hay que enumerar combinaciones imposibles. Las materias con menos
   grupos van primero, que es lo que más poda. */
const GEN_PASO   = 60;      // resolución de la rejilla de bloqueos, en minutos (franjas de 1 hora)
const GEN_DESDE  = 6*60, GEN_HASTA = 22*60;
const GEN_LIMITE = 400;     // horarios que se guardan como máximo
const GEN_NODOS  = 400000;  // techo de seguridad para no congelar el navegador

const genAlmacen = {
  leer(){ try{ return JSON.parse(localStorage.getItem("generadorUNAL")||"{}"); }catch(e){ return {}; } },
  guardar(){ try{ localStorage.setItem("generadorUNAL",
    JSON.stringify({cand:[...CANDIDATAS], bloq:[...BLOQUEADOS],
      evitar:[...PROF_EVITAR], prior:[...PROF_PRIORIZAR]})); }catch(e){} }
};
const _gen0 = genAlmacen.leer();
let CANDIDATAS = new Set(_gen0.cand || []);
/* Las franjas guardadas antes eran de media hora («Lunes|390»). Ahora son de una
   hora, así que cada una se pasa al inicio de su hora («Lunes|360»): una media
   hora bloqueada bloquea la hora entera, nunca se libera nada por sorpresa. */
let BLOQUEADOS = new Set((_gen0.bloq || []).map(f=>{
  const [d, m] = String(f).split("|"); const n = Number(m);
  return Number.isFinite(n) ? `${d}|${Math.floor(n/GEN_PASO)*GEN_PASO}` : f;
}));   // "DIA|minuto"
/* Preferencias de docente, con el nombre tal cual lo escribe el SIA. Evitar es
   un filtro duro (esos grupos ni entran al producto cartesiano); priorizar es
   solo un criterio de orden, así que nunca deja sin horarios a nadie. */
let PROF_EVITAR    = new Set(_gen0.evitar || []);
let PROF_PRIORIZAR = new Set(_gen0.prior  || []);
let RESULTADOS = [];
let COMPARAR = [];   // hasta 3 horarios elegidos para verlos lado a lado: {n, combo, mini}

/* El SIA no es consistente con tildes y mayúsculas entre periodos, así que se
   compara sin ellas. */
const normProf = s => (s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"")
  .toLowerCase().replace(/\s+/g," ").trim();
const normSetProf = set => new Set([...set].map(normProf));
/* ¿Alguno de los docentes del grupo está en el conjunto (ya normalizado)?
   Un grupo puede traer dos docentes separados por «;» o «/». */
function tieneProf(g, setNorm){
  if(!setNorm.size) return false;
  return partirDocentes(g.profesores).some(n=>setNorm.has(normProf(n)));
}

const franja = (dia, min) => `${dia}|${min}`;

/* ¿El grupo pisa alguna franja bloqueada? */
function chocaBloqueo(g){
  for(const s of g.sesiones)
    for(let m=Math.floor(s.ini/GEN_PASO)*GEN_PASO; m<s.fin; m+=GEN_PASO)
      if(BLOQUEADOS.has(franja(s.dia,m))) return true;
  return false;
}
function chocanGrupos(a,b){
  for(const s of a.sesiones) for(const t of b.sesiones)
    if(s.dia===t.dia && s.ini<t.fin && t.ini<s.fin) return true;
  return false;
}

/* Días, huecos, hora de entrada y de salida de una combinación. */
function metricas(combo){
  const porDia = new Map();
  for(const {g} of combo) for(const s of g.sesiones){
    if(!porDia.has(s.dia)) porDia.set(s.dia, []);
    porDia.get(s.dia).push(s);
  }
  let huecos=0, ini=24*60, fin=0;
  for(const ss of porDia.values()){
    ss.sort((a,b)=>a.ini-b.ini);
    let tope = ss[0].fin;
    for(let i=1;i<ss.length;i++){ huecos += Math.max(0, ss[i].ini-tope); tope = Math.max(tope, ss[i].fin); }
    ini = Math.min(ini, ss[0].ini); fin = Math.max(fin, tope);
  }
  if(!porDia.size){ ini=0; fin=0; }
  return {dias:porDia.size, huecos, ini, fin};
}

/* ================= Relleno de huecos con electivas =================
   Una vez armado el esqueleto del semestre quedan ratos muertos entre clases.
   Esto busca electivas que quepan justo ahí, con una heurística voraz: en cada
   pasada se prueba cada grupo de cada electiva libre, se mide cuánto empeora o
   mejora el horario y se queda con el mejor. Repetir es más barato que
   enumerar: meter las electivas en el producto cartesiano multiplicaría las
   combinaciones por cientos y el generador se ahogaría.

   El orden de preferencia es el que tendría cualquiera al inscribirse:
   1. no abrir un día nuevo (ir a la universidad un día más cuesta un viaje);
   2. no alargar la jornada (entrar antes o salir después);
   3. y, dentro de eso, tapar la mayor cantidad de hueco posible. */
function paquetesElectivos(soloCupos){
  const out = [];
  const evit = normSetProf(PROF_EVITAR);
  for(const m of MATERIAS.values()){
    if(!m.libre || m.multi) continue;          // las multicomponente no se rellenan solas
    for(const g of m.grupos.values()){
      if(!g.sesiones.length) continue;         // sin horario publicado no se puede encajar
      if(chocaBloqueo(g)) continue;
      if(tieneProf(g, evit)) continue;         // docente que el usuario prefiere evitar
      if(soloCupos && g.cupos!==null && g.cupos<=0) continue;
      out.push({m, g});
    }
  }
  return out;
}

/* Cuánto se degrada el horario al añadir un grupo. Menor es mejor. */
function costoRelleno(base, cand, sinDias){
  const dDias   = cand.dias - base.dias;
  if(sinDias && dDias > 0) return null;        // el usuario no quiere días nuevos
  const dJornada = Math.max(0, base.ini - cand.ini) + Math.max(0, cand.fin - base.fin);
  const dHuecos  = cand.huecos - base.huecos;  // negativo = tapó hueco
  return dDias*100000 + dJornada*100 + dHuecos;
}

function rellenarConElectivas(combo, cupo, soloCupos, sinDias, pool){
  let actual = combo;
  const puestas = [];
  for(let n=0; n<cupo; n++){
    const base = metricas(actual);
    const yaHay = new Set(actual.map(e=>e.m.codigo));
    let mejor = null;
    for(const {m, g} of pool){
      if(yaHay.has(m.codigo)) continue;
      if(actual.some(e=>chocanGrupos(e.g, g))) continue;
      const cand = [...actual, {m, g, fam:null, relleno:true}];
      const c = costoRelleno(base, metricas(cand), sinDias);
      if(c===null) continue;
      if(!mejor || c < mejor.c) mejor = {c, cand, m, g};
    }
    if(!mejor) break;
    actual = mejor.cand;
    puestas.push(mejor.m.codigo);
  }
  return {combo: actual, puestas};
}

function generarHorarios(){
  const estado = $("#genEstado"), caja = $("#genResultados");
  const mats = [...CANDIDATAS].map(c=>MATERIAS.get(c)).filter(Boolean);
  caja.innerHTML=""; RESULTADOS=[]; estado.className="";
  COMPARAR=[]; pintarComparacion();

  if(!mats.length){
    estado.textContent = "Primero elige al menos una materia.";
    estado.className="error"; return;
  }

  const soloCupos = $("#genSoloCupos").checked;
  const evit = normSetProf(PROF_EVITAR), prio = normSetProf(PROF_PRIORIZAR);
  // Una decisión por COMPONENTE: una asignatura con magistral y teórica
  // separadas aporta dos elecciones al producto, no una.
  const ops = [], sinSalida = [];
  for(const m of mats){
    // Si un solo grupo ya cubre la asignatura, es UNA decisión sobre todos sus
    // grupos; si no, una decisión por componente.
    const bloques = m.multi
      ? [...m.familias.values()].map(f=>({fam:f, grupos:f.grupos}))
      : [{fam:null, grupos:[...m.grupos.keys()]}];
    for(const fam0 of bloques){
      const fam = fam0.fam;
      const todos = fam0.grupos.map(n=>m.grupos.get(n));
      const librePorBloqueo = todos.filter(g=>!chocaBloqueo(g));
      const sinEvitados = evit.size ? librePorBloqueo.filter(g=>!tieneProf(g,evit)) : librePorBloqueo;
      const gs0 = soloCupos ? sinEvitados.filter(g=>g.cupos===null||g.cupos>0) : sinEvitados;
      // Los del docente priorizado se exploran primero: si el backtracking se
      // corta en GEN_LIMITE, lo que queda fuera no es lo que el usuario quería.
      const gs = prio.size ? [...gs0].sort((a,b)=>tieneProf(b,prio)-tieneProf(a,prio)) : gs0;
      const nom = (m.multi && fam) ? `${m.nombre} (${fam.etiqueta.toLowerCase()})` : m.nombre;
      if(!gs.length) sinSalida.push({nom, todos:todos.length, tras:librePorBloqueo.length, sinEv:sinEvitados.length});
      ops.push({m, fam, gs, nom});
    }
  }
  if(sinSalida.length){
    estado.className="error";
    estado.innerHTML = "No hay ningún horario posible:<ul>" + sinSalida.map(x=>{
      const causa = x.tras===0
        ? `sus ${x.todos} grupo(s) chocan con las franjas que bloqueaste`
        : x.sinEv===0
        ? `los ${x.tras} grupo(s) que no chocan con tus franjas los dictan docentes que quieres evitar (quita alguno de la lista «Evitar»)`
        : `los ${x.sinEv} grupo(s) que te sirven están sin cupos`;
      return `<li><b>${x.nom}</b>: ${causa}.</li>`;
    }).join("") + "</ul>";
    evento('generar_horario', {n_materias: mats.length, n_resultados: 0, exito:false});
    return;
  }

  ops.sort((a,b)=>a.gs.length-b.gs.length);   // menos alternativas primero: poda más
  let nodos=0, cortado=false;
  const elegidos=[];
  (function bt(i){
    if(RESULTADOS.length>=GEN_LIMITE || nodos>GEN_NODOS){ cortado=true; return; }
    if(i===ops.length){ RESULTADOS.push(elegidos.slice()); return; }
    for(const g of ops[i].gs){
      nodos++;
      if(elegidos.some(e=>chocanGrupos(e.g,g))) continue;
      elegidos.push({m:ops[i].m, g, fam:ops[i].fam});
      bt(i+1);
      elegidos.pop();
      if(RESULTADOS.length>=GEN_LIMITE || nodos>GEN_NODOS){ cortado=true; return; }
    }
  })(0);

  if(!RESULTADOS.length){
    estado.className="error";
    estado.textContent = "Todas las combinaciones se cruzan entre sí. Prueba quitando una materia o liberando alguna franja.";
    evento('generar_horario', {n_materias: mats.length, n_resultados: 0, exito:false});
    return;
  }
  const combos = ops.reduce((t,o)=>t*o.gs.length, 1);
  let extra = "";

  /* Relleno de huecos. Se hace sobre los mejores horarios ya ordenados, no
     sobre los 400: rellenar es caro (cientos de grupos por pasada) y nadie mira
     la opción 200. Los demás quedan sin electivas y se rellenan si el usuario
     pide ver más. */
  const cupo = Number($("#genRelleno").value||0);
  if(cupo > 0){
    const pool = paquetesElectivos(soloCupos);
    if(!pool.length){
      extra = LIBRES.estado==="listo"
        ? " No hay electivas con horario publicado y cupos para rellenar."
        : " Marca «Incluir libre elección» para traer el catálogo de electivas.";
    }else{
      const sinDias = $("#genSinDias").checked;
      /* Solo se rellenan los mejores: probar 127 grupos contra 400 horarios
         tardaría segundos y nadie mira la opción 200. Los demás se conservan
         tal cual, sin electivas — truncar la lista escondería horarios válidos
         solo por haber activado el relleno. */
      const ord = ordenarResultados(RESULTADOS);
      const cabeza = ord.slice(0, GEN_RELLENO_TOPE)
        .map(r => rellenarConElectivas(r, cupo, soloCupos, sinDias, pool).combo);
      RESULTADOS = cabeza.concat(ord.slice(GEN_RELLENO_TOPE));
      const con = cabeza.filter(c=>c.some(e=>e.relleno)).length;
      extra = con
        ? ` Se les buscaron electivas a los ${cabeza.length} mejores y ${con} admitieron alguna (${pool.length} grupos candidatos).`
        : ` Ninguno de los ${pool.length} grupos de electivas cabe sin ${sinDias?"abrir un día nuevo":"cruzarse con tus clases"}.`;
    }
  }

  if(evit.size) extra += ` Se descartaron los grupos de ${evit.size} docente(s) que evitas.`;
  if(prio.size){
    const conPrio = RESULTADOS.filter(c=>c.some(e=>!e.relleno && tieneProf(e.g,prio))).length;
    extra += conPrio
      ? ` ${conPrio} horario(s) incluyen a un docente que priorizas y van primero.`
      : ` Ningún horario incluye a los docentes que priorizas (no dictan las materias elegidas o chocan con tus franjas).`;
  }

  if($("#genOrden").value==="mas_huecos")
    extra += ` Ordenados por más tiempo libre entre clases (suma de los huecos de cada día); a igualdad, los de menos días en la universidad.`;
  if($("#genOrden").value==="demanda"){
    const conDatos = RESULTADOS.filter(c=>demandaCombo(c).n>0).length;
    extra += conDatos
      ? ` Ordenados por qué tan rápido vuelan los cupos; eso mide demanda (fama, horario cómodo, grupo pequeño), no calidad de la enseñanza.`
      : ` Todavía no hay suficiente historial de cupos para ordenar por demanda: se muestran por huecos.`;
  }
  estado.textContent = `${RESULTADOS.length}${cortado?"+":""} horarios sin cruces` +
    ` (de ${combos.toLocaleString("es")} combinaciones posibles)` +
    (cortado ? ". Se muestran los primeros que se encontraron; afina las franjas para reducirlos." : ".") +
    extra;
  pintarResultados();
  evento('generar_horario', {
    n_materias: mats.length, n_resultados: RESULTADOS.length,
    orden: $("#genOrden").value, con_relleno: cupo>0, exito:true
  });
}

/* Rellenar es caro, así que solo se hace sobre los mejores. */
const GEN_RELLENO_TOPE = 40;

/* Ordena las combinaciones según el criterio elegido arriba. */
function ordenarResultados(lista){
  const modo = $("#genOrden").value;
  // Docentes priorizados: cuántas materias del horario los tienen. Va ANTES del
  // criterio elegido (es lo único que el usuario pidió explícitamente), y el
  // criterio desempata dentro de cada nivel.
  const prio = normSetProf(PROF_PRIORIZAR);
  const puntos = c => prio.size ? c.filter(e=>!e.relleno && tieneProf(e.g,prio)).length : 0;
  return lista.map(c=>({c, p:puntos(c), m:metricas(c), d:modo==="demanda"?demandaCombo(c):null})).sort((a,b)=>{
    if(b.p!==a.p) return b.p-a.p;
    if(modo==="mas_huecos") return b.m.huecos-a.m.huecos || a.m.dias-b.m.dias;
    if(modo==="dias")     return a.m.dias-b.m.dias || a.m.huecos-b.m.huecos;
    if(modo==="tarde")    return b.m.ini-a.m.ini   || a.m.huecos-b.m.huecos;
    if(modo==="temprano") return a.m.fin-b.m.fin   || a.m.huecos-b.m.huecos;
    // Demanda: de mayor a menor, y a igualdad de demanda el de menos huecos
    if(modo==="demanda")  return b.d.media-a.d.media || a.m.huecos-b.m.huecos;
    return a.m.huecos-b.m.huecos || a.m.dias-b.m.dias;
  }).map(x=>x.c);
}

function pintarResultados(){
  const caja = $("#genResultados"); caja.innerHTML="";
  if(!RESULTADOS.length) return;
  const modo = $("#genOrden").value;
  const puestos = new Set(seleccion);

  /* Se reordena el arreglo, no una copia: así «usar este horario» y cualquier
     inspección posterior ven el mismo orden que la pantalla. */
  RESULTADOS = ordenarResultados(RESULTADOS);
  if(COMPARAR.length){ COMPARAR = []; pintarComparacion(); }   // cambió el orden: los números ya no corresponden
  const conM = RESULTADOS.map(c=>({combo:c, m:metricas(c)}));

  // rango horario común, para que las miniaturas se puedan comparar de un vistazo
  let lo=24*60, hi=0;
  for(const {m} of conM){ if(!m.fin) continue; lo=Math.min(lo,m.ini); hi=Math.max(hi,m.fin); }
  lo=Math.floor(lo/60)*60; hi=Math.ceil(hi/60)*60;
  if(hi<=lo){ lo=7*60; hi=18*60; }

  // De a 12 tarjetas: pintar 400 miniaturas de golpe no aporta nada
  let vistos = 0;
  const masBtn = document.createElement("button");
  masBtn.type="button"; masBtn.className="usar";
  const tanda = ()=>{
    masBtn.remove();
    conM.slice(vistos, vistos+12).forEach((r,i)=>caja.appendChild(tarjetaHorario(r, vistos+i+1, lo, hi, puestos)));
    vistos = Math.min(vistos+12, conM.length);
    if(vistos < conM.length){
      masBtn.textContent = `Ver ${Math.min(12, conM.length-vistos)} más (quedan ${conM.length-vistos})`;
      caja.appendChild(masBtn);
    }
  };
  masBtn.addEventListener("click", ()=>{ evento('ver_mas_horarios', {vistos}); tanda(); });
  tanda();
}

function tarjetaHorario({combo, m}, n, lo, hi, puestos){
  const total = hi-lo;
  const art = document.createElement("article"); art.className="gen-card";
  const claves = combo.map(({m:mat,g})=>`${mat.codigo}|${g.grupo}`);
  if(claves.length===puestos.size && claves.every(k=>puestos.has(k))) art.classList.add("puesto");

  const hh = m.huecos ? `${Math.floor(m.huecos/60)}h${m.huecos%60?String(m.huecos%60).padStart(2,"0"):""}` : "sin huecos";
  const cr = [...new Set(combo.map(x=>x.m.codigo))].reduce((t,c)=>t+Number(MATERIAS.get(c)?.creditos||0),0);
  const nrel = combo.filter(x=>x.relleno).length;
  art.innerHTML = `<header><b>Opción ${n}</b><span>${m.dias} día(s) · ${hh} · ${cr} cr` +
    `${nrel?` · +${nrel} electiva(s)`:""}<br>entras ${deMin(m.ini)} · sales ${deMin(m.fin)}</span></header>`;

  // miniatura de la semana
  const mini = document.createElement("div"); mini.className="gen-mini";
  for(const d of DIAS){
    const col=document.createElement("div"); col.className="mcol";
    col.insertAdjacentHTML("beforeend", `<span class="mdia">${d.slice(0,2)}</span>`);
    for(let t=lo; t<hi; t+=GEN_PASO){
      if(!BLOQUEADOS.has(franja(d,t))) continue;
      const b=document.createElement("div"); b.className="mbloq";
      b.style.top=((t-lo)/total*100)+"%"; b.style.height=(GEN_PASO/total*100)+"%";
      col.appendChild(b);
    }
    for(const {m:mat,g,relleno} of combo) for(const s of g.sesiones){
      if(s.dia!==d) continue;
      const b=document.createElement("div"); b.className="mses"+(relleno?" rel":"");
      b.style.top=((s.ini-lo)/total*100)+"%";
      b.style.height=Math.max(2,(s.fin-s.ini)/total*100)+"%";
      b.style.background=colorDe(mat.codigo);
      b.title=`${mat.nombre} · ${deMin(s.ini)}–${deMin(s.fin)}`;
      col.appendChild(b);
    }
    mini.appendChild(col);
  }
  art.appendChild(mini);

  // El cuadrito repite el color del bloque en la miniatura y en la grilla
  const lista=document.createElement("ul");
  const prioT = normSetProf(PROF_PRIORIZAR);
  lista.innerHTML = combo.map(({m:mat,g,fam,relleno})=>{
    const cu = g.cupos===null ? "" : ` · ${g.cupos} cupos`;
    const et = (mat.multi && fam) ? `<span class="comp">${fam.etiqueta}</span>` : "";
    const rl = relleno ? `<span class="comp libre">Electiva</span>` : "";
    const pf = (!relleno && tieneProf(g,prioT))
      ? `<span class="comp prof-ok" title="Docente que priorizas">★ ${esc(partirDocentes(g.profesores).filter(n=>prioT.has(normProf(n))).join(" · "))}</span>` : "";
    const dm = insigniaDemanda(`${mat.codigo}|${g.grupo}`);
    const stG = statsGrupo(`${mat.codigo}|${g.grupo}`);
    const estG = stG ? estimarAgotamiento(stG.actual, stG.vel7) : null;
    const ag = estG ? `<span class="vel" title="Cupos tomados en los últimos 7 días">${textoAgotamiento(estG,false)}</span>` : "";
    return `<li${relleno?' class="relleno"':''}><i style="background:${colorDe(mat.codigo)}"></i>`+
           `<span><b>${mat.nombre}</b>${rl}${et}${grupoCorto(g)}${cu}${pf?"<br>"+pf:""}${dm?"<br>"+dm:""}${ag?"<br>"+ag:""}</span></li>`;
  }).join("");
  art.appendChild(lista);

  const btn=document.createElement("button");
  btn.type="button"; btn.className="usar";
  btn.textContent = art.classList.contains("puesto") ? "✓ Es el que tienes puesto" : "Usar este horario";
  btn.addEventListener("click", ()=>usarHorario(claves));
  art.appendChild(btn);

  const cmp=document.createElement("button"); cmp.type="button"; cmp.className="cmp-btn";
  const activo = ()=>COMPARAR.some(x=>x.combo===combo);
  cmp._pintar = ()=>{ art.classList.toggle("en-cmp", activo()); cmp.textContent = activo() ? "✓ En la comparación" : "Comparar"; cmp.classList.toggle("on", activo()); };
  cmp._pintar();
  cmp.addEventListener("click", ()=>{
    const i = COMPARAR.findIndex(x=>x.combo===combo);
    if(i>=0) COMPARAR.splice(i,1);
    else if(COMPARAR.length>=3) return pintarComparacion("Se comparan hasta 3 a la vez: quita uno primero.");
    else COMPARAR.push({n, combo, mini: art.querySelector(".gen-mini").cloneNode(true)});
    pintarComparacion();
  });
  art.appendChild(cmp);
  return art;
}

const textoHuecos = h => h ? `${Math.floor(h/60)}h${h%60?String(h%60).padStart(2,"0"):""}` : "sin huecos";
function pintarComparacion(aviso){
  const cont = $("#genComparar"); if(!cont) return;
  document.querySelectorAll(".cmp-btn").forEach(b=>b._pintar && b._pintar());
  if(!COMPARAR.length){ cont.hidden = true; cont.innerHTML = ""; return; }
  cont.hidden = false;
  if(COMPARAR.length===1){
    cont.innerHTML = `<div class="cmp-cab"><b>Comparar</b><span>Elige al menos otro horario con el botón «Comparar».</span></div>`;
    return;
  }
  const prio = normSetProf(PROF_PRIORIZAR);
  const datos = COMPARAR.map(x=>{
    const cupos = x.combo.map(e=>e.g.cupos).filter(c=>c!==null);
    return {x, m:metricas(x.combo),
      cr:[...new Set(x.combo.map(e=>e.m.codigo))].reduce((t,c)=>t+Number(MATERIAS.get(c)?.creditos||0),0),
      minCupos: cupos.length ? Math.min(...cupos) : null,
      estrellas: x.combo.filter(e=>!e.relleno && tieneProf(e.g,prio)).length};
  });
  // dir: -1 = menos es mejor, 1 = más es mejor, 0 = sin juicio
  const filas = [
    ["Días en la universidad", d=>d.m.dias,   d=>String(d.m.dias), -1],
    ["Horas de hueco",         d=>d.m.huecos, d=>textoHuecos(d.m.huecos), -1],
    ["Entras",                 d=>d.m.ini,    d=>deMin(d.m.ini), 1],
    ["Sales",                  d=>d.m.fin,    d=>deMin(d.m.fin), -1],
    ["Créditos",               d=>d.cr,       d=>String(d.cr), 0],
    ["Cupos del grupo más justo", d=>d.minCupos, d=>d.minCupos===null?"—":String(d.minCupos), 1],
  ];
  if(prio.size) filas.push(["Docentes que priorizas", d=>d.estrellas, d=>d.estrellas?"★ "+d.estrellas:"0", 1]);
  const gana = datos.map(()=>0);
  const celdas = (f,dir,txt)=>{
    const v = datos.map(f), ok = v.filter(Number.isFinite);
    const mejor = (dir && ok.length>1 && new Set(ok).size>1) ? (dir<0?Math.min(...ok):Math.max(...ok)) : null;
    return datos.map((d,i)=>{ const w = mejor!==null && v[i]===mejor; if(w) gana[i]++;
      return `<td${w?' class="mejor"':''}>${txt(d)}</td>`; }).join("");
  };
  // una fila por materia: qué grupo y con quién queda en cada opción
  const mats = new Map();
  for(const x of COMPARAR) for(const {m} of x.combo) mats.set(m.codigo, m.nombre);
  const filasMat = [...mats].map(([cod,nom])=>{
    const cel = datos.map(d=>{
      const es = d.x.combo.filter(e=>e.m.codigo===cod);
      return `<td>${es.length ? es.map(e=>`${esc(grupoCorto(e.g))}<br><span style="color:var(--tinta-suave)">${esc(e.g.profesores||"Sin profesor")}</span>`).join("<hr>") : "—"}</td>`;
    });
    const igual = new Set(cel).size===1;
    return `<tr class="${igual?"igual":"dif"}"><th>${esc(nom)}</th>${cel.join("")}</tr>`;
  }).join("");

  const filasMet = filas.map(([t,f,txt,dir])=>`<tr class="cmp-met"><th>${t}</th>${celdas(f,dir,txt)}</tr>`).join("");
  cont.innerHTML = `<div class="cmp-cab"><b>Comparando ${datos.length} horarios</b>` +
    `<span>${esc(aviso||"En verde, el mejor en cada fila · el punto azul marca las materias que cambian de grupo.")} <button type="button" id="cmpLimpiar" class="cmp-x">Quitar todos</button></span></div>` +
    `<div class="cmp-scroll"><table class="cmp-tabla"><thead><tr><th></th>` +
    datos.map((d,i)=>`<th><div class="cmp-op">Opción ${d.x.n}</div><div class="cmp-gan${gana[i]?"":" cero"}">${gana[i]} ${gana[i]===1?"ventaja":"ventajas"}</div><div class="cmp-acc"><button type="button" data-q="${i}">Quitar</button><button type="button" class="usar-cmp" data-u="${i}">Usar</button></div></th>`).join("") +
    `</tr></thead><tbody><tr><th>Semana</th>${datos.map((d,i)=>`<td class="cmp-mini" data-m="${i}"></td>`).join("")}</tr>` +
    filasMet + `<tr class="cmp-sec"><th colspan="${datos.length+1}">Materias y grupos</th></tr>` + filasMat + `</tbody></table></div>`;
  datos.forEach((d,i)=>cont.querySelector(`[data-m="${i}"]`).appendChild(d.x.mini.cloneNode(true)));
  cont.querySelectorAll("[data-q]").forEach(b=>b.addEventListener("click",()=>{ COMPARAR.splice(+b.dataset.q,1); pintarComparacion(); }));
  cont.querySelectorAll("[data-u]").forEach(b=>b.addEventListener("click",()=>{
    const d = datos[+b.dataset.u];
    usarHorario(d.x.combo.map(({m,g})=>`${m.codigo}|${g.grupo}`));
  }));
  $("#cmpLimpiar").addEventListener("click",()=>{ COMPARAR=[]; pintarComparacion(); });
  evento('comparar_horarios', {n: datos.length});
}

function usarHorario(claves){
  seleccion = claves.slice();
  almacen.guardar(seleccion);
  actualizarBotones(); pintarHorario(); pintarAvance(); pintarResultados();
  if(modoTend==="mis") pintarGrafico();
  irA("horario");
  $("#grilla").scrollIntoView({behavior:"smooth", block:"center"});
  evento('usar_horario_generado', {n_grupos: claves.length});
}

/* ---------- Materias candidatas ---------- */
function alternarCandidata(cod){
  const yaEstaba = CANDIDATAS.has(cod);
  if(yaEstaba) CANDIDATAS.delete(cod); else CANDIDATAS.add(cod);
  genAlmacen.guardar(); pintarCandidatas(); sincronizarGenLista(); pintarLista(); invalidarResultados();
  evento(yaEstaba ? 'quitar_candidata_generador' : 'agregar_candidata_generador', {codigo: cod});
}
/* Lo generado deja de valer en cuanto cambian las materias o las franjas. */
function invalidarResultados(){
  if(!RESULTADOS.length) return;
  RESULTADOS = [];
  COMPARAR = []; pintarComparacion();
  $("#genResultados").innerHTML = "";
  $("#genEstado").className = "";
  $("#genEstado").textContent = "Cambiaste algo: vuelve a generar para ver los horarios actualizados.";
}
function pintarCandidatas(){
  const caja=$("#genChips"); if(!caja) return;
  caja.innerHTML="";
  const vivas=[...CANDIDATAS].filter(c=>MATERIAS.has(c));
  if(!vivas.length){ caja.innerHTML='<span class="gen-vacio">Todavía no has elegido ninguna materia.</span>'; }
  for(const c of vivas){
    const m=MATERIAS.get(c);
    const ch=document.createElement("span"); ch.className="gen-chip";
    const det = m.multi ? `${m.familias.size} componentes` : `${m.grupos.size} gr.`;
    ch.innerHTML=`<i style="background:${colorDe(c)}"></i>${m.nombre} <span class="n">${det}</span><button type="button" aria-label="Quitar">✕</button>`;
    ch.querySelector("button").addEventListener("click",()=>alternarCandidata(c));
    caja.appendChild(ch);
  }
  const cred=vivas.reduce((t,c)=>t+Number(MATERIAS.get(c).creditos||0),0);
  $("#genResumen").textContent = vivas.length ? `${vivas.length} materias · ${cred} créditos` : "";
  actualizarInsignias();
  pintarProfesores();
}

/* ================= Preferencias de profesor (UI) ================= */
/* nombre -> Set de asignaturas que dicta. Si hay materias candidatas, la lista
   desplegable ofrece solo a sus docentes (lo que de verdad importa al generar);
   sin candidatas ofrece a todos. Al agregar se busca siempre en todo el catálogo. */
function docentesConocidos(soloCandidatas){
  const out = new Map();
  for(const m of MATERIAS.values()){
    if(soloCandidatas && !CANDIDATAS.has(m.codigo)) continue;
    for(const g of m.grupos.values())
      for(const n of partirDocentes(g.profesores)){
        if(!out.has(n)) out.set(n, new Set());
        out.get(n).add(m.nombre);
      }
  }
  return out;
}
/* En cuántos grupos de las materias elegidas aparece este docente. */
function gruposDeDocente(nombre){
  const nn = normProf(nombre); let n = 0;
  for(const c of CANDIDATAS){
    const m = MATERIAS.get(c); if(!m) continue;
    for(const g of m.grupos.values())
      if(partirDocentes(g.profesores).some(x=>normProf(x)===nn)) n++;
  }
  return n;
}
function pintarProfesores(){
  const dl = $("#listaDocentes"); if(!dl) return;
  let base = docentesConocidos(true);
  if(!base.size) base = docentesConocidos(false);
  dl.innerHTML = [...base.entries()]
    .sort((a,b)=>a[0].localeCompare(b[0],"es"))
    .map(([n,ms])=>`<option value="${esc(n)}" label="${esc([...ms].slice(0,2).join(", "))}"></option>`).join("");

  for(const [tipo, set, id] of [["evitar",PROF_EVITAR,"#profEvitarChips"],["priorizar",PROF_PRIORIZAR,"#profPriorizarChips"]]){
    const caja = $(id); if(!caja) continue;
    caja.innerHTML = "";
    if(!set.size){ caja.innerHTML = '<span class="gen-vacio">Ninguno.</span>'; continue; }
    for(const nombre of set){
      const ch = document.createElement("span"); ch.className = "gen-chip";
      const n = gruposDeDocente(nombre);
      ch.innerHTML = `${esc(nombre)} <span class="n" title="Grupos suyos entre las materias elegidas">${n} gr.</span>`+
        `<button type="button" aria-label="Quitar a ${esc(nombre)}">✕</button>`;
      ch.querySelector("button").addEventListener("click", ()=>{
        set.delete(nombre); $("#profMsg").textContent = "";
        genAlmacen.guardar(); pintarProfesores(); invalidarResultados();
      });
      caja.appendChild(ch);
    }
  }
}
function agregarProf(tipo){
  const inp = $(tipo==="evitar" ? "#profEvitarIn" : "#profPriorizarIn"), msg = $("#profMsg");
  const txt = inp.value.trim(); msg.textContent = "";
  if(!txt) return;
  const nt = normProf(txt), todos = [...docentesConocidos(false).keys()];
  let hallados = todos.filter(n=>normProf(n)===nt);
  if(!hallados.length) hallados = todos.filter(n=>normProf(n).includes(nt));
  // el mismo docente escrito con y sin tilde cuenta como uno solo
  const unicos = [...new Map(hallados.map(n=>[normProf(n), n])).values()];
  if(!unicos.length){ msg.textContent = `No encuentro a «${txt}» en el catálogo. Elígelo de la lista desplegable.`; return; }
  if(unicos.length>1){
    msg.textContent = `«${txt}» coincide con ${unicos.length} docentes (${unicos.slice(0,3).join(", ")}${unicos.length>3?"…":""}). Escribe más del nombre.`;
    return;
  }
  const nombre = unicos[0];
  const propio = tipo==="evitar" ? PROF_EVITAR : PROF_PRIORIZAR;
  const otro   = tipo==="evitar" ? PROF_PRIORIZAR : PROF_EVITAR;
  for(const x of [...otro]) if(normProf(x)===normProf(nombre)){
    otro.delete(x);
    msg.textContent = `${nombre} estaba en «${tipo==="evitar"?"Priorizar":"Evitar"}»; lo moví a «${tipo==="evitar"?"Evitar":"Priorizar"}».`;
  }
  if(![...propio].some(x=>normProf(x)===normProf(nombre))) propio.add(nombre);
  inp.value = "";
  genAlmacen.guardar(); pintarProfesores(); invalidarResultados();
  evento(tipo==="evitar" ? 'evitar_profesor' : 'priorizar_profesor', {docente:nombre});
}

/* Selector propio del generador: solo materias, sin grupos. Elegir grupo es
   justamente el trabajo que se le está delegando a la máquina. */
function pintarGenLista(){
  const caja = $("#genLista"); if(!caja) return;
  const q = normBusqueda($("#genBuscar").value);
  caja.innerHTML = "";
  const conLibres = $("#genLibres") ? $("#genLibres").checked : false;
  const items = [...MATERIAS.values()]
    .filter(m => !APROBADAS.has(nc(m.codigo)))
    // Las ya marcadas como candidatas siguen apareciendo aunque se apague la
    // casilla: si no, desaparecerían de la lista pero seguirían contando en el
    // generador, que es la peor combinación posible.
    .filter(m => !m.libre || conLibres || CANDIDATAS.has(m.codigo))
    .filter(m => !q || normBusqueda(`${m.nombre} ${m.codigo}`).includes(q))
    .sort((a,b)=>{
      // Primero el plan (por semestre) y después las electivas: son el relleno,
      // no el esqueleto del horario.
      if(!!a.libre !== !!b.libre) return a.libre ? 1 : -1;
      const sa = plan(a.codigo)?.sem ?? 99, sb = plan(b.codigo)?.sem ?? 99;
      return sa-sb || a.nombre.localeCompare(b.nombre,"es");
    });
  if(LIBRES.estado==="cargando" && conLibres){
    caja.innerHTML = '<div class="gen-vacio" style="padding:8px 10px">Cargando las electivas…</div>';
    return;
  }
  if(!items.length){
    caja.innerHTML = '<div class="gen-vacio" style="padding:8px 10px">Ninguna asignatura coincide.</div>';
    return;
  }
  const TOPE_GEN = 150;
  const recortadas = Math.max(0, items.length - TOPE_GEN);
  for(const m of items.slice(0, TOPE_GEN)){
    const ev = evaluar(m.codigo);
    const l = document.createElement("label");
    l.dataset.cod = m.codigo;
    l.innerHTML = `<input type="checkbox" ${CANDIDATAS.has(m.codigo)?"checked":""}>` +
      `<span class="t"><b>${m.nombre}</b><span>${m.multi?`${m.familias.size} componentes · `:""}${m.grupos.size} grupo(s) · ${m.creditos} cr</span></span>` +
      selloDe(ev);
    l.querySelector("input").addEventListener("change", ()=>alternarCandidata(m.codigo));
    caja.appendChild(l);
  }
  if(recortadas){
    caja.insertAdjacentHTML("beforeend",
      `<div class="tope-libres">Y ${recortadas} más. Escribe en el buscador para filtrarlas.</div>`);
  }
}

/* Marcar una materia no debe reconstruir la lista: se perdería el scroll y el
   foco. Basta con poner al día las casillas. */
function sincronizarGenLista(){
  for(const l of document.querySelectorAll("#genLista label"))
    l.querySelector("input").checked = CANDIDATAS.has(l.dataset.cod);
}

/* ---------- Rejilla de franjas ocupadas ---------- */
function pintarRejilla(){
  const g=$("#genRejilla"); if(!g) return;
  g.innerHTML='<div class="gh"></div>'+DIAS.map(d=>`<div class="gh">${d.slice(0,3)}</div>`).join("");
  for(let t=GEN_DESDE; t<GEN_HASTA; t+=GEN_PASO){
    g.insertAdjacentHTML("beforeend", `<div class="gr">${deMin(t)}</div>`);
    for(const d of DIAS){
      const b=document.createElement("button");
      b.type="button"; b.className="gc"+(BLOQUEADOS.has(franja(d,t))?" off":"");
      b.dataset.f=franja(d,t);
      b.setAttribute("aria-label", `${d} ${deMin(t)}`);
      g.appendChild(b);
    }
  }
}
(function rejillaInteractiva(){
  let pintando=null;   // true = bloquear, false = liberar
  const aplicar=el=>{
    if(!el || !el.classList.contains("gc")) return;
    const f=el.dataset.f;
    if(pintando){ BLOQUEADOS.add(f); el.classList.add("off"); }
    else{ BLOQUEADOS.delete(f); el.classList.remove("off"); }
  };
  document.addEventListener("pointerdown", e=>{
    const el=e.target.closest("#genRejilla .gc"); if(!el) return;
    e.preventDefault();
    pintando = !el.classList.contains("off");
    aplicar(el);
  });
  document.addEventListener("pointermove", e=>{
    if(pintando===null) return;
    const el=document.elementFromPoint(e.clientX,e.clientY);
    if(el && el.closest("#genRejilla")) aplicar(el.closest(".gc"));
  });
  document.addEventListener("pointerup", ()=>{
    if(pintando===null) return;
    pintando=null; genAlmacen.guardar(); invalidarResultados();
    evento('pintar_franjas_bloqueadas', {n_franjas: BLOQUEADOS.size});
  });
})();


function statsGrupo(k){
  const h=HISTORIAL.get(k)||[];
  if(!h.length) return null;
  const actual=h[h.length-1].cupos;
  const maxHist=Math.max(...h.map(p=>p.cupos));
  const corte=+h[h.length-1].t - 7*864e5;
  let ref=h[0];
  for(const p of h){ if(+p.t<=corte) ref=p; else break; }
  const vel7=ref.cupos-actual; // >0: se está llenando; <0: liberó cupos
  return {actual, maxHist, inscritos:Math.max(0,maxHist-actual), vel7};
}

/* ================= Estimado de cuándo se agota un cupo =================
   A partir de cuántos cupos quedan y a qué ritmo se están tomando (en
   cupos/semana, el mismo vel7 que ya se muestra en toda la página), proyecta
   en cuántos días llegaría a cero y qué fecha sería esa. No es una promesa
   —el ritmo de inscripción cambia de un día a otro, sobre todo cerca de la
   fecha límite— así que:
   · si el grupo no se está vaciando (vel7<=0) no hay nada que proyectar,
   · y si al ritmo actual faltarían más de dos meses, la proyección es tan
     ruidosa que estorba más de lo que ayuda, y se omite. */
const AGOTAMIENTO_TOPE_DIAS = 60;
function estimarAgotamiento(actual, vel7Semana){
  if(!(actual>0) || !(vel7Semana>0)) return null;
  const dias = actual/(vel7Semana/7);
  if(!Number.isFinite(dias) || dias>AGOTAMIENTO_TOPE_DIAS) return null;
  return {dias, fecha:new Date(Date.now()+dias*864e5)};
}
/* Texto corto para meter dentro de un chip ya existente (·~5d) o largo para
   un tooltip / línea propia con la fecha completa. */
function textoAgotamiento(est, corto){
  if(!est) return "";
  const d = Math.max(1, Math.round(est.dias));
  if(corto) return d<=2 ? "¡ya casi!" : `~${d} d`;
  return d<=2 ? "se agotaría en horas o mañana" : `se agotaría ~${fmtFechaCorta(est.fecha)} (${d} días)`;
}

/* ================= Demanda: qué tan rápido vuelan los cupos =================
   En semana de inscripciones, un grupo que se vacía en horas suele ser el del
   docente con mejor fama. Es un proxy de DEMANDA, no de calidad: también se
   llenan rápido los grupos pequeños, los de horario cómodo y aquellos a los que
   se apunta un curso entero de amigos. Sirve para orientarse, no para decidir.

   La velocidad se mide sobre el tramo en que el grupo realmente se estaba
   llenando —desde la última vez que estuvo en su tope hasta que tocó su mínimo—
   y no sobre los últimos 7 días fijos. Si no, un grupo que se agotó en tres
   horas y lleva seis días en cero saldría con una velocidad diluida, justo el
   caso que más interesa detectar. */
const CACHE_DEMANDA = new Map();
const DEM_MIN_DIAS = 0.25;   // 6 h: evita que dos lecturas seguidas den un pico absurdo
/* Amortiguador del tamaño del grupo. Dividir los cupos tomados entre la
   capacidad a secas hacía que un grupo de UN cupo que perdió ese cupo empatara
   con uno de treinta que se vació entero: ambos daban «100 % en un día». Sumar
   una constante al denominador hunde a los grupos diminutos, donde una sola
   inscripción no dice nada, y deja arriba a los que movieron volumen de verdad.
   Con 5: 1 de 1 → 0.17; 10 de 10 → 0.67; 17 de 17 → 0.77. */
const DEM_K = 5;

function demandaGrupo(k){
  if(CACHE_DEMANDA.has(k)) return CACHE_DEMANDA.get(k);
  const h = HISTORIAL.get(k) || [];
  let out = null;
  if(h.length >= 2){
    const cap = Math.max(...h.map(p=>p.cupos));
    if(cap > 0){
      // último instante en el tope, y el mínimo que vino después
      let iCap = 0;
      for(let i=0;i<h.length;i++) if(h[i].cupos===cap) iCap=i;
      let iMin = iCap, min = h[iCap].cupos;
      for(let i=iCap;i<h.length;i++) if(h[i].cupos < min){ min=h[i].cupos; iMin=i; }
      const tomados = cap - min;
      if(tomados > 0){
        const dias = Math.max(DEM_MIN_DIAS, (+h[iMin].t - +h[iCap].t)/864e5);
        const velocidad = tomados/dias;            // cupos por día
        out = {velRel: velocidad/(cap+DEM_K), velocidad, tomados, cap, dias,
               agotado: min===0, actual: h[h.length-1].cupos};
      }else{
        out = {velRel:0, velocidad:0, tomados:0, cap, dias:0, agotado:false, actual:h[h.length-1].cupos};
      }
    }
  }
  CACHE_DEMANDA.set(k, out);
  return out;
}

/* Demanda de una combinación: promedio de los grupos que tienen historial.
   Los que no lo tienen se omiten en vez de contar como cero, para no castigar a
   una electiva recién raspada frente a una materia con meses de lecturas. */
function demandaCombo(combo){
  let suma=0, n=0;
  for(const {m,g} of combo){
    const d = demandaGrupo(`${m.codigo}|${g.grupo}`);
    if(d){ suma += d.velRel; n++; }
  }
  return n ? {media:suma/n, n} : {media:-1, n:0};
}

const NIVEL_DEM = v =>
  v >= .50 ? {cls:"alta",  txt:"vuela"} :
  v >= .15 ? {cls:"media", txt:"se mueve"} :
  v >    0 ? {cls:"baja",  txt:"tranquilo"} : null;

function insigniaDemanda(k){
  const d = demandaGrupo(k);
  if(!d || !d.velRel) return "";
  const nv = NIVEL_DEM(d.velRel);
  const vel = d.velocidad>=10 ? Math.round(d.velocidad) : d.velocidad.toFixed(1);
  return `<span class="dem ${nv.cls}" title="Perdió ${d.tomados} de ${d.cap} cupos en ${
    d.dias<1 ? Math.round(d.dias*24)+" h" : d.dias.toFixed(1)+" días"}${
    d.agotado?", hasta agotarse":""}. Mide demanda, no calidad.">${nv.txt} · ${vel}/día</span>`;
}

function docentesDe(cod){
  const m=MATERIAS.get(cod); if(!m) return [];
  const por=new Map();
  for(const g of m.grupos.values()){
    const st=statsGrupo(`${cod}|${g.grupo}`); if(!st) continue;
    const nom=g.profesores||"Sin docente asignado";
    if(!por.has(nom)) por.set(nom,{nombre:nom,grupos:0,inscritos:0,actual:0,cap:0,vel7:0});
    const d=por.get(nom);
    d.grupos++; d.inscritos+=st.inscritos; d.actual+=st.actual; d.cap+=st.maxHist; d.vel7+=st.vel7;
  }
  return [...por.values()].map(d=>({...d, ocup:d.cap? d.inscritos/d.cap : 0}));
}

function pintarDocentes(){
  const cod=$("#selMateria").value;
  const filas=docentesDe(cod).sort((a,b)=>b.ocup-a.ocup || b.inscritos-a.inscritos);
  msjLienzo(filas.length? null : "Esta asignatura no tiene historial de cupos todavía.");
  const ctx=$("#grafico");
  if(grafico) grafico.destroy();
  if(!filas.length){ grafico=null; return; }
  const et=filas.map(f=>{
    const n=f.nombre.length>34? f.nombre.slice(0,32)+"…" : f.nombre;
    return `${n} · ${Math.round(f.ocup*100)}%`;
  });
  grafico=new Chart(ctx,{
    type:"bar",
    data:{labels:et, datasets:[
      {label:"Inscritos (aprox.)", data:filas.map(f=>f.inscritos), backgroundColor:"#2B5DA8"},
      {label:"Cupos disponibles", data:filas.map(f=>f.actual), backgroundColor:"#B7CDBB"}
    ]},
    options:{
      indexAxis:"y", maintainAspectRatio:false, animation:false,
      plugins:{
        legend:{labels:{font:{family:"Archivo", size:11}, boxWidth:14}},
        tooltip:{callbacks:{
          afterBody:its=>{
            const f=filas[its[0].dataIndex];
            const t=f.vel7>0? `Se llenaron ${f.vel7} cupos en los últimos 7 días`
                  : f.vel7<0? `Se liberaron ${-f.vel7} cupos en los últimos 7 días`
                  : "Sin cambios en los últimos 7 días";
            return [`Ocupación aprox.: ${Math.round(f.ocup*100)}% · ${f.grupos} grupo(s)`, t];
          }
        }}
      },
      scales:{
        x:{stacked:true, beginAtZero:true, title:{display:true, text:"Cupos", font:{family:"Archivo", size:11}},
           ticks:{font:{family:"IBM Plex Mono", size:10}, precision:0}, grid:{color:"#EEF2EA"}},
        y:{stacked:true, ticks:{font:{family:"Archivo", size:11}}, grid:{display:false}}
      }
    }
  });
}

function seriesPara(claves){
  return claves.map((k,i)=>{
    const [c,g]=k.split("|"); const m=MATERIAS.get(c);
    return {
      label:`${m?m.nombre:c} · ${g}`,
      data:recortar(HISTORIAL.get(k)).map(p=>({x:+p.t, y:p.cupos, anc:p.anclado||0})),
      borderColor:PALETA[i%PALETA.length], backgroundColor:PALETA[i%PALETA.length],
      tension:.25, pointRadius:2.5, borderWidth:2
    };
  }).filter(d=>d.data.length);
}

function msjLienzo(txt){
  const l=document.querySelector(".lienzo");
  let m=l.querySelector(".msj");
  if(!txt){ if(m) m.remove(); return; }
  if(!m){ m=document.createElement("div"); m.className="msj"; l.appendChild(m); }
  m.textContent=txt;
}

/* ================= Electivas ordenadas por cupos =================
   No es una serie de tiempo sino una foto de ahora mismo: para cada electiva
   se suman los cupos de todos sus grupos y se ordena de mayor a menor, así
   se ve de un vistazo cuáles están más abiertas sin tener que entrar
   asignatura por asignatura. Requiere el catálogo de libre elección, que se
   trae bajo demanda igual que en el resto de la página. */
let ordenElectivas = "desc";   // "desc" = más cupos primero

function filasElectivas(){
  const filas = [];
  for(const m of MATERIAS.values()){
    if(!m.libre) continue;
    const grupos = [...m.grupos.values()];
    let total = 0, hayDato = false, vel7 = 0;
    for(const g of grupos){
      if(g.cupos !== null){ total += g.cupos; hayDato = true; }
      const st = statsGrupo(`${m.codigo}|${g.grupo}`);
      if(st) vel7 += st.vel7;
    }
    filas.push({m, grupos, total: hayDato ? total : null, vel7});
  }
  return filas;
}

function pintarElectivasCupos(){
  const cont = $("#elecLista"), meta = $("#elecMeta");
  if(!cont) return;

  if(LIBRES.estado !== "listo"){
    cont.innerHTML = LIBRES.estado === "error"
      ? '<div class="snap-nada">No pude leer <span class="mono">horarios_libre.csv</span>. Puede que el barrido diario de electivas todavía no haya corrido.</div>'
      : '<div class="snap-nada">Cargando el catálogo de electivas…</div>';
    meta.textContent = "";
    return;
  }

  const q = normBusqueda($("#elecBuscar").value);
  let filas = filasElectivas();
  if(q) filas = filas.filter(f => normBusqueda(`${f.m.nombre} ${f.m.codigo}`).includes(q));

  const dir = ordenElectivas === "desc" ? -1 : 1;
  filas.sort((a,b)=>{
    // Sin dato de cupos, al final sin importar la dirección: no hay nada que comparar.
    if(a.total===null && b.total===null) return a.m.nombre.localeCompare(b.m.nombre,"es");
    if(a.total===null) return 1;
    if(b.total===null) return -1;
    return dir * (a.total - b.total);
  });

  $("#elecOrden").textContent = ordenElectivas==="desc" ? "Más cupos primero ▼" : "Menos cupos primero ▲";
  meta.textContent = `${filas.length} electiva(s)`;

  if(!filas.length){
    cont.innerHTML = '<div class="snap-nada">Ninguna electiva coincide con la búsqueda.</div>';
    return;
  }

  const TOPE = 150;
  const recortadas = Math.max(0, filas.length - TOPE);
  cont.innerHTML = filas.slice(0, TOPE).map(f=>{
    const detalle = f.grupos.length>1
      ? f.grupos.map(g=>`${g.grupo}: ${textoCupos(g.cupos)}`).join(" · ")
      : `Grupo ${f.grupos[0]?.grupo ?? "—"}`;
    const estE = f.vel7>0 ? estimarAgotamiento(f.total, f.vel7) : null;
    const vel = f.vel7>0
      ? `<span class="vel" title="Cupos tomados en los últimos 7 días, sumando sus grupos${estE?`. A este ritmo se agotaría el ${fmtFechaCorta(estE.fecha)}.`:""}">▼${f.vel7} en 7d${estE?` · ${textoAgotamiento(estE,true)}`:""}</span>`
      : f.vel7<0
      ? `<span class="vel sube" title="Cupos liberados en los últimos 7 días, sumando sus grupos">▲${-f.vel7} en 7d</span>`
      : "";
    return `<div class="elec-fila" data-cod="${esc(f.m.codigo)}">
      <div class="elec-info">
        <div class="elec-nom">${esc(f.m.nombre)} <span class="mono elec-cod">${esc(f.m.codigo)}</span></div>
        <div class="elec-grupos">${detalle}</div>
      </div>
      <div class="elec-der">
        <span class="cupos ${claseCupos(f.total)}">${textoCupos(f.total)}</span>
        ${vel}
        <button type="button" class="elec-ver">Ver tendencia</button>
      </div>
    </div>`;
  }).join("") + (recortadas
    ? `<div class="tope-libres">Se muestran ${TOPE} de ${filas.length}. Busca por nombre o código para encontrar el resto.</div>`
    : "");

  for(const b of cont.querySelectorAll(".elec-ver")){
    b.addEventListener("click", ()=>{
      const cod = b.closest(".elec-fila").dataset.cod;
      $("#selMateria").value = cod;
      fijarModo("materia");
      evento('ver_tendencia_desde_electivas', {codigo: cod});
    });
  }
}

/* El catálogo de electivas puede tardar (cientos de filas): se pinta lo que
   haya de inmediato (la lista ya cargada, o el aviso de "cargando") y, si
   hace falta, se trae en segundo plano. asegurarLibres() ya se encarga de
   repintar este panel cuando termina, sin importar qué la disparó. */
/* ================= Gráfica general: total de cupos de electivas =================
   A diferencia de la lista de arriba (una foto de ahora), esto sí es una
   serie de tiempo: cuántos cupos había en total, sumando TODAS las electivas
   con historial, día a día. Requiere series_libre.json (el barrido diario);
   si el repositorio todavía no lo genera, HISTORIAL no tendrá esas claves y
   se muestra el aviso correspondiente en vez de una gráfica vacía. */
const diaDe = ms => { const d = new Date(ms); return +new Date(d.getFullYear(), d.getMonth(), d.getDate()); };

function serieTotalElectivas(){
  const series = [];
  for(const m of MATERIAS.values()){
    if(!m.libre) continue;
    for(const g of m.grupos.values()){
      const h = HISTORIAL.get(`${m.codigo}|${g.grupo}`);
      if(h && h.length) series.push(h);
    }
  }
  if(!series.length) return [];

  // Un eje de días, no de lecturas: el barrido es diario, y mezclar además
  // alguna lectura suelta de otra cadencia no debería multiplicar los puntos.
  const dias = new Set();
  for(const s of series) for(const p of s) dias.add(diaDe(+p.t));
  const eje = [...dias].sort((a,b)=>a-b);

  // Un puntero por serie que solo avanza hacia adelante: en vez de buscar
  // desde cero en cada día (cientos de series por cientos de días), cada
  // puntero recorre su serie una sola vez de punta a punta.
  const punteros = series.map(()=>0);
  return eje.map(dia=>{
    let total = 0, n = 0;
    series.forEach((s,i)=>{
      while(punteros[i]+1 < s.length && diaDe(+s[punteros[i]+1].t) <= dia) punteros[i]++;
      if(diaDe(+s[punteros[i]].t) <= dia){ total += s[punteros[i]].cupos; n++; }
    });
    return {t:new Date(dia), cupos:total, n};
  });
}

let graficoElectivas = null;
function msjGraficoElectivas(txt){
  const cont = document.querySelector("#electivasTendencia");
  let m = cont.querySelector(".msj");
  if(!txt){ if(m) m.remove(); return; }
  if(!m){ m = document.createElement("div"); m.className = "msj"; cont.appendChild(m); }
  m.textContent = txt;
}

function pintarGraficoElectivas(){
  const ctx = $("#graficoElectivas"); if(!ctx) return;
  if(LIBRES.estado !== "listo"){
    if(graficoElectivas){ graficoElectivas.destroy(); graficoElectivas=null; }
    msjGraficoElectivas(LIBRES.estado==="error"
      ? "No pude leer el catálogo de electivas."
      : "Cargando el catálogo de electivas…");
    return;
  }
  if(typeof Chart === "undefined"){ setTimeout(pintarGraficoElectivas, 500); return; }

  const serie = serieTotalElectivas();
  if(graficoElectivas){ graficoElectivas.destroy(); graficoElectivas=null; }
  if(!serie.length){
    msjGraficoElectivas("Todavía no hay historial diario de electivas (falta series_libre.json en el repositorio).");
    return;
  }
  msjGraficoElectivas(null);

  graficoElectivas = new Chart(ctx, {
    type: "line",
    data: {datasets: [{
      label: "Total de cupos en electivas",
      data: serie.map(p=>({x:+p.t, y:p.cupos, n:p.n})),
      borderColor: "#8A4FBF", backgroundColor: "#8A4FBF29",
      tension:.2, pointRadius: serie.length>60?0:2, borderWidth:2, fill:true
    }]},
    options: {
      maintainAspectRatio:false, animation:false,
      interaction:{mode:"nearest", intersect:false},
      plugins:{
        legend:{display:false},
        tooltip:{callbacks:{
          title: its => new Date(its[0].parsed.x).toLocaleDateString("es-CO",{timeZone:"America/Bogota", day:"2-digit", month:"long", year:"numeric"}),
          label: c => ` ${c.parsed.y} cupos en total · ${c.raw.n} electiva(s) con lectura ese día`
        }}
      },
      scales:{
        x:{type:"linear",
           ticks:{font:{family:"IBM Plex Mono", size:10}, maxRotation:0, autoSkip:true, maxTicksLimit:8,
                  callback:v=>new Date(v).toLocaleDateString("es-CO",{timeZone:"America/Bogota", day:"2-digit", month:"short"})},
           grid:{color:"#EEF2EA"}},
        y:{beginAtZero:true, title:{display:true, text:"Cupos disponibles", font:{family:"Archivo", size:11}},
           ticks:{font:{family:"IBM Plex Mono", size:10}, precision:0}, grid:{color:"#E4EADF"}}
      }
    }
  });
}

async function mostrarElectivas(){
  pintarElectivasCupos();
  pintarGraficoElectivas();
  if(LIBRES.estado!=="listo" && LIBRES.estado!=="cargando") await asegurarLibres({repintar:false});
}

let esperaChart=0;
function pintarGrafico(){
  if(modoTend==="snap"){ pintarSnapshots(); return; }   // no necesita Chart.js
  if(modoTend==="electivas"){ mostrarElectivas(); return; }   // tampoco: es una lista, no una serie
  if(typeof Chart==="undefined"){
    if(esperaChart++<24){ msjLienzo("Cargando el módulo de gráficas…"); setTimeout(pintarGrafico,500); }
    else msjLienzo("No se pudo cargar la librería de gráficas (Chart.js). Revisa tu conexión y recarga la página.");
    return;
  }
  esperaChart=0;
  if(modoTend==="snap"){ pintarSnapshots(); return; }
  if(modoTend==="doc"){ pintarDocentes(); return; }
  const claves = modoTend==="mis"
    ? seleccion
    : [...(MATERIAS.get($("#selMateria").value)?.grupos.keys()||[])].map(g=>`${$("#selMateria").value}|${g}`);
  const datasets=seriesPara(claves);
  const v = ventana();
  const sufRango = v.personal
    ? ` entre el ${fmtFecha(new Date(v.desde))} y el ${fmtFecha(new Date(v.hasta))}`
    : (rangoTend==="max" ? "" : ` en el rango ${rangoTend}`);
  msjLienzo(datasets.length? null :
    (modoTend==="mis"
      ? (v.personal && seleccion.length
          ? `Tus grupos no tienen lecturas${sufRango}. Prueba con otras fechas.`
          : "Agrega grupos a tu horario para ver su tendencia.")
      : `Esta asignatura no tiene historial de cupos${sufRango}.`));
  const ctx=$("#grafico");
  if(grafico) grafico.destroy();
  if(!datasets.length){ grafico=null; return; }
  const vent=ventana();
  grafico=new Chart(ctx,{
    type:"line",
    data:{datasets},
    options:{
      maintainAspectRatio:false, animation:false,
      interaction:{mode:"nearest", intersect:false},
      plugins:{
        legend:{labels:{font:{family:"Archivo", size:11}, boxWidth:14}},
        tooltip:{callbacks:{
          title:its=>fmtFecha(new Date(its[0].parsed.x)),
          label:c=>` ${c.dataset.label}: ${c.parsed.y} cupos` + (c.raw && c.raw.anc ? ` (sin lecturas en el rango; \u00faltima: ${fmtFecha(new Date(c.raw.anc))})` : "")
        }}
      },
      scales:{
        x:{type:"linear", min:vent.desde, max:vent.hasta,
           ticks:{font:{family:"IBM Plex Mono", size:10}, maxRotation:60, autoSkip:true, maxTicksLimit:10,
                  callback:fmtEje},
           grid:{color:"#EEF2EA"}},
        y:{beginAtZero:true, title:{display:true, text:"Cupos disponibles", font:{family:"Archivo", size:11}},
           ticks:{font:{family:"IBM Plex Mono", size:10}, precision:0}, grid:{color:"#E4EADF"}}
      }
    }
  });
}

/* ================= Planeador de semestres futuros =================
   Mismo universo de "casillas" que la mini-malla (PENSUM sin las opt + RANURAS),
   pero editable hacia adelante: el usuario decide en qué semestre futuro pone
   cada una. Los prerrequisitos y los requisitos por créditos se comprueban
   contra lo YA aprobado más lo que puso en semestres ANTERIORES del plan
   (nunca del mismo semestre: eso sería inscribirlo en paralelo). No bloquea,
   solo avisa —igual que el resto de la página— porque puede haber
   homologaciones que el pensum no conoce.

   Las materias de nivelación (sem 0) quedan fuera: no son parte del plan
   profesional y solo estorban en la proyección hacia adelante. */
const planAlmacen = {
  leer(){
    try{
      const v = JSON.parse(localStorage.getItem("planFuturoUNAL")||"null");
      const p = (Array.isArray(v) && v.length) ? v : [{nombre: etiquetaPeriodo(0), items:[]}];
      let cambio = false;
      p.forEach((s, i) => {
        if(!Array.isArray(s.items)){ s.items = []; cambio = true; }
        // Nivelación: no entra al planeador.
        const limpio = s.items.filter(id => !esNivelacion(id));
        if(limpio.length !== s.items.length){ s.items = limpio; cambio = true; }
        // Nombre por defecto → etiqueta del periodo real (2026-2, 2027-1…).
        // Si el usuario lo personalizó, se respeta tal cual.
        if(!s.nombre || NOMBRE_POR_DEFECTO.test(s.nombre)){
          const auto = etiquetaPeriodo(i);
          if(s.nombre !== auto){ s.nombre = auto; cambio = true; }
        }
      });
      if(!p.length) p.push({nombre: etiquetaPeriodo(0), items:[]});
      if(cambio) planAlmacen.guardar(p);
      return p;
    }catch(e){ return [{nombre: etiquetaPeriodo(0), items:[]}]; }
  },
  guardar(v){ try{ localStorage.setItem("planFuturoUNAL", JSON.stringify(v)); }catch(e){} }
};
let PLAN = planAlmacen.leer();

/* Historial en memoria para deshacer cambios del tablero. Se guarda una copia
   antes de cada mutación; la persistencia principal sigue en localStorage. */
const PLAN_HISTORIAL=[];
let PLAN_SELECCION=null;
function copiaPlan(){ return {plan:JSON.parse(JSON.stringify(PLAN)),tope:TOPE_PLAN}; }
function registrarCambioPlan(){
  PLAN_HISTORIAL.push(copiaPlan());
  if(PLAN_HISTORIAL.length>30) PLAN_HISTORIAL.shift();
  actualizarDeshacerPlan();
}
function actualizarDeshacerPlan(){
  const b=$("#btnPlanDeshacer"); if(b) b.disabled=!PLAN_HISTORIAL.length;
}
function guardarYPintarPlan(){ planAlmacen.guardar(PLAN); pintarPlaneador(); }
function deshacerPlan(){
  const prev=PLAN_HISTORIAL.pop(); if(!prev) return;
  PLAN=prev.plan; guardarTopePlan(prev.tope);
  const inp=$("#planTopeGlobal"); if(inp) inp.value=TOPE_PLAN;
  planAlmacen.guardar(PLAN); pintarPlaneador(); actualizarDeshacerPlan();
  evento('deshacer_cambio_plan');
}

/* ================= Topes de créditos del planeador =================
   TOPE_PLAN es el tope global; cada semestre puede sobrescribirlo con su
   propio campo `tope`. TOPE_CREDITOS (24) se queda intacto para el aviso del
   horario real, que sí depende del PAPA en el SIA. */
let TOPE_PLAN = (()=>{
  try{
    const v = Number(localStorage.getItem("planTopeUNAL"));
    return Number.isFinite(v) && v >= 1 ? v : TOPE_CREDITOS;
  }catch(e){ return TOPE_CREDITOS; }
})();
function guardarTopePlan(v){
  TOPE_PLAN = v;
  try{ localStorage.setItem("planTopeUNAL", String(v)); }catch(e){}
}
/* Tope efectivo de un semestre: el propio si lo tiene, si no el global. */
const topeDe = sem => (Number.isFinite(sem.tope) && sem.tope >= 1) ? sem.tope : TOPE_PLAN;

/* Las materias de nivelación (sem 0) no forman parte del plan profesional:
   quedan fuera del planeador, del autocompletar y del selector de agregar. */
function esNivelacion(id){
  const d = PENSUM[id];
  return !!d && d.sem === 0;
}

function itemsPlaneables(){
  const out = [];
  for(const [cod,d] of Object.entries(PENSUM)){
    // ni optativas sueltas ni nivelación: solo el plan profesional
    if(d.opt || d.sem === 0) continue;
    out.push({id:cod, tipo:"asig", ...d});
  }
  for(const r of RANURAS) out.push({id:r.id, tipo:"ranura", ...r});
  return out;
}
function itemPorId(id){
  if(PENSUM[id] && !PENSUM[id].opt) return {id, tipo:"asig", ...PENSUM[id]};
  if(RANURA[id]) return {id, tipo:"ranura", ...RANURA[id]};
  return null;
}

/* Créditos acumulados (por componente) justo antes del semestre semIdx del plan. */
function creditosHastaPlan(semIdx){
  const t = {...creditosAprobados()};
  for(let i=0;i<semIdx;i++) for(const id of PLAN[i].items){
    const it = itemPorId(id); if(!it) continue;
    t[it.comp] = (t[it.comp]||0) + it.cr;
    t.TOT += it.cr;
  }
  return t;
}
/* Códigos "disponibles" (aprobados + puestos antes) al llegar al semestre semIdx. */
function codigosHastaPlan(semIdx){
  const s = new Set(APROBADAS);
  for(let i=0;i<semIdx;i++) for(const id of PLAN[i].items) s.add(id);
  return s;
}
/* ¿Se puede poner este item en este semestre del plan? Nunca bloquea —solo
   avisa—, igual que el resto de la página: puede haber homologaciones. */
function evaluarEnPlan(id, semIdx){
  const it = itemPorId(id); if(!it) return {ok:true, faltan:[], ca:null};
  const previos = codigosHastaPlan(semIdx);
  const faltan = [];
  for(const r of (it.req||[])){
    const ops = [].concat(r);
    if(!ops.some(o=>previos.has(o))) faltan.push(ops);
  }
  let ca = null;
  if(it.ca){
    const tengo = creditosHastaPlan(semIdx)[it.ca.comp] || 0;
    if(tengo < it.ca.n) ca = {...it.ca, tengo, faltan: it.ca.n - tengo};
  }
  return {ok: faltan.length===0 && !ca, faltan, ca};
}

const puntajePlan = it => (it.tipo==="asig" ? 50 + alcance(it.id)*40 : 10) + it.cr*3 + Math.max(0,11-(it.sem||10))*2;

function recomendacionesPlan(){
  if(!PLAN.length) return [];
  const usados=new Set(PLAN.flatMap(s=>s.items));
  const capacidad=Math.max(0,topeDe(PLAN[0])-PLAN[0].items.reduce((t,id)=>t+(itemPorId(id)?.cr||0),0));
  return itemsPlaneables()
    .filter(it=>!APROBADAS.has(it.id)&&!usados.has(it.id))
    .filter(it=>!(it.tipo==="ranura"&&asignacionRanuras().has(it.id)))
    .filter(it=>evaluarEnPlan(it.id,0).ok&&it.cr<=capacidad)
    .sort((a,b)=>puntajePlan(b)-puntajePlan(a)||a.sem-b.sem||a.nom.localeCompare(b.nom,"es"));
}

function pintarRecomendacionesPlan(){
  const cont=$("#planRecomendadas"), meta=$("#planRecMeta"), btn=$("#btnPlanAgregarRec");
  if(!cont||!PLAN.length) return;
  const rec=recomendacionesPlan().slice(0,8);
  const usados=PLAN[0].items.reduce((t,id)=>t+(itemPorId(id)?.cr||0),0), libres=Math.max(0,topeDe(PLAN[0])-usados);
  meta.textContent=`${PLAN[0].nombre}: ${libres} créditos disponibles. Se priorizan materias que desbloquean otras.`;
  cont.replaceChildren(); btn.disabled=!rec.length;
  if(!rec.length){
    const p=document.createElement("span"); p.className="plan-rec-vacio";
    p.textContent=libres?"No hay más materias habilitadas para este semestre.":"El semestre alcanzó su límite de créditos.";
    cont.appendChild(p); return;
  }
  for(const it of rec){
    const b=document.createElement("button"); b.type="button"; b.className="plan-rec"; b.dataset.id=it.id;
    b.innerHTML=`${esc(it.nom)}<small>${it.cr} cr · desbloquea ${it.tipo==="asig"?alcance(it.id):0}</small>`;
    b.addEventListener("click",()=>inspeccionarItemPlan(it.id,0)); cont.appendChild(b);
  }
}

function inspeccionarItemPlan(id,semIdx){
  const it=itemPorId(id); if(!it) return;
  PLAN_SELECCION={id,semIdx};
  document.querySelectorAll(".plan-item").forEach(e=>e.classList.toggle("seleccionada",e.dataset.id===id));
  document.querySelectorAll(".plan-rec").forEach(e=>e.classList.toggle("activa",e.dataset.id===id));
  const ev=evaluarEnPlan(id,semIdx), previos=codigosHastaPlan(semIdx), panel=$("#planInspector"), lista=$("#planInspectorReq");
  panel.classList.toggle("valida",ev.ok); panel.classList.toggle("alerta",!ev.ok);
  $("#planInspectorTitulo").textContent=it.nom;
  $("#planInspectorMeta").textContent=`${it.id} · ${it.cr} cr · ${ev.ok?"Puede ir en este semestre":"Tiene requisitos pendientes"}`;
  lista.replaceChildren();
  const agrega=(texto,ok)=>{ const li=document.createElement("li"); li.textContent=texto; if(ok)li.className="ok"; lista.appendChild(li); };
  for(const req of (it.req||[])){
    const ops=[].concat(req), ok=ops.some(x=>previos.has(x));
    agrega(`${ok?"✓ ":"Pendiente: "}${ops.map(nombrePlan).join(" o ")}`,ok);
  }
  if(it.ca){
    const tengo=creditosHastaPlan(semIdx)[it.ca.comp]||0, ok=tengo>=it.ca.n;
    const comp=it.ca.comp==="TOT"?"del plan":(NOMBRE_COMP[it.ca.comp]||it.ca.comp).toLowerCase();
    agrega(`${ok?"✓ ":"Pendiente: "}${it.ca.n} créditos ${comp} (${tengo}/${it.ca.n})`,ok);
  }
  if(!lista.children.length) agrega("Sin prerrequisitos registrados.",true);
}

function moverItemPlan(id,desde,hacia){
  if(desde===hacia||!PLAN[desde]||!PLAN[hacia]) return;
  registrarCambioPlan();
  PLAN[desde].items=PLAN[desde].items.filter(x=>x!==id);
  if(!PLAN[hacia].items.includes(id)) PLAN[hacia].items.push(id);
  PLAN_SELECCION={id,semIdx:hacia}; guardarYPintarPlan();
  evento('mover_materia_plan',{id,desde,hacia});
}

function elegirCandidatasPlan(candidatas,capacidad){
  const dp=Array(capacidad+1).fill(null); dp[0]={p:0,items:[]};
  for(const it of candidatas){
    for(let c=capacidad;c>=it.cr;c--){
      const ant=dp[c-it.cr]; if(!ant) continue;
      const cand={p:ant.p+puntajePlan(it),items:[...ant.items,it]};
      if(!dp[c]||cand.p>dp[c].p) dp[c]=cand;
    }
  }
  let mejor=dp[0];
  for(let c=1;c<=capacidad;c++) if(dp[c]&&(!mejor||dp[c].p>mejor.p||(dp[c].p===mejor.p&&c>mejor.items.reduce((t,x)=>t+x.cr,0)))) mejor=dp[c];
  return mejor?.items||[];
}

function pintarPlaneador(){
  const cont = $("#planCols"); if(!cont) return;
  cont.innerHTML = "";
  const usados = new Set(PLAN.flatMap(s=>s.items));
  let totalCr = 0;

  PLAN.forEach((sem, i)=>{
    const col = document.createElement("div"); col.className="plan-col"; col.dataset.indice=String(i);
    col.addEventListener("dragover",e=>{ e.preventDefault(); e.dataTransfer.dropEffect="move"; col.classList.add("arrastre-sobre"); });
    col.addEventListener("dragleave",e=>{ if(!col.contains(e.relatedTarget)) col.classList.remove("arrastre-sobre"); });
    col.addEventListener("drop",e=>{
      e.preventDefault(); col.classList.remove("arrastre-sobre");
      try{ const d=JSON.parse(e.dataTransfer.getData("text/plain")); moverItemPlan(d.id,d.desde,i); }catch(_){ }
    });
    const tope    = topeDe(sem);
    const credCol = sem.items.reduce((t,id)=>t+(itemPorId(id)?.cr||0),0);
    totalCr += credCol;

    /* El puntito de la cabecera lleva el color de este semestre planeado,
       el mismo que usará la malla del pensum para las materias que están
       aquí. Se pasa como variable CSS. */
    col.style.setProperty("--plan-color", colorPlan(i, PLAN.length));

    col.innerHTML = `<div class="pc-cab">
      <span class="pc-dot" aria-hidden="true" title="Color del semestre planeado"></span>
      <input type="text" class="pc-nombre" value="${esc(sem.nombre)}" aria-label="Nombre del semestre"
             title="Periodo académico por defecto: ${etiquetaPeriodo(i)} (editable)">
      <span class="pc-cred ${credCol>tope?'tope':''}" title="Créditos del semestre / tope">
        <span class="pc-actual">${credCol}</span><span class="pc-sep">/</span><input
          type="number" class="pc-tope" value="${tope}" min="1" max="60" step="1"
          aria-label="Tope de créditos del semestre"
          title="Máximo de créditos para este semestre">
      </span>
      <button type="button" class="pc-quitar" title="Quitar este semestre" aria-label="Quitar semestre">✕</button>
    </div>
    <div class="pc-progreso ${credCol>tope?'tope':''}" style="--pc-pct:${Math.min(100,credCol/tope*100)}%"><i></i></div>
    <div class="pc-disponible">${credCol>tope?`${credCol-tope} cr por encima`:`${tope-credCol} cr disponibles`}</div>`;

    col.querySelector(".pc-nombre").addEventListener("change", e=>{
      registrarCambioPlan();
      sem.nombre = e.target.value || etiquetaPeriodo(i); planAlmacen.guardar(PLAN);
      actualizarDeshacerPlan();
    });

    /* Cambiar el tope de un semestre recalcula el plan entero: el autocompletado
       vuelve a repartir las materias respetando el nuevo techo. */
    col.querySelector(".pc-tope").addEventListener("change", e=>{
      const v = Math.max(1, Math.min(60, Math.round(Number(e.target.value)||TOPE_PLAN)));
      registrarCambioPlan(); sem.tope = v;
      planAlmacen.guardar(PLAN);
      autocompletarPlan({guardarHistorial:false});
      evento('cambiar_tope_semestre_plan', {tope:v, semestre:i});
    });

    col.querySelector(".pc-quitar").addEventListener("click", ()=>{
      if(sem.items.length && !confirm("Este semestre tiene materias. ¿Quitarlo de todas formas?")) return;
      registrarCambioPlan(); PLAN.splice(i,1);
      if(!PLAN.length) PLAN.push({nombre: etiquetaPeriodo(0), items:[]});
      guardarYPintarPlan();
    });

    if(!sem.items.length){
      const vacia=document.createElement("div"); vacia.className="pc-vacia"; vacia.textContent="Arrastra materias aquí o agrégalas con el selector."; col.appendChild(vacia);
    }
    for(const id of sem.items){
      const it = itemPorId(id); if(!it) continue;
      const ev = evaluarEnPlan(id, i);
      const div = document.createElement("div");
      div.className = `plan-item comp-${it.comp} ${ev.ok?"valida":"bloq"}${PLAN_SELECCION?.id===id?" seleccionada":""}`;
      div.dataset.id=id; div.dataset.semestre=String(i); div.draggable=true; div.tabIndex=0;
      div.setAttribute("role","button"); div.setAttribute("aria-label",`${it.nom}. ${ev.ok?"Válida":"Con requisitos pendientes"}. Arrastra para mover.`);
      const warn = ev.ok ? "" : `<span class="pi-warn">${
        ev.faltan.length ? "Falta antes: "+ev.faltan.map(listaOps).join(", ") : ""
      }${ev.ca ? " "+textoCA(ev.ca) : ""}</span>`;
      div.innerHTML = `<span class="pi-drag" aria-hidden="true">⠿</span><span class="pi-t"><b>${esc(it.nom)}</b><span>${it.tipo==="asig"?id+" · ":""}${it.cr} cr · ${ev.ok?"válida":"revisar"}</span>${warn}</span>
        <span class="pi-acc"><button type="button" class="pi-ant" title="Mover al semestre anterior" aria-label="Mover ${esc(it.nom)} al semestre anterior" ${i===0?"disabled":""}>←</button><button type="button" class="pi-sig" title="Mover al semestre siguiente" aria-label="Mover ${esc(it.nom)} al semestre siguiente" ${i===PLAN.length-1?"disabled":""}>→</button><button type="button" class="pi-x" aria-label="Quitar ${esc(it.nom)}">✕</button></span>`;
      div.addEventListener("click",e=>{ if(!e.target.closest("button")) inspeccionarItemPlan(id,i); });
      div.addEventListener("keydown",e=>{ if((e.key==="Enter"||e.key===" ")&&!e.target.closest("button")){ e.preventDefault(); inspeccionarItemPlan(id,i); } });
      div.addEventListener("dragstart",e=>{ div.classList.add("arrastrando"); e.dataTransfer.effectAllowed="move"; e.dataTransfer.setData("text/plain",JSON.stringify({id,desde:i})); });
      div.addEventListener("dragend",()=>{ div.classList.remove("arrastrando"); document.querySelectorAll(".plan-col.arrastre-sobre").forEach(x=>x.classList.remove("arrastre-sobre")); });
      div.querySelector(".pi-ant").addEventListener("click",()=>moverItemPlan(id,i,i-1));
      div.querySelector(".pi-sig").addEventListener("click",()=>moverItemPlan(id,i,i+1));
      div.querySelector(".pi-x").addEventListener("click",()=>{
        registrarCambioPlan(); sem.items=sem.items.filter(x=>x!==id); if(PLAN_SELECCION?.id===id) PLAN_SELECCION=null;
        guardarYPintarPlan();
      });
      col.appendChild(div);
    }

    /* Selector de "+ agregar materia…". Solo se ofrecen las materias cuyos
       prerrequisitos ya están cubiertos por lo aprobado más lo puesto en
       semestres ANTERIORES de este plan (evaluarEnPlan con el índice del
       semestre actual hace exactamente eso). Así no se puede meter una
       materia a la fuerza en un semestre donde todavía no la puedes ver.
       El usuario sigue pudiendo reorganizar lo que ya esté puesto. */
    const opciones = itemsPlaneables()
      .filter(it => !APROBADAS.has(it.id) && !usados.has(it.id))
      .filter(it => !(it.tipo==="ranura" && asignacionRanuras().has(it.id)))
      .filter(it => evaluarEnPlan(it.id, i).ok)
      .sort((a,b)=>a.nom.localeCompare(b.nom,"es"));

    const sel = document.createElement("select");
    if(opciones.length){
      sel.innerHTML = `<option value="">+ agregar materia…</option>`;
      opciones.forEach(it => sel.insertAdjacentHTML("beforeend",
        `<option value="${it.id}">${esc(it.nom)} (${it.cr} cr)</option>`));
    }else{
      sel.innerHTML = `<option value="">Sin materias disponibles todavía</option>`;
      sel.disabled = true;
      sel.title = "Aprueba o adelanta los prerrequisitos de otra materia en un semestre anterior para que aparezca aquí.";
    }
    sel.addEventListener("change", ()=>{
      if(!sel.value) return;
      registrarCambioPlan(); sem.items.push(sel.value); PLAN_SELECCION={id:sel.value,semIdx:i};
      guardarYPintarPlan();
      evento('agregar_a_plan_futuro', {id: sel.value, semestre: i});
    });
    col.appendChild(sel);

    /* «Ver horarios posibles»: manda al generador las materias de este
       semestre que sí corresponden a una asignatura real del catálogo
       (MATERIAS, que viene de horarios.csv). Las ranuras —casillas de
       electiva u optativa sin materia concreta todavía— no tienen grupos
       que combinar, así que se quedan fuera y se avisa cuántas fueron. */
    const codigosReales = sem.items.filter(id => MATERIAS.has(id));
    const btnVerGen = document.createElement("button");
    btnVerGen.type = "button";
    btnVerGen.className = "pc-vergen";
    btnVerGen.textContent = "Ver horarios posibles →";
    btnVerGen.disabled = !codigosReales.length;
    btnVerGen.title = codigosReales.length
      ? `Reemplaza las materias del generador por las ${codigosReales.length} de este semestre y muestra los horarios que se pueden armar.`
      : "Agrega materias a este semestre (que ya estén en el catálogo actual) para poder generar sus horarios.";
    btnVerGen.addEventListener("click", ()=>{
      const codigos = sem.items.filter(id => MATERIAS.has(id));
      if(!codigos.length) return;
      const ranurasFuera = sem.items.length - codigos.length;
      CANDIDATAS = new Set(codigos);
      genAlmacen.guardar();
      pintarCandidatas(); sincronizarGenLista(); pintarLista(); pintarGenLista(); invalidarResultados();
      irA("generador", {foco:true});
      $("#genEstado").className = "";
      $("#genEstado").textContent = ranurasFuera
        ? `Se trajeron ${codigos.length} materia(s) de «${sem.nombre}». ${ranurasFuera} casilla(s) de electiva/optativa sin materia concreta no se incluyeron: agrégalas a mano si quieres. Pulsa «Generar horarios».`
        : `Se trajeron ${codigos.length} materia(s) de «${sem.nombre}». Pulsa «Generar horarios» para verlos.`;
      evento('ver_horarios_desde_plan', {semestre: i, materias: codigos.length});
    });
    col.appendChild(btnVerGen);

    cont.appendChild(col);
  });

  $("#planResumen").textContent = `${PLAN.length} semestre(s) planeados · ${totalCr} créditos en total`;
  pintarRecomendacionesPlan(); actualizarDeshacerPlan();
  if(PLAN_SELECCION&&itemPorId(PLAN_SELECCION.id)) inspeccionarItemPlan(PLAN_SELECCION.id,Math.min(PLAN_SELECCION.semIdx,PLAN.length-1));

  /* Cada vez que el plan cambia, la malla del pensum se repinta para que las
     materias planeadas aparezcan con su color y su etiqueta P1, P2… así el
     usuario ve al instante el efecto de lo que acaba de agregar. */
  pintarAvance();
}

/* Reconstruye el plan con una selección tipo mochila por semestre. Primero
   prioriza las materias que más cadenas desbloquean y después aprovecha el
   espacio disponible, sin poner prerrequisitos en el mismo semestre. */
function autocompletarPlan({guardarHistorial=true}={}){
  if(guardarHistorial) registrarCambioPlan();
  const base=PLAN.map(s=>({nombre:s.nombre,tope:s.tope}));
  for(const s of PLAN) s.items=[];
  let pendientes=itemsPlaneables()
    .filter(it=>!APROBADAS.has(it.id))
    .filter(it=>!(it.tipo==="ranura"&&asignacionRanuras().has(it.id)));
  let i=0;
  while(pendientes.length&&i<24){
    if(!PLAN[i]) PLAN.push({nombre:base[i]?.nombre||etiquetaPeriodo(i),items:[],...(base[i]?.tope?{tope:base[i].tope}:{})});
    const sem=PLAN[i], candidatas=pendientes.filter(it=>evaluarEnPlan(it.id,i).ok);
    const elegidas=elegirCandidatasPlan(candidatas,topeDe(sem));
    if(!elegidas.length) break;
    sem.items=elegidas.map(it=>it.id);
    const ids=new Set(sem.items); pendientes=pendientes.filter(it=>!ids.has(it.id)); i++;
  }
  while(PLAN.length>1&&!PLAN[PLAN.length-1].items.length) PLAN.pop();
  if(pendientes.length) alert(`${pendientes.length} materia(s) no se pudieron ubicar automáticamente. Revisa sus prerrequisitos o el límite de créditos.`);
  PLAN_SELECCION=null; planAlmacen.guardar(PLAN); pintarPlaneador();
  evento('autocompletar_plan_futuro',{semestres:PLAN.length,pendientes:pendientes.length});
}

function agregarRecomendadasPlan(){
  const rec=recomendacionesPlan(); if(!rec.length) return;
  const usados=PLAN[0].items.reduce((t,id)=>t+(itemPorId(id)?.cr||0),0);
  const elegidas=elegirCandidatasPlan(rec,Math.max(0,topeDe(PLAN[0])-usados)); if(!elegidas.length) return;
  registrarCambioPlan(); PLAN[0].items.push(...elegidas.map(it=>it.id));
  PLAN_SELECCION={id:elegidas[0].id,semIdx:0}; guardarYPintarPlan();
  evento('agregar_recomendadas_plan',{materias:elegidas.length});
}

$("#btnPlanAuto").addEventListener("click",()=>autocompletarPlan());
$("#btnPlanDeshacer").addEventListener("click",deshacerPlan);
$("#btnPlanAgregarRec").addEventListener("click",agregarRecomendadasPlan);
$("#btnPlanSemestre").addEventListener("click",()=>{
  registrarCambioPlan(); const idx=PLAN.length;
  PLAN.push({nombre:etiquetaPeriodo(idx),items:[]}); guardarYPintarPlan();
  evento('agregar_semestre_plan',{indice:idx,periodo:etiquetaPeriodo(idx)});
});
$("#btnPlanVaciar").addEventListener("click",()=>{
  if(!confirm("Se borrará todo el plan de semestres futuros. ¿Sigo?")) return;
  registrarCambioPlan(); PLAN=[{nombre:etiquetaPeriodo(0),items:[]}]; PLAN_SELECCION=null; guardarYPintarPlan();
});

/* Tope global del planeador. Al cambiarlo, los semestres que no tenían tope
   propio lo heredan y el plan se re-reparte; los que sí lo tenían lo conservan. */
(function topeGlobal(){
  const inp = $("#planTopeGlobal");
  if(!inp) return;
  inp.value = TOPE_PLAN;
  inp.addEventListener("change", ()=>{
    const v = Math.max(1, Math.min(60, Math.round(Number(inp.value)||TOPE_CREDITOS)));
    registrarCambioPlan(); inp.value=v; guardarTopePlan(v);
    autocompletarPlan({guardarHistorial:false});
    evento('cambiar_tope_global_plan', {tope:v});
  });
})();

/* ---------- Botón «Imprimir plan» ----------
   Imprime SOLO el panel del planeador, en modo rejilla (3 columnas), sin
   botones, sin selects y sin la ayuda. Se activa con la clase
   body.imprimir-plan, que la @media print usa para reescribir la visibilidad.
   El nombre que el navegador propone al «Guardar como PDF» sale del <title>. */
$("#btnImprimirPlan").addEventListener("click", ()=>{
  const vacio = PLAN.every(s => !s.items.length);
  if(vacio){
    alert("El plan está vacío: agrega al menos una materia antes de imprimir.");
    return;
  }
  irA("horario");                       // el planeador vive en la vista Horario
  document.body.classList.add("imprimir-plan");
  const tituloOriginal = document.title;
  document.title = `Plan de estudios · ${PLAN.length} semestre(s)`;
  evento('imprimir_plan_futuro', {
    semestres: PLAN.length,
    materias: PLAN.reduce((t,s)=>t+s.items.length, 0)
  });
  window.print();
  // afterprint no es universalmente fiable; se limpia aquí y en el listener
  document.body.classList.remove("imprimir-plan");
  document.title = tituloOriginal;
});
window.addEventListener("afterprint", ()=>{
  document.body.classList.remove("imprimir-plan");
});

pintarPlaneador();

/* ================= Trilateración (ayudantes de «Delta perdido») =================
   Intersección de circunferencias: de cada pareja se toma el cruce más cercano a una
   referencia si cae dentro de la tolerancia, y se promedian. */
const geoNum = t => Number(String(t).trim().replace(",","."));

const geoFmt = (v,d=4) => Number.isFinite(v) ? v.toFixed(d) : "—";

function geoInterseccion(x1,y1,r1,x2,y2,r2){
  const d = Math.hypot(x2-x1,y2-y1);
  if(d===0) return [];                         // concéntricas: sin puntos definidos
  if(d>r1+r2 || d<Math.abs(r1-r2)) return [];
  const a = (r1*r1-r2*r2+d*d)/(2*d);
  const h = Math.sqrt(Math.max(0,r1*r1-a*a));
  const x0 = x1+a*(x2-x1)/d, y0 = y1+a*(y2-y1)/d;
  const p1=[x0+h*(y2-y1)/d, y0-h*(x2-x1)/d], p2=[x0-h*(y2-y1)/d, y0+h*(x2-x1)/d];
  return h===0 ? [p1] : [p1,p2];               // h = 0: tangentes
}

function geoCalcular(circ, ref, tol){
  const inter=[];
  for(let i=0;i<circ.length;i++) for(let j=i+1;j<circ.length;j++){
    const A=circ[i], B=circ[j];
    let best=null, bd=Infinity;
    for(const p of geoInterseccion(A.x,A.y,A.r,B.x,B.y,B.r)){
      const dd=Math.hypot(p[0]-ref[0],p[1]-ref[1]);
      if(dd<bd){bd=dd; best=p;}
    }
    if(best && bd<=tol) inter.push({a:A,b:B,x:best[0],y:best[1],dRef:bd,dCentros:Math.hypot(B.x-A.x,B.y-A.y)});
  }
  const n=inter.length; let prom=null;
  if(n){
    const mx=inter.reduce((t,p)=>t+p.x,0)/n, my=inter.reduce((t,p)=>t+p.y,0)/n;
    const sx=Math.sqrt(inter.reduce((t,p)=>t+(p.x-mx)**2,0)/n);   // desviación poblacional (como np.std)
    const sy=Math.sqrt(inter.reduce((t,p)=>t+(p.y-my)**2,0)/n);
    prom={x:mx,y:my,sx,sy,dRef:Math.hypot(mx-ref[0],my-ref[1])};
  }
  return {inter, prom, pares:circ.length*(circ.length-1)/2};
}

/* ================= Herramientas · Delta perdido =================
   Mapa del campus (canvas) para marcar puntos conocidos. Cada punto con su azimut
   y distancia hacia el delta perdido da una posición: delta = P − d·(sen az, cos az),
   con az medido desde el delta hacia el punto. Se promedian y se mide la dispersión. */
const DL = {cargado:false, pts:[], n:0, v:{x:0,y:0,s:1}, W:0, H:0, dpr:1, ptrs:new Map(), hover:null, res:null, resalte:null, pendienteAjuste:true};

/* Geometría del plano del campus: se decodifica una sola vez y la comparten las herramientas del mapa. */
let MAPA = null;
function mapaGeometria(){
  if(MAPA) return MAPA;
  const d=JSON.parse($("#datosMapa").textContent), [ox,oy]=d.o;
  const dec=a=>{ const n=a.length>>1, f=new Float64Array(a.length); let x=a[0], y=a[1];
    f[0]=ox+x/100; f[1]=oy+y/100;
    for(let i=1;i<n;i++){ x+=a[2*i]; y+=a[2*i+1]; f[2*i]=ox+x/100; f[2*i+1]=oy+y/100; }
    let x0=1e12,y0=1e12,x1=-1e12,y1=-1e12, A=0;
    for(let i=0;i<n;i++){ const px=f[2*i], py=f[2*i+1]; if(px<x0)x0=px; if(px>x1)x1=px; if(py<y0)y0=py; if(py>y1)y1=py;
      const j=(i+1)%n; A+=px*f[2*j+1]-f[2*j]*py; }
    return {f,x0,y0,x1,y1,area:Math.abs(A)/2}; };
  const edif=d.edif.map(dec), urb=d.urb.map(dec);
  const lab=d.lab.map(([x,y,t])=>({x:ox+x/100,y:oy+y/100,t,n:d.leg[t]||d.leg[t.replace(/[A-Z]$/,"")]||"",anillos:[]}));
  const dentro=(f,px,py)=>{ let c=false; for(let i=0,j=f.length-2;i<f.length;j=i,i+=2){
    const xi=f[i],yi=f[i+1],xj=f[j],yj=f[j+1];
    if((yi>py)!==(yj>py) && px<(xj-xi)*(py-yi)/(yj-yi)+xi) c=!c; } return c; };
  // cada etiqueta de edificio queda asociada a los contornos que la contienen (para pintarlos)
  for(const l of lab) edif.forEach((r,i)=>{
    if(r.area>0 && r.area<30000 && l.x>=r.x0 && l.x<=r.x1 && l.y>=r.y0 && l.y<=r.y1 && dentro(r.f,l.x,l.y)) l.anillos.push(i); });
  let x0=1e12,y0=1e12,x1=-1e12,y1=-1e12;
  for(const q of edif){ x0=Math.min(x0,q.x0); y0=Math.min(y0,q.y0); x1=Math.max(x1,q.x1); y1=Math.max(y1,q.y1); }
  return MAPA={d,edif,urb,lab,bb:[x0,y0,x1,y1]};
}

function dlCargar(){
  if(DL.cargado){ dlRedim(); return; }
  DL.cargado=true;
  const G=mapaGeometria(), d=G.d, [ox,oy]=d.o;
  DL.edif=G.edif; DL.urb=G.urb; DL.lab=G.lab;
  // índice espacial para ajustar los clics a esquinas y vértices (celdas de 8 m)
  // Vértices reales del dibujo (esquinas, extremos de líneas y arcos), con precisión de milímetro:
  // el ajuste devuelve exactamente las coordenadas del plano, no puntos intermedios de curvas.
  DL.idx=new Map(); { let mx=Math.round(ox*1000);
    for(let i=0;i<d.snap.length;i+=2){ mx+=d.snap[i]; const px=mx/1000, py=oy+d.snap[i+1]/1000;
      const k=Math.floor(px/8)+","+Math.floor(py/8); (DL.idx.get(k)||DL.idx.set(k,[]).get(k)).push(px,py); } }
  DL.bb=G.bb;
  $("#dlEdificios").innerHTML=DL.lab.filter(l=>l.n).map(l=>`<option value="${l.t}">${l.t} · ${l.n}</option>`).join("");
  DL.cv=$("#dlCanvas"); DL.ctx=DL.cv.getContext("2d");
  new ResizeObserver(dlRedim).observe($("#dlMapa"));
  dlEventos(); dlRedim(); dlTabla();
}

function dlRedim(){
  const r=$("#dlMapa").getBoundingClientRect(); if(!DL.cv || r.width<10) return;
  DL.dpr=window.devicePixelRatio||1; DL.W=r.width; DL.H=r.height;
  DL.cv.width=Math.round(r.width*DL.dpr); DL.cv.height=Math.round(r.height*DL.dpr);
  if(DL.pendienteAjuste){ dlAjustarVista(); DL.pendienteAjuste=false; }
  dlDibujar();
}
function dlAjustarVista(){
  const [x0,y0,x1,y1]=DL.bb;
  DL.v={x:(x0+x1)/2, y:(y0+y1)/2, s:Math.min(DL.W/(x1-x0), DL.H/(y1-y0))*0.96}; dlDibujar();
}
function dlCentrar(x,y,s){ DL.v={x,y,s:s||DL.v.s}; dlDibujar(); }
function dlZoom(f,px,py){
  const v=DL.v, ns=Math.min(600,Math.max(Math.min(DL.W/(DL.bb[2]-DL.bb[0]),DL.H/(DL.bb[3]-DL.bb[1]))*0.5, v.s*f));
  px=px??DL.W/2; py=py??DL.H/2;
  const wx=(px-DL.W/2)/v.s+v.x, wy=(DL.H/2-py)/v.s+v.y;      // punto del mundo bajo el cursor
  v.s=ns; v.x=wx-(px-DL.W/2)/ns; v.y=wy-(DL.H/2-py)/ns; dlDibujar();
}
const dlMundo=(px,py)=>[(px-DL.W/2)/DL.v.s+DL.v.x, (DL.H/2-py)/DL.v.s+DL.v.y];

function dlAjustar(wx,wy){
  if(!$("#dlSnap").checked) return {x:wx,y:wy,snap:false};
  const rad=12/DL.v.s, cx=Math.floor(wx/8), cy=Math.floor(wy/8), k=Math.ceil(rad/8);
  let best=null, bd=rad*rad;
  for(let i=-k;i<=k;i++) for(let j=-k;j<=k;j++){
    const a=DL.idx.get((cx+i)+","+(cy+j)); if(!a) continue;
    for(let q=0;q<a.length;q+=2){ const d=(a[q]-wx)**2+(a[q+1]-wy)**2; if(d<bd){bd=d; best=[a[q],a[q+1]];} }
  }
  return best ? {x:best[0],y:best[1],snap:true} : {x:wx,y:wy,snap:false};
}

function dlEventos(){
  const cv=DL.cv, pos=e=>{ const r=cv.getBoundingClientRect(); return [e.clientX-r.left,e.clientY-r.top]; };
  cv.addEventListener("pointerdown",e=>{ cv.setPointerCapture(e.pointerId);
    const [x,y]=pos(e); DL.ptrs.set(e.pointerId,{x,y,x0:x,y0:y,mov:false}); });
  cv.addEventListener("pointermove",e=>{
    const [x,y]=pos(e), p=DL.ptrs.get(e.pointerId);
    if(!p){ const [wx,wy]=dlMundo(x,y); DL.hover=dlAjustar(wx,wy);
      $("#dlEstado").textContent=`X ${DL.hover.x.toFixed(2)}   Y ${DL.hover.y.toFixed(2)}${DL.hover.snap?"   · vértice":""}`; dlDibujar(); return; }
    if(DL.ptrs.size===2){
      const [a,b]=[...DL.ptrs.values()], dOld=Math.hypot(a.x-b.x,a.y-b.y);
      p.x=x; p.y=y; const dNew=Math.hypot(a.x-b.x,a.y-b.y);
      if(dOld>0) dlZoom(dNew/dOld,(a.x+b.x)/2,(a.y+b.y)/2); a.mov=b.mov=true; return;
    }
    if(!p.mov && Math.hypot(x-p.x0,y-p.y0)<5) return;
    p.mov=true; DL.v.x-=(x-p.x)/DL.v.s; DL.v.y+=(y-p.y)/DL.v.s; p.x=x; p.y=y; dlDibujar();
  });
  const fin=e=>{ const p=DL.ptrs.get(e.pointerId); DL.ptrs.delete(e.pointerId);
    if(p && !p.mov && e.type==="pointerup" && DL.ptrs.size===0){
      const [wx,wy]=dlMundo(p.x,p.y);
      if(DL.modoRef){ $("#dlRefX").value=wx.toFixed(2); $("#dlRefY").value=wy.toFixed(2); dlModoRef(false); dlActualizar(); }
      else { const q=dlAjustar(wx,wy); dlAgregar(q.x,q.y); } } };
  cv.addEventListener("pointerup",fin); cv.addEventListener("pointercancel",fin);
  cv.addEventListener("pointerleave",()=>{ DL.hover=null; dlDibujar(); });
  cv.addEventListener("wheel",e=>{ e.preventDefault(); const [x,y]=pos(e); dlZoom(Math.exp(-e.deltaY*0.0016),x,y); },{passive:false});
  $("#dlMas").addEventListener("click",()=>dlZoom(1.5));
  $("#dlMenos").addEventListener("click",()=>dlZoom(1/1.5));
  $("#dlAjustar").addEventListener("click",dlAjustarVista);
  $("#dlManual").addEventListener("click",()=>dlAgregar("","",true));
  $("#dlBorrar").addEventListener("click",()=>{ DL.pts=[]; DL.n=0; dlTabla(); });
  for(const id of ["#dlTol","#dlRefX","#dlRefY"]) $(id).addEventListener("input",dlActualizar);
  $("#dlMarcarRef").addEventListener("click",()=>dlModoRef(!DL.modoRef));
  $("#dlQuitarRef").addEventListener("click",()=>{ $("#dlRefX").value=""; $("#dlRefY").value=""; dlModoRef(false); dlActualizar(); });
  $("#dlBuscar").addEventListener("change",()=>{
    const norm=t=>String(t).normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
    const q=norm($("#dlBuscar").value); if(!q) return;
    const l=DL.lab.find(l=>norm(l.t)===q) || DL.lab.find(l=>norm(l.n).includes(q));
    if(l){ DL.resalte=l; dlCentrar(l.x,l.y,Math.max(DL.v.s,5)); } else $("#dlEstado").textContent="No encontré ese edificio en el plano.";
  });
}

function dlModoRef(on){
  DL.modoRef=on; $("#dlMarcarRef").textContent = on ? "Haz clic en el mapa… (cancelar)" : "Marcar posición aproximada en el mapa";
  $("#dlMapa").style.outline = on ? "2px solid #147A46" : "";
}
function dlRef(){
  const a=$("#dlRefX").value.trim(), b=$("#dlRefY").value.trim(), x=geoNum(a), y=geoNum(b);
  return (a&&b&&Number.isFinite(x)&&Number.isFinite(y)) ? [x,y] : null;
}

function dlAgregar(x,y,manual){
  DL.n++; DL.pts.push({id:DL.n, nombre:"P"+DL.n, x:manual?"":x.toFixed(3), y:manual?"":y.toFixed(3), d:""});
  dlTabla(true);
}

function dlTabla(foco){
  const tb=$("#dlFilas");
  tb.innerHTML=DL.pts.length ? DL.pts.map((p,i)=>`<tr data-i="${i}">
      <td><input class="dl-nom" data-k="nombre" value="${p.nombre}" aria-label="Nombre del punto ${i+1}"></td>
      <td><input data-k="x" inputmode="decimal" value="${p.x}" aria-label="X de ${p.nombre}"></td>
      <td><input data-k="y" inputmode="decimal" value="${p.y}" aria-label="Y de ${p.nombre}"></td>
      <td><input data-k="d" inputmode="decimal" value="${p.d}" aria-label="Distancia de ${p.nombre} al delta"></td>
      <td class="mono" data-res>—</td>
      <td class="mono" data-az>—</td>
      <td><button type="button" data-del aria-label="Quitar ${p.nombre}">✕</button></td></tr>`).join("")
    : '<tr><td colspan="7" style="color:var(--tinta-suave); padding:12px">Toca el mapa para marcar tu primer punto conocido.</td></tr>';
  tb.querySelectorAll("input").forEach(inp=>inp.addEventListener("input",()=>{
    DL.pts[+inp.closest("tr").dataset.i][inp.dataset.k]=inp.value; dlActualizar(); }));
  tb.querySelectorAll("[data-del]").forEach(b=>b.addEventListener("click",()=>{
    DL.pts.splice(+b.closest("tr").dataset.i,1); dlTabla(); }));
  if(foco){ const f=tb.querySelector("tr:last-child input[data-k=d]"); if(f) f.focus({preventScroll:true}); }
  dlActualizar();
}

/* Trilateración: las circunferencias (punto conocido, distancia) se cruzan cerca del delta.
   Misma regla que «Posición por distancias»: de cada pareja se toma el cruce más cercano a la
   referencia si cae dentro de la tolerancia, y se promedian. Sin referencia, con ≥3 puntos se
   toma el lugar donde más parejas coinciden. */
function dlCalcular(){
  const circ=[];
  for(const p of DL.pts){
    p.flag=false; p.dev=null;
    const x=geoNum(p.x), y=geoNum(p.y), d=geoNum(p.d);
    if(p.x===""||p.y===""||p.d===""||![x,y,d].every(Number.isFinite)||d<=0) continue;
    circ.push({nombre:p.nombre,x,y,r:d,p});
  }
  const tol=geoNum($("#dlTol").value), manual=dlRef(), out={circ,tol,ref:manual,manual:!!manual,estado:"pocos"};
  if(circ.length<2) return out;
  if(!(tol>0)){ out.estado="tol"; return out; }
  const cand=[];
  for(let i=0;i<circ.length;i++) for(let j=i+1;j<circ.length;j++)
    for(const q of geoInterseccion(circ[i].x,circ[i].y,circ[i].r,circ[j].x,circ[j].y,circ[j].r)) cand.push({i,j,x:q[0],y:q[1]});
  out.cand=cand;
  if(!cand.length){ out.estado="sinCruce"; return out; }
  let ref=manual;
  if(!ref){
    let best=null, bs=0, bsum=Infinity;
    for(const a of cand){
      const pares=new Set(); let sum=0;
      for(const b of cand){ const dd=Math.hypot(a.x-b.x,a.y-b.y); if(dd<=tol){ pares.add(b.i+"-"+b.j); sum+=dd; } }
      if(pares.size>bs || (pares.size===bs && sum<bsum)){ bs=pares.size; bsum=sum; best=a; }
    }
    if(bs<2){ out.estado="ambiguo"; return out; }
    const g=cand.filter(b=>Math.hypot(b.x-best.x,b.y-best.y)<=tol);
    ref=[g.reduce((t,b)=>t+b.x,0)/g.length, g.reduce((t,b)=>t+b.y,0)/g.length]; out.ref=ref;
  }
  const R=geoCalcular(circ,ref,tol); out.R=R;
  if(!R.prom){ out.estado="fuera"; return out; }
  const m=R.prom;
  // Desvío de cada distancia: cuánto «sobra o falta» respecto a la posición que dan los DEMÁS puntos
  for(const c of circ){
    let q=m;
    if(circ.length>=3){ const R2=geoCalcular(circ.filter(k=>k!==c),ref,tol); if(R2.prom) q=R2.prom; }
    c.p.dev=Math.abs(Math.hypot(q.x-c.x,q.y-c.y)-c.r);
  }
  if(circ.length>=3){
    const o=[...circ].sort((a,b)=>b.p.dev-a.p.dev);
    if(o[0].p.dev>0.05 && o[0].p.dev>1.4*o[1].p.dev){ o[0].p.flag=true; out.aviso=o[0].p; }
  }
  out.estado="ok"; return out;
}

// azimut (desde el Norte, sentido horario) en grados, minutos y segundos
function dlDMS(a){
  let t=Math.round(a*3600); t=((t%1296000)+1296000)%1296000;
  const g=Math.floor(t/3600), m=Math.floor(t%3600/60), sg=t%60;
  return `${g}°${String(m).padStart(2,"0")}′${String(sg).padStart(2,"0")}″`;
}

function dlActualizar(){
  const o=DL.res=dlCalcular(), out=$("#dlResultado"), delta=o.estado==="ok" ? o.R.prom : null;
  document.querySelectorAll("#dlFilas tr[data-i]").forEach(tr=>{
    const p=DL.pts[+tr.dataset.i]; tr.querySelector("[data-res]").textContent = p.dev==null ? "—" : p.dev.toFixed(3)+" m";
    const ca=tr.querySelector("[data-az]");
    if(delta && p.dev!=null){
      const az=((Math.atan2(geoNum(p.x)-delta.x, geoNum(p.y)-delta.y)*180/Math.PI)%360+360)%360;
      ca.innerHTML=`${dlDMS(az)}<br><small style="color:var(--tinta-suave)">${az.toFixed(4)}°</small>`;
    } else ca.textContent="—";
    tr.classList.toggle("dl-mala", !!p.flag);
  });
  const vacio=t=>{ out.innerHTML=`<div class="herr-vacio">${t}</div>`; dlDibujar(); };
  if(o.estado==="pocos") return vacio("Marca al menos dos puntos conocidos y escribe su distancia al delta: la posición aparecerá aquí y en el mapa.");
  if(o.estado==="tol") return vacio("Escribe una tolerancia mayor que cero.");
  if(o.estado==="sinCruce") return vacio("Las circunferencias no se cruzan: alguna distancia es demasiado corta o larga para la separación entre sus puntos. Revisa las medidas.");
  if(o.estado==="ambiguo"){
    out.innerHTML = o.circ.length===2
      ? `<p class="dl-aviso">Con dos puntos hay dos posiciones posibles: <b>A</b> (${o.cand[0].x.toFixed(3)}, ${o.cand[0].y.toFixed(3)})${o.cand[1]?` y <b>B</b> (${o.cand[1].x.toFixed(3)}, ${o.cand[1].y.toFixed(3)})`:""}. Marca en el mapa la posición aproximada del delta para elegir una.</p>`
      : `<p class="dl-aviso">Las medidas no coinciden en un mismo lugar con una tolerancia de ${o.tol} m. Sube la tolerancia, revisa las distancias o marca la posición aproximada del delta.</p>`;
    dlDibujar(); return;
  }
  if(o.estado==="fuera") return vacio(`Ningún cruce cae a menos de ${o.tol} m de la posición aproximada. Sube la tolerancia o muévela.`);
  const m=o.R.prom, n=o.circ.length, disp=o.R.inter.length>1?Math.hypot(m.sx,m.sy):null;
  out.innerHTML=(o.aviso?`<p class="dl-aviso"><b>${o.aviso.nombre}</b> es la distancia que peor encaja (desvío de ${o.aviso.dev.toFixed(3)} m). Revisa esa medida o las coordenadas de ese punto.</p>`:"")+
    `<div class="herr-cifras">
      <div class="herr-cifra dest"><span>Delta · X (Este)</span><b>${m.x.toFixed(3)}</b></div>
      <div class="herr-cifra dest"><span>Delta · Y (Norte)</span><b>${m.y.toFixed(3)}</b></div>
      <div class="herr-cifra"><span>Dispersión</span><b>${disp==null?"—":"±"+disp.toFixed(3)+" m"}</b></div>
      <div class="herr-cifra"><span>Cruces usados</span><b>${o.R.inter.length} de ${o.R.pares}</b></div>
      <div class="herr-cifra"><span>Posición aproximada</span><b style="font-size:.9rem">${o.manual?"marcada por ti":"deducida"}</b></div></div>
    <div class="herr-acc"><button type="button" id="dlCopiar">Copiar X, Y</button><button type="button" id="dlVer">Ver en el mapa</button></div>`;
  $("#dlCopiar").addEventListener("click",async e=>{
    const t=`${m.x.toFixed(3)}\t${m.y.toFixed(3)}`;
    try{ await navigator.clipboard.writeText(t); e.target.textContent="¡Copiado!"; }catch(_){ e.target.textContent=t; }
    setTimeout(()=>{ if(e.target.isConnected) e.target.textContent="Copiar X, Y"; },1600); });
  $("#dlVer").addEventListener("click",()=>dlCentrar(m.x,m.y,Math.max(DL.v.s,6)));
  dlDibujar();
}

function dlDibujar(){
  if(!DL.ctx || !DL.W) return;
  const ctx=DL.ctx, W=DL.W, H=DL.H, v=DL.v, s=v.s;
  ctx.setTransform(DL.dpr,0,0,DL.dpr,0,0);
  ctx.fillStyle="#FAFBF7"; ctx.fillRect(0,0,W,H);
  const X=x=>(x-v.x)*s+W/2, Y=y=>H/2-(y-v.y)*s;
  const vx0=v.x-W/2/s, vx1=v.x+W/2/s, vy0=v.y-H/2/s, vy1=v.y+H/2/s;
  const vis=p=>p.x1>=vx0 && p.x0<=vx1 && p.y1>=vy0 && p.y0<=vy1;
  // rejilla de coordenadas planas: el paso se adapta al zoom (~90 px entre líneas)
  const paso=[0.01,0.02,0.05,0.1,0.2,0.5,1,2,5,10,20,50,100,200,500,1000].find(q=>q*s>=90)||1000;
  const dec=paso<0.1?2:paso<1?1:0, nx0=Math.ceil(vx0/paso), nx1=Math.floor(vx1/paso), ny0=Math.ceil(vy0/paso), ny1=Math.floor(vy1/paso);
  ctx.lineWidth=1; ctx.strokeStyle="#E6ECE3"; ctx.beginPath();
  for(let k=nx0;k<=nx1;k++){ const gx=k*paso; ctx.moveTo(X(gx),0); ctx.lineTo(X(gx),H); }
  for(let k=ny0;k<=ny1;k++){ const gy=k*paso; ctx.moveTo(0,Y(gy)); ctx.lineTo(W,Y(gy)); }
  ctx.stroke();
  const trazo=(lista,cerrar)=>{ ctx.beginPath();
    for(const p of lista){ if(!vis(p)) continue; const f=p.f; ctx.moveTo(X(f[0]),Y(f[1]));
      for(let i=2;i<f.length;i+=2) ctx.lineTo(X(f[i]),Y(f[i+1])); if(cerrar) ctx.closePath(); } };
  ctx.lineJoin="round"; ctx.lineWidth=0.8; ctx.strokeStyle="#C3CCC5"; trazo(DL.urb,false); ctx.stroke();
  trazo(DL.edif,true); ctx.fillStyle="#E1E8DE"; ctx.fill(); ctx.lineWidth=1; ctx.strokeStyle="#7D8F83"; ctx.stroke();
  if(s>=1){ ctx.font='600 10px "IBM Plex Mono",monospace'; ctx.textAlign="center"; ctx.textBaseline="middle";
    for(const l of DL.lab){ if(l.x<vx0||l.x>vx1||l.y<vy0||l.y>vy1) continue;
      ctx.fillStyle="#147A46"; ctx.fillText(l.t,X(l.x),Y(l.y));
      if(s>=4 && l.n){ ctx.font='500 10px "Archivo",sans-serif'; ctx.fillStyle="#5C6B60"; ctx.fillText(l.n,X(l.x),Y(l.y)+12); ctx.font='600 10px "IBM Plex Mono",monospace'; } } }
  if(DL.resalte){ ctx.strokeStyle="#147A46"; ctx.lineWidth=2; ctx.beginPath(); ctx.arc(X(DL.resalte.x),Y(DL.resalte.y),16,0,6.2832); ctx.stroke(); }
  const o=DL.res;
  if(o && o.circ){
    ctx.lineWidth=1.3; ctx.strokeStyle="#2B5DA8"; ctx.globalAlpha=.55;
    for(const c of o.circ){ ctx.beginPath(); ctx.arc(X(c.x),Y(c.y),c.r*s,0,6.2832); ctx.stroke(); }
    ctx.globalAlpha=1;
    if(o.manual && o.ref){ ctx.setLineDash([4,3]); ctx.strokeStyle="#147A46"; ctx.lineWidth=1.2; ctx.beginPath();
      ctx.arc(X(o.ref[0]),Y(o.ref[1]),Math.max(o.tol*s,4),0,6.2832); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle="#147A46"; ctx.beginPath(); ctx.arc(X(o.ref[0]),Y(o.ref[1]),2.5,0,6.2832); ctx.fill(); }
    const rombo=(cx,cy,r)=>{ ctx.beginPath(); ctx.moveTo(cx,cy-r); ctx.lineTo(cx+r,cy); ctx.lineTo(cx,cy+r); ctx.lineTo(cx-r,cy); ctx.closePath(); };
    ctx.textAlign="left"; ctx.textBaseline="alphabetic";
    if(o.estado==="ambiguo" && o.circ.length===2) (o.cand||[]).forEach((c,i)=>{
      ctx.strokeStyle="#2B5DA8"; ctx.lineWidth=2; rombo(X(c.x),Y(c.y),8); ctx.stroke();
      ctx.fillStyle="#2B5DA8"; ctx.font='700 12px "Archivo",sans-serif'; ctx.fillText("AB"[i],X(c.x)+11,Y(c.y)-9); });
    if(o.R){
      ctx.fillStyle="#B3372E"; ctx.globalAlpha=.75;
      for(const q of o.R.inter){ ctx.beginPath(); ctx.arc(X(q.x),Y(q.y),3,0,6.2832); ctx.fill(); }
      ctx.globalAlpha=1;
      if(o.estado==="ok"){ const m=o.R.prom, cx=X(m.x), cy=Y(m.y);
        if(o.R.inter.length>1){ ctx.strokeStyle="#2B5DA8"; ctx.lineWidth=1; ctx.beginPath(); ctx.arc(cx,cy,Math.max(Math.hypot(m.sx,m.sy)*s,6),0,6.2832); ctx.stroke(); }
        ctx.fillStyle="#7fd6e6"; ctx.strokeStyle="#2B5DA8"; ctx.lineWidth=2; rombo(cx,cy,9); ctx.fill(); ctx.stroke();
        ctx.fillStyle="#2B5DA8"; ctx.font='700 12px "Archivo",sans-serif'; ctx.fillText("Δ",cx+12,cy-10); }
    }
  }
  ctx.textAlign="center"; ctx.textBaseline="middle";
  DL.pts.forEach(p=>{ const x=geoNum(p.x), y=geoNum(p.y); if(p.x===""||p.y===""||!Number.isFinite(x)||!Number.isFinite(y)) return;
    const cx=X(x), cy=Y(y); ctx.fillStyle=p.flag?"#B3372E":"#147A46"; ctx.strokeStyle="#fff"; ctx.lineWidth=2;
    ctx.beginPath(); ctx.arc(cx,cy,9,0,6.2832); ctx.fill(); ctx.stroke();
    ctx.fillStyle="#fff"; ctx.font='700 10px "IBM Plex Mono",monospace'; ctx.fillText(p.nombre.replace(/^P/,"").slice(0,3),cx,cy+.5); });
  ctx.font='500 10px "IBM Plex Mono",monospace'; ctx.fillStyle="#5C6B60"; ctx.textAlign="left";
  ctx.textBaseline="top";    for(let k=nx0;k<=nx1;k++){ const gx=k*paso; ctx.fillText("E "+gx.toFixed(dec),X(gx)+3,3); }
  ctx.textBaseline="bottom"; for(let k=ny0;k<=ny1;k++){ const gy=k*paso; ctx.fillText("N "+gy.toFixed(dec),4,Y(gy)-2); }
  if(DL.hover){ ctx.strokeStyle=DL.hover.snap?"#147A46":"#8a968e"; ctx.lineWidth=1.5; ctx.beginPath(); ctx.arc(X(DL.hover.x),Y(DL.hover.y),6,0,6.2832); ctx.stroke(); }
}

/* ================= Herramientas · Estática (estructuras isostáticas) =================
   Cada cuerpo (lista de ≥2 puntos) da 3 ecuaciones de equilibrio. En cada articulación (punto de ≥2 cuerpos)
   o apoyo hay 2 fuerzas incógnita por cuerpo, y el pasador (sin masa) da 2 ecuaciones más. Las reacciones
   de apoyo se añaden como incógnitas solo en las direcciones fijadas. El sistema se resuelve por eliminación:
   rango < incógnitas → indeterminada estática; rango < ecuaciones → indeterminada cinemática (mecanismo). */
const ES = {pts:[], cuerpos:[], apoyos:[], cargas:[], view:null, drag:null, res:null};
const ES_TIPOS = {art:{n:"Articulado (fija X y Y)",x:1,y:1,m:0}, rv:{n:"Rodillo vertical (fija Y)",x:0,y:1,m:0},
  rh:{n:"Rodillo horizontal (fija X)",x:1,y:0,m:0}, emp:{n:"Empotrado (X, Y y giro)",x:1,y:1,m:1}};
const ES_EJ = {
  viga:[[["A",0,0],["C",2,0],["B",4,0]],[["A","C","B"]],[["A","art"],["B","rv"]],[["C",0,-10,0]]],
  armadura:[[["A",0,0],["B",4,0],["C",2,3]],[["A","B"],["B","C"],["A","C"]],[["A","art"],["B","rv"]],[["C",0,-10,0]]],
  arco:[[["A",0,0],["D",0,3],["C",3,4],["E",6,3],["B",6,0]],[["A","D","C"],["C","E","B"]],[["A","art"],["B","art"]],[["D",6,0,0],["C",0,-12,0]]]
};
const esF = v => v==null||!Number.isFinite(v) ? "—" : (Math.abs(v)<5e-9 ? "0" : v.toFixed(3));
function esNombre(){ const u=new Set(ES.pts.map(p=>p.n));
  for(let i=0;;i++){ const n=String.fromCharCode(65+i%26)+(i>=26?Math.floor(i/26):""); if(!u.has(n)) return n; } }
function esEjemplo(k){
  const [p,c,a,l]=ES_EJ[k];
  ES.pts=p.map(([n,x,y])=>({n,x:String(x),y:String(y)})); ES.cuerpos=c.map(q=>({l:q.join(" ")}));
  ES.apoyos=a.map(([p,t])=>({p,t})); ES.cargas=l.map(([p,fx,fy,m])=>({p,fx:String(fx),fy:String(fy),m:String(m)}));
  ES.view=null; esTablas();
}

function esRref(M,n){
  const rows=M.length, piv=[]; let r=0, mx=1; for(const f of M) for(const v of f) mx=Math.max(mx,Math.abs(v));
  const tol=1e-9*mx;
  for(let c=0;c<n&&r<rows;c++){
    let k=r; for(let i=r+1;i<rows;i++) if(Math.abs(M[i][c])>Math.abs(M[k][c])) k=i;
    if(Math.abs(M[k][c])<=tol) continue;
    [M[r],M[k]]=[M[k],M[r]]; const d=M[r][c]; for(let j=c;j<=n;j++) M[r][j]/=d;
    for(let i=0;i<rows;i++) if(i!==r){ const f=M[i][c]; if(f) for(let j=c;j<=n;j++) M[i][j]-=f*M[r][j]; }
    piv.push(c); r++;
  }
  return {rank:r,piv,tol};
}

function esResolver(){
  const msgs=[], P=new Map();
  for(const p of ES.pts){
    const x=geoNum(p.x), y=geoNum(p.y);
    if(p.x===""||p.y===""||!Number.isFinite(x)||!Number.isFinite(y)) msgs.push(`El punto ${p.n} no tiene coordenadas válidas.`); else P.set(p.n,{n:p.n,x,y});
  }
  const C=[];
  ES.cuerpos.forEach((c,i)=>{
    const u=[...new Set(c.l.split(/[\s,;-]+/).filter(n=>P.has(n)))];
    if(u.length>=2) C.push({i,pts:u}); else if(c.l.trim()) msgs.push(`El cuerpo ${i+1} necesita al menos 2 puntos existentes.`);
  });
  if(!C.length) return {estado:"vacio",msgs};
  const enC=new Map(); C.forEach((c,k)=>c.pts.forEach(n=>{ if(!enC.has(n)) enC.set(n,[]); enC.get(n).push(k); }));
  const ap=new Map(); for(const a of ES.apoyos) if(P.has(a.p)&&enC.has(a.p)&&ES_TIPOS[a.t]) ap.set(a.p,ES_TIPOS[a.t]);
  const pin=n=>(enC.get(n)||[]).length>=2 || ap.has(n);
  const U=[], idx=new Map(), add=(k,d)=>{ idx.set(k,U.length); U.push(d); };
  C.forEach((c,k)=>c.pts.forEach(n=>{ if(pin(n)){ add(`F${k}|${n}|x`,{}); add(`F${k}|${n}|y`,{}); } }));
  for(const [n,t] of ap){
    if(t.x) add(`R|${n}|x`,{}); if(t.y) add(`R|${n}|y`,{});
    if(t.m){ if(enC.get(n).length===1) add(`M|${n}`,{}); else { msgs.push(`El empotramiento en ${n} se ignora: ese punto une varios cuerpos.`); t.mIgn=true; } }
  }
  const L=new Map(), cup=new Map();
  for(const l of ES.cargas){
    if(!P.has(l.p)) continue;
    if(!enC.has(l.p)){ msgs.push(`La carga en ${l.p} se ignora: el punto no pertenece a ningún cuerpo.`); continue; }
    const a=L.get(l.p)||[0,0]; L.set(l.p,[a[0]+(geoNum(l.fx)||0), a[1]+(geoNum(l.fy)||0)]);
    const m=geoNum(l.m)||0; if(m) cup.set(l.p,(cup.get(l.p)||0)+m);
  }
  let ox=0, oy=0; for(const p of P.values()){ ox+=p.x/P.size; oy+=p.y/P.size; }
  const nU=U.length, rows=[], row=()=>{ const r=new Array(nU+1).fill(0); rows.push(r); return r; };
  C.forEach((c,k)=>{
    const rx=row(), ry=row(), rm=row();
    for(const n of c.pts){
      const p=P.get(n), X=p.x-ox, Y=p.y-oy;
      if(pin(n)){ const ix=idx.get(`F${k}|${n}|x`), iy=idx.get(`F${k}|${n}|y`); rx[ix]+=1; ry[iy]+=1; rm[iy]+=X; rm[ix]-=Y; }
      else { const f=L.get(n); if(f){ rx[nU]-=f[0]; ry[nU]-=f[1]; rm[nU]-=X*f[1]-Y*f[0]; } }
      if(cup.has(n) && enC.get(n)[0]===k) rm[nU]-=cup.get(n);
      if(idx.has(`M|${n}`) && enC.get(n)[0]===k) rm[idx.get(`M|${n}`)]+=1;
    }
  });
  for(const [n,ks] of enC){
    if(!pin(n)) continue;
    const rx=row(), ry=row(), f=L.get(n)||[0,0], t=ap.get(n);
    for(const k of ks){ rx[idx.get(`F${k}|${n}|x`)]-=1; ry[idx.get(`F${k}|${n}|y`)]-=1; }
    if(t){ if(t.x) rx[idx.get(`R|${n}|x`)]+=1; if(t.y) ry[idx.get(`R|${n}|y`)]+=1; }
    rx[nU]=-f[0]; ry[nU]=-f[1];
  }
  const M=rows.map(r=>r.slice()), {rank,piv,tol}=esRref(M,nU);
  let consist=true; for(let i=rank;i<M.length;i++) if(Math.abs(M[i][nU])>Math.max(tol,1e-7)*10) consist=false;
  const out={msgs, nU, nE:rows.length, estatico:nU-rank, cinem:rows.length-rank, consist};
  if(out.estatico>0){ out.estado="hiper"; return out; }
  if(out.cinem>0 && !consist){ out.estado="mec"; return out; }
  const u=new Array(nU).fill(0); piv.forEach((c,i)=>{ u[c]=M[i][nU]; });
  out.estado=out.cinem>0?"mecOk":"ok"; out.P=P;
  out.R=[...ap].map(([n,t])=>({n, x:t.x?u[idx.get(`R|${n}|x`)]:null, y:t.y?u[idx.get(`R|${n}|y`)]:null, m:idx.has(`M|${n}`)?u[idx.get(`M|${n}`)]:null}));
  out.cuerpos=C.map((c,k)=>{
    const fz=c.pts.filter(pin).map(n=>({n,x:u[idx.get(`F${k}|${n}|x`)],y:u[idx.get(`F${k}|${n}|y`)]}));
    let N=null;
    if(c.pts.length===2){
      const [a,b]=c.pts.map(n=>P.get(n)), Ln=Math.hypot(b.x-a.x,b.y-a.y), e=[(b.x-a.x)/Ln,(b.y-a.y)/Ln];
      const fa=fz.find(f=>f.n===c.pts[0]), fb=fz.find(f=>f.n===c.pts[1]);
      if(Ln>0){ if(fa) N=-(fa.x*e[0]+fa.y*e[1]); else if(fb) N=fb.x*e[0]+fb.y*e[1]; }
    }
    return {i:c.i, pts:c.pts, fz, N};
  });
  out.C=C; return out;
}

/* ---------- dibujo ---------- */
function esVista(){
  const q=ES.pts.map(p=>[geoNum(p.x),geoNum(p.y)]).filter(a=>a.every(Number.isFinite)), W=760, H=380, m=70;
  if(!q.length) return {W,H,s:40,cx:0,cy:0};
  const xs=q.map(a=>a[0]), ys=q.map(a=>a[1]), x0=Math.min(...xs), x1=Math.max(...xs), y0=Math.min(...ys), y1=Math.max(...ys);
  let s=Math.min((W-2*m)/Math.max(x1-x0,1e-9),(H-2*m)/Math.max(y1-y0,1e-9)); if(!Number.isFinite(s)||s>400) s=Math.min(400,40);
  return {W,H,s,cx:(x0+x1)/2,cy:(y0+y1)/2};
}
function esSvg(r){
  const v=ES.view||(ES.view=esVista()), X=x=>v.W/2+(x-v.cx)*v.s, Y=y=>v.H/2-(y-v.cy)*v.s;
  const pt=new Map(); for(const p of ES.pts){ const x=geoNum(p.x), y=geoNum(p.y); if(p.x!==""&&p.y!==""&&Number.isFinite(x)&&Number.isFinite(y)) pt.set(p.n,[x,y]); }
  const flecha=(n,fx,fy,col,txt)=>{
    const q=pt.get(n); if(!q||!(Math.hypot(fx,fy)>1e-9)) return "";
    const d=Math.hypot(fx,fy), ux=fx/d, uy=-fy/d, Lg=34+Math.min(26,Math.log10(1+d)*12), px=X(q[0]), py=Y(q[1]), tx=px-ux*Lg, ty=py-uy*Lg;
    const h=(a)=>`${px-8*(ux*Math.cos(a)-uy*Math.sin(a))},${py-8*(ux*Math.sin(a)+uy*Math.cos(a))}`;
    return `<g stroke="${col}" fill="none" stroke-width="2"><line x1="${tx}" y1="${ty}" x2="${px}" y2="${py}"/><polyline points="${h(.45)} ${px},${py} ${h(-.45)}"/></g>
      <text x="${tx-(ux>0?2:-2)}" y="${ty-6}" font-size="11" fill="${col}" text-anchor="${ux>0.3?"end":ux<-0.3?"start":"middle"}" font-family="IBM Plex Mono,monospace">${txt}</text>`;
  };
  let g="";
  (r.C||ES.cuerpos.map((c,i)=>({i,pts:c.l.split(/[\s,;-]+/).filter(n=>pt.has(n))}))).forEach((c,k)=>{
    const l=c.pts.filter(n=>pt.has(n)); if(l.length<2) return;
    g+=`<polyline fill="none" stroke="hsl(${(k*70+140)%360} 38% 36%)" stroke-width="${l.length===2?3:5}" stroke-linecap="round" stroke-linejoin="round" points="${l.map(n=>X(pt.get(n)[0])+","+Y(pt.get(n)[1])).join(" ")}"/>`;
  });
  for(const a of ES.apoyos){ const q=pt.get(a.p); if(!q) continue; const x=X(q[0]), y=Y(q[1]), c="#2a3b30";
    if(a.t==="art") g+=`<path d="M${x},${y} l-10,17 h20 z M${x-14},${y+20} h28" fill="#fff" stroke="${c}" stroke-width="1.6"/>`;
    else if(a.t==="rv") g+=`<path d="M${x},${y} l-9,13 h18 z M${x-14},${y+22} h28" fill="#fff" stroke="${c}" stroke-width="1.6"/><circle cx="${x-4}" cy="${y+17.5}" r="3.5" fill="#fff" stroke="${c}"/><circle cx="${x+4}" cy="${y+17.5}" r="3.5" fill="#fff" stroke="${c}"/>`;
    else if(a.t==="rh") g+=`<path d="M${x},${y} l-13,-9 v18 z M${x-24},${y-14} v28" fill="#fff" stroke="${c}" stroke-width="1.6"/><circle cx="${x-17.5}" cy="${y-4}" r="3.5" fill="#fff" stroke="${c}"/><circle cx="${x-17.5}" cy="${y+4}" r="3.5" fill="#fff" stroke="${c}"/>`;
    else g+=`<path d="M${x-6},${y-16} v32 M${x-6},${y-12} l-8,6 M${x-6},${y-4} l-8,6 M${x-6},${y+4} l-8,6 M${x-6},${y+12} l-8,6" stroke="${c}" stroke-width="2.2" fill="none"/>`;
  }
  for(const l of ES.cargas){ const fx=geoNum(l.fx)||0, fy=geoNum(l.fy)||0, m=geoNum(l.m)||0;
    g+=flecha(l.p,fx,fy,"#B3372E",`${esF(Math.hypot(fx,fy))}`);
    if(m && pt.get(l.p)){ const q=pt.get(l.p), x=X(q[0]), y=Y(q[1]);
      g+=`<path d="M${x+16},${y} A16,16 0 1 ${m>0?0:1} ${x},${y-16}" fill="none" stroke="#B3372E" stroke-width="2"/><text x="${x+20}" y="${y-18}" font-size="11" fill="#B3372E" font-family="IBM Plex Mono,monospace">M=${esF(m)}</text>`; }
  }
  if(r.R) for(const a of r.R){ if(a.x!=null&&Math.abs(a.x)>1e-9) g+=flecha(a.n,a.x,0,"#147A46",`Rx=${esF(a.x)}`); if(a.y!=null&&Math.abs(a.y)>1e-9) g+=flecha(a.n,0,a.y,"#147A46",`Ry=${esF(a.y)}`); }
  for(const [n,q] of pt) g+=`<circle data-p="${n}" cx="${X(q[0])}" cy="${Y(q[1])}" r="6.5" fill="#fff" stroke="#2a3b30" stroke-width="2" style="cursor:grab"/><text x="${X(q[0])+9}" y="${Y(q[1])-9}" font-size="13" font-weight="700" fill="#2a3b30" font-family="Archivo,sans-serif" pointer-events="none">${n}</text>`;
  $("#esSvg").innerHTML=g || '<text x="380" y="190" text-anchor="middle" fill="#8a968e" font-family="Archivo,sans-serif">Doble clic para crear el primer punto</text>';
}

/* ---------- tablas y resultados ---------- */
function esTablas(){
  const opt=sel=>ES.pts.map(p=>`<option${p.n===sel?" selected":""}>${p.n}</option>`).join("");
  const del='<td><button type="button" data-del aria-label="Quitar">✕</button></td>';
  $("#esPts").innerHTML=ES.pts.map((p,i)=>`<tr data-i="${i}"><td class="mono"><b>${p.n}</b></td><td><input data-k="x" inputmode="decimal" value="${p.x}" aria-label="X de ${p.n}"></td><td><input data-k="y" inputmode="decimal" value="${p.y}" aria-label="Y de ${p.n}"></td>${del}</tr>`).join("");
  $("#esCue").innerHTML=ES.cuerpos.map((c,i)=>`<tr data-i="${i}"><td class="mono">${i+1}</td><td><input data-k="l" value="${c.l}" placeholder="A B C" aria-label="Puntos del cuerpo ${i+1}"></td>${del}</tr>`).join("");
  $("#esApo").innerHTML=ES.apoyos.map((a,i)=>`<tr data-i="${i}"><td><select data-k="p" aria-label="Punto del apoyo">${opt(a.p)}</select></td><td><select data-k="t" aria-label="Tipo de apoyo">${Object.entries(ES_TIPOS).map(([k,t])=>`<option value="${k}"${k===a.t?" selected":""}>${t.n}</option>`).join("")}</select></td>${del}</tr>`).join("");
  $("#esCar").innerHTML=ES.cargas.map((c,i)=>`<tr data-i="${i}"><td><select data-k="p" aria-label="Punto de la carga">${opt(c.p)}</select></td><td><input data-k="fx" inputmode="decimal" value="${c.fx}" aria-label="Fx"></td><td><input data-k="fy" inputmode="decimal" value="${c.fy}" aria-label="Fy"></td><td><input data-k="m" inputmode="decimal" value="${c.m}" aria-label="Momento"></td>${del}</tr>`).join("");
  esActualizar();
}

function esActualizar(){
  const r=ES.res=esResolver(); esSvg(r);
  const out=$("#esResultado"), tabla=(cab,filas)=>`<div class="herr-tabla-w"><table class="herr-tabla"><thead><tr>${cab.map(c=>`<th>${c}</th>`).join("")}</tr></thead><tbody>${filas.map(f=>`<tr>${f.map(c=>`<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  const avisos=(r.msgs||[]).map(m=>`<p class="dl-aviso">${m}</p>`).join("");
  if(r.estado==="vacio"){ out.innerHTML=avisos+'<div class="herr-vacio">Define al menos un cuerpo con 2 o más puntos, sus apoyos y sus cargas: los resultados aparecerán aquí.</div>'; return; }
  const gr=`${r.nU} incógnitas y ${r.nE} ecuaciones`;
  if(r.estado==="hiper"){ out.innerHTML=avisos+`<p class="dl-aviso"><b>Estáticamente indeterminada</b>, grado ${r.estatico} (${gr}): el equilibrio solo no basta para hallar las reacciones.${r.cinem>0?` Además es cinemáticamente indeterminada, grado ${r.cinem}.`:""}</p>`; return; }
  if(r.estado==="mec"){ out.innerHTML=avisos+`<p class="dl-aviso"><b>Cinemáticamente indeterminada</b>, grado ${r.cinem}, y <b>no puede transferir la carga</b>: con estos apoyos es un mecanismo para estas cargas.</p>`; return; }
  const bars=r.cuerpos.filter(c=>c.N!=null);
  out.innerHTML=avisos+(r.estado==="mecOk"?`<p class="dl-aviso"><b>Cinemáticamente indeterminada</b>, grado ${r.cinem}: puede transferir esta carga, pero es posible algún movimiento.</p>`:`<p class="herr-vacio" style="border-style:solid">Estáticamente determinada (${gr}).</p>`)+
    '<div class="es-res"><h4>Reacciones de apoyo (del apoyo hacia la estructura)</h4>'+
    tabla(["Punto","Rx","Ry","Momento"],r.R.map(a=>[`<b>${a.n}</b>`,esF(a.x),esF(a.y),esF(a.m)]))+
    (bars.length?'<h4>Barras (péndulo): fuerza normal</h4>'+tabla(["Barra","N","Estado"],bars.map(c=>[`${c.pts.join("–")}`,esF(c.N),Math.abs(c.N)<5e-9?"sin fuerza":c.N>0?"tracción":"compresión"])):"")+
    '<h4>Fuerzas sobre cada cuerpo en sus articulaciones y apoyos</h4>'+
    tabla(["Cuerpo","Punto","Fx","Fy"],r.cuerpos.flatMap(c=>c.fz.map(f=>[c.pts.length===2?`barra ${c.pts.join("–")}`:`${c.i+1} (${c.pts.join(" ")})`,`<b>${f.n}</b>`,esF(f.x),esF(f.y)])))+'</div>';
}

(function herramientaEstatica(){
  for(const tb of document.querySelectorAll("#herrEst tbody[data-m]")){
    tb.addEventListener("input",e=>{ const el=e.target, tr=el.closest("tr"); if(!tr||!el.dataset.k) return;
      ES[tb.dataset.m][+tr.dataset.i][el.dataset.k]=el.value; esActualizar(); });
    tb.addEventListener("click",e=>{ const b=e.target.closest("[data-del]"); if(!b) return;
      const m=tb.dataset.m, i=+b.closest("tr").dataset.i, [q]=ES[m].splice(i,1);
      if(m==="pts"){ ES.apoyos=ES.apoyos.filter(a=>a.p!==q.n); ES.cargas=ES.cargas.filter(c=>c.p!==q.n);
        ES.cuerpos.forEach(c=>{ c.l=c.l.split(/[\s,;-]+/).filter(n=>n&&n!==q.n).join(" "); }); }
      ES.view=null; esTablas(); });
  }
  document.querySelectorAll("#herrEst [data-add]").forEach(b=>b.addEventListener("click",()=>{
    const m=b.dataset.add, p0=ES.pts[0]&&ES.pts[0].n;
    if(m==="pts") ES.pts.push({n:esNombre(),x:"0",y:"0"});
    else if(m==="cuerpos") ES.cuerpos.push({l:""});
    else if(!p0) return;
    else if(m==="apoyos") ES.apoyos.push({p:p0,t:"art"});
    else ES.cargas.push({p:p0,fx:"0",fy:"-10",m:"0"});
    ES.view=null; esTablas(); }));
  $("#esEjemplo").addEventListener("change",e=>{ if(e.target.value){ esEjemplo(e.target.value); e.target.value=""; } });
  $("#esLimpiar").addEventListener("click",()=>{ ES.pts=[]; ES.cuerpos=[]; ES.apoyos=[]; ES.cargas=[]; ES.view=null; esTablas(); });
  // ratón: doble clic crea un punto; arrastrar mueve un punto (con ajuste a una cuadrícula)
  const svg=$("#esSvg");
  const mundo=e=>{ const r=svg.getBoundingClientRect(), v=ES.view||esVista();
    return [v.cx+((e.clientX-r.left)/r.width*v.W-v.W/2)/v.s, v.cy-((e.clientY-r.top)/r.height*v.H-v.H/2)/v.s]; };
  const snap=x=>{ const v=ES.view||esVista(), st=[0.01,0.05,0.1,0.25,0.5,1,2,5,10,25,50].find(q=>q*v.s>=12)||50; return Math.round(x/st)*st; };
  const num=x=>String(+x.toFixed(4));
  svg.addEventListener("pointerdown",e=>{ const c=e.target.closest("[data-p]"); if(!c) return;
    ES.drag=c.dataset.p; ES.view=ES.view||esVista(); svg.setPointerCapture(e.pointerId); });
  svg.addEventListener("pointermove",e=>{ if(!ES.drag) return; const [x,y]=mundo(e), p=ES.pts.find(q=>q.n===ES.drag); if(!p) return;
    p.x=num(snap(x)); p.y=num(snap(y));
    const tr=$("#esPts").querySelector(`tr[data-i="${ES.pts.indexOf(p)}"]`); if(tr){ tr.querySelector('[data-k="x"]').value=p.x; tr.querySelector('[data-k="y"]').value=p.y; }
    esActualizar(); });
  const soltar=()=>{ if(ES.drag){ ES.drag=null; ES.view=null; esActualizar(); } };
  svg.addEventListener("pointerup",soltar); svg.addEventListener("pointercancel",soltar);
  svg.addEventListener("dblclick",e=>{ if(e.target.closest("[data-p]")) return; const [x,y]=mundo(e);
    ES.view=ES.view||esVista(); ES.pts.push({n:esNombre(),x:num(snap(x)),y:num(snap(y))}); esTablas(); });
  esEjemplo("viga");
})();

(function navegacionHerramientas(){
  const bots=[...document.querySelectorAll(".herr-nav button")];
  bots.forEach(b=>b.addEventListener("click",()=>{
    bots.forEach(x=>{ const act=x===b; x.setAttribute("aria-selected",act); $("#"+x.dataset.herr).hidden=!act; });
    if(b.dataset.herr==="herrDelta") dlCargar();
    if(b.dataset.herr==="herrRot") rotIniciar();
    if(b.dataset.herr==="herrCal") privAbrir("herrCal","hmIniciar");
    if(b.dataset.herr==="herrMov") privAbrir("herrMov","movIniciar");
    if(b.dataset.herr==="herrPob") privAbrir("herrPob","pobIniciar");
  }));
})();

/* ================= Herramientas · Cilindro que rota (fluido en movimiento de cuerpo rígido) =================
   Superficie libre z(r) = z₀ + ω²r²/2g (perpendicular a g_ef = g − a, con a = −ω²r). z₀ sale de conservar el volumen:
   sin derrame z₀ = h₀ − ω²R²/4g; con derrame (el borde llega a H) z₀ = H − ω²R²/2g. */
const ROT = {p:null, w:0, phi:0, f:0, raf:null, ult:0, acum:0, cargado:false, part:null};
const ROT_FR = 130, ROT_HOLD = 20;

function rotParams(){
  const n=id=>geoNum($(id).value), R=n("#rotR"), H=n("#rotH"), h0=n("#roth0"), rho=n("#rotRho"), g=n("#rotG");
  if(![R,H,h0,rho,g].every(Number.isFinite) || R<=0 || H<=0 || h0<=0 || rho<=0 || g<=0){ $("#rotErr").textContent="Todos los datos deben ser números positivos."; return null; }
  if(h0>=H){ $("#rotErr").textContent="El nivel inicial h₀ debe ser menor que la altura H."; return null; }
  $("#rotErr").textContent="";
  const wSpill=Math.sqrt(4*g*(H-h0))/R, wDry=2*Math.sqrt(g*h0)/R, spills=wDry>wSpill+1e-9, wBottom=spills?Math.sqrt(2*g*H)/R:wDry;
  return {R,H,h0,rho,g,wSpill,wDry,spills,wBottom,wMax:wBottom};
}
const rotZ0=(P,w)=> (!P.spills||w<=P.wSpill) ? Math.max(P.h0-w*w*P.R*P.R/(4*P.g),0) : Math.max(P.H-w*w*P.R*P.R/(2*P.g),0);
const rotZs=(P,r,w)=> rotZ0(P,w)+w*w*r*r/(2*P.g);

function rotReiniciar(){
  const P=ROT.p=rotParams(); if(!P) return;
  let a=3; const rnd=()=>{ a|=0; a=a+0x6D2B79F5|0; let t=Math.imul(a^a>>>15,1|a); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; };
  ROT.part=Array.from({length:38},()=>({r:P.R*0.95*Math.sqrt(rnd()), th:rnd()*6.2832, fr:0.1+0.8*rnd()}));
  ROT.f=0; ROT.phi=0; ROT.w=0; $("#rotW").max=P.wMax; $("#rotW").step=P.wMax/300; $("#rotW").value=0;
  const rpm=w=>(w*60/6.2832).toFixed(1);
  $("#rotCrit").innerHTML=`<b>Velocidades críticas.</b> ${P.spills?`Derrame (el líquido llega al borde): ω = <b>${P.wSpill.toFixed(2)} rad/s</b> (${rpm(P.wSpill)} rpm). `:"Con estos datos el vértice toca el fondo antes de que haya derrame. "}`+
    `Vértice en el fondo: ω = <b>${P.wBottom.toFixed(2)} rad/s</b> (${rpm(P.wBottom)} rpm).`;
  rotDibujar();
}

/* ---- utilidades de dibujo ---- */
function rotNice(v){ const e=Math.pow(10,Math.floor(Math.log10(v))), f=v/e; return (f<1.5?1:f<3.5?2:f<7.5?5:10)*e; }
function rotEjes(c,x,y,w,h,x0,x1,y0,y1,xl,yl,tit){
  const X=v=>x+(v-x0)/(x1-x0)*w, Y=v=>y+h-(v-y0)/(y1-y0)*h;
  c.save(); c.strokeStyle="#E3E9DD"; c.lineWidth=1; c.fillStyle="#5C6B60"; c.font='10px "IBM Plex Mono",monospace';
  const sx=rotNice((x1-x0)/5), sy=rotNice((y1-y0)/4); c.textAlign="center"; c.textBaseline="top";
  for(let v=Math.ceil(x0/sx)*sx; v<=x1+1e-9; v+=sx){ c.beginPath(); c.moveTo(X(v),y); c.lineTo(X(v),y+h); c.stroke(); c.fillText(+v.toFixed(3),X(v),y+h+3); }
  c.textAlign="right"; c.textBaseline="middle";
  for(let v=Math.ceil(y0/sy)*sy; v<=y1+1e-9; v+=sy){ c.beginPath(); c.moveTo(x,Y(v)); c.lineTo(x+w,Y(v)); c.stroke(); c.fillText(+v.toFixed(3),x-4,Y(v)); }
  c.strokeStyle="#5C6B60"; c.strokeRect(x,y,w,h);
  c.fillStyle="#1E2A24"; c.font='600 11px "Archivo",sans-serif'; c.textAlign="center"; c.textBaseline="bottom"; c.fillText(tit,x+w/2,y-4);
  c.font='10px "Archivo",sans-serif'; c.textBaseline="top"; c.fillText(xl,x+w/2,y+h+15);
  c.save(); c.translate(x-34,y+h/2); c.rotate(-Math.PI/2); c.textBaseline="bottom"; c.fillText(yl,0,0); c.restore();
  c.restore(); return {X,Y};
}
function rotFlecha(c,x0,y0,x1,y1,col,lw){
  const a=Math.atan2(y1-y0,x1-x0), L=Math.hypot(x1-x0,y1-y0), hl=Math.min(9,L*0.45);
  c.strokeStyle=col; c.fillStyle=col; c.lineWidth=lw||2; c.beginPath(); c.moveTo(x0,y0); c.lineTo(x1,y1); c.stroke();
  c.beginPath(); c.moveTo(x1,y1); c.lineTo(x1-hl*Math.cos(a-0.4),y1-hl*Math.sin(a-0.4)); c.lineTo(x1-hl*Math.cos(a+0.4),y1-hl*Math.sin(a+0.4)); c.closePath(); c.fill();
}
function rotLienzo(cv,W,H){ const d=window.devicePixelRatio||1; if(cv.width!==Math.round(W*d)){ cv.width=Math.round(W*d); cv.height=Math.round(H*d); }
  const c=cv.getContext("2d"); c.setTransform(d,0,0,d,0,0); c.clearRect(0,0,W,H); return c; }

function rotDibujar(){
  const P=ROT.p; if(!P) return;
  const w=ROT.w, z0=rotZ0(P,w), zEdge=z0+w*w*P.R*P.R/(2*P.g), est = w>=P.wMax-1e-6 ? "El vértice toca el fondo" : (P.spills&&w>P.wSpill ? "Superficie en el borde: DERRAME" : "Sin derrame");
  // ===== corte del cilindro =====
  const W1=480, H1=560, c=rotLienzo($("#rotCil"),W1,H1), mx=0.06, mz=[0.03,0.07];
  const s=Math.min((W1-20)/(2*P.R+2*mx), (H1-150)/(P.H+mz[0]+mz[1])), ox=W1/2, oz=H1-100-mz[0]*s;
  const X=x=>ox+x*s, Z=z=>oz-z*s;
  c.fillStyle="#4aa8e8"; c.globalAlpha=.55; c.beginPath(); c.moveTo(X(-P.R),Z(0)); c.lineTo(X(P.R),Z(0));
  for(let i=100;i>=0;i--){ const x=-P.R+2*P.R*i/100; c.lineTo(X(x),Z(Math.min(rotZs(P,x,w),P.H))); } c.closePath(); c.fill(); c.globalAlpha=1;
  c.strokeStyle="#0b5fa5"; c.lineWidth=2.5; c.beginPath();
  for(let i=0;i<=100;i++){ const x=-P.R+2*P.R*i/100, zz=Z(Math.min(rotZs(P,x,w),P.H)); i?c.lineTo(X(x),zz):c.moveTo(X(x),zz); } c.stroke();
  c.strokeStyle="#1E2A24"; c.lineWidth=3; c.beginPath(); c.moveTo(X(-P.R),Z(P.H)); c.lineTo(X(-P.R),Z(0)); c.lineTo(X(P.R),Z(0)); c.lineTo(X(P.R),Z(P.H)); c.stroke();
  c.strokeStyle="#8a968e"; c.lineWidth=1; c.setLineDash([5,4]); c.beginPath(); c.moveTo(X(0),Z(0)); c.lineTo(X(0),Z(P.H)); c.stroke(); c.setLineDash([]);
  c.fillStyle="#8a968e"; c.font='9px "IBM Plex Mono",monospace'; c.textAlign="left"; c.fillText("eje",X(0)+3,Z(P.H)-3);
  const kA=0.10/(Math.max(P.wMax,1e-9)**2*P.R);
  for(const q of ROT.part){ const px=q.r*Math.cos(q.th+ROT.phi), pz=q.fr*rotZs(P,q.r,w);
    rotFlecha(c,X(px),Z(pz),X(px)+kA*(-w*w*px)*s,Z(pz),"#d62728",1.4);
    c.fillStyle="#08306b"; c.beginPath(); c.arc(X(px),Z(pz),2.8,0,6.2832); c.fill(); }
  // gravedad efectiva en un punto de la superficie y su perpendicular (tangente)
  const x0=0.72*P.R, zs0=rotZs(P,x0,w), n=Math.hypot(w*w*x0,P.g), dx=w*w*x0/n*0.11, dz=-P.g/n*0.11;
  rotFlecha(c,X(x0),Z(zs0),X(x0+dx),Z(zs0+dz),"#2ca02c",2.5);
  c.fillStyle="#2ca02c"; c.font='600 11px "Archivo",sans-serif'; c.textAlign="center"; c.fillText("g_ef = g − a",X(x0+dx),Z(zs0+dz)+14);
  const sl=w*w*x0/P.g, tl=0.045/Math.hypot(1,sl); c.setLineDash([2,3]); c.beginPath(); c.moveTo(X(x0-tl),Z(zs0-sl*tl)); c.lineTo(X(x0+tl),Z(zs0+sl*tl)); c.stroke(); c.setLineDash([]);
  c.fillStyle="#1E2A24"; c.font='600 11px "Archivo",sans-serif'; c.textAlign="center"; c.fillText("Corte del cilindro: partículas (azul), a = −ω²r (rojo)",W1/2,16);
  const rpm=w*60/6.2832, aB=w*w*P.R;
  const info=[`ω = ${w.toFixed(2)} rad/s  (${rpm.toFixed(1)} rpm)`,`a_borde = ω²R = ${aB.toFixed(1)} m/s²  (${(aB/P.g).toFixed(1)} g)`,`z_vértice = ${z0.toFixed(3)} m    z_borde = ${Math.min(zEdge,P.H).toFixed(3)} m`,est];
  c.fillStyle="#fffe"; c.strokeStyle="#8a968e"; c.lineWidth=1; c.beginPath(); c.roundRect?c.roundRect(40,H1-88,W1-80,76,6):c.rect(40,H1-88,W1-80,76); c.fill(); c.stroke();
  c.fillStyle="#1E2A24"; c.font='11px "IBM Plex Mono",monospace'; info.forEach((t,i)=>c.fillText(t,W1/2,H1-70+i*17));
  // ===== gráficos =====
  const W2=560, H2=560, g=rotLienzo($("#rotGraf"),W2,H2), px0=56, pw=W2-px0-14, ph=118, r=[];
  for(let i=0;i<=200;i++) r.push(P.R*i/200);
  let A=rotEjes(g,px0,28,pw,ph,0,P.R,0,P.H*1.05,"r [m]","z [m]","Superficie libre  z = z₀ + ω²r²/2g");
  const linea=(Ax,f,col,lw,dash)=>{ g.strokeStyle=col; g.lineWidth=lw; g.setLineDash(dash||[]); g.beginPath(); r.forEach((v,i)=>{ i?g.lineTo(Ax.X(v),Ax.Y(f(v))):g.moveTo(Ax.X(v),Ax.Y(f(v))); }); g.stroke(); g.setLineDash([]); };
  for(let k=1;k<=5;k++){ const wv=P.wMax*k/6; linea(A,v=>Math.min(rotZs(P,v,wv),P.H),"#c9d0cc",1); }
  linea(A,v=>Math.min(rotZs(P,v,w),P.H),"#0b5fa5",2.5); g.strokeStyle="#1E2A24"; g.setLineDash([2,3]); g.beginPath(); g.moveTo(A.X(0),A.Y(P.H)); g.lineTo(A.X(P.R),A.Y(P.H)); g.stroke(); g.setLineDash([]);
  // alturas vs ω
  const ws=Array.from({length:201},(_,i)=>P.wMax*i/200), y2=28+ph+62;
  const B=rotEjes(g,px0,y2,pw,ph,0,P.wMax*1.02,0,P.H*1.05,"ω [rad/s]","altura [m]","Alturas del líquido vs ω");
  const curva=(f,col)=>{ g.strokeStyle=col; g.lineWidth=2; g.beginPath(); ws.forEach((v,i)=>{ i?g.lineTo(B.X(v),B.Y(f(v))):g.moveTo(B.X(v),B.Y(f(v))); }); g.stroke(); };
  curva(v=>rotZ0(P,v),"#d62728"); curva(v=>Math.min(rotZ0(P,v)+v*v*P.R*P.R/(2*P.g),P.H),"#1f77b4");
  g.setLineDash([4,3]); g.strokeStyle="#8a968e"; g.lineWidth=1; g.fillStyle="#5C6B60"; g.font='9px "IBM Plex Mono",monospace'; g.textAlign="right";
  if(P.spills){ g.beginPath(); g.moveTo(B.X(P.wSpill),y2); g.lineTo(B.X(P.wSpill),y2+ph); g.stroke(); g.textAlign="left"; g.fillText("ω derrame "+P.wSpill.toFixed(1),B.X(P.wSpill)+3,y2+12); }
  g.beginPath(); g.moveTo(B.X(P.wBottom),y2); g.lineTo(B.X(P.wBottom),y2+ph); g.stroke(); g.textAlign="right"; g.fillText("ω fondo "+P.wBottom.toFixed(1),B.X(P.wBottom)-3,y2+ph-6); g.setLineDash([]);
  g.fillStyle="#d62728"; g.beginPath(); g.arc(B.X(w),B.Y(z0),4,0,6.2832); g.fill(); g.fillStyle="#1f77b4"; g.beginPath(); g.arc(B.X(w),B.Y(Math.min(zEdge,P.H)),4,0,6.2832); g.fill();
  g.font='10px "Archivo",sans-serif'; g.textAlign="left"; g.fillStyle="#d62728"; g.fillText("— vértice (r=0)",px0+6,y2+14); g.fillStyle="#1f77b4"; g.fillText("— borde (r=R)",px0+6,y2+27);
  // presión en el fondo
  const y3=y2+ph+62, pmax=P.rho*P.g*Math.max(...ws.map(v=>rotZ0(P,v)+v*v*P.R*P.R/(2*P.g)))/1000*1.1;
  const C=rotEjes(g,px0,y3,pw,ph,0,P.R,0,pmax,"r [m]","p_fondo [kPa]","Presión manométrica en el fondo  p = ρ g z_s(r)");
  linea(C,v=>P.rho*P.g*Math.min(rotZs(P,v,P.wMax),10)/1000,"#c9d0cc",1); linea(C,v=>P.rho*P.g*P.h0/1000,"#c9d0cc",1,[4,3]);
  linea(C,v=>P.rho*P.g*rotZs(P,v,w)/1000,"#9467bd",2.5);
  g.font='10px "Archivo",sans-serif'; g.textAlign="left"; g.fillStyle="#9467bd"; g.fillText("— actual",px0+6,y3+14); g.fillStyle="#8a968e"; g.fillText("— ω máx.   - - ω = 0",px0+6,y3+27);
  $("#rotWTxt").textContent=`${w.toFixed(2)} rad/s · ${rpm.toFixed(0)} rpm`;
}

function rotPaso(){
  const P=ROT.p; if(!P) return;
  if($("#rotAuto").checked){ ROT.f=(ROT.f+1)%(ROT_FR+ROT_HOLD); ROT.w=ROT.f<ROT_FR ? P.wMax*ROT.f/(ROT_FR-1) : P.wMax; $("#rotW").value=ROT.w; }
  else ROT.w=Math.min(P.wMax,Math.max(0,parseFloat($("#rotW").value)||0));
  ROT.phi+=0.05+0.035*ROT.w; rotDibujar();
}
function rotBucle(t){
  if($("#herrRot").hidden){ ROT.raf=null; return; }
  if(ROT.play){ ROT.acum+=t-ROT.ult; if(ROT.acum>=50){ ROT.acum%=50; rotPaso(); } }
  ROT.ult=t; ROT.raf=requestAnimationFrame(rotBucle);
}
function rotIniciar(){
  if(!ROT.cargado){
    ROT.cargado=true; ROT.play=true;
    for(const id of ["#rotR","#rotH","#roth0","#rotRho","#rotG"]) $(id).addEventListener("input",rotReiniciar);
    $("#rotPlay").addEventListener("click",()=>{ ROT.play=!ROT.play; $("#rotPlay").textContent=ROT.play?"⏸":"▶"; });
    $("#rotAuto").addEventListener("change",()=>{ if(!$("#rotAuto").checked) ROT.play=true, $("#rotPlay").textContent="⏸"; });
    $("#rotW").addEventListener("input",()=>{ if($("#rotAuto").checked){ $("#rotAuto").checked=false; } ROT.w=parseFloat($("#rotW").value)||0; rotDibujar(); });
    rotReiniciar();
  }
  if(!ROT.raf){ ROT.ult=performance.now(); ROT.raf=requestAnimationFrame(rotBucle); }
}

/* PRESENTACION:JS:ini */
(function(){
/* ================= Utilidades ================= */
const $ = s => document.querySelector(s);
const prFr = (a,b)=>`<span class="fr"><i>${a}</i><i>${b}</i></span>`;
const fmt = (x,d=0)=>x.toFixed(d).replace(".",",");
const esEstrecho = ()=>matchMedia("(max-width:820px)").matches;
const sinMov = ()=>matchMedia("(prefers-reduced-motion: reduce)").matches;
const REF_APA = 'White, F. M. (2004). <i>Mecánica de fluidos</i> (5.ª ed.). McGraw-Hill Interamericana.';
const FECHA = "30/10/2026";

/* ================= Figura SVG del Ejemplo 2.14 =================
   Tubo en U (R = 10 in, fondo a 30 in bajo B), nivel del líquido en B,
   paraboloide imaginario con vértice a h = Ω²R²/2g bajo B. */
let FIG_N = 0;
function presFig(rpm, zmax=74){
  const id = ++FIG_N, mf = "pf"+id, me = "pe"+id;   // ids únicos: así los marcadores funcionan aunque haya dos figuras en el DOM
  const Rin=10, prof=30, Wr=rpm*Math.PI/30, Rf=10/12, g=32.2, zv=-(Wr*Wr*Rf*Rf/(2*g))*12;
  const sc=6.2, ox=190, oy=12*sc+22, Wd=380, Ht=(12+zmax)*sc+44, X=x=>ox+x*sc, Z=z=>oy-z*sc, c="#1E2A24";
  const par=[]; for(let i=0;i<=60;i++){ const r=-Rin+2*Rin*i/60; par.push(`${X(r).toFixed(1)},${Z(zv*(1-(r/Rin)**2)).toFixed(1)}`); }
  const flecha=(x1,y1,x2,y2)=>`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${c}" stroke-width="1.3" marker-start="url(#${mf})" marker-end="url(#${mf})"/>`;
  const ff = `font-family="Helvetica Neue, Helvetica, Arial, sans-serif"`;
  return `<svg class="pres-fig" viewBox="0 0 ${Wd} ${Ht.toFixed(0)}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Tubo en U con mercurio que gira a ${Math.round(rpm)} rpm">
  <defs><marker id="${mf}" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${c}"/></marker>
        <marker id="${me}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="${c}"/></marker></defs>
  <path d="M${X(-Rin)},${Z(10)} L${X(-Rin)},${Z(-prof)} L${X(Rin)},${Z(-prof)} L${X(Rin)},${Z(10)}" fill="none" stroke="${c}" stroke-width="${3*sc}" stroke-linejoin="miter"/>
  <path d="M${X(-Rin)},${Z(10)} L${X(-Rin)},${Z(-prof)} L${X(Rin)},${Z(-prof)} L${X(Rin)},${Z(10)}" fill="none" stroke="#FAFBF7" stroke-width="${2*sc}" stroke-linejoin="miter"/>
  <path d="M${X(-Rin)},${Z(0)} L${X(-Rin)},${Z(-prof)} L${X(Rin)},${Z(-prof)} L${X(Rin)},${Z(0)}" fill="none" stroke="#8fa3b8" stroke-width="${2*sc}" stroke-linejoin="miter"/>
  <line x1="${X(0)}" y1="${Z(12)}" x2="${X(0)}" y2="${Z(-(zmax-2))}" stroke="#5C6B60" stroke-width="1.2" stroke-dasharray="10 3 2 3"/>
  <line x1="${X(-Rin-6)}" y1="${Z(0)}" x2="${X(Rin+6)}" y2="${Z(0)}" stroke="#2B5DA8" stroke-width="1.4" stroke-dasharray="6 4"/>
  <polyline points="${par.join(" ")}" fill="none" stroke="#C24438" stroke-width="2.2" stroke-dasharray="7 4"/>
  <line x1="${X(0)}" y1="${Z(0)}" x2="${X(Rin+12)}" y2="${Z(0)}" stroke="${c}" stroke-width="1.3" marker-end="url(#${me})"/><text x="${X(Rin+12)}" y="${Z(0)-6}" font-size="13" font-style="normal" ${ff} fill="${c}">r</text>
  <line x1="${X(0)}" y1="${Z(0)}" x2="${X(0)}" y2="${Z(12)}" stroke="${c}" stroke-width="1.3" marker-end="url(#${me})"/><text x="${X(0)+6}" y="${Z(12)+8}" font-size="13" font-style="normal" ${ff} fill="${c}">z</text>
  <text x="${X(0)-14}" y="${Z(0)+14}" font-size="12" font-style="normal" ${ff} fill="${c}">O</text>
  ${flecha(X(0),Z(8),X(Rin),Z(8))}<text x="${X(Rin/2)}" y="${Z(8)-5}" font-size="12" text-anchor="middle" ${ff} fill="${c}">R = 10 in</text>
  ${flecha(X(-Rin-9),Z(0),X(-Rin-9),Z(-prof))}<text x="${X(-Rin-9)-6}" y="${Z(-prof/2)}" font-size="12" text-anchor="end" ${ff} fill="${c}">30 in</text>
  <circle cx="${X(Rin)}" cy="${Z(0)}" r="4.5" fill="${c}"/><text x="${X(Rin)+9}" y="${Z(0)-7}" font-size="15" font-weight="700" ${ff} fill="${c}">B</text>
  <circle cx="${X(0)}" cy="${Z(-prof)}" r="4.5" fill="${c}"/><text x="${X(0)+9}" y="${Z(-prof)-7}" font-size="15" font-weight="700" ${ff} fill="${c}">A</text>
  ${rpm>0?`<circle cx="${X(0)}" cy="${Z(zv)}" r="3.5" fill="#C24438"/><text x="${X(0)+8}" y="${Z(zv)+14}" font-size="11" ${ff} fill="#C24438">vértice</text>
  ${flecha(X(Rin+9),Z(0),X(Rin+9),Z(zv))}<text x="${X(Rin+9)+6}" y="${Z(zv/2)}" font-size="12" ${ff} fill="#C24438">h = ${(-zv).toFixed(0)} in</text>`:""}
  <path d="M${X(-4.5)},${Z(-15)} A${4.5*sc},${1.7*sc} 0 0 1 ${X(4.5)},${Z(-15)}" fill="none" stroke="${c}" stroke-width="2" marker-end="url(#${me})"/>
  <path d="M${X(4.5)},${Z(-15)} A${4.5*sc},${1.7*sc} 0 0 1 ${X(-4.5)},${Z(-15)}" fill="none" stroke="${c}" stroke-width="2" marker-end="url(#${me})"/>
  <text x="${X(6.5)}" y="${Z(-15)+4}" font-size="16" font-style="normal" ${ff} fill="${c}">Ω</text>
  <text x="${X(-Rin-15)}" y="${Z(-(zmax-(zmax>60?12:12)))}" font-size="11" fill="#C24438" ${ff}>superficie libre imaginaria</text></svg>`;
}

/* ================= Visor 3D (Three.js) ================= */
let ROT3D = null, THREE_P = null;
function cargarThree(){
  if(!THREE_P){
    THREE_P = Promise.all([import("three"), import("three/addons/controls/OrbitControls.js")])
      .then(([T,O])=>({THREE:T, OrbitControls:O.OrbitControls}))
      .catch(e=>{ THREE_P = null; throw e; });
  }
  return THREE_P;
}
const rot3d = ()=> (ROT3D && ROT3D.cont.isConnected) ? ROT3D : null;

function respaldo3d(cont, msg){
  const sl = document.getElementById("presRpm");
  const rpm = sl ? +sl.value : 180;
  cont.innerHTML = `<div class="r3d-fb"><div class="r3d-fb-fig">${presFig(rpm)}</div><p class="r3d-err" role="status">${msg}</p></div>`;
}

async function iniciarRot3D(){
  const cont = document.getElementById("presFigSim3d");
  if(!cont || cont.dataset.listo) return;
  cont.dataset.listo = "1";

  const tactil = matchMedia("(pointer:coarse)").matches;
  cont.innerHTML = `<div class="r3d" role="img" aria-label="Modelo 3D interactivo del líquido en rotación"><canvas></canvas><span class="r3d-hint">${tactil ? "Desliza para girar · pellizca para acercar" : "Arrastra para girar · rueda para acercar"}</span><button type="button" class="r3d-reset" aria-label="Restablecer la vista 3D">⟲ Vista</button></div>`;
  const wrap = cont.querySelector(".r3d");
  const canvas = wrap.querySelector("canvas");

  let mods;
  try{ mods = await cargarThree(); }
  catch(e){
    if(cont.isConnected) respaldo3d(cont, "No se pudo cargar el visor 3D (necesita conexión a internet). Se muestra el esquema 2D.");
    return;
  }
  if(!wrap.isConnected) return;               // el usuario ya cambió de diapositiva
  const { THREE, OrbitControls } = mods;

  let renderer;
  try{ renderer = new THREE.WebGLRenderer({ canvas, antialias:true }); }
  catch(e){ respaldo3d(cont, "Tu navegador no pudo iniciar WebGL. Se muestra el esquema 2D."); return; }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

  const R = 10, G = 386.4, H_TUBE = 42;
  const sl = document.getElementById("presRpm");
  let OMEGA = (sl ? +sl.value : 180) * Math.PI / 30;
  const GIRO = sinMov() ? 0 : 0.16;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf4f7f1);

  const camera = new THREE.PerspectiveCamera(42, 1, 0.5, 2000);
  const VISTA = { pos:[72,52,92], tgt:[0,2,0] };
  camera.position.set(...VISTA.pos);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(...VISTA.tgt);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 34;
  controls.maxDistance = 260;
  controls.enablePan = false;
  controls.maxPolarAngle = Math.PI * 0.92;
  controls.update();
  // En pantallas táctiles se deja pasar el desplazamiento vertical para no "atrapar" el scroll de la página
  renderer.domElement.style.touchAction = tactil ? "pan-y" : "none";
  wrap.querySelector(".r3d-reset").addEventListener("click", ()=>{
    camera.position.set(...VISTA.pos); controls.target.set(...VISTA.tgt); controls.update();
  });

  scene.add(new THREE.AmbientLight(0xffffff, 0.65));
  const key = new THREE.DirectionalLight(0xffffff, 1.15); key.position.set(40, 90, 50); scene.add(key);
  const fill = new THREE.DirectionalLight(0x9fc2ff, 0.35); fill.position.set(-50, 20, -40); scene.add(fill);

  const tubo = new THREE.Mesh(
    new THREE.CylinderGeometry(R, R, H_TUBE, 72, 1, true),
    new THREE.MeshPhysicalMaterial({ color:0x8aa89a, metalness:0, roughness:0.28, transparent:true, opacity:0.18, side:THREE.DoubleSide, depthWrite:false })
  );
  tubo.position.y = H_TUBE / 2;
  tubo.renderOrder = 1;
  scene.add(tubo);

  const rimMat = new THREE.LineBasicMaterial({ color:0x6f8a7d, transparent:true, opacity:0.55 });
  for(const yy of [0, H_TUBE]){
    const pts = [];
    for(let i = 0; i <= 72; i++){
      const a = i / 72 * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a)*R, yy, Math.sin(a)*R));
    }
    scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), rimMat));
  }

  const eje = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0,-52,0), new THREE.Vector3(0,H_TUBE+6,0)]),
    new THREE.LineDashedMaterial({ color:0x8a968e, dashSize:2.2, gapSize:1.4 })
  );
  eje.computeLineDistances();
  scene.add(eje);
  const cono = new THREE.Mesh(new THREE.ConeGeometry(1.5, 4.2, 18), new THREE.MeshBasicMaterial({ color:0xB3372E }));
  cono.position.y = H_TUBE + 8;
  scene.add(cono);

  function etiqueta(txt, color){
    const c = document.createElement("canvas"); c.width = 128; c.height = 64;
    const g = c.getContext("2d");
    g.font = "700 46px 'Helvetica Neue', Helvetica, Arial, sans-serif";
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillStyle = color; g.fillText(txt, 64, 34);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace; tex.minFilter = THREE.LinearFilter;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map:tex, transparent:true, depthTest:false, depthWrite:false }));
    s.scale.set(7, 3.5, 1);
    return s;
  }
  const puntoA = new THREE.Mesh(new THREE.SphereGeometry(0.85, 16, 12), new THREE.MeshBasicMaterial({ color:0x1E2A24 }));
  puntoA.position.set(0, 0, 0); scene.add(puntoA);
  const labA = etiqueta("A", "#1E2A24"); labA.position.set(2.8, 1.4, 0); scene.add(labA);
  const puntoB = new THREE.Mesh(new THREE.SphereGeometry(0.85, 16, 12), new THREE.MeshBasicMaterial({ color:0x2B5DA8 }));
  puntoB.position.set(R, 30, 0); scene.add(puntoB);
  const labB = etiqueta("B", "#2B5DA8"); labB.position.set(R + 3.6, 31.8, 0); scene.add(labB);

  const surfMat = new THREE.MeshPhysicalMaterial({
    color:0x1f8fd8, metalness:0.05, roughness:0.18,
    transparent:true, opacity:0.80, side:THREE.DoubleSide,
    clearcoat:1.0, clearcoatRoughness:0.25
  });
  let surf = null;
  const zSurf = (r, om) => 30 - om*om*R*R/(2*G) + om*om*r*r/(2*G);
  function construirSuperficie(om){
    if(surf){ scene.remove(surf); surf.geometry.dispose(); }
    const N = 72, M = 48, pts = [];
    for(let i = 0; i <= M; i++){
      const r = R * i / M;
      pts.push(new THREE.Vector2(r, zSurf(r, om)));
    }
    surf = new THREE.Mesh(new THREE.LatheGeometry(pts, N), surfMat);
    surf.renderOrder = 2;
    scene.add(surf);
  }

  const partGeo = new THREE.SphereGeometry(0.42, 10, 8);
  const partMat = new THREE.MeshBasicMaterial({ color:0x08306b });
  const particulas = [];
  for(let i = 0; i < 28; i++){
    const m = new THREE.Mesh(partGeo, partMat);
    m.renderOrder = 3;
    scene.add(m);
    particulas.push({ m, r: R*(0.18 + 0.78*Math.random()), th: Math.random()*Math.PI*2 });
  }

  function medir(){
    const w = wrap.clientWidth || 400, h = wrap.clientHeight || 260;
    if(w < 2 || h < 2) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(medir);
  ro.observe(wrap);
  medir();

  let parado = false;
  function detener(){
    if(parado) return; parado = true;
    ro.disconnect();
    try{ controls.dispose(); }catch(_){}
    scene.traverse(o=>{
      if(o.geometry) o.geometry.dispose();
      if(o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m=>{ if(m.map) m.map.dispose(); m.dispose(); });
    });
    renderer.dispose();
    try{ renderer.forceContextLoss(); }catch(_){}   // libera el contexto WebGL (los navegadores limitan cuántos pueden coexistir)
    if(ROT3D && ROT3D.cont === cont) ROT3D = null;
  }

  let ultimo = performance.now();
  function bucle(t){
    if(!canvas.isConnected){ detener(); return; }
    const dt = Math.min(0.06, (t - ultimo)/1000); ultimo = t;
    controls.update();
    for(const p of particulas){
      p.th += OMEGA * dt * GIRO;
      const r = Math.min(p.r, R*0.995);
      p.m.position.set(Math.cos(p.th)*r, zSurf(r, OMEGA) - 0.2, Math.sin(p.th)*r);
    }
    renderer.render(scene, camera);
    requestAnimationFrame(bucle);
  }

  ROT3D = { cont, setOmega(om){ OMEGA = Math.max(0, om); construirSuperficie(OMEGA); } };
  construirSuperficie(OMEGA);
  requestAnimationFrame(bucle);
}


/* ================= Gráfico de barras de presiones ================= */
const PMAX = 4600;   // lbf/ft² (escala común para comparar)
function barrasP(titulo, filas, marca){
  return `<figure class="pres-barras" role="img" aria-label="${titulo}">
    <figcaption>${titulo}</figcaption>
    ${filas.map(f=>`<div class="bar-fila">
      <span class="bar-et">${f.et}</span>
      <span class="bar-pista">${marca && !f.sinMarca ? `<i class="bar-marca" style="left:${(marca/PMAX*100).toFixed(2)}%"></i>` : ""}<i class="bar-barra ${f.cl}" ${f.k?`data-k="${f.k}"`:""} style="width:${(f.v/PMAX*100).toFixed(2)}%"></i></span>
      <b class="bar-val" ${f.k?`data-k="${f.k}"`:""}>${f.txt}</b>
    </div>`).join("")}
    ${marca ? `<div class="bar-leyenda"><i></i><span>p<sub>atm</sub> = ${marca} lbf/ft²</span></div>` : ""}
  </figure>`;
}

/* ================= Ilustración de la portada ================= */
function ilusPortada(){
  const c="#111", v="#147A46", lin="#D2CFC3";
  const anillos=[190,160,130,100,70].map(r=>`<ellipse cx="200" cy="262" rx="${r}" ry="${(r*.26).toFixed(1)}" fill="none" stroke="${lin}" stroke-width="1.2"/>`).join("");
  return `<svg viewBox="0 0 400 380" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Ilustración de un tubo en U con mercurio que gira, con la superficie libre parabólica">
  <defs>
    <linearGradient id="ilHg" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8FA3B5"/><stop offset=".45" stop-color="#DCE5EC"/><stop offset="1" stop-color="#7F95A8"/></linearGradient>
    <marker id="ilFl" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="${c}"/></marker>
    <clipPath id="ilCanal"><path d="M96 30 H124 V246 H276 V30 H304 V274 H96 Z"/></clipPath>
  </defs>
  ${anillos}
  <line x1="200" y1="14" x2="200" y2="372" stroke="#5E5E58" stroke-width="1.3" stroke-dasharray="10 3 2 3"/>
  <path d="M96 30 H124 V246 H276 V30 H304 V274 H96 Z" fill="#fff" stroke="${c}" stroke-width="2.6" stroke-linejoin="round"/>
  <g clip-path="url(#ilCanal)"><rect x="90" y="110" width="220" height="170" fill="url(#ilHg)"/></g>
  <path d="M96 30 H124 V246 H276 V30 H304 V274 H96 Z" fill="none" stroke="${c}" stroke-width="2.6" stroke-linejoin="round"/>
  <line x1="78" y1="110" x2="322" y2="110" stroke="#2B5DA8" stroke-width="1.6" stroke-dasharray="6 4"/>
  <path d="M110 110 Q200 570 290 110" fill="none" stroke="${v}" stroke-width="3" stroke-dasharray="8 5" stroke-linecap="round"/>
  <circle cx="200" cy="340" r="4.5" fill="${v}"/>
  <text x="212" y="344" font-family="Helvetica Neue, Helvetica, Arial, sans-serif" font-size="13" font-weight="700" fill="${v}">vértice</text>
  <circle cx="200" cy="260" r="6" fill="${c}"/>
  <text x="212" y="256" font-family="Helvetica Neue, Helvetica, Arial, sans-serif" font-size="20" font-weight="700" fill="${c}">A</text>
  <circle cx="290" cy="110" r="6" fill="${c}"/>
  <text x="312" y="104" font-family="Helvetica Neue, Helvetica, Arial, sans-serif" font-size="20" font-weight="700" fill="${c}">B</text>
  <path d="M142 58 A58 15 0 0 1 258 58" fill="none" stroke="${c}" stroke-width="2.4" marker-end="url(#ilFl)"/>
  <text x="200" y="36" text-anchor="middle" font-family="Cambria Math, Cambria, Georgia, serif" font-style="normal" font-size="26" fill="${c}">Ω</text>
</svg>`;
}


/* ================= Filas de cálculo paso a paso ================= */
const calc = (n, txt, eq, cl="") => `<div class="calc ${cl}"><span class="n">${n}</span><p>${txt}</p><div class="pres-eq">${eq}</div></div>`;

/* ================= Curva p_A frente a la velocidad de giro ================= */
function curvaPA(){
  const RHO=26.3, R=10/12, P0=4231, XM=220, YM=4600;
  const W=420, H=300, L=58, B=44, T=18, Rr=16, pw=W-L-Rr, ph=H-B-T;
  const X=r=>L+r/XM*pw, Y=p=>T+ph*(1-p/YM);
  const pA=r=>P0-0.5*RHO*Math.pow(r*Math.PI/30*R,2);
  const pts=[]; for(let r=0;r<=206;r+=2) pts.push(`${X(r).toFixed(1)},${Y(Math.max(pA(r),0)).toFixed(1)}`);
  pts.push(`${X(205.65).toFixed(1)},${Y(0).toFixed(1)}`);
  const ff='font-family="Helvetica Neue, Helvetica, Arial, sans-serif"';
  const gy=[0,1000,2000,3000,4000].map(v=>`<line x1="${L}" y1="${Y(v)}" x2="${W-Rr}" y2="${Y(v)}" stroke="#E3E0D6" stroke-width="1"/><text x="${L-8}" y="${Y(v)+4}" font-size="11" text-anchor="end" fill="#5E5E58" ${ff}>${v}</text>`).join("");
  const gx=[0,50,100,150,200].map(v=>`<line x1="${X(v)}" y1="${T+ph}" x2="${X(v)}" y2="${T+ph+5}" stroke="#111"/><text x="${X(v)}" y="${T+ph+18}" font-size="11" text-anchor="middle" fill="#5E5E58" ${ff}>${v}</text>`).join("");
  return `<figure class="pres-barras" role="img" aria-label="Presión en A en función de las rpm">
  <figcaption>p<sub>A</sub> según la velocidad · lbf/ft²</figcaption>
  <svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;display:block">
    ${gy}${gx}
    <line x1="${L}" y1="${T+ph}" x2="${W-Rr}" y2="${T+ph}" stroke="#111" stroke-width="1.5"/>
    <line x1="${L}" y1="${T}" x2="${L}" y2="${T+ph}" stroke="#111" stroke-width="1.5"/>
    <line x1="${L}" y1="${Y(2116)}" x2="${W-Rr}" y2="${Y(2116)}" stroke="#B3372E" stroke-width="1.6" stroke-dasharray="6 4"/>
    <text x="${W-Rr-4}" y="${Y(2116)-6}" font-size="11" text-anchor="end" fill="#B3372E" ${ff}>p atm = 2116</text>
    <polyline points="${pts.join(" ")}" fill="none" stroke="#147A46" stroke-width="3" stroke-linejoin="round"/>
    <circle cx="${X(0)}" cy="${Y(P0)}" r="5" fill="#111"/><text x="${X(0)+14}" y="${Y(P0)-9}" font-size="12" font-weight="700" fill="#111" ${ff}>reposo · 4231</text>
    <circle cx="${X(180)}" cy="${Y(pA(180))}" r="6" fill="#147A46"/><text x="${X(180)-8}" y="${Y(pA(180))-12}" font-size="12" font-weight="700" text-anchor="end" fill="#0E4F2E" ${ff}>180 rpm · 986</text>
    <circle cx="${X(205.65)}" cy="${Y(0)}" r="6" fill="#B3372E"/><text x="${X(205.65)}" y="${Y(0)-12}" font-size="12" font-weight="700" text-anchor="end" fill="#B3372E" ${ff}>206 rpm · 0</text>
    <text x="${L+pw/2}" y="${H-6}" font-size="12" text-anchor="middle" fill="#5E5E58" ${ff}>velocidad de giro (rpm)</text>
  </svg>
</figure>`;
}

/* ================= Diapositivas ================= */
const PRES = {abierta:null, i:0, listo:false};

const PRES_LISTA = [{
  id:"e214", materia:"Mecánica de fluidos", titulo:"Ejemplo 2.14 · Tubo en U que rota",
  desc:"Presión en el punto A de un tubo en U con mercurio que gira a 180 rpm, con la Tabla 2.1 (p. 80) como fuente del dato y simulación 3D.",
  slides:[
  /* 1 · Portada */
  {t:"Portada", html:()=>`<div class="pres-slide pres-portada">
      <figure class="portada-ilus">${ilusPortada()}<figcaption>Figura E2.14</figcaption></figure>
      <div class="portada-txt">
        <p class="k">Mecánica de fluidos · White, cap. 2</p>
        <h1>Ejemplo 2.14</h1>
        <div class="enunciado-card">
          <span class="enunciado-et">Enunciado</span>
          <p>Un tubo en U con un radio de <b>10 in</b> y que contiene mercurio hasta una altura de <b>30 in</b>, gira alrededor de su centro a <b>180 rpm</b> hasta que el fluido alcanza el movimiento como sólido rígido. El diámetro del tubo se considera despreciable. La presión atmosférica es de <b>2116 lbf/ft²</b>. <b>Calcule la presión en el punto A</b> en las condiciones anteriores. Véase la Figura E2.14.</p>
        </div>
      </div>
      <p class="portada-ref"><span class="portada-fecha">${FECHA}</span> Referencia: ${REF_APA} Tabla 2.1, p. 80.</p>
    </div>`,
   nota:"Preséntate y lee el enunciado completo: un tubo en U con mercurio que gira a 180 rpm; hay que calcular la presión en A. Señala en la ilustración los puntos A y B y la superficie libre imaginaria (la parábola verde). Menciona la fuente (White, 2004) y que el dato del mercurio sale de la Tabla 2.1, p. 80."},

  /* 2 · Enunciado y esquema */
  {t:"Enunciado y esquema", sec:"Planteamiento", html:()=>`<div class="pres-slide">
      <h2><small>Enunciado y esquema</small><span>¿Qué se pide?</span></h2>
      <div class="cols-enunciado">
        <div class="col-enunciado-texto">
          <ul>
            <li>Tubo en U de <b>radio 10 in</b> con <b>mercurio</b> hasta una altura de <b>30 in</b>.</li>
            <li>Gira alrededor de su centro a <b>180 rpm</b> hasta que el fluido se mueve como sólido rígido.</li>
            <li>Diámetro del tubo despreciable; <b>p<sub>atm</sub> = 2116 lbf/ft²</b>.</li>
          </ul>
          <div class="puntos-clave">
            <div><b>A</b> centro del tramo horizontal, 30 in bajo el nivel inicial.</div>
            <div><b>B</b> extremo del brazo vertical, abierto a la atmósfera.</div>
          </div>
          <div class="pres-res-mini">Calcular p<sub>A</sub></div>
        </div>
        <figure class="col-enunciado-figura">
          ${presFig(180,54)}
          <figcaption>Línea azul: nivel de 30 in. Línea roja: <b>superficie libre imaginaria</b> (paraboloide) que pasa por B. Su vértice queda <b>por debajo de A</b>: por eso p<sub>A</sub> &lt; p<sub>atm</sub>.</figcaption>
        </figure>
      </div>
    </div>`,
   nota:"Lee el enunciado y ve señalando la figura: 10 in de radio, 30 in de profundidad, 180 rpm, mercurio y presión atmosférica. El tubo es delgado, así que el nivel en el brazo vertical se queda en B. La parábola roja no es superficie real: es la forma que tendría la superficie libre si el líquido pudiera acomodarse. Su vértice cae por debajo de A: esa es la razón física de que p_A < p_atm."},

  /* 3 · Ruta de solución */
  {t:"Ruta de solución", sec:"Planteamiento", html:()=>`<div class="pres-slide">
      <h2><small>Planteamiento</small><span>Ruta de solución en cuatro pasos</span></h2>
      <div class="ruta">
        <div class="paso">
          <span class="n">1</span><h3>Modelo</h3>
          <p>El mercurio gira como sólido rígido: la presión crece con la profundidad y con el radio.</p>
          <div class="f">p = C − ρgz + ½ρΩ²r²</div>
        </div>
        <div class="paso">
          <span class="n">2</span><h3>Datos</h3>
          <p>Unidades consistentes: Ω en rad/s, ρ en slug/ft³, longitudes en ft.</p>
          <div class="f">Ω = 18,85 rad/s</div>
        </div>
        <div class="paso">
          <span class="n">3</span><h3>Condición en B</h3>
          <p>B está abierto a la atmósfera: es el único punto de presión conocida y fija C.</p>
          <div class="f">p<sub>B</sub> = p<sub>atm</sub></div>
        </div>
        <div class="paso fin">
          <span class="n">4</span><h3>Presión en A</h3>
          <p>Se evalúa en el eje, r = 0 y z = −30 in, y se verifica con el paraboloide.</p>
          <div class="f">p<sub>A</sub> = 986 lbf/ft²</div>
        </div>
      </div>
      <div class="pres-nota-b info"><b>Idea clave:</b> basta un punto de presión conocida (B) para fijar toda la distribución de presiones del fluido.</div>
    </div>`,
   nota:"Antes de calcular, muestra el mapa de la solución: cuatro pasos. Insiste en que la única presión que conocemos de entrada es la de B, que está abierto a la atmósfera; con ella se fija la constante C y de ahí sale todo lo demás."},

  /* 4 · Modelo 1 */
  {t:"Modelo 1: ecuación del movimiento", sec:"Teoría", html:()=>`<div class="pres-slide">
      <h2><small>Modelo · 1 de 3</small><span>De Newton a las derivadas parciales</span></h2>
      <div class="calcs">
        ${calc(1,`Cada partícula describe una circunferencia de radio <i>r</i> con Ω constante: solo tiene <b>aceleración centrípeta</b>.`,`<b>a</b> = −Ω² r <b>e</b><sub>r</sub>`)}
        ${calc(2,`Ecuación del movimiento de un fluido sin esfuerzos cortantes (cuerpo rígido).`,`∇p = ρ(<b>g</b> − <b>a</b>)`)}
        ${calc(3,`La gravedad apunta hacia abajo, <b>g</b> = −g <b>k</b>. Se sustituye <b>g</b> y <b>a</b>.`,`∇p = ρ(−g <b>k</b> + Ω² r <b>e</b><sub>r</sub>)`)}
        ${calc(4,`Se separan las componentes. Por simetría no hay variación con θ.`,`${prFr("∂p","∂r")} = ρΩ²r, &nbsp; ${prFr("∂p","∂z")} = −ρg, &nbsp; ${prFr("∂p","∂θ")} = 0`,"res")}
      </div>
    </div>`,
   nota:"Empieza por la física: en rotación rígida las partículas no se mueven unas respecto de otras, así que no hay esfuerzos cortantes y solo importan la presión y la gravedad. La aceleración de cada partícula apunta al eje y vale Ω²r. Se sustituye en ∇p = ρ(g − a): el signo menos de a, que ya es negativo, da un término positivo Ω²r en la dirección radial. Al separar componentes quedan dos ecuaciones: la presión crece hacia afuera (rotación) y decrece hacia arriba (gravedad)."},

  /* 5 · Modelo 2 */
  {t:"Modelo 2: integración", sec:"Teoría", html:()=>`<div class="pres-slide">
      <h2><small>Modelo · 2 de 3</small><span>Integración: p(r, z)</span></h2>
      <div class="calcs">
        ${calc(1,`Se integra la ecuación radial respecto de <i>r</i>. En lugar de una constante va una función de <i>z</i>.`,`p = ½ρΩ²r² + f(z)`)}
        ${calc(2,`Se deriva ese resultado respecto de <i>z</i> y se compara con la ecuación vertical.`,`${prFr("∂p","∂z")} = f′(z) = −ρg`)}
        ${calc(3,`Se integra f′(z): aparece la constante de integración <b>C</b>.`,`f(z) = −ρg z + C`)}
        ${calc(4,`Se juntan los dos términos: presión en cualquier punto del fluido <span class="eq-tag">(Ec. 2.62b)</span>.`,`p = C − ρ g z + ½ ρ Ω² r²`,"res")}
      </div>
      <div class="pres-nota-b info"><b>C</b> es la constante de integración: se fija con un punto donde la presión se conozca (aquí, el punto B abierto a la atmósfera).</div>
    </div>`,
   nota:"Es una integración parcial. Primero en r: ρΩ²r integra a ½ρΩ²r², y la constante de integración puede depender de z. Derivar de nuevo respecto de z y comparar con la ecuación vertical obliga a que esa función sea −ρg z más una verdadera constante, C. El resultado tiene dos partes con significado físico: el término −ρgz es la hidrostática de siempre, y ½ρΩ²r² es el aumento de presión hacia afuera debido a la rotación. C se determinará con una condición de contorno."},

  /* 6 · Modelo 3 */
  {t:"Modelo 3: superficies de presión constante", sec:"Teoría", html:()=>`<div class="pres-slide">
      <h2><small>Modelo · 3 de 3</small><span>Superficies de presión constante</span></h2>
      <div class="calcs">
        ${calc(1,`En una superficie con p = constante, la variación total de presión es nula: dp = 0.`,`dp = ρΩ²r dr − ρg dz = 0`)}
        ${calc(2,`Se despeja la pendiente de la superficie en el plano (r, z).`,`${prFr("dz","dr")} = ${prFr("Ω²r","g")} = tan θ`)}
        ${calc(3,`Se integra: es un <b>paraboloide de revolución</b> con vértice en el eje.`,`z = ${prFr("Ω²r²","2g")} + cte`)}
        ${calc(4,`Inclinación en el borde del tubo, r = R = 10/12 ft:`,`tan θ = ${prFr("(18,85)²(10/12)","32,2")} = 9,2 &nbsp;⟹&nbsp; θ = arctan 9,2 ≈ 84°`,"res")}
      </div>
    </div>`,
   nota:"Una superficie de presión constante cumple dp = 0, y como conocemos las dos derivadas parciales, dp es la suma de ellas por sus diferenciales. Despejando, la pendiente es Ω²r/g y crece linealmente con r: por eso la superficie es un paraboloide. La superficie libre de un líquido que gira es una de esas superficies. En el borde del tubo la tangente vale 9,2, es decir, unos 84 grados: casi vertical. Eso solo es posible porque el tubo es delgado."},

  /* 7 · Tabla 2.1 */
  {t:"Tabla 2.1 del libro (p. 80)", sec:"Datos", html:()=>`<div class="pres-slide">
      <h2><small>Tabla 2.1 · p. 80</small><span>De dónde sale ρg del mercurio</span></h2>
      <div class="cols c-tabla">
        <div>
          <table class="pres-tabla-libro">
            <caption>Tabla 2.1. Peso específico de algunos fluidos comunes.</caption>
            <thead>
              <tr>
                <th rowspan="2" class="fl" scope="col">Fluido</th>
                <th colspan="2" scope="colgroup">Peso específico<span class="sub">ρg a 68 °F = 20 °C</span></th>
              </tr>
              <tr>
                <th class="un" scope="col">lbf/ft³</th>
                <th class="un" scope="col">N/m³</th>
              </tr>
            </thead>
            <tbody>
              <tr><td>Aire (a 1 atm)</td><td>0,0752</td><td>11,8</td></tr>
              <tr><td>Alcohol etílico</td><td>49,2</td><td>7.733</td></tr>
              <tr><td>Aceite SAE 30</td><td>55,5</td><td>8.720</td></tr>
              <tr><td>Agua</td><td>62,4</td><td>9.790</td></tr>
              <tr><td>Agua de mar</td><td>64,0</td><td>10.050</td></tr>
              <tr><td>Glicerina</td><td>78,7</td><td>12.360</td></tr>
              <tr><td>Tetracloruro de carbono</td><td>99,1</td><td>15.570</td></tr>
              <tr class="hg"><td>Mercurio</td><td>846</td><td>133.100</td></tr>
            </tbody>
          </table>
          <p class="pie-tabla">▲ Fila resaltada: el dato usado en el Ejemplo 2.14.</p>
        </div>
        <div>
          <p class="lead">El Ejemplo 2.14 usa <b>ρg(Hg) = 846 lbf/ft³</b>. De ahí sale la densidad que entra en la ecuación de presión:</p>
          <div class="pres-eq eq-sm">ρ = ${prFr("ρg","g")} = ${prFr("846","32,2")} = <b>26,3 slug/ft³</b></div>
          <p class="sub">En SI: ρg = 133.100 N/m³ ⟹ ρ = 133.100/9,81 ≈ <b>13.569 kg/m³</b>, o sea ρ ≈ 13,6 × 10³ kg/m³, el valor habitual del mercurio.</p>
          <div class="pres-nota-b nota-sm">Tabla completa en White (2004), <b>Tabla 2.1, p. 80</b>.</div>
        </div>
      </div>
    </div>`,
   nota:"Enseña la tabla y detente en la fila del mercurio: 846 lbf/ft³ en el sistema inglés y 133.100 N/m³ en el SI. Explica que la densidad que entra en la ecuación de presión se obtiene dividiendo el peso específico entre g; en unidades inglesas eso da 26,3 slug/ft³. En SI, 133.100/9,81 ≈ 13.569 kg/m³, que es el valor clásico del mercurio."},

  /* 8 · Conversión */
  {t:"Conversión de unidades paso a paso", sec:"Datos", html:()=>`<div class="pres-slide">
      <h2><small>Datos</small><span>Conversión de unidades paso a paso</span></h2>
      <div class="calcs">
        ${calc(1,`Velocidad angular: rpm → rad/s (1 rev = 2π rad; 1 min = 60 s).`,`Ω = 180 · ${prFr("2π","60")} = ${prFr("1131","60")} = <b>18,85 rad/s</b>`)}
        ${calc(2,`Densidad: la Tabla 2.1 da el peso específico ρg del mercurio, y ρ = ρg/g.`,`ρ = ${prFr("ρg","g")} = ${prFr("846 lbf/ft³","32,2 ft/s²")} = <b>26,3 slug/ft³</b>`)}
        ${calc(3,`Longitudes en pies (12 in = 1 ft), porque la presión está en lbf/ft².`,`R = ${prFr("10","12")} = <b>0,833 ft</b>, &nbsp; z<sub>A</sub> = −${prFr("30","12")} = <b>−2,5 ft</b>`)}
        ${calc(4,`Cantidades que se repetirán en los cálculos.`,`Ω² = (18,85)² = 355,3 rad²/s², &nbsp; R² = (10/12)² = 0,694 ft²`)}
      </div>
    </div>`,
   nota:"Antes de sustituir, ordena las unidades. Primero Ω: 180 vueltas por minuto, cada vuelta son 2π radianes y cada minuto 60 segundos; sale 18,85 rad/s. Segundo la densidad: la tabla da peso específico, ρ por g, así que se divide entre 32,2 y sale 26,3 slug por pie cúbico. Tercero, todo en pies porque la presión se expresa en libras fuerza por pie cuadrado. Calcula una sola vez Ω² y R², que se usan varias veces."},

  /* 9 · Resumen de datos */
  {t:"Resumen de datos", sec:"Datos", html:()=>`<div class="pres-slide">
      <h2><small>Datos</small><span>Datos en unidades consistentes</span></h2>
      <div class="datos-grid">
        <div class="dato-card clave"><em>Velocidad angular</em><b>Ω = 18,85 rad/s</b><span>180 rpm · ${prFr("2π rad/rev","60 s/min")}</span></div>
        <div class="dato-card clave"><em>Densidad del mercurio</em><b>ρ = 26,3 slug/ft³</b><span>ρg = 846 lbf/ft³ <span class="ref-lnk">Tabla 2.1, p. 80</span> ÷ 32,2 ft/s²</span></div>
        <div class="dato-card"><em>Radio del tubo</em><b>R = 10/12 ft</b><span>10 in</span></div>
        <div class="dato-card"><em>Profundidad de A</em><b>2,5 ft</b><span>30 in bajo el nivel de B</span></div>
        <div class="dato-card"><em>Presión atmosférica</em><b>2116 lbf/ft²</b><span>p<sub>atm</sub>, aplicada en B</span></div>
        <div class="dato-card"><em>Inclinación de la superficie</em><b>θ ≈ 84°</b><span>tan θ = Ω²R/g ≈ 9,2</span></div>
      </div>
    </div>`,
   nota:"Resumen de los datos ya convertidos, que se usan en los pasos siguientes: Ω, ρ, R, la profundidad de A, la presión atmosférica y el ángulo de la superficie. Marca en verde los dos que más cuidado exigen: Ω y la densidad."},

  /* 10 · Hipótesis */
  {t:"Hipótesis y condición de contorno", sec:"Resolución", html:()=>`<div class="pres-slide">
      <h2><small>Hipótesis</small><span>Origen de coordenadas en el nivel de B</span></h2>
      <div class="cols c-barras">
        <div class="col-eqs">
          <ul>
            <li>El tubo es tan delgado que la superficie libre real <b>permanece aproximadamente al mismo nivel</b> de 30 in (punto B).</li>
            <li>Origen a esa altura, sobre el eje: <b>B = (r, z) = (10 in, 0)</b> y <b>A = (0, −30 in)</b>.</li>
            <li>Condición de contorno: en B la presión es la atmosférica, <b>p<sub>B</sub> = 2116 lbf/ft²</b>.</li>
          </ul>
          <div class="pres-nota-b info">Con la condición en B se determina la constante C de la ecuación de presión.</div>
        </div>
        <figure class="pres-fig-wrap">${presFig(180,54)}</figure>
      </div>
    </div>`,
   nota:"Esta es la hipótesis que justifica el problema: con diámetro despreciable, el nivel del líquido en el brazo vertical no cambia al girar. Eso nos da una presión conocida en B. Señala en la figura el origen de coordenadas O en el nivel de B, sobre el eje, y cómo A queda 30 in más abajo."},

  /* 11 · Paso 1 */
  {t:"Paso 1: la constante C", sec:"Resolución", html:()=>`<div class="pres-slide">
      <h2><small>Paso 1</small><span>Constante C con la condición en B</span></h2>
      <div class="calcs">
        ${calc(1,`Se evalúa la ecuación de presión en B: r = R, z = 0.`,`p<sub>B</sub> = C − ρg(0) + ½ρΩ²R² = C + ½ρΩ²R²`)}
        ${calc(2,`Condición de contorno: B está abierto a la atmósfera.`,`p<sub>B</sub> = p<sub>atm</sub> = 2116 lbf/ft²`)}
        ${calc(3,`Término de rotación. Unidades: slug/ft³ · ft² · rad²/s² = lbf/ft².`,`½ρΩ²R² = ½ (26,3) (10/12)<sup>2</sup> (18,85)<sup>2</sup> = ½ (26,3)(0,694)(355,3) = 3245 lbf/ft²`)}
        ${calc(4,`Se igualan y se despeja C.`,`2116 = C + 3245 &nbsp;⟹&nbsp; <b>C = −1129 lbf/ft²</b>`,"res")}
      </div>
    </div>`,
   nota:"Sustituye r = R y z = 0: el término de gravedad desaparece porque z es cero, y queda C más el término de rotación. En B conocemos la presión: es la atmosférica. Calcula el término de rotación paso a paso: un medio por la densidad, por R cuadrado, por Ω cuadrado; da 3245. Comprueba las unidades, que salen en lbf por pie cuadrado. Como 3245 es mayor que 2116, C sale negativa: −1129."},

  /* 12 · Paso 2 */
  {t:"Paso 2: presión en A", sec:"Resolución", html:()=>`<div class="pres-slide">
      <h2><small>Paso 2</small><span>Presión en el punto A</span></h2>
      <div class="cols c-barras">
        <div class="calcs stack">
          ${calc(1,`A está sobre el eje (r = 0) y 30 in bajo el origen.`,`(r, z) = (0, −2,5 ft)`)}
          ${calc(2,`Con r = 0 el término de rotación se anula.`,`p<sub>A</sub> = C − ρg z + ½ρΩ²(0)² = C − ρg z`)}
          ${calc(3,`Se sustituyen C, ρg y z.`,`p<sub>A</sub> = −1129 − (846)(−2,5) = −1129 + 2115`)}
          ${calc(4,`Resultado <span class="eq-tag">Resp.</span>`,`p<sub>A</sub> = <b>986 lbf/ft²</b>`,"res")}
        </div>
        <div class="pres-chart">${barrasP("Presión en A · lbf/ft²",[
          {et:"Atmosférica",v:2116,txt:"2116",cl:"b-gris",sinMarca:true},
          {et:"En reposo",v:4231,txt:"4231",cl:"b-neg"},
          {et:"Girando<br>180 rpm",v:986,txt:"986",cl:"b-verde"}],2116)}</div>
      </div>
    </div>`,
   nota:"A está en el eje, así que r vale cero y el término de rotación desaparece: solo queda C menos ρg por z. Con z = −2,5 pies, el término −ρgz es positivo, 846 por 2,5 igual a 2115. Sumando con C: −1129 + 2115 = 986. El gráfico lo compara con la atmosférica y con la presión en reposo. 986 es menos de la mitad de la atmosférica; la pregunta natural es por qué baja tanto, y se responde en la siguiente diapositiva."},

  /* 13 · Verificación */
  {t:"Verificación independiente", sec:"Verificación", html:()=>`<div class="pres-slide">
      <h2><small>Verificación</small><span>¿Por qué p<sub>A</sub> es menor que p<sub>atm</sub>?</span></h2>
      <div class="calcs">
        ${calc(1,`Altura del paraboloide medida desde B (superficie libre imaginaria).`,`h = ${prFr("Ω²R²","2g")} = ${prFr("(18,85)²(10/12)²","2(32,2)")}`)}
        ${calc(2,`Se evalúa y se pasa a pulgadas (el libro redondea a 3,85 ft).`,`h = ${prFr("(355,3)(0,694)","64,4")} = 3,83 ft ≈ <b>46 in</b>`)}
        ${calc(3,`El vértice queda más abajo que A: A está a 30 in de B.`,`46 − 30 = <b>16 in</b> por debajo de A`)}
        ${calc(4,`Entonces p<sub>A</sub> es 16 inHg menor que la atmosférica.`,`Δp = ${prFr("16","12")}(846) = 1128 lbf/ft²`)}
        ${calc(5,`Se compara con el resultado del Paso 2.`,`p<sub>A</sub> ≈ 2116 − 1128 = 988 ≈ 986 lbf/ft² ✓`,"res")}
      </div>
    </div>`,
   nota:"Comprobación independiente, sin usar C. La caída de presión desde B hasta el vértice del paraboloide es la altura h = Ω²R²/2g, que da 3,83 pies, unas 46 pulgadas; el libro escribe 3,85, es solo redondeo. Como A está a 30 pulgadas de B, el vértice queda 16 pulgadas bajo A. Esa diferencia, expresada como columna de mercurio, es 16/12 por 846, 1128 lbf/ft², y restada de la atmosférica da 988: coincide con 986 salvo por el redondeo. Vuelve a la figura de la diapositiva 2 para señalar el vértice por debajo de A."},

  /* 14 · Comparación */
  {t:"Comparación con el reposo", sec:"Análisis", html:()=>`<div class="pres-slide">
      <h2><small>Comparación</small><span>Efecto de la rotación sobre p<sub>A</sub></span></h2>
      <div class="cols c-barras">
        <div class="calcs stack">
          ${calc(1,`En reposo (Ω = 0) solo actúa la hidrostática desde B.`,`p<sub>A</sub> = 2116 − 846(−2,5) = <b>4231 lbf/ft²</b>`)}
          ${calc(2,`Girando a 180 rpm (resultado del Paso 2).`,`p<sub>A</sub> = <b>986 lbf/ft²</b>`)}
          ${calc(3,`Reducción relativa de la presión en A.`,`${prFr("4231 − 986","4231")} = 0,77 ≈ <b>77 %</b>`,"res")}
        </div>
        <div class="pres-chart">${barrasP("Presión en A · lbf/ft²",[
          {et:"En reposo",v:4231,txt:"4231",cl:"b-neg"},
          {et:"Girando<br>180 rpm",v:986,txt:"986",cl:"b-verde"},
          {et:"Atmosférica",v:2116,txt:"2116",cl:"b-gris",sinMarca:true}],2116)}</div>
      </div>
      <ul>
        <li>Si se gira más rápido, p<sub>A</sub> sigue bajando hasta casi cero y aparece <b>cavitación</b>.</li>
      </ul>
    </div>`,
   nota:"En reposo no hay rotación y el mercurio solo pesa: 2116 más 846 por 2,5 pies da 4231. Al girar a 180 rpm la presión en A cae a 986: se reduce en 77 por ciento. El gráfico muestra también la atmosférica como referencia: en reposo A está muy por encima de ella y al girar queda por debajo. Si se sigue aumentando la velocidad, la presión seguirá bajando hasta casi cero, y eso lo calculamos en la siguiente diapositiva."},

  /* 15 · Velocidad límite */
  {t:"Velocidad límite (p_A = 0)", sec:"Análisis", html:()=>`<div class="pres-slide">
      <h2><small>Cálculo complementario</small><span>¿A qué velocidad p<sub>A</sub> llega a cero?</span></h2>
      <div class="cols c-barras">
        <div class="calcs stack">
          ${calc(1,`Con B fijo en p<sub>atm</sub>, la presión en A depende de Ω.`,`p<sub>A</sub> = 4231 − ½ρΩ²R²`)}
          ${calc(2,`Condición de presión nula y despeje de Ω².`,`Ω² = ${prFr("2(4231)","ρR²")} = ${prFr("8462","(26,3)(0,694)")} = 463`)}
          ${calc(3,`Raíz cuadrada y conversión a rpm.`,`Ω = 21,5 rad/s &nbsp;⟹&nbsp; ${prFr("21,5 · 60","2π")} ≈ <b>206 rpm</b>`,"res")}
        </div>
        <div class="pres-chart">${curvaPA()}</div>
      </div>
      <div class="pres-nota-b nota-sm">No está en el libro: es un cálculo propio. En la práctica, con p<sub>A</sub> ≈ 0 el mercurio cavitaría (su presión de vapor es casi nula).</div>
    </div>`,
   nota:"Cálculo complementario, no es del libro; dilo así. Con B siempre a la presión atmosférica, la presión en A es 4231 menos el término de rotación. Se iguala a cero, se despeja Ω², que vale 463, y su raíz es 21,5 radianes por segundo, unas 206 rpm. La curva verde muestra cómo cae la presión al aumentar las rpm: el ejemplo a 180 rpm está cerca del final. Más allá de 206 rpm el modelo ya no es válido porque el líquido cavitaría."},

  /* 16 · Simulación 3D */
  {t:"Simulación 3D", sec:"Análisis", html:()=>`<div class="pres-slide">
      <h2><small>Simulación 3D</small><span>¿Qué pasa si cambia Ω?</span></h2>
      <div class="cols c-sim">
        <div class="pres-fig-wrap sim-wrap" id="presFigSim3d"></div>
        <div class="pres-ctl">
          <label for="presRpm">Velocidad de giro: <b id="presRpmTxt">180 rpm</b>
            <input type="range" id="presRpm" min="0" max="220" step="1" value="180">
          </label>
          <div class="pres-presets" role="group" aria-label="Valores predefinidos de velocidad">
            <button type="button" data-rpm="0">Reposo</button>
            <button type="button" data-rpm="180">180 rpm (ejemplo)</button>
            <button type="button" data-rpm="206">206 rpm (p<sub>A</sub> = 0)</button>
          </div>
          <div class="v-grid">
          <div class="v"><span>Ω</span><b id="prW">18,85 rad/s</b></div>
          <div class="v"><span>Altura del paraboloide h</span><b id="prH">46 in</b></div>
          <div class="v"><span>Presión en A</span><b id="prPA">986 lbf/ft²</b></div>
          <div class="v"><span>Frente a reposo (4231)</span><b id="prPct">23 %</b></div>
          </div>
          ${barrasP("Presión en A · lbf/ft²",[
            {et:"Reposo",v:4231,txt:"4231",cl:"b-neg"},
            {et:"Atmosf.",v:2116,txt:"2116",cl:"b-gris",sinMarca:true},
            {et:"Girando",v:986,txt:"986",cl:"b-verde",k:"a"}],2116)}
          <div id="prAviso" class="pres-nota-b info" style="margin-top:0" role="status"></div>
          <p class="gen-ayuda">Arrastra sobre el modelo para girarlo; rueda del ratón o pellizco para acercarte.</p>
        </div>
      </div>
    </div>`,
   nota:"Mueve el control en vivo y gira el modelo con el ratón. A 180 rpm aparecen los 986; a 0 rpm el paraboloide se aplana sobre el nivel y la presión vuelve a 4231. A partir de unas 206 rpm la presión en A llega a cero: allí empezaría la cavitación del mercurio. Los botones saltan directo a esos tres casos.",
   init:()=>{
     const PATM=2116, GAMMA=846, RHO=26.3, RF=10/12, P_REPOSO=PATM+GAMMA*2.5;   // 4231 lbf/ft²
     const sl = $("#presRpm");
     const f = ()=>{
       const rpm = +sl.value, W = rpm*Math.PI/30;
       const pa = P_REPOSO - 0.5*RHO*RF*RF*W*W;
       const h = (W*W*RF*RF/(2*32.2))*12;
       $("#presRpmTxt").textContent = rpm+" rpm";
       $("#prW").textContent = fmt(W,2)+" rad/s";
       $("#prH").textContent = fmt(h)+" in";
       $("#prPA").textContent = fmt(Math.max(pa,0))+" lbf/ft²";
       $("#prPct").textContent = fmt(Math.max(pa,0)/P_REPOSO*100)+" %";
       const bA=document.querySelector('.bar-barra[data-k="a"]'), bV=document.querySelector('.bar-val[data-k="a"]');
       if(bA){ bA.style.width=(Math.max(pa,0)/4600*100)+"%"; bV.textContent=fmt(Math.max(pa,0)); }
       const av = $("#prAviso");
       if(pa<=0){
         av.className = "pres-nota-b";
         av.innerHTML = "p<sub>A</sub> ≤ 0: el mercurio cavitaría (presión de vapor casi nula).";
       }else{
         av.className = "pres-nota-b info";
         av.innerHTML = "La lámina azul es la superficie libre imaginaria: su vértice cae por debajo de A, y eso explica la presión por debajo de la atmosférica.";
       }
       document.querySelectorAll(".pres-presets button").forEach(b=>b.classList.toggle("act", +b.dataset.rpm===rpm));
       const fb = document.querySelector(".r3d-fb-fig");
       if(fb) fb.innerHTML = presFig(rpm);
       const r = rot3d(); if(r) r.setOmega(W);
     };
     sl.addEventListener("input", f);
     document.querySelectorAll(".pres-presets button").forEach(b=>b.addEventListener("click",()=>{ sl.value = b.dataset.rpm; f(); }));
     f();
     iniciarRot3D();
   }},

  /* 17 · Errores frecuentes */
  {t:"Errores frecuentes", sec:"Cierre", html:()=>`<div class="pres-slide">
      <h2><small>Cierre</small><span>Errores frecuentes</span></h2>
      <div class="err-grid">
        <div class="err"><div class="mal"><b>✗</b> Usar ρg = 846 como si fuera ρ.</div><div class="bien"><b>✓</b> ρ = ρg/g = 26,3 slug/ft³; si no, el término de rotación sale 32 veces mayor.</div></div>
        <div class="err"><div class="mal"><b>✗</b> Dejar Ω en rpm.</div><div class="bien"><b>✓</b> Convertir: Ω = 180 · 2π/60 = 18,85 rad/s.</div></div>
        <div class="err"><div class="mal"><b>✗</b> Mezclar pulgadas y pies (R = 10, z = −30).</div><div class="bien"><b>✓</b> Todo en pies: R = 10/12 ft y z = −2,5 ft, con la presión en lbf/ft².</div></div>
        <div class="err"><div class="mal"><b>✗</b> Creer que el mercurio realmente sigue la parábola.</div><div class="bien"><b>✓</b> Es una superficie libre imaginaria: solo sirve de referencia para calcular presiones.</div></div>
      </div>
    </div>`,
   nota:"Cierra con los errores típicos al resolver este tipo de problema. Los tres primeros son de unidades; el cuarto es conceptual: la parábola roja no es la superficie del mercurio, es la superficie libre imaginaria que pasaría por B. Si preguntan por qué sale 32 veces mayor: es el valor de g en ft/s²."},

  /* 18 · Conclusiones */
  {t:"Conclusiones", sec:"Cierre", html:()=>`<div class="pres-slide">
      <h2><small>Conclusiones</small><span>Lo que hay que recordar</span></h2>
      <div class="cols c-concl">
        <ul>
          <li>Un fluido que rota como sólido rígido tiene <b>aceleración centrípeta a = −Ω²r</b> y superficies de presión constante parabólicas.</li>
          <li>Se integra <b>p = C − ρgz + ½ρΩ²r²</b> y C se fija con la presión atmosférica en B.</li>
          <li>Se verifica porque el vértice del paraboloide queda 16 in bajo A (≈ 16 inHg menos).</li>
          <li>A mayor velocidad, p<sub>A</sub> tiende a cero y aparece <b>cavitación</b>.</li>
        </ul>
        <div class="stats">
          <div class="stat"><b>986</b><span>lbf/ft² · p<sub>A</sub> girando a 180 rpm</span></div>
          <div class="stat"><b>23 %</b><span>del valor en reposo (4231 lbf/ft²)</span></div>
          <div class="stat"><b>≈ 206</b><span>rpm: p<sub>A</sub> = 0 y cavitación</span></div>
        </div>
      </div>
      <div class="pres-res sm">¿Preguntas?</div>
      <p class="pres-ref"><b>Referencias:</b> ${REF_APA} Tabla 2.1, p. 80.</p>
    </div>`,
   nota:"Cierra repitiendo la idea central y el resultado final. Si te preguntan por la diferencia entre 3,85 y 3,83 ft, es redondeo del libro; el resultado de 986 no cambia. El dato del mercurio está en la Tabla 2.1, p. 80."}
  ]}];

/* ================= Funciones ================= */
function presGaleria(){
  $("#presGaleria").innerHTML = PRES_LISTA.map((p,i)=>
    `<button type="button" class="pres-card" data-i="${i}"><span class="tag">${p.materia}</span><b>${p.titulo}</b><span>${p.desc}</span><span>${p.slides.length} diapositivas</span></button>`
  ).join("");
  $("#presGaleria").querySelectorAll("button").forEach(b=>b.addEventListener("click",()=>presAbrir(+b.dataset.i)));
}
function presAbrir(i,n=0){
  PRES.abierta=i; PRES.i=n;
  $("#presGaleria").hidden=true; $("#presVisor").hidden=false;
  $("#presTitulo").textContent=PRES_LISTA[i].titulo;
  $("#presIr").innerHTML = PRES_LISTA[i].slides.map((s,k)=>`<option value="${k}">${k+1}. ${s.t}</option>`).join("");
  presMostrar();
  $("#presStage").focus({preventScroll:true});
}
function presMostrar(){
  const P=PRES_LISTA[PRES.abierta], n=P.slides.length;
  PRES.i=Math.max(0,Math.min(n-1,PRES.i));
  const d=P.slides[PRES.i];
  $("#presStage").innerHTML=d.html();
  if(d.init) d.init();
  ajustar();
  $("#presStage").setAttribute("aria-label", `Diapositiva ${PRES.i+1} de ${n}: ${d.t}`);
  $("#presAnuncio").textContent=`Diapositiva ${PRES.i+1} de ${n}: ${d.t}`;
  $("#presCont").textContent=`${PRES.i+1} / ${n}`;
  $("#presStage").dataset.head = PRES.i===0 ? "" : "Ejemplo 2.14 · "+(d.sec||"Mecánica de fluidos");
  $("#presStage").dataset.folio = String(PRES.i+1).padStart(2,"0")+" / "+String(n).padStart(2,"0");
  $("#presProg").style.width=((PRES.i+1)/n*100)+"%";
  const pb=$("#presProg").parentElement; pb.setAttribute("aria-valuenow",PRES.i+1); pb.setAttribute("aria-valuemax",n);
  $("#presPrev").setAttribute("aria-disabled", PRES.i===0);
  $("#presNext").setAttribute("aria-disabled", PRES.i===n-1);
  $("#presIr").value=PRES.i;
  $("#presNotas").innerHTML=`<b>Qué decir</b><br>${d.nota||"—"}`;
  if(PRES.i>=n-7) cargarThree().catch(()=>{});          // precarga el visor 3D unas diapositivas antes de usarlo
  try{ history.replaceState(null,"","#presentaciones/"+(PRES.i+1)); }catch(_){}
}
const presIr = d => {
  if(PRES.abierta==null) return;
  const antes=PRES.i; PRES.i+=d; presMostrar();
  if(PRES.i!==antes && esEstrecho() && !document.fullscreenElement)
    $("#presStage").scrollIntoView({block:"start", behavior: sinMov() ? "auto" : "smooth"});
};
const presSalta = k => { if(PRES.abierta!=null){ PRES.i=k; presMostrar(); } };

/* Ajuste automático: si el contenido no cabe en el recuadro 16:9 (otra tipografía, otro ancho),
   se reduce la escala (--u) de esa diapositiva hasta que quepa. Así nada queda cortado. */
function ajustarSlide(sl){
  if(!sl) return;
  sl.style.removeProperty("--u");
  const cs=getComputedStyle(sl);
  const medir=()=>{            // mide el contenido real (no solo scrollHeight) contra el margen inferior reservado al pie
    const r0=sl.getBoundingClientRect();
    const top=r0.top+parseFloat(cs.paddingTop), limite=r0.bottom-parseFloat(cs.paddingBottom);
    let fondo=top;
    sl.querySelectorAll("*").forEach(e=>{ const r=e.getBoundingClientRect(); if(r.height>0) fondo=Math.max(fondo,r.bottom); });
    // columnas flexibles: si su contenido se sale de su propia caja, lo cuenta como exceso
    sl.querySelectorAll(".cols,.cols-enunciado").forEach(c=>{
      const cb=c.getBoundingClientRect().bottom; let ex=0;
      c.querySelectorAll("*").forEach(e=>{ const r=e.getBoundingClientRect(); if(r.height>0) ex=Math.max(ex,r.bottom-cb); });
      if(ex>1) fondo=Math.max(fondo, limite+ex);
    });
    return {top, limite, fondo};
  };
  let k=1;
  for(let n=0;n<6;n++){
    const m=medir();
    if(m.fondo - m.limite <= 1 && sl.scrollHeight - sl.clientHeight <= 1) break;
    const ratio=(m.limite-m.top)/Math.max(1,(m.fondo-m.top));
    k *= Math.max(.8, Math.min(.985, ratio*.985));
    sl.style.setProperty("--u", `calc(1cqw*${k.toFixed(4)})`);
  }
}
function ajustar(){
  const sl=document.querySelector("#presStage .pres-slide");
  if(!sl) return;
  if(esEstrecho() && !document.fullscreenElement){ sl.style.removeProperty("--u"); return; }   // en móvil la diapositiva crece en alto
  ajustarSlide(sl);
}

/* Impresión: todas las diapositivas, una por hoja */
function construirImpresion(){
  if(vistaActual!=="presentaciones" || PRES.abierta==null || $("#printAll")) return;
  const box=document.createElement("div"); box.id="printAll";
  PRES_LISTA[PRES.abierta].slides.forEach(d=>{
    const w=document.createElement("div"); w.className="print-slide";
    w.innerHTML=d.html();
    const sim=w.querySelector("#presFigSim3d");
    if(sim){ sim.removeAttribute("id"); sim.innerHTML=presFig(180,54); }   // sin WebGL en papel: se imprime el esquema 2D a 180 rpm
    w.querySelectorAll("[id]:not(marker)").forEach(e=>e.removeAttribute("id"));   // ids únicos solo en el DOM vivo (los marcadores SVG conservan el suyo)
    box.appendChild(w);
  });
  document.body.appendChild(box);
  // Medición fuera de pantalla (en este momento aún rigen los estilos de pantalla) para ajustar cada diapositiva
  box.style.cssText="display:block;position:absolute;left:-10000px;top:0;width:1100px";
  box.querySelectorAll(".print-slide").forEach(w=>{
    w.style.cssText="container-type:inline-size;position:relative;width:100%;aspect-ratio:16/9;overflow:hidden";
    ajustarSlide(w.querySelector(".pres-slide"));
    w.removeAttribute("style");
  });
  box.removeAttribute("style");
  const pg=document.createElement("style"); pg.id="presPage"; pg.textContent="@page{size:A4 landscape;margin:8mm}"; document.head.appendChild(pg);
  document.body.classList.add("imprimiendo");
}
function limpiarImpresion(){
  document.body.classList.remove("imprimiendo");
  const pg=document.getElementById("presPage"); if(pg) pg.remove();
  const b=$("#printAll"); if(b) b.remove();
}

function presIniciar(){
  if(PRES.listo) return; PRES.listo=true; presGaleria();
  const unica = PRES_LISTA.length===1;
  if(unica) $("#presVolver").hidden=true;
  $("#presVolver").addEventListener("click",()=>{
    if(document.fullscreenElement) document.exitFullscreen();
    PRES.abierta=null; $("#presVisor").hidden=true; $("#presGaleria").hidden=false;
  });
  $("#presPrev").addEventListener("click",()=>presIr(-1));
  $("#presNext").addEventListener("click",()=>presIr(1));
  $("#presIr").addEventListener("change",e=>presSalta(+e.target.value));

  const chk=$("#presNotasChk");
  try{ chk.checked = localStorage.getItem("e214-notas")==="1"; }catch(_){}
  const notas=()=>{
    $("#presNotas").hidden=!chk.checked;
    try{ localStorage.setItem("e214-notas", chk.checked?"1":"0"); }catch(_){}
  };
  chk.addEventListener("change",notas); notas();

  const st=$("#presStage"), btnFS=$("#presFS");
  const fs=()=>{
    if(document.fullscreenElement) document.exitFullscreen();
    else if(st.requestFullscreen) st.requestFullscreen();
  };
  if(!st.requestFullscreen) btnFS.hidden=true;
  btnFS.addEventListener("click",fs);
  document.addEventListener("fullscreenchange",()=>{ btnFS.textContent = document.fullscreenElement ? "Salir de pantalla completa" : "Pantalla completa"; });

  new ResizeObserver(()=>ajustar()).observe(st);
  if(document.fonts && document.fonts.ready) document.fonts.ready.then(ajustar);
  $("#presPrint").addEventListener("click",()=>window.print());
  window.addEventListener("beforeprint",construirImpresion);
  window.addEventListener("afterprint",limpiarImpresion);

  document.addEventListener("keydown",e=>{
    if(vistaActual!=="presentaciones" || PRES.abierta==null || e.ctrlKey || e.metaKey || e.altKey) return;
    const tag=e.target.tagName;
    if(/INPUT|TEXTAREA|SELECT/.test(tag) || e.target.isContentEditable) return;
    const k=e.key;
    if(k===" " && /BUTTON|A/.test(tag)) return;      // el espacio activa el botón enfocado
    if(k==="ArrowRight"||k==="PageDown"||k===" "){ e.preventDefault(); presIr(1); }
    else if(k==="ArrowLeft"||k==="PageUp"){ e.preventDefault(); presIr(-1); }
    else if(k==="Home"){ e.preventDefault(); presSalta(0); }
    else if(k==="End"){ e.preventDefault(); presSalta(99); }
    else if(k==="f"||k==="F") fs();
    else if(k==="n"||k==="N"){ chk.checked=!chk.checked; notas(); }
  });

  /* Deslizar para cambiar de diapositiva (no en controles ni en el visor 3D) */
  let x0=null, y0=null;
  st.addEventListener("pointerdown",e=>{
    x0=null;
    if(e.pointerType==="mouse" || e.target.closest("input,button,select,a,.r3d,.pres-eq")) return;
    x0=e.clientX; y0=e.clientY;
  });
  st.addEventListener("pointerup",e=>{
    if(x0==null) return; const dx=e.clientX-x0, dy=e.clientY-y0; x0=null;
    if(Math.abs(dx)>50 && Math.abs(dy)<45) presIr(dx<0?1:-1);
  });
  st.addEventListener("pointercancel",()=>{ x0=null; });

  window.addEventListener("hashchange",()=>{
    const m=/^#presentaciones\/(\d+)$/.exec(location.hash);
    if(m && PRES.abierta!=null && +m[1]-1!==PRES.i) presSalta(+m[1]-1);
  });
}


/* Se llama cada vez que se abre la pestaña */
window.presIniciar = function(){
  presIniciar();
  if(PRES.abierta==null && PRES_LISTA.length===1){
    const m=/^#presentaciones\/(\d+)$/.exec(location.hash);
    presAbrir(0, m ? +m[1]-1 : 0);                 // con una sola presentación se abre directamente
  } else ajustar();                                 // al reaparecer, vuelve a ajustar la escala
};
})();

/* PRESENTACION:JS:fin *//*PRIVADO-JS:ini*/
/* ================= Herramientas · Mapa de calor =================
   Estudiantes en clase por edificio, día y hora. Cada sesión de horarios.csv aporta los inscritos de su grupo
   a las horas que ocupa (en proporción a los minutos). Inscritos = cupo máximo observado en el historial −
   cupos disponibles actuales; los grupos sin esa medida (o sin cambio observado) usan un valor supuesto. */
const HM = {h0:6, h1:21, dia:0, hora:8, Duser:null, datos:null, cargado:false, v:{x:0,y:0,s:1}, W:0, H:0, dpr:1,
  ptrs:new Map(), timer:null, pendienteAjuste:true, hover:-1};
const HM_DIAS = ["LUNES","MARTES","MIERCOLES","JUEVES","VIERNES","SABADO","DOMINGO"];
const HM_ETQ = ["LUN","MAR","MIÉ","JUE","VIE","SÁB","DOM"];
const HM_LARGO = ["lunes","martes","miércoles","jueves","viernes","sábado","domingo"];
const hmNorm = t => String(t||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toUpperCase();
function hmCodigo(s){
  let m=/^\s*(\d{3}[A-Z]?)\b/.exec(s.ed||""); if(m) return m[1];
  m=/^(\d{3}[A-Z]?)-/.exec(s.sc||""); return m ? m[1] : null;
}

function hmCalcular(){
  const NH=HM.h1-HM.h0+1, cel=new Map(), totAll=new Float64Array(7*NH), totLoc=new Float64Array(7*NH);
  const etiquetas=new Set(mapaGeometria().lab.map(l=>l.t)), sin=new Map(), conocidos=[];
  for(const m of MATERIAS.values()){ if(m.libre) continue;
    for(const g of m.grupos.values()){
      g._ins=null; const h=HISTORIAL.get(`${m.codigo}|${g.grupo}`);
      if(h && h.length>1 && g.cupos!=null){
        let cap=0; for(const p of h) if(p.cupos>cap) cap=p.cupos;
        const ins=cap-g.cupos; if(ins>0){ g._ins=ins; conocidos.push(ins); }
      }
    } }
  conocidos.sort((a,b)=>a-b);
  const auto=conocidos.length ? Math.round(conocidos[conocidos.length>>1]) : 25;
  const D = HM.Duser>0 ? HM.Duser : auto;
  let ses=0, sesLoc=0, grp=0, grpMed=0;
  const motivo=(s,cod)=>{
    if(cod) return "Edificios sin etiqueta en el plano";
    if(!s.ed && !s.sc) return "Sin aula asignada en el SIA";
    if(hmNorm(s.ed).includes("ESPACIOS EXTERNOS")) return "Espacios externos (canchas, hospitales, salidas…)";
    return "Aulas sin número de edificio (otras sedes, aulas modulares, virtuales)";
  };
  for(const m of MATERIAS.values()){ if(m.libre) continue;
    for(const g of m.grupos.values()){
      if(!g.sesiones.length) continue;
      grp++; if(g._ins!=null) grpMed++;
      const n = g._ins!=null ? g._ins : D;
      for(const s of g.sesiones){
        const di=HM_DIAS.indexOf(hmNorm(s.dia)); if(di<0 || !(s.fin>s.ini)) continue;
        ses++;
        const cod=hmCodigo(s), loc=!!(cod && etiquetas.has(cod));
        let fila=null;
        if(loc) sesLoc++;
        else { const mt=motivo(s,cod); fila=sin.get(mt)||sin.set(mt,{ses:0,eh:0,cods:new Map()}).get(mt); fila.ses++; if(cod) fila.cods.set(cod,(fila.cods.get(cod)||0)+1); }
        for(let h=HM.h0;h<=HM.h1;h++){
          const ov=Math.min(s.fin,(h+1)*60)-Math.max(s.ini,h*60); if(ov<=0) continue;
          const v=n*ov/60, k=di*NH+(h-HM.h0); totAll[k]+=v;
          if(loc){ totLoc[k]+=v; let a=cel.get(cod); if(!a) cel.set(cod,a=new Float64Array(7*NH)); a[k]+=v; }
          else fila.eh+=v;   // estudiante-horas
        }
      }
    } }
  let max=1; for(const a of cel.values()) for(const v of a) if(v>max) max=v;
  let maxTot=1; for(const v of totAll) if(v>maxTot) maxTot=v;
  return {cel,NH,max,maxTot,totAll,totLoc,sin,cob:{ses,sesLoc,grp,grpMed,D,auto,conocidos:conocidos.length}};
}

const HM_ESCALA=[[0,[238,242,232]],[.25,[244,211,94]],[.55,[238,132,52]],[.8,[200,55,45]],[1,[107,26,43]]];
function hmColor(v){
  const t=Math.sqrt(Math.max(0,Math.min(1,v/HM.datos.max)));
  for(let i=1;i<HM_ESCALA.length;i++) if(t<=HM_ESCALA[i][0]){
    const [t0,c0]=HM_ESCALA[i-1], [t1,c1]=HM_ESCALA[i], f=(t-t0)/(t1-t0);
    return `rgb(${c0.map((c,j)=>Math.round(c+(c1[j]-c)*f)).join(",")})`; }
  return "rgb(107,26,43)";
}

function hmPreparar(){
  const G=mapaGeometria(), D=HM.datos, k=HM.dia*D.NH+(HM.hora-HM.h0);
  HM.ring=new Float64Array(G.edif.length);
  HM.lv=G.lab.map(l=>{ const a=D.cel.get(l.t), v=a?a[k]:0; for(const i of l.anillos) HM.ring[i]+=v; return v; });
  HM.orden=[...HM.ring.keys()].filter(i=>HM.ring[i]>0).sort((a,b)=>G.edif[b].area-G.edif[a].area);
  $("#hmHoraTxt").textContent=`${HM_ETQ[HM.dia]} ${String(HM.hora).padStart(2,"0")}:00–${String(HM.hora+1).padStart(2,"0")}:00`;
  const top=G.lab.map((l,i)=>({l,v:HM.lv[i]})).filter(o=>o.v>=1).sort((a,b)=>b.v-a.v).slice(0,8), mx=top.length?top[0].v:1;
  $("#hmTop").innerHTML = top.length ? top.map(o=>`<li><span class="c">${o.l.t}</span><span class="n" title="${esc(o.l.n)}">${esc(o.l.n)||"—"}</span><span class="b">${Math.round(o.v)}</span><i style="width:calc((100% - 96px)*${o.v/mx}); background:${hmColor(o.v)}"></i></li>`).join("")
    : '<li style="display:block;color:var(--tinta-suave)">Sin clases a esta hora.</li>';
  // barras del día: ubicadas (oscuro) y no ubicadas (claro)
  let b=""; const w=300/D.NH;
  for(let i=0;i<D.NH;i++){
    const all=D.totAll[HM.dia*D.NH+i], loc=D.totLoc[HM.dia*D.NH+i], ha=all/D.maxTot*88, hl=loc/D.maxTot*88, x=i*w+1.5, sel=i===HM.hora-HM.h0;
    b+=`<rect x="${x}" y="${100-ha}" width="${w-3}" height="${ha}" fill="#C9D4C0"/><rect x="${x}" y="${100-hl}" width="${w-3}" height="${hl}" fill="${sel?"#B3372E":"#2a3b30"}"/>`;
    if(i%3===0) b+=`<text x="${x+(w-3)/2}" y="113" font-size="9" text-anchor="middle" fill="#5C6B60" font-family="IBM Plex Mono,monospace">${HM.h0+i}</text>`;
  }
  $("#hmBarras").innerHTML=b+`<text x="2" y="9" font-size="9" fill="#5C6B60" font-family="IBM Plex Mono,monospace">máx. ${Math.round(D.maxTot)}</text>`;
}

function hmInformes(){
  const c=HM.datos.cob, pct=(a,b)=>b?Math.round(100*a/b):0;
  $("#hmCobertura").innerHTML=`<b>Qué tan medido es esto.</b> ${c.sesLoc} de ${c.ses} sesiones (${pct(c.sesLoc,c.ses)} %) tienen aula en un edificio del mapa. `+
    `${c.grpMed} de ${c.grp} grupos (${pct(c.grpMed,c.grp)} %) tienen inscritos estimados con el historial de cupos; a los demás se les supone `+
    `<b>${c.D}</b> estudiantes (${HM.Duser>0?"valor que pusiste":"mediana de los medidos, "+c.conocidos+" grupos"}). Las barras claras de la derecha son estudiantes de clases sin aula ubicada.`;
  const filas=[...HM.datos.sin].sort((a,b)=>b[1].ses-a[1].ses);
  $("#hmSin").innerHTML = filas.length ? '<div class="herr-tabla-w"><table class="herr-tabla"><thead><tr><th>Motivo</th><th>Sesiones</th><th>Detalle</th></tr></thead><tbody>'+
    filas.map(([mt,f])=>`<tr><td style="white-space:normal">${mt}</td><td>${f.ses}</td><td style="white-space:normal">${[...f.cods].sort((a,b)=>b[1]-a[1]).map(([k,n])=>`${k} (${n})`).join(", ")}</td></tr>`).join("")+'</tbody></table></div>'
    : "Todas las sesiones quedaron ubicadas.";
}

function hmRedim(){
  const r=$("#hmMapa").getBoundingClientRect(); if(!HM.cv || r.width<10) return;
  HM.dpr=window.devicePixelRatio||1; HM.W=r.width; HM.H=r.height;
  HM.cv.width=Math.round(r.width*HM.dpr); HM.cv.height=Math.round(r.height*HM.dpr);
  if(HM.pendienteAjuste){ hmAjustarVista(); HM.pendienteAjuste=false; }
  hmDibujar();
}
function hmAjustarVista(){
  const [x0,y0,x1,y1]=mapaGeometria().bb;
  HM.v={x:(x0+x1)/2, y:(y0+y1)/2, s:Math.min(HM.W/(x1-x0), HM.H/(y1-y0))*0.96}; hmDibujar();
}
function hmZoom(f,px,py){
  const v=HM.v, [x0,y0,x1,y1]=mapaGeometria().bb, ns=Math.min(40,Math.max(Math.min(HM.W/(x1-x0),HM.H/(y1-y0))*0.5, v.s*f));
  px=px??HM.W/2; py=py??HM.H/2;
  const wx=(px-HM.W/2)/v.s+v.x, wy=(HM.H/2-py)/v.s+v.y;
  v.s=ns; v.x=wx-(px-HM.W/2)/ns; v.y=wy-(HM.H/2-py)/ns; hmDibujar();
}

function hmDibujar(){
  if(!HM.ctx || !HM.W || !HM.datos || !HM.ring) return;
  const ctx=HM.ctx, W=HM.W, H=HM.H, v=HM.v, s=v.s, G=mapaGeometria(), D=HM.datos;
  ctx.setTransform(HM.dpr,0,0,HM.dpr,0,0); ctx.fillStyle="#FAFBF7"; ctx.fillRect(0,0,W,H);
  const X=x=>(x-v.x)*s+W/2, Y=y=>H/2-(y-v.y)*s;
  const vx0=v.x-W/2/s, vx1=v.x+W/2/s, vy0=v.y-H/2/s, vy1=v.y+H/2/s;
  const vis=p=>p.x1>=vx0 && p.x0<=vx1 && p.y1>=vy0 && p.y0<=vy1;
  const traza=(lista,cerrar)=>{ ctx.beginPath(); for(const p of lista){ if(!vis(p)) continue; const f=p.f;
    ctx.moveTo(X(f[0]),Y(f[1])); for(let i=2;i<f.length;i+=2) ctx.lineTo(X(f[i]),Y(f[i+1])); if(cerrar) ctx.closePath(); } };
  ctx.lineJoin="round"; ctx.lineWidth=0.8; ctx.strokeStyle="#C3CCC5"; traza(G.urb,false); ctx.stroke();
  traza(G.edif,true); ctx.fillStyle="#E7ECE4"; ctx.fill(); ctx.lineWidth=1; ctx.strokeStyle="#8A998F"; ctx.stroke();
  for(const i of HM.orden){ const r=G.edif[i]; if(!vis(r)) continue; const f=r.f;
    ctx.beginPath(); ctx.moveTo(X(f[0]),Y(f[1])); for(let q=2;q<f.length;q+=2) ctx.lineTo(X(f[q]),Y(f[q+1])); ctx.closePath();
    ctx.fillStyle=hmColor(HM.ring[i]); ctx.fill(); ctx.strokeStyle="#5a4a44"; ctx.lineWidth=1; ctx.stroke(); }
  ctx.textAlign="center"; ctx.textBaseline="middle";
  G.lab.forEach((l,i)=>{
    if(l.x<vx0||l.x>vx1||l.y<vy0||l.y>vy1) return; const val=HM.lv[i], cx=X(l.x), cy=Y(l.y);
    if(val>0 && !l.anillos.length){ ctx.fillStyle=hmColor(val); ctx.strokeStyle="#5a4a44"; ctx.lineWidth=1; ctx.beginPath(); ctx.arc(cx,cy,5+Math.min(8,Math.sqrt(val)/3),0,6.2832); ctx.fill(); ctx.stroke(); }
    if(i===HM.hover){ ctx.strokeStyle="#147A46"; ctx.lineWidth=2; ctx.beginPath(); ctx.arc(cx,cy,14,0,6.2832); ctx.stroke(); }
    if(s>=1 && val>=1){ ctx.font='700 11px "IBM Plex Mono",monospace'; ctx.lineWidth=3; ctx.strokeStyle="#fffc"; ctx.strokeText(Math.round(val),cx,cy); ctx.fillStyle="#2a1a14"; ctx.fillText(Math.round(val),cx,cy); }
    if(s>=3.5){ ctx.font='600 9px "IBM Plex Mono",monospace'; ctx.fillStyle="#147A46"; ctx.fillText(l.t,cx,cy+(val>=1?12:0)); }
  });
  // leyenda
  const gx=12, gy=H-34, gw=130; const gr=ctx.createLinearGradient(gx,0,gx+gw,0);
  HM_ESCALA.forEach(([t,c])=>gr.addColorStop(t,`rgb(${c})`)); ctx.fillStyle=gr; ctx.fillRect(gx,gy,gw,8); ctx.strokeStyle="#5a4a44"; ctx.lineWidth=.8; ctx.strokeRect(gx,gy,gw,8);
  ctx.font='500 10px "IBM Plex Mono",monospace'; ctx.fillStyle="#5C6B60"; ctx.textAlign="left"; ctx.textBaseline="top"; ctx.fillText("0",gx,gy+10);
  ctx.textAlign="right"; ctx.fillText(Math.round(D.max)+" estudiantes",gx+gw,gy+10);
}

function hmEventos(){
  const cv=HM.cv, pos=e=>{ const r=cv.getBoundingClientRect(); return [e.clientX-r.left,e.clientY-r.top]; };
  cv.addEventListener("pointerdown",e=>{ cv.setPointerCapture(e.pointerId); const [x,y]=pos(e); HM.ptrs.set(e.pointerId,{x,y,x0:x,y0:y,mov:false}); });
  cv.addEventListener("pointermove",e=>{
    const [x,y]=pos(e), p=HM.ptrs.get(e.pointerId);
    if(!p){ // cursor libre: edificio más cercano
      const G=mapaGeometria(), v=HM.v; let best=-1, bd=18*18;
      G.lab.forEach((l,i)=>{ const d=((l.x-v.x)*v.s+HM.W/2-x)**2+(HM.H/2-(l.y-v.y)*v.s-y)**2; if(d<bd){bd=d; best=i;} });
      if(best!==HM.hover){ HM.hover=best; const l=G.lab[best];
        $("#hmEstado").textContent = best<0 ? "Pasa el cursor sobre un edificio" :
          `Edificio ${l.t}${l.n?" · "+l.n:""} — ${Math.round(HM.lv[best])} estudiantes (${HM_ETQ[HM.dia]} ${String(HM.hora).padStart(2,"0")}:00)`;
        hmDibujar(); }
      return; }
    if(HM.ptrs.size===2){ const [a,b]=[...HM.ptrs.values()], dOld=Math.hypot(a.x-b.x,a.y-b.y); p.x=x; p.y=y;
      const dNew=Math.hypot(a.x-b.x,a.y-b.y); if(dOld>0) hmZoom(dNew/dOld,(a.x+b.x)/2,(a.y+b.y)/2); return; }
    if(!p.mov && Math.hypot(x-p.x0,y-p.y0)<4) return;
    p.mov=true; HM.v.x-=(x-p.x)/HM.v.s; HM.v.y+=(y-p.y)/HM.v.s; p.x=x; p.y=y; hmDibujar();
  });
  const fin=e=>HM.ptrs.delete(e.pointerId);
  cv.addEventListener("pointerup",fin); cv.addEventListener("pointercancel",fin);
  cv.addEventListener("wheel",e=>{ e.preventDefault(); const [x,y]=pos(e); hmZoom(Math.exp(-e.deltaY*0.0016),x,y); },{passive:false});
  $("#hmMas").addEventListener("click",()=>hmZoom(1.5)); $("#hmMenos").addEventListener("click",()=>hmZoom(1/1.5));
  $("#hmAjustar").addEventListener("click",hmAjustarVista);
  $("#hmDias").innerHTML=HM_ETQ.map((e,i)=>`<button type="button" data-d="${i}" aria-pressed="${i===HM.dia}">${e}</button>`).join("");
  $("#hmDias").addEventListener("click",e=>{ const b=e.target.closest("button"); if(!b) return; HM.dia=+b.dataset.d;
    $("#hmDias").querySelectorAll("button").forEach(x=>x.setAttribute("aria-pressed",x===b)); hmActualizar(); });
  $("#hmHora").addEventListener("input",e=>{ HM.hora=+e.target.value; hmActualizar(); });
  $("#hmPlay").addEventListener("click",()=>{
    if(HM.timer){ clearInterval(HM.timer); HM.timer=null; $("#hmPlay").textContent="▶"; return; }
    $("#hmPlay").textContent="⏸";
    HM.timer=setInterval(()=>{ HM.hora = HM.hora>=HM.h1 ? HM.h0 : HM.hora+1; $("#hmHora").value=HM.hora; hmActualizar(); },900); });
  $("#hmD").addEventListener("change",e=>{ const n=parseInt(e.target.value,10); HM.Duser = n>0 ? n : null; hmInvalidar(); });
}

function hmActualizar(){
  if(!MATERIAS.size){ $("#hmCobertura").textContent="Esperando los datos del catálogo…"; return; }
  if(!HM.datos){ HM.datos=hmCalcular(); $("#hmD").placeholder=`auto (${HM.datos.cob.auto})`; hmInformes(); }
  hmPreparar(); hmDibujar();
}
function hmInvalidar(){ HM.datos=null; if(HM.cargado && !$("#herrCal").hidden) hmActualizar(); if(typeof movInvalidar==="function") movInvalidar(); if(typeof pobInvalidar==="function") pobInvalidar(); }
function hmIniciar(){
  if(!HM.cargado){
    HM.cargado=true; mapaGeometria();
    HM.cv=$("#hmCanvas"); HM.ctx=HM.cv.getContext("2d");
    new ResizeObserver(hmRedim).observe($("#hmMapa")); hmEventos();
  }
  hmRedim(); hmActualizar();
}

/* ================= Herramientas · Movilidad =================
   Llegadas y salidas netas por hora (cambio en estudiantes en clase), reparto por modo de transporte (ingresado por
   el usuario) y flujos entre edificios al cambio de clase. Los flujos son un modelo: de los que terminan clase en A,
   una fracción φ pasa directo a otra clase, repartida entre los edificios donde empieza clase en proporción a sus estudiantes. */
const MOV = {dia:2, hora:10, fi:50, cargado:false, dat:null, pct:{}};
const MOV_MODOS = [["Caminata",/CAMIN|PIE|PEATON/],["Bicicleta o patineta",/BICI|CICLA|PATIN|SCOOTER/],["TransMilenio",/TRANSMI|\bTM\b/],
  ["SITP / bus",/SITP|BUS|BUSETA|COLECTIVO|ZONAL|ALIMENTADOR/],["Carro particular",/CARRO|AUTO|VEHICULO|CAMIONETA/],["Moto",/MOTO/],
  ["Taxi / app",/TAXI|UBER|DIDI|CABIFY|INDRIVE|APP/],["Otro",/./]];

function movDatos(){
  if(MOV.dat) return MOV.dat;
  if(!HM.datos) HM.datos=hmCalcular();                     // fija también los inscritos por grupo (g._ins)
  const D=HM.datos, mk=()=>Array.from({length:7},()=>Array.from({length:25},()=>new Map()));
  const sale=mk(), entra=mk(), labs=new Set(mapaGeometria().lab.map(l=>l.t));
  const suma=(m,k,v)=>m.set(k,(m.get(k)||0)+v);
  for(const m of MATERIAS.values()){ if(m.libre) continue;
    for(const g of m.grupos.values()){ const n=g._ins!=null?g._ins:D.cob.D;
      for(const s of g.sesiones){ const di=HM_DIAS.indexOf(hmNorm(s.dia)); if(di<0||!(s.fin>s.ini)) continue;
        const cod=hmCodigo(s); if(!(cod&&labs.has(cod))) continue;
        suma(sale[di][Math.min(24,Math.round(s.fin/60))],cod,n); suma(entra[di][Math.min(24,Math.round(s.ini/60))],cod,n); } } }
  return MOV.dat={sale,entra};
}

function movSerie(di){
  const D=HM.datos, NH=D.NH, p=h=>h<HM.h0||h>HM.h1?0:D.totAll[di*NH+(h-HM.h0)], r=[];
  for(let h=HM.h0;h<=HM.h1+1;h++) r.push({h, lleg:Math.max(0,p(h)-p(h-1)), sal:Math.max(0,p(h-1)-p(h))});
  return r;
}

function movActualizar(){
  if(!MATERIAS.size){ $("#movNota").textContent="Esperando los datos del catálogo…"; return; }
  const dat=movDatos(), D=HM.datos, serie=movSerie(MOV.dia), g=mapaGeometria();
  // ---- barras
  const mx=Math.max(1,...serie.map(o=>Math.max(o.lleg,o.sal))), w=340/serie.length; let b="";
  serie.forEach((o,i)=>{ const x=i*w+2, hl=o.lleg/mx*70, hs=o.sal/mx*70;
    b+=`<rect x="${x}" y="${80-hl}" width="${w-4}" height="${hl}" fill="#147A46"/><rect x="${x}" y="80" width="${w-4}" height="${hs}" fill="#B3372E"/>`;
    if(i%2===0) b+=`<text x="${x+(w-4)/2}" y="165" font-size="9" text-anchor="middle" fill="#5C6B60" font-family="IBM Plex Mono,monospace">${o.h}</text>`; });
  $("#movBarras").innerHTML=b+`<line x1="0" x2="340" y1="80" y2="80" stroke="#5C6B60" stroke-width=".6"/><text x="2" y="10" font-size="9" fill="#147A46" font-family="IBM Plex Mono,monospace">llegan · máx. ${Math.round(mx)}</text><text x="2" y="160" font-size="9" fill="#B3372E" font-family="IBM Plex Mono,monospace">salen</text>`;
  const pl=serie.reduce((a,o)=>o.lleg>a.lleg?o:a,serie[0]), ps=serie.reduce((a,o)=>o.sal>a.sal?o:a,serie[0]);
  const f=h=>String(h).padStart(2,"0")+":00", tot=serie.reduce((t,o)=>t+o.lleg,0);
  $("#movPico").innerHTML=`Pico de llegadas (${HM_LARGO[MOV.dia]}): <b>${f(pl.h)}</b>, unos <b>${Math.round(pl.lleg)}</b> estudiantes más en clase que la hora anterior. `+
    `Pico de salidas: <b>${f(ps.h)}</b>, unos <b>${Math.round(ps.sal)}</b>. En el día llegan en total al menos <b>${Math.round(tot)}</b>. `+
    `Son valores netos (cambio en los que están en clase): subestiman a quien llega y se va en la misma hora.`;
  // ---- modos
  const filas=MOV_MODOS.map(([n])=>n), sumaPct=filas.reduce((t,n)=>t+(MOV.pct[n]||0),0);
  document.querySelectorAll("#movModos tr").forEach(tr=>{ const n=tr.dataset.n, q=(MOV.pct[n]||0)/100;
    tr.querySelector("[data-a]").textContent=Math.round(pl.lleg*q); tr.querySelector("[data-s]").textContent=Math.round(ps.sal*q); tr.querySelector("[data-d]").textContent=Math.round(tot*q); });
  $("#movSuma").textContent = sumaPct ? `Suma: ${sumaPct.toFixed(1)} %${Math.abs(sumaPct-100)>1?" (debería ser 100 %)":""}` : "Escribe los porcentajes o pega las respuestas de tu encuesta.";
  // ---- flujos entre edificios
  const h=MOV.hora, fi=Math.max(0,Math.min(100,MOV.fi))/100, sa=dat.sale[MOV.dia][h], en=dat.entra[MOV.dia][h];
  const S=[...sa.values()].reduce((a,v)=>a+v,0), E=[...en.values()].reduce((a,v)=>a+v,0);
  $("#movFlujoT").textContent=`Principales desplazamientos entre edificios · ${HM_LARGO[MOV.dia]} al cambio de las ${f(h)}`;
  const nom=c=>{ const l=g.lab.find(x=>x.t===c); return l&&l.n?`${c} · ${l.n}`:c; };
  if(!S||!E) $("#movFlujos").innerHTML='<div class="herr-vacio">A esa hora no terminan y empiezan clases en edificios ubicados en el mapa.</div>';
  else{ const T=Math.min(fi*S,E), fl=[];
    for(const [a,va] of sa) for(const [c,vc] of en) if(a!==c) fl.push([a,c,T*(va/S)*(vc/E)]);
    fl.sort((x,y)=>y[2]-x[2]);
    $("#movFlujos").innerHTML='<div class="herr-tabla-w"><table class="herr-tabla"><thead><tr><th>Desde</th><th>Hacia</th><th>Estudiantes</th></tr></thead><tbody>'+
      fl.slice(0,10).map(([a,c,v])=>`<tr><td style="white-space:normal">${esc(nom(a))}</td><td style="white-space:normal">${esc(nom(c))}</td><td>${Math.round(v)}</td></tr>`).join("")+
      `</tbody></table></div><p class="gen-ayuda">Salen de clase ${Math.round(S)} estudiantes en edificios del mapa y empiezan ${Math.round(E)}; se supone que el ${Math.round(fi*100)} % de los que salen pasa directo a otra clase.</p>`; }
  $("#movNota").innerHTML=`<b>Límites.</b> Solo cuenta estudiantes en clase (sin docentes, administrativos ni visitantes), con inscritos medidos en ${D.cob.grpMed} de ${D.cob.grp} grupos y ${D.cob.D} supuestos en el resto; el reparto por modo y el % que pasa directo a otra clase son datos tuyos, no medidos aquí.`;
}

function movIniciar(){
  if(!MOV.cargado){
    MOV.cargado=true;
    $("#movDias").innerHTML=HM_ETQ.map((e,i)=>`<button type="button" data-d="${i}" aria-pressed="${i===MOV.dia}">${e}</button>`).join("");
    $("#movDias").addEventListener("click",e=>{ const b=e.target.closest("button"); if(!b) return; MOV.dia=+b.dataset.d;
      $("#movDias").querySelectorAll("button").forEach(x=>x.setAttribute("aria-pressed",x===b)); movActualizar(); });
    $("#movHora").innerHTML=Array.from({length:16},(_,i)=>i+7).map(h=>`<option value="${h}"${h===MOV.hora?" selected":""}>${String(h).padStart(2,"0")}:00</option>`).join("");
    $("#movHora").addEventListener("change",e=>{ MOV.hora=+e.target.value; movActualizar(); });
    $("#movFi").addEventListener("input",e=>{ const n=parseFloat(e.target.value); MOV.fi=Number.isFinite(n)?n:50; movActualizar(); });
    $("#movModos").innerHTML=MOV_MODOS.map(([n])=>`<tr data-n="${n}"><td>${n}</td><td><input data-k="${n}" inputmode="decimal" aria-label="Porcentaje ${n}"></td><td class="mono" data-a>—</td><td class="mono" data-s>—</td><td class="mono" data-d>—</td></tr>`).join("");
    $("#movModos").addEventListener("input",e=>{ const k=e.target.dataset.k; if(!k) return; const v=parseFloat(String(e.target.value).replace(",","."));
      MOV.pct[k]=Number.isFinite(v)&&v>0?v:0; movActualizar(); });
    $("#movCalcPct").addEventListener("click",()=>{
      const lineas=$("#movPegar").value.split(/\r?\n/).map(t=>hmNorm(t).trim()).filter(Boolean); if(!lineas.length) return;
      const cuenta={}; for(const l of lineas){ const m=MOV_MODOS.find(([,re])=>re.test(l)); cuenta[m[0]]=(cuenta[m[0]]||0)+1; }
      MOV.pct={}; for(const [n] of MOV_MODOS){ const v=100*(cuenta[n]||0)/lineas.length; MOV.pct[n]=+v.toFixed(1);
        $("#movModos").querySelector(`input[data-k="${n}"]`).value=v?v.toFixed(1):""; }
      movActualizar(); });
  }
  movActualizar();
}
function movInvalidar(){ MOV.dat=null; if(MOV.cargado && !$("#herrMov").hidden) movActualizar(); }

/* ================= Herramientas · Población sintética =================
   Estudiantes ficticios por cohorte (plan + semestre). Una «unidad» es una asignatura (o un componente, en las
   multicomponente) de la que el estudiante toma exactamente un grupo. Objetivo de cada grupo = inscritos estimados,
   escalados si la asignatura es compartida con otros planes (la cohorte solo absorbe una parte). */
const POB = {malla:"", res:null, cargado:false};
const pobRnd = sem => { let a=(sem>>>0)||1; return ()=>{ a|=0; a=a+0x6D2B79F5|0; let t=Math.imul(a^a>>>15,1|a); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; }; };
const pobChoca = (A,B)=>{ for(const a of A.ses) for(const b of B.ses) if(a.dia===b.dia && a.ini<b.fin && b.ini<a.fin) return true; return false; };

function pobCohortes(){
  const por=new Map();
  for(const m of MATERIAS.values()){ if(m.libre) continue; const k=nc(m.codigo), a=por.get(k); if(!a||m.grupos.size>a.grupos.size) por.set(k,m); }
  const out=[], bySem=new Map();
  for(const [cod,d] of Object.entries(PENSUM)){ if(d.opt) continue; const m=por.get(cod); if(!m) continue;
    (bySem.get(d.sem)||bySem.set(d.sem,[]).get(d.sem)).push(m); }
  for(const [sem,ms] of [...bySem].sort((a,b)=>a[0]-b[0])) out.push({id:`civil-${sem}`,plan:"Ingeniería Civil",sem,mats:ms});
  for(const l of POB.malla.split(/\r?\n/)){ const t=l.split(/[;\t,]/).map(x=>x.trim()); if(t.length<3) continue;
    const [plan,sem,cod]=t, m=por.get(nc(cod)); if(!m) continue;
    const id=`malla-${plan}-${sem}`; let c=out.find(x=>x.id===id); if(!c) out.push(c={id,plan,sem,mats:[]}); if(!c.mats.includes(m)) c.mats.push(m); }
  return out.filter(c=>c.mats.length);
}

function pobUnidades(coh){
  const D=HM.datos.cob.D, U=[];
  for(const m of coh.mats){
    const familias = m.multi ? [...m.familias.values()].map(f=>f.grupos) : [[...m.grupos.keys()]];
    for(const nombres of familias){
      const grupos=nombres.map(n=>m.grupos.get(n)).filter(g=>g && g.sesiones.length)
        .map(g=>({g,mat:m,n:g._ins!=null?g._ins:D,a:0,alumnos:new Set(),
                  ses:g.sesiones.filter(x=>x.fin>x.ini).map(x=>({dia:hmNorm(x.dia),ini:x.ini,fin:x.fin}))}));
      if(grupos.length) U.push({mat:m,grupos,Ts:grupos.reduce((t,x)=>t+x.n,0)});
    }
  }
  return U;
}

function pobGenerarCohorte(coh, Nuser, rnd){
  const U=pobUnidades(coh); if(!U.length) return null;
  const Ts=U.map(u=>u.Ts).sort((a,b)=>a-b), N=Nuser>0?Nuser:Math.max(1,Math.round(Ts[Ts.length>>1]));
  for(const u of U){ u.k=u.Ts>N?N/u.Ts:1; u.prob=u.Ts<N?u.Ts/N:1; for(const x of u.grupos) x.t=x.n*u.k; }
  const orden=[...U].sort((a,b)=>a.grupos.length-b.grupos.length||b.Ts-a.Ts);
  const E=[]; let omitidas=0;
  const dispon=(st,u,excluir)=>u.grupos.filter(x=>x!==excluir && !st.el.some(y=>y!==excluir && y.mat!==undefined && pobChoca(x,y)));
  const asignar=(st,u,x)=>{ x.a++; x.alumnos.add(st); st.el.push(x); st.u.set(u,x); };
  for(let i=0;i<N;i++){ const st={id:i+1,coh,el:[],u:new Map(),faltan:[]}; E.push(st);
    for(const u of orden){ if(rnd()>u.prob){ omitidas++; continue; }
      const c=dispon(st,u); if(!c.length){ st.faltan.push(u); continue; }
      const w=c.map(x=>Math.max(x.t-x.a,0)+0.02*x.t+1e-6); let r=rnd()*w.reduce((a,b)=>a+b,0), j=0; while(j<c.length-1 && (r-=w[j])>0) j++;
      asignar(st,u,c[j]); } }
  // relleno: las asignaturas que quedaron sin grupo por cruces van a grupos con déficit que no choquen
  for(const st of E) for(const u of [...st.faltan]){ const c=dispon(st,u).filter(x=>x.t-x.a>0.5).sort((a,b)=>(b.t-b.a)-(a.t-a.a));
    if(c.length){ asignar(st,u,c[0]); st.faltan.splice(st.faltan.indexOf(u),1); } }
  // rebalanceo: de grupos sobrecargados a grupos con déficit de la misma unidad
  let iter=0, movidos=0;
  for(;iter<40;iter++){ let mv=0;
    for(const u of U){ const sobre=u.grupos.filter(x=>x.a-x.t>0.5);
      for(const x of sobre){ const lista=[...x.alumnos].sort(()=>rnd()-0.5);
        for(const st of lista){ if(x.a-x.t<=0.5) break;
          const c=u.grupos.filter(y=>y!==x && y.t-y.a>0.5 && !st.el.some(z=>z!==x && pobChoca(y,z))).sort((a,b)=>(b.t-b.a)-(a.t-a.a));
          if(!c.length) continue; const y=c[0];
          x.a--; x.alumnos.delete(st); st.el.splice(st.el.indexOf(x),1); y.a++; y.alumnos.add(st); st.el.push(y); st.u.set(u,y); mv++; } } }
    movidos+=mv; if(!mv) break; }
  return {coh,U,E,N,omitidas,iter,movidos};
}

function pobMetricas(R){
  let sAbs=0,sT=0,ok=0,ng=0,sSS=0,sTT=0,tm=0; const filas=[];
  for(const r of R) for(const u of r.U) for(const x of u.grupos){ const e=x.a-x.t; sAbs+=Math.abs(e); sT+=x.t; ng++; tm+=x.t;
    if(Math.abs(e)<=Math.max(2,0.1*x.t)) ok++; filas.push({cod:u.mat.codigo,nom:u.mat.nombre,g:x.g.grupo,t:x.t,a:x.a,e}); }
  const media=tm/Math.max(1,ng); for(const f of filas){ sSS+=(f.a-f.t)**2; sTT+=(f.t-media)**2; }
  return {err:sT?sAbs/sT:0, ok:ng?ok/ng:0, r2:sTT?1-sSS/sTT:1, ng, filas};
}

function pobHuecos(R){
  const hist=[0,0,0,0,0], lim=[0,20,60,120,1e9]; let estud=0, huecosTot=0, minHuecos=0, dias=0, completos=0;
  for(const r of R) for(const st of r.E){ estud++; if(!st.faltan.length) completos++;
    const porDia=new Map();
    for(const x of st.el) for(const s of x.ses){ (porDia.get(s.dia)||porDia.set(s.dia,[]).get(s.dia)).push(s); }
    for(const l of porDia.values()){ dias++; l.sort((a,b)=>a.ini-b.ini); let fin=l[0].fin;
      for(let i=1;i<l.length;i++){ const gap=l[i].ini-fin; if(gap>0){ huecosTot++; minHuecos+=gap;
          const b=gap<=20?1:gap<=60?2:gap<=120?3:4; hist[b]++; } else hist[0]++; fin=Math.max(fin,l[i].fin); } } }
  return {hist,estud,huecosTot,minHuecos,dias,completos};
}

function pobIniciar(){
  if(!POB.cargado){
    POB.cargado=true;
    $("#pobGen").addEventListener("click",pobEjecutar);
    $("#pobMallaOk").addEventListener("click",()=>{ POB.malla=$("#pobMalla").value; pobListar(); });
    $("#pobCsv").addEventListener("click",pobCsv);
  }
  pobListar();
}
function pobListar(){
  if(!MATERIAS.size){ $("#pobRes").innerHTML='<div class="herr-vacio">Esperando los datos del catálogo…</div>'; return; }
  const cs=pobCohortes(), act=$("#pobCoh").value;
  $("#pobCoh").innerHTML='<option value="*">Todas las cohortes</option>'+cs.map(c=>`<option value="${c.id}">${c.plan} · ${c.sem===0?"nivelación":"semestre "+c.sem} (${c.mats.length} asignaturas)</option>`).join("");
  if([...$("#pobCoh").options].some(o=>o.value===act)) $("#pobCoh").value=act;
}
function pobInvalidar(){ POB.res=null; if(POB.cargado && !$("#herrPob").hidden) pobListar(); }

function pobEjecutar(){
  if(!MATERIAS.size) return;
  if(!HM.datos) HM.datos=hmCalcular();
  const cs=pobCohortes(), sel=$("#pobCoh").value, lista=sel==="*"?cs:cs.filter(c=>c.id===sel);
  const N=parseInt($("#pobN").value,10)||0, rnd=pobRnd(parseInt($("#pobSem").value,10)||1);
  const R=lista.map(c=>pobGenerarCohorte(c,N,rnd)).filter(Boolean);
  if(!R.length){ $("#pobRes").innerHTML='<div class="herr-vacio">Esa cohorte no tiene asignaturas con grupos y horario.</div>'; return; }
  POB.res=R; $("#pobCsv").disabled=false;
  const m=pobMetricas(R), h=pobHuecos(R), pct=v=>(100*v).toFixed(1)+" %", tot=h.hist.reduce((a,b)=>a+b,0)||1;
  const nombres=["Seguidas (sin hueco)","Hasta 20 min","21–60 min","1–2 h","Más de 2 h"];
  const peores=[...m.filas].sort((a,b)=>Math.abs(b.e)-Math.abs(a.e)).slice(0,10);
  $("#pobRes").innerHTML=
   `<div class="herr-cifras">
      <div class="herr-cifra dest"><span>Estudiantes ficticios</span><b>${h.estud}</b></div>
      <div class="herr-cifra"><span>Con horario completo</span><b>${pct(h.completos/h.estud)}</b></div>
      <div class="herr-cifra"><span>Grupos a ±10 % (o ±2)</span><b>${pct(m.ok)}</b></div>
      <div class="herr-cifra"><span>Error total</span><b>${pct(m.err)}</b></div>
      <div class="herr-cifra"><span>R² grupos</span><b>${m.r2.toFixed(3)}</b></div>
      <div class="herr-cifra"><span>Rebalanceo</span><b style="font-size:.9rem">${R.reduce((t,r)=>t+r.movidos,0)} movidos · ${Math.max(...R.map(r=>r.iter))+1} rondas</b></div></div>
    <h4 class="mov-h">Huecos entre clases (por día con clase)</h4>
    <div class="pob-barras">${h.hist.map((v,i)=>`<div><span>${nombres[i]}</span><i style="width:${100*v/tot}%"></i><b>${pct(v/tot)}</b></div>`).join("")}</div>
    <p class="gen-ayuda">${(h.huecosTot/h.estud).toFixed(1)} huecos por estudiante y semana, ${(h.minHuecos/h.estud/60).toFixed(1)} horas de hueco en total; ${(h.dias/h.estud).toFixed(1)} días con clase.</p>
    <h4 class="mov-h">Grupos que peor ajustaron</h4>
    <div class="herr-tabla-w"><table class="herr-tabla"><thead><tr><th>Asignatura</th><th>Grupo</th><th>Objetivo</th><th>Asignados</th><th>Dif.</th></tr></thead><tbody>${
      peores.map(f=>`<tr><td style="white-space:normal">${esc(f.nom)}</td><td>${esc(f.g)}</td><td>${f.t.toFixed(1)}</td><td>${f.a}</td><td>${f.e>0?"+":""}${f.e.toFixed(1)}</td></tr>`).join("")}</tbody></table></div>
    <h4 class="mov-h" style="margin-top:12px">Ejemplos de estudiantes ficticios</h4>
    <div class="gen-ayuda">${R[0].E.slice(0,3).map(st=>`<b>#${st.id}</b> (${esc(st.coh.plan)}, ${st.coh.sem===0?"nivelación":"sem. "+st.coh.sem}): `+
      st.el.map(x=>esc(x.mat.nombre)+" "+esc(x.g.grupo.replace(/^\(\d+\)\s*/,"")?x.g.grupo:x.g.grupo)).join("; ")).join("<br>")}</div>
    <p class="gen-ayuda"><b>Cómo leerlo.</b> El tamaño de cada cohorte es la mediana de inscritos de sus asignaturas. En asignaturas compartidas con otros planes el objetivo se escala a lo que la cohorte puede absorber, así que el ajuste compara proporciones entre grupos, no totales. Es un modelo: no sabe quién cursa qué en realidad.</p>`;
}

function pobCsv(){
  if(!POB.res) return; const L=["estudiante,plan,semestre,codigo,asignatura,grupo"]; let id=0;
  for(const r of POB.res) for(const st of r.E){ id++; for(const x of st.el)
    L.push([`S${id}`,r.coh.plan,r.coh.sem,x.mat.codigo,x.mat.nombre,x.g.grupo].map(v=>/[",\n]/.test(String(v))?`"${String(v).replace(/"/g,'""')}"`:v).join(",")); }
  const url=URL.createObjectURL(new Blob(["\ufeff"+L.join("\r\n")],{type:"text/csv;charset=utf-8"}));
  const a=document.createElement("a"); a.href=url; a.download="poblacion_sintetica.csv"; document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url),1000);
}

/*PRIVADO-JS:fin*/

/* ================= Herramientas privadas (contenido cifrado) =================
   Mapa de calor, Movilidad y Población sintética viajan cifradas (AES-256-GCM, clave derivada de la contraseña con
   PBKDF2) dentro de #privadoCifrado. Sin la contraseña, su código y sus pantallas no están en esta página. */
const PRIV = {api:null, abriendo:false};
const privFn = n => window[n] || (PRIV.api && PRIV.api[n]) || null;
const privLlamar = n => { const f=privFn(n); if(f) f(); };
async function privDescifrar(clave){
  const d=JSON.parse(document.getElementById("privadoCifrado").textContent), b=t=>Uint8Array.from(atob(t),c=>c.charCodeAt(0));
  const base=await crypto.subtle.importKey("raw",new TextEncoder().encode(clave),"PBKDF2",false,["deriveKey"]);
  const k=await crypto.subtle.deriveKey({name:"PBKDF2",salt:b(d.salt),iterations:d.iter,hash:"SHA-256"},base,{name:"AES-GCM",length:256},false,["decrypt"]);
  const claro=await crypto.subtle.decrypt({name:"AES-GCM",iv:b(d.iv)},k,b(d.ct));     // falla si la contraseña no es la correcta
  return JSON.parse(new TextDecoder().decode(claro));
}
function privCandados(abierto){
  document.querySelectorAll('.herr-nav button[data-herr="herrCal"],.herr-nav button[data-herr="herrMov"],.herr-nav button[data-herr="herrPob"]').forEach(b=>{
    b.textContent=b.textContent.replace(/\s*[🔒🔓]$/u,"")+(abierto?" 🔓":" 🔒"); });
}
function privCompuerta(id,fn){
  const caja=$("#"+id); if(caja.querySelector(".priv-gate")) return;
  caja.innerHTML=`<div class="priv-gate"><p><b>🔒 Herramienta privada</b></p><p class="gen-ayuda">Escribe la contraseña para abrirla.</p>
    <input type="password" autocomplete="current-password" aria-label="Contraseña" placeholder="Contraseña">
    <div class="herr-acc" style="justify-content:center"><button type="button" class="pri">Desbloquear</button></div><p class="herr-err" role="alert"></p></div>`;
  const inp=caja.querySelector("input"), btn=caja.querySelector("button"), err=caja.querySelector(".herr-err");
  const probar=async()=>{
    if(!inp.value || PRIV.abriendo) return; PRIV.abriendo=true; btn.disabled=true; err.textContent="Verificando…";
    try{
      const p=await privDescifrar(inp.value);
      for(const [pid,html] of Object.entries(p.paneles)) $("#"+pid).innerHTML=html;
      PRIV.api=new Function(p.js)(); privCandados(true);
      const f=privFn(fn); if(f) f();
    }catch(e){ err.textContent=window.crypto&&crypto.subtle?"Contraseña incorrecta.":"Este navegador no permite descifrar aquí (hace falta https)."; inp.select(); }
    PRIV.abriendo=false; btn.disabled=false;
  };
  btn.addEventListener("click",probar); inp.addEventListener("keydown",e=>{ if(e.key==="Enter") probar(); }); inp.focus();
}
function privAbrir(id,fn){ const f=privFn(fn); if(f) f(); else privCompuerta(id,fn); }
// en la versión cifrada las funciones no existen todavía: se marcan las pestañas con candado
if(!window.hmIniciar && document.getElementById("privadoCifrado")) privCandados(false);


/* ================= Respuestas del libro (sin spoilers) =================
   Para añadir otro capítulo: agrega un objeto a RESP_DATA. Cada problema es
   [número, "(a) ...|(b) ..."]; usa _{x} para subíndice y ^{x} para superíndice. */
const RESP_DATA = [
 {id:"1", titulo:"Capítulo 1 · Tensión, compresión y cortante", secciones:[
  {id:"1.2", titulo:"Esfuerzo normal y deformación unitaria normal", p:[
   ["1.2.1","(a) σ_{AB} = 1443 psi|(b) P_{2} = 1487.5 lbs|(c) t_{BC} = 0.5 in"],
   ["1.2.2","(a) σ = 65 MPa|(b) ε = 4.652 × 10^{−4}"],
   ["1.2.3","(a) R_{B} = 127.3 lb (en voladizo), 191.3 lb (frenos en V); σ_{c} = 204 psi (en voladizo), 306 psi (frenos en V)|(b) σ_{cable} = 26,946 psi (los dos)"],
   ["1.2.4","(a) δ = 0.220 mm|(b) P = 34.6 kN"],
   ["1.2.5","(a) σ_{C} = 2.128 ksi; x_{C} = 19.22 in, y_{C} = 19.22 in"],
   ["1.2.6","σ_{t} = 133 MPa"],
   ["1.2.7","σ_{1} = 25.5 ksi; σ_{2} = 35.8 ksi"],
   ["1.2.8","σ_{c} = 5.21 MPa"],
   ["1.2.9","(a) T = 184 lb, σ = 10.8 ksi|(b) ε_{cable} = 5 × 10^{−4}"],
   ["1.2.10","(a) T = 819 N, σ = 74.5 MPa|(b) ε_{cable} = 4.923 × 10^{−4}"],
   ["1.2.11","(a) T_{1} = 5877 lb, T_{2} = 4679 lb, T_{3} = 7159 lb|(b) σ_{1} = 49 ksi, σ_{2} = 39 ksi, σ_{3} = 60 ksi"],
   ["1.2.12","(a) σ_{x} = γω^{2}(L^{2} − x^{2})/2g|(b) σ_{máx} = γω^{2}L^{2}/2g"],
   ["1.2.13","(a) T_{AB} = 1620 lb, T_{BC} = 1536 lb, T_{CD} = 1640 lb|(b) σ_{AB} = 13,501 psi, σ_{BC} = 12,799 psi, σ_{CD} = 13,667 psi"],
   ["1.2.14","(a) T_{AQ} = T_{BQ} = 50.5 kN|(b) σ = 166 MPa"]]},
  {id:"1.3", titulo:"Propiedades mecánicas de los materiales", p:[
   ["1.3.1","(a) L_{máx} = 11,800 ft|(b) L_{máx} = 13,500 ft"],
   ["1.3.2","(a) L_{máx} = 7900 m|(b) L_{máx} = 8330 m"],
   ["1.3.3","Porcentaje de alargamiento = 6.5, 24.0, 39.0; Porcentaje de reducción = 8.1, 37.9, 74.9; Frágil, dúctil, dúctil"],
   ["1.3.4","11.9 × 10^{3} m; 12.7 × 10^{3} m; 6.1 × 10^{3} m; 6.5 × 10^{3} m; 23.9 × 10^{3} m"],
   ["1.3.5","σ ≈ 31 ksi"],
   ["1.3.6","σ_{pl} ≈ 47 MPa, Pendiente ≈ 2.4 GPa, σ_{Y} ≈ 53 MPa; Frágil"],
   ["1.3.7","σ_{pl} ≈ 65,000 psi, Pendiente ≈ 30 × 10^{6} psi, σ_{Y} ≈ 69,000 psi, σ_{U} ≈ 113,000 psi; Alargamiento = 6%, Reducción = 31%"]]},
  {id:"1.4", titulo:"Elasticidad, plasticidad y termofluencia", p:[
   ["1.4.1","0.13 in más larga"],
   ["1.4.2","4.0 mm más larga"],
   ["1.4.3","(a) 2.809 in|(b) 31.8 ksi"],
   ["1.4.4","(a) 2.966 mm|(b) 180 MPa"],
   ["1.4.5","(b) 0.71 in|(c) 0.58 in|(d) 49 ksi"]]},
  {id:"1.5", titulo:"Elasticidad lineal, ley de Hooke y relación de Poisson", p:[
   ["1.5.1","P_{máx} = 157 k"],
   ["1.5.2","P = 27.4 kN (tensión)"],
   ["1.5.3","P = −15.708 kips"],
   ["1.5.4","ΔL = 1.886 mm; porcentaje de decremento en área de sección transversal = 0.072%"],
   ["1.5.5","Δd = −1.56 × 10^{−4} in, P = 2.154 kips"],
   ["1.5.6","(a) E = 104 GPa|(b) ν = 0.34"],
   ["1.5.7","(a) Δd_{BC(interior)} = 8 × 10^{−4} in|(b) ν_{latón} = 0.34|(c) Δt_{AB} = 2.732 × 10^{−4} in, Δd_{AB(interior)} = 1.366 × 10^{−4} in"],
   ["1.5.8","ΔV = 9789 mm^{3}"]]},
  {id:"1.6", titulo:"Esfuerzo cortante y deformación unitaria cortante", p:[
   ["1.6.1","σ_{b} = 7.04 ksi, τ_{prom} = 10.756 ksi"],
   ["1.6.2","σ_{b} = 139.86 MPa; P_{últ} = 144.45 kN"],
   ["1.6.3","(a) τ = 12.732 ksi|(b) σ_{bf} = 20 ksi; σ_{bg} = 26.667 ksi"],
   ["1.6.4","(a) A_{x} = 254.6 N, A_{y} = 1072 N, B_{x} = −254.6 N|(b) A_{resultante} = 1101.8 N|(c) τ = 5.48 MPa, σ_{b} = 6.886 MPa"],
   ["1.6.5","(a) τ_{máx} = 2979 psi|(b) σ_{bmáx} = 936 psi"],
   ["1.6.6","T_{1} = 13.176 kN, T_{2} = 10.772 kN, τ_{1prom} = 25.888 MPa, τ_{2prom} = 21.166 MPa, σ_{b1} = 7.32 MPa, σ_{b2} = 5.985 MPa"],
   ["1.6.7","(a) Resultante = 1097 lb|(b) σ_{b} = 4999 psi|(c) τ_{tuerca} = 2793 psi, τ_{pl} = 609 psi"],
   ["1.6.8","G = 2.5 MPa"],
   ["1.6.9","(a) γ_{prom} = 0.004|(b) V = 89.6 k"],
   ["1.6.10","(a) γ_{prom} = 0.50|(b) δ = 4.50 mm"],
   ["1.6.11","(a) τ_{prom} = 6050 psi|(b) σ_{b} = 9500 psi"],
   ["1.6.12","τ_{prom} = 42.9 MPa"],
   ["1.6.13","(a) A_{x} = 0, A_{y} = 170 lb, M_{A} = 4585 in-lb|(b) B_{x} = 253.6 lb, B_{y} = 160 lb, B_{res} = 299.8 lb, C_{x} = −B_{x}|(c) τ_{B} = 3054 psi, τ_{C} = 1653 psi|(d) σ_{bB} = 4797 psi, σ_{bC} = 3838 psi"],
   ["1.6.14","Para una bicicleta con L/R = 1.8: (a) T = 1440 N|(b) τ_{prom} = 147 MPa"],
   ["1.6.15","(a) τ = P/(2πrh)|(b) δ = P/(2πhG) ln(b/d)"],
   ["1.6.16","(a) A_{x} = 0, B_{y} = 0, A_{y} = 490 kN; F_{BC} = 0, F_{AB} = 490 kN, F_{AC} = −693 kN|(b) τ_{p} = 963 MPa|(c) σ_{b} = 1361 MPa"],
   ["1.6.17","(a) O_{x} = 12.679 lb, O_{y} = 1.294 lb, O_{res} = 12.745 lb|(b) τ_{bO} = 519 psi, σ_{bO} = 816 psi|(c) τ = 362 psi"],
   ["1.6.18","(a) F_{s} = 154 N, σ = 3.06 MPa|(b) τ_{prom} = 1.96 MPa|(c) σ_{b} = 1.924 MPa"],
   ["1.6.19","(a) P = 394.6 lb|(b) C_{x} = 374 lb, C_{y} = −237 lb, C_{res} = 443 lb|(c) τ = 18,038 psi, σ_{bC} = 4722 psi"]]},
  {id:"1.7", titulo:"Esfuerzos y cargas permisibles", p:[
   ["1.7.1","P_{perm} = 3140 lb"],
   ["1.7.2","T_{máx} = 5216 kN·m"],
   ["1.7.3","P_{perm} = 607 lb"],
   ["1.7.4","(a) Tubo BC (fluencia): P_{a} = 11 kN|(b) P_{a} (fluencia) = 7.6 kN|(c) Tubo AB (fluencia): P_{a} = 17.2 kN"],
   ["1.7.5","P = 294 k"],
   ["1.7.6","(a) F = 1.171 kN|(b) Cortante: F_{a} = 2.863 kN"],
   ["1.7.7","W_{máx} = 5110 lb"],
   ["1.7.8","(a) F_{A} = √2 T, F_{B} = 2 T, F_{C} = T|(b) Cortante en A: W_{máx} = 59.5 kN"],
   ["1.7.9","P_{a} = 10.21 kips"],
   ["1.7.10","C_{últ} = 5739 N; P_{máx} = 445 N"],
   ["1.7.11","W_{máx} = 0.305 kips"],
   ["1.7.12","Rige cortante en remaches en CG y CD controla: P_{perm} = 45.8 kN"],
   ["1.7.13","(a) P_{a} = σ_{a}(0.587 d^{2})|(b) P_{a} = 21.6 kips"],
   ["1.7.14","P_{perm} = 96.5 kN"],
   ["1.7.15","p_{máx} = 11.98 psf"],
   ["1.7.16","(a) P_{perm} = σ_{c}(πd^{2}/4)√(1 − (R/L)^{2})|(b) P_{perm} = 9.77 kN"]]},
  {id:"1.8", titulo:"Diseño para cargas axiales y cortante directo", p:[
   ["1.8.1","(a) d_{mín} = 3.751 in|(b) d_{mín} = 4.006 in"],
   ["1.8.2","(a) d_{mín} = 225 mm|(b) d_{mín} = 242 mm"],
   ["1.8.3","(a) d_{mín} = 0.704 in|(b) d_{mín} = 0.568 in"],
   ["1.8.4","d_{mín} = 63.3 mm"],
   ["1.8.5","d_{mín} = 0.651 in"],
   ["1.8.6","(b) A_{mín} = 435 mm^{2}"],
   ["1.8.7","d_{mín} = 0.372 in"],
   ["1.8.8","d_{mín} = 5.59 mm"],
   ["1.8.9","n = 11.6, o 12 pernos"],
   ["1.8.10","(d_{2})_{mín} = 131 mm"],
   ["1.8.11","A_{c} = 1.189 in^{2}"],
   ["1.8.12","(a) t_{mín} = 18.8 mm, utilice t = 20 mm|(b) D_{mín} = 297 mm"],
   ["1.8.13","(a) σ_{DF} = 10.375 ksi < σ_{perm}; σ_{bF} = 378 psi < σ_{ba}|(b) nuevo σ_{BC} = 25 ksi para incrementar barra BC a 1/4 in de diámetro; incremento de diámetro de arandela en B a 1.5625 in"],
   ["1.8.14","(a) d_{m} = 24.7 mm|(b) P_{máx} = 49.4 kN"],
   ["1.8.15","θ = arccos 1/√3 = 54.7°"]]}
 ]},
 {id:"2", titulo:"Capítulo 2 · Elementos cargados axialmente", secciones:[
  {id:"2.2", titulo:"Cambios de longitud de elementos cargados axialmente", p:[
   ["2.2.1","δ = 6W/(5k)"],
   ["2.2.2","(a) δ = 12.5 mm|(b) n = 5.8"],
   ["2.2.3","(a) δ_{c}/δ_{s} = 1.67|(b) d_{c}/d_{s} = 1.29"],
   ["2.2.4","h = 13.4 mm"],
   ["2.2.5","h = L − πp_{máx}d^{2}/4k"],
   ["2.2.6","x = 118 mm"],
   ["2.2.7","δ_{C} = 16P/9k"],
   ["2.2.8","(a) δ_{B} = 2.5 mm|(b) P_{máx} = 390 kN"],
   ["2.2.9","P_{máx} = 72.3 N"],
   ["2.2.10","(a) x = 134.7 mm|(b) k_{1} = 0.204 N/mm|(c) b = 74.1 mm|(d) k_{3} = 0.638 N/mm"],
   ["2.2.11","(a) t_{c,mín} = 0.024 in|(b) δ_{r} = 0.031 in|(c) h_{mín} = 0.049 in"],
   ["2.2.12","δ_{A} = 0.200 mm, δ_{D} = 0.880 mm"],
   ["2.2.13","θ = 35.1°, δ = 1.78 in"],
   ["2.2.14","θ = 35.1°, δ = 44.5 in"]]},
  {id:"2.3", titulo:"Cambios de longitud en barras no uniformes", p:[
   ["2.3.1","δ = 0.0276 in"],
   ["2.3.2","(a) δ = 0.675 mm|(b) P_{máx} = 267 kN"],
   ["2.3.3","(a) δ = 0.0131 in (alargamiento)|(b) P = 1310 lb"],
   ["2.3.4","(a) δ = 7PL/6Ebt|(b) δ = 0.500 mm"],
   ["2.3.5","(a) δ = 7PL/6Ebt|(b) δ = 0.021 in"],
   ["2.3.6","(a) δ_{AC} = 3.72 mm|(b) P_{0} = 44.2 kN"],
   ["2.3.7","(a) δ = 0.0589 in|(b) δ = 0.0501 in"],
   ["2.3.8","(a) d_{máx} = 23.871 mm|(b) b = 132.33 mm|(c) x = 14.1 mm"],
   ["2.3.9","(a) δ = PL/2EA|(b) σ_{c} = Py/AL"],
   ["2.3.10","(a) δ_{2–4} = 0.024 mm|(b) P_{máx} = 8.154 kN|(c) L_{2} = 9.156 mm"],
   ["2.3.11","(a) R_{1} = −3P/2|(b) N_{1} = 3P/2 (tensión), N_{2} = P/2 (tensión)|(c) x = L/3|(d) δ_{2} = 2PL/3EA|(e) β = 1/11"],
   ["2.3.12","(a) δ_{C} = W(L^{2} − h^{2})/2EAL|(b) δ_{B} = WL/2EA|(c) β = 3"],
   ["2.3.13","(b) δ = 0.010 in"],
   ["2.3.14","δ = 2PH/3Eb^{2}"],
   ["2.3.15","δ = 2WL/πd^{2}E"],
   ["2.3.16","(a) δ = 2.185 mm|(b) δ = 6.736 mm"],
   ["2.3.17","δ = 11.14 ft"]]},
  {id:"2.4", titulo:"Estructuras estáticamente indeterminadas", p:[
   ["2.4.1","(a) P = 1330 lb|(b) P_{perm} = 1300 lb"],
   ["2.4.2","(a) P = 104 kN|(b) P_{máx} = 116 kN"],
   ["2.4.3","(a) P_{B}/P = 3/11|(b) σ_{B}/σ_{A} = 1/2|(c) Razón = 1"],
   ["2.4.4","(a) Si x ≤ L/2, R_{A} = (−3PL)/(2(x + 3L)), R_{B} = −P(2x + 3L)/(2(x + 3L)); si x ≥ L/2, R_{A} = (−P(x + L))/(x + 3L), R_{B} = (−2PL)/(x + 3L)|(b) Si x ≤ L/2, δ = PL(2x + 3L)/[(x + 3L)Eπd^{2}]; si x ≥ L/2, δ = 8PL(x + L)/[3(x + 3L)Eπd^{2}]|(c) x = 3L/10 o x = −2L/3|(d) R_{B} = −0.434 P, R_{A} = −0.566 P|(e) R_{B} = ρgπd^{2}L/8, R_{A} = 3 ρgπd^{2}L/32"],
   ["2.4.5","(a) 41.7%|(b) σ_{M} = 32.7 ksi, σ_{O} = 51.4 ksi"],
   ["2.4.6","(a) δ = 1.91 mm|(b) δ = 1.36 mm|(c) δ = 2.74 mm"],
   ["2.4.7","(a) R_{A} = 2R_{D} = 2P/3|(b) δ_{B} = 2δ_{C} = PL/6EA_{1}"],
   ["2.4.8","(a) R_{A} = 10.5 kN a la izquierda, R_{D} = 2.0 kN a la derecha|(b) F_{BC} = 15.0 kN (compresión)"],
   ["2.4.9","(b) σ_{a} = 1610 psi (compresión), σ_{s} = 9350 psi (tensión)"],
   ["2.4.10","(a) R_{A} = (37/70) ρgAL, R_{C} = (19/70) ρgAL|(b) δ_{B} = (−17/70) ρgL^{2}/E|(c) σ_{B} = −ρgL/14, σ_{C} = −19 ρgL/35"],
   ["2.4.11","(a) P_{1} = PE_{1}/(E_{1} + E_{2})|(b) e = b(E_{2} − E_{1})/[2(E_{2} + E_{1})]|(c) σ_{1}/σ_{2} = E_{1}/E_{2}"],
   ["2.4.12","(a) P_{perm} = 1504 N|(b) P_{perm} = 820 N|(c) P_{perm} = 703 N"],
   ["2.4.13","d_{2} = 0.338 in, L_{2} = 48.0 in"],
   ["2.4.14","δ_{AC} = 0.176 mm"],
   ["2.4.15","(a) σ_{C} = 10,000 psi, σ_{D} = 12,500 psi|(b) δ_{B} = 0.0198 in"],
   ["2.4.16","P_{máx} = 1800 N"],
   ["2.4.17","σ_{s} = 3 ksi, σ_{b} = 2 ksi, σ_{c} = 2 ksi"]]},
  {id:"2.5", titulo:"Efectos térmicos, desajustes y deformaciones previas", p:[
   ["2.5.1","σ = 11,700 psi"],
   ["2.5.2","T = 40.3°C"],
   ["2.5.3","ΔT = 185°F"],
   ["2.5.4","(a) ΔT = 24°C|(b) horquilla: σ_{bc} = 42.412 MPa; arandela: σ_{bw} = 51 MPa"],
   ["2.5.5","(a) σ_{c} = Eα(ΔT_{B})/4|(b) σ_{c} = Eα(ΔT_{B})/[4(EA/kL) + 1]"],
   ["2.5.6","(a) N = 51.78 kN, máx. σ_{c} = 26.37 MPa, δ_{C} = −0.314 mm|(b) N = 31.24 kN, máx. σ_{c} = 15.91 MPa, δ_{C} = −0.546 mm"],
   ["2.5.7","δ = 0.123 in"],
   ["2.5.8","ΔT = 34°C"],
   ["2.5.9","τ = 15.0 ksi"],
   ["2.5.10","P_{perm} = 39.5 kN"],
   ["2.5.11","(a) T_{A} = 400 lb, T_{B} = 200 lb|(b) T_{A} = 454 lb, T_{B} = 92 lb|(c) ΔT = 153°F"],
   ["2.5.12","(a) σ = 98 MPa|(b) T = 35°C"],
   ["2.5.13","(a) σ = −957 psi|(b) F_{k} = 3006 lb (C)|(c) σ = −2560 psi"],
   ["2.5.14","s = PL/6EA"],
   ["2.5.15","(a) P_{1} = 231.4 kips; R_{A} = −55.2 k, R_{B} = 55.2 k|(b) P_{2} = 145.1 k; R_{A} = −55.2 k, R_{B} = 55.2 k|(c) Para P_{1}, τ_{máx} = 13.393 ksi; para P_{2}, τ_{máx} = 19.444 ksi|(d) ΔT = 65.8°F; R_{A} = 0, R_{B} = 0|(e) R_{A} = −55.2 k, R_{B} = 55.2 k"],
   ["2.5.16","(a) R_{A} = [−s + α ΔT (L_{1} + L_{2})]/[(L_{1}/EA_{1}) + (L_{2}/EA_{2}) + (1/k_{3})], R_{D} = −R_{A}|(b) δ_{B} = α ΔT (L_{1}) − R_{A} (L_{1}/EA_{1}), δ_{C} = α ΔT (L_{1} + L_{2}) − R_{A} [(L_{1}/EA_{1}) + (L_{2}/EA_{2})]"],
   ["2.5.17","T_{B} = 660 lb, T_{C} = 780 lb"],
   ["2.5.18","P_{perm} = 1.8 MN"],
   ["2.5.19","(a) σ_{p} = −0.196 ksi, σ_{r} = 3.42 ksi|(b) δ_{b} = 2.736 in, τ_{c} = 0.285 ksi"],
   ["2.5.20","σ_{p} = 25.0 MPa"],
   ["2.5.21","σ_{p} = 2400 psi"],
   ["2.5.22","(a) P_{B} = 25.367 kN, P_{s} = −P_{B}|(b) S_{req} = 25.674 mm|(c) δ_{final} = 0.35 mm"],
   ["2.5.23","(a) F_{k} = −0.174 k|(b) F_{r} = 0.174 k|(c) L_{f} = 12.009 in|(d) ΔT = 141.9°F"],
   ["2.5.24","σ_{s} = 500 MPa (tensión), σ_{c} = 10 MPa (compresión)"],
   ["2.5.25","(a) F_{k} = 0.174 k|(b) F_{r} = −0.174 k|(c) L_{f} = 11.991 in|(d) ΔT = −141.6°F"]]},
  {id:"2.6", titulo:"Esfuerzos sobre secciones inclinadas", p:[
   ["2.6.1","P_{máx} = 42,600 lb"],
   ["2.6.2","d_{mín} = 6.813 mm"],
   ["2.6.3","P_{máx} = 24,000 lb"],
   ["2.6.4","(a) ΔT_{máx} = −46°C|(b) ΔT = +9.93°C"],
   ["2.6.5","(a) τ_{máx} = 10,800 psi|(b) ΔT_{máx} = −49.9°F|(c) ΔT = +75.9°F"],
   ["2.6.6","(a) σ_{máx} = 84.0 MPa|(b) τ_{máx} = 42.0 MPa"],
   ["2.6.7","(a) σ_{máx} = 18,000 psi|(b) τ_{máx} = 9000 psi"],
   ["2.6.8","Elemento A: σ_{x} = 105 MPa (compresión)|Elemento B: τ_{máx} = 52.5 MPa"],
   ["2.6.9","N_{AB} = 90 kips (C)|(a) σ_{x} = −10.91 ksi|(b) σ_{θ} = −8.18 ksi, τ_{θ} = 4.72 ksi|(c) σ_{θ} = −5.45 ksi, τ_{θ} = 5.45 ksi"],
   ["2.6.10","(a) (1) σ_{x} = −945 kPa; (2) σ_{θ} = −807 kPa, τ_{θ} = 334 kPa; (3) σ_{θ} = −472 kPa, τ_{θ} = 472 kPa; σ_{máx} = −945 kPa, τ_{máx} = −472 kPa|(b) σ_{máx} = −378 kPa, τ_{máx} = −189 kPa"],
   ["2.6.11","(a) τ_{pq} = 1154 psi|(b) σ_{pq} = −1700 psi, σ(pq + π/2) = −784 psi|(c) P_{máx} = 14688 lb"],
   ["2.6.12","(a) ΔT_{máx} = 31.3°C|(b) σ_{pq} = −21.0 MPa (compresión), τ_{pq} = 30 MPa (sentido contrario al de las manecillas del reloj)|(c) β = 0.62"],
   ["2.6.13","N_{AC} = 10 kips; d_{mín} = 1.42 in"],
   ["2.6.14","(a) σ_{θ} = 0.57 MPa, τ_{θ} = −1.58 MPa|(b) α = 33.3°|(c) α = 26.6°"],
   ["2.6.15","(a) θ = 35.26°, τ_{θ} = −7070 psi|(b) σ_{máx} = 15,000 psi, τ_{máx} = 7500 psi"],
   ["2.6.16","σ_{θ1} = 54.9 MPa, σ_{θ2} = 18.3 MPa, τ_{θ} = −31.7 MPa"],
   ["2.6.17","σ_{máx} = 10,000 psi, τ_{máx} = 5000 psi"],
   ["2.6.18","(a) θ = 30.96°|(b) P_{máx} = 1.53 kN"],
   ["2.6.19","(a) ΔT_{máx} = 21.7°F|(b) ΔT_{máx} = 25.3°F"]]},
  {id:"2.7", titulo:"Energía de deformación", p:[
   ["2.7.1","(a) U = 23P^{2}L/12EA|(b) U = 125 in-lb"],
   ["2.7.2","(a) U = 5P^{2}L/4πEd^{2}|(b) U = 1.036 J"],
   ["2.7.3","U = 5040 in-lb"],
   ["2.7.4","(c) U = P^{2}L/2EA + PQL/2EA + Q^{2}L/4EA"],
   ["2.7.5","Aluminio: 171 psi, 1740 in"],
   ["2.7.6","(a) U = P^{2}L/EA|(b) δ_{B} = 2PL/EA"],
   ["2.7.7","(a) U_{1} = 0.0375 in-lb|(b) U_{2} = 2.57 in-lb|(c) U_{3} = 2.22 in-lb"],
   ["2.7.8","(a) U = 5kδ^{2}|(b) δ = W/10k|(c) F_{1} = 3W/10, F_{2} = 3W/20, F_{3} = W/10"],
   ["2.7.9","(a) U = P^{2}L/(2Et(b_{2} − b_{1})) ln(b_{2}/b_{1})|(b) δ = PL/(Et(b_{2} − b_{1})) ln(b_{2}/b_{1})"],
   ["2.7.10","(a) P_{1} = 270 kN|(b) δ = 1.321 mm|(c) U = 243 J"],
   ["2.7.11","(a) x = 2s, P = 2(k_{1} + k_{2})s|(b) U_{1} = (2k_{1} + k_{2})s^{2}"],
   ["2.7.12","(a) U = 6.55 J|(b) δ_{C} = 168.8 mm"]]},
  {id:"2.8", titulo:"Carga de impacto", p:[
   ["2.8.1","(a) δ_{máx} = 0.0361 in|(b) σ_{máx} = 22,600 psi|(c) Factor de impacto = 113"],
   ["2.8.2","(a) δ_{máx} = 6.33 mm|(b) σ_{máx} = 359 MPa|(c) Factor de impacto = 160"],
   ["2.8.3","(a) δ_{máx} = 0.0312 in|(b) σ_{máx} = 26,000 psi|(c) Factor de impacto = 130"],
   ["2.8.4","(a) δ_{máx} = 215 mm|(b) Factor de impacto = 3.9"],
   ["2.8.5","(a) δ_{máx} = 29.21 in|(b) Factor de impacto = 4.6"],
   ["2.8.6","v = 13.1 m/s"],
   ["2.8.7","h_{máx} = 8.55 in"],
   ["2.8.8","L_{mín} = 9.25 m"],
   ["2.8.9","L_{mín} = 500 in"],
   ["2.8.10","v_{máx} = 5.40 m/s"],
   ["2.8.11","δ_{máx} = 11.0 in"],
   ["2.8.12","L = 25.5 m"],
   ["2.8.13","(a) Factor de impacto = 1 + (1 + 2EA/W)^{1/2}|(b) 10"],
   ["2.8.14","σ_{máx} = 33.3 MPa"]]},
  {id:"2.10", titulo:"Concentraciones de esfuerzos", p:[
   ["2.10.1","(a) σ_{máx} ≈ 6.2 ksi y 6.9 ksi|(b) σ_{máx} ≈ 11.0 ksi y 9.0 ksi"],
   ["2.10.2","(a) σ_{máx} ≈ 26 MPa y 29 MPa|(b) σ_{máx} ≈ 25 MPa y 22 MPa"],
   ["2.10.3","P_{máx} = σ_{t}bt/3"],
   ["2.10.4","σ_{máx} ≈ 46 MPa"],
   ["2.10.5","σ_{máx} ≈ 6100 psi"],
   ["2.10.6","(a) No, lo debilita; P_{1} = 25.1 kN; P_{2} ≈ 14.4 kN|(b) d_{0} ≈ 15.1 mm"],
   ["2.10.7","d_{máx} ≈ 0.51 in"]]},
  {id:"2.11", titulo:"Comportamiento no lineal", p:[
   ["2.11.2","(a) δ_{C} = 1.67 mm|(b) δ_{C} = 5.13 mm|(c) δ_{C} = 11.88 mm"],
   ["2.11.3","(b) P = 17.7 k"],
   ["2.11.4","Para P = 30 kN: δ = 6.2 mm; para P = 40 kN: δ = 12.0 mm"],
   ["2.11.5","Para P = 24 k: δ = 0.18 in; para P = 40 k: δ = 0.68 in"],
   ["2.11.6","Para P = 3.2 kN: δ_{B} = 4.85 mm; para P = 4.8 kN: δ_{B} = 17.3 mm"]]},
  {id:"2.12", titulo:"Análisis elastoplástico", p:[
   ["2.12.1","P_{Y} = P_{P} = 2σ_{Y}A sen θ"],
   ["2.12.2","P_{P} = 201 kN"],
   ["2.12.3","(a) P_{P} = 5σ_{Y}A"],
   ["2.12.4","P_{P} = 2σ_{Y}A(1 + sen α)"],
   ["2.12.5","P_{P} = 47.9 k"],
   ["2.12.6","P_{P} = 82.5 kN"],
   ["2.12.7","P_{P} = 20.4 k"],
   ["2.12.8","(a) P_{Y} = σ_{Y}A, δ_{Y} = 3σ_{Y}L/2E|(b) P_{P} = 4σ_{Y}A/3, δ_{P} = 3σ_{Y}L/E"],
   ["2.12.9","(a) P_{Y} = σ_{Y}A, δ_{Y} = σ_{Y}L/E|(b) P_{P} = 5σ_{Y}A/4, δ_{P} = 2σ_{Y}L/E"],
   ["2.12.10","(a) W_{Y} = 28.8 kN, δ_{Y} = 125 mm|(b) W_{P} = 48 kN, δ_{P} = 225 mm"],
   ["2.12.11","(a) P_{Y} = 70.1 k, δ_{Y} = 0.01862 in|(b) P_{P} = 104.3 k, δ_{P} = 0.02862 in"]]}
 ]},
 {id:"3", titulo:"Capítulo 3 · Torsión", secciones:[
  {id:"3.2", titulo:"Deformaciones torsionales de una barra circular", p:[
   ["3.2.1","d_{máx} = 0.413 in"],
   ["3.2.2","L_{mín} = 162.9 mm"],
   ["3.2.3","(a) γ_{1} = 267 × 10^{−6} radianes|(b) r_{2,mín} = 2.2 in"],
   ["3.2.4","(a) γ_{1} = 393 × 10^{−6} radianes|(b) r_{2,máx} = 50.9 mm"],
   ["3.2.5","(a) γ_{1} = 195 × 10^{−6} radianes|(b) r_{2,máx} = 2.57 in"]]},
  {id:"3.3", titulo:"Barras circulares de materiales linealmente elásticos", p:[
   ["3.3.1","τ_{máx} = 8340 psi"],
   ["3.3.2","(a) τ_{máx} = 23.8 MPa|(b) θ = 9.12°/m"],
   ["3.3.3","(a) τ_{máx} = 18,300 psi|(b) φ = 3.32°"],
   ["3.3.4","(a) k_{T} = 2059 N·m|(b) τ_{máx} = 27.9 MPa, γ_{máx} = 997 × 10^{−6} radianes"],
   ["3.3.5","L_{mín} = 38.0 in"],
   ["3.3.6","T_{máx} = 6.03 N·m, φ = 2.20°"],
   ["3.3.7","τ_{máx} = 15,930 psi; γ_{máx} = 0.00509 radianes; G = 3.13 × 10^{6} psi"],
   ["3.3.8","T_{máx} = 9164 N·m"],
   ["3.3.9","τ_{máx} = 4840 psi"],
   ["3.3.10","d_{mín} = 63.3 mm"],
   ["3.3.11","(a) τ_{2} = 5170 psi|(b) τ_{1} = 3880 psi|(c) θ = 0.00898°/in"],
   ["3.3.12","(a) τ_{2} = 30.1 MPa|(b) τ_{1} = 20.1 MPa|(c) θ = 0.306°/m"],
   ["3.3.13","d_{mín} = 2.50 in"],
   ["3.3.14","d_{mín} = 64.4 mm"],
   ["3.3.15","(a) T_{1,máx} = 4.602 in-kips|(b) T_{1,máx} = 4.314 in-kips|(c) par de torsión: 6.25%, peso: 25%"],
   ["3.3.16","(a) φ = 5.19°|(b) d = 88.4 mm|(c) razón = 0.524"],
   ["3.3.17","r_{2} = 1.40 in"]]},
  {id:"3.4", titulo:"Torsión no uniforme", p:[
   ["3.4.1","(a) τ_{máx} = 7600 psi|(b) φ_{C} = 0.16°"],
   ["3.4.2","(a) τ_{barra} = 79.6 MPa, τ_{tubo} = 32.3 MPa|(b) φ_{A} = 9.43°"],
   ["3.4.3","(a) τ_{máx} = 4.653 ksi|(b) φ_{D} = 0.98°"],
   ["3.4.4","T_{perm} = 459 N·m"],
   ["3.4.5","d_{1} = 0.818 in"],
   ["3.4.6","d = 77.5 mm"],
   ["3.4.7","(a) d = 1.78 in|(b) d = 1.83 in"],
   ["3.4.8","d_{B}/d_{A} = 1.45"],
   ["3.4.9","Mínimo d_{A} = 2.52 in"],
   ["3.4.10","Mínimo d_{B} = 48.6 mm"],
   ["3.4.11","(a) R_{1} = −3T/2|(b) T_{1} = 1.5T, T_{2} = 0.5T|(c) x = 7L/17|(d) φ_{2} = (12/17)(TL/GI_{P})"],
   ["3.4.12","φ = 3TL/2πGtd_{A}^{3}"],
   ["3.4.13","(a) φ = 2.79°|(b) φ = 2.21°"],
   ["3.4.14","(a) R_{1} = −T/2|(b) φ_{3} = (19/8) · TL/(πGtd^{3})"],
   ["3.4.15","φ_{D} = (4Fd/πG) [ L_{1}/(t_{01}d_{01}^{3}) + ∫_{0}^{L_{2}} L_{2}^{4} dx / ((d_{01}L_{2} − d_{01}x + d_{03}x)^{3}(t_{01}L_{2} − t_{01}x + t_{03}x)) + L_{3}/(t_{03}d_{03}^{3}) ]|φ_{D} = 0.142°"],
   ["3.4.16","(a) τ_{máx} = 16tL/πd^{3}|(b) φ = 16tL^{2}/πGd^{4}"],
   ["3.4.17","(a) τ_{máx} = 8t_{A}L/πd^{3}|(b) φ = 16t_{A}L^{2}/3πGd^{4}"],
   ["3.4.18","(a) R_{A} = −T_{0}/6|(b) T_{AB}(x) = (T_{0}/6 − (x^{2}/L^{2})T_{0}), 0 ≤ x ≤ L/2; T_{BC}(x) = −[((x − L)/L)^{2} · T_{0}/3], L/2 ≤ x ≤ L|(c) φ_{C} = T_{0}L/144GI_{P}|(d) τ_{máx} = (8/3π) T_{0}/d_{AB}^{3}"],
   ["3.4.19","(a) L_{máx} = 4.42 m|(b) φ = 170°"],
   ["3.4.20","(a) T_{0,máx} = τ_{p,perm}(πd_{2}d_{p}^{2}/4)|(b) T_{0,máx} = τ_{t,perm}[π(d_{3}^{4} − d_{2}^{4})/16d_{3}]; T_{0,máx} = τ_{t,perm}[π(d_{2}^{4} − d_{1}^{4})/16d_{2}]|(c) φ_{C,máx} = τ_{p,perm}(8d_{2}d_{p}^{2}/G)|φ_{C,máx} = τ_{t,perm}(2(d_{3}^{4} − d_{2}^{4})/(Gd_{3})) [ L_{A}/(d_{3}^{4} − d_{2}^{4}) + L_{B}/(d_{2}^{4} − d_{1}^{4}) ]|φ_{C,máx} = τ_{t,perm}(2(d_{2}^{4} − d_{1}^{4})/(Gd_{2})) [ L_{A}/(d_{3}^{4} − d_{2}^{4}) + L_{B}/(d_{2}^{4} − d_{1}^{4}) ]"]]},
  {id:"3.5", titulo:"Esfuerzos y deformaciones en cortante puro", p:[
   ["3.5.1","(a) σ_{máx} = 6280 psi|(b) T = 74,000 lb-in"],
   ["3.5.2","(a) ε_{máx} = 320 × 10^{−6}|(b) σ_{máx} = 51.2 MPa|(c) T = 20.0 kN·m"],
   ["3.5.3","(a) d_{1} = 2.40 in|(b) φ = 2.20°|(c) γ_{máx} = 1600 × 10^{−6} rad"],
   ["3.5.4","G = 30.0 GPa"],
   ["3.5.5","T = 4200 lb-in"],
   ["3.5.6","d_{mín} = 37.7 mm"],
   ["3.5.7","d_{1} = 0.60 in"],
   ["3.5.8","d_{2} = 79.3 mm"],
   ["3.5.9","(a) τ_{máx} = 5090 psi|(b) γ_{máx} = 432 × 10^{−6} rad"],
   ["3.5.10","(a) τ_{máx} = 23.9 MPa|(b) γ_{máx} = 884 × 10^{−6} rad"]]},
  {id:"3.7", titulo:"Transmisión de potencia por ejes circulares", p:[
   ["3.7.1","(a) τ_{máx} = 4950 psi|(b) d_{mín} = 3.22 in"],
   ["3.7.2","(a) τ_{máx} = 50.0 MPa|(b) d_{mín} = 32.3 mm"],
   ["3.7.3","(a) H = 6560 hp|(b) El esfuerzo cortante se reduce a la mitad"],
   ["3.7.4","(a) τ_{máx} = 16.8 MPa|(b) P_{máx} = 267 kW"],
   ["3.7.5","d_{mín} = 4.28 in"],
   ["3.7.6","d_{mín} = 110 mm"],
   ["3.7.7","Mínimo d_{1} = 1.221d"],
   ["3.7.8","P_{máx} = 91.0 kW"],
   ["3.7.9","d = 2.75 in"],
   ["3.7.10","d = 53.4 mm"]]},
  {id:"3.8", titulo:"Elementos de torsión estáticamente indeterminados", p:[
   ["3.8.1","φ_{máx} = 3T_{0}L/5GI_{P}"],
   ["3.8.2","(a) x = L/4|(b) φ_{máx} = T_{0}L/8GI_{P}"],
   ["3.8.3","φ_{máx} = 2bτ_{perm}/Gd"],
   ["3.8.4","P_{perm} = 2710 N"],
   ["3.8.5","(T_{0})_{máx} = 3680 lb-in"],
   ["3.8.6","(T_{0})_{máx} = 150 N·m"],
   ["3.8.7","(a) a/L = d_{A}/(d_{A} + d_{B})|(b) a/L = d_{A}^{4}/(d_{A}^{4} + d_{B}^{4})"],
   ["3.8.8","T_{A} = t_{0}L/6, T_{B} = t_{0}L/3"],
   ["3.8.9","x = 30.12 in"],
   ["3.8.10","(a) τ_{1} = 32.7 MPa, τ_{2} = 49.0 MPa|(b) φ = 1.030°|(c) k_{T} = 22.3 kN·m"],
   ["3.8.11","(a) τ_{1} = 1790 psi, τ_{2} = 2690 psi|(b) φ = 0.354°|(c) k_{T} = 809 k-in"],
   ["3.8.12","T_{máx} = 1520 N·m"],
   ["3.8.13","T_{máx} = 9.13 k-in"],
   ["3.8.14","(a) T_{1,perm} = 9.51 N·m|(b) T_{2,perm} = 6.35 N·m|(c) T_{3,perm} = 7.41 N·m|(d) T_{máx} = 6.35 N·m"],
   ["3.8.15","(a) T_{A} = 15,292 in-lb, T_{B} = 24,708 in-lb|(b) T_{A} = 8734 in-lb, T_{B} = 31,266 in-lb"],
   ["3.8.16","(a) T_{B} = (Gβ/L)(I_{PA}I_{PB}/(I_{PA} + I_{PB})), T_{A} = −T_{B}|(b) β_{máx} = τ_{p,perm}(L/4G)[((I_{PB} + I_{PA})/(I_{PA}I_{PB})) · d_{B}πd_{p}^{2}]|(c) β_{máx} = τ_{t,perm}(2L/Gd_{A})((I_{PA} + I_{PB})/I_{PB}); β_{máx} = τ_{t,perm}(2L/Gd_{B})((I_{PA} + I_{PB})/I_{PA})|(d) β_{máx} = σ_{b,perm}(L/G)[((I_{PB} + I_{PA})(d_{A} − t_{A}) · d_{p}t_{A})/(I_{PA}I_{PB})]; β_{máx} = σ_{b,perm}(L/G)[((I_{PB} + I_{PA})(d_{B} − t_{B}) · d_{p}t_{B})/(I_{PA}I_{PB})]"]]},
  {id:"3.9", titulo:"Energía de deformación en torsión y cortante puro", p:[
   ["3.9.1","(a) U = 32.0 in-lb|(b) φ = 0.775°"],
   ["3.9.2","(a) U = 5.36 J|(b) φ = 1.53°"],
   ["3.9.3","U = 22.6 in-lb"],
   ["3.9.4","U = 1.84 J"],
   ["3.9.5","(c) U_{3} = T^{2}L/2GI_{P} + TtL^{2}/2GI_{P} + t^{2}L^{3}/6GI_{P}"],
   ["3.9.6","U = 19T_{0}^{2}L/32GI_{P}"],
   ["3.9.7","φ = T_{0}L_{A}L_{B}/[G(L_{B}I_{PA} + L_{A}I_{PB})]"],
   ["3.9.8","U = t_{0}^{2}L^{3}/40GI_{P}"],
   ["3.9.9","(a) U = T^{2}L(d_{A} + d_{B})/(πGtd_{A}^{2}d_{B}^{2})|(b) φ = 2TL(d_{A} + d_{B})/(πGtd_{A}^{2}d_{B}^{2})"],
   ["3.9.10","U = β^{2}GI_{PA}I_{PB}/(2L(I_{PA} + I_{PB}))"],
   ["3.9.11","φ = (2n/15d^{2})√(2πI_{m}L/G); τ_{máx} = (n/15d)√(2πGI_{m}/L)"]]},
  {id:"3.10", titulo:"Tubos de pared delgada", p:[
   ["3.10.1","(a) τ_{aprox} = 6310 psi|(b) τ_{exacto} = 6830 psi"],
   ["3.10.2","t_{mín} = πd/64"],
   ["3.10.3","(a) τ = 1250 psi|(b) φ = 0.373°"],
   ["3.10.4","(a) τ = 9.17 MPa|(b) φ = 0.140°"],
   ["3.10.5","U_{1}/U_{2} = 2"],
   ["3.10.6","τ = 35.0 MPa, φ = 0.570°"],
   ["3.10.7","τ = 2390 psi, θ = 0.00480°/in"],
   ["3.10.8","τ = T√3/9b^{2}t, θ = 2T/9Gb^{3}t"],
   ["3.10.9","(a) φ_{1}/φ_{2} = 1 + 1/4β^{2}"],
   ["3.10.10","τ = 2T(1 + β)^{2}/tL_{m}^{2}β"],
   ["3.10.11","t_{mín} = 0.140 in"],
   ["3.10.12","(a) t = 6.66 mm|(b) t = 7.02 mm"]]},
  {id:"3.11", titulo:"Concentraciones de esfuerzos en torsión", p:[
   ["3.11.1","T_{máx} ≈ 6200 lb-in"],
   ["3.11.2","R_{mín} ≈ 4.0 mm"],
   ["3.11.3","Para D_{1} = 0.8 in: τ_{máx} ≈ 6400 psi"],
   ["3.11.4","D_{2} ≈ 115 mm; límite inferior"],
   ["3.11.5","D_{1} ≈ 1.31 in"]]}
 ]},
 {id:"4", titulo:"Capítulo 4 · Fuerzas cortantes y momentos flectores (incompleto)", secciones:[
  {id:"4.3", titulo:"Fuerzas cortantes y momentos flectores", p:[
   ["4.3.1","V = 333 lb, M = 50667 lb-in"],
   ["4.3.2","V = −0.9375 kN, M = 4.125 kN·m"],
   ["4.3.3","V = 0, M = 0"],
   ["4.3.4","V = 7.0 kN, M = −9.5 kN·m"],
   ["4.3.5","V = −1810 lb, M = −12,580 lb-ft"],
   ["4.3.6","V = −1.0 kN, M = −7.0 kN·m"],
   ["4.3.7","b/L = 1/2"],
   ["4.3.8","M = 108 N·m"],
   ["4.3.9","N = P sen θ, V = P cos θ, M = Pr sen θ"],
   ["4.3.10","V = −6.04 kN, M = 15.45 kN·m"],
   ["4.3.11","P = 1200 lb"],
   ["4.3.12","V = −4.167 kN, M = 75 kN·m"],
   ["4.3.13","(a) V_{B} = 6000 lb, M_{B} = 9000 lb-ft|(b) V_{m} = 0, M_{m} = 21,000 lb-ft"],
   ["4.3.14","N = 21.6 kN (compresión), V = 7.2 kN, M = 50.4 kN·m"],
   ["4.3.15","V_{máx} = 91wL^{2}α/30g, M_{máx} = 229wL^{3}α/75g"]]},
  {id:"4.5", titulo:"Diagramas de fuerza cortante y momento flector", p:[
   ["4.5.1","V_{máx} = P, M_{máx} = Pa"],
   ["4.5.2","V_{máx} = M_{0}/L, M_{máx} = M_{0}a/L"],
   ["4.5.3","V_{máx} = qL/2, M_{máx} = −3qL^{2}/8"],
   ["4.5.4","V_{máx} = P, M_{máx} = PL/4"],
   ["4.5.5","V_{máx} = −2P/3, M_{máx} = PL/9"],
   ["4.5.6","V_{máx} = 2M_{1}/L, M_{máx} = 7 M_{1}/3"],
   ["4.5.7","V_{máx} = P/2, M_{máx} = 3PL/8"],
   ["4.5.8","V_{máx} = P, M_{máx} = −Pa"],
   ["4.5.9","V_{máx} = qL/2, M_{máx} = 5qL^{2}/72"],
   ["4.5.10","V_{máx} = −q_{0}L/2, M_{máx} = −q_{0}L^{2}/6"],
   ["4.5.11","R_{B} = 206.67 lb, R_{A} = 73.33 lb|V_{máx} = −206.67 lb, M_{máx} = 2933.33 lb-in"],
   ["4.5.12","V_{máx} = 1200 N, M_{máx} = 960 N·m"],
   ["4.5.13","V_{máx} = 200 lb, M_{máx} = −1600 lb-ft"],
   ["4.5.14","V_{máx} = 4.5 kN, M_{máx} = −11.33 kN·m"],
   ["4.5.15","V_{máx} = −1300 lb, M_{máx} = −28,800 lb-in"],
   ["4.5.16","V_{máx} = 15.338 kN, M_{máx} = 9.802 kN·m"],
   ["4.5.17","El primer caso tiene el momento máximo más grande (6/5 PL)"],
   ["4.5.18","El tercer caso tiene el momento máximo más grande (6/5 PL)"],
   ["4.5.19","V_{máx} = 900 lb, M_{máx} = −900 lb-ft"],
   ["4.5.20","V_{máx} = −10.0 kN, M_{máx} = 16.0 kN·m"],
   ["4.5.21","Dos casos tienen el mismo momento máximo (PL)"],
   ["4.5.22","V_{máx} = 32.97 kN, M_{máx} = −61.15 kN·m"],
   ["4.5.23","V_{máx} = −800 lb, M_{máx} = 4800 lb-ft"],
   ["4.5.24","M_{Az} = −PL (en el sentido de las manecillas del reloj); A_{x} = 0, A_{y} = 0; C_{y} = (1/12)P (hacia arriba), D_{y} = (1/6)P (hacia la izquierda)|V_{máx} = P/12, M_{máx} = PL"],
   ["4.5.25","V_{máx} = 6.25 k, M_{máx} = 46.875 k-ft"],
   ["4.5.26","V_{máx} = 4.6 kN, M_{máx} = −6.24 kN·m"],
   ["4.5.27","V_{máx} = −432.857 lb, M_{máx} = 776.47 lb-ft"],
   ["4.5.28","V_{máx} = −2.8 kN, M_{máx} = 1.450 kN·m"],
   ["4.5.29","a = 0.5858L, V_{máx} = 0.2929qL, M_{máx} = 0.02145qL^{2}"],
   ["4.5.30","V_{máx} = 2.5 kN, M_{máx} = 5.0 kN·m"],
   ["4.5.31","M_{A} = −q_{0}L^{2}/6 (en el sentido de las manecillas del reloj), A_{x} = 0, B_{y} = q_{0}L/6 (hacia arriba)|V_{máx} = −q_{0}L/2, M_{máx} = q_{0}L^{2}/6"],
   ["4.5.32","M_{máx} = 12 kN·m"],
   ["4.5.33","M_{máx} = M_{pos} = 2448 lb-ft, M_{neg} = −2160 lb-ft"],
   ["4.5.34","V_{máx} = −w_{0}L/3, M_{máx} = −w_{0}L^{2}/12"],
   ["4.5.35","M_{A} = −7w_{0}L^{2}/60 (en el sentido de las manecillas del reloj), A_{x} = −3 w_{0}L/10 (hacia la izquierda), A_{y} = −3 w_{0}L/20 (hacia abajo), C_{y} = w_{0}L/12 (hacia arriba), D_{y} = w_{0}L/6 (hacia arriba)|V_{máx} = −3w_{0}L/20, M_{máx} = −7w_{0}L^{2}/60"],
   ["4.5.36","(a) x = 9.6 m, V_{máx} = 28 kN|(b) x = 4.0 m, M_{máx} = 78.4 kN·m"],
   ["4.5.37","A_{x} = 50.38 lb (a la derecha), A_{y} = 210 lb (hacia arriba), B_{x} = −50.38 lb (a la izquierda)|N_{máx} = −214.8 lb, V_{máx} = −47.5 lb, M_{máx} = 270 lb-ft"],
   ["4.5.38","(a) A_{x} = −q_{0}L/2 (hacia la izquierda) [la respuesta continúa en la página siguiente]"]]}
 ]}
];
const respEstado = {cap:0, sec:"todas", q:"", listo:false, hechos:new Set()};
function respFmt(t){
  return t.replace(/&/g,"&amp;").replace(/</g,"&lt;")
          .replace(/_\{([^}]*)\}/g,"<sub>$1</sub>").replace(/\^\{([^}]*)\}/g,"<sup>$1</sup>");
}
function respParseParts(s){
  return s.split("|").map(x=>{ const m=x.match(/^\(([a-z])\)\s*(.*)$/); return m?{l:"("+m[1]+")",t:m[2]}:{l:"",t:x}; });
}
function respGuardar(){ try{ localStorage.setItem("respResueltos", JSON.stringify([...respEstado.hechos])); }catch(e){} }
function respProgreso(){
  const cap = RESP_DATA[respEstado.cap]; let tot=0, ok=0;
  cap.secciones.forEach(s=>s.p.forEach(([n])=>{ tot++; if(respEstado.hechos.has(n)) ok++; }));
  document.getElementById("respProg").textContent = ok+" / "+tot+" resueltos";
}
function respPintar(){
  const cap = RESP_DATA[respEstado.cap], q = respEstado.q.trim().toLowerCase();
  const chips = document.getElementById("respChips");
  chips.innerHTML = "";
  [{id:"todas",titulo:"Todas"}, ...cap.secciones].forEach(s=>{
    const b = document.createElement("button"); b.type="button"; b.className="resp-chip";
    b.textContent = s.id==="todas" ? "Todas" : s.id;
    if(s.titulo && s.id!=="todas") b.title = s.titulo;
    b.setAttribute("aria-pressed", String(respEstado.sec===s.id));
    b.addEventListener("click", ()=>{ respEstado.sec=s.id; respPintar(); });
    chips.appendChild(b);
  });
  const cont = document.getElementById("respLista"); cont.innerHTML = "";
  let visibles = 0;
  cap.secciones.forEach(sec=>{
    if(respEstado.sec!=="todas" && respEstado.sec!==sec.id) return;
    const probs = sec.p.filter(([n])=> !q || n===q || n.startsWith(q) || n.startsWith(q+"."));
    if(!probs.length) return;
    const wrap = document.createElement("div"); wrap.className="resp-sec";
    wrap.innerHTML = `<h3><b>${sec.id}</b><span>${respFmt(sec.titulo)}</span></h3><div class="resp-grid"></div>`;
    const grid = wrap.querySelector(".resp-grid");
    probs.forEach(([num, raw])=>{
      visibles++;
      const partes = respParseParts(raw);
      const card = document.createElement("article"); card.className="resp-card"+(respEstado.hechos.has(num)?" hecho":"");
      card.innerHTML = `<div class="resp-cab"><span class="resp-num">${num}</span>
        <label class="resp-ok"><input type="checkbox" ${respEstado.hechos.has(num)?"checked":""}> resuelto</label></div>`;
      const btns = partes.map(p=>{
        const b = document.createElement("button"); b.type="button"; b.className="resp-part"; b.setAttribute("aria-expanded","false");
        const pon = ()=>{ b.classList.remove("on"); b.setAttribute("aria-expanded","false");
          b.innerHTML = `${p.l?`<span class="resp-lbl">${p.l}</span>`:""}<span class="resp-vel">Toca para ver la respuesta</span>`;
          b.setAttribute("aria-label", (p.l?"Inciso "+p.l.slice(1,2)+": ":"")+"mostrar respuesta del problema "+num); };
        const abre = ()=>{ b.classList.add("on"); b.setAttribute("aria-expanded","true");
          b.innerHTML = `${p.l?`<span class="resp-lbl">${p.l}</span>`:""}<span class="resp-val">${respFmt(p.t)}</span>`; b.removeAttribute("aria-label"); };
        pon();
        b.addEventListener("click", ()=> b.classList.contains("on") ? pon() : abre());
        b._abre=abre; b._pon=pon;
        card.appendChild(b); return b;
      });
      if(btns.length>1){
        const t = document.createElement("button"); t.type="button"; t.className="resp-todo"; t.textContent="Mostrar todos los incisos";
        t.addEventListener("click", ()=>{
          const todosAbiertos = btns.every(b=>b.classList.contains("on"));
          btns.forEach(b=> todosAbiertos ? b._pon() : b._abre());
          t.textContent = todosAbiertos ? "Mostrar todos los incisos" : "Ocultar todos los incisos";
        });
        card.appendChild(t);
      }
      card.querySelector("input").addEventListener("change", e=>{
        if(e.target.checked) respEstado.hechos.add(num); else respEstado.hechos.delete(num);
        card.classList.toggle("hecho", e.target.checked); respGuardar(); respProgreso();
      });
      grid.appendChild(card);
    });
    cont.appendChild(wrap);
  });
  if(!visibles) cont.innerHTML = '<p class="resp-vacio">No hay ningún problema que coincida con «'+respFmt(respEstado.q)+'».</p>';
  respProgreso();
}
function respIniciar(){
  if(respEstado.listo){ return; }
  respEstado.listo = true;
  try{ respEstado.hechos = new Set(JSON.parse(localStorage.getItem("respResueltos")||"[]")); }catch(e){}
  const sel = document.getElementById("respCap");
  RESP_DATA.forEach((c,i)=>{ const o=document.createElement("option"); o.value=i; o.textContent=c.titulo; sel.appendChild(o); });
  sel.addEventListener("change", ()=>{ respEstado.cap=Number(sel.value); respEstado.sec="todas"; respPintar(); });
  document.getElementById("respBuscar").addEventListener("input", e=>{
    respEstado.q=e.target.value;
    const c = RESP_DATA.findIndex(x=>x.id===respEstado.q.trim().split(".")[0]);
    if(c>=0 && c!==respEstado.cap){ respEstado.cap=c; respEstado.sec="todas"; sel.value=String(c); }
    respPintar(); });
  document.getElementById("respOcultar").addEventListener("click", respPintar);
  respPintar();
}

/* ================= Navegación por pestañas =================
   Una sola vista visible a la vez. El catálogo de asignaturas se queda fijo
   en las vistas donde se usa (armar el horario a mano y elegir candidatas), y
   se retira en las panorámicas (la malla y las gráficas de cupos), que
   agradecen todo el ancho. */
const VISTAS = {
  horario:   {paneles:["#panelHorario","#panelAvance","#panelPlaneador"], lado:true },
  generador: {paneles:["#panelGenerador"],              lado:false},
  cupos:     {paneles:["#panelTendencias"],             lado:false},
  herramientas: {paneles:["#panelHerramientas"],         lado:false}
};
let vistaActual = "horario";

function irA(v, {foco=false, guardar=true}={}){
  v = String(v||"").split("/")[0];
  if(!VISTAS[v]) v = "horario";
  const cambioDeVista = v !== vistaActual;
  vistaActual = v;
  for(const [k,cfg] of Object.entries(VISTAS))
    for(const sel of cfg.paneles) $(sel).hidden = (k!==v);
  document.querySelectorAll(".tabs button").forEach(b=>{
    const act = b.dataset.vista===v;
    b.setAttribute("aria-selected", act ? "true" : "false");
    b.tabIndex = act ? 0 : -1;
    if(act && foco) b.focus();
  });
  $(".marco").classList.toggle("ancho", !VISTAS[v].lado);
  if(guardar){
    try{ localStorage.setItem("vistaUNAL", v); }catch(e){}
    if(location.hash.slice(1).split("/")[0] !== v) history.replaceState(null,"","#"+v);
  }
  // El lienzo de Chart.js mide mal si nace oculto: hay que redibujarlo al mostrarlo
  if(v==="cupos") pintarGrafico();
  if(v==="herramientas" && !$("#herrDelta").hidden) dlCargar();
  if(v==="herramientas" && !$("#herrCal").hidden) privAbrir("herrCal","hmIniciar");
  if(v==="herramientas" && !$("#herrMov").hidden) privAbrir("herrMov","movIniciar");
  if(v==="herramientas" && !$("#herrPob").hidden) privAbrir("herrPob","pobIniciar");
  actualizarInsignias();
  if(cambioDeVista && typeof gtag === "function"){
    // pageview virtual: cada pestaña se cuenta como una "página" propia
    gtag('event', 'page_view', {
      page_title: `Planilla de horario · ${v}`,
      page_location: location.origin + location.pathname + "#" + v,
      page_path: "/#" + v
    });
    evento('cambio_vista', {vista: v});
  }
}

/* Contadores en las pestañas, para saber qué hay en cada una sin entrar. */
function actualizarInsignias(){
  const cred = [...new Set(seleccion.map(k=>k.split("|")[0]))]
    .reduce((t,c)=>t+Number(MATERIAS.get(c)?.creditos||0),0);
  $("#bdgHorario").textContent   = cred ? cred+" cr" : "";
  const cand = [...CANDIDATAS].filter(c=>MATERIAS.has(c)).length;
  $("#bdgGenerador").textContent = cand ? String(cand) : "";
  $("#bdgCupos").textContent     = "";
}

(function pestanas(){
  const botones = [...document.querySelectorAll(".tabs button")];
  botones.forEach(b=>b.addEventListener("click", ()=>irA(b.dataset.vista)));
  // Flechas, Inicio y Fin, como manda el patrón de tablist
  $(".tabs").addEventListener("keydown", e=>{
    const i = botones.findIndex(b=>b.dataset.vista===vistaActual);
    let j = null;
    if(e.key==="ArrowRight") j = (i+1)%botones.length;
    else if(e.key==="ArrowLeft") j = (i-1+botones.length)%botones.length;
    else if(e.key==="Home") j = 0;
    else if(e.key==="End") j = botones.length-1;
    if(j===null) return;
    e.preventDefault(); irA(botones[j].dataset.vista, {foco:true});
  });
  window.addEventListener("hashchange", ()=>irA(location.hash.slice(1), {guardar:false}));
  let inicial = location.hash.slice(1).split("/")[0];
  if(!VISTAS[inicial]){ try{ inicial = localStorage.getItem("vistaUNAL"); }catch(e){} }
  irA(inicial || "horario", {guardar:false});
})();


let debounceBusqueda;
$("#busqueda").addEventListener("input", ()=>{
  pintarLista();
  clearTimeout(debounceBusqueda);
  debounceBusqueda = setTimeout(()=>{
    const q = $("#busqueda").value.trim();
    if(q) evento('search', {search_term:q});
  }, 800);
});
$("#orden").addEventListener("change", ()=>{ pintarLista(); evento('cambiar_orden_lista', {orden: $("#orden").value}); });
$("#fuente").addEventListener("change", async ()=>{
  if($("#fuente").value!=="plan") await asegurarLibres();
  pintarLista();
  evento('cambiar_fuente_lista', {fuente: $("#fuente").value});
});
$("#soloDisponibles").addEventListener("change", ()=>{ pintarLista(); evento('filtro_solo_disponibles', {activo: $("#soloDisponibles").checked}); });

/* Selector «aprobar hasta el semestre N» */
(function(){
  const sel = $("#hastaSem");
  for(let s=0; s<=10; s++){
    const o=document.createElement("option");
    o.value=String(s); o.textContent = s===0 ? "Nivelación" : "Semestre "+ROMANOS[s];
    sel.appendChild(o);
  }
  sel.addEventListener("change", ()=>{
    if(sel.value==="") return;
    aprobarHasta(Number(sel.value));
    sel.value="";
  });
  $("#btnLimpiarAvance").addEventListener("click", ()=>{
    if(!APROBADAS.size) return;
    if(!confirm("Se borrarán todas las asignaturas que marcaste como aprobadas. ¿Sigo?")) return;
    APROBADAS = new Set();
    avanceAlmacen.guardar(APROBADAS);
    pintarLista(); pintarHorario(); pintarAvance(); pintarGenLista(); pintarPlaneador();
    evento('limpiar_avance');
  });
})();
pintarAvance();

/* Generador */
$("#btnGenerar").addEventListener("click", generarHorarios);
for(const tipo of ["evitar","priorizar"]){
  const cap = tipo==="evitar" ? "Evitar" : "Priorizar";
  $("#prof"+cap+"Btn").addEventListener("click", ()=>agregarProf(tipo));
  $("#prof"+cap+"In").addEventListener("keydown", e=>{ if(e.key==="Enter"){ e.preventDefault(); agregarProf(tipo); } });
}
$("#genOrden").addEventListener("change", ()=>{
  if(!RESULTADOS.length) return;
  // Con relleno activo hay que rehacerlo: el criterio decide cuáles son los
  // «mejores» a los que se les buscan electivas.
  if(Number($("#genRelleno").value||0) > 0) generarHorarios(); else pintarResultados();
});
$("#genSoloCupos").addEventListener("change", ()=>{ RESULTADOS.length && generarHorarios(); });
$("#genRelleno").addEventListener("change", async ()=>{
  const cupo = Number($("#genRelleno").value||0);
  $("#lblSinDias").hidden = !cupo;
  // Rellenar necesita el catálogo de electivas: se trae solo la primera vez
  if(cupo && LIBRES.estado!=="listo"){
    $("#genEstado").className=""; $("#genEstado").textContent="Trayendo el catálogo de electivas…";
    await asegurarLibres({repintar:false});
  }
  if(RESULTADOS.length || cupo) generarHorarios();
});
$("#genSinDias").addEventListener("change", ()=>{ RESULTADOS.length && generarHorarios(); });
$("#btnDesdeHorario").addEventListener("click", ()=>{
  for(const k of seleccion) CANDIDATAS.add(k.split("|")[0]);
  genAlmacen.guardar(); pintarCandidatas(); sincronizarGenLista(); pintarLista(); invalidarResultados();
  evento('traer_candidatas_desde_horario');
});
$("#btnVaciarCand").addEventListener("click", ()=>{
  CANDIDATAS.clear(); genAlmacen.guardar(); pintarCandidatas(); sincronizarGenLista(); pintarLista();
  $("#genResultados").innerHTML=""; $("#genEstado").textContent=""; RESULTADOS=[];
  evento('vaciar_candidatas_generador');
});
$("#btnLimpiarBloqueos").addEventListener("click", ()=>{
  BLOQUEADOS.clear(); genAlmacen.guardar(); pintarRejilla(); invalidarResultados();
  evento('limpiar_bloqueos_generador');
});
$("#genBuscar").addEventListener("input", pintarGenLista);
$("#genLibres").addEventListener("change", async ()=>{
  if($("#genLibres").checked && LIBRES.estado!=="listo"){
    $("#genLista").innerHTML = '<div class="gen-vacio" style="padding:8px 10px">Cargando las electivas…</div>';
    await asegurarLibres({repintar:false});
  }
  pintarGenLista();
});
pintarRejilla(); pintarCandidatas(); pintarGenLista();

/* ================= Exportar horario a calendario (.ics) =================
   Genera un archivo .ics con una serie semanal (RRULE) por cada sesión de
   cada grupo inscrito, acotada entre el primer y el último día de clases
   que indique la persona: la página no conoce el calendario académico
   oficial del semestre (cambia cada periodo), así que hay que pedirlo en
   vez de inventar una fecha. Las horas se escriben en UTC restando la
   diferencia fija de Bogotá (UTC-5, sin horario de verano) para que el
   evento caiga a la hora correcta sin depender de que el programa de
   calendario del usuario reconozca el TZID "America/Bogota". */
const TZ_OFFSET_BOGOTA_MIN = 300; // UTC-5 todo el año
const DIA_ICS = {LUNES:"MO", MARTES:"TU", "MIÉRCOLES":"WE", JUEVES:"TH", VIERNES:"FR", "SÁBADO":"SA"};
const DIA_JS  = {LUNES:1, MARTES:2, "MIÉRCOLES":3, JUEVES:4, VIERNES:5, "SÁBADO":6};

function icsUTC(y, mo, d, minutosLocal){
  const dt = new Date(Date.UTC(y, mo-1, d, 0, minutosLocal + TZ_OFFSET_BOGOTA_MIN));
  const p = n=>String(n).padStart(2,"0");
  return `${dt.getUTCFullYear()}${p(dt.getUTCMonth()+1)}${p(dt.getUTCDate())}T${p(dt.getUTCHours())}${p(dt.getUTCMinutes())}00Z`;
}
function dtstampUTC(){
  const d=new Date(); const p=n=>String(n).padStart(2,"0");
  return `${d.getUTCFullYear()}${p(d.getUTCMonth()+1)}${p(d.getUTCDate())}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
}
/* Primer día ≥ desdeStr que cae en el día de la semana indicado (1=lunes…6=sábado, como Date#getDay). */
function primerDia(desdeStr, diaSemanaJS){
  const [y,mo,d] = desdeStr.split("-").map(Number);
  const base = new Date(y, mo-1, d);
  base.setDate(base.getDate() + (diaSemanaJS - base.getDay() + 7) % 7);
  return {y:base.getFullYear(), mo:base.getMonth()+1, d:base.getDate()};
}
function fechaISOLocal(d){
  const p=n=>String(n).padStart(2,"0");
  return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`;
}
function escICS(s){
  return String(s).replace(/\\/g,"\\\\").replace(/;/g,"\\;").replace(/,/g,"\\,").replace(/\n/g,"\\n");
}
/* RFC 5545 pide cortar líneas largas a 75 octetos; aquí se corta por
   caracteres, que alcanza de sobra para los textos cortos de esta página. */
function plegarICS(linea){
  if(linea.length<=74) return linea;
  let out=linea.slice(0,74), resto=linea.slice(74);
  while(resto.length){ out+="\r\n "+resto.slice(0,73); resto=resto.slice(73); }
  return out;
}

const icsAlmacen = {
  leer(){ try{ return JSON.parse(localStorage.getItem("icsRangoUNAL")||"null"); }catch(e){ return null; } },
  guardar(v){ try{ localStorage.setItem("icsRangoUNAL", JSON.stringify(v)); }catch(e){} }
};

function generarICS(desdeStr, hastaStr){
  const [hy,hmo,hd] = hastaStr.split("-").map(Number);
  const untilTope = new Date(hy,hmo-1,hd,23,59,0);   // referencia local, solo para comparar
  const untilICS  = icsUTC(hy,hmo,hd,23*60+59);
  const lineas = ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//horarios_unal//planilla//ES","CALSCALE:GREGORIAN"];
  let n = 0;
  for(const k of seleccion){
    const [cod,grp] = k.split("|");
    const mat = MATERIAS.get(cod); if(!mat) continue;
    const g = mat.grupos.get(grp); if(!g) continue;
    for(const s of g.sesiones){
      const diaJS = DIA_JS[s.dia], byday = DIA_ICS[s.dia];
      if(diaJS===undefined || !Number.isFinite(s.ini) || !Number.isFinite(s.fin)) continue;
      const {y,mo,d} = primerDia(desdeStr, diaJS);
      if(new Date(y,mo-1,d) > untilTope) continue;    // el rango ni alcanza la primera clase
      const uid = `${cod}-${grp}-${byday}-${s.ini}-${n++}@horarios-unal`;
      lineas.push(
        "BEGIN:VEVENT",
        `UID:${uid}`,
        `DTSTAMP:${dtstampUTC()}`,
        `DTSTART:${icsUTC(y,mo,d,s.ini)}`,
        `DTEND:${icsUTC(y,mo,d,s.fin)}`,
        `RRULE:FREQ=WEEKLY;BYDAY=${byday};UNTIL=${untilICS}`,
        plegarICS(`SUMMARY:${escICS(mat.nombre+" ("+grp+")")}`),
        plegarICS(`DESCRIPTION:${escICS(cod+" · Grupo "+grp+(g.profesores?" · "+g.profesores:""))}`)
      );
      if(s.salon) lineas.push(plegarICS(`LOCATION:${escICS(s.salon)}`));
      lineas.push("END:VEVENT");
    }
  }
  lineas.push("END:VCALENDAR");
  return lineas.join("\r\n");
}

/* ================= Compartir por enlace =================
   El horario viaja en el hash de la URL («#h=codigo|grupo,codigo|grupo»), así
   que no hace falta servidor. Quien lo abre decide si reemplaza el suyo. */
let _enlaceAplicado = false;
function aplicarEnlaceCompartido(){
  if(_enlaceAplicado) return; _enlaceAplicado = true;
  const m = /[#&]h=([^&]*)/.exec(location.hash); if(!m) return;
  let claves = []; try{ claves = decodeURIComponent(m[1]).split(",").filter(Boolean); }catch(e){}
  const validas = claves.filter(k=>{ const [c,g] = k.split("|"); return MATERIAS.get(c)?.grupos.has(g); });
  try{ history.replaceState(null,"",location.href.split("#")[0]); }catch(e){}
  if(!validas.length){ alert("El enlace no trae ningún grupo que exista en el catálogo actual (puede ser de otro semestre)."); return; }
  const perdidos = claves.length - validas.length;
  if(!confirm(`Este enlace trae un horario de ${validas.length} grupo(s)${perdidos?` (${perdidos} ya no existen)`:""}. ¿Cargarlo? Reemplaza el horario que tienes ahora.`)) return;
  seleccion = validas; almacen.guardar(seleccion);
  pintarLista(); pintarHorario(); pintarAvance(); pintarGenLista(); pintarPlaneador();
  evento('abrir_enlace_compartido', {grupos: validas.length});
}
$("#btnCopiarEnlace").addEventListener("click", async ()=>{
  const b = $("#btnCopiarEnlace"), txt = b.textContent;
  if(!seleccion.length){ b.textContent = "Sin grupos"; setTimeout(()=>b.textContent=txt, 1800); return; }
  const url = location.href.split("#")[0] + "#h=" + encodeURIComponent(seleccion.join(","));
  try{ await navigator.clipboard.writeText(url); b.textContent = "¡Copiado!"; setTimeout(()=>b.textContent=txt, 1800); }
  catch(e){ prompt("Copia este enlace:", url); }
  evento('copiar_enlace_horario', {grupos: seleccion.length});
});

(function exportarICS(){
  const btn = $("#btnExportarICS"), barra = $("#icsBarra");
  if(!btn || !barra) return;
  const guardado = icsAlmacen.leer();
  const hoy = new Date();
  $("#icsDesde").value = guardado?.desde || fechaISOLocal(hoy);
  $("#icsHasta").value = guardado?.hasta || fechaISOLocal(new Date(hoy.getTime()+112*864e5)); // ~16 semanas

  btn.addEventListener("click", ()=>{
    barra.hidden = !barra.hidden;
    if(!barra.hidden) evento('abrir_exportar_ics');
  });
  $("#icsDescargar").addEventListener("click", ()=>{
    const meta = $("#icsMeta");
    if(!seleccion.length){ meta.textContent = "Primero agrega materias a tu horario."; return; }
    const desde = $("#icsDesde").value, hasta = $("#icsHasta").value;
    if(!desde || !hasta){ meta.textContent = "Completa las dos fechas."; return; }
    if(hasta < desde){ meta.textContent = "El último día debe ser posterior al primero."; return; }
    icsAlmacen.guardar({desde,hasta});
    const ics = generarICS(desde, hasta);
    const blob = new Blob([ics], {type:"text/calendar;charset=utf-8"});
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = "horario-unal.ics";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(url), 4000);
    meta.textContent = "Listo — revisa tu carpeta de descargas.";
    evento('exportar_ics', {materias: new Set(seleccion.map(x=>x.split("|")[0])).size, desde, hasta});
  });
})();

function fijarModo(modo){
  modoTend=modo;
  const mapa={mis:"#modoMis", materia:"#modoMateria", doc:"#modoDoc", electivas:"#modoElectivas", snap:"#modoSnap"};
  for(const [m,sel] of Object.entries(mapa)) $(sel).classList.toggle("activo", m===modo);
  $("#selMateria").hidden = (modo!=="materia" && modo!=="doc");
  // Docentes y Electivas son fotos agregadas, no series de tiempo: el
  // selector de rango no aplica ahí. En Snapshots sí, porque acota qué
  // corridas se ofrecen en la lista.
  $("#rangoTend").hidden = (modo==="doc" || modo==="electivas");
  $("#fechasTend").hidden = (modo==="doc" || modo==="electivas");
  $("#periodoTend").hidden = (modo==="doc" || modo==="electivas");
  document.querySelector(".lienzo").hidden = (modo==="snap" || modo==="electivas");
  $("#snapPanel").hidden = (modo!=="snap");
  $("#electivasPanel").hidden = (modo!=="electivas");
  if((modo==="snap" || modo==="electivas") && grafico){ grafico.destroy(); grafico=null; }
  pintarGrafico();
  evento('cambiar_modo_tendencia', {modo});
}
$("#modoMis").addEventListener("click",()=>fijarModo("mis"));
$("#modoMateria").addEventListener("click",()=>fijarModo("materia"));
$("#modoDoc").addEventListener("click",()=>fijarModo("doc"));
$("#modoElectivas").addEventListener("click",()=>fijarModo("electivas"));
$("#modoSnap").addEventListener("click",()=>fijarModo("snap"));
$("#selSnap").addEventListener("change", ()=>{ snapSel = Number($("#selSnap").value); pintarSnapshots(); });
$("#snapFiltro").addEventListener("change", ()=>{
  filtroSnap = $("#snapFiltro").value;
  pintarSnapshots();
  evento('filtrar_snapshot', {filtro: filtroSnap});
});
$("#snapPrev").addEventListener("click", ()=>moverSnapshot(-1));
$("#snapNext").addEventListener("click", ()=>moverSnapshot(1));
$("#elecBuscar").addEventListener("input", ()=> pintarElectivasCupos());
$("#elecOrden").addEventListener("click", ()=>{
  ordenElectivas = ordenElectivas==="desc" ? "asc" : "desc";
  pintarElectivasCupos();
  evento('cambiar_orden_electivas', {orden: ordenElectivas});
});
$("#selMateria").addEventListener("change", ()=>{ pintarGrafico(); evento('ver_tendencia_materia', {codigo: $("#selMateria").value}); });
for(const b of document.querySelectorAll("#rangoTend button")){
  b.addEventListener("click", ()=>fijarRango(b.dataset.r));
}
$("#fechaIni").addEventListener("change", fijarRangoPersonal);
$("#fechaFin").addEventListener("change", fijarRangoPersonal);
$("#btnHoyFin").addEventListener("click", ()=>{
  if(T_FIN==null) return;
  $("#fechaFin").value = aInputFecha(T_FIN);
  fijarRangoPersonal();
});
marcarRangos();

/* ---------- Imprimir ---------- */
const TITULO_ORIGINAL = document.title;
$("#btnImprimir").addEventListener("click", ()=>{
  if(!seleccion.length){
    alert("Tu horario está vacío: agrega al menos un grupo antes de imprimir.");
    return;
  }
  irA("horario");
  // el título es el nombre que el navegador propone al guardar como PDF
  document.title = `Horario UNAL · ${$("#totalCreditos").textContent}`;
  evento('imprimir_horario', {creditos: $("#totalCreditos").textContent, n_grupos: seleccion.length});
  window.print();
});
window.addEventListener("afterprint", ()=>{ document.title = TITULO_ORIGINAL; });


/* ---------- Vista previa fantasma al pasar el ratón por un grupo ---------- */
(function(){
  const lista = $("#listaMaterias");
  const quitar = ()=> document.querySelectorAll("#grilla .bloque.fantasma").forEach(n=>n.remove());
  function mostrar(fila){
    quitar();
    const k = fila.dataset.k; if(!k || seleccion.includes(k) || !window._geom) return;
    const [c,g] = k.split("|"); const mat = MATERIAS.get(c); const gr = mat && mat.grupos.get(g); if(!gr) return;
    const cols = document.querySelectorAll("#grilla .columna"), {minH,total} = window._geom, color = colorDe(c);
    for(const s of gr.sesiones){
      const col = cols[DIAS.indexOf(s.dia)]; if(!col) continue;
      const ini = Math.max(s.ini,minH), fin = Math.min(s.fin,minH+total); if(fin<=ini) continue;
      const top = (ini-minH)/total*100, h = (fin-ini)/total*100;
      let choca = false;
      col.querySelectorAll(".bloque:not(.fantasma)").forEach(b=>{
        const t = parseFloat(b.style.top), hh = parseFloat(b.style.height);
        if(top < t+hh && t < top+h) choca = true;
      });
      const d = document.createElement("div"); d.className = "bloque fantasma"+(choca?" choque":"");
      d.style.top = top+"%"; d.style.height = h+"%"; d.style.borderColor = color; d.style.color = color;
      d.innerHTML = `<b>${mat.nombre}</b><span class="mono">${deMin(s.ini)}–${deMin(s.fin)}</span>`;
      col.appendChild(d);
    }
  }
  lista.addEventListener("mouseover", e=>{ const f = e.target.closest(".grupo"); if(f) mostrar(f); });
  lista.addEventListener("mouseout", e=>{ if(!e.relatedTarget || !e.relatedTarget.closest || !e.relatedTarget.closest(".grupo")) quitar(); });
})();

/* ---------- Barra inferior móvil ---------- */
(function(){
  const bar = $("#barraMovil"), cred = $("#totalCreditos"), ph = $("#panelHorario");
  const sync = ()=>{ $("#bmCred").textContent = cred.textContent; bar.classList.toggle("oculta", ph.hidden); };
  new MutationObserver(sync).observe(cred,{childList:true,characterData:true,subtree:true});
  new MutationObserver(sync).observe(ph,{attributes:true,attributeFilter:["hidden"]});
  sync();
  bar.querySelectorAll("[data-ir]").forEach(b=>b.addEventListener("click",()=>{
    if(b.dataset.ir === "panelMaterias") ocultarCatalogo(false);   // si estaba oculto, lo reabre
    const t = $("#"+b.dataset.ir); if(t && !t.hidden) t.scrollIntoView({behavior:"smooth",block:"start"});
  }));
})();

/* Ocultar / mostrar el catálogo de asignaturas (buscador + lista).
   Al ocultarlo, el horario ocupa todo el ancho; el botón «Mostrar asignaturas»
   de «Mi horario» lo devuelve. La preferencia se recuerda en este navegador. */
function ocultarCatalogo(ocultar, {guardar=true}={}){
  $(".marco").classList.toggle("sin-catalogo", ocultar);
  $("#btnMostrarCatalogo").hidden = !ocultar;
  if(guardar){ try{ localStorage.setItem("catalogoOculto", ocultar ? "1" : "0"); }catch(e){} }
}
$("#btnOcultarCatalogo").addEventListener("click", ()=> ocultarCatalogo(true));
$("#btnMostrarCatalogo").addEventListener("click", ()=>{
  ocultarCatalogo(false);
  const q = $("#busqueda"); if(q) q.focus({preventScroll:true});
});
try{ if(localStorage.getItem("catalogoOculto") === "1") ocultarCatalogo(true, {guardar:false}); }catch(e){}

cargarDatos();
setInterval(cargarDatos, 10*60*1000); // refresca cada 10 minutos sin recargar la página

/* ================= Soporte offline / instalación (PWA) =================
   Registra el Service Worker (sw.js) para que la app cargue al instante en
   visitas repetidas y siga funcionando si la red falla. El SW aplica
   network-first a los datos (cupos frescos cuando hay red) y deja la última
   copia como reserva. Si el navegador no soporta service workers, la página
   sigue funcionando igual que antes: esto solo añade una capa encima. */
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch(() => {
      /* Sin SW no pasa nada: la app funciona online como siempre. */
    });
  });
}
