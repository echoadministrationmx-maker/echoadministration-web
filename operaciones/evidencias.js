'use strict';
/* ============================================================
   Evidencias de servicio (jardinería, limpieza, mantenimiento).
   El equipo arrastra las fotos que llegan por WhatsApp (o el .zip
   del chat exportado), se agrupan por día y se publican en el
   portal de residentes → "Jardinería y avances".
   Depende de: rpc, C, SB, KEY, condominioActivo, V, $, esc, toast, sheet, cerrarSheet.
   ============================================================ */
const EV_SERV = {
  jardineria: { t: 'Jardinería', i: '🌿', tareas: ['Corte de pasto', 'Poda', 'Deshierbe', 'Riego', 'Limpieza de jardineras', 'Recolección de hojas', 'Fumigación', 'Fertilización', 'Plantación'] },
  limpieza: { t: 'Limpieza', i: '🧹', tareas: ['Barrido', 'Trapeado', 'Recolección de basura', 'Limpieza de escaleras', 'Limpieza de pasillos', 'Lavado de áreas comunes'] },
  mantenimiento: { t: 'Mantenimiento', i: '🛠️', tareas: ['Pintura', 'Electricidad', 'Plomería', 'Herrería', 'Impermeabilización', 'Reparación'] },
  alberca: { t: 'Alberca', i: '💧', tareas: ['Aspirado', 'Cepillado', 'Químicos', 'Limpieza de filtro', 'Retiro de hojas'] }
};
const EV_ZONAS = ['Áreas verdes generales', 'Acceso principal', 'Andadores', 'Alberca', 'Estacionamiento', 'Jardineras de edificios', 'Camellón', 'Área de juegos'];
const EV = { datos: null, filtro: 'todas', grupos: [], procesando: false, subiendo: false, fallidas: null };
const evMini = r => `${SB}/storage/v1/object/public/evidencias/${r}_t.jpg`;
const evHoy = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Mexico_City' });
const evDia = f => { const s = new Date(f + 'T12:00:00').toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' }); return s.charAt(0).toUpperCase() + s.slice(1); };
const evPad = n => String(n).padStart(2, '0');
const evUid = () => Math.random().toString(36).slice(2, 10);
const evEspera = ms => new Promise(r => setTimeout(r, ms));

window.addEventListener('beforeunload', e => { if (EV.subiendo || EV.grupos.length) { e.preventDefault(); e.returnValue = ''; } });

/* ================= Vista principal ================= */
async function vEvidencias() {
  const cond = condominioActivo;
  const d = await rpc('pg_operaciones_evidencias', { ...C, p_condominio: cond.id });
  if (!d?.ok) throw new Error(d?.error || 'No se pudieron cargar las evidencias.');
  if (cond !== condominioActivo || V !== 'evidencias') return;
  EV.datos = d;
  const vis = d.visitas || [], hoy = evHoy(), mes = hoy.slice(0, 7);
  const pub = vis.filter(v => v.publicado);
  const delMes = pub.filter(v => String(v.fecha).startsWith(mes));
  const fotosMes = delMes.reduce((s, v) => s + v.fotos.filter(f => f.estado === 'lista').length, 0);
  const ultima = pub[0]?.fecha;
  const dias = ultima ? Math.round((Date.parse(hoy + 'T12:00:00') - Date.parse(ultima + 'T12:00:00')) / 864e5) : null;
  const borr = vis.filter(v => !v.publicado).length;
  const sinPortal = cond.codigo !== 'M80';

  $('vista').innerHTML = `
    <div class="kpis">
      <div class="kpi"><div class="l">Jornadas del mes</div><div class="v">${delMes.length}</div><div class="s">publicadas</div></div>
      <div class="kpi"><div class="l">Fotos del mes</div><div class="v">${fotosMes}</div><div class="s">visibles para residentes</div></div>
      <div class="kpi"><div class="l">Última publicación</div><div class="v" style="${dias != null && dias > 7 ? 'color:var(--warn)' : ''}">${dias == null ? '—' : dias === 0 ? 'Hoy' : dias === 1 ? 'Ayer' : `Hace ${dias} d`}</div><div class="s">${dias != null && dias > 7 ? 'Los residentes no ven avances recientes' : 'fecha de la jornada'}</div></div>
      <div class="kpi"><div class="l">Sin publicar</div><div class="v" style="${borr ? 'color:var(--amber)' : ''}">${borr}</div><div class="s">ocultas o en borrador</div></div>
    </div>
    ${sinPortal && typeof amLink === 'function' && amLink(cond) ? amTarjetaLink(cond, true, '') : sinPortal ? `<div class="card tight" style="background:var(--amberbg);border-color:#F3D9A4;color:var(--amber);font-size:.86rem;font-weight:600">Este condominio todavía no tiene portal de residentes con inicio de sesión. Puedes ir cargando las evidencias; se mostrarán en cuanto se active.</div>` : ''}
    <div id="evCarga"></div>
    <div id="evBorrador"></div>
    <div class="card">
      <div class="chead"><h2>Publicadas y borradores</h2>
        <div class="seg" id="evSeg">
          ${[['todas', 'Todas'], ['pub', 'En el portal'], ['borr', 'Sin publicar']].map(([k, t]) => `<button data-k="${k}" class="${EV.filtro === k ? 'on' : ''}">${t}</button>`).join('')}
        </div></div>
      <div id="evLista"></div>
    </div>
    <datalist id="evZonas">${[...new Set([...(d.zonas || []), ...EV_ZONAS])].map(z => `<option value="${esc(z)}">`).join('')}</datalist>`;
  $('evSeg').querySelectorAll('button').forEach(b => b.onclick = () => { EV.filtro = b.dataset.k; $('evSeg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); evPintarLista(); });
  evPintarCarga();
  evPintarBorrador();
  evPintarLista();
}

/* ================= Zona de carga ================= */
function evPintarCarga() {
  const caja = $('evCarga'); if (!caja) return;
  if (EV.grupos.length && !EV.procesando) { caja.innerHTML = ''; return; }
  caja.innerHTML = `
    <div class="card">
      <div class="ev-drop" id="evDrop">
        <div class="ico">🌿📲</div>
        <h3>Sube las fotos que mandó el equipo por WhatsApp</h3>
        <p>Arrastra aquí las fotos o el <b>.zip</b> del chat exportado. Las agrupamos por día automáticamente, las optimizamos y tú solo revisas y publicas.</p>
        <div class="acts">
          <button class="btn" id="evElegir">📷 Elegir fotos</button>
          <button class="btn gh" id="evElegirZip">🗂️ Subir chat exportado (.zip)</button>
        </div>
        <input type="file" id="evArchivos" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.zip,application/zip" multiple>
        <input type="file" id="evZip" accept=".zip,application/zip">
        <div id="evProg" class="ev-prog hide"><div class="bar"><i style="width:0%"></i></div><small></small></div>
      </div>
      <details class="acc ev-how" style="margin:14px 0 0">
        <summary>¿Cómo saco las fotos de WhatsApp?</summary>
        <ol>
          <li><b>Desde el celular:</b> en el chat del equipo, mantén presionada una foto, selecciona las demás y toca <b>Compartir → Guardar</b> (iPhone) o <b>⋮ → Guardar</b> (Android). Luego aquí toca <b>Elegir fotos</b>.</li>
          <li><b>Desde la computadora (WhatsApp Web):</b> selecciona los mensajes con fotos y usa <b>Descargar</b>. Arrastra los archivos a este recuadro.</li>
          <li><b>Todo el chat de una vez:</b> en el chat toca <b>⋮ → Más → Exportar chat → Incluir archivos</b> y sube el .zip. También tomamos quién mandó cada foto y los mensajes del día.</li>
        </ol>
      </details>
    </div>`;
  const drop = $('evDrop'), inp = $('evArchivos'), zip = $('evZip');
  $('evElegir').onclick = () => inp.click();
  $('evElegirZip').onclick = () => zip.click();
  inp.onchange = () => { evRecibir([...inp.files]); inp.value = ''; };
  zip.onchange = () => { evRecibir([...zip.files]); zip.value = ''; };
  ['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('on'); }));
  ['dragleave', 'drop'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); if (t === 'dragleave' && drop.contains(e.relatedTarget)) return; drop.classList.remove('on'); }));
  drop.addEventListener('drop', e => evRecibir([...(e.dataTransfer?.files || [])]));
}

function evProgreso(p, txt) {
  const box = $('evProg'); if (!box) return;
  box.classList.remove('hide');
  box.querySelector('i').style.width = Math.round(p * 100) + '%';
  box.querySelector('small').textContent = txt;
}

/* ================= Lectura de archivos ================= */
async function evRecibir(archivos) {
  if (EV.procesando || EV.subiendo || !archivos.length) return;
  EV.procesando = true;
  evPintarCarga();
  const omitidos = { video: 0, otro: 0, heic: 0, error: 0, dup: 0 };
  let imagenes = [], chat = null;
  try {
    for (const a of archivos) {
      if (/\.zip$/i.test(a.name) || a.type === 'application/zip' || a.type === 'application/x-zip-compressed') {
        evProgreso(0.02, `Abriendo ${a.name}…`);
        const r = await evLeerZip(a, omitidos);
        imagenes = imagenes.concat(r.imagenes);
        if (r.chat) chat = evUnirChat(chat, r.chat);
      } else if (/^image\//.test(a.type) || /\.(jpe?g|png|webp|heic|heif)$/i.test(a.name)) {
        imagenes.push({ blob: a, nombre: a.name, mod: a.lastModified });
      } else if (/^video\//.test(a.type) || /\.(mp4|mov|3gp)$/i.test(a.name)) omitidos.video++;
      else if (/\.txt$/i.test(a.name)) chat = evUnirChat(chat, evLeerChat(await a.text()));
      else omitidos.otro++;
    }
    if (!imagenes.length) {
      toast(omitidos.video ? 'Solo encontramos videos. Por ahora se publican fotos.' : 'No encontramos fotos en lo que subiste.', 'err');
      $('evProg')?.classList.add('hide'); return;
    }
    const ya = new Set(EV.grupos.flatMap(g => g.fotos.map(f => f.firma)));
    const huellas = EV.grupos.flatMap(g => g.fotos.map(f => f.huella)).filter(Boolean);
    // La foto original va primero: así un reenvío posterior se reconoce como repetido y no cambia la fecha.
    imagenes.sort((a, b) => String(evFechaNombre(a.nombre)?.ts || a.nombre).localeCompare(String(evFechaNombre(b.nombre)?.ts || b.nombre)));
    const listas = [];
    for (let i = 0; i < imagenes.length; i++) {
      const im = imagenes[i];
      evProgreso(0.05 + 0.95 * (i / imagenes.length), `Preparando foto ${i + 1} de ${imagenes.length}…`);
      const firma = im.nombre + ':' + im.blob.size;
      if (ya.has(firma)) { omitidos.dup++; continue; }
      ya.add(firma);
      try {
        const c = await evComprimir(im.blob);
        const huella = await evHuella(c.mini).catch(() => null);
        if (huella && huellas.some(h => evDistancia(h, huella) <= 4)) { omitidos.dup++; continue; }
        if (huella) huellas.push(huella);
        const meta = chat?.adj[im.nombre.toLowerCase()] || null;
        const cuando = evFechaNombre(im.nombre) || await evFechaExif(im.blob) || (meta && { fecha: meta.fecha, ts: null }) || evFechaMod(im.mod);
        listas.push({ k: evUid(), firma, huella, nombre: im.nombre, ...c, fecha: cuando.fecha, ts: cuando.ts, autor: meta?.autor || null,
          desc: meta?.desc || '', rafaga: meta?.rafaga || null, pos: meta?.pos ?? 0, etapa: null, url: URL.createObjectURL(c.mini) });
      } catch (e) {
        if (/heic|heif/i.test(im.nombre) || /heic|heif/i.test(im.blob.type)) omitidos.heic++; else omitidos.error++;
      }
      if (i % 4 === 3) await evEspera(0);
    }
    evAgrupar(listas, chat);
    const avisos = [];
    if (omitidos.dup) avisos.push(`${omitidos.dup} repetidas`);
    if (omitidos.video) avisos.push(`${omitidos.video} videos`);
    if (omitidos.heic) avisos.push(`${omitidos.heic} en formato HEIC (compártelas por WhatsApp para convertirlas)`);
    if (omitidos.error) avisos.push(`${omitidos.error} que no se pudieron abrir`);
    toast(`${listas.length} fotos listas para revisar` + (avisos.length ? ` · se omitieron ${avisos.join(', ')}` : ''), listas.length ? 'good' : 'err');
  } catch (e) {
    toast(e.message || 'No se pudieron leer los archivos.', 'err');
  } finally {
    EV.procesando = false;
    evPintarCarga(); evPintarBorrador();
    $('evBorrador')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

let evJSZip = null;
function evCargarJSZip() {
  if (window.JSZip) return Promise.resolve(window.JSZip);
  if (!evJSZip) evJSZip = new Promise((ok, mal) => {
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
    s.onload = () => ok(window.JSZip); s.onerror = () => { evJSZip = null; mal(new Error('No se pudo abrir el .zip. Revisa tu conexión.')); };
    document.head.appendChild(s);
  });
  return evJSZip;
}
async function evLeerZip(archivo, omitidos) {
  const JSZip = await evCargarJSZip();
  const zip = await JSZip.loadAsync(archivo);
  const imagenes = []; let chat = null;
  const entradas = Object.values(zip.files).filter(f => !f.dir && !/(^|\/)(__MACOSX|\.)/.test(f.name));
  for (const f of entradas) {
    const base = f.name.split('/').pop();
    if (/\.(jpe?g|png|webp|heic|heif)$/i.test(base)) {
      const tipo = /\.png$/i.test(base) ? 'image/png' : /\.webp$/i.test(base) ? 'image/webp' : /\.hei[cf]$/i.test(base) ? 'image/heic' : 'image/jpeg';
      imagenes.push({ blob: new Blob([await f.async('arraybuffer')], { type: tipo }), nombre: base, mod: f.date?.getTime() });
    } else if (/\.txt$/i.test(base)) chat = evUnirChat(chat, evLeerChat(await f.async('string')));
    else if (/\.(mp4|mov|3gp)$/i.test(base)) omitidos.video++;
  }
  return { imagenes, chat };
}

/* Chat exportado: quién mandó cada foto, su descripción y los mensajes del día.
   WhatsApp manda un álbum como varias líneas seguidas: la descripción va solo en la primera,
   así que las fotos siguientes del mismo autor (≤3 min) la heredan. */
const EV_SISTEMA = /omitid|omitted|se eliminó|deleted|<adjunt|<attached|multimedia|mensaje eliminado|cifrado de extremo|end-to-end|creaste el grupo|created group|añadiste|añadió|added|salió del grupo|left$|cambió (el asunto|la imagen|el ícono|la descripción|tu código)|changed the (subject|group)/i;
function evLeerChat(txt) {
  const adj = {}, textos = [];
  const re = /^[‎‏]?\[?(\d{1,2})\/(\d{1,2})\/(\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*(?:[ap]\.?\s?m\.?)?\s*\]?\s*(?:-\s+)?([^:]{1,40}):\s?(.*)$/i;
  let actual = null, rafaga = null, nRafaga = 0;
  for (const linea of String(txt).split(/\r?\n/)) {
    const m = linea.match(re);
    if (!m) { if (actual && linea.trim()) actual.texto += '\n' + linea.trim(); continue; }
    let d = +m[1], mo = +m[2], y = +m[3]; if (y < 100) y += 2000; if (mo > 12 && d <= 12) [d, mo] = [mo, d];
    const fecha = `${y}-${evPad(mo)}-${evPad(d)}`, minuto = (+m[4]) * 60 + (+m[5]);
    const autor = m[6].replace(/[‎‏]/g, '').trim(), msg = m[7].replace(/[‎‏]/g, '').trim();
    const archivo = msg.match(/([\w\-.()]+\.(?:jpe?g|png|webp|heic|heif|mp4|mov|opus))/i);
    actual = null;
    if (archivo) {
      const desc = msg.slice(0, archivo.index).replace(/<\s*(adjunto|attached|archivo)?\s*:?\s*$/i, '').replace(/[<>]/g, '').trim();
      const sigue = rafaga && rafaga.autor === autor && rafaga.fecha === fecha && minuto - rafaga.minuto <= 3;
      if (desc && !EV_SISTEMA.test(desc)) rafaga = { id: ++nRafaga, autor, fecha, minuto, desc, n: 0 };
      else if (!sigue) rafaga = { id: ++nRafaga, autor, fecha, minuto, desc: '', n: 0 };
      rafaga.minuto = minuto;
      adj[archivo[1].trim().toLowerCase()] = { autor, fecha, desc: rafaga.desc, rafaga: rafaga.id, pos: rafaga.n++ };
    } else if (/(video|imagen|foto|gif)\s+omitid[oa]|(video|image) omitted/i.test(msg)) {
      // "Cómo estaba y cómo quedó <video omitido>": la descripción aplica a las fotos que siguen.
      const desc = msg.replace(/<?\s*(video|imagen|foto|gif|image)\s+omit\w*\s*>?/ig, '').trim();
      rafaga = desc ? { id: ++nRafaga, autor, fecha, minuto, desc, n: 0 } : null;
    } else if (msg && !EV_SISTEMA.test(msg)) {
      rafaga = null; actual = { fecha, autor, texto: msg }; textos.push(actual);
    }
  }
  return { adj, textos };
}
/* Servicio y zona sugeridos a partir de lo que escribió el equipo. */
function evServicioDe(t) {
  t = (t || '').toLowerCase();
  if (/pint|llave|tuber|plomer|el[eé]ctric|foco|repar|herrer|impermeab/.test(t)) return 'mantenimiento';
  if (/alberca|alverca|piscina|cloro|candado/.test(t)) return 'alberca';
  if (/baño|bano|palapa|basura|contene|coten|barr|varr|trape/.test(t)) return 'limpieza';
  return 'jardineria';
}
const evEsJardin = t => /jard|pasto|c[eé]sped|pod|plant|siembr|sopl|rastr|hoja|verde|berde|[aá]rbol|arbust|deshierb|riego|regar/i.test(t || '');
function evZonaDe(t) {
  t = (t || '').toLowerCase();
  if (/alberca|alverca|piscina/.test(t)) return 'Alberca';
  if (/juego|guejo/.test(t)) return 'Área de juegos';
  if (/contene|coten|basura/.test(t)) return 'Área de contenedores';
  if (/baño|bano|palapa/.test(t)) return 'Baños y palapa';
  return '';
}
const EV_ZONA_BASE = { jardineria: 'Áreas verdes', limpieza: 'Áreas comunes', mantenimiento: 'Áreas comunes', alberca: 'Alberca' };
function evTareasDe(t, servicio) {
  t = (t || '').toLowerCase();
  const m = [[/cort.*(jard|pasto|c[eé]sped)|(jard|pasto|c[eé]sped).*cort/, 'Corte de pasto'], [/pod/, 'Poda'], [/rastr/, 'Recolección de hojas'], [/sopl/, 'Recolección de hojas'],
    [/verde del muro|deshierb|maleza/, 'Deshierbe'], [/plant|siembr|traspl/, 'Plantación'], [/rieg|regar/, 'Riego'], [/barr|varr/, 'Barrido'], [/baño|bano|palapa/, 'Lavado de áreas comunes'],
    [/cloro/, 'Químicos'], [/limpi.*alberca|alberca.*limpi/, 'Retiro de hojas'], [/pint/, 'Pintura'], [/llave|tuber/, 'Plomería']];
  const validas = EV_SERV[servicio].tareas;
  return [...new Set(m.filter(([re]) => re.test(t)).map(([, v]) => v))].filter(v => validas.includes(v));
}
/* Huella visual (dHash 64 bits) para detectar fotos reenviadas con otro nombre. */
async function evHuella(blob) {
  const b = await createImageBitmap(blob);
  const cv = document.createElement('canvas'); cv.width = 9; cv.height = 8;
  const cx = cv.getContext('2d'); cx.drawImage(b, 0, 0, 9, 8); b.close?.();
  const px = cx.getImageData(0, 0, 9, 8).data, g = i => px[i * 4] * .3 + px[i * 4 + 1] * .59 + px[i * 4 + 2] * .11;
  const bits = [];
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits.push(g(y * 9 + x) > g(y * 9 + x + 1) ? 1 : 0);
  return bits;
}
const evDistancia = (a, b) => a.reduce((s, v, i) => s + (v !== b[i]), 0);
function evUnirChat(a, b) { if (!a) return b; return { adj: { ...a.adj, ...b.adj }, textos: a.textos.concat(b.textos) }; }

/* Fecha: nombre del archivo (WhatsApp) → EXIF → chat → fecha del archivo. */
function evFechaNombre(n) {
  let m = n.match(/(20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])[_-]([01]\d|2[0-3])([0-5]\d)([0-5]\d)/);
  if (m) return { fecha: `${m[1]}-${m[2]}-${m[3]}`, ts: `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}` };
  m = n.match(/(20\d{2})[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])(?![0-9])/);
  if (!m) return null;
  const fecha = `${m[1]}-${m[2]}-${m[3]}`;
  if (/-WA\d+/i.test(n)) return { fecha, ts: null };
  const h = n.slice(m.index + m[0].length).match(/^\D{1,8}?([01]?\d|2[0-3])[.:_-]([0-5]\d)(?:[.:_-]([0-5]\d))?\s*([ap])?/i);
  if (!h) return { fecha, ts: null };
  let hh = +h[1]; if (h[4] && /p/i.test(h[4]) && hh < 12) hh += 12; if (h[4] && /a/i.test(h[4]) && hh === 12) hh = 0;
  return { fecha, ts: `${fecha}T${evPad(hh)}:${h[2]}:${h[3] || '00'}` };
}
function evFechaMod(ms) {
  const d = new Date(ms || Date.now());
  const f = d.toLocaleDateString('sv-SE', { timeZone: 'America/Mexico_City' });
  const t = d.toLocaleTimeString('sv-SE', { timeZone: 'America/Mexico_City', hour12: false });
  return { fecha: f, ts: `${f}T${t}` };
}
async function evFechaExif(blob) {
  try {
    if (!/jpe?g/i.test(blob.type || 'image/jpeg')) return null;
    const b = new DataView(await blob.slice(0, 131072).arrayBuffer());
    if (b.getUint16(0) !== 0xFFD8) return null;
    let o = 2;
    while (o + 4 < b.byteLength) {
      const mk = b.getUint16(o), len = b.getUint16(o + 2);
      if (mk === 0xFFE1 && b.getUint32(o + 4) === 0x45786966) {
        const t = o + 10, le = b.getUint16(t) === 0x4949;
        const u16 = p => b.getUint16(p, le), u32 = p => b.getUint32(p, le);
        const leer = (ifd, tag) => { const n = u16(t + ifd); for (let i = 0; i < n; i++) { const e = t + ifd + 2 + i * 12; if (u16(e) === tag) return e; } return null; };
        const ex = leer(u32(t + 4), 0x8769); if (!ex) return null;
        const e = leer(u32(ex + 8), 0x9003) ?? leer(u32(t + 4), 0x0132); if (!e) return null;
        const p = t + u32(e + 8); let s = '';
        for (let i = 0; i < 19; i++) s += String.fromCharCode(b.getUint8(p + i));
        const m = s.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/);
        return m && +m[1] > 2000 ? { fecha: `${m[1]}-${m[2]}-${m[3]}`, ts: `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}` } : null;
      }
      if ((mk & 0xFF00) !== 0xFF00) break;
      o += 2 + len;
    }
  } catch (e) { /* sin EXIF */ }
  return null;
}

/* Optimiza: foto completa ≤1600 px / ≤650 KB y miniatura 560 px. */
async function evComprimir(blob) {
  let img, cerrar = () => {};
  try { img = await createImageBitmap(blob, { imageOrientation: 'from-image' }); cerrar = () => img.close?.(); }
  catch (e) {
    const u = URL.createObjectURL(blob);
    try { img = new Image(); img.src = u; await img.decode(); } finally { URL.revokeObjectURL(u); }
  }
  try {
    const w = img.width, h = img.height;
    if (!w || !h) throw new Error('imagen vacía');
    const pintar = (max, calidades, limite) => (async () => {
      const k = Math.min(1, max / Math.max(w, h));
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(w * k)); cv.height = Math.max(1, Math.round(h * k));
      const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
      cx.imageSmoothingQuality = 'high'; cx.drawImage(img, 0, 0, cv.width, cv.height);
      let ult = null;
      for (const q of calidades) {
        ult = await new Promise(r => cv.toBlob(r, 'image/jpeg', q));
        if (ult && ult.size <= limite) return { b: ult, w: cv.width, h: cv.height };
      }
      if (ult && ult.size <= 700 * 1024) return { b: ult, w: cv.width, h: cv.height };
      throw new Error('demasiado pesada');
    })();
    const full = await pintar(1600, [.82, .74, .64, .52], 650 * 1024);
    const mini = await pintar(560, [.74, .6], 90 * 1024);
    return { full: full.b, mini: mini.b, ancho: full.w, alto: full.h };
  } finally { cerrar(); }
}

/* ================= Borrador (revisión antes de publicar) ================= */
function evAgrupar(fotos, chat) {
  const hoy = evHoy();
  const autoresDe = fs => [...new Set(fs.map(f => f.autor).filter(a => a && !/^echo\b/i.test(a)))];
  // "Antes y después" en la descripción: la primera foto del álbum es el antes y la última el después.
  const porRafaga = {};
  fotos.forEach(f => { if (f.rafaga) (porRafaga[f.rafaga] ||= []).push(f); });
  Object.values(porRafaga).forEach(fs => {
    if (fs.length < 2 || !/antes\s*y\s*desp/i.test(fs[0].desc)) return;
    fs.sort((a, b) => a.pos - b.pos); fs[0].etapa = 'antes'; fs[fs.length - 1].etapa = 'despues';
  });
  const grupos = {}, ultimo = {};
  const minutos = ts => ts ? (+ts.slice(11, 13)) * 60 + (+ts.slice(14, 16)) : null;
  [...fotos].sort((a, b) => String(a.ts || '').localeCompare(String(b.ts || ''))).forEach(f => {
    if (f.fecha > hoy) f.fecha = hoy;
    f.servicio = evServicioDe(f.desc);
    // Sin palabra clave clara, la foto sigue con lo que ese autor reportaba hace poco (p. ej. "así queda el antes y después" de la pintura).
    const clave = f.fecha + '|' + f.autor, prev = ultimo[clave], m = minutos(f.ts);
    if (f.servicio === 'jardineria' && !evEsJardin(f.desc) && prev && m != null && m - prev.m <= 90) f.servicio = prev.servicio;
    if (f.autor && m != null && (f.desc || !prev)) ultimo[clave] = { servicio: f.servicio, m };
    else if (prev && m != null) prev.m = m;
    (grupos[f.fecha + '|' + f.servicio] ||= []).push(f);
  });
  Object.entries(grupos).forEach(([clave, fs]) => {
    const [fecha, servicio] = clave.split('|');
    fs.sort((a, b) => String(a.ts || '').localeCompare(String(b.ts || '')));
    const descs = [...new Map(fs.filter(f => f.desc).map(f => [f.desc.toLowerCase(), { fecha, autor: f.autor, texto: f.desc, foto: true }])).values()]
      .filter(t => !/^(holis?|hola|buen[oa]s? d[ií]as?)?[\s,]*(ya\s+)?(estoy\s+)?en mi [aá]rea$/i.test(t.texto.replace(/^(holis?|hola)?\s*(buen[oa]?s?\s*d[ií]as?)?\s*/i, '').trim()));
    const textos = (chat?.textos || []).filter(t => t.fecha === fecha && t.texto.length > 3 && evServicioDe(t.texto) === servicio);
    const zonas = fs.map(f => evZonaDe(f.desc)).filter(Boolean);
    const zona = zonas.sort((a, b) => zonas.filter(z => z === b).length - zonas.filter(z => z === a).length)[0] || '';
    const tareas = evTareasDe(fs.map(f => f.desc).join(' '), servicio);
    const nota = [...new Set(descs.map(t => evPulir(t.texto)).filter(t => t.length > 12 && !/^(antes y despu[eé]s|limpio)\.?$/i.test(t)))].join(' ').slice(0, 1000);
    const existente = EV.grupos.find(g => g.fecha === fecha && g.servicio === servicio && !g.visitaId);
    if (existente) {
      existente.fotos.push(...fs); existente.chat = existente.chat.concat(descs, textos);
      if (!existente.equipo) existente.equipo = evNombres(autoresDe(existente.fotos));
      if (!existente.zona) existente.zona = zona;
      existente.tareas = [...new Set(existente.tareas.concat(tareas))].slice(0, 12);
      return;
    }
    EV.grupos.push({ id: evUid(), fecha, servicio, zona: zona || EV_ZONA_BASE[servicio], tareas, nota, equipo: evNombres(autoresDe(fs)), fotos: fs, chat: descs.concat(textos), sel: new Set() });
  });
  EV.grupos.sort((a, b) => b.fecha.localeCompare(a.fecha) || a.servicio.localeCompare(b.servicio));
}
/* Deja la nota presentable para residentes: mayúscula inicial y punto final. */
const EV_CORRIGE = [[/\bvarr/gi, 'barr'], [/\balverca\b/gi, 'alberca'], [/\bse sierra\b/gi, 'se cierra'], [/\boy\b/gi, 'hoy'], [/\bboy\b/gi, 'voy'],
  [/\bapintar\b/gi, 'a pintar'], [/\barias?\b/gi, m => /s$/i.test(m) ? 'áreas' : 'área'], [/\barea(s?)\b/gi, 'área$1'], [/\bberdes?\b/gi, 'verdes'], [/\babans[oó]\b/gi, 'avanzó'],
  [/\bsopletiando\b/gi, 'sopleteando'], [/\brastriyando\b/gi, 'rastrillando'], [/\bguejos\b/gi, 'juegos'], [/\bcoten\d?dores\b/gi, 'contenedores'], [/\bsequedad\b/gi, 'se quedó'],
  [/\bdecho\b/gi, 'de hecho'], [/\baser\b/gi, 'hacer'], [/\bdela\b/gi, 'de la'], [/\bdespues\b/gi, 'después'], [/\bBA\b/g, 'va'], [/\bcansando con la podado\b/gi, 'avanzando con la poda'],
  [/\bpinto\b/gi, 'pintó'], [/\bcorto\b/gi, 'cortó'], [/\bquedo\b/gi, 'quedó'], [/\bcambio\b/gi, 'cambió'], [/\btrasplantado\b/gi, 'trasplantando'], [/\bal rededor\b/gi, 'alrededor'],
  [/\bjardin\b/gi, 'jardín'], [/\bcesped\b/gi, 'césped'], [/\baqui\b/gi, 'aquí'], [/\bcomo\b(?= (quedó|estaba))/gi, 'cómo']];
function evPulir(t) { t = String(t || '').replace(/\s+/g, ' ').trim();
  t = t.replace(/^(holis?|hola)[\s,!]*(buen[oa]?s?\s+d[ií]as?)?[\s,!]*/i, '').replace(/^buen[oa]?s?\s+d[ií]as?[\s,!]*/i, '');
  EV_CORRIGE.forEach(([re, v]) => { t = t.replace(re, v); }); if (!t) return t; t = t.charAt(0).toUpperCase() + t.slice(1); return /[.!?]$/.test(t) ? t : t + '.'; }
function evNombres(a) { const n = a.map(x => x.replace(/^[~\s]+/, '').split(' ')[0]).filter(x => x && !/^\+?\d/.test(x)); return n.length < 2 ? (n[0] || '') : n.slice(0, -1).join(', ') + ' y ' + n[n.length - 1]; }

function evPintarBorrador() {
  const caja = $('evBorrador'); if (!caja) return;
  if (!EV.grupos.length) { caja.innerHTML = ''; return; }
  const total = EV.grupos.reduce((s, g) => s + g.fotos.length, 0);
  const max = evHoy();
  caja.innerHTML = `
    <div class="chead" style="margin:4px 2px 12px"><h2>Revisa antes de publicar</h2>
      <button class="btn gh sm" id="evMasFotos">＋ Agregar más fotos</button></div>
    ${EV.grupos.map(g => {
      const s = EV_SERV[g.servicio];
      const tareas = [...new Set([...s.tareas, ...g.tareas])];
      const chatTxt = g.chat.map(t => `${t.foto ? '📷 ' : ''}${t.autor}: ${t.texto}`).join('\n').slice(0, 900);
      return `
      <section class="ev-grupo" data-g="${g.id}">
        <div class="ev-ghead"><span class="dia">${esc(evDia(g.fecha))}</span>
          <span class="pill p-blue">${g.fotos.length} ${g.fotos.length === 1 ? 'foto' : 'fotos'}</span>
          <button class="btn gh sm" data-acc="descartar">Descartar</button></div>
        <div class="ev-gbody">
          <div class="grid g3">
            <div><label>Fecha de la jornada</label><input type="date" data-f="fecha" value="${g.fecha}" max="${max}"></div>
            <div><label>Servicio</label><select data-f="servicio">${Object.entries(EV_SERV).map(([k, v]) => `<option value="${k}" ${k === g.servicio ? 'selected' : ''}>${v.i} ${v.t}</option>`).join('')}</select></div>
            <div class="ev-zona"><label>Zona o área *</label><input data-f="zona" list="evZonas" value="${esc(g.zona)}" placeholder="Ej. Áreas verdes generales" maxlength="80"></div>
          </div>
          <div class="grid g2"><div><label>Equipo</label><input data-f="equipo" value="${esc(g.equipo)}" placeholder="Ej. Juan y Ángel" maxlength="120"></div></div>
          <label>Trabajos realizados</label>
          <div class="ev-tareas">${tareas.map(t => `<button type="button" class="ev-tarea" data-tarea="${esc(t)}" aria-pressed="${g.tareas.includes(t)}">${esc(t)}</button>`).join('')}
            <input data-otra placeholder="＋ Otro trabajo…" maxlength="40" style="width:auto;flex:1;min-width:150px;padding:7px 12px;border-radius:999px;font-size:.85rem"></div>
          <div style="margin-top:12px"><label>Nota para residentes (opcional)</label>
            <textarea data-f="nota" maxlength="1000" placeholder="Ej. Se podaron las palmeras del acceso y se retiró la hoja seca de los andadores.">${esc(g.nota)}</textarea>
            ${chatTxt ? `<div class="ev-chat"><b>💬 Lo que reportó el equipo ese día</b> · solo tú lo ves<p>${esc(chatTxt)}</p>
              <button class="btn gh sm" data-acc="usarchat">Usar como nota</button></div>` : ''}
          </div>
          <label style="margin-top:14px">Fotos · toca una para seleccionarla; usa la etiqueta para marcar <b>Antes</b> o <b>Después</b></label>
          <div class="ev-fotos">${g.fotos.map(f => `
            <div class="ev-ft ${g.sel.has(f.k) ? 'sel' : ''}" data-k="${f.k}">
              <img src="${f.url}" alt="${esc(f.desc || f.nombre)}" title="${esc(f.desc ? f.autor + ': ' + f.desc : f.nombre)}" data-acc="sel">
              <button class="et ${f.etapa || ''}" data-acc="etapa" title="Marcar antes / después">${f.etapa === 'antes' ? 'Antes' : f.etapa === 'despues' ? 'Después' : '＋ Etapa'}</button>
              <button class="x" data-acc="quitar" aria-label="Quitar foto">✕</button>
              ${f.ts ? `<span class="hora">${esc(String(f.ts).slice(11, 16))}</span>` : ''}
            </div>`).join('')}</div>
          ${g.sel.size ? `<div class="ev-selbar"><span>${g.sel.size} seleccionada${g.sel.size > 1 ? 's' : ''}</span>
            <button class="btn sm" data-acc="separar">Mover a otra zona</button>
            <button class="btn gh sm" data-acc="quitarsel">Quitar</button>
            <button class="btn gh sm" data-acc="nosel">Cancelar</button></div>` : ''}
        </div>
      </section>`;
    }).join('')}
    <div class="ev-pie" id="evPie">
      <div class="res"><b>${EV.grupos.length} ${EV.grupos.length === 1 ? 'jornada' : 'jornadas'} · ${total} fotos</b>Se verán en el portal en <i>Jardinería y avances</i>.</div>
      <label style="display:flex;align-items:center;gap:7px;margin:0;font-weight:600;color:var(--ink)"><input type="checkbox" id="evPublicar" checked style="width:18px;height:18px"> Publicar de inmediato</label>
      <button class="btn gh" id="evCancelar">Cancelar</button>
      <button class="btn ok" id="evEnviar">Publicar en el portal</button>
    </div>`;
  $('evMasFotos').onclick = () => { const i = document.createElement('input'); i.type = 'file'; i.multiple = true; i.accept = 'image/*,.zip'; i.onchange = () => evRecibir([...i.files]); i.click(); };
  $('evCancelar').onclick = () => { if (confirm('¿Descartar todas las fotos sin publicar?')) evLimpiar(); };
  $('evEnviar').onclick = evEnviar;
  caja.querySelectorAll('.ev-grupo').forEach(sec => {
    const g = EV.grupos.find(x => x.id === sec.dataset.g);
    sec.querySelectorAll('[data-f]').forEach(inp => {
      inp.addEventListener('input', () => {
        g[inp.dataset.f] = inp.value;
        if (inp.dataset.f === 'zona') sec.querySelector('.ev-zona').classList.remove('ev-campo-err');
      });
      if (inp.dataset.f === 'servicio' || inp.dataset.f === 'fecha') inp.addEventListener('change', () => { if (inp.dataset.f === 'fecha' && (!inp.value || inp.value > max)) { inp.value = g.fecha = max; } evPintarBorrador(); });
    });
    sec.querySelectorAll('[data-tarea]').forEach(b => b.onclick = () => {
      const t = b.dataset.tarea, on = !g.tareas.includes(t);
      g.tareas = on ? g.tareas.concat(t).slice(0, 12) : g.tareas.filter(x => x !== t);
      b.setAttribute('aria-pressed', String(g.tareas.includes(t)));
    });
    const otra = sec.querySelector('[data-otra]');
    otra.addEventListener('keydown', e => {
      if (e.key !== 'Enter') return; e.preventDefault();
      const t = otra.value.trim(); if (t.length < 2) return;
      if (!g.tareas.includes(t)) g.tareas.push(t); evPintarBorrador();
      document.querySelector(`[data-g="${g.id}"] [data-otra]`)?.focus();
    });
    sec.addEventListener('click', e => {
      const a = e.target.closest('[data-acc]'); if (!a) return;
      const tile = a.closest('.ev-ft'), f = tile && g.fotos.find(x => x.k === tile.dataset.k);
      switch (a.dataset.acc) {
        case 'descartar': if (confirm(`¿Descartar la jornada del ${evDia(g.fecha)}?`)) { g.fotos.forEach(x => URL.revokeObjectURL(x.url)); EV.grupos = EV.grupos.filter(x => x !== g); evPintarCarga(); evPintarBorrador(); } return;
        case 'usarchat': { const fuente = g.chat.some(t => t.foto) ? g.chat.filter(t => t.foto) : g.chat;
          g.nota = [...new Set(fuente.map(t => evPulir(t.texto)).filter(t => !/^(antes y despu[eé]s|limpio)\.?$/i.test(t)))].join('\n').slice(0, 1000); evPintarBorrador(); return; }
        case 'sel': g.sel.has(f.k) ? g.sel.delete(f.k) : g.sel.add(f.k); break;
        case 'etapa': f.etapa = f.etapa === null ? 'antes' : f.etapa === 'antes' ? 'despues' : null; break;
        case 'quitar': URL.revokeObjectURL(f.url); g.fotos = g.fotos.filter(x => x !== f); g.sel.delete(f.k); break;
        case 'quitarsel': g.fotos.filter(x => g.sel.has(x.k)).forEach(x => URL.revokeObjectURL(x.url)); g.fotos = g.fotos.filter(x => !g.sel.has(x.k)); g.sel.clear(); break;
        case 'nosel': g.sel.clear(); break;
        case 'separar': {
          const mov = g.fotos.filter(x => g.sel.has(x.k));
          g.fotos = g.fotos.filter(x => !g.sel.has(x.k)); g.sel.clear();
          const nuevo = { id: evUid(), fecha: g.fecha, servicio: g.servicio, zona: '', tareas: [], nota: '', equipo: g.equipo, fotos: mov, chat: [], sel: new Set() };
          EV.grupos.splice(EV.grupos.indexOf(g) + 1, 0, nuevo);
          evPintarBorrador();
          setTimeout(() => document.querySelector(`[data-g="${nuevo.id}"] [data-f="zona"]`)?.focus(), 50);
          toast('Se creó otra jornada para esas fotos. Escribe su zona.');
          return;
        }
      }
      if (!g.fotos.length) EV.grupos = EV.grupos.filter(x => x !== g);
      const y = window.scrollY; evPintarCarga(); evPintarBorrador(); window.scrollTo(0, y);
    });
  });
}

function evLimpiar() {
  EV.grupos.forEach(g => g.fotos.forEach(f => URL.revokeObjectURL(f.url)));
  EV.grupos = []; EV.fallidas = null;
  evPintarCarga(); evPintarBorrador();
}

/* ================= Publicación ================= */
async function evSubirArchivo(ruta, blob) {
  for (let intento = 0; intento < 3; intento++) {
    try {
      const r = await fetch(`${SB}/storage/v1/object/evidencias/${ruta}`, {
        method: 'POST', body: blob,
        headers: { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'image/jpeg', 'x-upsert': 'false', 'cache-control': 'max-age=31536000' }
      });
      if (r.ok) return true;
      const t = await r.text().catch(() => '');
      if (/duplicate|already exists/i.test(t)) return true;
      if (r.status === 403 || r.status === 401) return false;
    } catch (e) { /* reintenta */ }
    await evEspera(700 * (intento + 1));
  }
  return false;
}

async function evEnviar() {
  if (EV.subiendo) return;
  const sinZona = EV.grupos.filter(g => g.zona.trim().length < 2);
  if (sinZona.length) {
    sinZona.forEach(g => document.querySelector(`[data-g="${g.id}"] .ev-zona`)?.classList.add('ev-campo-err'));
    document.querySelector(`[data-g="${sinZona[0].id}"] [data-f="zona"]`)?.focus();
    toast('Escribe la zona de cada jornada para que el residente sepa dónde se trabajó.', 'err'); return;
  }
  const grandes = EV.grupos.filter(g => g.fotos.length > 80);
  if (grandes.length) { toast('Máximo 80 fotos por jornada. Usa "Mover a otra zona" para dividirla.', 'err'); return; }
  const publicar = $('evPublicar').checked, cond = condominioActivo;
  EV.subiendo = true;
  const pie = $('evPie');
  pie.innerHTML = `<div class="res" style="flex:1"><b id="evEstado">Preparando…</b>
    <div class="bar" style="margin-top:8px;height:10px"><i id="evBarra" style="width:0%;background:var(--ok);transition:width .25s"></i></div>
    <small style="display:block;margin-top:5px">No cierres esta pestaña mientras se suben las fotos.</small></div>`;
  document.querySelectorAll('#evBorrador input, #evBorrador button, #evBorrador select, #evBorrador textarea').forEach(x => x.disabled = true);
  const total = EV.grupos.reduce((s, g) => s + g.fotos.length, 0);
  let hechas = 0, fallidas = 0;
  const avanzar = () => { $('evBarra').style.width = Math.round(100 * hechas / total) + '%'; $('evEstado').textContent = `Subiendo foto ${Math.min(hechas + 1, total)} de ${total}…`; };
  try {
    for (const g of [...EV.grupos]) {
      if (cond !== condominioActivo) throw new Error('Cambiaste de condominio durante la carga.');
      if (!g.visitaId) {
        const r = await rpc('pg_operaciones_evidencias', { ...C, p_condominio: cond.id, p_cambio: {
          accion: 'crear', fecha: g.fecha, servicio: g.servicio, zona: g.zona.trim(), tareas: g.tareas, nota: g.nota.trim(), equipo: g.equipo.trim(),
          fotos: g.fotos.map(f => ({ etapa: f.etapa, tomada_at: f.ts ? f.ts + '-06:00' : null, ancho: f.ancho, alto: f.alto }))
        } });
        if (!r?.ok) throw new Error(r?.error || 'No se pudo crear la jornada.');
        g.visitaId = r.id; g.fotos.forEach((f, i) => { f.ruta = r.rutas[i]; });
      }
      const pendientes = g.fotos.filter(f => !f.subida);
      hechas += g.fotos.length - pendientes.length; avanzar();
      let cursor = 0;
      const trabajador = async () => {
        while (cursor < pendientes.length) {
          const f = pendientes[cursor++];
          const ok = await evSubirArchivo(f.ruta + '_t.jpg', f.mini) && await evSubirArchivo(f.ruta + '.jpg', f.full);
          if (ok) f.subida = true; else fallidas++;
          hechas++; avanzar();
        }
      };
      await Promise.all([trabajador(), trabajador(), trabajador(), trabajador()]);
      const faltan = g.fotos.some(f => !f.subida);
      const c = await rpc('pg_operaciones_evidencias', { ...C, p_condominio: cond.id, p_cambio: { accion: 'confirmar', id: g.visitaId, publicar, final: !faltan } });
      if (!c?.ok) throw new Error(c?.error || 'No se pudo confirmar la jornada.');
      if (!faltan) { g.fotos.forEach(f => URL.revokeObjectURL(f.url)); EV.grupos = EV.grupos.filter(x => x !== g); }
    }
    EV.subiendo = false;
    if (fallidas) {
      toast(`${fallidas} fotos no se pudieron subir. Revisa tu conexión y vuelve a tocar Publicar.`, 'err');
      evPintarBorrador();
    } else {
      toast(publicar ? `¡Listo! ${total} fotos ya están en el portal de residentes.` : `${total} fotos guardadas sin publicar.`, 'good');
    }
    await vEvidencias();
  } catch (e) {
    EV.subiendo = false;
    toast(e.message || 'Error al subir. Vuelve a intentarlo.', 'err');
    evPintarBorrador();
  }
}

/* ================= Listado de jornadas ================= */
function evPintarLista() {
  const caja = $('evLista'); if (!caja || !EV.datos) return;
  let vis = EV.datos.visitas || [];
  if (EV.filtro === 'pub') vis = vis.filter(v => v.publicado);
  if (EV.filtro === 'borr') vis = vis.filter(v => !v.publicado);
  if (!vis.length) { caja.innerHTML = `<div class="empty"><div class="e">🌱</div><div class="t">${EV.filtro === 'borr' ? 'No hay jornadas sin publicar' : 'Aún no hay jornadas'}</div><div style="margin-top:4px">Sube las fotos del equipo y aparecerán aquí.</div></div>`; return; }
  caja.innerHTML = vis.map(v => {
    const visibles = v.fotos.filter(f => f.estado === 'lista'), s = EV_SERV[v.servicio] || EV_SERV.jardineria;
    const muestra = visibles.slice(0, 6);
    return `<div class="item" style="${v.publicado ? '' : 'background:#FCFCFD'}">
      <div class="ev-vis">
        <div class="mini">${muestra.map((f, i) => i === 5 && visibles.length > 6 ? `<span>+${visibles.length - 5}</span>` : `<img src="${evMini(f.ruta)}" alt="" loading="lazy">`).join('') || '<span>—</span>'}</div>
        <div class="info">
          <div class="ihead"><span class="iname">${esc(v.zona)}</span>
            <span class="pill ${v.publicado ? 'p-ok' : 'p-amb'}">${v.publicado ? 'En el portal' : 'Sin publicar'}</span></div>
          <p class="sub" style="text-transform:none">${s.i} ${s.t} · ${esc(evDia(v.fecha))} · ${visibles.length} fotos${v.equipo ? ' · ' + esc(v.equipo) : ''}</p>
          ${(v.tareas || []).length ? `<div class="ev-chips">${v.tareas.map(t => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
          ${v.nota ? `<p style="font-size:.85rem;margin:8px 0 0;color:#485061">${esc(v.nota)}</p>` : ''}
          <div class="acts">
            <button class="btn gh sm" data-ed="${v.id}">Editar</button>
            <button class="btn ${v.publicado ? 'gh' : 'ok'} sm" data-pub="${v.id}" data-a="${v.publicado ? 0 : 1}" ${!v.publicado && !visibles.length ? 'disabled' : ''}>${v.publicado ? 'Quitar del portal' : 'Publicar'}</button>
            <button class="btn gh sm" data-del="${v.id}" style="color:var(--warn)">Eliminar</button>
          </div>
        </div>
      </div></div>`;
  }).join('');
  caja.querySelectorAll('[data-pub]').forEach(b => b.onclick = () => evAccion({ accion: 'publicar', id: Number(b.dataset.pub), publicado: b.dataset.a === '1' }, b.dataset.a === '1' ? 'Publicado en el portal' : 'Se quitó del portal'));
  caja.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { if (confirm('¿Eliminar esta jornada? Los residentes dejarán de verla.')) evAccion({ accion: 'eliminar', id: Number(b.dataset.del) }, 'Jornada eliminada'); });
  caja.querySelectorAll('[data-ed]').forEach(b => b.onclick = () => evEditar(Number(b.dataset.ed)));
}

async function evAccion(cambio, ok) {
  const r = await rpc('pg_operaciones_evidencias', { ...C, p_condominio: condominioActivo.id, p_cambio: cambio });
  if (!r?.ok) { toast(r?.error || 'No se pudo guardar.', 'err'); return null; }
  EV.datos = r; toast(ok, 'good'); evPintarLista(); return r;
}

function evEditar(id) {
  const v = (EV.datos.visitas || []).find(x => x.id === id); if (!v) return;
  const s = EV_SERV[v.servicio] || EV_SERV.jardineria;
  let tareas = [...(v.tareas || [])];
  const todas = [...new Set([...s.tareas, ...tareas])];
  sheet(`<h3 style="margin-bottom:12px">Editar jornada</h3>
    <div class="grid g2">
      <div><label>Fecha</label><input type="date" id="evEF" value="${v.fecha}" max="${evHoy()}"></div>
      <div><label>Servicio</label><select id="evES">${Object.entries(EV_SERV).map(([k, x]) => `<option value="${k}" ${k === v.servicio ? 'selected' : ''}>${x.i} ${x.t}</option>`).join('')}</select></div>
    </div>
    <div style="margin-top:10px"><label>Zona o área</label><input id="evEZ" list="evZonas" value="${esc(v.zona)}" maxlength="80"></div>
    <div style="margin-top:10px"><label>Equipo</label><input id="evEE" value="${esc(v.equipo || '')}" maxlength="120"></div>
    <div style="margin-top:10px"><label>Trabajos realizados</label><div class="ev-tareas" id="evET">${todas.map(t => `<button type="button" class="ev-tarea" data-tarea="${esc(t)}" aria-pressed="${tareas.includes(t)}">${esc(t)}</button>`).join('')}</div></div>
    <div style="margin-top:10px"><label>Nota para residentes</label><textarea id="evEN" maxlength="1000">${esc(v.nota || '')}</textarea></div>
    <label style="margin-top:12px">Fotos · etiqueta Antes/Después o toca 👁 para ocultar una foto</label>
    <div class="ev-fotos" id="evEFotos">${v.fotos.map(f => `
      <div class="ev-ft ${f.estado === 'oculta' ? 'oculta' : ''}" data-id="${f.id}">
        <img src="${evMini(f.ruta)}" alt="" loading="lazy">
        <button class="et ${f.etapa || ''}" data-acc="etapa">${f.etapa === 'antes' ? 'Antes' : f.etapa === 'despues' ? 'Después' : '＋ Etapa'}</button>
        <button class="x" data-acc="ver" title="${f.estado === 'oculta' ? 'Mostrar' : 'Ocultar'}">${f.estado === 'oculta' ? '↺' : '👁'}</button>
      </div>`).join('')}</div>
    <div class="acts" style="margin-top:16px"><button class="btn gh" id="evEX">Cerrar</button><button class="btn" id="evEG" style="flex:1">Guardar cambios</button></div>`);
  $('evET').querySelectorAll('[data-tarea]').forEach(b => b.onclick = () => { const t = b.dataset.tarea; tareas = tareas.includes(t) ? tareas.filter(x => x !== t) : tareas.concat(t); b.setAttribute('aria-pressed', String(tareas.includes(t))); });
  $('evEX').onclick = cerrarSheet;
  $('evEFotos').addEventListener('click', async e => {
    const a = e.target.closest('[data-acc]'); if (!a) return;
    const tile = a.closest('.ev-ft'), f = v.fotos.find(x => String(x.id) === tile.dataset.id);
    a.disabled = true;
    const cambio = a.dataset.acc === 'etapa'
      ? { accion: 'etapa_foto', foto: f.id, etapa: f.etapa === null ? 'antes' : f.etapa === 'antes' ? 'despues' : '' }
      : { accion: f.estado === 'oculta' ? 'mostrar_foto' : 'ocultar_foto', foto: f.id };
    const r = await evAccion(cambio, 'Foto actualizada');
    a.disabled = false;
    if (r) { const nv = r.visitas.find(x => x.id === id); if (nv) { Object.assign(v, nv); evEditar(id); } }
  });
  $('evEG').onclick = async () => {
    const b = $('evEG'); b.disabled = true; b.innerHTML = '<span class="sp"></span>';
    const r = await evAccion({ accion: 'editar', id, fecha: $('evEF').value, servicio: $('evES').value, zona: $('evEZ').value.trim(), equipo: $('evEE').value.trim(), nota: $('evEN').value.trim(), tareas }, 'Jornada actualizada');
    if (r) cerrarSheet(); else { b.disabled = false; b.textContent = 'Guardar cambios'; }
  };
}
