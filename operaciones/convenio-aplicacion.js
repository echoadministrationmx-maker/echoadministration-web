'use strict';
// The original maintenance concepts remain stored for exact reversal by the existing receipt RPC.
(function(root){
  function cents(value){
    const n=Number(value), v=Math.round(n*100);
    if(!Number.isFinite(n)||!Number.isSafeInteger(v)||v<=0||Math.abs(n*100-v)>0.00001)throw new Error('Importe no válido (usa hasta dos decimales).');
    return v;
  }
  function isHistorical(p,convenio){
    const inicio=String(convenio?.fecha_inicio||'').slice(0,7);
    const periodo=String(p?.fecha_vencimiento||p?.periodo||'').slice(0,7);
    return /^\d{4}-\d{2}$/.test(inicio)&&/^\d{4}-\d{2}$/.test(periodo)&&periodo<inicio;
  }
  function suggest(pending,convenio,monto){
    const target=cents(monto);
    const rows=pending.filter(p=>isHistorical(p,convenio)).sort((a,b)=>String(a.fecha_vencimiento||a.periodo).localeCompare(String(b.fecha_vencimiento||b.periodo))||Number(a.id_pago)-Number(b.id_pago));
    let sum=0;const selected=[];
    for(const p of rows){const amount=cents(p.monto);if(sum+amount>target)break;selected.push(p);sum+=amount;if(sum===target)break;}
    return {exact:sum===target,rows:selected,total:sum/100};
  }
  function suggestNumber(paid,convenio){
    if(!Array.isArray(paid)||paid.length>=40)return null;
    let abono;try{abono=cents(convenio.abono_mensual)}catch{return null;}
    const groups=new Map(),start=String(convenio.fecha_inicio||'').slice(0,10);
    for(const p of paid){
      const date=String(p.fecha_pago||'').slice(0,10);
      if(!isHistorical(p,convenio)||date<start||p.destino==='CADU')continue;
      try{groups.set(date,(groups.get(date)||0)+cents(p.monto));}catch{return null;}
    }
    return [...groups.values()].every(n=>n===abono)?groups.size+1:null;
  }
  function validPeriod(periodo){
    return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(periodo||''));
  }
  function periodLabel(periodo){
    if(!validPeriod(periodo))return '';
    return new Date(periodo+'-01T12:00:00Z').toLocaleDateString('es-MX',{month:'long',year:'numeric',timeZone:'UTC'});
  }
  // Only explicitly identified installments, never infer the paid month from the issue date.
  function receiptHistory(receipts,convenio,residentId){
    const out=[];
    for(const r of receipts||[]){
      if(r.estado!=='activo'||String(r.id_residente)!==String(residentId))continue;
      const byNumber=new Map();
      for(const x of r.conceptos||[]){
        const numero=Number(x.numero_pago);
        if(String(x.convenio_id)!==String(convenio?.id)||!Number.isSafeInteger(numero)||numero<1)continue;
        let item=byNumber.get(numero);
        if(!item){item={numero,folio:r.folio,monto:0,periodo:validPeriod(x.periodo_abono)?x.periodo_abono:'',receipt:r};byNumber.set(numero,item);}
        const value=Number(x.m);
        if(Number.isFinite(value))item.monto=Math.round((item.monto+value)*100)/100;
        if(!item.periodo&&validPeriod(x.periodo_abono))item.periodo=x.periodo_abono;
      }
      out.push(...byNumber.values());
    }
    return out.sort((a,b)=>b.numero-a.numero||Number(b.folio)-Number(a.folio));
  }
  // Link only receipts explicitly referenced by this installment, never guess from dates.
  function linkedMaintenance(entry,receipts){
    if(!entry?.receipt)return [];
    const linked=new Set((entry.receipt.conceptos||[]).filter(x=>Number(x.numero_pago)===entry.numero&&String(x.convenio_id)!=='undefined'&&x.folio_mantenimiento!=null).map(x=>String(x.folio_mantenimiento)));
    return (receipts||[]).filter(r=>r.estado==='activo'&&String(r.id_residente)===String(entry.receipt.id_residente)&&String(r.folio)!==String(entry.folio)&&linked.has(String(r.folio)));
  }
  function nextNumber(paid,convenio,entries){
    const historical=suggestNumber(paid,convenio);
    const last=(entries||[]).reduce((m,x)=>Math.max(m,x.numero),0);
    return Math.max(historical||0,last?last+1:0)||null;
  }
  function conflict(entries,numero,periodo){
    const n=Number(numero);
    return (entries||[]).find(x=>validPeriod(periodo)&&x.periodo===periodo)
      ||(entries||[]).find(x=>Number.isSafeInteger(n)&&n>0&&x.numero===n)||null;
  }
  function validateSelection(selected,pending,convenio,datos){
    const out=selected.map(p=>({c:String(p.concepto).replace(/^Cuota /i,'Mantenimiento '),m:cents(p.monto)/100,id_pago:p.id_pago}));
    if(!out.length)throw new Error('Selecciona al menos un pago.');
    if(!datos)return out;
    if(!convenio||convenio.estado!=='activo'||!datos.confirmado)throw new Error('Confirma que recibiste el abono del convenio.');
    const numero=Number(datos.numero),pagos=datos.pagos===''||datos.pagos==null?null:Number(datos.pagos);
    if(!Number.isSafeInteger(numero)||numero<1||(pagos!==null&&(!Number.isSafeInteger(pagos)||pagos<numero)))throw new Error('Verifica el número de pago y el total de parcialidades.');
    const periodo=String(datos.periodo||'');
    if(!validPeriod(periodo)||periodo<String(convenio.fecha_inicio||'').slice(0,7))throw new Error('Selecciona el mes real del abono del convenio.');
    const suggested=suggest(pending,convenio,datos.monto);
    const ids=new Set(suggested.rows.map(p=>String(p.id_pago)));
    const historical=selected.filter(p=>isHistorical(p,convenio));
    if(!suggested.exact||historical.length!==ids.size||historical.some(p=>!ids.has(String(p.id_pago))))throw new Error('La selección no coincide con el abono. Vuelve a sugerir los meses antes de registrar.');
    return out.map(p=>ids.has(String(p.id_pago))?{...p,tipo:'abono_convenio_aplicado',convenio_id:convenio.id,numero_pago:numero,total_pagos:pagos,periodo_abono:periodo,abono_pactado:Number(convenio.abono_mensual)}:p);
  }
  // Only the server-persisted snapshot is rendered; never estimate a historical balance from a receipt date.
  function summaries(concepts){
    const out=[],seen=new Set();
    for(const p of concepts||[]){
      const r=p.resumen_convenio,key=String(p.convenio_id);
      if(p.tipo!=='abono_convenio_aplicado'||!r||r.version!==1||seen.has(key))continue;
      const keys=['monto_acordado','abono_pactado','pagado_acumulado','saldo_restante'];
      if(keys.some(k=>typeof r[k]!=='number'||!Number.isFinite(r[k])||r[k]<0)||!/^\d{4}-\d{2}-\d{2}$/.test(String(r.fecha_corte||'')))continue;
      if(Math.abs(Math.max(0,r.monto_acordado-r.pagado_acumulado)-r.saldo_restante)>0.01)continue;
      seen.add(key);out.push({...r,convenio_id:p.convenio_id});
    }
    return out;
  }
  function summaryHtml(concepts){
    const fmt=n=>Number(n).toLocaleString('es-MX',{style:'currency',currency:'MXN'});
    return summaries(concepts).map(r=>{
      const pct=r.monto_acordado>0?Math.min(100,r.pagado_acumulado/r.monto_acordado*100):0;
      return `<div style="background:#EFF6FF;border:1px solid #BFDBFE;border-radius:10px;margin-top:18px;padding:15px;color:#1E3A5F;font-size:14px">
        <h3 style="margin:0 0 10px;font-size:16px;color:#1E40AF">Estado del convenio</h3>
        <div style="display:flex;justify-content:space-between;margin:6px 0"><span>Monto total acordado</span><b>${fmt(r.monto_acordado)}</b></div>
        <div style="display:flex;justify-content:space-between;margin:6px 0"><span>Abono mensual pactado</span><b>${fmt(r.abono_pactado)}</b></div>
        <div style="display:flex;justify-content:space-between;margin:6px 0"><span>Total abonado al convenio</span><b>${fmt(r.pagado_acumulado)}</b></div>
        <div style="display:flex;justify-content:space-between;border-top:1px solid #BFDBFE;padding-top:9px;font-size:17px"><b>Saldo restante del convenio</b><b>${fmt(r.saldo_restante)}</b></div>
        <div style="height:7px;border-radius:5px;background:#DCE9FE;margin-top:10px"><div style="height:7px;width:${pct.toFixed(2)}%;background:#2563EB;border-radius:5px"></div></div>
        <div style="font-size:12px;margin-top:6px">${pct.toFixed(1)}% del monto acordado abonado · Corte: ${r.fecha_corte.split('-').reverse().join('/')}</div>
        <div style="font-size:12px;margin-top:5px">El mantenimiento mensual no se descuenta del convenio. Este resumen no modifica el importe del comprobante.</div>
      </div>`;
    }).join('');
  }
  async function downloadArchivedPdf(file){
    if(!file?.ok||file.mime_type!=='application/pdf'||typeof file.contenido!=='string'||typeof file.nombre!=='string'||!/^[a-f0-9]{64}$/.test(file.sha256||''))throw new Error('No se pudo recuperar el PDF archivado.');
    const bytes=Uint8Array.from(root.atob(file.contenido.replace(/\s/g,'')),x=>x.charCodeAt(0));
    if(bytes.length<5||String.fromCharCode(...bytes.slice(0,5))!=='%PDF-')throw new Error('El archivo archivado no es un PDF válido.');
    if(!root.crypto?.subtle)throw new Error('No se pudo verificar el archivo.');
    const hash=Array.from(new Uint8Array(await root.crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
    if(hash!==file.sha256)throw new Error('La verificación del archivo no coincide.');
    const url=root.URL.createObjectURL(new Blob([bytes],{type:'application/pdf'})),a=root.document.createElement('a');
    a.href=url;a.download=file.nombre;a.style.display='none';root.document.body.appendChild(a);a.click();a.remove();
    root.setTimeout(()=>root.URL.revokeObjectURL(url),1000);
  }
  // Audit from existing payment and receipt rows. A gap is not proof of a new payment.
  function reconciliation(c){
    const history=Array.isArray(c.historial_conciliacion)?c.historial_conciliacion:[];
    const receipts=Array.isArray(c.comprobantes_conciliacion)?c.comprobantes_conciliacion:[];
    const disponible=Array.isArray(c.historial_conciliacion)&&Array.isArray(c.comprobantes_conciliacion);
    const round=n=>Math.round(n*100)/100;
    const abonos=round(history.reduce((n,g)=>n+Number(g.abono_historico||0),0));
    const mantenimiento=round(history.reduce((n,g)=>n+Number(g.mantenimiento||0),0));
    const comprobado=round(receipts.reduce((n,r)=>n+(r.conceptos||[]).filter(p=>p.tipo==='abono_convenio_aplicado'||p.tipo==='abono_convenio'||/^(Mantenimiento|Cuota)\b/i.test(String(p.c||''))).reduce((a,p)=>a+Number(p.m||0),0),0));
    return {disponible,history,receipts,abonos,mantenimiento,comprobado,total:round(abonos+mantenimiento),diferencia:round(abonos+mantenimiento-comprobado)};
  }
  // Count identical copies once. Distinct concurrent agreements are excluded until allocation is clarified.
  function portfolio(convenios){
    const groups=new Map(),duplicates=new Map(),conflicts=new Set();
    const active=(convenios||[]).filter(c=>c.estado==='activo');
    for(const c of active){const k=String(c.id_residente);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(c);}
    const counted=[];
    const key=c=>JSON.stringify([String(c.monto_total),String(c.abono_mensual),c.fecha_inicio,c.fecha_fin,c.dia_pago,c.tipo,c.condiciones,c.notas]);
    for(const [resident,items] of groups){
      items.sort((a,b)=>Number(a.id)-Number(b.id));
      const same=items.every(x=>key(x)===key(items[0]));
      if(items.length>1){for(const c of items)duplicates.set(String(c.id),items.map(x=>x.id));}
      if(!same){conflicts.add(resident);continue;}
      counted.push(items[0]);
    }
    const round=n=>Math.round(n*100)/100;
    return {units:groups.size,registered:active.length,counted,duplicates,conflicts,
      acuerdo:round(counted.reduce((n,c)=>n+Number(c.monto_total||0),0)),
      pagado:round(counted.reduce((n,c)=>n+Number(c.pagado_bajo_convenio||0),0)),
      saldo:round(counted.reduce((n,c)=>n+Number(c.saldo_convenio||0),0)),
      duplicateCopies:active.length-counted.length-[...conflicts].reduce((n,k)=>n+groups.get(k).length,0)};
  }
  function display(concepts){
    const result=[],groups=new Map();
    for(const p of concepts||[]){
      if(p.tipo!=='abono_convenio_aplicado'){result.push({...p});continue;}
      const key=String(p.convenio_id)+':'+String(p.numero_pago);
      let group=groups.get(key);
      if(!group){
        group={...p,c:'Abono de convenio · Pago '+p.numero_pago+(p.total_pagos?' de '+p.total_pagos:'')+(periodLabel(p.periodo_abono)?' · '+periodLabel(p.periodo_abono):''),m:0,periodos:[]};
        result.push(group);groups.set(key,group);
      }
      group.m=Math.round((group.m+Number(p.m))*100)/100;
      group.periodos.push(String(p.c).replace(/^Mantenimiento /i,''));
    }
    return result.map(p=>p.periodos?{...p,c:p.c+' · Aplicado a: '+p.periodos.join(', ')}:p);
  }
  const api={suggest,suggestNumber,isHistorical,validPeriod,periodLabel,receiptHistory,linkedMaintenance,nextNumber,conflict,validateSelection,display,summaries,summaryHtml,downloadArchivedPdf,reconciliation,portfolio};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.EchoConvenioRecibo=api;
})(globalThis);
