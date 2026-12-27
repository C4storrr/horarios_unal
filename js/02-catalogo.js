/* ============================================================================
   Catálogo, lista de materias y grilla semanal
   ---------------------------------------------------------------------------
   Parte de la planilla de horarios de la UNAL. Antes todo esto vivia en un
   unico <script> dentro de index.html; se separo por responsabilidad en
   varios archivos js/0N-*.js. OJO: NO son modulos ES. Siguen compartiendo UN
   solo ambito global, igual que cuando era un solo archivo: cada archivo ve
   las constantes, el estado y las funciones de los demas. Por eso el ORDEN de
   carga en index.html importa y debe respetarse (ver los <script> alli).

   Secciones 10-13: enlaces a Los Estudiantes, pintado de la lista de materias,
   colores, sparklines, la grilla semanal (pintarHorario, sesionesSeleccion) y
   los avisos de coherencia del horario con el plan.
   ========================================================================== */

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

/* Barrita del índice del docente (ver INDICE_DOC). Va sin texto a propósito. */
function barraDocente(nombre){
  const v = INDICE_DOC && INDICE_DOC.get(claveDocente(nombre));
  return v == null ? "" : `<span class="ind-doc" style="--v:${Math.max(3, v)}%" aria-hidden="true"></span>`;
}

function enlacesDocentes(txt){
  const nombres = partirDocentes(txt);
  if(!nombres.length) return esc(txt || "Sin profesor asignado");
  if(!LOS_ESTUDIANTES) return nombres.map(n => esc(n) + barraDocente(n)).join(" · ");
  return nombres.map(n =>
    `<a class="prof-link" href="${LOS_ESTUDIANTES}${encodeURIComponent(babel(n))}" target="_blank"
        rel="noopener noreferrer"
        title="Ver calificaciones de ${esc(n)} en Los Estudiantes (puede que no tenga ficha)"
        onclick="evento('clic_docente_los_estudiantes',{docente:${JSON.stringify(n)}})"
     >${esc(n)}<span class="prof-flecha" aria-hidden="true">↗</span></a>${barraDocente(n)}`
  ).join(" · ");
}

/* Las materias que estás usando (en tu horario o en el generador) reciben
   colores distintos entre sí: cada una toma el primero de la paleta que no
   tenga otra activa, y lo conserva mientras siga activa. Las demás usan un
   color fijo según su código. */
const COLOR_ACTIVO = new Map();
function colorDe(codigo){
  const activos = new Set([...seleccion.map(k=>k.split("|")[0]), ...CANDIDATAS]);
  if(activos.has(codigo)){
    for(const c of [...COLOR_ACTIVO.keys()]) if(!activos.has(c)) COLOR_ACTIVO.delete(c);
    if(!COLOR_ACTIVO.has(codigo)){
      const usados = new Set(COLOR_ACTIVO.values());
      COLOR_ACTIVO.set(codigo, PALETA.find(x=>!usados.has(x)) ?? PALETA[COLOR_ACTIVO.size % PALETA.length]);
    }
    return COLOR_ACTIVO.get(codigo);
  }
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
  const accent=getComputedStyle(document.documentElement).getPropertyValue("--accent").trim()||"#22c55e";
  ctx.lineWidth=2.5; ctx.strokeStyle=accent; ctx.beginPath();
  datos.forEach((p,i)=>{
    const x=4+(W-8)*((+p.t-x0)/((x1-x0)||1));
    const y=H-4-(H-8)*(p.cupos/y1);
    i?ctx.lineTo(x,y):ctx.moveTo(x,y);
  });
  ctx.stroke();
  const u=datos[datos.length-1];
  ctx.fillStyle=u.cupos<=0?"#f43f5e":"#22c55e";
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
    btn.innerHTML=`<span class="flecha">▸</span><span class="cod">${m.codigo}</span><span class="nom">${m.nombre}</span>${selloDe(ev)}<span class="cred">${m.creditos}&nbsp;cr</span>`;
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
        const est = estimarAgotamiento(st.actual, st.vel7, st.tUlt);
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
          ${typeof chipsInferencia==="function" ? chipsInferencia(m, g) : ""}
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
      // El CSS mezcla --c con el tema (fondo y texto legibles en claro y oscuro)
      b.style.setProperty("--c", s.color);
      b.title=`${s.nombre}${s.etq?" · "+s.etq:""} ${s.grupo} · ${deMin(s.ini)}–${deMin(s.fin)}${s.salon?" · "+s.salon:""}`;
      b.innerHTML=`<b>${s.nombre}</b>${s.etq?`<span class="etq">${s.etq}</span>`:""}<span class="mono">${deMin(s.ini)}–${deMin(s.fin)}${s.salon?"<br>"+s.salon:""}</span>`;
      col.appendChild(b);
    });
    gr.appendChild(col);
  }

  pintarDetalleImpresion();
  // Vive en 08-interfaz.js, que carga después: en la primera pintada aún no existe.
  if(typeof actualizarInsignias === "function") actualizarInsignias();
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

