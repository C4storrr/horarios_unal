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
  // Del azul de Wordtex (h≈240) al fucsia (h≈330), pasando por el morado del acento
  const GRADIENTE_PLAN = { h0: 240, h1: 330, L: 0.62, C: 0.19 };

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
     verde (primer semestre) -> azul-morado (último), con el croma máximo que la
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
  const PERIODO_BASE = { year: 2026, sem: 2 };   // semestre actual: 2026-2
  function etiquetaPeriodo(idx) {
    const total = (PERIODO_BASE.year * 2 + (PERIODO_BASE.sem - 1)) + idx;
    const y = Math.floor(total / 2);
    const s = (total % 2) + 1;
    return `${y}-${s}`;
  }
  const NOMBRE_POR_DEFECTO = /^Semestre\s+\d+$/i;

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

  /* ---------------- Exportación doble (navegador + Node) ---------------- */
  const api = {
    GRADIENTE_PLAN, oklchALineal, colorPlan, aclarar,
    PERIODO_BASE, etiquetaPeriodo, NOMBRE_POR_DEFECTO,
    ACTIVIDADES, etiquetaAct, firmaDe, etiquetaFam,
    parseCSV, sesionesChocan, paresEnConflicto,
    aMin, deMin, numCupos, nc, normTexto,
    TZ_OFFSET_BOGOTA_MIN, icsUTC, primerDia, fechaISOLocal, escICS, plegarICS,
    geoInterseccion
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;                    // Node / Vitest
  }
  // En el navegador: deja cada función como global, igual que antes.
  for (const nombre in api) raiz[nombre] = api[nombre];

})(typeof globalThis !== "undefined" ? globalThis : this);
