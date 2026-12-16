'use strict';
/* ============================================================
   Avances del condominio — evidencias de jardinería y servicios.
   Lee portal_evidencias (RPC) y muestra las fotos desde Storage.
   Depende de: URL, H, SUPABASE_URL, sesionUser, sesionPass, go().
   ============================================================ */
(() => {
  const FOTO = ruta => `${SUPABASE_URL}/storage/v1/object/public/evidencias/${ruta}.jpg`;
  const MINI = ruta => `${SUPABASE_URL}/storage/v1/object/public/evidencias/${ruta}_t.jpg`;
  const SERVICIO = {
    jardineria: { t: 'Jardinería', i: '🌿', h: 'Así va el cuidado de tus áreas verdes' },
    limpieza: { t: 'Limpieza', i: '🧹', h: 'Así va la limpieza de tus áreas comunes' },
    mantenimiento: { t: 'Mantenimiento', i: '🛠️', h: 'Así van los trabajos de mantenimiento' },
    alberca: { t: 'Alberca', i: '💧', h: 'Así va el mantenimiento de la alberca' }
  };
  const esc = t => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hoyMx = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Mexico_City' });
  const diasDesde = f => Math.round((Date.parse(hoyMx() + 'T12:00:00') - Date.parse(f + 'T12:00:00')) / 864e5);
  const relativo = f => { const d = diasDesde(f); return d <= 0 ? 'Hoy' : d === 1 ? 'Ayer' : d < 7 ? `Hace ${d} días` : fechaCorta(f); };
  const fechaLarga = f => { const s = new Date(f + 'T12:00:00').toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' }); return s.charAt(0).toUpperCase() + s.slice(1); };
  const fechaCorta = f => new Date(f + 'T12:00:00').toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
  const lista = a => a.length < 2 ? (a[0] || '') : a.slice(0, -1).join(', ') + ' y ' + a[a.length - 1];

  const st = { servicio: null, visitas: [], resumen: {}, servicios: [], fin: false, cargando: false, cargado: false };

  // Página pública (/avances/<manzana>): sin inicio de sesión, solo jornadas publicadas.
  const PUB = window.ECHO_AVANCES_PUBLICO || null;
  async function pedir(antes) {
    const r = await fetch(`${URL}/rpc/${PUB ? 'avances_publicos' : 'portal_evidencias'}`, {
      method: 'POST', headers: H,
      body: JSON.stringify(PUB
        ? { p_codigo: PUB.codigo, p_servicio: st.servicio, p_antes: antes || null }
        : { p_user_id: sesionUser, p_password: sesionPass, p_servicio: st.servicio, p_antes: antes || null })
    });
    const d = r.ok ? await r.json() : null;
    if (!d || !d.ok) throw new Error('sin_datos');
    if (PUB && typeof PUB.alRecibir === 'function' && !antes) PUB.alRecibir(d);
    return d;
  }

  /* ---------- Página ---------- */
  async function cargar(reiniciar) {
    const raiz = document.getElementById('avances-raiz');
    if (!raiz || st.cargando) return;
    if (reiniciar || !st.cargado) {
      st.visitas = []; st.fin = false;
      raiz.innerHTML = esqueleto();
    }
    st.cargando = true;
    try {
      const d = await pedir();
      st.visitas = d.visitas || []; st.resumen = d.resumen || {}; st.servicios = d.servicios || [];
      st.fin = diasUnicos(st.visitas) < 6; st.cargado = true;
      pintar();
    } catch (e) {
      raiz.innerHTML = `<div class="av-vacio"><div class="e">📡</div><b>No pudimos cargar los avances</b>Revisa tu conexión e inténtalo de nuevo.<br><button class="av-mas-btn" style="margin-top:14px" onclick="EchoAvances.cargar(true)">Reintentar</button></div>`;
    } finally { st.cargando = false; }
  }

  async function verMas(btn) {
    if (st.cargando || st.fin || !st.visitas.length) return;
    st.cargando = true; btn.disabled = true; btn.textContent = 'Cargando…';
    try {
      const antes = st.visitas[st.visitas.length - 1].fecha;
      const d = await pedir(antes);
      const nuevas = d.visitas || [];
      st.fin = diasUnicos(nuevas) < 6;
      st.visitas = st.visitas.concat(nuevas);
      pintar();
    } catch (e) { btn.disabled = false; btn.textContent = 'No se pudo cargar · reintentar'; }
    finally { st.cargando = false; }
  }

  const diasUnicos = v => new Set(v.map(x => x.fecha)).size;

  function esqueleto() {
    return `<div class="av-sk" style="height:190px;margin-bottom:16px;border-radius:18px"></div>
      <div class="av-sk" style="height:16px;width:140px;margin-bottom:12px"></div>
      <div class="av-sk" style="height:320px;margin-bottom:12px;border-radius:16px"></div>`;
  }

  function pintar() {
    const raiz = document.getElementById('avances-raiz');
    const r = st.resumen || {};
    const s = SERVICIO[st.servicio] || (st.servicios.length === 1 ? SERVICIO[st.servicios[0]] : null);
    const eyebrow = st.servicio ? SERVICIO[st.servicio].t : (st.servicios.length === 1 ? SERVICIO[st.servicios[0]]?.t : 'Servicios');
    const titulo = s ? s.h : 'Así avanzan los trabajos en tu condominio';
    const mes = new Date().toLocaleDateString('es-MX', { month: 'long', timeZone: 'America/Mexico_City' });

    let html = `
      <section class="av-hero" aria-labelledby="av-h">
        <div class="av-eyebrow">${esc(eyebrow || 'Jardinería')} · ${esc(PUB?.nombre || 'Manzana 80')}</div>
        <h2 id="av-h">${esc(titulo)}</h2>
        <p>Fotos reales que sube el equipo al terminar cada jornada.</p>
        <div class="av-stats">
          <div class="av-stat"><b>${Number(r.visitas_mes || 0)}</b><span>Jornadas en ${esc(mes)}</span></div>
          <div class="av-stat"><b>${Number(r.fotos_mes || 0)}</b><span>Fotos en ${esc(mes)}</span></div>
          <div class="av-stat"><b>${r.ultima ? esc(relativo(r.ultima)) : '—'}</b><span>Última jornada</span></div>
        </div>
      </section>`;

    if (st.servicios.length > 1) {
      html += `<div class="av-chips" role="group" aria-label="Filtrar por servicio">
        <button class="av-chip" aria-pressed="${!st.servicio}" data-serv="">Todo</button>
        ${st.servicios.map(k => `<button class="av-chip" aria-pressed="${st.servicio === k}" data-serv="${esc(k)}">${SERVICIO[k]?.i || ''} ${esc(SERVICIO[k]?.t || k)}</button>`).join('')}
      </div>`;
    }

    if (!st.visitas.length) {
      html += `<div class="av-vacio"><div class="e">🌱</div><b>Todavía no hay jornadas publicadas</b>En cuanto el equipo suba su primer reporte con fotos, aparecerá aquí.</div>`;
      raiz.innerHTML = html; enlazar(raiz); return;
    }

    const porDia = [];
    st.visitas.forEach(v => { const u = porDia[porDia.length - 1]; if (u && u.fecha === v.fecha) u.v.push(v); else porDia.push({ fecha: v.fecha, v: [v] }); });
    html += porDia.map(d => `
      <div class="av-dia">
        <div class="av-dia-lbl">${esc(fechaLarga(d.fecha))}${diasDesde(d.fecha) <= 1 ? `<em>${esc(relativo(d.fecha))}</em>` : ''}</div>
        ${d.v.map(tarjeta).join('')}
      </div>`).join('');
    if (!st.fin) html += `<button class="av-mas-btn" id="av-mas">Ver jornadas anteriores</button>`;
    raiz.innerHTML = html;
    enlazar(raiz);
  }

  function tarjeta(v) {
    const fotos = v.fotos || [];
    const antes = fotos.find(f => f.etapa === 'antes'), despues = fotos.find(f => f.etapa === 'despues');
    const resto = antes && despues ? fotos.filter(f => f !== antes && f !== despues) : fotos;
    const muestra = resto.slice(0, 5), extra = resto.length - muestra.length;
    const serv = SERVICIO[v.servicio] || SERVICIO.jardineria;
    const equipo = v.equipo ? `Equipo: ${esc(v.equipo)}` : '';
    return `
      <article class="av-visita">
        <div class="av-vhead">
          <div><div class="av-zona">${esc(v.zona)}</div>
            <div class="av-meta">${serv.i} ${esc(serv.t)}${equipo ? ' · ' + equipo : ''}</div></div>
          <span class="av-nfotos">📷 ${fotos.length} ${fotos.length === 1 ? 'foto' : 'fotos'}</span>
        </div>
        ${(v.tareas || []).length ? `<div class="av-tareas">${v.tareas.map(t => `<span class="av-tarea">✓ ${esc(t)}</span>`).join('')}</div>` : ''}
        ${v.nota ? `<p class="av-nota">${esc(v.nota)}</p>` : ''}
        ${antes && despues ? `
          <div class="av-ad" style="--pos:50%" data-visita="${v.id}">
            <img src="${FOTO(despues.ruta)}" alt="Después del trabajo en ${esc(v.zona)}" loading="lazy">
            <img class="av-ad-antes" src="${FOTO(antes.ruta)}" alt="Antes del trabajo en ${esc(v.zona)}" loading="lazy">
            <span class="av-ad-tag" style="left:10px">Antes</span><span class="av-ad-tag" style="right:10px">Después</span>
            <div class="av-ad-linea"></div><div class="av-ad-pomo" aria-hidden="true">⟷</div>
            <input type="range" min="0" max="100" value="50" aria-label="Comparar antes y después">
          </div>` : ''}
        ${muestra.length ? `<div class="av-mosaico n${muestra.length}">
          ${muestra.map((f, i) => `<button class="av-foto" data-visita="${v.id}" data-foto="${f.id}" aria-label="Ver foto ${i + 1} de ${fotos.length}">
            <img src="${MINI(f.ruta)}" alt="" loading="lazy" data-cargando onload="this.removeAttribute('data-cargando')" onerror="this.removeAttribute('data-cargando')">
            ${f.etapa ? `<span class="av-etq">${f.etapa === 'antes' ? 'Antes' : 'Después'}</span>` : ''}
            ${i === muestra.length - 1 && extra > 0 ? `<span class="av-mas">+${extra}</span>` : ''}
          </button>`).join('')}
        </div>` : ''}
      </article>`;
  }

  function enlazar(raiz) {
    raiz.querySelectorAll('[data-serv]').forEach(b => b.onclick = () => { st.servicio = b.dataset.serv || null; cargar(true); });
    raiz.querySelectorAll('.av-foto').forEach(b => b.onclick = () => {
      const v = st.visitas.find(x => String(x.id) === b.dataset.visita);
      if (v) abrirVisor(v, v.fotos.findIndex(f => String(f.id) === b.dataset.foto));
    });
    raiz.querySelectorAll('.av-ad input').forEach(inp => inp.oninput = () => inp.parentNode.style.setProperty('--pos', inp.value + '%'));
    const mas = raiz.querySelector('#av-mas'); if (mas) mas.onclick = () => verMas(mas);
  }

  /* ---------- Visor de fotos ---------- */
  let visor = null, vv = null, vi = 0, origen = null, toqueX = null;
  function crearVisor() {
    visor = document.createElement('div');
    visor.className = 'av-visor'; visor.hidden = true;
    visor.setAttribute('role', 'dialog'); visor.setAttribute('aria-modal', 'true'); visor.setAttribute('aria-label', 'Fotos de la jornada');
    visor.innerHTML = `
      <div class="av-visor-top"><div class="t"><b id="avv-t"></b><span id="avv-s"></span></div>
        <button id="avv-x" aria-label="Cerrar">✕</button></div>
      <div class="av-visor-cuerpo" id="avv-c">
        <button class="av-visor-nav prev" id="avv-p" aria-label="Foto anterior">‹</button>
        <img id="avv-img" alt="">
        <button class="av-visor-nav next" id="avv-n" aria-label="Foto siguiente">›</button>
      </div>
      <div class="av-visor-pie" id="avv-pie"></div>`;
    document.body.appendChild(visor);
    visor.querySelector('#avv-x').onclick = cerrarVisor;
    visor.querySelector('#avv-p').onclick = () => mover(-1);
    visor.querySelector('#avv-n').onclick = () => mover(1);
    visor.querySelector('#avv-c').addEventListener('click', e => { if (e.target.id === 'avv-c') cerrarVisor(); });
    const c = visor.querySelector('#avv-c');
    c.addEventListener('touchstart', e => { toqueX = e.touches[0].clientX; }, { passive: true });
    c.addEventListener('touchend', e => { if (toqueX == null) return; const dx = e.changedTouches[0].clientX - toqueX; toqueX = null; if (Math.abs(dx) > 45) mover(dx < 0 ? 1 : -1); });
    document.addEventListener('keydown', e => {
      if (!visor || visor.hidden) return;
      if (e.key === 'Escape') cerrarVisor(); else if (e.key === 'ArrowRight') mover(1); else if (e.key === 'ArrowLeft') mover(-1);
    });
  }
  function abrirVisor(v, i) {
    if (!visor) crearVisor();
    origen = document.activeElement; vv = v; vi = Math.max(0, i);
    visor.hidden = false; document.body.style.overflow = 'hidden';
    mostrar(); visor.querySelector('#avv-x').focus();
  }
  function cerrarVisor() { visor.hidden = true; document.body.style.overflow = ''; if (origen) origen.focus(); }
  function mover(d) { if (!vv) return; vi = (vi + d + vv.fotos.length) % vv.fotos.length; mostrar(); }
  function mostrar() {
    const f = vv.fotos[vi], img = visor.querySelector('#avv-img');
    img.style.opacity = '.35'; img.src = MINI(f.ruta);
    const full = new Image(); full.onload = () => { if (vv.fotos[vi] === f) { img.src = full.src; img.style.opacity = '1'; } }; full.src = FOTO(f.ruta);
    img.alt = `Foto ${vi + 1} de ${vv.fotos.length} · ${vv.zona}`;
    visor.querySelector('#avv-t').textContent = vv.zona;
    visor.querySelector('#avv-s').textContent = fechaLarga(vv.fecha) + (f.etapa ? ` · ${f.etapa === 'antes' ? 'Antes' : 'Después'}` : '');
    visor.querySelector('#avv-pie').textContent = `${vi + 1} de ${vv.fotos.length}`;
    const solo = vv.fotos.length < 2;
    visor.querySelector('#avv-p').style.visibility = solo ? 'hidden' : ''; visor.querySelector('#avv-n').style.visibility = solo ? 'hidden' : '';
    const sig = vv.fotos[(vi + 1) % vv.fotos.length]; if (sig) new Image().src = FOTO(sig.ruta);
  }

  /* ---------- Tarjeta en Resumen ---------- */
  async function teaser() {
    const caja = document.getElementById('avances-teaser');
    if (!caja) return;
    try {
      const d = await pedir();
      const v = (d.visitas || []); const r = d.resumen || {};
      if (!v.length || !r.ultima) { caja.innerHTML = ''; return; }
      if (!st.cargado) { st.visitas = v; st.resumen = r; st.servicios = d.servicios || []; st.fin = diasUnicos(v) < 6; st.cargado = true; }
      const ult = v.filter(x => x.fecha === r.ultima);
      const fotos = ult.flatMap(x => x.fotos).slice(0, 4);
      const zonas = [...new Set(ult.map(x => x.zona))];
      const serv = SERVICIO[ult[0].servicio] || SERVICIO.jardineria;
      caja.innerHTML = `<button class="av-teaser" type="button" aria-label="Ver avances de ${esc(serv.t.toLowerCase())}">
        <span class="av-teaser-fotos">${fotos.map(f => `<img src="${MINI(f.ruta)}" alt="" loading="lazy">`).join('')}</span>
        <span><span class="av-teaser-t" style="display:block">${serv.i} ${esc(serv.t)} · ${esc(relativo(r.ultima).toLowerCase())}</span>
          <span class="av-teaser-s" style="display:block">${Number(r.ultima_fotos || fotos.length)} fotos nuevas · ${esc(lista(zonas.slice(0, 2)))}${zonas.length > 2 ? ' y más' : ''}</span></span>
        <span class="av-teaser-ir">Ver avances →</span></button>`;
      caja.querySelector('button').onclick = () => go('avances', document.getElementById('nav-avances'));
    } catch (e) { caja.innerHTML = ''; }
  }

  function reiniciar() { Object.assign(st, { servicio: null, visitas: [], resumen: {}, servicios: [], fin: false, cargando: false, cargado: false }); const t = document.getElementById('avances-teaser'); if (t) t.innerHTML = ''; }

  window.EchoAvances = { cargar, teaser, reiniciar, abrir: () => { if (st.cargado) pintar(); cargar(); } };
})();
