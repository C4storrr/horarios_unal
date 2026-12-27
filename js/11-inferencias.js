/* ============================================================================
   Inferencias de los datos de cupos
   ---------------------------------------------------------------------------
   Muestra lo que calcula prediccion/inferencias.py (en INFER, ver
   js/01-nucleo.js):
     · la probabilidad de que un grupo siga con cupo a la hora de tu cita
       (catálogo, generador y su orden «más fácil de conseguir cupo»);
     · los grupos que parecen reservados (catálogo);
     · los cuellos de botella (aviso al pasar el cursor en la malla);
     · y en Tendencias: materias con falta de cupos, cuellos, el «precio» de
       cada franja, electivas que se agotan primero, cuánta gente cursa cada
       semestre y cuándo reaparecen los cupos.
   Igual que el resto, NO es un módulo ES: comparte el ámbito global. Se carga
   antes de js/08-interfaz.js, que arranca la página.
   ========================================================================== */

/* ---------------- Tu cita de inscripción ---------------- */
/* Semestre del que salen las inferencias (prediccion/inferencias.json →
   "periodo"). Lo escribe prediccion/inferencias.py al reentrenar con el último
   semestre archivado; "2026-2" cubre los inferencias.json de antes. */
function periodoInfer() {
  return (INFER && INFER.periodo) || "2026-2";
}

const CITA = { apertura: null, cita: null };            // milisegundos
try {
  const c = JSON.parse(localStorage.getItem("citaUNAL") || "null");
  if (c && Number.isFinite(c.apertura) && Number.isFinite(c.cita)) Object.assign(CITA, c);
} catch (e) { /* sin almacenamiento: se pide de nuevo */ }

/* Avance global de la inscripción (0–1) a la hora de tu cita, con el
   calendario del semestre de referencia. null si falta algo. */
function avanceCita() {
  if (!INFER || !INFER.cita || CITA.apertura == null || CITA.cita == null) return null;
  const h = (CITA.cita - CITA.apertura) / 3.6e6;
  if (h < 0) return null;
  return avanceDeHoras(INFER.cita.calendario, h);
}

const CACHE_PROB = new Map();
let CACHE_PROB_P = null;
/* Probabilidad de que el grupo g de la materia m siga con cupo en tu cita */
function probGrupo(m, g) {
  const p = avanceCita();
  if (p == null) return null;
  if (CACHE_PROB_P !== p) { CACHE_PROB.clear(); CACHE_PROB_P = p; }
  const k = claveModelo(m.codigo, g.grupo);
  if (!k) return null;
  if (CACHE_PROB.has(k)) return CACHE_PROB.get(k);
  const d = INFER.cita.grupos[k];
  const v = d ? probCupo(d.previa, INFER.cita.pj, d.cap, INFER.cita.calibracion, p) : null;
  CACHE_PROB.set(k, v);
  return v;
}

/* De 5 en 5: el modelo no da para más precisión que eso */
const pctCinco = (v) => `${Math.round(v * 20) * 5} %`;
const nivelProb = (v) => (v >= 0.7 ? "alta" : v >= 0.35 ? "media" : "baja");

/* Probabilidad de conseguir todos los grupos de un horario del generador */
function probCombo(combo) {
  return probConjunta(combo.filter((e) => !e.relleno).map((e) => probGrupo(e.m, e.g)));
}

function esFantasma(m, g) {
  const k = claveModelo(m.codigo, g.grupo);
  return !!(k && INFER && INFER.fantasmas && INFER.fantasmas[k]);
}

/* Chips de un grupo en el catálogo */
function chipsInferencia(m, g) {
  let s = "";
  if (esFantasma(m, g)) {
    s += `<span class="chip-inf reservado" title="En la inscripción de ${periodoInfer()} este grupo no perdió ni un cupo mientras los demás grupos de la materia se llenaban: casi seguro está reservado para otro plan o para admisión especial.">¿reservado?</span>`;
  }
  const p = probGrupo(m, g);
  if (p != null) {
    s += `<span class="chip-inf prob ${nivelProb(p)}" title="Probabilidad de que este grupo todavía tenga cupo a la hora de tu cita (modelo con la inscripción ${periodoInfer()}).">${pctCinco(p)} en tu cita</span>`;
  }
  return s;
}

function fechaInput(ms) {
  if (ms == null) return "";
  const d = new Date(ms), z = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`;
}

function textoCita() {
  const est = document.getElementById("citaEstado");
  if (!est) return;
  if (!INFER || !INFER.cita) {
    est.textContent = "Todavía no hay datos del modelo (falta prediccion/inferencias.json).";
    return;
  }
  if (CITA.apertura == null || CITA.cita == null) {
    est.textContent = "Escribe las dos fechas para ver, en cada grupo, la probabilidad de que siga con cupo cuando te toque.";
    return;
  }
  const h = (CITA.cita - CITA.apertura) / 3.6e6;
  if (h < 0) { est.textContent = "Tu cita queda antes de la apertura: revisa las fechas."; return; }
  const p = avanceCita();
  const dias = h >= 24 ? `${Math.floor(h / 24)} d ${Math.round(h % 24)} h` : `${Math.round(h * 10) / 10} h`;
  const demo = INFER.cita.demo
    ? ` Mientras no se publique la oferta del próximo semestre, las probabilidades se calculan con los grupos de ${periodoInfer()}.`
    : "";
  est.textContent = `Tu cita es ${dias} después de abrir. En ${periodoInfer()}, a esa altura ya se había tomado el ${Math.round(p * 100)} % de todos los cupos.${demo}`;
}

function guardarCita() {
  const a = document.getElementById("citaApertura").value, c = document.getElementById("citaHora").value;
  CITA.apertura = a ? +new Date(a) : null;
  CITA.cita = c ? +new Date(c) : null;
  try {
    if (CITA.apertura != null && CITA.cita != null) localStorage.setItem("citaUNAL", JSON.stringify(CITA));
    else localStorage.removeItem("citaUNAL");
  } catch (e) { /* nada */ }
  CACHE_PROB.clear(); CACHE_PROB_P = null;
  textoCita();
  if (typeof pintarLista === "function") pintarLista();
  if (typeof RESULTADOS !== "undefined" && RESULTADOS.length) {
    if (document.getElementById("genOrden").value === "cupo") generarHorarios();
    else if (typeof pintarResultados === "function") pintarResultados();
  }
}

(function prepararCita() {
  const a = document.getElementById("citaApertura"), c = document.getElementById("citaHora");
  if (!a || !c) return;
  a.value = fechaInput(CITA.apertura);
  c.value = fechaInput(CITA.cita);
  a.addEventListener("change", guardarCita);
  c.addEventListener("change", guardarCita);
  document.getElementById("citaBorrar").addEventListener("click", () => { a.value = ""; c.value = ""; guardarCita(); });
  textoCita();
})();

/* ---------------- Cuellos de botella (malla) ---------------- */
function cuelloDe(codigo) {
  if (!INFER || !INFER.cuellos) return null;
  return INFER.cuellos.find((r) => r.codigo === String(codigo).split("-")[0]) || null;
}

/* ---------------- Tendencias: «Lo que dicen los datos» ---------------- */
const fmtPct = (x) => `${Math.round(x * 100)} %`;
// Hay materias del historial que ya no salen en la oferta ni en la malla: solo se sabe su código
const nombreMat = (d) => /^\d+$/.test(String(d.nombre)) ? `Asignatura ${d.nombre} (sin nombre en los datos)` : d.nombre;
// Las electivas se leían cada pocas horas: su hora es la de la primera
// lectura en que ya estaban agotadas, así que se muestra como «≤».
const textoAgotada = (d) => d.h_agotada != null
  ? `${d.tipo === "libre" ? "≤ " : "a las "}${d.h_agotada < 10 ? d.h_agotada.toFixed(1).replace(".", ",") : Math.round(d.h_agotada)} h`
  : `no (quedó ${fmtPct(1 - d.f_final)})`;

function barra(v, max, cls = "") {
  const w = max > 0 ? Math.max(2, Math.round((v / max) * 100)) : 0;
  return `<span class="inf-barra ${cls}"><i style="width:${w}%"></i></span>`;
}

function ordenEscasez(a, b) {
  const pa = a.p_agotada ?? 9, pb = b.p_agotada ?? 9;
  return pa - pb || b.f50 - a.f50;
}

function tarjetaEscasez(mats) {
  const filas = mats.filter((d) => d.tipo === "plan" && d.cap >= 10).sort(ordenEscasez).slice(0, 10);
  return `<article class="inf-card">
    <h3>Materias del plan que se quedan sin cupo</h3>
    <p class="inf-lead">Ordenadas por qué tan pronto se agotaron en la inscripción de ${periodoInfer()}. «Tomado a mitad» es la parte de su cupo que ya se había tomado cuando iba la mitad de toda la inscripción.</p>
    <table class="inf-tabla"><thead><tr><th>Materia</th><th>Grupos</th><th>Tomado a mitad</th><th>¿Se agotó?</th></tr></thead><tbody>
    ${filas.map((d) => `<tr><td>${esc(nombreMat(d))}</td><td class="num">${d.grupos}</td><td>${barra(d.f50, 1)}<span class="num">${fmtPct(d.f50)}</span></td><td>${textoAgotada(d)}</td></tr>`).join("")}
    </tbody></table></article>`;
}

function tarjetaCuellos(cue) {
  if (!cue.length) return "";
  return `<article class="inf-card">
    <h3>Cuellos de botella de la malla</h3>
    <p class="inf-lead">Materias que se llenan rápido <b>y</b> de las que dependen muchas otras (directa o indirectamente). Quedarse sin ellas puede atrasar varios semestres.</p>
    <ol class="inf-lista">${cue.slice(0, 8).map((r) => `<li><b>${esc(nombreMat(r))}</b>
      <span>${r.sem ? `sem ${r.sem} · ` : "nivelación · "}abre ${r.desbloquea} materias · ${fmtPct(r.f50)} tomado a mitad${r.h_agotada != null ? ` · agotada a las ${Math.round(r.h_agotada)}&nbsp;h` : ""}</span></li>`).join("")}</ol>
  </article>`;
}

function tarjetaFranjas(fr) {
  if (!fr || !fr.celdas.length) return "";
  const nombres = { LUNES: "Lun", MARTES: "Mar", MIERCOLES: "Mié", JUEVES: "Jue", VIERNES: "Vie", SABADO: "Sáb" };
  const por = new Map(fr.celdas.map((c) => [`${c.dia}|${c.franja}`, c]));
  const maxAbs = Math.max(...fr.celdas.map((c) => Math.abs(c.efecto)), 1);
  const dias = fr.dias.filter((d) => fr.celdas.some((c) => c.dia === d));
  const cab = `<tr><th></th>${dias.map((d) => `<th>${nombres[d] || d}</th>`).join("")}</tr>`;
  const filas = fr.franjas.map((f) => `<tr><th>${f}</th>${dias.map((d) => {
    const c = por.get(`${d}|${f}`);
    if (!c) return `<td class="vacia"></td>`;
    const claro = Math.abs(c.efecto) >= c.ee;
    const a = Math.min(1, Math.abs(c.efecto) / maxAbs);
    const color = c.efecto > 0 ? "var(--inf-mas)" : "var(--inf-menos)";
    const tip = `${nombres[d]} ${f}: ${c.efecto > 0 ? "+" : ""}${c.efecto} puntos (±${c.ee}) frente a la misma materia en otras franjas · ${c.n} grupos`;
    return `<td class="${claro ? "" : "dudosa"}" style="--a:${(a * 0.85).toFixed(2)};--c:${color}" title="${tip}">${c.efecto > 0 ? "+" : ""}${Math.round(c.efecto)}</td>`;
  }).join("")}</tr>`).join("");
  return `<article class="inf-card ancha">
    <h3>El «precio» de cada franja</h3>
    <p class="inf-lead">Cuántos puntos más (verde) o menos (gris) de su cupo tenía tomado un grupo a mitad de la inscripción según su día y hora, comparado con grupos de <b>la misma materia</b> y tamaño en otras franjas. Más puntos = más difícil de conseguir. Las celdas tenues no se distinguen del promedio con estos datos.</p>
    <div class="inf-franjas-w"><table class="inf-franjas"><thead>${cab}</thead><tbody>${filas}</tbody></table></div>
  </article>`;
}

function tarjetaElectivas(mats) {
  // a igual hora de agotarse, primero la de más cupo: se llevó más gente
  const filas = mats.filter((d) => d.tipo === "libre" && d.cap >= 5)
    .sort((a, b) => (a.h_agotada ?? 999) - (b.h_agotada ?? 999) || b.cap - a.cap || b.f50 - a.f50).slice(0, 10);
  if (!filas.length) return "";
  return `<article class="inf-card">
    <h3>Electivas que se agotan primero</h3>
    <p class="inf-lead">Libre elección ordenada por qué tan pronto se quedó sin cupo y, a igual hora, por cuánta gente se llevó. Las electivas se leían cada pocas horas, así que «≤ 4,9 h» quiere decir que ya estaban agotadas en la primera lectura. Dice qué buscan los estudiantes, no por qué (fama de buena, de fácil o el horario).</p>
    <table class="inf-tabla"><thead><tr><th>Electiva</th><th>Cupo</th><th>Tomado a mitad</th><th>¿Se agotó?</th></tr></thead><tbody>
    ${filas.map((d) => `<tr><td>${esc(nombreMat(d))}</td><td class="num">${d.cap}</td><td>${barra(d.f50, 1)}<span class="num">${fmtPct(d.f50)}</span></td><td>${textoAgotada(d)}</td></tr>`).join("")}
    </tbody></table></article>`;
}

function tarjetaCohortes(coh) {
  const filas = coh.filter((r) => r.materias >= 2 && r.sem < 10);
  if (!filas.length) return "";
  const max = Math.max(...filas.map((r) => r.inscritos));
  return `<article class="inf-card">
    <h3>Cuánta gente cursa cada semestre</h3>
    <p class="inf-lead">Inscritos promedio por materia disciplinar de cada semestre del plan (las de fundamentación las toman todas las ingenierías y no sirven para esto). «≥» marca semestres con materias agotadas: hubo más demanda que cupo.</p>
    <ul class="inf-barras">${filas.map((r) => `<li><span class="et">Sem ${r.sem}</span>${barra(r.inscritos, max)}<span class="num">${r.agotadas ? "≥" : ""}${r.inscritos}</span></li>`).join("")}</ul>
  </article>`;
}

function tarjetaLiberaciones(lib) {
  if (!lib) return "";
  const max = Math.max(...lib.por_semana.map((r) => r.cupos), 1);
  const masivos = lib.masivos.length
    ? `<p class="inf-nota">Aparte hubo ${lib.masivos.length} ajuste(s) masivo(s), cuando suben a la vez muchos grupos (${lib.masivos.map((x) => new Date(x.fecha).toLocaleDateString("es-CO", { day: "numeric", month: "short" })).join(", ")}): parecen ampliaciones de la universidad y no se cuentan arriba.</p>`
    : "";
  return `<article class="inf-card">
    <h3>Cuándo reaparecen los cupos</h3>
    <p class="inf-lead">Cupos que volvieron a aparecer después de la inscripción (cancelaciones y ampliaciones), por semana desde que abrió. Si te quedaste sin un grupo, las semanas 2 y 3 son las que más vale la pena revisar.</p>
    <ul class="inf-barras">${lib.por_semana.map((r) => `<li><span class="et">Semana ${r.semana}</span>${barra(r.cupos, max)}<span class="num">${r.cupos}</span></li>`).join("")}</ul>
    <p class="inf-sub">Donde más reaparecen</p>
    <ol class="inf-lista compacta">${lib.materias.slice(0, 6).map((r) => `<li><b>${esc(nombreMat(r))}</b><span>${r.cupos} cupos en ${r.eventos} momentos</span></li>`).join("")}</ol>
    ${masivos}
    <p class="inf-nota">Después de la inscripción las lecturas son espaciadas (una cada ${String(lib.horas_entre_lecturas_mediana).replace(".", ",")} h en mediana), así que no se puede saber a qué hora del día reaparecen; por semana sí.</p>
  </article>`;
}

function tarjetaFantasmas(fant) {
  const ks = Object.keys(fant || {});
  if (!ks.length) return "";
  const porMat = new Map();
  for (const k of ks) {
    const [cod, g] = k.split("|");
    const nom = (INFER.materias[cod] && INFER.materias[cod].nombre) || cod;
    if (!porMat.has(nom)) porMat.set(nom, []);
    porMat.get(nom).push(Number(g));
  }
  const lista = [...porMat].sort((a, b) => a[0].localeCompare(b[0], "es"))
    .map(([n, gs]) => `<li><b>${esc(n)}</b><span>grupo(s) ${gs.sort((a, b) => a - b).join(", ")}</span></li>`).join("");
  return `<article class="inf-card">
    <h3>Grupos que parecen reservados</h3>
    <p class="inf-lead">${ks.length} grupos no perdieron ni un cupo en toda la inscripción mientras los demás grupos de su materia se llenaban. Casi seguro son para otro plan o para admisión especial. En el catálogo llevan la marca «¿reservado?».</p>
    <details class="inf-det"><summary>Ver los ${ks.length}</summary><ol class="inf-lista compacta">${lista}</ol></details>
  </article>`;
}

function tarjetaCita(c) {
  if (!c || !c.validacion) return "";
  const v = c.validacion;
  const f = v.fiabilidad.filter((r) => r.prevista > 0.1 && r.prevista < 0.95);
  return `<article class="inf-card">
    <h3>Probabilidad de cupo en tu cita</h3>
    <p class="inf-lead">En el <b>Generador</b> puedes poner la hora en que abre la inscripción y la de tu cita: cada grupo muestra la probabilidad de que siga con cupo cuando te toque, y hay un orden «más fácil de conseguir cupo».</p>
    <p class="inf-lead">Probada con grupos que el modelo no vio: cuando dice…</p>
    <ul class="inf-barras">${f.map((r) => `<li><span class="et">${Math.round(r.prevista * 100)} %</span>${barra(r.real, 1)}<span class="num">pasó ${Math.round(r.real * 100)} %</span></li>`).join("")}</ul>
    <p class="inf-nota">Se equivoca en promedio ${Math.round(v.error_calibracion * 1000) / 10} puntos. Supone que la próxima inscripción se parece a la de ${periodoInfer()} (dos jornadas, con la noche de por medio).</p>
  </article>`;
}

function pintarInferencias() {
  const cont = document.getElementById("inferencias");
  if (!cont) return;
  if (!INFER) { cont.hidden = true; return; }
  const mats = Object.entries(INFER.materias).map(([codigo, d]) => ({ codigo, ...d }));
  const ap = new Date(INFER.base.apertura);
  cont.innerHTML = `
    <div class="inf-cab">
      <span class="etq-seccion">[ Lo que dicen los datos ]</span>
      <h3>Lo que dejó la inscripción de ${periodoInfer()}</h3>
      <p class="inf-lead">Calculado con las lecturas del SIA desde que abrió la inscripción (${ap.toLocaleDateString("es-CO", { weekday: "long", day: "numeric", month: "long" })}, ${ap.toLocaleTimeString("es-CO", { hour: "numeric", minute: "2-digit" })}). Son patrones de un solo semestre: se afinan cuando se sume el próximo.</p>
    </div>
    <div class="inf-grid">
      ${tarjetaEscasez(mats)}
      ${tarjetaCuellos(INFER.cuellos || [])}
      ${tarjetaFranjas(INFER.franjas)}
      ${tarjetaElectivas(mats)}
      ${tarjetaCohortes(INFER.cohortes || [])}
      ${tarjetaLiberaciones(INFER.liberaciones)}
      ${tarjetaCita(INFER.cita)}
      ${tarjetaFantasmas(INFER.fantasmas)}
    </div>`;
  cont.hidden = false;
  textoCita();
}
