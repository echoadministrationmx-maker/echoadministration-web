'use strict';
/* Cambios de propietario (ventas, traspasos, herencias y correcciones de nombre).
   Actualiza el nombre en el padrón y deja registro con evidencia: quién era, quién es,
   por qué, cuándo, con qué documento y quién lo capturó. Funciona en M80 y M60/61. */
(function registrarTitulares() {
  const item = { k: 'titulares', t: 'Cambios de propietario', i: '🔑' };
  const j = MENU_CONDOMINIO.findIndex(v => v.k === 'propietarios');
  MENU_CONDOMINIO.splice(j >= 0 ? j + 1 : MENU_CONDOMINIO.length, 0, item);
})();
const MOTIVOS_TIT = { venta: ['Venta', 'p-blue'], traspaso: ['Traspaso o donación', 'p-blue'], herencia: ['Herencia', 'p-blue'], correccion: ['Corrección de nombre', 'p-gray'], otro: ['Otro', 'p-gray'] };
const TIT = { d: null, q: '', cid: null };
const renderSinTitulares = render;
// eslint-disable-next-line no-global-assign
render = async function () {
  if (V !== 'titulares') return renderSinTitulares();
  const cond = condominioActivo;
  loading();
  try {
    const d = await rpc('pg_titulares2', { ...C, p_condominio: cond.id });
    if (!d || !d.ok) throw new Error(d?.error || 'No se pudo cargar.');
    if (cond !== condominioActivo || V !== 'titulares') return;
    TIT.d = d; TIT.cid = cond.id; pintarTitulares(); pintarBadges();
  } catch (e) {
    if (cond !== condominioActivo || V !== 'titulares') return;
    $('vista').innerHTML = `<div class="empty"><div class="e">⚠️</div><div class="t">No se pudo cargar esta sección</div>
      <div style="margin-top:12px;font-size:.8rem;color:var(--warn)">${esc(e.message || e)}</div>
      <button class="btn gh" style="margin-top:12px" onclick="render()">Reintentar</button></div>`;
  }
};
function pintarTitulares() {
  const d = TIT.d, q = TIT.q.trim().toLowerCase();
  const us = q ? d.unidades.filter(u => `${u.ident} ${u.nombre || ''}`.toLowerCase().includes(q)).slice(0, 40) : [];
  const h = d.historial || [];
  $('vista').innerHTML = `<div class="card"><h2>Cambios de propietario · ${esc(condominioActivo.nombre)}</h2>
      <p class="sub">Cuando un departamento se vende, se traspasa o se corrige el nombre, regístralo aquí. Se actualiza el padrón y queda el registro con la evidencia: quién era, quién es, la fecha y quién lo capturó. El adeudo, si lo hay, se queda con el departamento.</p>
      <label for="titQ">Buscar departamento o propietario actual</label>
      <input id="titQ" value="${esc(TIT.q)}" placeholder="Ej. ${condominioActivo.codigo === 'M60' ? '60-A-101' : 'J-101'} o nombre" autocomplete="off">
      ${q ? `<div style="margin-top:10px">${us.length ? us.map(u => `<div class="item" style="display:flex;gap:10px;align-items:center;justify-content:space-between">
          <div style="min-width:0"><b>${esc(u.ident)}</b> · ${esc(u.nombre || 'Sin titular registrado')}<div class="sub">${esc([u.email, u.telefono].filter(Boolean).join(' · ') || 'Sin contacto')}</div></div>
          <button class="btn sm" data-tit="${Number(u.ref)}">Cambiar</button></div>`).join('') : '<div class="empty">Sin coincidencias.</div>'}</div>` : ''}
    </div>
    <div class="card"><div class="chead" style="margin:0"><h3>Historial de cambios</h3><span class="pill p-gray">${h.length}</span></div>
      ${h.length ? `<div class="cond-tabla"><table><thead><tr><th>Fecha</th><th>Depto.</th><th>Antes → Ahora</th><th>Motivo</th><th>Evidencia</th><th>Capturó</th></tr></thead><tbody>
        ${h.map(x => `<tr><td>${x.fecha_operacion ? fecha(x.fecha_operacion) : '—'}<div class="sub">registrado ${fecha(x.registrado_at)}</div></td>
          <td><b>${esc(x.ident)}</b></td>
          <td><span style="color:var(--muted);text-decoration:line-through">${esc(x.nombre_anterior || 'Sin titular')}</span><br><b>${esc(x.nombre_nuevo)}</b>${x.notas ? `<div class="sub">${esc(x.notas)}</div>` : ''}${x.clave_restablecida ? '<div class="sub">Contraseña del portal restablecida</div>' : ''}</td>
          <td><span class="pill ${(MOTIVOS_TIT[x.motivo] || [])[1] || 'p-gray'}">${esc((MOTIVOS_TIT[x.motivo] || [x.motivo])[0])}</span></td>
          <td>${x.documento_id ? `<button class="btn gh sm" data-doc="${Number(x.id)}">📎 Ver</button>` : `<button class="btn sm" data-adj="${Number(x.id)}">Adjuntar</button><div class="sub" style="color:var(--warn)">Falta evidencia</div>`}</td>
          <td>${esc(x.registrado_por)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Aún no hay cambios registrados.</div>'}
    </div>`;
  const inp = $('titQ');
  inp.oninput = () => { TIT.q = inp.value; clearTimeout(pintarTitulares.t); pintarTitulares.t = setTimeout(() => { pintarTitulares(); const i = $('titQ'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 200); };
  $('vista').querySelectorAll('[data-tit]').forEach(b => b.onclick = () => abrirCambioTitular(d.unidades.find(u => Number(u.ref) === Number(b.dataset.tit))));
  $('vista').querySelectorAll('[data-doc]').forEach(b => b.onclick = () => descargarEvidenciaTitular(b));
  $('vista').querySelectorAll('[data-adj]').forEach(b => b.onclick = () => adjuntarEvidenciaTitular(b));
}
function adjuntarEvidenciaTitular(b) {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*,application/pdf';
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    if (f.size > 10485760) { toast('El archivo pesa más de 10 MB', 'err'); return; }
    b.disabled = true; b.textContent = 'Subiendo…';
    try {
      const doc = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = () => rej(new Error('No se pudo leer el archivo')); r.readAsDataURL(f); });
      const r = await rpc('pg_titular_adjuntar', { ...C, p_condominio: condominioActivo.id, p_id: Number(b.dataset.adj), p_documento: doc, p_nombre: f.name, p_tipo: f.type });
      if (!r || !r.ok) throw new Error(r?.error || 'No se pudo adjuntar.');
      toast('Evidencia adjuntada', 'good'); render();
    } catch (e) { toast(e.message, 'err'); b.disabled = false; b.textContent = 'Adjuntar'; }
  };
  inp.click();
}
function abrirCambioTitular(u) {
  if (!u) return;
  let motivo = 'venta', archivo = null;
  sheet(`<div class="ihead"><span class="tag">${esc(u.ident)}</span><span class="iname">Cambio de propietario</span><button class="btn gh sm" onclick="cerrarSheet()">✕</button></div>
    <div class="card tight" style="background:var(--silver)"><div class="sub">Propietario actual</div><b>${esc(u.nombre || 'Sin titular registrado')}</b><div class="sub">${esc([u.email, u.telefono].filter(Boolean).join(' · ') || 'Sin contacto')}</div></div>
    <label>Motivo</label><div class="seg" id="titMot" style="flex-wrap:wrap">${Object.entries(MOTIVOS_TIT).map(([k, v]) => `<button type="button" data-m="${k}" class="${k === motivo ? 'on' : ''}">${v[0]}</button>`).join('')}</div>
    <div class="grid g2">
      <div><label for="titNombre">Nombre completo del nuevo propietario</label><input id="titNombre" maxlength="150" placeholder="Como aparece en la escritura"></div>
      <div><label for="titFecha">Fecha de la operación</label><input id="titFecha" type="date" max="${_hoyMx.toLocaleDateString('sv-SE')}"></div>
      <div><label for="titMail">Correo</label><input id="titMail" type="email" maxlength="120" placeholder="nuevo@correo.com"></div>
      <div><label for="titTel">Teléfono / WhatsApp</label><input id="titTel" inputmode="tel" maxlength="20" placeholder="10 dígitos"></div>
    </div>
    <label for="titDoc" id="titDocL">Evidencia (escritura, contrato o constancia) · obligatoria</label>
    <input id="titDoc" type="file" accept="image/*,application/pdf">
    <div class="sub" id="titDocInfo">PDF o foto, máximo 10 MB.</div>
    <label for="titNotas">Notas (opcional)</label><textarea id="titNotas" maxlength="1000" placeholder="Notaría, número de escritura, quién avisó…"></textarea>
    <label style="display:flex;gap:9px;align-items:flex-start;font-weight:600;margin-top:12px"><input type="checkbox" id="titReset" checked style="width:auto;margin-top:3px">
      <span>Restablecer la contraseña del portal de residentes<br><span class="sub" style="font-weight:400">Vuelve a la inicial (Tulum + clave) para que el propietario anterior ya no pueda entrar.</span></span></label>
    <p class="sub" style="margin-top:10px">El adeudo y el historial de pagos se quedan con el departamento.</p>
    <div class="acts"><button class="btn ok" id="titGuardar">Guardar cambio</button><button class="btn gh" onclick="cerrarSheet()">Cancelar</button></div>`);
  const box = $('sheetBox');
  const ajustar = () => {
    const req = ['venta', 'traspaso', 'herencia'].includes(motivo);
    $('titDocL').textContent = 'Evidencia (escritura, contrato o constancia) · ' + (req ? 'obligatoria' : 'opcional');
    $('titReset').checked = motivo !== 'correccion';
    if (motivo === 'correccion' && !$('titNombre').value) $('titNombre').value = u.nombre || '';
  };
  box.querySelectorAll('#titMot button').forEach(b => b.onclick = () => { motivo = b.dataset.m; box.querySelectorAll('#titMot button').forEach(x => x.classList.toggle('on', x === b)); ajustar(); });
  $('titDoc').onchange = () => {
    const f = $('titDoc').files[0]; archivo = null;
    if (!f) { $('titDocInfo').textContent = 'PDF o foto, máximo 10 MB.'; return; }
    if (f.size > 10485760) { $('titDoc').value = ''; $('titDocInfo').textContent = 'El archivo pesa más de 10 MB.'; toast('El archivo pesa más de 10 MB', 'err'); return; }
    archivo = f; $('titDocInfo').textContent = '✓ ' + f.name;
  };
  $('titGuardar').onclick = async () => {
    const nombre = $('titNombre').value.trim().replace(/\s+/g, ' ');
    if (nombre.length < 3) { toast('Escribe el nombre completo', 'err'); return; }
    if (['venta', 'traspaso', 'herencia'].includes(motivo) && !archivo) { toast('Adjunta la evidencia de la ' + MOTIVOS_TIT[motivo][0].toLowerCase(), 'err'); return; }
    if (!confirm(`${u.ident}\n\n${u.nombre || 'Sin titular'}\n→ ${nombre.toUpperCase()}\n\nMotivo: ${MOTIVOS_TIT[motivo][0]}\n¿Guardar el cambio?`)) return;
    const b = $('titGuardar'); b.disabled = true; b.textContent = 'Guardando…';
    try {
      let doc = null;
      if (archivo) doc = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = () => rej(new Error('No se pudo leer el archivo')); r.readAsDataURL(archivo); });
      const r = await rpc('pg_cambiar_titular2', { ...C, p_condominio: condominioActivo.id, p_cambio: {
        ref: u.ref, motivo, nombre, email: $('titMail').value.trim(), telefono: $('titTel').value.trim(), fecha: $('titFecha').value || null,
        notas: $('titNotas').value.trim(), restablecer: $('titReset').checked, documento: doc, documento_nombre: archivo ? archivo.name : null, documento_tipo: archivo ? archivo.type : null } });
      if (!r || !r.ok) throw new Error(r?.error || 'No se pudo guardar.');
      cerrarSheet(); toast(`${u.ident}: ahora a nombre de ${nombre.toUpperCase()}`, 'good');
      D.units = null; D.dir = null; TIT.q = ''; render();
    } catch (e) { toast(e.message, 'err'); b.disabled = false; b.textContent = 'Guardar cambio'; }
  };
}
async function descargarEvidenciaTitular(b) {
  b.disabled = true;
  try {
    const r = await rpc('pg_titular_documento', { ...C, p_condominio: condominioActivo.id, p_id: Number(b.dataset.doc) });
    if (!r || !r.ok) throw new Error(r?.error || 'No se pudo abrir.');
    const bytes = Uint8Array.from(atob(r.contenido), c => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: r.tipo || 'application/octet-stream' }));
    const a = document.createElement('a'); a.href = url; a.download = r.nombre; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  } catch (e) { toast(e.message, 'err'); } finally { b.disabled = false; }
}
