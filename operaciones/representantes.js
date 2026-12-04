'use strict';
/* Representantes de edificio y comité (M80 y M60).
   El equipo da de alta presidentes de edificio; ellos entran en /representantes/manzana-XX
   y ven cuotas, departamentos por verificar (con acta de asamblea), avisos, incidencias y archivos. */
(function registrarRepresentantes(){
  const item={k:'representantes',t:'Portal de representantes',i:'🧑‍💼'};
  VISTAS_M60.push({g:'Comunidad'},item);
  const k=MENU.findIndex(v=>v.g==='Comunidad');
  MENU.splice(k+1,0,item);
})();
const urlRepresentantes=c=>location.origin+'/representantes/manzana-'+String(c?.codigo||'').replace(/\D/g,'');
const renderSinRepresentantes=render;
// eslint-disable-next-line no-global-assign
render=async function(){
  if(V!=='representantes')return renderSinRepresentantes();
  const condominio=condominioActivo;
  loading();
  try{
    const d=await rpc('pg_operaciones_representantes_v2',{...C,p_condominio:condominio.id});
    if(!d.ok)throw new Error(d.error);
    if(condominio!==condominioActivo||V!=='representantes')return;
    pintarRepresentantes(condominio,d);pintarBadges();
  }catch(e){
    if(condominio!==condominioActivo||V!=='representantes')return;
    $('vista').innerHTML=`<div class="empty"><div class="e">⚠️</div><div class="t">No se pudo cargar esta sección</div>
      <div style="margin-top:12px;font-size:.8rem;color:var(--warn)">${esc(e&&e.message?e.message:e)}</div>
      <button class="btn gh" style="margin-top:12px" onclick="render()">Reintentar</button></div>`;
  }
};
/* Accesos genéricos: uno por edificio y uno general por manzana (no a nombre de una persona).
   Si cambia el presidente, solo se genera una contraseña nueva. */
const repMz=(condominio,e)=>condominio.codigo==='M60'?String(e).slice(0,2):String(condominio.codigo||'').replace(/\D/g,'');
const repUsuarioEdificio=(condominio,e)=>`r${repMz(condominio,e)}.edificio.${String(e).toLowerCase().replace(/[^a-z0-9-]/g,'')}`;
const repGenerales=condominio=>condominio.codigo==='M60'?['60','61']:[String(condominio.codigo||'').replace(/\D/g,'')];
function pintarRepresentantes(condominio,d){
  const reps=d.representantes||[],eds=d.edificios||[],url=urlRepresentantes(condominio);
  const porUsuario=Object.fromEntries(reps.map(r=>[r.usuario,r]));
  const filas=[...repGenerales(condominio).map(m=>({tipo:'manzana',alcance:m,usuario:`r${m}.general`,nombre:`General · Manzana ${m}`,etiqueta:`Manzana ${m} · todos los edificios`})),
    ...eds.map(e=>({tipo:'edificio',alcance:e,usuario:repUsuarioEdificio(condominio,e),nombre:`Edificio ${e}`,etiqueta:`Edificio ${e}`}))];
  const genericos=new Set(filas.map(f=>f.usuario)),otros=reps.filter(r=>!genericos.has(r.usuario));
  const faltan=filas.filter(f=>!porUsuario[f.usuario]),activos=filas.filter(f=>porUsuario[f.usuario]?.activo).length;
  const fila=f=>{const r=porUsuario[f.usuario];
    return `<tr><td><b>${esc(f.etiqueta)}</b></td><td><code>${esc(f.usuario)}</code></td>
      <td>${!r?'<span class="pill p-gray">Sin crear</span>':`<span class="pill ${r.activo?'p-ok':'p-warn'}">${r.activo?'Activo':'Sin acceso'}</span>${r.bloqueado?' <span class="pill p-warn">Bloqueado 15 min</span>':''}`}</td>
      <td>${r?(r.ultimo_acceso?fecha(r.ultimo_acceso):'Nunca'):'—'}</td>
      <td>${r?`${r.ver_detalle?`<span class="pill p-ok">Por departamento</span><br><small>${esc(r.acta||'')}</small>`:'Solo totales'}<br><button class="btn gh sm" data-rep-permiso="${esc(r.usuario)}" data-ver="${r.ver_detalle?'false':'true'}">${r.ver_detalle?'Quitar detalle':'Dar detalle'}</button>`:'—'}</td>
      <td style="white-space:nowrap">${!r?`<button class="btn sm" data-crear="${esc(f.usuario)}">Crear acceso</button>`:`<button class="btn gh sm" data-rep="${esc(r.usuario)}" data-acc="restablecer">${r.activo?'Nueva contraseña':'Reactivar'}</button>${r.activo?` <button class="btn gh sm" data-rep="${esc(r.usuario)}" data-acc="revocar">Quitar</button>`:''}`}</td></tr>`;};
  const cab='<thead><tr><th>Acceso</th><th>Usuario</th><th>Estado</th><th>Último acceso</th><th>Ve</th><th></th></tr></thead>';
  $('vista').innerHTML=`<div class="card"><h2>Portal de representantes · ${esc(condominio.nombre)}</h2>
    <p class="sub">Los accesos son por edificio, no a nombre de una persona: el representante en turno entra con el usuario de su edificio y ve las cuotas, los departamentos por verificar (si la asamblea lo autoriza), los avisos, las incidencias y los archivos de ese edificio. El acceso general ve todos los edificios. Si cambia el representante, solo genera una contraseña nueva.</p>
    <div class="copy" style="margin-top:12px;display:flex;gap:8px;align-items:center;background:var(--silver);padding:9px 11px;border-radius:10px"><code style="flex:1">${esc(url)}</code><button class="btn gh sm" id="copiarUrlRep">Copiar liga</button></div>
    ${faltan.length?`<div class="acts"><button class="btn" id="crearTodos">Crear los ${faltan.length} accesos que faltan</button></div>`:''}</div>
    <div class="kpis m60-kpis">${kpiPanel('Accesos activos',activos+' / '+filas.length)}${kpiPanel('Han entrado alguna vez',filas.filter(f=>porUsuario[f.usuario]?.ultimo_acceso).length)}${kpiPanel('Con detalle por depto.',filas.filter(f=>porUsuario[f.usuario]?.ver_detalle).length)}</div>
    <div class="card"><h3>Acceso general</h3><div class="cond-tabla"><table>${cab}<tbody>${filas.filter(f=>f.tipo==='manzana').map(fila).join('')}</tbody></table></div></div>
    <div class="card"><h3>Edificios</h3><div class="cond-tabla"><table>${cab}<tbody>${filas.filter(f=>f.tipo==='edificio').map(fila).join('')}</tbody></table></div></div>
    ${otros.length?`<div class="card"><h3>Otros accesos</h3><p class="sub">Accesos anteriores a nombre de personas. Puedes quitarlos.</p><div class="cond-tabla"><table><tbody>${otros.map(r=>`<tr><td>${esc(r.nombre)}</td><td><code>${esc(r.usuario)}</code></td><td><span class="pill ${r.activo?'p-ok':'p-warn'}">${r.activo?'Activo':'Sin acceso'}</span></td><td>${r.activo?`<button class="btn gh sm" data-rep="${esc(r.usuario)}" data-acc="revocar">Quitar</button>`:''}</td></tr>`).join('')}</tbody></table></div></div>`:''}`;
  const crear=async f=>{const r=await rpc('pg_operaciones_representantes_v2',{...C,p_condominio:condominio.id,p_cambio:{accion:'crear',nombre:f.nombre,rol:f.tipo,alcance:f.alcance,usuario:f.usuario}});
    if(!r.ok)throw new Error(f.etiqueta+': '+r.error);return r;};
  $('copiarUrlRep').onclick=async()=>{try{await navigator.clipboard.writeText(url);toast('Liga copiada','good');}catch{toast(url);}};
  $('vista').querySelectorAll('[data-crear]').forEach(b=>b.onclick=async()=>{b.disabled=true;
    try{const f=filas.find(x=>x.usuario===b.dataset.crear),r=await crear(f);pintarRepresentantes(condominio,r);mostrarClavesRep([{...f,clave:r.clave}],condominio);}
    catch(err){toast(err.message,'err');b.disabled=false;}});
  if($('crearTodos'))$('crearTodos').onclick=async()=>{const b=$('crearTodos');b.disabled=true;const hechas=[];let ultimo=null,error='';
    for(const f of faltan){b.textContent=`Creando ${hechas.length+1} de ${faltan.length}…`;
      try{ultimo=await crear(f);hechas.push({...f,clave:ultimo.clave});}catch(err){error=err.message;break;}}
    if(ultimo)pintarRepresentantes(condominio,ultimo);if(error)toast(error,'err');if(hechas.length)mostrarClavesRep(hechas,condominio);};
  $('vista').querySelectorAll('[data-rep-permiso]').forEach(b=>b.onclick=async()=>{
    let acta='';if(b.dataset.ver==='true'){acta=prompt('Mostrar el estado por departamento requiere acuerdo de asamblea (Ley de Condominio QRoo art. 69).\nEscribe la referencia del acta (fecha y punto):');if(!acta)return;}
    b.disabled=true;
    try{const r=await rpc('pg_operaciones_representantes_v2',{...C,p_condominio:condominio.id,p_cambio:{accion:'permisos',usuario:b.dataset.repPermiso,ver_detalle:b.dataset.ver==='true',acta}});
      if(!r.ok)throw new Error(r.error);pintarRepresentantes(condominio,r);toast('Permiso actualizado','good');}
    catch(err){toast(err.message,'err');b.disabled=false;}});
  $('vista').querySelectorAll('[data-rep]').forEach(b=>b.onclick=async()=>{
    if(b.dataset.acc==='revocar'&&!confirm('¿Quitar el acceso '+b.dataset.rep+'?'))return;
    b.disabled=true;
    try{const r=await rpc('pg_operaciones_representantes_v2',{...C,p_condominio:condominio.id,p_cambio:{accion:b.dataset.acc,usuario:b.dataset.rep}});
      if(!r.ok)throw new Error(r.error);pintarRepresentantes(condominio,r);
      if(r.clave){const f=filas.find(x=>x.usuario===b.dataset.rep)||{usuario:b.dataset.rep,etiqueta:b.dataset.rep};mostrarClavesRep([{...f,clave:r.clave}],condominio);}else toast('Acceso retirado','good');}
    catch(err){toast(err.message,'err');b.disabled=false;}});
}
function mensajeRep(x,url){return `Hola 👋 Este es el acceso al Portal de representantes de Echo para ${x.etiqueta}.\n\n🔗 ${url}\n👤 Usuario: ${x.usuario}\n🔑 Contraseña: ${x.clave}\n\nAhí ves cómo va la cuota de mantenimiento, los avisos e incidencias, y puedes subir actas o fotos y reportar pendientes. Es un acceso del edificio: si cambia el representante, pide a Echo una contraseña nueva.`;}
function mostrarClavesRep(lista,condominio){
  const url=urlRepresentantes(condominio),todo=lista.map(x=>mensajeRep(x,url)).join('\n\n— — —\n\n');
  sheet(`<h2>${lista.length===1?'Acceso listo':lista.length+' accesos listos'}</h2><p class="sub">Las contraseñas solo se muestran esta vez. Envíalas por WhatsApp o cópialas ahora.</p>
    <div style="max-height:52vh;overflow:auto;margin-top:10px">${lista.map((x,i)=>`<div class="item" style="display:flex;gap:10px;align-items:center;justify-content:space-between"><div><b>${esc(x.etiqueta)}</b><div style="font-size:.85rem">Usuario <code>${esc(x.usuario)}</code> · Contraseña <code>${esc(x.clave)}</code></div></div><button class="btn gh sm" data-wa="${i}">💬</button></div>`).join('')}</div>
    <div class="acts"><button class="btn" id="repCopiar">Copiar ${lista.length===1?'mensaje':'todo'}</button><button class="btn gh" onclick="cerrarSheet()">Listo</button></div>`);
  $('sheetBox').querySelectorAll('[data-wa]').forEach(b=>b.onclick=()=>window.open('https://wa.me/?text='+encodeURIComponent(mensajeRep(lista[b.dataset.wa],url)),'_blank','noopener'));
  $('repCopiar').onclick=async()=>{try{await navigator.clipboard.writeText(todo);toast('Copiado','good');}catch{toast('No se pudo copiar','err');}};
}
