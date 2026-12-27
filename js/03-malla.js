/* ============================================================================
   Malla de prerrequisitos: mapa 3D y malla 2D
   ---------------------------------------------------------------------------
   Parte de la planilla de horarios de la UNAL. Antes todo esto vivia en un
   unico <script> dentro de index.html; se separo por responsabilidad en
   varios archivos js/0N-*.js. OJO: NO son modulos ES. Siguen compartiendo UN
   solo ambito global, igual que cuando era un solo archivo: cada archivo ve
   las constantes, el estado y las funciones de los demas. Por eso el ORDEN de
   carga en index.html importa y debe respetarse (ver los <script> alli).

   Secciones 14-15: el mapa 3D del avance (Three.js, carga diferida con import()
   dinamico) y la malla 2D de prerrequisitos conectada, mas pintarAvance().
   ========================================================================== */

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
  g.font="600 25px 'Inter', sans-serif"; g.fillText(abreviar3D(linea2),192,72);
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
/* Doble clic: muestra las conexiones de la materia; otro doble clic sobre la
   misma materia las quita. */
function mostrarRelacionesMalla2D(id){
  clearTimeout(MALLA2D.clickTimer); MALLA2D.clickTimer=null;
  if(MALLA2D.seleccion===id && MALLA2D.relacionesVisibles){ limpiarSeleccionMalla2D(); return; }
  seleccionarMalla2D(id,{mostrarRelaciones:true});
}

function limpiarSeleccionMalla2D(){
  clearTimeout(MALLA2D.clickTimer); MALLA2D.clickTimer=null;
  MALLA2D.seleccion=null; MALLA2D.relaciones=null; MALLA2D.relacionesVisibles=false;
  const malla=$("#malla"); malla.classList.remove("con-seleccion");
  malla.querySelectorAll(".caja").forEach(b=>b.classList.remove("seleccionada","prerrequisito","desbloqueada","no-relacionada"));
  $("#mallaLineas").replaceChildren(); $("#malla2dBuscar").value=""; $("#malla2dLimpiar").hidden=true;
  $("#malla2dDetalleTitulo").textContent="Selecciona una asignatura";
  $("#malla2dDetalleMeta").textContent="Un clic aprueba o desmarca; el doble clic muestra o quita las conexiones.";
  $("#malla2dResumen").textContent="Marca tu avance con un clic. Las relaciones aparecen al hacer doble clic sobre una materia; otro doble clic las quita.";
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
  // Vive en 08-interfaz.js, que carga después: en la primera pintada aún no existe.
  if(typeof actualizarInsignias === "function") actualizarInsignias();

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
  b.innerHTML=`<span class="n">${d.nom}</span><span class="c">${cod} · ${d.cr}&nbsp;cr</span>`;
  b.title = ev.estado==="aprobada" ? "Aprobada · clic: desmarcar · doble clic: ver o quitar conexiones"
    : ev.faltan.length ? "Falta: " + ev.faltan.map(listaOps).join(", ") + " · clic para marcar como aprobada · doble clic para ver o quitar conexiones"
    : ev.ca ? "Falta: " + textoCA(ev.ca) + " · clic para marcar como aprobada · doble clic para ver o quitar conexiones"
    : "Puedes inscribirla · clic: marcar como aprobada · doble clic: ver o quitar conexiones";
  // Cuello de botella (prediccion/inferencias.py): sin marca visible, solo
  // se menciona en el aviso al pasar el cursor.
  const cue = typeof cuelloDe==="function" ? cuelloDe(cod) : null;
  if(cue) b.title += ` · Cuello de botella: en ${typeof periodoInfer === "function" ? periodoInfer() : "2026-2"} se tomó el ${Math.round(cue.f50*100)} % de su cupo a mitad de la inscripción y abre ${cue.desbloquea} materias`;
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
    : `<span class="c">${r.agr} · ${r.cr}&nbsp;cr</span>`;
  b.innerHTML = `<span class="n">${r.nom}</span>${pie}`;

  if(ev.cubre){
    b.title = `Cubierta por ${nombrePlan(ev.cubre)} (${ev.cubre}) · doble clic: ver o quitar conexiones`;
  }else{
    b.title = ev.estado==="aprobada" ? "Marcada como aprobada · clic: desmarcar · doble clic: ver o quitar conexiones"
      : ev.ca ? "Falta: " + textoCA(ev.ca) + " · clic para marcarla · doble clic para ver o quitar conexiones"
      : r.grupo ? "Se marca sola al aprobar una asignatura del grupo · clic para marcarla a mano · doble clic: ver o quitar conexiones"
      : "Casilla flexible del plan · clic para marcarla · doble clic: ver o quitar conexiones";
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

