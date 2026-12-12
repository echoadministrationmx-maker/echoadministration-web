'use strict';
/* Quién debe · para la alberquera (manzanas sin padrón, hoy la 77).
   Opcional: si el admin marca un depa como deudor o al corriente, la alberquera lo ve
   al registrar la visita y en "Buscar depa". Si no marca nada, ve "Sin dato" y registra normal.
   En M80 y M60 el estado sale solo de la cobranza, así que esta vista no aparece ahí. */
const AE_ITEM = { k: 'alberca-deudores', t: 'Quién debe (alberca)', i: '🧾' };
const AE = { d: null, filtro: '', q: '', estado: 'deudor' };
const aeAplica = () => !!condominioActivo && !['M80', 'M60', 'APP-REVIEW'].includes(condominioActivo.codigo);
const aeIdent = s => String(s || '').trim().toUpperCase().replace(/[\s_]+/g, '-').replace(/[^A-Z0-9-]/g, '');

(function registrarMenuEstados() {
  const base = menuCondominio;
  // eslint-disable-next-line no-global-assign
  menuCondominio = function () {
    const m = base();
    if (!aeAplica() || m.some(x => x.k === AE_ITEM.k)) return m;
    const j = m.findIndex(x => x.k === 'visitas-alberca');
    m.splice(j >= 0 ? j + 1 : m.length, 0, AE_ITEM);
    return m;
  };
})();

const renderSinEstados = render;
// eslint-disable-next-line no-global-assign
render = async function () {
  if (V !== AE_ITEM.k) return renderSinEstados();
  if (!aeAplica()) return ir('visitas-alberca');
  await aeCargar();
};

async function aeCargar() {
  const cond = condominioActivo;
  if (!AE.d || AE.d.cond !== cond.id) loading();
  try {
    const d = await rpc('pg_operaciones_alberca_estados', { ...C, p_condominio: cond.id });
    if (!d || !d.ok) throw new Error(d?.error || 'No se pudo cargar.');
    if (cond !== condominioActivo || V !== AE_ITEM.k) return;
    AE.d = { ...d, cond: cond.id }; aePintar(); pintarBadges();
  } catch (e) {
    if (cond !== condominioActivo || V !== AE_ITEM.k) return;
    $('vista').innerHTML = `<div class="empty"><div class="e">⚠️</div><div class="t">No se pudo cargar esta sección</div>
      <div style="margin-top:12px;font-size:.8rem;color:var(--warn)">${esc(e.message || e)}</div>
      <button class="btn gh" style="margin-top:12px" onclick="render()">Reintentar</button></div>`;
  }
}

async function aeGuardar(items, okMsg) {
  const cond = condominioActivo;
  const r = await rpc('pg_operaciones_alberca_estado_guardar', { ...C, p_condominio: cond.id, p_items: items });
  if (!r || !r.ok) { toast(r?.error || 'No se pudo guardar.', 'err'); return false; }
  toast(okMsg || 'Guardado', 'good');
  await aeCargar();
  return true;
}

const aePill = e => e.estado === 'deudor'
  ? `<span class="pill p-warn">Deudor${e.meses ? ` · ${e.meses} ${e.meses === 1 ? 'mes' : 'meses'}` : ''}</span>`
  : '<span class="pill p-ok">Al corriente</span>';

function aePintar() {
  const d = AE.d, todos = d.deptos || [], q = AE.q.trim().toUpperCase();
  const deud = todos.filter(x => x.estado === 'deudor').length, alc = todos.length - deud;
  const lista = todos.filter(x => (!AE.filtro || x.estado === AE.filtro) && (!q || `${x.ident} ${x.nota || ''}`.toUpperCase().includes(q)));
  const link = '/alberca/manzana-' + String(condominioActivo.codigo || '').replace(/\D/g, '');
  const seg = (v, t) => `<button type="button" class="${AE.filtro === v ? 'on' : ''}" data-f="${v}">${t}</button>`;
  $('vista').innerHTML = `
    <div class="card"><h2>Quién debe · ${esc(condominioActivo.nombre)}</h2>
      <p class="sub">Esto es <b>opcional</b>. Si marcas un depa, la alberquera verá en <a href="${link}" target="_blank" rel="noopener">${esc(location.host + link)}</a> si es <b>deudor</b> o está <b>al corriente</b> cuando lo registre. Si no marcas nada, ella ve “Sin dato” y registra la visita igual.</p></div>
    <div class="kpis">
      ${kpiHtml('Deudores', `<span style="color:var(--warn)">${deud}</span>`)}
      ${kpiHtml('Al corriente', `<span style="color:var(--ok)">${alc}</span>`)}
      ${kpiHtml('Ya fueron a la alberca sin marcar', (d.sin_marcar || []).length)}
    </div>
    <div class="grid g2">
      <div class="card"><h3>Marcar un depa</h3>
        <form id="aeForm" style="margin-top:12px">
          <div style="display:grid;grid-template-columns:1fr 1.3fr;gap:10px">
            <div><label for="aeEd">Edificio (letra)</label><input id="aeEd" maxlength="4" placeholder="Ej. B" autocomplete="off" style="text-transform:uppercase" required></div>
            <div><label for="aeNum">Depto (número)</label><input id="aeNum" maxlength="6" placeholder="Ej. 12" autocomplete="off" required></div>
          </div>
          <label style="margin-top:12px">Estado</label>
          <div class="seg" id="aeEstado">${['deudor', 'al_corriente'].map(v => `<button type="button" data-e="${v}" class="${AE.estado === v ? 'on' : ''}">${v === 'deudor' ? '⚠️ Deudor' : '✅ Al corriente'}</button>`).join('')}</div>
          <div class="grid g2" id="aeExtra" style="margin-top:4px;${AE.estado === 'deudor' ? '' : 'display:none'}">
            <div><label for="aeMeses">Meses que debe (opcional)</label><input id="aeMeses" type="number" min="1" max="120" inputmode="numeric" placeholder="Ej. 3"></div>
            <div><label for="aeNota">Nota para la alberquera (opcional)</label><input id="aeNota" maxlength="200" placeholder="Ej. Recordarle pagar en el portal"></div>
          </div>
          <div class="acts"><button class="btn" id="aeOk">Guardar</button></div>
        </form></div>
      <div class="card"><h3>Pegar varios a la vez</h3>
        <p class="sub">Pega la lista que te pasó el comité, separada por comas o renglones (B-12, C 4, A101…).</p>
        <textarea id="aeLote" rows="4" placeholder="B-12, C-4, A-101" style="margin-top:10px;width:100%"></textarea>
        <div class="acts"><button class="btn dan sm" id="aeLoteD">Marcar como deudores</button><button class="btn ok sm" id="aeLoteC">Marcar al corriente</button></div>
        <p class="sub" id="aeLoteInfo" role="status"></p></div>
    </div>
    ${(d.sin_marcar || []).length ? `<div class="card"><h3>Ya fueron a la alberca y no tienen estado</h3>
      <p class="sub">Tócalos para marcarlos rápido. Si los dejas así, la alberquera ve “Sin dato”.</p>
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px">${d.sin_marcar.slice(0, 80).map(x => `<span class="pill p-gray" style="display:inline-flex;gap:6px;align-items:center;padding:5px 6px 5px 11px">
        <b>${esc(x)}</b><button class="btn dan sm" style="padding:4px 9px" data-q="${esc(x)}" data-e="deudor">Debe</button><button class="btn ok sm" style="padding:4px 9px" data-q="${esc(x)}" data-e="al_corriente">Al corriente</button></span>`).join('')}</div></div>` : ''}
    <div class="card"><div class="chead" style="margin:0;flex-wrap:wrap;gap:8px"><h3 style="flex:1">Lista que ve la alberquera</h3>
        <div class="seg" id="aeFiltro" style="margin:0">${seg('', 'Todos')}${seg('deudor', 'Deudores')}${seg('al_corriente', 'Al corriente')}</div>
        <input id="aeQ" value="${esc(AE.q)}" placeholder="Buscar depto o nota" style="max-width:200px"></div>
      ${lista.length ? `<div class="cond-tabla" style="margin-top:10px"><table><thead><tr><th>Depto.</th><th>Estado</th><th>Nota</th><th>Actualizó</th><th></th></tr></thead><tbody>
        ${lista.map(x => `<tr><td><b>${esc(x.ident)}</b></td><td>${aePill(x)}</td><td>${esc(x.nota || '—')}</td>
          <td>${esc(x.actualizado_por || '—')}<div class="sub">${fecha(x.updated_at)}</div></td>
          <td style="white-space:nowrap;text-align:right">
            ${x.estado === 'deudor' ? `<button class="btn ok sm" data-q="${esc(x.ident)}" data-e="al_corriente">Ya pagó</button>` : `<button class="btn gh sm" data-q="${esc(x.ident)}" data-e="deudor">Marcar deudor</button>`}
            <button class="btn gh sm" data-quitar="${esc(x.ident)}" title="Quitar de la lista">Quitar</button></td></tr>`).join('')}</tbody></table></div>`
      : `<div class="empty"><div class="e">🏊</div><div class="t">${todos.length ? 'Nada con este filtro' : 'Todavía no hay depas marcados'}</div>
          <p class="sub">${todos.length ? '' : 'Mientras la lista esté vacía, la alberquera registra visitas sin ver adeudos.'}</p></div>`}
    </div>`;

  const v = $('vista');
  $('aeEd').addEventListener('input', () => { if (/^[A-Za-z]$/.test($('aeEd').value)) $('aeNum').focus(); });
  $('aeEstado').querySelectorAll('[data-e]').forEach(b => b.onclick = () => {
    AE.estado = b.dataset.e;
    $('aeEstado').querySelectorAll('[data-e]').forEach(x => x.classList.toggle('on', x === b));
    $('aeExtra').style.display = AE.estado === 'deudor' ? '' : 'none';
  });
  $('aeForm').onsubmit = async e => {
    e.preventDefault();
    const ed = aeIdent($('aeEd').value), num = aeIdent($('aeNum').value);
    if (!ed || !num) { toast('Escribe edificio y número.', 'err'); return; }
    const b = $('aeOk'); b.disabled = true; b.textContent = 'Guardando…';
    const ok = await aeGuardar([{ ident: `${ed}-${num}`, estado: AE.estado, meses: Number($('aeMeses')?.value) || null, nota: $('aeNota')?.value || null }],
      `${ed}-${num} marcado como ${AE.estado === 'deudor' ? 'deudor' : 'al corriente'}`);
    if (!ok) { b.disabled = false; b.textContent = 'Guardar'; } else setTimeout(() => $('aeEd')?.focus(), 50);
  };
  const lote = estado => async () => {
    const ids = [...new Set($('aeLote').value.split(/[,;\n]+/).map(s => {
      const t = s.trim().toUpperCase(); const m = t.match(/^([A-Z]+)\s*-?\s*(\d+[A-Z]?)$/);
      return m ? `${m[1]}-${m[2]}` : aeIdent(t);
    }).filter(Boolean))];
    if (!ids.length) { toast('Pega al menos un depto.', 'err'); return; }
    if (ids.length > 300) { toast('Máximo 300 deptos por vez.', 'err'); return; }
    if (!confirm(`¿Marcar ${ids.length} depto${ids.length > 1 ? 's' : ''} como ${estado === 'deudor' ? 'DEUDORES' : 'AL CORRIENTE'}?\n\n${ids.slice(0, 30).join(', ')}${ids.length > 30 ? '…' : ''}`)) return;
    await aeGuardar(ids.map(ident => ({ ident, estado })), `${ids.length} depto${ids.length > 1 ? 's' : ''} actualizados`);
  };
  $('aeLoteD').onclick = lote('deudor'); $('aeLoteC').onclick = lote('al_corriente');
  $('aeLote').oninput = () => { const n = $('aeLote').value.split(/[,;\n]+/).filter(s => s.trim()).length; $('aeLoteInfo').textContent = n ? `${n} depto${n > 1 ? 's' : ''} detectados` : ''; };
  v.querySelectorAll('button[data-q]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    const actual = (AE.d.deptos || []).find(x => x.ident === b.dataset.q);
    const item = { ident: b.dataset.q, estado: b.dataset.e, meses: b.dataset.e === 'deudor' ? actual?.meses : null, nota: actual?.nota || null };
    if (!(await aeGuardar([item], `${b.dataset.q}: ${b.dataset.e === 'deudor' ? 'deudor' : 'al corriente'}`))) b.disabled = false;
  });
  v.querySelectorAll('button[data-quitar]').forEach(b => b.onclick = async () => {
    if (!confirm(`¿Quitar ${b.dataset.quitar} de la lista? La alberquera verá “Sin dato”.`)) return;
    b.disabled = true;
    if (!(await aeGuardar([{ ident: b.dataset.quitar, estado: null }], `${b.dataset.quitar} quitado`))) b.disabled = false;
  });
  $('aeFiltro').querySelectorAll('[data-f]').forEach(b => b.onclick = () => { AE.filtro = b.dataset.f; aePintar(); });
  const qi = $('aeQ');
  qi.oninput = () => { AE.q = qi.value; clearTimeout(aePintar.t); aePintar.t = setTimeout(() => { aePintar(); const i = $('aeQ'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 200); };
}
