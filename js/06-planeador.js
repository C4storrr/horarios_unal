/* ============================================================================
   Planeador de semestres futuros
   ---------------------------------------------------------------------------
   Parte de la planilla de horarios de la UNAL. Antes todo esto vivia en un
   unico <script> dentro de index.html; se separo por responsabilidad en
   varios archivos js/0N-*.js. OJO: NO son modulos ES. Siguen compartiendo UN
   solo ambito global, igual que cuando era un solo archivo: cada archivo ve
   las constantes, el estado y las funciones de los demas. Por eso el ORDEN de
   carga en index.html importa y debe respetarse (ver los <script> alli).

   Secciones 25-26: el planeador de semestres futuros (PLAN, PLAN_SELECCION) y
   los topes de creditos, con sus botones de arranque.
   ========================================================================== */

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
      // Semestres que ya terminaron (p. ej. la columna «2026-2» de un plan
      // guardado antes de pasar a 2027-1): vacíos se quitan; con materias se
      // conservan, con un aviso, para que el estudiante decida qué hacer.
      const vigentes = p.filter(s => !(esPeriodoPasado(s.nombre) && !s.items.length));
      if(vigentes.length !== p.length){ p.splice(0, p.length, ...vigentes); cambio = true; }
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
    <div class="pc-disponible">${credCol>tope?`${credCol-tope} cr por encima`:`${tope-credCol} cr disponibles`}</div>${
      esPeriodoPasado(sem.nombre) ? `<div class="pc-pasado">Este semestre ya terminó. Marca en tu avance lo que aprobaste y quítalo del plan.</div>` : ""}`;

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
    if(!PLAN[i]) PLAN.push({nombre:base[i]?.nombre||periodoTras(PLAN[i-1]?.nombre,i),items:[],...(base[i]?.tope?{tope:base[i].tope}:{})});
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
  // Sigue a la última columna («2027-1» → «2027-2») aunque PERIODO_BASE haya
  // avanzado desde que se armó el plan.
  const nombre=periodoTras(PLAN[idx-1]?.nombre, idx);
  PLAN.push({nombre,items:[]}); guardarYPintarPlan();
  evento('agregar_semestre_plan',{indice:idx,periodo:nombre});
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

