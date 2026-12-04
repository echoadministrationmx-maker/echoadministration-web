'use strict';
/* Portal de residentes · Manzanas 60 y 61.
   Mismo portal que la Manzana 80: este archivo solo cambia de dónde salen los datos
   (funciones *_m60p en Supabase) y oculta lo que la 60 todavía no tiene
   (programa de rentas, alberca, inquilinos, beneficios, reglamentos y pago con tarjeta). */
(function () {
  const pedida = (new URLSearchParams(location.search).get('manzana') || '').toUpperCase();
  if (pedida !== 'M60' && pedida !== 'M61') return;
  window.ECHO_MZ = 'M60';
  window.ECHO_MZ_NOMBRE = 'Manzanas 60 y 61';

  // Funciones con versión propia para la 60 y 61.
  const PROPIAS = ['login_residente', 'mi_estado_cuenta', 'mis_datos', 'actualizar_mis_datos', 'aviso_activo',
    'crear_incidencia', 'mi_convenio', 'portal_evidencias'];
  // Funciones de la 80 que no aplican: se responden vacías sin llamar al servidor.
  const VACIAS = {
    resolver_identidad: null, convenios_publicos: [], mis_rentas: { ok: true, rentas: [] },
    mis_inquilinos: { ok: true, inquilinos: [] }, mis_reservas_alberca: { ok: true, reservas: [] },
    mis_solicitudes_constancia: { ok: true, solicitudes: [] }
  };
  // Usuario sin guiones, como en la 80: 60101A = manzana 60 + depto 101 + edificio A (60-A-101).
  // Contraseña inicial: Tulum + usuario (Tulum60101A). El servidor guarda la clave con guiones: aquí se traduce.
  const COMPACTA = /^(6[01])(\d{3})([A-Z]\d?)$/i;
  const conGuiones = u => { const m = String(u || '').replace(/[\s-]/g, '').toUpperCase().replace(/^M/, '').match(COMPACTA); return m ? `${m[1]}-${m[3]}-${m[2]}` : null; };
  const sinGuiones = c => { const m = String(c || '').toUpperCase().replace(/^M/, '').match(/^(6[01])-([A-Z]\d?)-(\d{3})$/); return m ? m[1] + m[3] + m[2] : c; };
  function traducir(cuerpo) {
    if (!cuerpo || cuerpo.p_user_id == null) return cuerpo;
    const g = conGuiones(cuerpo.p_user_id);
    if (!g) return cuerpo;
    const t = { ...cuerpo, p_user_id: g };
    if (typeof t.p_password === 'string' && t.p_password.trim().toUpperCase() === ('TULUM' + sinGuiones(g)).toUpperCase()) t.p_password = 'Tulum' + g;
    return t;
  }
  const original = window.fetch.bind(window);
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : input && input.url;
    const m = url && url.match(/\/rest\/v1\/rpc\/([a-z_0-9]+)(\?.*)?$/);
    if (m) {
      const fn = m[1];
      if (PROPIAS.includes(fn)) {
        let nuevo = init;
        try { if (init && typeof init.body === 'string') nuevo = { ...init, body: JSON.stringify(traducir(JSON.parse(init.body))) }; } catch (e) {}
        const resp = original(url.replace('/rpc/' + fn, '/rpc/' + fn + '_m60p'), nuevo);
        if (fn !== 'mis_datos') return resp;
        // En "Mis datos" se muestra el usuario sin guiones.
        return resp.then(r => r.clone().json().then(d => {
          if (d && d.datos && d.datos.clave) d.datos.clave = sinGuiones(d.datos.clave);
          return new Response(JSON.stringify(d), { status: r.status, headers: { 'Content-Type': 'application/json' } });
        }).catch(() => r));
      }
      if (Object.prototype.hasOwnProperty.call(VACIAS, fn)) {
        return Promise.resolve(new Response(JSON.stringify(VACIAS[fn]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      if (!fn.endsWith('_m60p')) {
        return Promise.resolve(new Response(JSON.stringify({ ok: false, error: 'No disponible para Manzanas 60 y 61' }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
    }
    return original(input, init);
  };

  const $ = id => document.getElementById(id);
  const esc = t => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // SUPABASE_URL, H, sesionUser, sesionPass y residente son globales del portal (se leen al momento de usarlos).
  const rpc = (fn, body) => original(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST', headers: H, body: JSON.stringify(traducir(body))
  }).then(r => r.json());

  function prepararLogin() {
    const sel = $('manzana-selector'), form = $('form-manzana-80');
    if (!form) return;
    sel && sel.classList.add('hidden');
    form.classList.remove('hidden');
    const sub = form.querySelector('.login-sub'); if (sub) sub.textContent = 'Manzanas 60 y 61 · Aldea Tulum';
    $('input-user').placeholder = 'Ej: 60101A, 61304B2';
    $('input-pass').placeholder = 'Tulum + tu clave (ej. Tulum60101A)';
    const hint = form.querySelector('.login-hint');
    if (hint) hint.innerHTML = 'Tu clave es manzana + departamento + edificio, sin guiones (ej. <b>60101A</b> para el 60-A-101).<br>¿Aún no registras tus datos? <a href="/registro-propietarios" style="color:var(--blue);font-weight:600">Regístrate aquí</a><br><a href="mailto:aldeatulum.mza60@gmail.com" style="color:var(--blue);font-weight:600">aldeatulum.mza60@gmail.com</a>';
    document.title = 'Portal de Residentes · Manzanas 60 y 61 · Echo';
  }

  function ocultarSecciones() {
    ['mirenta', 'alberca', 'inquilinos', 'misrentas', 'convenios', 'docs'].forEach(k => {
      document.querySelectorAll(`.nav-item[onclick*="go('${k}'"]`).forEach(b => { b.style.display = 'none'; });
    });
    // Constancia sin adeudo: por ahora se pide a la administración.
    const cn = $('cn-btn'); if (cn) cn.closest('div[style*="border-top"]').style.display = 'none';
  }

  async function pintarPago() {
    const card = $('card-transferencia'); if (!card) return;
    // Sin pago con tarjeta en la 60: se paga por transferencia o depósito.
    const mp = $('btn-pagar-mp'); if (mp) {
      const box = mp.closest('.card');
      box.querySelectorAll('#btn-pagar-mp, p').forEach(e => { e.style.display = 'none'; });
      const aviso = box.querySelector('div[style*="yellow-light"]');
      if (aviso) aviso.innerHTML = '<strong>Cómo pagar:</strong> transfiere o deposita a la cuenta de abajo y envía tu comprobante. Echo lo aplica a tu departamento.';
    }
    let d = {};
    try { d = await rpc('pago_info_residente_m60p', { p_user_id: sesionUser, p_password: sesionPass }); } catch (e) {}
    if (!d || !d.ok) return;
    const fila = (l, v, copiar) => `<div style="display:flex;justify-content:space-between;gap:10px;padding:8px 0;border-bottom:1px solid var(--border);font-size:13.5px"><span style="color:var(--muted)">${l}</span><span style="font-weight:600;user-select:all;text-align:right">${esc(v)}</span></div>`;
    card.innerHTML = `<div class="card-title">🏦 Transferencia o depósito</div>
      <p style="font-size:12.5px;color:var(--muted);margin:0 0 14px">Manzanas 60 y 61 · cuota mensual $${esc(d.cuota_mensual || 500)}</p>
      ${fila('Banco', d.banco || '')}${fila('Cuenta para depósito', d.cuenta_deposito || '')}
      <div style="background:var(--blue-light);border:1.5px solid var(--blue);border-radius:8px;padding:12px;margin:14px 0">
        <div style="font-size:11px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--blue);margin-bottom:4px">CLABE interbancaria</div>
        <div id="clabe-m60" style="font-size:15px;font-weight:700;color:var(--ink);letter-spacing:.03em;user-select:all">${esc(d.clabe || '')}</div>
        <button id="copiar-clabe-m60" style="margin-top:8px;background:#fff;border:1px solid var(--blue);color:var(--blue);border-radius:6px;padding:6px 12px;font-size:11.5px;font-weight:600;cursor:pointer;font-family:inherit">Copiar CLABE</button>
      </div>
      <div style="background:var(--bg);border-radius:8px;padding:10px 12px;margin-bottom:12px"><div style="font-size:10.5px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--muted)">Escribe este concepto</div>
        <div style="font-size:13.5px;font-weight:700">${esc((typeof residente !== 'undefined' && residente && residente.departamento) || 'Edificio-Depto')} + mes</div></div>
      <p style="font-size:12px;color:var(--muted);line-height:1.5">Envía tu comprobante a <a href="mailto:${esc(d.correo_comprobantes || '')}" style="color:var(--blue);font-weight:600">${esc(d.correo_comprobantes || '')}</a>${d.telefono_contacto ? ` · WhatsApp <a href="https://wa.me/52${esc(String(d.telefono_contacto).replace(/\D/g, '').slice(-10))}" target="_blank" rel="noopener" style="color:var(--blue);font-weight:600">${esc(d.telefono_contacto)}</a>` : ''}</p>`;
    $('copiar-clabe-m60').onclick = async () => { try { await navigator.clipboard.writeText(d.clabe); $('copiar-clabe-m60').textContent = '✓ Copiada'; } catch (e) {} };
  }

  function tarjetaClave() {
    const btn = $('md-btn'); if (!btn || $('m60-clave')) return;
    const box = document.createElement('div');
    box.id = 'm60-clave';
    box.style.cssText = 'border-top:1px solid var(--border);margin-top:22px;padding-top:20px';
    box.innerHTML = `<h3 style="margin:0 0 4px;font-size:16px">Cambiar mi contraseña</h3>
      <p style="color:var(--muted);font-size:12.5px;margin:0 0 13px">Te recomendamos cambiarla la primera vez que entres. Mínimo 8 caracteres.</p>
      <input id="m60-nueva" type="password" autocomplete="new-password" minlength="8" placeholder="Nueva contraseña" style="width:100%;padding:12px 14px;border:1px solid var(--border);border-radius:10px;font-family:inherit;font-size:14px">
      <div id="m60-clave-msg" style="display:none;font-size:13px;font-weight:600;padding:11px 14px;border-radius:10px;margin-top:12px"></div>
      <button id="m60-clave-btn" style="margin-top:13px;background:#fff;color:var(--ink);border:1px solid var(--border);border-radius:10px;padding:12px 18px;font-size:14px;font-weight:700;cursor:pointer;font-family:inherit">Guardar nueva contraseña</button>`;
    btn.parentNode.insertBefore(box, $('md-conf').nextSibling);
    $('m60-clave-btn').onclick = async () => {
      const b = $('m60-clave-btn'), msg = $('m60-clave-msg'), nueva = $('m60-nueva').value;
      b.disabled = true;
      try {
        const r = await rpc('cambiar_clave_residente_m60p', { p_user_id: sesionUser, p_password: sesionPass, p_nueva: nueva });
        msg.style.display = 'block';
        if (r && r.ok) {
          sesionPass = nueva;
          $('m60-nueva').value = ''; msg.style.background = '#E7F5EC'; msg.style.color = '#1B7A3D'; msg.textContent = 'Listo. Usa tu nueva contraseña la próxima vez que entres.';
        } else { msg.style.background = '#FBE9EC'; msg.style.color = '#B00020'; msg.textContent = (r && r.error) || 'No se pudo cambiar.'; }
      } catch (e) { msg.style.display = 'block'; msg.textContent = 'Error de conexión.'; }
      b.disabled = false;
    };
  }

  // Tras entrar al portal: textos, secciones y pago.
  function alEntrar() {
    ocultarSecciones();
    tarjetaClave();
    pintarPago();
    window.enviarComprobantePago = function () {
      const unidad = (typeof residente !== 'undefined' && residente && residente.departamento) || 'mi departamento';
      const texto = 'Hola, realicé el pago de mantenimiento del departamento ' + unidad + ' (Manzanas 60 y 61). Adjunto mi comprobante para que lo apliquen a mi cuenta.';
      window.open('https://wa.me/529842352241?text=' + encodeURIComponent(texto), '_blank', 'noopener');
    };
    const soporte = $('wa-soporte-pago'); if (soporte) soporte.href = 'https://wa.me/529842352241?text=' + encodeURIComponent('Hola, soy residente de las Manzanas 60 y 61 y necesito ayuda con mi pago.');
  }
  document.addEventListener('DOMContentLoaded', () => {
    prepararLogin();
    ocultarSecciones();
    const portal = $('portal');
    if (portal) new MutationObserver(() => { if (!portal.classList.contains('hidden')) alEntrar(); })
      .observe(portal, { attributes: true, attributeFilter: ['class'] });
  });
})();
