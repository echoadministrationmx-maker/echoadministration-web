/* Pagar agua — el residente guarda su contrato, paga en el portal del organismo
   y sube su comprobante para que la administración lo valide. */
(function () {
  const ESTADO = {
    pendiente:   { t: 'Pendiente',   bg: '#FEF2F2', c: '#B91C1C' },
    en_revision: { t: 'En revisión', bg: '#FFFBEB', c: '#B45309' },
    pagado:      { t: 'Pagado',      bg: '#ECFDF5', c: '#047857' },
    rechazado:   { t: 'Rechazado',   bg: '#FEF2F2', c: '#B91C1C' }
  };
  let D = null, editando = false, reportando = null, enviando = false;

  const $ = id => document.getElementById(id);
  const raiz = () => $('agua-raiz');
  const esc = t => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => '$' + Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: Number(n||0)%1 ? 2 : 0, maximumFractionDigits: 2 });
  const fecha = s => s ? new Date(String(s).length <= 10 ? s + 'T12:00:00' : s).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const periodoTxt = p => { const m = /^(\d{4})-(\d{2})$/.exec(p || ''); return m ? MESES[+m[2] - 1] + ' ' + m[1] : (p || ''); };
  const org = cod => (D && D.organismos || []).find(o => o.codigo === cod);

  async function rpc(fn, args) {
    const r = await fetch(`${URL}/rpc/${fn}`, {
      method: 'POST', headers: H,
      body: JSON.stringify(Object.assign({ p_user_id: sesionUser, p_password: sesionPass }, args || {}))
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }

  function aviso(msg, tipo) {
    const e = $('agua-msg'); if (!e) return;
    const s = tipo === 'ok' ? 'background:#ECFDF5;color:#047857;border-color:#A7F3D0'
      : tipo === 'err' ? 'background:#FEF2F2;color:#B91C1C;border-color:#FECACA'
      : 'background:var(--blue-light);color:var(--blue);border-color:#C7D5F8';
    e.innerHTML = `<div style="${s};border:1px solid;border-radius:10px;padding:11px 14px;font-size:13px;font-weight:600;margin-bottom:14px">${esc(msg)}</div>`;
    if (tipo === 'ok') setTimeout(() => { if ($('agua-msg')) $('agua-msg').innerHTML = ''; }, 4500);
  }

  async function cargar() {
    if (!raiz() || !sesionUser || !sesionPass) return;
    if (!D) raiz().innerHTML = '<div style="color:var(--muted);font-size:14px">Cargando…</div>';
    try {
      const d = await rpc('mi_agua');
      if (!d || !d.ok) { raiz().innerHTML = '<div style="color:var(--muted);font-size:14px">No pudimos cargar tu información de agua. Intenta de nuevo.</div>'; return; }
      D = d; pintar(); badge();
    } catch (e) {
      raiz().innerHTML = '<div style="color:var(--muted);font-size:14px">Sin conexión. Intenta de nuevo en un momento.</div>';
    }
  }

  function badge() {
    const n = (D.recibos || []).filter(r => r.estado === 'pendiente' || r.estado === 'rechazado').length;
    const b = $('nav-agua-badge'); if (!b) return;
    b.textContent = n; b.style.display = n ? 'inline-flex' : 'none';
  }

  const card = (html, extra) => `<div style="background:#fff;border:1px solid var(--border);border-radius:18px;padding:22px;margin-bottom:16px;${extra || ''}">${html}</div>`;
  const lbl = t => `<label style="display:block;font-size:12px;font-weight:600;color:var(--ink);margin-bottom:6px">${t}</label>`;
  const inp = 'width:100%;padding:12px 14px;border:1px solid var(--border);border-radius:10px;font-size:15px;font-family:inherit;background:#fff;box-sizing:border-box';
  const btnP = 'background:var(--blue);color:#fff;border:0;border-radius:10px;padding:13px 20px;font-size:14.5px;font-weight:700;font-family:inherit;cursor:pointer';
  const btnS = 'background:#fff;color:var(--blue);border:1px solid var(--blue);border-radius:10px;padding:12px 18px;font-size:14px;font-weight:600;font-family:inherit;cursor:pointer';
  const btnG = 'background:#F7F9FC;color:var(--ink);border:1px solid var(--border);border-radius:9px;padding:8px 13px;font-size:12.5px;font-weight:600;font-family:inherit;cursor:pointer';

  function pintar() {
    const c = D.contrato;
    const pend = (D.recibos || []).filter(r => r.estado === 'pendiente' || r.estado === 'rechazado');
    const totalPend = pend.reduce((s, r) => s + Number(r.monto || 0), 0);

    let html = `<div id="agua-msg"></div>`;

    html += `<div style="background:linear-gradient(135deg,#1847CC,#0E35A8);color:#fff;border-radius:18px;padding:24px;margin-bottom:16px">
      <div style="font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;opacity:.8">Servicio de agua</div>
      <div style="font-size:24px;font-weight:800;letter-spacing:-.02em;margin-top:6px">${pend.length ? money(totalPend) + ' por pagar' : 'Estás al corriente'}</div>
      <div style="font-size:13.5px;opacity:.88;margin-top:6px;line-height:1.5">${pend.length
        ? `${pend.length === 1 ? 'Tienes 1 recibo pendiente' : `Tienes ${pend.length} recibos pendientes`}. Págalo en línea y sube tu comprobante aquí.`
        : 'Cuando pagues tu recibo, sube el comprobante aquí para que quede registrado.'}</div>
    </div>`;

    if (!c || editando) html += card(formContrato(c));
    else html += card(vistaContrato(c));

    if (c && !editando) html += card(pasos(c));

    if (reportando !== null) html += card(formReporte(), 'border-color:var(--blue);box-shadow:0 0 0 3px rgba(24,71,204,.06)');

    html += card(historial());

    raiz().innerHTML = html;
    enlazar();
  }

  function formContrato(c) {
    const orgs = D.organismos || [];
    const sel = (c && c.organismo) || 'CAPA';
    return `
      <h3 style="margin:0 0 4px;font-size:17px;color:var(--ink)">${c ? 'Editar tu contrato de agua' : 'Registra tu contrato de agua'}</h3>
      <p style="color:var(--muted);font-size:13px;margin:0 0 18px;line-height:1.5">Viene impreso en tu recibo como “Número de contrato” o “Cuenta”. Solo lo capturas una vez.</p>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px">
        <div>${lbl('Organismo')}<select id="ag-org" style="${inp}">${orgs.map(o => `<option value="${esc(o.codigo)}"${o.codigo === sel ? ' selected' : ''}>${esc(o.nombre)}</option>`).join('')}</select></div>
        <div>${lbl('Número de contrato *')}<input id="ag-num" inputmode="text" autocomplete="off" maxlength="40" placeholder="Ej. 0123456789" value="${esc(c ? c.numero_contrato : '')}" style="${inp}"></div>
        <div>${lbl('Municipio')}<input id="ag-mun" maxlength="60" placeholder="Ej. Tulum" value="${esc(c ? c.municipio || '' : '')}" style="${inp}"></div>
        <div>${lbl('Titular del contrato')}<input id="ag-tit" maxlength="120" placeholder="Como aparece en el recibo" value="${esc(c ? c.titular || '' : '')}" style="${inp}"></div>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:18px">
        <button id="ag-guardar" style="${btnP}">Guardar contrato</button>
        ${c ? `<button id="ag-cancelar" style="${btnS}">Cancelar</button>` : ''}
      </div>`;
  }

  function vistaContrato(c) {
    const o = org(c.organismo);
    return `
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
        <div>
          <div style="font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)">Tu contrato</div>
          <div style="font-size:22px;font-weight:800;color:var(--ink);letter-spacing:.01em;margin-top:4px;font-variant-numeric:tabular-nums">${esc(c.numero_contrato)}</div>
          <div style="font-size:13px;color:var(--muted);margin-top:3px">${esc(o ? o.nombre : c.organismo)}${c.municipio ? ' · ' + esc(c.municipio) : ''}${c.titular ? ' · ' + esc(c.titular) : ''}</div>
        </div>
        <div style="display:flex;gap:8px">
          <button id="ag-copiar" style="${btnG}">Copiar</button>
          <button id="ag-editar" style="${btnG}">Editar</button>
        </div>
      </div>`;
  }

  function pasos(c) {
    const o = org(c.organismo);
    const url = o && o.url_pago;
    const n = (k, t, d) => `<div style="display:flex;gap:12px;align-items:flex-start">
      <div style="flex:none;width:26px;height:26px;border-radius:50%;background:var(--blue-light);color:var(--blue);font-weight:800;font-size:13px;display:flex;align-items:center;justify-content:center">${k}</div>
      <div><div style="font-weight:700;font-size:14px;color:var(--ink)">${t}</div><div style="font-size:12.5px;color:var(--muted);line-height:1.5;margin-top:2px">${d}</div></div></div>`;
    return `
      <h3 style="margin:0 0 16px;font-size:17px;color:var(--ink)">Paga en 3 pasos</h3>
      <div style="display:grid;gap:14px">
        ${n(1, `Abre ${esc(o ? o.nombre : 'el portal de tu organismo')}`, url ? 'Te copiamos tu número de contrato para que solo lo pegues.' : 'La administración está habilitando el enlace directo. Mientras, paga en el portal o app oficial de tu organismo.')}
        ${n(2, 'Paga con tarjeta', o && o.instrucciones ? esc(o.instrucciones) : 'Usa tu número de contrato y guarda el comprobante o haz captura de pantalla.')}
        ${n(3, 'Sube tu comprobante aquí', 'La administración lo valida y tu recibo queda como pagado.')}
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:20px">
        ${url ? `<button id="ag-pagar" style="${btnP}">Pagar en línea ↗</button>` : ''}
        <button id="ag-reportar" style="${url ? btnS : btnP}">Ya pagué · subir comprobante</button>
      </div>
      <div style="font-size:11.5px;color:var(--muted);margin-top:12px;line-height:1.5">El pago se hace directamente con el organismo de agua; Echo no cobra este servicio ni guarda datos de tu tarjeta.</div>`;
  }

  function formReporte() {
    const r = reportando ? (D.recibos || []).find(x => x.id === reportando) : null;
    const hoy = new Date();
    const perDef = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
    return `
      <h3 style="margin:0 0 4px;font-size:17px;color:var(--ink)">Subir comprobante${r ? ' · ' + esc(periodoTxt(r.periodo)) : ''}</h3>
      <p style="color:var(--muted);font-size:13px;margin:0 0 18px">Foto, captura de pantalla o PDF del pago.</p>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px">
        ${r ? '' : `<div>${lbl('Mes que pagaste *')}<input id="rp-per" type="month" value="${perDef}" style="${inp}"></div>`}
        <div>${lbl(r ? 'Monto pagado' : 'Monto pagado *')}<input id="rp-monto" type="number" inputmode="decimal" min="0" step="0.01" placeholder="0.00" value="${r && Number(r.monto) ? Number(r.monto) : ''}" style="${inp}"></div>
        <div>${lbl('Folio o referencia')}<input id="rp-ref" maxlength="60" placeholder="Opcional" style="${inp}"></div>
      </div>
      <label id="rp-drop" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;margin-top:14px;border:1.5px dashed #C7D5F8;background:#FAFBFF;border-radius:14px;padding:22px;cursor:pointer;text-align:center">
        <input id="rp-file" type="file" accept="image/*,application/pdf" style="display:none">
        <div style="font-size:26px">📎</div>
        <div id="rp-file-t" style="font-size:13.5px;font-weight:600;color:var(--blue)">Elegir archivo</div>
        <div style="font-size:11.5px;color:var(--muted)">JPG, PNG o PDF · máx. 2 MB en PDF</div>
      </label>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:18px">
        <button id="rp-enviar" style="${btnP}">Enviar comprobante</button>
        <button id="rp-cancelar" style="${btnS}">Cancelar</button>
      </div>`;
  }

  function historial() {
    const lista = D.recibos || [];
    const filas = lista.map(r => {
      const e = ESTADO[r.estado] || ESTADO.pendiente;
      const puede = r.estado === 'pendiente' || r.estado === 'rechazado';
      return `<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:13px 0;border-bottom:1px solid #F1F3F7;flex-wrap:wrap">
        <div style="min-width:0">
          <div style="font-weight:700;font-size:14px;color:var(--ink);text-transform:capitalize">💧 ${esc(periodoTxt(r.periodo))}</div>
          <div style="font-size:12px;color:var(--muted);margin-top:2px">${[r.consumo ? esc(r.consumo) : '', r.fecha_vencimiento ? 'Vence ' + fecha(r.fecha_vencimiento) : '', r.reportado_en && r.estado !== 'pendiente' ? 'Comprobante enviado ' + fecha(r.reportado_en) : ''].filter(Boolean).join(' · ')}</div>
          ${r.estado === 'rechazado' && r.motivo_rechazo ? `<div style="font-size:12px;color:#B91C1C;margin-top:4px">Motivo: ${esc(r.motivo_rechazo)}</div>` : ''}
        </div>
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <span style="font-weight:700;font-variant-numeric:tabular-nums">${Number(r.monto) ? money(r.monto) : '—'}</span>
          <span style="background:${e.bg};color:${e.c};border-radius:999px;padding:3px 11px;font-size:11px;font-weight:700">${e.t}</span>
          ${r.archivo_url ? `<a href="${esc(r.archivo_url)}" target="_blank" rel="noopener" style="color:var(--blue);font-size:12px;font-weight:600">Recibo</a>` : ''}
          ${puede && D.contrato ? `<button data-rep="${r.id}" style="${btnG}">Subir comprobante</button>` : ''}
        </div>
      </div>`;
    }).join('');
    return `<h3 style="margin:0 0 4px;font-size:17px;color:var(--ink)">Historial</h3>
      <p style="color:var(--muted);font-size:12px;margin:0 0 6px">Recibos de agua de tu unidad y el estado de cada pago.</p>
      ${filas || '<div style="color:var(--muted);font-size:13px;padding:12px 0">Aún no hay recibos de agua. Cuando subas tu primer comprobante aparecerá aquí.</div>'}`;
  }

  function enlazar() {
    const on = (id, fn) => { const e = $(id); if (e) e.onclick = fn; };
    on('ag-guardar', guardarContrato);
    on('ag-cancelar', () => { editando = false; pintar(); });
    on('ag-editar', () => { editando = true; reportando = null; pintar(); });
    on('ag-copiar', () => copiar(D.contrato.numero_contrato, 'Número de contrato copiado.'));
    on('ag-pagar', pagar);
    on('ag-reportar', () => { reportando = 0; pintar(); setTimeout(() => $('rp-monto') && $('rp-monto').scrollIntoView({ behavior: 'smooth', block: 'center' }), 50); });
    on('rp-cancelar', () => { reportando = null; pintar(); });
    on('rp-enviar', enviarReporte);
    const f = $('rp-file');
    if (f) f.onchange = () => { const a = f.files[0]; $('rp-file-t').textContent = a ? a.name : 'Elegir archivo'; };
    raiz().querySelectorAll('[data-rep]').forEach(b => b.onclick = () => {
      reportando = Number(b.dataset.rep); pintar();
      setTimeout(() => $('rp-enviar') && $('rp-enviar').scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
    });
  }

  async function copiar(txt, msg) {
    try { await navigator.clipboard.writeText(txt); aviso(msg, 'ok'); }
    catch (e) { aviso('Tu número de contrato es ' + txt, 'info'); }
  }

  async function pagar() {
    const o = org(D.contrato.organismo);
    if (!o || !o.url_pago) return;
    const w = window.open(o.url_pago, '_blank', 'noopener');
    try { await navigator.clipboard.writeText(D.contrato.numero_contrato); } catch (e) {}
    aviso(`Abrimos ${o.nombre} en otra pestaña y copiamos tu contrato. Cuando termines, regresa y sube tu comprobante.`, 'info');
    if (!w) location.href = o.url_pago;
  }

  async function guardarContrato() {
    const num = $('ag-num').value.trim();
    if (!num) { aviso('Escribe tu número de contrato.', 'err'); $('ag-num').focus(); return; }
    const b = $('ag-guardar'); b.disabled = true; b.textContent = 'Guardando…';
    try {
      const r = await rpc('guardar_mi_contrato_agua', {
        p_organismo: $('ag-org').value, p_numero: num,
        p_municipio: $('ag-mun').value.trim(), p_titular: $('ag-tit').value.trim()
      });
      if (!r || !r.ok) throw new Error(r && r.error);
      editando = false; await cargar(); aviso('Contrato guardado.', 'ok');
    } catch (e) {
      b.disabled = false; b.textContent = 'Guardar contrato';
      aviso('No se pudo guardar. Revisa el número e intenta de nuevo.', 'err');
    }
  }

  function leerArchivo(file) {
    return new Promise((res, rej) => {
      if (file.type === 'application/pdf') {
        if (file.size > 2 * 1024 * 1024) return rej(new Error('pdf'));
        const fr = new FileReader();
        fr.onload = () => res({ mime: 'application/pdf', data: String(fr.result).split(',')[1] });
        fr.onerror = rej; fr.readAsDataURL(file); return;
      }
      if (!/^image\//.test(file.type)) return rej(new Error('tipo'));
      const img = new Image(), u = window.URL.createObjectURL(file);
      img.onload = () => {
        const max = 1600, k = Math.min(1, max / Math.max(img.width, img.height));
        const cv = document.createElement('canvas');
        cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
        const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
        cx.drawImage(img, 0, 0, cv.width, cv.height);
        window.URL.revokeObjectURL(u);
        res({ mime: 'image/jpeg', data: cv.toDataURL('image/jpeg', 0.78).split(',')[1] });
      };
      img.onerror = () => { window.URL.revokeObjectURL(u); rej(new Error('img')); };
      img.src = u;
    });
  }

  async function enviarReporte() {
    if (enviando) return;
    const file = $('rp-file').files[0];
    const monto = Number($('rp-monto').value);
    const per = $('rp-per') ? $('rp-per').value : null;
    if (!reportando && !per) { aviso('Elige el mes que pagaste.', 'err'); return; }
    if (!reportando && !(monto > 0)) { aviso('Escribe el monto que pagaste.', 'err'); return; }
    if (!file) { aviso('Adjunta tu comprobante.', 'err'); return; }
    const b = $('rp-enviar'); enviando = true; b.disabled = true; b.textContent = 'Enviando…';
    try {
      const a = await leerArchivo(file);
      const r = await rpc('reportar_pago_agua', {
        p_recibo_id: reportando || null, p_periodo: per, p_monto: monto || null,
        p_referencia: $('rp-ref').value.trim(), p_mime: a.mime, p_data: a.data
      });
      if (!r || !r.ok) throw new Error(r && r.error);
      reportando = null; await cargar();
      aviso('¡Listo! Recibimos tu comprobante. Te avisaremos cuando quede validado.', 'ok');
    } catch (e) {
      const m = e.message === 'pdf' ? 'El PDF pesa más de 2 MB. Sube una captura de pantalla.'
        : e.message === 'tipo' ? 'Sube una imagen o un PDF.'
        : e.message === 'pagado' ? 'Ese recibo ya está pagado.'
        : 'No se pudo enviar. Intenta de nuevo.';
      aviso(m, 'err'); b.disabled = false; b.textContent = 'Enviar comprobante';
    } finally { enviando = false; }
  }

  window.EchoAgua = {
    cargar,
    reiniciar() { D = null; editando = false; reportando = null; if (raiz()) raiz().innerHTML = ''; const b = $('nav-agua-badge'); if (b) b.style.display = 'none'; }
  };
})();
