'use strict';
/* Representantes de edificio y comité (M80 y M60).
   El equipo da de alta presidentes de edificio; ellos entran en /representantes/manzana-XX
   y ven cuotas, departamentos por verificar (con acta de asamblea), avisos, incidencias y archivos. */
(function registrarRepresentantes(){
  const item={k:'representantes',t:'Representantes de edificio',i:'🧑‍💼'};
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
function pintarRepresentantes(condominio,d){
  const reps=d.representantes||[],eds=d.edificios||[],esM60=condominio.codigo==='M60',mz=String(condominio.codigo||'').replace(/\D/g,'');
  const cubiertos=new Set(reps.filter(r=>r.activo&&r.rol==='edificio').map(r=>r.alcance));
  const url=urlRepresentantes(condominio);
  $('vista').innerHTML=`<div class="card"><h2>Representantes de edificio · ${esc(condominio.nombre)}</h2>
    <p class="sub">Cada presidente de edificio ve solo su edificio; el comité de manzana ve todos los edificios de su manzana. Ven el % de cuotas por edificio, los departamentos por verificar (si la asamblea lo autoriza), avisos e incidencias de su edificio, y pueden subir archivos y reportar incidencias. El estado por departamento (con iniciales) solo se activa por representante y con referencia al acta de asamblea que lo autoriza. Al entrar por primera vez aceptan un compromiso de confidencialidad. Tras 5 intentos fallidos el acceso se bloquea 15 minutos.</p>
    <div class="copy" style="margin-top:12px;display:flex;gap:8px;align-items:center;background:var(--silver);padding:9px 11px;border-radius:10px"><code style="flex:1">${esc(url)}</code><button class="btn gh sm" id="copiarUrlRep">Copiar liga</button></div></div>
    <div class="kpis m60-kpis">${kpiPanel('Representantes activos',reps.filter(r=>r.activo).length)}${kpiPanel('Edificios con presidente',cubiertos.size+' / '+eds.length)}${kpiPanel('Han entrado alguna vez',reps.filter(r=>r.ultimo_acceso).length)}</div>
    <div class="card"><h3>Dar de alta</h3><form id="fRepNuevo" class="grid g2">
      <div><label for="repNombre">Nombre completo</label><input id="repNombre" maxlength="100" required></div>
      <div><label for="repTel">WhatsApp (opcional)</label><input id="repTel" maxlength="25" type="tel"></div>
      <div><label for="repRol">Tipo</label><select id="repRol"><option value="edificio">Presidente(a) de edificio</option><option value="manzana">Comité de manzana</option></select></div>
      <div><label for="repAlcance">Edificio / manzana</label><select id="repAlcance"></select></div>
      <div><label for="repUsuario">Usuario</label><input id="repUsuario" maxlength="44" placeholder="r${mz}.nombre.apellido" required></div>
      <div class="acts"><button class="btn">Crear acceso</button></div></form><p class="sub" id="repEstado" role="status"></p></div>
    <div class="card"><h3>Accesos</h3>${reps.length?`<div class="cond-tabla"><table><thead><tr><th>Nombre</th><th>Usuario</th><th>Alcance</th><th>Último acceso</th><th>Ve</th><th>Estado</th><th></th></tr></thead><tbody>
      ${reps.map(r=>`<tr><td>${esc(r.nombre)}${r.telefono?`<br><small>${esc(r.telefono)}</small>`:''}</td><td><code>${esc(r.usuario)}</code></td><td>${r.rol==='edificio'?'Edificio '+esc(r.alcance):'Manzana '+esc(r.alcance)}</td><td>${r.ultimo_acceso?fecha(r.ultimo_acceso):'Nunca'}${r.confidencialidad?'<br><small>Confidencialidad aceptada</small>':'<br><small>Sin aceptar confidencialidad</small>'}${r.bloqueado?'<br><span class="pill p-warn">Bloqueado 15 min</span>':''}</td>
        <td>${r.ver_detalle?`<span class="pill p-ok">Por departamento</span><br><small>${esc(r.acta||'')}</small>`:'Solo totales'}<br><button class="btn gh sm" data-rep-permiso="${esc(r.usuario)}" data-ver="${r.ver_detalle?'false':'true'}">${r.ver_detalle?'Quitar detalle':'Dar detalle'}</button></td>
        <td><span class="pill ${r.activo?'p-ok':'p-warn'}">${r.activo?'Activo':'Sin acceso'}</span></td>
        <td><button class="btn gh sm" data-rep="${esc(r.usuario)}" data-acc="restablecer">${r.activo?'Nueva contraseña':'Reactivar'}</button>${r.activo?` <button class="btn gh sm" data-rep="${esc(r.usuario)}" data-acc="revocar">Quitar acceso</button>`:''}</td></tr>`).join('')}</tbody></table></div>`:'<p class="sub">Aún no hay representantes.</p>'}</div>
    <div class="card"><h3>Edificios sin presidente registrado</h3><p class="sub">${eds.filter(e=>!cubiertos.has(e)).map(esc).join(' · ')||'Todos los edificios tienen presidente.'}</p></div>`;
  const alcance=()=>{const rol=$('repRol').value;$('repAlcance').innerHTML=rol==='manzana'?(esM60?'<option value="60">Manzana 60</option><option value="61">Manzana 61</option>':`<option value="${mz}">${esc(condominio.nombre)}</option>`):eds.map(e=>`<option ${cubiertos.has(e)?'':'style="font-weight:700"'}>${esc(e)}</option>`).join('');sugerir();};
  const sugerir=()=>{if($('repUsuario').dataset.tocado)return;const m=!esM60?mz:$('repRol').value==='manzana'?$('repAlcance').value:String($('repAlcance').value).slice(0,2);
    const base=$('repNombre').value.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').split(/\s+/).filter(Boolean).slice(0,2).join('.').replace(/[^a-z0-9.]/g,'');
    $('repUsuario').value=base?`r${m}.${base}`:'';};
  $('repRol').onchange=alcance;$('repAlcance').onchange=sugerir;$('repNombre').oninput=sugerir;$('repUsuario').oninput=()=>{$('repUsuario').dataset.tocado='1';};
  alcance();
  $('copiarUrlRep').onclick=async()=>{try{await navigator.clipboard.writeText(url);toast('Liga copiada','good');}catch{toast(url);}};
  $('fRepNuevo').onsubmit=async e=>{e.preventDefault();const b=e.currentTarget.querySelector('button');b.disabled=true;$('repEstado').textContent='';
    try{const r=await rpc('pg_operaciones_representantes_v2',{...C,p_condominio:condominio.id,p_cambio:{accion:'crear',nombre:$('repNombre').value,telefono:$('repTel').value,rol:$('repRol').value,alcance:$('repAlcance').value,usuario:$('repUsuario').value}});
      if(!r.ok)throw new Error(r.error);pintarRepresentantes(condominio,r);mostrarClaveRep(r,condominio);}
    catch(err){$('repEstado').textContent=err.message;b.disabled=false;}};
  $('vista').querySelectorAll('[data-rep-permiso]').forEach(b=>b.onclick=async()=>{
    let acta='';if(b.dataset.ver==='true'){acta=prompt('Mostrar estado por departamento requiere acuerdo de asamblea (Ley de Condominio QRoo art. 69).\nEscribe la referencia del acta (fecha y punto):');if(!acta)return;}
    b.disabled=true;
    try{const r=await rpc('pg_operaciones_representantes_v2',{...C,p_condominio:condominio.id,p_cambio:{accion:'permisos',usuario:b.dataset.repPermiso,ver_detalle:b.dataset.ver==='true',acta}});
      if(!r.ok)throw new Error(r.error);pintarRepresentantes(condominio,r);toast('Permiso actualizado','good');}
    catch(err){toast(err.message,'err');b.disabled=false;}});
  $('vista').querySelectorAll('[data-rep]').forEach(b=>b.onclick=async()=>{
    if(b.dataset.acc==='revocar'&&!confirm('¿Quitar el acceso a '+b.dataset.rep+'?'))return;
    b.disabled=true;
    try{const r=await rpc('pg_operaciones_representantes_v2',{...C,p_condominio:condominio.id,p_cambio:{accion:b.dataset.acc,usuario:b.dataset.rep}});
      if(!r.ok)throw new Error(r.error);pintarRepresentantes(condominio,r);if(r.clave)mostrarClaveRep(r,condominio);else toast('Acceso retirado','good');}
    catch(err){toast(err.message,'err');b.disabled=false;}});
}
function mostrarClaveRep(r,condominio){
  const url=urlRepresentantes(condominio);
  const msg=`Hola 👋 Ya tienes acceso al Portal de representantes de Echo.\n\n🔗 ${url}\n👤 Usuario: ${r.usuario}\n🔑 Contraseña: ${r.clave}\n\nAhí puedes ver cómo va la cuota de mantenimiento de tu edificio, los avisos e incidencias, subir actas o fotos y reportar pendientes. Te recomendamos cambiar la contraseña en “Más → Mi cuenta”.`;
  sheet(`<h2>Acceso creado</h2><p class="sub">La contraseña solo se muestra esta vez. Envíala por WhatsApp o cópiala.</p>
    <div class="item" style="margin-top:12px"><div>Usuario: <b>${esc(r.usuario)}</b></div><div>Contraseña: <b id="claveGenerada">${esc(r.clave)}</b></div></div>
    <div class="acts"><button class="btn" id="repWa">💬 Enviar por WhatsApp</button><button class="btn gh" id="repCopiar">Copiar mensaje</button><button class="btn gh" onclick="cerrarSheet()">Listo</button></div>`);
  $('repWa').onclick=()=>window.open('https://wa.me/?text='+encodeURIComponent(msg),'_blank','noopener');
  $('repCopiar').onclick=async()=>{try{await navigator.clipboard.writeText(msg);toast('Mensaje copiado','good');}catch{toast('No se pudo copiar','err');}};
}
