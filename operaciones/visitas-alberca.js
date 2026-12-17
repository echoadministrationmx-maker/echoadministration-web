'use strict';
/* Visitas a la alberca (lo que registran las alberqueras) y panel de la Manzana 77.
   - "Visitas a la alberca": todas las manzanas. Quién entró, cuántos, a qué hora, cuánto se quedaron.
   - Manzana 77: mismo menú que la 60; lo que depende del padrón muestra qué traerá cuando haya datos. */
(function registrarVisitas() {
  const item = { k: 'visitas-alberca', t: 'Visitas a la alberca', i: '🏊' };
  const j = MENU_CONDOMINIO.findIndex(v => v.k === 'evidencias');
  MENU_CONDOMINIO.splice(j >= 0 ? j + 1 : MENU_CONDOMINIO.length, 0, item);
})();
const kpiHtml = (l, v) => `<div class="kpi"><div class="l">${esc(l)}</div><div class="v">${v}</div></div>`;
const VA = { desde: '', hasta: '', q: '', tipo: '', d: null, agrupar: 'dia' };
// Semana de lunes a domingo a la que pertenece una fecha AAAA-MM-DD.
const vaLunes = f => { const d = new Date(String(f).slice(0, 10) + 'T12:00:00'); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.toLocaleDateString('sv-SE'); };
const vaRango = ini => { const a = new Date(ini + 'T12:00:00'), b = new Date(a); b.setDate(b.getDate() + 6); const o = { day: 'numeric', month: 'short' }; return `${a.toLocaleDateString('es-MX', o)} – ${b.toLocaleDateString('es-MX', o)}`; };
const fechaISO = d => d.toLocaleDateString('sv-SE', { timeZone: 'America/Cancun' });
const horaCorta = s => s ? new Date(String(s).replace(' ', 'T')).toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit' }) : '—';
const fechaHoraCorta = s => s ? new Date(String(s).replace(' ', 'T')).toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short' }) : '—';

// Vistas de la 60 que dependen de su padrón o de su historial: en la 77 muestran qué traerán.
const M77_PENDIENTES = {
  'fondo-cadu-m60': ['Fondo de reserva', 'Quién ya aportó al fondo de reserva y cuánto falta por departamento.'],
  'recibos-m60': ['Comprobantes emitidos', 'Cada pago registrado a Echo genera su comprobante con folio para imprimir o mandar por WhatsApp.'],
  'constancias-m60': ['Estados sin adeudo', 'Constancias de no adeudo por departamento para ventas, rentas o trámites.'],
  'historial-m60': ['Pagos registrados', 'Historial de mensualidades por departamento, con a quién se pagó y quién lo capturó, para corregir si hace falta.'],
  'incidencias-locales': ['Incidencias', 'Reportes de residentes y del equipo: fugas, luminarias, limpieza, seguridad, con su estado.'],
  'avisos-m60': ['Avisos del portal', 'Avisos que verán los residentes al entrar a su portal.'],
  'datos-pago-m60': ['Datos para pagar', 'Banco, CLABE y correo para comprobantes que verán residentes y representantes.'],
  'inventario-rentas': ['Departamentos en renta', 'Qué departamentos están rentados, a quién y hasta cuándo.'],
  'convenios-m60': ['Convenios de pago', 'Convenios de regularización firmados, abonos y saldo pendiente.'],
  'descuentos-m60': ['Descuentos', 'Planes de descuento por pronto pago o regularización.']
};

const renderSinVisitas = render;
// eslint-disable-next-line no-global-assign
render = async function () {
  if (condominioActivo?.codigo === 'M77' && M77_PENDIENTES[V]) return pintarPendienteM77(V);
  if (V !== 'visitas-alberca') return renderSinVisitas();
  const cond = condominioActivo;
  if (!VA.hasta) { const h = new Date(); VA.hasta = fechaISO(h); VA.desde = fechaISO(new Date(h.getTime() - 29 * 864e5)); }
  loading();
  try {
    const d = await rpc('pg_visitas_alberca', { ...C, p_condominio: cond.id, p_desde: VA.desde, p_hasta: VA.hasta });
    if (!d || !d.ok) throw new Error(d?.error || 'No se pudo cargar.');
    if (cond !== condominioActivo || V !== 'visitas-alberca') return;
    VA.d = d; pintarVisitas(); pintarBadges();
  } catch (e) {
    if (cond !== condominioActivo || V !== 'visitas-alberca') return;
    $('vista').innerHTML = `<div class="empty"><div class="e">⚠️</div><div class="t">No se pudo cargar esta sección</div>
      <div style="margin-top:12px;font-size:.8rem;color:var(--warn)">${esc(e.message || e)}</div>
      <button class="btn gh" style="margin-top:12px" onclick="render()">Reintentar</button></div>`;
  }
};

function pintarPendienteM77(k) {
  const [t, desc] = M77_PENDIENTES[k];
  $('vista').innerHTML = `<div class="card" style="text-align:center;padding:34px 22px">
      <div style="font-size:2.2rem">🗂️</div><h2 style="margin-top:8px">${esc(t)} · Manzana 77</h2>
      <p class="sub" style="max-width:520px;margin:8px auto 0">${esc(desc)}</p>
      <div class="pill p-amb" style="margin-top:16px">Se activa cuando carguemos el padrón y los datos de la Manzana 77</div>
      <p class="sub" style="margin-top:14px">Mientras tanto ya funcionan: Jardinería y evidencias, Visitas a la alberca, Quién debe (alberca), Resumen, Cobranza, Registrar pago, Llamadas de atención, Gastos, Cambios de propietario y Portal de representantes.</p>
      <div class="acts" style="justify-content:center"><button class="btn gh" onclick="ir('visitas-alberca')">🏊 Ver visitas a la alberca</button><button class="btn gh" onclick="ir('evidencias')">🌿 Jardinería y evidencias</button></div>
    </div>`;
  pintarBadges();
}

function pintarVisitas() {
  const d = VA.d, r = d.resumen || {}, q = VA.q.trim().toLowerCase();
  const vis = (d.visitas || []).filter(v => (!VA.tipo || v.tipo === VA.tipo) && (!q || `${v.ident} ${v.nombre || ''} ${v.chip || ''}`.toLowerCase().includes(q)));
  const semanas = [];
  (d.por_dia || []).forEach(x => { const k = vaLunes(x.fecha); let w = semanas.find(s => s.ini === k); if (!w) semanas.push(w = { ini: k, visitas: 0, personas: 0, dias: 0, mejor: null });
    w.visitas += Number(x.visitas || 0); w.personas += Number(x.personas || 0); if (x.visitas) w.dias++; if (!w.mejor || x.personas > w.mejor.personas) w.mejor = x; });
  const serie = VA.agrupar === 'semana' ? semanas.map(w => ({ fecha: w.ini, visitas: w.visitas, personas: w.personas, et: 'Semana ' + vaRango(w.ini) })) : (d.por_dia || []).map(x => ({ ...x, et: fechaHoraCorta(x.fecha) }));
  const maxDia = Math.max(1, ...serie.map(x => x.personas));
  const maxHora = Math.max(1, ...(d.por_hora || []).map(x => x.visitas));
  const atajo = (dias, txt) => `<button type="button" class="${VA.dias === dias ? 'on' : ''}" data-dias="${dias}">${txt}</button>`;
  const link = '/alberca/manzana-' + String(condominioActivo.codigo || '').replace(/\D/g, '');
  $('vista').innerHTML = `<div class="card"><div class="chead" style="margin:0;flex-wrap:wrap;gap:10px"><div style="flex:1;min-width:220px"><h2>Visitas a la alberca · ${esc(condominioActivo.nombre)}</h2>
      <p class="sub">Lo que registran las alberqueras en <a href="${link}" target="_blank" rel="noopener">${esc(location.host + link)}</a>: quién entró, con cuántos invitados, a qué hora y cuánto tiempo se quedó.</p></div>
      <button class="btn gh sm" id="vaCsv">⬇️ Descargar CSV</button></div>
      <div class="seg" id="vaAtajos" style="margin-top:10px">${atajo(0, 'Hoy')}${atajo(6, '7 días')}${atajo(29, '30 días')}${atajo(89, '90 días')}</div>
      <div class="grid g2" style="margin-top:6px"><div><label for="vaDesde">Desde</label><input id="vaDesde" type="date" value="${esc(VA.desde)}"></div>
        <div><label for="vaHasta">Hasta</label><input id="vaHasta" type="date" value="${esc(VA.hasta)}" max="${fechaISO(new Date())}"></div></div></div>
    <div class="kpis">
      ${kpiHtml('En la alberca ahora', `${r.ahora || 0} <small style="font-size:.75rem;color:var(--muted)">${r.personas_ahora || 0} personas</small>`)}
      ${kpiHtml('Visitas hoy', `${r.hoy || 0} <small style="font-size:.75rem;color:var(--muted)">${r.personas_hoy || 0} personas</small>`)}
      ${kpiHtml('Visitas del periodo', `${r.visitas || 0} <small style="font-size:.75rem;color:var(--muted)">${r.personas || 0} personas</small>`)}
      ${kpiHtml('Departamentos distintos', r.deptos || 0)}
      ${kpiHtml('Residentes / renteros', `${r.residentes || 0} / ${r.renteros || 0}`)}
      ${kpiHtml('Estancia promedio', r.minutos_promedio ? (r.minutos_promedio >= 60 ? Math.floor(r.minutos_promedio / 60) + ' h ' + (r.minutos_promedio % 60) + ' min' : r.minutos_promedio + ' min') : '—')}
    </div>
    ${(r.visitas || 0) === 0 ? `<div class="card"><div class="empty"><div class="e">🏊</div><div class="t">Sin visitas en este periodo</div>
        <p class="sub">Cuando las alberqueras registren entradas aparecerán aquí con gráficas por día y por hora.</p></div></div>` : `
    <div class="grid g2">
      <div class="card"><div class="chead" style="margin:0;gap:8px"><h3 style="flex:1">Personas por ${VA.agrupar === 'semana' ? 'semana' : 'día'}</h3>
        <div class="seg" id="vaAgrupar" style="margin:0"><button type="button" class="${VA.agrupar === 'dia' ? 'on' : ''}" data-agrupar="dia">Por día</button><button type="button" class="${VA.agrupar === 'semana' ? 'on' : ''}" data-agrupar="semana">Por semana</button></div></div>
        <div style="display:flex;align-items:flex-end;gap:${VA.agrupar === 'semana' ? 8 : 2}px;height:120px;margin-top:12px">
        ${serie.map(x => `<div title="${esc(x.et)}: ${x.visitas} visitas, ${x.personas} personas" style="flex:1;min-width:3px;background:${x.personas ? 'var(--blue)' : 'var(--mid)'};border-radius:3px 3px 0 0;height:${Math.max(3, Math.round(x.personas / maxDia * 100))}%"></div>`).join('')}
      </div><div class="sub" style="display:flex;justify-content:space-between;margin-top:6px"><span>${fecha(d.desde)}</span><span>${fecha(d.hasta)}</span></div>
      ${VA.agrupar === 'semana' ? `<div style="margin-top:12px">${semanas.slice().reverse().map(w => `<div style="display:flex;gap:10px;align-items:center;padding:8px 0;border-top:1px solid var(--silver);font-size:.86rem">
          <b style="flex:1">${esc(vaRango(w.ini))}</b><span class="sub" style="margin:0">${w.visitas} visitas · ${w.dias} días${w.mejor && w.mejor.personas ? ' · más lleno ' + esc(fechaHoraCorta(w.mejor.fecha)) : ''}</span><b>${w.personas} pers.</b></div>`).join('')}</div>` : ''}</div>
      <div class="card"><h3>Horas con más gente</h3>${(d.por_hora || []).filter(x => x.visitas).map(x => `<div style="display:flex;align-items:center;gap:8px;margin:5px 0"><span class="mono" style="width:48px;font-size:.8rem">${x.hora}:00</span>
        <div style="flex:1;height:9px;background:var(--mid);border-radius:99px;overflow:hidden"><span style="display:block;height:100%;width:${Math.round(x.visitas / maxHora * 100)}%;background:var(--blue)"></span></div><b style="width:28px;text-align:right">${x.visitas}</b></div>`).join('') || '<div class="sub">—</div>'}</div>
    </div>
    <div class="card"><h3>Departamentos que más usan la alberca</h3>${(d.top || []).map(x => `<span class="pill p-blue" style="margin:3px 4px 0 0">${esc(x.ident)} · ${x.visitas} ${x.visitas === 1 ? 'visita' : 'visitas'} · ${x.personas} pers.</span>`).join('')}</div>`}
    <div class="card"><div class="chead" style="margin:0;flex-wrap:wrap;gap:8px"><h3 style="flex:1">Registro de visitas</h3>
        <input id="vaQ" value="${esc(VA.q)}" placeholder="Depto, nombre o chip" style="max-width:220px">
        <select id="vaTipo" style="max-width:160px"><option value="">Todos</option><option value="residente" ${VA.tipo === 'residente' ? 'selected' : ''}>Residentes</option><option value="rentero" ${VA.tipo === 'rentero' ? 'selected' : ''}>Renteros</option></select></div>
      ${vis.length ? `<div class="cond-tabla" style="margin-top:10px"><table><thead><tr><th>Día</th><th>Depto.</th><th>Quién</th><th>Personas</th><th>Entrada</th><th>Salida</th><th>Chip</th><th>Registró</th></tr></thead><tbody>
        ${vis.map(v => `<tr><td>${fechaHoraCorta(v.entrada)}</td><td><b>${esc(v.ident)}</b></td>
          <td>${esc(v.nombre || '—')}<br><span class="pill ${v.tipo === 'rentero' ? 'p-amb' : 'p-ok'}">${v.tipo === 'rentero' ? 'Rentero' : 'Residente'}</span></td>
          <td>${1 + Number(v.invitados || 0)}${v.invitados ? `<div class="sub">${v.invitados} invitado${v.invitados > 1 ? 's' : ''}</div>` : ''}</td>
          <td>${horaCorta(v.entrada)}</td><td>${v.salida ? horaCorta(v.salida) : '<span class="pill p-blue">En la alberca</span>'}</td>
          <td>${esc(v.chip || '—')}</td><td>${esc(v.registrado_por || '—')}</td></tr>`).join('')}</tbody></table></div>`
      : '<div class="empty">Sin visitas con este filtro.</div>'}
    </div>`;
  const recargar = () => { VA.desde = $('vaDesde').value || VA.desde; VA.hasta = $('vaHasta').value || VA.hasta; VA.dias = null; render(); };
  $('vaDesde').onchange = recargar; $('vaHasta').onchange = recargar;
  $('vista').querySelectorAll('[data-agrupar]').forEach(b => b.onclick = () => { VA.agrupar = b.dataset.agrupar; pintarVisitas(); });
  $('vaAtajos').querySelectorAll('[data-dias]').forEach(b => b.onclick = () => {
    const n = Number(b.dataset.dias), h = new Date(); VA.dias = n; VA.hasta = fechaISO(h); VA.desde = fechaISO(new Date(h.getTime() - n * 864e5)); render();
  });
  const qi = $('vaQ');
  qi.oninput = () => { VA.q = qi.value; clearTimeout(pintarVisitas.t); pintarVisitas.t = setTimeout(() => { pintarVisitas(); const i = $('vaQ'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 200); };
  $('vaTipo').onchange = () => { VA.tipo = $('vaTipo').value; pintarVisitas(); };
  $('vaCsv').onclick = () => {
    const filas = [['Fecha', 'Depto', 'Nombre', 'Tipo', 'Invitados', 'Entrada', 'Salida', 'Chip', 'Teléfono', 'Correo', 'Registró']]
      .concat((d.visitas || []).map(v => [String(v.entrada || '').slice(0, 10), v.ident, v.nombre, v.tipo, v.invitados, horaCorta(v.entrada), v.salida ? horaCorta(v.salida) : '', v.chip, v.telefono, v.email, v.registrado_por]));
    const csv = '﻿' + filas.map(f => f.map(c => `"${String(c == null ? '' : c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `visitas-alberca-${condominioActivo.codigo}-${d.desde}-a-${d.hasta}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  };
}
