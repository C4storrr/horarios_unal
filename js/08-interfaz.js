/* ============================================================================
   Navegación, exportar, compartir y arranque
   ---------------------------------------------------------------------------
   Parte de la planilla de horarios de la UNAL. Antes todo esto vivia en un
   unico <script> dentro de index.html; se separo por responsabilidad en
   varios archivos js/0N-*.js. OJO: NO son modulos ES. Siguen compartiendo UN
   solo ambito global, igual que cuando era un solo archivo: cada archivo ve
   las constantes, el estado y las funciones de los demas. Por eso el ORDEN de
   carga en index.html importa y debe respetarse (ver los <script> alli).

   Secciones 45-48: navegacion por pestanas, exportar a calendario (.ics),
   compartir por enlace, el grueso de los listeners de arranque y, al final, el
   BOOT: pintarAvance(), cargarDatos(), el setInterval de refresco y el registro
   del Service Worker (PWA). Debe cargarse ULTIMO: su codigo de nivel superior
   corre al instante y usa funciones y estado definidos en los archivos anteriores.
   ========================================================================== */

/* ================= Navegación por secciones =================
   Todo vive en una sola página: Horario (con el catálogo al lado), Generador,
   Mi avance, Planear, Tendencias y Herramientas, una sección tras otra. Los
   enlaces de la barra superior bajan hasta cada sección y se resaltan solos
   según la que esté en pantalla. irA() conserva su nombre porque el resto de
   la planilla lo llama (p. ej. «Usar este horario» o «Ver horarios posibles»).
   Los nombres viejos del hash (#horario, #generador, #cupos, #herramientas)
   siguen funcionando, así los enlaces compartidos no se rompen. */
const VISTAS = {
  horario:      {panel:"#panelHorario"},
  generador:    {panel:"#panelGenerador"},
  avance:       {panel:"#panelAvance"},
  plan:         {panel:"#panelPlaneador"},
  cupos:        {panel:"#panelTendencias"},
  herramientas: {panel:"#panelHerramientas"}
};
let vistaActual = "horario";

function marcarVista(v){
  vistaActual = v;
  document.querySelectorAll(".tabs button").forEach(b=>{
    if(b.dataset.vista===v) b.setAttribute("aria-current","true");
    else b.removeAttribute("aria-current");
  });
}

function irA(v, {foco=false, guardar=true, desplazar=true}={}){
  v = String(v||"").split("/")[0];
  if(!VISTAS[v]) v = "horario";
  const cambioDeVista = v !== vistaActual;
  marcarVista(v);
  const panel = $(VISTAS[v].panel);
  if(desplazar && panel){
    const suave = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    panel.scrollIntoView({behavior: suave ? "smooth" : "auto", block:"start"});
  }
  if(foco && panel){
    const h = panel.querySelector(".titulo h2");
    if(h){ h.tabIndex = -1; h.focus({preventScroll:true}); }
  }
  if(guardar && location.hash.slice(1).split("/")[0] !== v) history.replaceState(null,"","#"+v);
  actualizarInsignias();
  if(cambioDeVista && typeof gtag === "function"){
    // pageview virtual: cada sección se cuenta como una "página" propia
    gtag('event', 'page_view', {
      page_title: `Planilla de horario · ${v}`,
      page_location: location.origin + location.pathname + "#" + v,
      page_path: "/#" + v
    });
    evento('cambio_vista', {vista: v});
  }
}

/* Herramientas pesadas (plano del campus, mapa de calor…): se preparan la
   primera vez que su sección aparece en pantalla, no al cargar la página. */
function prepararHerramientaVisible(){
  if(!$("#herrDelta").hidden) dlCargar();
  if(!$("#herrCal").hidden) privAbrir("herrCal","hmIniciar");
  if(!$("#herrMov").hidden) privAbrir("herrMov","movIniciar");
  if(!$("#herrPob").hidden) privAbrir("herrPob","pobIniciar");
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

(function secciones(){
  const botones = [...document.querySelectorAll(".tabs button")];
  botones.forEach(b=>b.addEventListener("click", ()=>irA(b.dataset.vista)));
  window.addEventListener("hashchange", ()=>irA(location.hash.slice(1), {guardar:false}));

  // Resalta en la barra la sección que ocupa el centro de la pantalla
  const IO = window.IntersectionObserver;
  if(IO){
    const porPanel = new Map(Object.entries(VISTAS).map(([k,c])=>[$(c.panel),k]));
    const espia = new IO(ents=>{
      for(const en of ents) if(en.isIntersecting) marcarVista(porPanel.get(en.target));
    }, {rootMargin:"-45% 0px -50% 0px"});
    porPanel.forEach((_,el)=>{ if(el) espia.observe(el); });

    // Herramientas se prepara la primera vez que se asoma
    const herr = $("#panelHerramientas");
    const verHerr = new IO(ents=>{
      if(ents.some(en=>en.isIntersecting)){ verHerr.disconnect(); prepararHerramientaVisible(); }
    }, {rootMargin:"200px 0px"});
    verHerr.observe(herr);
  } else {
    prepararHerramientaVisible();
  }

  // Con un #seccion en el enlace, la página abre ahí; sin él, arriba.
  const inicial = location.hash.slice(1).split("/")[0];
  if(VISTAS[inicial]){
    setTimeout(()=>irA(inicial, {guardar:false}), 60);
    // Al llegar los datos las secciones de arriba crecen y la de destino se
    // corre: se vuelve a bajar una vez, salvo que la persona ya se haya movido.
    let movio = false;
    const marcarMovio = ()=>{ movio = true; };
    ["wheel","touchmove","keydown"].forEach(t=>window.addEventListener(t, marcarMovio, {once:true, passive:true}));
    const info = $("#infoSnapshots");
    if(info && window.MutationObserver){
      const obs = new window.MutationObserver(()=>{
        obs.disconnect();
        setTimeout(()=>{ if(!movio) irA(inicial, {guardar:false}); }, 150);
      });
      obs.observe(info, {childList:true, characterData:true, subtree:true});
    }
  }
  else marcarVista("horario");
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
/* Los ayudantes puros de .ics (icsUTC, primerDia, fechaISOLocal, escICS,
   plegarICS y la constante TZ_OFFSET_BOGOTA_MIN) viven en js/puros.js, con
   tests. Aquí quedan solo los mapas de días y dtstampUTC, que usa la hora
   actual (new Date()) y por eso no es pura. */
const DIA_ICS = {LUNES:"MO", MARTES:"TU", "MIÉRCOLES":"WE", JUEVES:"TH", VIERNES:"FR", "SÁBADO":"SA"};
const DIA_JS  = {LUNES:1, MARTES:2, "MIÉRCOLES":3, JUEVES:4, VIERNES:5, "SÁBADO":6};

function dtstampUTC(){
  const d=new Date(); const p=n=>String(n).padStart(2,"0");
  return `${d.getUTCFullYear()}${p(d.getUTCMonth()+1)}${p(d.getUTCDate())}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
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
      d.style.top = top+"%"; d.style.height = h+"%"; d.style.setProperty("--c", color);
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
