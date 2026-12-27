/* ============================================================================
   Funciones puras (sin DOM) de la planilla de horarios.

   Se separan aquí por dos motivos:
     1. Son la lógica donde un error afecta directamente al estudiante (parser
        del catálogo, choques de horario, color de los semestres), así que
        conviene poder probarla de forma automática.
     2. Al no tocar el DOM ni variables globales de la página, se pueden cargar
        tanto en el navegador como en Node (Vitest).

   Compatibilidad doble:
     · En el navegador se carga con <script src="js/puros.js"> antes que los
       archivos js/0N-*.js y deja cada función colgada de window, igual que
       estaban antes como globales.
     · En Node/Vitest se cargan con require() y se leen desde module.exports.

   IMPORTANTE: este archivo debe quedar libre de dependencias del DOM. Si una
   función necesita document/window, va en los archivos js/0N-*.js, no aquí.
   ========================================================================== */
(function (raiz) {
  "use strict";

  /* ---------------- Color de los semestres del plan (OKLCH) ---------------- */
  // Del azul cielo (h≈230) al ámbar (h≈70), pasando por el verde del acento
  const GRADIENTE_PLAN = { h0: 230, h1: 70, L: 0.72, C: 0.16 };

  /* OKLCH -> RGB lineal (sin recortar). Devuelve [r,g,b] que pueden salirse de
     [0,1] si el color no cabe en la pantalla; de eso se encarga colorPlan(). */
  function oklchALineal(L, C, hGrados) {
    const h = hGrados * Math.PI / 180, a = C * Math.cos(h), b = C * Math.sin(h);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
    return [
       4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
    ];
  }

  /* Color (hex) del semestre planeado i de un total de n. Degradado en OKLCH:
     azul cielo (primer semestre) -> verde -> ámbar (último), con el croma máximo que la
     pantalla admite para cada tono. */
  function colorPlan(i, n) {
    if (n == null) n = (typeof PLAN !== "undefined" && PLAN.length) || 1;
    const t = n > 1 ? Math.min(1, Math.max(0, i / (n - 1))) : 0;
    const hGr = GRADIENTE_PLAN.h0 + (GRADIENTE_PLAN.h1 - GRADIENTE_PLAN.h0) * t;
    const L = GRADIENTE_PLAN.L;
    const dentro = c => oklchALineal(L, c, hGr).every(v => v >= 0 && v <= 1);
    let C = GRADIENTE_PLAN.C;
    if (!dentro(C)) {
      let lo = 0, hi = C;
      for (let k = 0; k < 24; k++) { const mid = (lo + hi) / 2; if (dentro(mid)) lo = mid; else hi = mid; }
      C = lo;
    }
    return "#" + oklchALineal(L, C, hGr).map(v => {
      v = Math.min(1, Math.max(0, v));
      v = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
      return Math.round(v * 255).toString(16).padStart(2, "0");
    }).join("");
  }

  /* Mezcla un hex con blanco. f=0 deja el color igual; f=1 lo blanquea. */
  function aclarar(hex, f) {
    const h = String(hex).replace("#", "");
    const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
    const m = x => Math.round(x + (255 - x) * f);
    return `rgb(${m(r)},${m(g)},${m(b)})`;
  }

  /* ---------------- Periodo académico ---------------- */
  const PERIODO_BASE = { year: 2027, sem: 1 };   // semestre actual: 2027-1
  function etiquetaPeriodo(idx) {
    const total = (PERIODO_BASE.year * 2 + (PERIODO_BASE.sem - 1)) + idx;
    const y = Math.floor(total / 2);
    const s = (total % 2) + 1;
    return `${y}-${s}`;
  }
  const NOMBRE_POR_DEFECTO = /^Semestre\s+\d+$/i;

  /* Columnas del planeador con nombre de periodo («2026-2»). Al cerrar un
     semestre PERIODO_BASE avanza, pero los planes guardados conservan sus
     nombres: estas funciones evitan numerar mal las columnas nuevas y
     permiten reconocer las de semestres que ya pasaron. */
  const RE_PERIODO = /^(\d{4})-([12])$/;
  function ordinalPeriodo(nombre) {
    const m = RE_PERIODO.exec(String(nombre == null ? "" : nombre).trim());
    return m ? Number(m[1]) * 2 + (Number(m[2]) - 1) : null;
  }
  function esPeriodoPasado(nombre) {
    const o = ordinalPeriodo(nombre);
    return o !== null && o < PERIODO_BASE.year * 2 + (PERIODO_BASE.sem - 1);
  }
  /* Nombre para una columna nueva: el periodo siguiente al de la columna
     anterior si esa tiene forma de periodo; si no, el que le toca por
     posición. */
  function periodoTras(nombrePrevio, idx) {
    const o = ordinalPeriodo(nombrePrevio);
    if (o === null) return etiquetaPeriodo(idx);
    return `${Math.floor((o + 1) / 2)}-${((o + 1) % 2) + 1}`;
  }

  /* ---------------- Componentes/actividades de una asignatura ---------------- */
  const ACTIVIDADES = {
    "CLASE MAGISTRAL": "Magistral", "CLASE TEORICA": "Teoría", "CLASE TALLER": "Taller",
    "CLASE LABORATORIO": "Laboratorio", "CLASE PRACTICA": "Práctica", "": "Clase"
  };
  const etiquetaAct = a => ACTIVIDADES[a] ?? (a.replace(/^CLASE /, "").toLowerCase().replace(/^./, c => c.toUpperCase()));
  const firmaDe = acts => [...acts].sort().join("|");
  const etiquetaFam = acts => [...acts].sort((a, b) => etiquetaAct(a).localeCompare(etiquetaAct(b), "es")).map(etiquetaAct).join(" + ");

  /* ---------------- Parser CSV ---------------- */
  /* Lee un CSV (con comillas y comas escapadas) a un array de objetos usando la
     primera fila como cabecera. Quita el BOM inicial si lo hay. */
  function parseCSV(texto) {
    texto = texto.replace(/^\uFEFF/, "");
    const filas = []; let fila = [], campo = "", enComillas = false;
    for (let i = 0; i < texto.length; i++) {
      const c = texto[i];
      if (enComillas) {
        if (c === '"') { if (texto[i + 1] === '"') { campo += '"'; i++; } else enComillas = false; }
        else campo += c;
      } else {
        if (c === '"') enComillas = true;
        else if (c === ',') { fila.push(campo); campo = ""; }
        else if (c === '\n') { fila.push(campo); filas.push(fila); fila = []; campo = ""; }
        else if (c !== '\r') campo += c;
      }
    }
    if (campo !== "" || fila.length) { fila.push(campo); filas.push(fila); }
    const cab = filas.shift();
    return filas.filter(f => f.length > 1).map(f => Object.fromEntries(cab.map((h, i) => [h.trim(), (f[i] || "").trim()])));
  }

  /* ---------------- Choques de horario ---------------- */
  /* ¿Se cruzan dos sesiones? Mismas reglas que usa pintarHorario():
     mismo día y los intervalos [ini,fin) se solapan. ini/fin en minutos. */
  function sesionesChocan(a, b) {
    return a.dia === b.dia && a.ini < b.fin && b.ini < a.fin;
  }

  /* Devuelve los pares de índices [i,j] de `sesiones` que chocan entre sí,
     ignorando las que pertenecen a la misma selección (mismo `k`). Es la misma
     lógica del doble bucle de pintarHorario(), extraída para poder probarla. */
  function paresEnConflicto(sesiones) {
    const pares = [];
    for (let i = 0; i < sesiones.length; i++) {
      for (let j = i + 1; j < sesiones.length; j++) {
        const a = sesiones[i], b = sesiones[j];
        if (a.k !== b.k && sesionesChocan(a, b)) pares.push([i, j]);
      }
    }
    return pares;
  }

  /* ---------------- Horas en minutos ---------------- */
  /* "08:00" -> 480 (minutos desde medianoche). */
  const aMin = h => { const [a, b] = h.split(":").map(Number); return a * 60 + b; };
  /* 480 -> "08:00". */
  const deMin = m => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

  /* ---------------- Cupos ---------------- */
  /* Cupos -> número, o null si el scraper no pudo leerlos ("NA").
     Ojo: "NA" NO es 0. Un 0 significa "grupo agotado" y es un dato real;
     un NA significa "no se sabe" y debe omitirse de las series. */
  const numCupos = v => {
    const s = String(v ?? "").trim();
    if (!s || s === "NA") return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  };

  /* ---------------- Códigos y normalización de texto ---------------- */
  /* Los códigos del SIA traen sufijos de sede ("1000004-B"). El pensum se
     indexa por el código pelado para que ambos casen. */
  const nc = c => String(c ?? "").trim().toUpperCase().replace(/-[A-Z0-9]$/, "");

  /* Texto sin tildes ni mayúsculas, con espacios colapsados: «calculo»
     encuentra «Cálculo». Lo usan el buscador (normBusqueda) y la comparación
     de nombres de profesor (normProf), que antes eran copias de esta función. */
  const normTexto = s => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/\s+/g, " ").trim();

  /* ---------------- Exportación a calendario (.ics) ---------------- */
  const TZ_OFFSET_BOGOTA_MIN = 300; // UTC-5 todo el año, sin horario de verano

  /* Instante local de Bogotá (y, mes 1-12, día, minutos desde medianoche)
     escrito en UTC con el formato de fecha-hora de iCalendar. */
  function icsUTC(y, mo, d, minutosLocal) {
    const dt = new Date(Date.UTC(y, mo - 1, d, 0, minutosLocal + TZ_OFFSET_BOGOTA_MIN));
    const p = n => String(n).padStart(2, "0");
    return `${dt.getUTCFullYear()}${p(dt.getUTCMonth() + 1)}${p(dt.getUTCDate())}T${p(dt.getUTCHours())}${p(dt.getUTCMinutes())}00Z`;
  }

  /* Primer día >= desdeStr ("YYYY-MM-DD") que cae en el día de la semana
     indicado (1=lunes … 6=sábado, como Date#getDay con domingo=0). */
  function primerDia(desdeStr, diaSemanaJS) {
    const [y, mo, d] = desdeStr.split("-").map(Number);
    const base = new Date(y, mo - 1, d);
    base.setDate(base.getDate() + (diaSemanaJS - base.getDay() + 7) % 7);
    return { y: base.getFullYear(), mo: base.getMonth() + 1, d: base.getDate() };
  }

  /* Date -> "YYYY-MM-DD" en hora local. */
  function fechaISOLocal(d) {
    const p = n => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  /* Escapa los caracteres especiales de un valor de texto iCalendar (RFC 5545). */
  function escICS(s) {
    return String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
  }

  /* RFC 5545 pide cortar líneas largas a 75 octetos; aquí se corta por
     caracteres, que alcanza de sobra para los textos cortos de esta página. */
  function plegarICS(linea) {
    if (linea.length <= 74) return linea;
    let out = linea.slice(0, 74), resto = linea.slice(74);
    while (resto.length) { out += "\r\n " + resto.slice(0, 73); resto = resto.slice(73); }
    return out;
  }

  /* ---------------- Geometría: intersección de circunferencias ----------------
     Usada por la herramienta «Delta perdido» (trilateración). Devuelve 0, 1 o 2
     puntos [x,y] donde se cruzan los círculos (x1,y1,r1) y (x2,y2,r2). */
  function geoInterseccion(x1, y1, r1, x2, y2, r2) {
    const d = Math.hypot(x2 - x1, y2 - y1);
    if (d === 0) return [];                         // concéntricas: sin puntos definidos
    if (d > r1 + r2 || d < Math.abs(r1 - r2)) return [];
    const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, r1 * r1 - a * a));
    const x0 = x1 + a * (x2 - x1) / d, y0 = y1 + a * (y2 - y1) / d;
    const p1 = [x0 + h * (y2 - y1) / d, y0 - h * (x2 - x1) / d], p2 = [x0 - h * (y2 - y1) / d, y0 + h * (x2 - x1) / d];
    return h === 0 ? [p1] : [p1, p2];               // h = 0: tangentes
  }

  /* ---------------- Orden de horarios del generador ----------------
     Métricas de una semana: sesiones [{dia, ini, fin}] en minutos. Además de
     los extremos de la semana, guarda el promedio por día: «entrar tarde» no
     es lo mismo un día que los cinco. */
  function metricasSemana(sesiones) {
    const porDia = new Map();
    for (const s of sesiones) {
      if (!porDia.has(s.dia)) porDia.set(s.dia, []);
      porDia.get(s.dia).push(s);
    }
    let huecos = 0, ini = 24 * 60, fin = 0, sumaIni = 0, sumaFin = 0, jornada = 0, huecoMax = 0;
    for (const ss of porDia.values()) {
      ss.sort((a, b) => a.ini - b.ini);
      let tope = ss[0].fin;
      for (let i = 1; i < ss.length; i++) {
        const h = Math.max(0, ss[i].ini - tope);
        huecos += h; if (h > huecoMax) huecoMax = h;
        tope = Math.max(tope, ss[i].fin);
      }
      ini = Math.min(ini, ss[0].ini); fin = Math.max(fin, tope);
      sumaIni += ss[0].ini; sumaFin += tope; jornada += tope - ss[0].ini;
    }
    const dias = porDia.size;
    if (!dias) return { dias: 0, huecos: 0, ini: 0, fin: 0, iniProm: 0, finProm: 0, jornada: 0, huecoMax: 0 };
    return { dias, huecos, ini, fin, iniProm: sumaIni / dias, finProm: sumaFin / dias, jornada, huecoMax };
  }

  /* Clave de orden (un arreglo; menor = mejor) para cada criterio del
     generador. Se compara en orden lexicográfico, así cada criterio trae sus
     propios desempates en vez de dejar empates en el orden de llegada.
     m = metricasSemana(...), extra = {prio, demanda, indice}. Los promedios se
     redondean a 15 min para que un cuarto de hora no le gane a un día menos. */
  const q15 = (x) => Math.round(x / 15);
  function claveOrden(modo, m, extra) {
    const e = extra || {};
    const prio = -(e.prio || 0);   // docentes priorizados: siempre primero
    switch (modo) {
      case "mas_huecos": return [prio, -m.huecos, m.dias, m.jornada];
      case "dias":       return [prio, m.dias, m.huecos, m.jornada];
      case "tarde":      return [prio, -m.ini, -q15(m.iniProm), m.huecos, m.dias];
      case "temprano":   return [prio, m.fin, q15(m.finProm), m.huecos, m.dias];
      case "demanda":    return [prio, -Math.round((e.demanda ?? -1) * 100), m.huecos, m.dias];
      case "indice":     return [prio, -Math.round(e.indice ?? 50), m.huecos, m.dias];
      case "cupo":       return [prio, -Math.round((e.cupo ?? 0) * 1000), m.huecos, m.dias];
      default:           return [prio, m.huecos, m.dias, m.huecoMax, m.jornada];   // "huecos"
    }
  }
  function compararClaves(a, b) {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
    return 0;
  }

  /* Guarda los k mejores elementos vistos (montículo con el PEOR arriba), en
     O(log k) por inserción. orden() los devuelve del mejor al peor; a igual
     clave, primero el que llegó antes (orden estable). */
  function crearTopK(k) {
    const h = [];
    let n = 0;
    const peor = (x, y) => compararClaves(x.clave, y.clave) || (x.n - y.n);   // >0: x es peor
    const subir = (i) => { while (i > 0) { const p = (i - 1) >> 1; if (peor(h[i], h[p]) <= 0) break; [h[i], h[p]] = [h[p], h[i]]; i = p; } };
    const bajar = (i) => {
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < h.length && peor(h[l], h[m]) > 0) m = l;
        if (r < h.length && peor(h[r], h[m]) > 0) m = r;
        if (m === i) return; [h[i], h[m]] = [h[m], h[i]]; i = m;
      }
    };
    return {
      get lleno() { return h.length >= k; },
      get tamano() { return h.length; },
      peorClave() { return h.length ? h[0].clave : null; },
      /* ¿Una clave así entraría? Sirve para podar antes de construir el combo. */
      admite(clave) { return h.length < k || compararClaves(clave, h[0].clave) < 0; },
      agregar(clave, valor) {
        const x = { clave, valor, n: n++ };
        if (h.length < k) { h.push(x); subir(h.length - 1); return true; }
        if (peor(x, h[0]) >= 0) return false;
        h[0] = x; bajar(0); return true;
      },
      orden() { return h.slice().sort(peor).map((x) => x.valor); }
    };
  }

  /* ---------------- Probabilidad de cupo en tu cita ----------------
     Datos de prediccion/inferencias.json (bloque «cita»), que escribe
     prediccion/inferencias.py. */

  // Interpolación lineal en una tabla ordenada (xs crecientes), con tope.
  function interpTabla(xs, ys, x) {
    if (!xs.length) return NaN;
    if (x <= xs[0]) return ys[0];
    if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
    let lo = 0, hi = xs.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
    const t = (x - xs[lo]) / (xs[hi] - xs[lo] || 1);
    return ys[lo] + t * (ys[hi] - ys[lo]);
  }

  // Horas desde la apertura → avance global de la inscripción (0–1), con el
  // calendario del semestre de referencia. Antes de abrir: 0.
  function avanceDeHoras(cal, h) {
    if (!cal || !(h > 0)) return 0;
    return Math.min(1, Math.max(0, interpTabla(cal.h, cal.p, h)));
  }

  const logitC = (x, lo, hi) => { const y = Math.min(hi, Math.max(lo, x)); return Math.log(y / (1 - y)); };

  /* Probabilidad de que el grupo siga con cupo cuando la inscripción va en
     el avance p. previa = llenado previsto en los puntos pj; cap = cupo al
     abrir; calib = {coef:[a,b], intercepto}. Misma fórmula que calibrar_cita()
     en prediccion/inferencias.py. */
  function probCupo(previa, pj, cap, calib, p) {
    if (!previa || !calib || !(cap >= 1)) return null;
    const f = interpTabla([0, ...pj], [0, ...previa], p);
    const a = logitC(f, 0.01, 0.99);
    const b = logitC((cap - 0.5) / cap, 0.5, 0.995);
    const z = calib.coef[0] * (b - a) + calib.coef[1] * b + calib.intercepto;
    return 1 / (1 + Math.exp(-z));
  }

  /* Probabilidad de conseguir TODOS los grupos de un horario: producto de las
     de cada grupo (supone que son independientes; en la práctica los grupos
     de una misma franja se llenan juntos, así que es una aproximación).
     Los grupos sin dato no cuentan; se devuelve cuántos faltaron. */
  function probConjunta(probs) {
    let p = 1, sinDato = 0;
    for (const x of probs) { if (x == null || !Number.isFinite(x)) sinDato++; else p *= x; }
    return { p, sinDato };
  }

  /* ---------------- Exportación doble (navegador + Node) ---------------- */
  const api = {
    GRADIENTE_PLAN, oklchALineal, colorPlan, aclarar,
    PERIODO_BASE, etiquetaPeriodo, NOMBRE_POR_DEFECTO, esPeriodoPasado, periodoTras,
    ACTIVIDADES, etiquetaAct, firmaDe, etiquetaFam,
    parseCSV, sesionesChocan, paresEnConflicto,
    aMin, deMin, numCupos, nc, normTexto,
    TZ_OFFSET_BOGOTA_MIN, icsUTC, primerDia, fechaISOLocal, escICS, plegarICS,
    geoInterseccion, metricasSemana, claveOrden, compararClaves, crearTopK,
    interpTabla, avanceDeHoras, probCupo, probConjunta
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;                    // Node / Vitest
  }
  // En el navegador: deja cada función como global, igual que antes.
  for (const nombre in api) raiz[nombre] = api[nombre];

})(typeof globalThis !== "undefined" ? globalThis : this);
