'use strict';
/* Cloro y pH de la alberca: el equipo registra cada visita (cloro, pH, alcalinidad, temperatura,
   trabajos y químicos). Si el condominio tiene página pública (condominios.avances_publicos),
   lo capturado se ve en /avances/<manzana>#alberca junto con las evidencias publicadas.
   Depende de: rpc, C, condominioActivo, V, $, esc, toast, loading, render, MENU_CONDOMINIO. */
(function registrarCloroPh() {
  const item = { k: 'alberca-agua', t: 'Cloro y pH de alberca', i: '💧' };
  const j = MENU_CONDOMINIO.findIndex(v => v.k === 'evidencias');
  MENU_CONDOMINIO.splice(j >= 0 ? j + 1 : MENU_CONDOMINIO.length, 0, item);
})();

const AM_TAREAS = ['Aspirado', 'Cepillado', 'Skimmers', 'Retrolavado', 'Retiro de hojas', 'Nivel de agua', 'Bomba revisada'];
const AM_RANGO = { cloro: [1, 3, .5, 5], ph: [7.2, 7.8, 7.0, 8.0] };
const AM_PUBLICA = { M77: 'manzana-77', M80: 'manzana-80' };
const AM_ALBERCA = { M80: 'manzana-80', M60: 'manzana-60', M77: 'manzana-77' };
const amNivel = (k, v) => { if (v == null || v === '' || isNaN(v)) return ''; v = Number(v); const [lo, hi, blo, bhi] = AM_RANGO[k]; return v >= lo && v <= hi ? 'ok' : v >= blo && v <= bhi ? 'amb' : 'warn'; };
const amHoy = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Cancun' });
const amHora = () => new Date().toLocaleTimeString('en-GB', { timeZone: 'America/Cancun', hour: '2-digit', minute: '2-digit' });
const amLink = cond => AM_PUBLICA[cond?.codigo] ? `${location.origin}/avances/${AM_PUBLICA[cond.codigo]}` : null;

function amTarjetaLink(cond, publico, ancla) {
  const url = amLink(cond);
  if (!url || !publico) return '';
  const full = url + (ancla || '');
  return `<div class="card tight" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;background:#EEF3FF;border-color:#D6E1FF">
    <div style="flex:1;min-width:200px"><b style="color:var(--blue)">Página pública de ${esc(cond.nombre)}</b>
      <div class="sub" style="word-break:break-all">${esc(full)}</div>
      <div class="sub">La ve cualquier persona con el link, sin iniciar sesión. Solo muestra lo publicado.</div></div>
    <button class="btn sm gh" type="button" data-copiar="${esc(full)}">Copiar link</button>
    <a class="btn sm" href="${esc(full)}" target="_blank" rel="noopener">Abrir</a></div>`;
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-copiar]'); if (!b) return;
  try { await navigator.clipboard.writeText(b.dataset.copiar); toast('Link copiado', 'good'); } catch (_) { toast('No se pudo copiar; mantén presionado el link', 'err'); }
});

const renderSinCloro = render;
// eslint-disable-next-line no-global-assign
render = async function () {
  if (V !== 'alberca-agua') return renderSinCloro();
  const cond = condominioActivo;
  loading();
  try {
    const [d, u] = await Promise.all([rpc('pg_operaciones_alberca_mediciones', { ...C, p_condominio: cond.id }),
      rpc('pg_operaciones_alberquera', { ...C, p_condominio: cond.id }).catch(() => null)]);
    if (!d || !d.ok) throw new Error(d?.error || 'No se pudo cargar.');
    if (cond !== condominioActivo || V !== 'alberca-agua') return;
    amPintar(cond, d);
    if (u?.ok) amUsuario(cond, u);
  } catch (e) {
    if (cond !== condominioActivo || V !== 'alberca-agua') return;
    $('vista').innerHTML = `<div class="empty"><div class="e">⚠️</div><div class="t">No se pudo cargar esta sección</div>
      <div style="margin-top:6px">${esc(e.message || e)}</div><button class="btn gh" style="margin-top:12px" onclick="render()">Reintentar</button></div>`;
  }
};

/* Acceso de la alberquera: usuario y contraseña de /alberca/<manzana>. La contraseña la escribe el admin. */
function amUsuario(cond, u) {
  const ruta = AM_ALBERCA[cond.codigo]; if (!ruta) return;
  const link = `${location.origin}/alberca/${ruta}`;
  const caja = document.createElement('div'); caja.className = 'card'; caja.id = 'amAcceso';
  caja.innerHTML = `<div class="chead"><h2>Acceso de la alberquera</h2>${u.usuario ? `<span class="pill p-ok">Usuario: ${esc(u.usuario)}</span>` : '<span class="pill p-amb">Sin usuario</span>'}</div>
    <p class="sub" style="margin-bottom:12px">Entra en <a href="${esc(link)}" target="_blank" rel="noopener">${esc(link.replace(/^https?:\/\//, ''))}</a> para registrar visitas y el cloro y pH. Si cambias la contraseña, la sesión anterior deja de servir.</p>
    <form id="amAccForm" class="grid g3" autocomplete="off">
      <div><label for="amAccU">Usuario</label><input id="amAccU" value="${esc(u.usuario || '')}" maxlength="30" autocapitalize="none" spellcheck="false" required></div>
      <div><label for="amAccP">Contraseña nueva</label><input id="amAccP" type="password" autocomplete="new-password" minlength="6" maxlength="64" placeholder="${u.usuario ? 'Déjala vacía para no cambiarla' : 'Mínimo 6 caracteres'}"></div>
      <div style="display:flex;align-items:end"><button class="btn wide" id="amAccG">Guardar acceso</button></div>
    </form>`;
  const vista = $('vista'); vista.insertBefore(caja, vista.children[1] || null);
  $('amAccForm').onsubmit = async e => {
    e.preventDefault(); const b = $('amAccG'); b.disabled = true;
    try {
      const r = await rpc('pg_operaciones_alberquera', { ...C, p_condominio: cond.id, p_cambio: { usuario: $('amAccU').value.trim(), clave: $('amAccP').value } });
      if (!r?.ok) throw new Error(r?.error || 'No se pudo guardar.');
      $('amAccP').value = ''; toast('Acceso de la alberquera actualizado', 'good');
      caja.querySelector('.pill').className = 'pill p-ok'; caja.querySelector('.pill').textContent = 'Usuario: ' + r.usuario;
    } catch (err) { toast(err.message || 'No se pudo guardar', 'err'); }
    b.disabled = false;
  };
}

function amPintar(cond, d) {
  const L = d.mediciones || [];
  const u = L.find(x => x.cloro != null || x.ph != null);
  const fueraMes = L.filter(x => String(x.fecha).startsWith(amHoy().slice(0, 7)) && (amNivel('cloro', x.cloro) === 'warn' || amNivel('ph', x.ph) === 'warn')).length;
  const pill = (k, v, suf) => v == null ? '' : `<span class="pill p-${amNivel(k, v) || 'blue'}">${k === 'cloro' ? 'Cl' : 'pH'} ${esc(Number(v))}${suf || ''}</span>`;
  $('vista').innerHTML = `
    ${amTarjetaLink(cond, d.publico, '#alberca')}
    <div class="kpis">
      <div class="kpi"><div class="l">Cloro libre</div><div class="v">${u?.cloro != null ? esc(Number(u.cloro)) + ' ppm' : '—'}</div><div class="s">Ideal 1 a 3</div></div>
      <div class="kpi"><div class="l">pH</div><div class="v">${u?.ph != null ? esc(Number(u.ph)) : '—'}</div><div class="s">Ideal 7.2 a 7.8</div></div>
      <div class="kpi"><div class="l">Última medición</div><div class="v" style="font-size:1.15rem">${u ? esc(fecha(u.fecha)) : '—'}</div><div class="s">${u?.hora ? esc(u.hora) : ''}</div></div>
      <div class="kpi"><div class="l">Fuera de rango este mes</div><div class="v">${fueraMes}</div><div class="s">mediciones</div></div>
    </div>
    <div class="card">
      <div class="chead"><h2>Registrar medición</h2></div>
      <p class="sub" style="margin-bottom:12px">Una por visita. Lo que no se midió se deja vacío.</p>
      <form id="amForm" class="grid g3" autocomplete="off">
        <div><label for="amFecha">Fecha</label><input id="amFecha" type="date" max="${amHoy()}" value="${amHoy()}" required></div>
        <div><label for="amHora">Hora</label><input id="amHora" type="time" value="${amHora()}"></div>
        <div><label for="amResp">Responsable</label><input id="amResp" maxlength="80" placeholder="Quién midió"></div>
        <div><label for="amCloro">Cloro libre (ppm)</label><input id="amCloro" type="number" step="0.1" min="0" max="20" inputmode="decimal"></div>
        <div><label for="amPh">pH</label><input id="amPh" type="number" step="0.1" min="5" max="9" inputmode="decimal"></div>
        <div><label for="amAlc">Alcalinidad (ppm)</label><input id="amAlc" type="number" step="1" min="0" max="400" inputmode="numeric"></div>
        <div><label for="amTemp">Temperatura (°C)</label><input id="amTemp" type="number" step="0.5" min="0" max="45" inputmode="decimal"></div>
        <div style="grid-column:1/-1"><label>Trabajos realizados</label>
          <div style="display:flex;flex-wrap:wrap;gap:8px 16px">${AM_TAREAS.map((t, i) => `<label style="display:flex;align-items:center;gap:7px;font-weight:600;font-size:.88rem;margin:0;min-height:36px"><input type="checkbox" id="amT${i}" value="${esc(t)}" style="width:20px;height:20px;padding:0">${esc(t)}</label>`).join('')}</div></div>
        <div style="grid-column:1/-1"><label for="amQuim">Químicos aplicados y cantidad</label><input id="amQuim" maxlength="200" placeholder="Ej. 2 kg de cloro granulado, 1 L de reductor de pH"></div>
        <div style="grid-column:1/-1"><label for="amNota">Observaciones</label><textarea id="amNota" maxlength="600" placeholder="Ej. Agua turbia en el chapoteadero; se dejó filtrando"></textarea></div>
        <div style="grid-column:1/-1"><button class="btn" id="amGuardar">Guardar medición</button></div>
      </form>
    </div>
    <div class="card">
      <div class="chead"><h2>Bitácora</h2><span class="sub">${L.length} registros</span></div>
      ${L.length ? L.map(x => `<div style="display:flex;gap:12px;padding:12px 0;border-top:1px solid var(--silver);align-items:flex-start">
        <div style="min-width:78px"><b>${esc(fecha(x.fecha))}</b><div class="sub">${esc(x.hora || '')}</div></div>
        <div style="flex:1;min-width:0">
          <div style="display:flex;flex-wrap:wrap;gap:6px">${pill('cloro', x.cloro, ' ppm')}${pill('ph', x.ph)}${x.alcalinidad != null ? `<span class="pill p-gray">Alc. ${esc(x.alcalinidad)}</span>` : ''}${x.temperatura != null ? `<span class="pill p-gray">${esc(Number(x.temperatura))} °C</span>` : ''}</div>
          ${(x.tareas || []).length ? `<div class="sub" style="margin-top:6px;color:var(--ink)">✓ ${esc(x.tareas.join(' · '))}</div>` : ''}
          ${x.quimicos ? `<div class="sub">Químicos: ${esc(x.quimicos)}</div>` : ''}
          ${x.nota ? `<div class="sub" style="color:var(--ink)">${esc(x.nota)}</div>` : ''}
          <div class="sub">${esc(x.responsable || '')}${x.responsable ? ' · ' : ''}capturó ${esc(x.creado_por || '')}</div>
        </div>
        <button class="btn sm gh" type="button" data-am-borrar="${Number(x.id)}" aria-label="Borrar registro del ${esc(fecha(x.fecha))}">Borrar</button>
      </div>`).join('') : '<p class="sub">Todavía no hay mediciones. La primera que registres aparece aquí y en la página pública.</p>'}
    </div>`;

  $('amForm').onsubmit = async e => {
    e.preventDefault();
    const b = $('amGuardar'); b.disabled = true;
    try {
      const r = await rpc('pg_operaciones_alberca_mediciones', { ...C, p_condominio: cond.id, p_cambio: {
        accion: 'crear', fecha: $('amFecha').value, hora: $('amHora').value, responsable: $('amResp').value.trim(),
        cloro: $('amCloro').value, ph: $('amPh').value, alcalinidad: $('amAlc').value, temperatura: $('amTemp').value,
        tareas: AM_TAREAS.filter((t, i) => $('amT' + i).checked), quimicos: $('amQuim').value.trim(), nota: $('amNota').value.trim() } });
      if (!r?.ok) throw new Error(r?.error || 'No se pudo guardar.');
      toast('Medición guardada', 'good');
      if (cond === condominioActivo && V === 'alberca-agua') amPintar(cond, r);
    } catch (err) { toast(err.message || 'No se pudo guardar', 'err'); b.disabled = false; }
  };
  document.querySelectorAll('[data-am-borrar]').forEach(b => b.onclick = async () => {
    if (b.dataset.confirmar !== '1') { b.dataset.confirmar = '1'; b.textContent = '¿Borrar?'; b.classList.add('dan'); b.classList.remove('gh'); setTimeout(() => { if (b.isConnected) { b.dataset.confirmar = ''; b.textContent = 'Borrar'; b.classList.remove('dan'); b.classList.add('gh'); } }, 4000); return; }
    b.disabled = true;
    try {
      const r = await rpc('pg_operaciones_alberca_mediciones', { ...C, p_condominio: cond.id, p_cambio: { accion: 'eliminar', id: String(b.dataset.amBorrar) } });
      if (!r?.ok) throw new Error(r?.error || 'No se pudo borrar.');
      toast('Registro borrado', 'good');
      if (cond === condominioActivo && V === 'alberca-agua') amPintar(cond, r);
    } catch (err) { toast(err.message || 'No se pudo borrar', 'err'); b.disabled = false; }
  });
}
