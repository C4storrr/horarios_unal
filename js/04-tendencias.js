/* ============================================================================
   Tendencias de cupos, snapshots y demanda
   ---------------------------------------------------------------------------
   Parte de la planilla de horarios de la UNAL. Antes todo esto vivia en un
   unico <script> dentro de index.html; se separo por responsabilidad en
   varios archivos js/0N-*.js. OJO: NO son modulos ES. Siguen compartiendo UN
   solo ambito global, igual que cuando era un solo archivo: cada archivo ve
   las constantes, el estado y las funciones de los demas. Por eso el ORDEN de
   carga en index.html importa y debe respetarse (ver los <script> alli).

   Secciones 16-17 (snapshots y preparacion de tendencias). Las secciones de
   demanda, agotamiento, electivas y la grafica general viven en 05-generador.js
   por quedar intercaladas con el generador en el original; aqui queda la parte
   de snapshots y el arranque de las tendencias (Chart.js).
   ========================================================================== */

/* ================= Resumen por snapshot =================
   El historial viene por grupo, no por corrida. Para poder preguntar «¿qué
   cambió en la lectura de las 6 de la tarde?» hay que reagruparlo: se juntan
   en una misma corrida todos los puntos cuyos instantes están pegados: dentro
   de un barrido las lecturas van con un minuto de diferencia y los barridos
   salen cada 30 minutos, así que un hueco de más de 6 minutos marca corrida
   nueva. Contra el run_id real de 2026-2 (506 corridas) da 452 snapshots:
   junta las corridas que coinciden en el tiempo (la de GitHub y la local
   leyendo a la vez, que para esta vista son la misma foto) y parte unas
   pocas que se atascaron a mitad. series.json no trae el run_id. */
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
    cab.innerHTML = `<i style="background:${MATERIAS.has(m.cod)?colorDe(m.cod):"var(--muted)"}"></i>` +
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

