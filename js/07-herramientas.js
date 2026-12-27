/* ============================================================================
   Herramientas y material del libro
   ---------------------------------------------------------------------------
   Parte de la planilla de horarios de la UNAL. Antes todo esto vivia en un
   unico <script> dentro de index.html; se separo por responsabilidad en
   varios archivos js/0N-*.js. OJO: NO son modulos ES. Siguen compartiendo UN
   solo ambito global, igual que cuando era un solo archivo: cada archivo ve
   las constantes, el estado y las funciones de los demas. Por eso el ORDEN de
   carga en index.html importa y debe respetarse (ver los <script> alli).

   Queda una sola herramienta: Delta perdido (trilateracion sobre el plano del
   campus). Se prepara la primera vez que se muestra la pestana Herramientas
   (ver prepararHerramientaVisible en js/08-interfaz.js).
   ========================================================================== */

/* ================= Trilateración (ayudantes de «Delta perdido») =================
   Intersección de circunferencias: de cada pareja se toma el cruce más cercano a una
   referencia si cae dentro de la tolerancia, y se promedian. */
const geoNum = t => Number(String(t).trim().replace(",","."));

const geoFmt = (v,d=4) => Number.isFinite(v) ? v.toFixed(d) : "—";

/* geoInterseccion() (intersección de circunferencias) vive en js/puros.js, con tests. */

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
      if(s>=4 && l.n){ ctx.font='500 10px "Inter",sans-serif'; ctx.fillStyle="#5C6B60"; ctx.fillText(l.n,X(l.x),Y(l.y)+12); ctx.font='600 10px "IBM Plex Mono",monospace'; } } }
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
      ctx.fillStyle="#2B5DA8"; ctx.font='700 12px "Inter",sans-serif'; ctx.fillText("AB"[i],X(c.x)+11,Y(c.y)-9); });
    if(o.R){
      ctx.fillStyle="#B3372E"; ctx.globalAlpha=.75;
      for(const q of o.R.inter){ ctx.beginPath(); ctx.arc(X(q.x),Y(q.y),3,0,6.2832); ctx.fill(); }
      ctx.globalAlpha=1;
      if(o.estado==="ok"){ const m=o.R.prom, cx=X(m.x), cy=Y(m.y);
        if(o.R.inter.length>1){ ctx.strokeStyle="#2B5DA8"; ctx.lineWidth=1; ctx.beginPath(); ctx.arc(cx,cy,Math.max(Math.hypot(m.sx,m.sy)*s,6),0,6.2832); ctx.stroke(); }
        ctx.fillStyle="#7fd6e6"; ctx.strokeStyle="#2B5DA8"; ctx.lineWidth=2; rombo(cx,cy,9); ctx.fill(); ctx.stroke();
        ctx.fillStyle="#2B5DA8"; ctx.font='700 12px "Inter",sans-serif'; ctx.fillText("Δ",cx+12,cy-10); }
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
