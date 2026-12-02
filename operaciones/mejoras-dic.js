'use strict';
/* Mejoras dic 2026:
   - Tablero de cuotas (mapa de calor edificio × mes) para M60 y M80
   - Conciliación por edificio M80 (esperado vs. cargado vs. cobrado)
   - Representantes de manzana/edificio (M60): altas, bajas, contraseñas
   - Subida de archivos simplificada (arrastrar, categoría, edificio, subida automática)
   - Edición de convenios M60 con motivo y bitácora */

const CATEGORIAS_ARCHIVO={acta:'Acta / minuta',comprobante:'Comprobante',foto:'Foto',cotizacion:'Cotización',reglamento:'Reglamento',comunicado:'Comunicado',padron:'Padrón',otro:'Otro'};

(function registrarVistas(){
  const i=VISTAS_M60.findIndex(v=>v.k==='resumen-local');
  VISTAS_M60.splice(i+1,0,{k:'tablero-m60',t:'Tablero de cuotas',i:'🟩'});
  VISTAS_M60.push({g:'Comunidad'},{k:'representantes-m60',t:'Representantes',i:'🧑‍💼'},{k:'documentos',t:'Subir archivos',i:'📎'});
  const j=MENU.findIndex(v=>v.k==='inicio');
  MENU.splice(j+1,0,{k:'tablero-m80',t:'Tablero de cuotas',i:'🟩'},{k:'conciliacion-m80',t:'Conciliación por edificio',i:'⚖️'});
  const k=MENU.findIndex(v=>v.g==='Comunidad');
  MENU.splice(k+1,0,{k:'documentos',t:'Subir archivos',i:'📎'});
})();

const renderBase=render;
// eslint-disable-next-line no-global-assign
render=async function(){
  const extra={'tablero-m60':vTableroM60,'tablero-m80':vTableroM80,'conciliacion-m80':vConciliacionM80,
    'representantes-m60':vRepresentantesM60,'documentos':vDocumentos}[V];
  if(!extra)return renderBase();
  const condominio=condominioActivo,vista=V;
  loading();
  try{await extra();pintarBadges();}
  catch(e){
    if(condominio!==condominioActivo||vista!==V)return;
    $('vista').innerHTML=`<div class="empty"><div class="e">⚠️</div><div class="t">No se pudo cargar esta sección</div>
      <div style="margin-top:12px;font-size:.8rem;color:var(--warn)">${esc(e&&e.message?e.message:e)}</div>
      <button class="btn gh" style="margin-top:12px" onclick="render()">Reintentar</button></div>`;
  }
};

/* ---------- utilidades de tablero ---------- */
const colorPct=p=>p==null?'#F2F4F8':p>=85?'#1B7A3D':p>=70?'#4E9E66':p>=50?'#D9A520':p>=30?'#E07B39':'#C0392B';
const textoPct=p=>p==null?'#94A0B0':p>=50&&p<70?'#0C1320':'#fff';
function estiloTablero(){
  if($('estiloTablero'))return;
  const s=document.createElement('style');s.id='estiloTablero';
  s.textContent=`.hm{overflow:auto;margin-top:12px}.hm table{border-collapse:separate;border-spacing:3px;font-size:.78rem;width:100%}
  .hm th{font-weight:700;color:var(--muted);padding:4px;text-align:center;white-space:nowrap}.hm th.e{text-align:left;color:var(--ink)}
  .hm td{border-radius:7px;text-align:center;font-weight:800;padding:8px 4px;min-width:42px;cursor:default}
  .hm td.click{cursor:pointer}.hm td.click:hover{outline:2px solid var(--ink)}
  .hm-ley{display:flex;gap:10px;flex-wrap:wrap;font-size:.75rem;color:var(--muted);margin-top:10px}.hm-ley i{display:inline-block;width:14px;height:14px;border-radius:4px;vertical-align:-2px;margin-right:4px}
  .alerta{border-left:4px solid var(--amber)}.alerta-roja{border-left:4px solid var(--warn)}
  .drop-op{border:2px dashed #9DB4F0;background:#F5F8FF;border-radius:16px;padding:26px 16px;text-align:center;cursor:pointer;margin-top:12px}
  .drop-op.on{background:#E6EDFF;border-color:var(--blue)}.drop-op b{display:block;font-size:1.02rem;margin-top:4px}
  .chips-op{display:flex;flex-wrap:wrap;gap:7px;margin-top:6px}.chip-op{border:1px solid var(--mid);background:#fff;border-radius:999px;padding:7px 12px;font:inherit;font-size:.83rem;font-weight:600;cursor:pointer}
  .chip-op.on{background:var(--ink);color:#fff;border-color:var(--ink)}
  .cola-op div{display:flex;gap:9px;padding:8px 0;border-bottom:1px solid var(--silver);font-size:.85rem}.cola-op span.n{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}`;
  document.head.append(s);
}
function leyendaTablero(){return `<div class="hm-ley">${[[90,'85% o más'],[75,'70–84%'],[60,'50–69%'],[40,'30–49%'],[10,'Menos de 30%'],[null,'Sin datos / por venir']].map(([p,t])=>`<span><i style="background:${colorPct(p)}"></i>${t}</span>`).join('')}</div>`;}
function celda(p,titulo,datos){return `<td style="background:${colorPct(p)};color:${textoPct(p)}" title="${esc(titulo)}" ${datos||''}>${p==null?'·':p+'%'}</td>`;}
const mesActualCancun=()=>Number(new Date().toLocaleDateString('en-US',{timeZone:'America/Cancun',month:'numeric'}));
const anioActualCancun=()=>Number(new Date().toLocaleDateString('en-US',{timeZone:'America/Cancun',year:'numeric'}));

/* ---------- TABLERO M60 ---------- */
const tableroM60={anio:anioActualCancun()};
async function vTableroM60(){
  estiloTablero();
  const condominio=condominioActivo,anio=tableroM60.anio;
  const [d,conv]=await Promise.all([rpc('pg_operaciones_panel_m60',{...C,p_condominio:condominio.id,p_anio:anio}),
    rpc('pg_operaciones_convenios_m60',{...C,p_condominio:condominio.id})]);
  if(!d.ok)throw new Error(d.error);
  if(condominio!==condominioActivo||V!=='tablero-m60')return;
  const units=d.unidades||[],eds=edificiosM60(units);
  const ultimo=anio<anioActualCancun()?12:anio>anioActualCancun()?0:mesActualCancun();
  const mes=Math.max(1,ultimo);
  const pagadoMes=(u,m)=>u.pagos?.[String(m)];
  const pm=(g,m)=>m>ultimo?null:porcentajeM60(g.filter(u=>pagadoMes(u,m)).length,g.length);
  const echoMes=units.filter(u=>pagadoMes(u,mes)?.destino==='Nueva administración').length;
  const caduMes=units.filter(u=>pagadoMes(u,mes)?.destino==='CADU').length;
  const desdeEcho=[10,11,12].filter(m=>anio===2026&&m<=ultimo);
  const sinRegistroEcho=anio===2026?units.filter(u=>desdeEcho.length&&desdeEcho.every(m=>!pagadoMes(u,m))):[];
  const filas=eds.map(e=>{const g=units.filter(u=>u.edificio===e);return {e,g,ps:Array.from({length:12},(_,i)=>pm(g,i+1)),actual:pm(g,mes)};});
  const ordenados=filas.filter(f=>f.actual!=null).sort((a,b)=>a.actual-b.actual);
  const pctMes=porcentajeM60(echoMes+caduMes,units.length);
  const activos=(conv.convenios||[]).filter(c=>c.estado==='activo');
  $('vista').innerHTML=`<div class="card"><div class="chead"><div style="flex:1"><h2>Tablero de cuotas · Manzanas 60 y 61</h2>
    <p class="sub">Porcentaje de departamentos con mensualidad registrada, por edificio y mes. Toca un cuadro para ver el detalle.</p></div>
    <select id="tabM60Anio" aria-label="Año">${[2024,2025,2026,2027].map(y=>`<option ${y===anio?'selected':''}>${y}</option>`).join('')}</select></div></div>
    <div class="kpis m60-kpis">
      ${kpiPanel('Al corriente · '+MES[mes],pctMes+'%')}
      ${kpiPanel('Cobrado por Echo · '+MES[mes],money(echoMes*500))}
      ${kpiPanel('Marcado a CADU · '+MES[mes],money(caduMes*500))}
      ${kpiPanel('Por verificar · '+MES[mes],units.length-echoMes-caduMes)}
      ${kpiPanel('Convenios activos',activos.length+' · '+money(activos.reduce((n,c)=>n+Number(c.monto_acordado),0)))}
    </div>
    ${sinRegistroEcho.length?`<div class="card alerta-roja"><h3>${sinRegistroEcho.length} departamentos sin ningún pago desde que entró Echo (oct–${MES[Math.min(ultimo,12)].slice(0,3)})</h3>
      <p class="sub">Prioridad para llamada o convenio. Edificios con más casos: ${Object.entries(sinRegistroEcho.reduce((a,u)=>(a[u.edificio]=(a[u.edificio]||0)+1,a),{})).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([e,n])=>`<b>${esc(e)}</b> (${n})`).join(', ')}.</p>
      <div class="acts"><button class="btn sm" id="tabVerSeg">Abrir seguimiento</button><button class="btn gh sm" id="tabDescargar">Descargar lista (CSV)</button></div></div>`:''}
    <div class="card"><h3>Edificio × mes · ${anio}</h3>
      <div class="hm"><table><thead><tr><th class="e">Edificio</th>${MES.slice(1).map(m=>`<th>${esc(m.slice(0,3))}</th>`).join('')}</tr></thead><tbody>
      ${filas.map(f=>`<tr><th class="e">${esc(f.e)} <small style="color:var(--muted);font-weight:500">${f.g.length}</small></th>${f.ps.map((p,i)=>celda(p,`${f.e} · ${MES[i+1]}: ${p==null?'por venir':p+'%'}`,p==null?'':`class="click" data-ed="${esc(f.e)}" data-mes="${i+1}"`)).join('')}</tr>`).join('')}
      <tr><th class="e">Total</th>${Array.from({length:12},(_,i)=>celda(pm(units,i+1),'Total '+MES[i+1])).join('')}</tr>
      </tbody></table></div>${leyendaTablero()}
      <p class="sub" style="margin-top:8px">Incluye pagos marcados a CADU (Excel de la administración anterior) y pagos a Echo. Un cuadro bajo no siempre es deuda: puede ser pago no conciliado.</p></div>
    ${ordenados.length?`<div class="card"><h3>Edificios que necesitan atención · ${MES[mes]}</h3>
      ${ordenados.slice(0,6).map(f=>`<div class="m60-month-row"><div><b>${esc(f.e)}</b><small> · ${f.g.filter(u=>pagadoMes(u,mes)).length}/${f.g.length}</small></div><span>${f.actual}%</span><div class="m60-track"><span style="width:${f.actual}%;background:${colorPct(f.actual)}"></span></div></div>`).join('')}</div>`:''}`;
  $('tabM60Anio').onchange=()=>{tableroM60.anio=Number($('tabM60Anio').value);vTableroM60().catch(e=>toast(e.message,'err'));};
  $('vista').querySelectorAll('td[data-ed]').forEach(td=>td.onclick=()=>{filtroM60.anio=anio;filtroM60.mes=Number(td.dataset.mes);filtroM60.edificio=td.dataset.ed;filtroM60.estado='todos';ir('cobranza-m60');});
  if($('tabVerSeg'))$('tabVerSeg').onclick=()=>ir('seguimiento-m60');
  if($('tabDescargar'))$('tabDescargar').onclick=()=>descargarCsv(`M60_sin_pago_desde_octubre_${anio}.csv`,
    [['Edificio','Departamento','Titular','Clave CADU','Correo','WhatsApp'],...sinRegistroEcho.map(u=>[u.edificio,u.numero,u.nombre||'',u.clave_cadu||'',u.email||'',u.whatsapp||''])]);
}
function descargarCsv(nombre,filas){
  const csv='﻿'+filas.map(f=>f.map(c=>`"${String(c??'').replace(/"/g,'""')}"`).join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download=nombre;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
}

/* ---------- TABLERO M80 ---------- */
const tableroM80={anio:null};
const cuotaM80=(anio,mes)=>anio>2026||(anio===2026&&mes>=7)?515:500;
async function reporteM80(anio){
  const d=await rpc('pg_reporte_cobranza',{...C,p_anio:anio,p_mes:anio===CORTE.anio?CORTE.mes:12});
  if(!d||!d.ok)throw new Error('No se pudo leer el reporte de cobranza.');
  return d;
}
async function vTableroM80(){
  estiloTablero();
  const anio=tableroM80.anio||CORTE.anio,condominio=condominioActivo;
  const d=await reporteM80(anio);
  if(condominio!==condominioActivo||V!=='tablero-m80')return;
  const corte=anio<CORTE.anio?12:anio>CORTE.anio?0:CORTE.mes;
  const eds=(d.edificios||[]);
  const fila=e=>Array.from({length:12},(_,i)=>{const m=(e.meses||[])[i]||{};if(i+1>corte)return null;
    const esperado=Number(e.unidades)*cuotaM80(anio,i+1);return esperado?Math.min(100,Math.round(100*Number(m.cobrado||0)/esperado)):null;});
  const tot=Array.from({length:12},(_,i)=>{if(i+1>corte)return null;const esp=eds.reduce((n,e)=>n+Number(e.unidades)*cuotaM80(anio,i+1),0);
    const cob=eds.reduce((n,e)=>n+Number((e.meses||[])[i]?.cobrado||0),0);return esp?Math.round(100*cob/esp):null;});
  const mes=Math.max(1,corte),esperadoMes=eds.reduce((n,e)=>n+Number(e.unidades),0)*cuotaM80(anio,mes);
  const cobradoMes=eds.reduce((n,e)=>n+Number((e.meses||[])[mes-1]?.cobrado||0),0);
  const pendienteMes=eds.reduce((n,e)=>n+Number((e.meses||[])[mes-1]?.pendiente||0),0);
  const seg=(d.seguimiento||[]).map(r=>EchoReport.seguimiento(r,mes));
  const alta=seg.filter(r=>r.nivel==='alta').length;
  $('vista').innerHTML=`<div class="card"><div class="chead"><div style="flex:1"><h2>Tablero de cuotas · Manzana 80</h2>
    <p class="sub">% cobrado contra lo esperado (departamentos × cuota: $500 hasta junio 2026, $515 desde julio). Corte operativo: ${esc(MES[CORTE.mes])} ${CORTE.anio}.</p></div>
    <select id="tabM80Anio" aria-label="Año">${(d.anios||[anio]).map(y=>`<option ${y===anio?'selected':''}>${y}</option>`).join('')}</select></div></div>
    <div class="kpis m60-kpis">
      ${kpiPanel('Esperado · '+MES[mes],money(esperadoMes))}
      ${kpiPanel('Cobrado · '+MES[mes],money(cobradoMes))}
      ${kpiPanel('Cumplimiento · '+MES[mes],(esperadoMes?Math.round(100*cobradoMes/esperadoMes):0)+'%')}
      ${kpiPanel('Pendiente cargado · '+MES[mes],money(pendienteMes))}
      ${kpiPanel('Cuentas en prioridad alta',alta)}
    </div>
    <div class="card"><h3>Edificio × mes · ${anio}</h3>
      <div class="hm"><table><thead><tr><th class="e">Edificio</th>${MES.slice(1).map(m=>`<th>${esc(m.slice(0,3))}</th>`).join('')}</tr></thead><tbody>
      ${eds.map(e=>`<tr><th class="e">${esc(e.edificio)} <small style="color:var(--muted);font-weight:500">${e.unidades}</small></th>${fila(e).map((p,i)=>celda(p,`${e.edificio} · ${MES[i+1]}: cobrado ${money((e.meses||[])[i]?.cobrado)} de ${money(Number(e.unidades)*cuotaM80(anio,i+1))}`)).join('')}</tr>`).join('')}
      <tr><th class="e">Total</th>${tot.map((p,i)=>celda(p,'Total '+MES[i+1])).join('')}</tr></tbody></table></div>${leyendaTablero()}
      <p class="sub" style="margin-top:8px">Antes de julio 2026 la base solo trae los cargos que quedaron pendientes; los meses pagados con la administración anterior no aparecen como pago aquí. Revisa “Conciliación por edificio”.</p>
      <div class="acts"><button class="btn gh sm" id="irConciliacion">⚖️ Ver conciliación por edificio</button></div></div>`;
  $('tabM80Anio').onchange=()=>{tableroM80.anio=Number($('tabM80Anio').value);vTableroM80().catch(e=>toast(e.message,'err'));};
  $('irConciliacion').onclick=()=>ir('conciliacion-m80');
}

/* ---------- CONCILIACIÓN M80 ---------- */
const conciliacionM80={anio:null,desde:7};
async function vConciliacionM80(){
  estiloTablero();
  const anio=conciliacionM80.anio||CORTE.anio,condominio=condominioActivo;
  const d=await reporteM80(anio);
  if(condominio!==condominioActivo||V!=='conciliacion-m80')return;
  const corte=anio<CORTE.anio?12:CORTE.mes,desde=Math.min(conciliacionM80.desde,corte);
  const meses=Array.from({length:corte-desde+1},(_,i)=>desde+i);
  const filas=(d.edificios||[]).map(e=>{
    let esperado=0,cargado=0,cobrado=0,pendiente=0,sinCargo=0,parciales=0;
    for(const m of meses){const x=(e.meses||[])[m-1]||{},cuota=cuotaM80(anio,m);
      esperado+=Number(e.unidades)*cuota;cargado+=Number(x.facturado||0);cobrado+=Number(x.cobrado||0);pendiente+=Number(x.pendiente||0);
      sinCargo+=Number(x.sin_registro||0);
      const ideal=Number(x.cargos||0)*cuota;if(ideal&&Number(x.facturado||0)<ideal)parciales+=Math.round((ideal-Number(x.facturado||0))/cuota*10)/10;}
    const diferencia=esperado-cargado;
    const motivos=[];
    if(sinCargo)motivos.push(sinCargo+' mes(es)-depto sin cargo');
    if(parciales)motivos.push('cargos por debajo de la cuota');
    if(cobrado===0&&pendiente>0)motivos.push('0% cobrado: confirmar con el edificio');
    if(cobrado>=esperado&&esperado)motivos.push('100% cobrado: confirmar si un solo dueño paga todo');
    return {e:e.edificio,u:e.unidades,esperado,cargado,cobrado,pendiente,diferencia,motivos};
  });
  const T=k=>filas.reduce((n,f)=>n+f[k],0);
  const descuadre=filas.filter(f=>f.diferencia!==0||f.motivos.length);
  $('vista').innerHTML=`<div class="card"><h2>Conciliación por edificio · Manzana 80</h2>
    <p class="sub">Compara lo que <b>debería</b> haberse cargado (departamentos × cuota) contra lo que <b>está cargado</b> en el sistema, y separa cobrado de pendiente. Si “Esperado − Cargado” no es cero, la cuenta de ese edificio no va a cuadrar.</p>
    <div class="grid g3" style="margin-top:10px"><div><label for="concAnio">Año</label><select id="concAnio">${(d.anios||[anio]).map(y=>`<option ${y===anio?'selected':''}>${y}</option>`).join('')}</select></div>
    <div><label for="concDesde">Desde</label><select id="concDesde">${MES.slice(1).map((m,i)=>`<option value="${i+1}" ${i+1===desde?'selected':''}>${esc(m)}</option>`).join('')}</select></div>
    <div><label>Hasta</label><input value="${esc(MES[corte])} ${anio} (corte)" disabled></div></div></div>
    <div class="kpis m60-kpis">${kpiPanel('Esperado',money(T('esperado')))}${kpiPanel('Cargado en sistema',money(T('cargado')))}${kpiPanel('Diferencia',money(T('diferencia')))}${kpiPanel('Cobrado',money(T('cobrado')))}${kpiPanel('Pendiente',money(T('pendiente')))}</div>
    <div class="card ${descuadre.length?'alerta':''}"><h3>${descuadre.length} de ${filas.length} edificios con algo que revisar</h3>
      <p class="sub">Causas detectadas el 2 dic 2026: (1) 73 cargos de julio–agosto 2026 quedaron en $15 (solo la diferencia de la cuota nueva), así que el mes cuenta como “pagado” pero por $15; (2) A-403 y B1-301 no tienen ningún cargo; (3) cargos sueltos de $485, $30 y $10; (4) el resumen general suma pagos de la administración anterior que no existen como cargo por edificio. Propuesta de corrección en <code>operaciones/sql/20261202-propuesta-correccion-m80.sql</code> (no aplicada).</p>
      <div class="cond-tabla"><table><thead><tr><th>Edificio</th><th>Deptos.</th><th>Esperado</th><th>Cargado</th><th>Esperado − cargado</th><th>Cobrado</th><th>Pendiente</th><th>Revisar</th></tr></thead><tbody>
      ${filas.map(f=>`<tr><td><b>${esc(f.e)}</b></td><td>${f.u}</td><td>${money(f.esperado)}</td><td>${money(f.cargado)}</td><td style="color:${f.diferencia?'var(--warn)':'var(--ok)'};font-weight:700">${money(f.diferencia)}</td><td>${money(f.cobrado)}</td><td>${money(f.pendiente)}</td><td>${f.motivos.length?esc(f.motivos.join(' · ')):'<span class="pill p-ok">Cuadra</span>'}</td></tr>`).join('')}
      <tr><td><b>Total</b></td><td>${T('u')}</td><td><b>${money(T('esperado'))}</b></td><td><b>${money(T('cargado'))}</b></td><td><b>${money(T('diferencia'))}</b></td><td><b>${money(T('cobrado'))}</b></td><td><b>${money(T('pendiente'))}</b></td><td></td></tr>
      </tbody></table></div>
      <div class="acts"><button class="btn gh sm" id="concCsv">Descargar conciliación (CSV)</button></div></div>`;
  $('concAnio').onchange=()=>{conciliacionM80.anio=Number($('concAnio').value);vConciliacionM80().catch(e=>toast(e.message,'err'));};
  $('concDesde').onchange=()=>{conciliacionM80.desde=Number($('concDesde').value);vConciliacionM80().catch(e=>toast(e.message,'err'));};
  $('concCsv').onclick=()=>descargarCsv(`M80_conciliacion_${anio}_${desde}-${corte}.csv`,[['Edificio','Departamentos','Esperado','Cargado','Esperado - cargado','Cobrado','Pendiente','Revisar'],
    ...filas.map(f=>[f.e,f.u,f.esperado,f.cargado,f.diferencia,f.cobrado,f.pendiente,f.motivos.join(' · ')])]);
}

/* ---------- REPRESENTANTES M60 ---------- */
async function vRepresentantesM60(){
  const condominio=condominioActivo;
  const d=await rpc('pg_operaciones_representantes_m60',{...C,p_condominio:condominio.id});
  if(!d.ok)throw new Error(d.error);
  if(condominio!==condominioActivo||V!=='representantes-m60')return;
  pintarRepresentantes(condominio,d);
}
function pintarRepresentantes(condominio,d){
  const reps=d.representantes||[],eds=d.edificios||[];
  const cubiertos=new Set(reps.filter(r=>r.activo&&r.rol==='edificio').map(r=>r.alcance));
  const url=location.origin+'/representantes';
  $('vista').innerHTML=`<div class="card"><h2>Representantes de manzana y edificio</h2>
    <p class="sub">Cada presidente de edificio ve solo su edificio; el comité de manzana ve todos los edificios de su manzana. Ven el % de cuotas por edificio, avisos y reportes, y pueden subir archivos y reportar incidencias. El estado por departamento (con iniciales) solo se activa por representante y con referencia al acta de asamblea que lo autoriza. Al entrar por primera vez aceptan un compromiso de confidencialidad. Tras 5 intentos fallidos el acceso se bloquea 15 minutos.</p>
    <div class="copy" style="margin-top:12px;display:flex;gap:8px;align-items:center;background:var(--silver);padding:9px 11px;border-radius:10px"><code style="flex:1">${esc(url)}</code><button class="btn gh sm" id="copiarUrlRep">Copiar liga</button></div></div>
    <div class="kpis m60-kpis">${kpiPanel('Representantes activos',reps.filter(r=>r.activo).length)}${kpiPanel('Edificios con presidente',cubiertos.size+' / '+eds.length)}${kpiPanel('Han entrado alguna vez',reps.filter(r=>r.ultimo_acceso).length)}</div>
    <div class="card"><h3>Dar de alta</h3><form id="fRepNuevo" class="grid g2">
      <div><label for="repNombre">Nombre completo</label><input id="repNombre" maxlength="100" required></div>
      <div><label for="repTel">WhatsApp (opcional)</label><input id="repTel" maxlength="25" type="tel"></div>
      <div><label for="repRol">Tipo</label><select id="repRol"><option value="edificio">Presidente(a) de edificio</option><option value="manzana">Comité de manzana</option></select></div>
      <div><label for="repAlcance">Edificio / manzana</label><select id="repAlcance"></select></div>
      <div><label for="repUsuario">Usuario</label><input id="repUsuario" maxlength="44" placeholder="r60.nombre.apellido" required></div>
      <div class="acts"><button class="btn">Crear acceso</button></div></form><p class="sub" id="repEstado" role="status"></p></div>
    <div class="card"><h3>Accesos</h3>${reps.length?`<div class="cond-tabla"><table><thead><tr><th>Nombre</th><th>Usuario</th><th>Alcance</th><th>Último acceso</th><th>Ve</th><th>Estado</th><th></th></tr></thead><tbody>
      ${reps.map(r=>`<tr><td>${esc(r.nombre)}${r.telefono?`<br><small>${esc(r.telefono)}</small>`:''}</td><td><code>${esc(r.usuario)}</code></td><td>${r.rol==='edificio'?'Edificio '+esc(r.alcance):'Manzana '+esc(r.alcance)}</td><td>${r.ultimo_acceso?fecha(r.ultimo_acceso):'Nunca'}${r.confidencialidad?'<br><small>Confidencialidad aceptada</small>':'<br><small>Sin aceptar confidencialidad</small>'}${r.bloqueado?'<br><span class="pill p-warn">Bloqueado 15 min</span>':''}</td>
        <td>${r.ver_detalle?`<span class="pill p-ok">Por departamento</span><br><small>${esc(r.acta||'')}</small>`:'Solo totales'}<br><button class="btn gh sm" data-rep-permiso="${esc(r.usuario)}" data-ver="${r.ver_detalle?'false':'true'}">${r.ver_detalle?'Quitar detalle':'Dar detalle'}</button></td>
        <td><span class="pill ${r.activo?'p-ok':'p-warn'}">${r.activo?'Activo':'Sin acceso'}</span></td>
        <td><button class="btn gh sm" data-rep="${esc(r.usuario)}" data-acc="restablecer">${r.activo?'Nueva contraseña':'Reactivar'}</button>${r.activo?` <button class="btn gh sm" data-rep="${esc(r.usuario)}" data-acc="revocar">Quitar acceso</button>`:''}</td></tr>`).join('')}</tbody></table></div>`:'<p class="sub">Aún no hay representantes.</p>'}</div>
    <div class="card"><h3>Edificios sin presidente registrado</h3><p class="sub">${eds.filter(e=>!cubiertos.has(e)).map(esc).join(' · ')||'Todos los edificios tienen presidente.'}</p></div>`;
  const alcance=()=>{const rol=$('repRol').value;$('repAlcance').innerHTML=rol==='manzana'?'<option value="60">Manzana 60</option><option value="61">Manzana 61</option>':eds.map(e=>`<option ${cubiertos.has(e)?'':'style="font-weight:700"'}>${esc(e)}</option>`).join('');sugerir();};
  const sugerir=()=>{if($('repUsuario').dataset.tocado)return;const m=$('repRol').value==='manzana'?$('repAlcance').value:String($('repAlcance').value).slice(0,2);
    const base=$('repNombre').value.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').split(/\s+/).filter(Boolean).slice(0,2).join('.').replace(/[^a-z0-9.]/g,'');
    $('repUsuario').value=base?`r${m}.${base}`:'';};
  $('repRol').onchange=alcance;$('repAlcance').onchange=sugerir;$('repNombre').oninput=sugerir;$('repUsuario').oninput=()=>{$('repUsuario').dataset.tocado='1';};
  alcance();
  $('copiarUrlRep').onclick=async()=>{try{await navigator.clipboard.writeText(url);toast('Liga copiada','good');}catch{toast(url);}};
  $('fRepNuevo').onsubmit=async e=>{e.preventDefault();const b=e.currentTarget.querySelector('button');b.disabled=true;$('repEstado').textContent='';
    try{const r=await rpc('pg_operaciones_representantes_m60',{...C,p_condominio:condominio.id,p_cambio:{accion:'crear',nombre:$('repNombre').value,telefono:$('repTel').value,rol:$('repRol').value,alcance:$('repAlcance').value,usuario:$('repUsuario').value}});
      if(!r.ok)throw new Error(r.error);pintarRepresentantes(condominio,r);mostrarClaveRep(r,$('repNombre')?.value);}
    catch(err){$('repEstado').textContent=err.message;b.disabled=false;}};
  $('vista').querySelectorAll('[data-rep-permiso]').forEach(b=>b.onclick=async()=>{
    let acta='';if(b.dataset.ver==='true'){acta=prompt('Mostrar estado por departamento requiere acuerdo de asamblea (Ley de Condominio QRoo art. 69).\nEscribe la referencia del acta (fecha y punto):');if(!acta)return;}
    b.disabled=true;
    try{const r=await rpc('pg_operaciones_representantes_m60',{...C,p_condominio:condominio.id,p_cambio:{accion:'permisos',usuario:b.dataset.repPermiso,ver_detalle:b.dataset.ver==='true',acta}});
      if(!r.ok)throw new Error(r.error);pintarRepresentantes(condominio,r);toast('Permiso actualizado','good');}
    catch(err){toast(err.message,'err');b.disabled=false;}});
  $('vista').querySelectorAll('[data-rep]').forEach(b=>b.onclick=async()=>{
    if(b.dataset.acc==='revocar'&&!confirm('¿Quitar el acceso a '+b.dataset.rep+'?'))return;
    b.disabled=true;
    try{const r=await rpc('pg_operaciones_representantes_m60',{...C,p_condominio:condominio.id,p_cambio:{accion:b.dataset.acc,usuario:b.dataset.rep}});
      if(!r.ok)throw new Error(r.error);pintarRepresentantes(condominio,r);if(r.clave)mostrarClaveRep(r);else toast('Acceso retirado','good');}
    catch(err){toast(err.message,'err');b.disabled=false;}});
}
function mostrarClaveRep(r){
  const url=location.origin+'/representantes';
  const msg=`Hola 👋 Ya tienes acceso al Portal de representantes de Echo.\n\n🔗 ${url}\n👤 Usuario: ${r.usuario}\n🔑 Contraseña: ${r.clave}\n\nAhí puedes ver cómo va la cuota de mantenimiento de tu edificio, subir actas o fotos y reportar pendientes. Te recomendamos cambiar la contraseña en “Más → Mi cuenta”.`;
  sheet(`<h2>Acceso creado</h2><p class="sub">La contraseña solo se muestra esta vez. Envíala por WhatsApp o cópiala.</p>
    <div class="item" style="margin-top:12px"><div>Usuario: <b>${esc(r.usuario)}</b></div><div>Contraseña: <b id="claveGenerada">${esc(r.clave)}</b></div></div>
    <div class="acts"><button class="btn" id="repWa">💬 Enviar por WhatsApp</button><button class="btn gh" id="repCopiar">Copiar mensaje</button><button class="btn gh" onclick="cerrarSheet()">Listo</button></div>`);
  $('repWa').onclick=()=>window.open('https://wa.me/?text='+encodeURIComponent(msg),'_blank','noopener');
  $('repCopiar').onclick=async()=>{try{await navigator.clipboard.writeText(msg);toast('Mensaje copiado','good');}catch{toast('No se pudo copiar','err');}};
}

/* ---------- SUBIR ARCHIVOS (administración y presidentes) ---------- */
const estadoSubida={cat:'acta',edificio:''};
async function vDocumentos(){
  estiloTablero();
  const condominio=condominioActivo;
  const d=await rpc('pg_operaciones_archivos_v2',{...C,p_condominio:condominio.id,p_cambio:{accion:'listar'}});
  if(!d.ok)throw new Error(d.error);
  if(condominio!==condominioActivo||V!=='documentos')return;
  $('vista').innerHTML=`<div class="card"><h2>Subir archivos · ${esc(condominio.nombre)}</h2>
    <p class="sub">1) Elige qué es · 2) (opcional) a qué edificio pertenece · 3) suelta o elige los archivos. Se guardan solos, sin botón extra. Máximo 10 MB por archivo; las fotos grandes se reducen automáticamente.</p>
    <div id="subidorOp"></div></div>
    <div class="card"><div class="chead"><h3>Archivos guardados (${d.archivos.length})</h3><select id="docFiltro" aria-label="Filtrar por tipo"><option value="">Todos los tipos</option>${Object.entries(CATEGORIAS_ARCHIVO).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}<option value="__rep">Subidos por representantes</option></select></div>
    <div id="docLista"></div></div>`;
  montarSubidor($('subidorOp'),condominio,d.edificios||[],()=>vDocumentos().catch(e=>toast(e.message,'err')));
  const pintarLista=()=>{const f=$('docFiltro').value;const xs=d.archivos.filter(a=>!f||(f==='__rep'?a.origen==='representante':a.categoria===f));
    $('docLista').innerHTML=xs.length?`<div class="cond-tabla"><table><thead><tr><th>Archivo</th><th>Tipo</th><th>Edificio</th><th>Subió</th><th>Fecha</th><th></th></tr></thead><tbody>${xs.map(a=>`<tr><td style="word-break:break-word">${esc(a.nombre)}<br><small>${Math.max(1,Math.round(a.bytes/1024))} KB</small></td><td>${esc(CATEGORIAS_ARCHIVO[a.categoria]||a.categoria)}</td><td>${esc(a.edificio||'General')}</td><td>${a.origen==='representante'?'<span class="pill p-ok">Representante</span> ':''}${esc(String(a.usuario||'').replace(/^rep:/,''))}</td><td>${fecha(a.fecha)}</td>
      <td><button class="btn gh sm" data-doc-dl="${Number(a.id)}">Descargar</button> <button class="btn gh sm" data-doc-del="${Number(a.id)}" title="Eliminar">🗑</button></td></tr>`).join('')}</tbody></table></div>`:'<p class="sub">Sin archivos con este filtro.</p>';
    $('docLista').querySelectorAll('[data-doc-dl]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{const r=await rpc('pg_operaciones_archivos_v2',{...C,p_condominio:condominio.id,p_cambio:{accion:'descargar',id:b.dataset.docDl}});
      if(!r.ok)throw new Error(r.error);const bytes=Uint8Array.from(atob(r.contenido),c=>c.charCodeAt(0));const url=URL.createObjectURL(new Blob([bytes],{type:r.tipo||'application/octet-stream'}));
      const a=document.createElement('a');a.href=url;a.download=r.nombre;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);}catch(e){toast(e.message,'err');}finally{b.disabled=false;}});
    $('docLista').querySelectorAll('[data-doc-del]').forEach(b=>b.onclick=async()=>{if(!confirm('¿Eliminar este archivo? No se puede deshacer.'))return;b.disabled=true;
      try{const r=await rpc('pg_operaciones_archivos_v2',{...C,p_condominio:condominio.id,p_cambio:{accion:'eliminar',id:b.dataset.docDel}});if(!r.ok)throw new Error(r.error);toast('Archivo eliminado','good');await vDocumentos();}catch(e){toast(e.message,'err');b.disabled=false;}});};
  $('docFiltro').onchange=pintarLista;pintarLista();
}
function montarSubidor(cont,condominio,edificios,alTerminar){
  estiloTablero();
  cont.innerHTML=`<label>¿Qué vas a subir?</label><div class="chips-op">${Object.entries(CATEGORIAS_ARCHIVO).map(([k,v])=>`<button type="button" class="chip-op ${estadoSubida.cat===k?'on':''}" data-cat="${k}">${v}</button>`).join('')}</div>
    ${edificios.length?`<label for="subEd" style="margin-top:10px">Edificio</label><select id="subEd"><option value="">General (toda la manzana)</option>${edificios.map(e=>`<option ${estadoSubida.edificio===e?'selected':''}>${esc(e)}</option>`).join('')}</select>`:''}
    <div class="drop-op" tabindex="0" role="button" aria-label="Elegir archivos"><div style="font-size:1.9rem">📎</div><b>Suelta aquí o toca para elegir</b><span class="sub">Puedes elegir varios a la vez</span></div>
    <input type="file" multiple class="hide"><div class="cola-op"></div>`;
  const drop=cont.querySelector('.drop-op'),inp=cont.querySelector('input[type=file]'),cola=cont.querySelector('.cola-op');
  cont.querySelectorAll('.chip-op').forEach(c=>c.onclick=()=>{estadoSubida.cat=c.dataset.cat;cont.querySelectorAll('.chip-op').forEach(x=>x.classList.toggle('on',x===c));});
  if(cont.querySelector('#subEd'))cont.querySelector('#subEd').onchange=e=>{estadoSubida.edificio=e.target.value;};
  drop.onclick=()=>inp.click();drop.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();inp.click();}};
  ['dragenter','dragover'].forEach(ev=>drop.addEventListener(ev,e=>{e.preventDefault();drop.classList.add('on');}));
  ['dragleave','drop'].forEach(ev=>drop.addEventListener(ev,e=>{e.preventDefault();drop.classList.remove('on');}));
  drop.addEventListener('drop',e=>enviar([...e.dataTransfer.files]));
  inp.onchange=()=>{enviar([...inp.files]);inp.value='';};
  async function enviar(files){
    if(!files.length)return;let ok=0;
    const filas=files.map(f=>{const div=document.createElement('div');div.innerHTML=`<span>⏳</span><span class="n">${esc(f.name)}</span><small>Subiendo…</small>`;cola.prepend(div);return {f,div};});
    for(const {f:orig,div} of filas){
      try{const f=await reducirImagen(orig);if(f.size>10485760)throw new Error('Pesa más de 10 MB');
        const contenido=await new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(String(r.result).split(',')[1]);r.onerror=()=>rej(new Error('No se pudo leer'));r.readAsDataURL(f);});
        const r=await rpc('pg_operaciones_archivos_v2',{...C,p_condominio:condominio.id,p_cambio:{accion:'subir',nombre:f.name,tipo:f.type,categoria:estadoSubida.cat,edificio:estadoSubida.edificio,contenido}});
        if(!r.ok)throw new Error(r.error);ok++;div.firstChild.textContent='✅';div.lastChild.textContent='Guardado';}
      catch(e){div.firstChild.textContent='⚠️';div.lastChild.textContent=e.message;div.lastChild.style.color='var(--warn)';}
    }
    if(ok){toast(ok+' archivo(s) guardado(s)','good');if(alTerminar)setTimeout(alTerminar,700);}
  }
}
async function reducirImagen(f){
  if(!/^image\/(jpeg|png|webp)/.test(f.type)||f.size<2.5e6||typeof createImageBitmap!=='function')return f;
  try{const img=await createImageBitmap(f),k=Math.min(1,2200/Math.max(img.width,img.height));const cv=document.createElement('canvas');
    cv.width=Math.round(img.width*k);cv.height=Math.round(img.height*k);cv.getContext('2d').drawImage(img,0,0,cv.width,cv.height);
    const b=await new Promise(r=>cv.toBlob(r,'image/jpeg',.82));return b&&b.size<f.size?new File([b],f.name.replace(/\.\w+$/,'')+'.jpg',{type:'image/jpeg'}):f;}catch{return f;}
}

/* ---------- EDITAR CONVENIO M60 ---------- */
function editarConvenioM60(c,planes){
  sheet(`<h2>Editar convenio · ${esc(c.edificio)}-${esc(c.numero)}</h2><p class="sub">${esc(c.nombre||'Sin titular')} · Estado: ${esc(c.estado)}. Cada cambio queda registrado con tu usuario y el motivo.</p>
    <form id="fEditConv" class="grid g2" style="margin-top:12px">
      <div><label for="ecPlan">Opción</label><select id="ecPlan">${planes.map(p=>`<option value="${p.id}" ${p.id===c.plan_id?'selected':''}>${esc(p.titulo)}${p.activo?'':' (borrador)'}</option>`).join('')}</select></div>
      <div><label for="ecSaldo">Saldo confirmado (MXN)</label><input id="ecSaldo" type="number" min="0" step="0.01" value="${Number(c.saldo_confirmado)}" required></div>
      <div><label for="ecMonto">Monto acordado (MXN)</label><input id="ecMonto" type="number" min="0.01" step="0.01" value="${Number(c.monto_acordado)}" required></div>
      <div><label for="ecAbono">Abono mensual</label><input id="ecAbono" type="number" min="0.01" step="0.01" value="${c.abono_mensual==null?'':Number(c.abono_mensual)}"></div>
      <div><label for="ecFecha">Próximo pago</label><input id="ecFecha" type="date" value="${esc(c.proximo_pago||'')}"></div>
      <div style="grid-column:1/-1"><label for="ecCond">Condiciones particulares</label><textarea id="ecCond" maxlength="2000">${esc(c.condiciones||'')}</textarea></div>
      <div style="grid-column:1/-1"><label for="ecMotivo">Motivo del cambio</label><input id="ecMotivo" maxlength="300" placeholder="Ej. El propietario pidió mover la fecha de pago" required></div>
      <div class="acts" style="grid-column:1/-1"><button class="btn">Guardar cambios</button><button type="button" class="btn gh" onclick="cerrarSheet()">Cancelar</button></div>
    </form><p class="sub" id="ecEstado" role="status"></p>`);
  $('fEditConv').onsubmit=async e=>{e.preventDefault();const b=e.currentTarget.querySelector('button');b.disabled=true;$('ecEstado').textContent='';
    try{const r=await rpc('pg_operaciones_convenio_editar_m60',{...C,p_condominio:condominioActivo.id,p_cambio:{id:c.id,plan:$('ecPlan').value,saldo:$('ecSaldo').value,monto:$('ecMonto').value,abono:$('ecAbono').value,fecha:$('ecFecha').value,condiciones:$('ecCond').value,motivo:$('ecMotivo').value}});
      if(!r.ok)throw new Error(r.error);cerrarSheet();toast('Convenio actualizado','good');await vConveniosM60();}
    catch(err){$('ecEstado').textContent=err.message;b.disabled=false;}};
}
