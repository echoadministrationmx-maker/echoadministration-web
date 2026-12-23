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
    return groups.size&&[...groups.values()].every(n=>n===abono)?groups.size+1:null;
  }
  function validateSelection(selected,pending,convenio,datos){
    const out=selected.map(p=>({c:String(p.concepto).replace(/^Cuota /i,'Mantenimiento '),m:cents(p.monto)/100,id_pago:p.id_pago}));
    if(!out.length)throw new Error('Selecciona al menos un pago.');
    if(!datos)return out;
    if(!convenio||convenio.estado!=='activo'||!datos.confirmado)throw new Error('Confirma que recibiste el abono del convenio.');
    const numero=Number(datos.numero),pagos=datos.pagos===''||datos.pagos==null?null:Number(datos.pagos);
    if(!Number.isSafeInteger(numero)||numero<1||(pagos!==null&&(!Number.isSafeInteger(pagos)||pagos<numero)))throw new Error('Verifica el número de pago y el total de parcialidades.');
    const suggested=suggest(pending,convenio,datos.monto);
    const ids=new Set(suggested.rows.map(p=>String(p.id_pago)));
    const historical=selected.filter(p=>isHistorical(p,convenio));
    if(!suggested.exact||historical.length!==ids.size||historical.some(p=>!ids.has(String(p.id_pago))))throw new Error('La selección no coincide con el abono. Vuelve a sugerir los meses antes de registrar.');
    return out.map(p=>ids.has(String(p.id_pago))?{...p,tipo:'abono_convenio_aplicado',convenio_id:convenio.id,numero_pago:numero,total_pagos:pagos,abono_pactado:Number(convenio.abono_mensual)}:p);
  }
  function display(concepts){
    const result=[],groups=new Map();
    for(const p of concepts||[]){
      if(p.tipo!=='abono_convenio_aplicado'){result.push({...p});continue;}
      const key=String(p.convenio_id)+':'+String(p.numero_pago);
      let group=groups.get(key);
      if(!group){
        group={...p,c:'Abono de convenio · Pago '+p.numero_pago+(p.total_pagos?' de '+p.total_pagos:''),m:0,periodos:[]};
        result.push(group);groups.set(key,group);
      }
      group.m=Math.round((group.m+Number(p.m))*100)/100;
      group.periodos.push(String(p.c).replace(/^Mantenimiento /i,''));
    }
    return result.map(p=>p.periodos?{...p,c:p.c+' · Aplicado a: '+p.periodos.join(', ')}:p);
  }
  const api={suggest,suggestNumber,isHistorical,validateSelection,display};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.EchoConvenioRecibo=api;
})(globalThis);
