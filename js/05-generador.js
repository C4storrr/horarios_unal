/* ============================================================================
   Generador de horarios y preferencias de profesor
   ---------------------------------------------------------------------------
   Parte de la planilla de horarios de la UNAL. Antes todo esto vivia en un
   unico <script> dentro de index.html; se separo por responsabilidad en
   varios archivos js/0N-*.js. OJO: NO son modulos ES. Siguen compartiendo UN
   solo ambito global, igual que cuando era un solo archivo: cada archivo ve
   las constantes, el estado y las funciones de los demas. Por eso el ORDEN de
   carga en index.html importa y debe respetarse (ver los <script> alli).

   Secciones 18-24: generador automatico de horarios, relleno de huecos con
   electivas, preferencias de profesor, estimacion de agotamiento de cupos,
   demanda, electivas ordenadas por cupos y la grafica general de electivas.
   ========================================================================== */

/* ================= Generador de horarios =================
   Producto cartesiano de los grupos de cada materia candidata, podado con
   backtracking: en cuanto un grupo choca con lo ya elegido se corta la rama,
   así no hay que enumerar combinaciones imposibles. Las materias con menos
   grupos van primero, que es lo que más poda.

   La búsqueda no se detiene en los primeros 400 horarios que encuentra: los
   recorre todos y se queda con los 400 mejores según el orden elegido (un
   montículo «top-K», ver crearTopK en js/puros.js). Cuando el criterio solo
   puede empeorar al añadir materias (días, hora de entrada, hora de salida),
   se poda la rama en cuanto ya no puede entrar entre los 400. Dentro de cada
   materia se prueban primero los grupos más prometedores para ese criterio,
   así que si se alcanza el techo de tiempo lo encontrado ya es bueno. */
const GEN_PASO   = 60;      // resolución de la rejilla de bloqueos, en minutos (franjas de 1 hora)
const GEN_DESDE  = 6*60, GEN_HASTA = 22*60;
const GEN_LIMITE = 400;      // horarios que se muestran: los 400 MEJORES según el orden elegido
const GEN_NODOS  = 3000000;  // techo de seguridad para no congelar el navegador…
const GEN_MS     = 2500;     // …y lo mismo en tiempo (ms)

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
   compara sin ellas. Misma normalización que el buscador: normTexto (js/puros.js). */
const normProf = normTexto;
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

/* Días, huecos, hora de entrada y de salida (y sus promedios por día) de una
   combinación. El cálculo vive en js/puros.js (metricasSemana). */
function metricas(combo){
  const ses = [];
  for(const {g} of combo) for(const x of g.sesiones) ses.push(x);
  return metricasSemana(ses);
}

/* Clave de orden de un horario completo (menor = mejor). */
function claveCombo(modo, combo, prio){
  const extra = {
    prio: prio.size ? combo.filter(e=>!e.relleno && tieneProf(e.g,prio)).length : 0,
    demanda: modo==="demanda" ? demandaCombo(combo).media : undefined,
    indice:  modo==="indice"  ? indiceCombo(combo) : undefined,
    cupo:    modo==="cupo"    ? probCombo(combo).p : undefined
  };
  return claveOrden(modo, metricas(combo), extra);
}

/* Qué tan prometedor es un grupo suelto para el criterio (menor = antes).
   Solo decide el orden en que se exploran, no el resultado. */
function promesaGrupo(modo, g, m){
  const ses = g.sesiones;
  if(!ses.length) return 0;
  const ini = Math.min(...ses.map(x=>x.ini)), fin = Math.max(...ses.map(x=>x.fin));
  const dias = new Set(ses.map(x=>x.dia)).size;
  switch(modo){
    case "tarde":    return -ini;
    case "temprano": return fin;
    case "dias":     return dias;
    case "indice":   return -indiceGrupo(g);
    case "cupo": {
      const v = probGrupo(m, g);
      return v == null ? -1 : -v;
    }
    case "demanda": {
      const d = demandaGrupo(`${m.codigo}|${g.grupo}`);
      return d ? -d.velRel : 1;
    }
    default: return dias;   // menos días suele traer menos huecos
  }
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
  const modo = $("#genOrden").value;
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
      // Orden de exploración: primero el docente priorizado y luego los grupos
      // más prometedores para el criterio. Si se alcanza el techo de tiempo, lo
      // revisado es lo que el usuario más quería.
      const gs = [...gs0].map(g=>({g, p:prio.size?-tieneProf(g,prio):0, q:promesaGrupo(modo,g,m)}))
        .sort((a,b)=>a.p-b.p || a.q-b.q).map(x=>x.g);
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

  /* Choques precalculados: cada grupo recibe un número y se arma una tabla
     de cuáles chocan entre sí, así el backtracking no compara sesiones. */
  const lista = [], uid = new Map();
  for(const o of ops) for(const g of o.gs) if(!uid.has(g)){ uid.set(g, lista.length); lista.push(g); }
  const N = lista.length, choque = new Uint8Array(N*N);
  for(let a=0;a<N;a++) for(let b=a+1;b<N;b++)
    if(chocanGrupos(lista[a], lista[b])) choque[a*N+b] = choque[b*N+a] = 1;

  /* Podas por cota: estos valores solo pueden empeorar al añadir materias. Con
     docentes priorizados no se poda (la prioridad va antes que el criterio). */
  const podaDias = modo==="dias" && !prio.size;
  const podaIni  = modo==="tarde" && !prio.size;
  const podaFin  = modo==="temprano" && !prio.size;
  /* «?»: cota optimista = lo que llevo + el mejor grupo de cada materia que
     falta. Si ni así entra entre los 400, la rama sobra. */
  const podaInd = modo==="indice" && !prio.size;
  const mejorResto = new Array(ops.length+1).fill(0);
  if(podaInd) for(let k=ops.length-1;k>=0;k--)
    mejorResto[k] = mejorResto[k+1] + Math.max(...ops[k].gs.map(indiceGrupo));
  let sumaInd = 0;
  /* «más fácil de conseguir cupo»: la probabilidad conjunta solo baja al
     añadir materias; la cota optimista usa el mejor grupo de las que faltan.
     Un grupo sin dato cuenta como 1 (no castiga ni ayuda). */
  const matDe = new Map();
  for(const o of ops) for(const g0 of o.gs) matDe.set(g0, o.m);
  const pG = g0 => { const v = probGrupo(matDe.get(g0), g0); return v == null ? 1 : v; };
  const podaCupo = modo==="cupo" && !prio.size && avanceCita() != null;
  const mejorCupo = new Array(ops.length+1).fill(1);
  if(podaCupo) for(let k=ops.length-1;k>=0;k--)
    mejorCupo[k] = mejorCupo[k+1] * Math.max(...ops[k].gs.map(pG));
  let prodCupo = 1;
  const cuentaDia = new Map();
  let diasUsados = 0;
  const pilaIni = [24*60], pilaFin = [0];

  const top = crearTopK(GEN_LIMITE);
  const t0 = performance.now();
  let nodos=0, hallados=0, cortado=false, podo=false;
  const elegidos=[], ids=[];
  (function bt(i){
    if(cortado) return;
    if(i===ops.length){
      hallados++;
      // La clave se calcula sobre la pila misma; solo se copia el combo si
      // de verdad entra entre los 400 (la mayoría de las hojas no entra).
      const clave = claveCombo(modo, elegidos, prio);
      if(top.admite(clave)) top.agregar(clave, elegidos.slice());
      return;
    }
    for(const g of ops[i].gs){
      if(++nodos > GEN_NODOS || ((nodos & 2047)===0 && performance.now()-t0 > GEN_MS)){ cortado=true; return; }
      const u = uid.get(g);
      let choca = false;
      for(const v of ids) if(choque[u*N+v]){ choca = true; break; }
      if(choca) continue;
      // nuevos días que abriría este grupo y extremos de la jornada
      const nuevos = [];
      let gi = pilaIni[pilaIni.length-1], gf = pilaFin[pilaFin.length-1];
      for(const x of g.sesiones){
        if(!cuentaDia.get(x.dia) && !nuevos.includes(x.dia)) nuevos.push(x.dia);
        if(x.ini<gi) gi=x.ini; if(x.fin>gf) gf=x.fin;
      }
      if(top.lleno){
        const peor = top.peorClave();
        if(podaDias && diasUsados+nuevos.length > peor[1]){ podo=true; continue; }
        if(podaIni  && -gi > peor[1]){ podo=true; continue; }
        if(podaFin  && gf  > peor[1]){ podo=true; continue; }
        if(podaInd  && -Math.round((sumaInd + indiceGrupo(g) + mejorResto[i+1]) / ops.length) > peor[1]){ podo=true; continue; }
        if(podaCupo && -Math.round(prodCupo * pG(g) * mejorCupo[i+1] * 1000) > peor[1]){ podo=true; continue; }
      }
      for(const x of g.sesiones) cuentaDia.set(x.dia, (cuentaDia.get(x.dia)||0)+1);
      diasUsados += nuevos.length; pilaIni.push(gi); pilaFin.push(gf);
      if(podaInd) sumaInd += indiceGrupo(g);
      const pAntes = prodCupo; if(podaCupo) prodCupo *= pG(g);
      elegidos.push({m:ops[i].m, g, fam:ops[i].fam}); ids.push(u);
      bt(i+1);
      elegidos.pop(); ids.pop(); pilaIni.pop(); pilaFin.pop(); diasUsados -= nuevos.length;
      if(podaInd) sumaInd -= indiceGrupo(g);
      if(podaCupo) prodCupo = pAntes;
      for(const x of g.sesiones) cuentaDia.set(x.dia, cuentaDia.get(x.dia)-1);
      if(cortado) return;
    }
  })(0);
  RESULTADOS = top.orden();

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
  if($("#genOrden").value==="indice" && !INDICE_DOC)
    extra += ` Sin datos para este orden: se muestran por huecos.`;
  if($("#genOrden").value==="cupo" && avanceCita()==null)
    extra += ` Para este orden escribe tu cita arriba (y la hora en que abre la inscripción): mientras tanto se muestran por huecos.`;
  const podados = !cortado && podo;
  // Si se podó o se cortó no se contaron todos: el número es un mínimo.
  estado.textContent = `${cortado||podados?"Al menos ":""}${hallados.toLocaleString("es")} horarios sin cruces` +
    ` (de ${combos.toLocaleString("es")} combinaciones posibles)` +
    (cortado
      ? `. La búsqueda se detuvo tras revisar ${nodos.toLocaleString("es")} opciones para no congelar la página: se muestran los ${RESULTADOS.length} mejores encontrados; afina las franjas para revisarlas todas.`
      : hallados > RESULTADOS.length || podados
      ? `. Se muestran los ${RESULTADOS.length} mejores según el orden elegido.`
      : ".") +
    extra;
  pintarResultados();
  evento('generar_horario', {
    n_materias: mats.length, n_resultados: RESULTADOS.length,
    orden: $("#genOrden").value, con_relleno: cupo>0, exito:true
  });
}

/* Rellenar es caro, así que solo se hace sobre los mejores. */
const GEN_RELLENO_TOPE = 40;

/* Ordena las combinaciones según el criterio elegido arriba. Los docentes
   priorizados van antes que el criterio, y cada criterio trae sus propios
   desempates (ver claveOrden en js/puros.js). */
function ordenarResultados(lista){
  const modo = $("#genOrden").value;
  const prio = normSetProf(PROF_PRIORIZAR);
  return lista.map((c,n)=>({c, n, k:claveCombo(modo, c, prio)}))
    .sort((a,b)=>compararClaves(a.k,b.k) || a.n-b.n).map(x=>x.c);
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
  const pc = avanceCita()!=null ? probCombo(combo) : null;
  const tc = pc && pc.sinDato < combo.filter(x=>!x.relleno).length
    ? `<br><span class="gen-prob ${nivelProb(pc.p)}" title="Probabilidad de conseguir todos estos grupos en tu cita (producto de la de cada grupo; supone que son independientes)${pc.sinDato?` · ${pc.sinDato} grupo(s) sin dato`:""}">cupo en tu cita ≈ ${pctCinco(pc.p)}</span>` : "";
  art.innerHTML = `<header><b>Opción ${n}</b><span>${m.dias} día(s) · ${hh} · ${cr} cr` +
    `${nrel?` · +${nrel} electiva(s)`:""}<br>entras ${deMin(m.ini)} · sales ${deMin(m.fin)}${tc}</span></header>`;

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
    const estG = stG ? estimarAgotamiento(stG.actual, stG.vel7, stG.tUlt) : null;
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
  // Vive en 08-interfaz.js, que carga después: en la primera pintada aún no existe.
  if(typeof actualizarInsignias === "function") actualizarInsignias();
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
      ch.innerHTML = `${esc(nombre)}${barraDocente(nombre)} <span class="n" title="Grupos suyos entre las materias elegidas">${n} gr.</span>`+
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
  return {actual, maxHist, inscritos:Math.max(0,maxHist-actual), vel7, tUlt:+h[h.length-1].t};
}

/* ================= Estimado de cuándo se agota un cupo =================
   A partir de cuántos cupos quedan y a qué ritmo se están tomando (en
   cupos/semana, el mismo vel7 que ya se muestra en toda la página), proyecta
   en cuántos días llegaría a cero y qué fecha sería esa. No es una promesa
   —el ritmo de inscripción cambia de un día a otro, sobre todo cerca de la
   fecha límite— así que:
   · si el grupo no se está vaciando (vel7<=0) no hay nada que proyectar,
   · y si al ritmo actual faltarían más de dos meses, la proyección es tan
     ruidosa que estorba más de lo que ayuda, y se omite.
   · La proyección arranca en la ÚLTIMA LECTURA (desde), no en este momento:
     si el bot lleva un día sin leer, contar desde ahora correría la fecha un
     día. Y si lleva más de AGOTAMIENTO_VIGENCIA_DIAS sin leer (se cayó el bot,
     o terminó el semestre), el ritmo ya no describe nada y no se proyecta. */
const AGOTAMIENTO_TOPE_DIAS = 60;
const AGOTAMIENTO_VIGENCIA_DIAS = 3;
function estimarAgotamiento(actual, vel7Semana, desde){
  if(!(actual>0) || !(vel7Semana>0)) return null;
  const base = Number.isFinite(desde) ? desde : Date.now();
  const atraso = Math.max(0, (Date.now()-base)/864e5);   // días desde la última lectura
  if(atraso > AGOTAMIENTO_VIGENCIA_DIAS) return null;
  const total = actual/(vel7Semana/7);                    // días desde la última lectura hasta cero
  if(!Number.isFinite(total) || total>AGOTAMIENTO_TOPE_DIAS) return null;
  return {dias: Math.max(0, total-atraso), fecha:new Date(base+total*864e5)};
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

   La velocidad es la de su TRAMO MÁS RÁPIDO: el mayor ritmo al que perdió
   cupos entre dos lecturas separadas a lo sumo DEM_VENTANA (o entre dos
   lecturas seguidas, si entre ellas hubo un hueco del bot), contando como
   mínimo DEM_MIN_DIAS. Antes se medía desde la última vez que el grupo
   estuvo en su tope hasta su mínimo, y con los datos de 2026-2 eso fallaba
   en dos casos frecuentes:
   · la cola lenta: un grupo que perdió 89 cupos en 6 h y el último días
     después salía con «90 cupos en 5,5 días» → «se mueve». 163 de 584
     grupos quedaban subestimados así;
   · los regresos al tope a mitad de semestre (cancelaciones, cupos que la
     facultad reabre): el episodio arrancaba ahí y se perdía la inscripción.
   Medido así, en la inscripción casi todo grupo pierde cupos rápido, así que
   los umbrales de NIVEL_DEM son más altos que antes para seguir separando. */
const CACHE_DEMANDA = new Map();
const DEM_MIN_DIAS = 0.25;   // 6 h: evita que dos lecturas seguidas den un pico absurdo
const DEM_VENTANA = 864e5;   // 24 h: tramo más largo que se considera de un tirón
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
    let cap = 0;
    for(const p of h) if(p.cupos > cap) cap = p.cupos;
    if(cap > 0){
      // Todos los pares (i, j) a ≤24 h, más el par de lecturas seguidas: con
      // una lectura cada 30 min son ~50 pares por punto, nada para el navegador.
      let mejor = null;
      for(let j=1; j<h.length; j++){
        const tj = +h[j].t, cj = h[j].cupos;
        for(let i=j-1; i>=0 && (i===j-1 || tj - +h[i].t <= DEM_VENTANA); i--){
          const tomados = h[i].cupos - cj;
          if(tomados <= 0) continue;
          const dias = Math.max(DEM_MIN_DIAS, (tj - +h[i].t)/864e5);
          const velocidad = tomados/dias;          // cupos por día
          if(!mejor || velocidad > mejor.velocidad) mejor = {velocidad, tomados, dias, agotado: cj===0};
        }
      }
      const actual = h[h.length-1].cupos;
      out = mejor
        ? {velRel: mejor.velocidad/(cap+DEM_K), ...mejor, cap, actual}
        : {velRel:0, velocidad:0, tomados:0, cap, dias:0, agotado:false, actual};
    }
  }
  CACHE_DEMANDA.set(k, out);
  return out;
}

/* Demanda de una combinación: promedio de los grupos que tienen historial.
   Los que no lo tienen se omiten en vez de contar como cero, para no castigar a
   una electiva recién raspada frente a una materia con meses de lecturas. */
/* Orden «?»: promedio del índice por docente (INDICE_DOC) de las materias del
   horario. Un grupo sin docente con índice cuenta como 50 (neutro). El valor
   de cada grupo se guarda: el generador lo consulta millones de veces. */
const CACHE_INDICE = new WeakMap();
function indiceGrupo(g){
  let v = CACHE_INDICE.get(g);
  if(v === undefined){
    const vs = partirDocentes(g.profesores)
      .map(p => INDICE_DOC && INDICE_DOC.get(claveDocente(p)))
      .filter(x => x != null);
    v = vs.length ? vs.reduce((a,b)=>a+b,0)/vs.length : 50;
    if(INDICE_DOC) CACHE_INDICE.set(g, v);   // antes de cargar el índice no se guarda
  }
  return v;
}
function indiceCombo(combo){
  let suma=0, n=0;
  for(const e of combo){
    if(e.relleno) continue;
    suma += indiceGrupo(e.g); n++;
  }
  return n ? suma/n : 50;
}

function demandaCombo(combo){
  let suma=0, n=0;
  for(const {m,g} of combo){
    const d = demandaGrupo(`${m.codigo}|${g.grupo}`);
    if(d){ suma += d.velRel; n++; }
  }
  return n ? {media:suma/n, n} : {media:-1, n:0};
}

/* Con DEM_K = 5: «vuela» ≈ perdió más de la mitad de su cupo en 6 h (17 de 30);
   «se mueve» ≈ esa misma mitad en un día. En 2026-2: 255 grupos vuelan, 238 se
   mueven y 91 van tranquilos. */
const NIVEL_DEM = v =>
  v >= 2   ? {cls:"alta",  txt:"vuela"} :
  v >= 0.5 ? {cls:"media", txt:"se mueve"} :
  v >  0   ? {cls:"baja",  txt:"tranquilo"} : null;

function insigniaDemanda(k){
  const d = demandaGrupo(k);
  if(!d || !d.velRel) return "";
  const nv = NIVEL_DEM(d.velRel);
  const vel = d.velocidad>=10 ? Math.round(d.velocidad) : d.velocidad.toFixed(1);
  return `<span class="dem ${nv.cls}" title="En su tramo más rápido perdió ${d.tomados} de ${d.cap} cupos en ${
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
  temaGraficas();
  grafico=new Chart(ctx,{
    type:"bar",
    data:{labels:et, datasets:[
      {label:"Inscritos (aprox.)", data:filas.map(f=>f.inscritos), backgroundColor:colorTema("--accent")},
      {label:"Cupos disponibles", data:filas.map(f=>f.actual), backgroundColor:colorTema("--sec-30")}
    ]},
    options:{
      indexAxis:"y", maintainAspectRatio:false, animation:false,
      plugins:{
        legend:{labels:{font:{family:"Inter", size:11}, boxWidth:14}},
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
        x:{stacked:true, beginAtZero:true, title:{display:true, text:"Cupos", font:{family:"Inter", size:11}},
           ticks:{font:{family:"IBM Plex Mono", size:10}, precision:0}},
        y:{stacked:true, ticks:{font:{family:"Inter", size:11}}, grid:{display:false}}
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
    let total = 0, hayDato = false, vel7 = 0, tUlt = -Infinity;
    for(const g of grupos){
      if(g.cupos !== null){ total += g.cupos; hayDato = true; }
      const st = statsGrupo(`${m.codigo}|${g.grupo}`);
      if(st){ vel7 += st.vel7; tUlt = Math.max(tUlt, st.tUlt); }
    }
    filas.push({m, grupos, total: hayDato ? total : null, vel7, tUlt});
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
    const estE = f.vel7>0 ? estimarAgotamiento(f.total, f.vel7, f.tUlt) : null;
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

  temaGraficas();
  graficoElectivas = new Chart(ctx, {
    type: "line",
    data: {datasets: [{
      label: "Total de cupos en electivas",
      data: serie.map(p=>({x:+p.t, y:p.cupos, n:p.n})),
      borderColor: colorTema("--acento-fuerte"), backgroundColor: colorTema("--acento-suave"),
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
           },
        y:{beginAtZero:true, title:{display:true, text:"Cupos disponibles", font:{family:"Inter", size:11}},
           ticks:{font:{family:"IBM Plex Mono", size:10}, precision:0}}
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
  temaGraficas();
  grafico=new Chart(ctx,{
    type:"line",
    data:{datasets},
    options:{
      maintainAspectRatio:false, animation:false,
      interaction:{mode:"nearest", intersect:false},
      plugins:{
        legend:{labels:{font:{family:"Inter", size:11}, boxWidth:14}},
        tooltip:{callbacks:{
          title:its=>fmtFecha(new Date(its[0].parsed.x)),
          label:c=>` ${c.dataset.label}: ${c.parsed.y} cupos` + (c.raw && c.raw.anc ? ` (sin lecturas en el rango; \u00faltima: ${fmtFecha(new Date(c.raw.anc))})` : "")
        }}
      },
      scales:{
        x:{type:"linear", min:vent.desde, max:vent.hasta,
           ticks:{font:{family:"IBM Plex Mono", size:10}, maxRotation:60, autoSkip:true, maxTicksLimit:10,
                  callback:fmtEje},
           },
        y:{beginAtZero:true, title:{display:true, text:"Cupos disponibles", font:{family:"Inter", size:11}},
           ticks:{font:{family:"IBM Plex Mono", size:10}, precision:0}}
      }
    }
  });
}

