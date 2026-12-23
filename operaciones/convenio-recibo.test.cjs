const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const A=require('./convenio-aplicacion.js');
const cv={id:7,id_residente:12,estado:'activo',fecha_inicio:'2026-08-03',monto_total:13500,abono_mensual:1000};
const pending=[
 {id_pago:1,concepto:'Cuota abril 2024',fecha_vencimiento:'2024-04-01',monto:500},
 {id_pago:2,concepto:'Cuota mayo 2024',fecha_vencimiento:'2024-05-01',monto:500},
 {id_pago:3,concepto:'Cuota junio 2024',fecha_vencimiento:'2024-06-01',monto:500},
 {id_pago:4,concepto:'Cuota diciembre 2026',fecha_vencimiento:'2026-12-01',monto:515}
];
const data={monto:'1000',numero:'5',pagos:'',confirmado:true};
test('suggests the oldest exact historical fees, never the current maintenance',()=>{
 const r=A.suggest([...pending].reverse(),cv,1000);
 assert.equal(r.exact,true);assert.deepEqual(r.rows.map(p=>p.id_pago),[1,2]);assert.equal(r.total,1000);
 assert.equal(A.suggest(pending,cv,1027.25).exact,false);
});
test('separate maintenance stays separate; grouped receipt equals actual marked fees and preserves legacy cancellation names',()=>{
 const rows=A.validateSelection([pending[0],pending[1],pending[3]],pending,cv,data);
 assert.equal(rows.reduce((n,p)=>n+p.m,0),1515);
 assert.deepEqual(rows.map(p=>p.c),['Mantenimiento abril 2024','Mantenimiento mayo 2024','Mantenimiento diciembre 2026']);
 assert.equal(rows[0].numero_pago,5);assert.equal(rows[1].convenio_id,7);
 const display=A.display(rows);
 assert.equal(display.length,2);assert.equal(display[0].m,1000);assert.match(display[0].c,/Pago 5.*abril 2024, mayo 2024/);
 assert.equal(display[1].m,515);
});
test('already registered maintenance need not be selected again: abono only is $1000',()=>{
 const rows=A.validateSelection(pending.slice(0,2),pending,cv,data);
 assert.equal(rows.reduce((n,p)=>n+p.m,0),1000);
 assert.equal(A.display(rows).length,1);
});
test('refuses unmatched amount, missing confirmation, wrong installment or arbitrary newer months',()=>{
 for(const d of [{monto:1027.25},{confirmado:false},{numero:0},{numero:1.5},{pagos:4}])assert.throws(()=>A.validateSelection(pending.slice(0,2),pending,cv,{...data,...d}));
 assert.throws(()=>A.validateSelection(pending.slice(1,3),pending,cv,data));
 assert.throws(()=>A.validateSelection(pending.slice(0,3),pending,cv,data));
});
test('number suggestion counts only exact historical abonos visible, excludes current maintenance and CADU',()=>{
 const history=[];
 for(let i=0;i<4;i++){let date='2026-'+String(8+i).padStart(2,'0')+'-15';history.push({periodo:'2024-01-01',fecha_pago:date,monto:500},{periodo:'2024-02-01',fecha_pago:date,monto:500},{periodo:'2026-'+String(8+i).padStart(2,'0')+'-01',fecha_pago:date,monto:515});}
 history.push({periodo:'2024-03-01',fecha_pago:'2026-12-15',monto:500,destino:'CADU'});
 assert.equal(A.suggestNumber(history,cv),5);
 assert.equal(A.suggestNumber([...history,{periodo:'2024-03-01',fecha_pago:'2026-12-15',monto:500}],cv),null);
});
test('old receipts and ordinary monthly payment output are unchanged',()=>{
 let old=[{c:'Mantenimiento diciembre 2026',m:515},{c:'Fondo de reserva',m:1000}];
 assert.deepEqual(A.display(old),old);
});
test('receipt PDF displays the grouped abono with number and exact total',()=>{
 const html=fs.readFileSync(__dirname+'/index.html','utf8');
 const source=html.slice(html.indexOf('function abrirRecibo('),html.indexOf('async function zonaPagados('));
 let rendered='';const c=vm.createContext({EchoConvenioRecibo:A,window:{open:()=>({document:{write:s=>rendered=s,close(){}}})},esc:t=>String(t),money:n=>'$'+n,toast(){}});
 vm.runInContext(source,c);
 const rows=A.validateSelection([pending[0],pending[1],pending[3]],pending,cv,data);
 c.abrirRecibo(123,'Prueba','A-101','23/12/2026',rows,1515,'Transferencia',null,true);
 assert.match(rendered,/Abono de convenio · Pago 5/);assert.match(rendered,/1,515\.00/);assert.match(rendered,/1,000\.00/);assert.match(rendered,/515\.00/);
 assert.match(rendered,/abril 2024, mayo 2024/);
});
test('registration sends ONLY suggested historical ids and the selected current fee, with installment metadata for receipt',async()=>{
 const html=fs.readFileSync(__dirname+'/index.html','utf8');
 const source=html.slice(html.indexOf('async function marcarPagos('),html.indexOf('async function enviarRecibo('));
 const calls=[],receipts=[];const list=[pending[0],pending[1],pending[3]].map(p=>({value:String(p.id_pago),dataset:{m:String(p.monto),c:p.concepto},disabled:false}));
 const nodes={marcar:{disabled:false},cvMontoRec:{value:'1000'},cvNumeroRec:{value:'5'},cvTotalRec:{value:''},cvConfirmado:{checked:true},sheetBox:{querySelectorAll:()=>list,querySelector:()=>({dataset:{d:'Nueva administración'}})}};
 const c=vm.createContext({EchoConvenioRecibo:A,D:{},C:{p_user:'test'},$:id=>nodes[id],esM80:()=>true,
    rpc:async(fn,args)=>{calls.push({fn,args});if(fn==='pg_recibos')return {ok:true,recibos:[]};if(fn==='pg_marcar_pagos')return {ok:true,marcados:3};return {ok:true};},
    toast(){},money:n=>'$'+n,esc:t=>String(t)});
 vm.runInContext(source,c);
 c.zonaRecibo=(u,d,concepts,total)=>receipts.push({concepts,total});
 const d={pendientes:pending,convenioRegistro:cv,aplicarConvenio:true};
 await c.marcarPagos({id_residente:12},d);
 assert.deepEqual(JSON.parse(JSON.stringify(calls[1].args.p_ids)),[1,2,4]);
 assert.equal(receipts[0].total,1515);assert.equal(receipts[0].concepts[0].numero_pago,5);
 assert.equal(d.registroCompleto,true);
 await c.marcarPagos({id_residente:12},d);
 assert.equal(calls.length,3,'no repeat registration');
});
