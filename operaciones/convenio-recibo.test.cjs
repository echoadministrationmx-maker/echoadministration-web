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
const data={monto:'1000',numero:'5',pagos:'',periodo:'2026-12',confirmado:true};
test('suggests the oldest exact historical fees, never the current maintenance',()=>{
 const r=A.suggest([...pending].reverse(),cv,1000);
 assert.equal(r.exact,true);assert.deepEqual(r.rows.map(p=>p.id_pago),[1,2]);assert.equal(r.total,1000);
 assert.equal(A.suggest(pending,cv,1027.25).exact,false);
});
test('separate maintenance stays separate; grouped receipt equals actual marked fees and preserves legacy cancellation names',()=>{
 const rows=A.validateSelection([pending[0],pending[1],pending[3]],pending,cv,data);
 assert.equal(rows.reduce((n,p)=>n+p.m,0),1515);
 assert.deepEqual(rows.map(p=>p.c),['Mantenimiento abril 2024','Mantenimiento mayo 2024','Mantenimiento diciembre 2026']);
 assert.equal(rows[0].numero_pago,5);assert.equal(rows[0].periodo_abono,'2026-12');assert.equal(rows[1].convenio_id,7);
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
 for(const d of [{monto:1027.25},{confirmado:false},{numero:0},{numero:1.5},{pagos:4},{periodo:''},{periodo:'2026-07'}])assert.throws(()=>A.validateSelection(pending.slice(0,2),pending,cv,{...data,...d}));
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
 const nodes={marcar:{disabled:false},cvMontoRec:{value:'1000'},cvNumeroRec:{value:'5'},cvPeriodoRec:{value:'2026-12'},cvTotalRec:{value:''},cvConfirmado:{checked:true},sheetBox:{querySelectorAll:()=>list,querySelector:()=>({dataset:{d:'Nueva administración'}})}};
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
test('active receipt history groups a real installment, identifies its paid month and ignores cancellations and other residents',()=>{
 const concepts=A.validateSelection(pending.slice(0,2),pending,cv,data);
 const base={id_residente:12,estado:'activo',folio:927,fecha:'2026-12-23',total:1000,conceptos:concepts};
 const entries=A.receiptHistory([base,{...base,folio:1000,estado:'cancelado'},{...base,folio:1001,id_residente:13}],cv,12);
 assert.equal(entries.length,1);assert.equal(entries[0].folio,927);assert.equal(entries[0].numero,5);assert.equal(entries[0].monto,1000);assert.equal(entries[0].periodo,'2026-12');
 assert.equal(A.conflict(entries,6,'2026-12').folio,927,'changing the number does not permit a repeated month');
 assert.equal(A.conflict(entries,5,'2027-01').folio,927,'changing the month does not permit a repeated number');
 assert.equal(A.conflict(entries,6,'2027-01'),null);
 assert.equal(A.nextNumber([],cv,entries),6);
 assert.equal(A.nextNumber([],cv,[]),1);
});
test('existing receipt missing month is never assumed to identify its issuance month',()=>{
 const r={id_residente:12,estado:'activo',folio:20,fecha:'2026-12-23',conceptos:[{c:'Mantenimiento abril 2024',m:500,convenio_id:7,numero_pago:1}]};
 const entries=A.receiptHistory([r],cv,12);
 assert.equal(entries[0].periodo,'');
 assert.equal(A.conflict(entries,2,'2026-12'),null);
 assert.equal(A.conflict(entries,1,'2026-12').folio,20);
});
test('registration rechecks existing receipt month and number and makes no payment writes upon a conflict',async()=>{
 const html=fs.readFileSync(__dirname+'/index.html','utf8');
 const source=html.slice(html.indexOf('async function marcarPagos('),html.indexOf('async function enviarRecibo('));
 const calls=[],messages=[],refreshes=[];
 const list=[pending[0],pending[1]].map(p=>({value:String(p.id_pago),dataset:{m:String(p.monto),c:p.concepto},disabled:false}));
 const nodes={marcar:{disabled:false},cvMontoRec:{value:'1000'},cvNumeroRec:{value:'6'},cvPeriodoRec:{value:'2026-12'},cvTotalRec:{value:''},cvConfirmado:{checked:true},sheetBox:{querySelectorAll:()=>list,querySelector:()=>({dataset:{d:'Nueva administración'}})}};
 const old={id_residente:12,estado:'activo',folio:927,total:1000,conceptos:A.validateSelection(pending.slice(0,2),pending,cv,data)};
 const c=vm.createContext({EchoConvenioRecibo:A,D:{},C:{p_user:'test'},$:id=>nodes[id],esM80:()=>true,
    rpc:async(fn,args)=>{calls.push(fn);if(fn==='pg_recibos')return {ok:true,recibos:[old]};throw Error('unexpected write');},
    toast:(m)=>messages.push(m),money:n=>'$'+n,esc:t=>String(t)});
 vm.runInContext(source,c);
 const d={pendientes:pending,convenioRegistro:cv,aplicarConvenio:true,refreshConvenioReceipt:(entries,dup)=>refreshes.push(dup.folio)};
 await c.marcarPagos({id_residente:12},d);
 assert.deepEqual(calls,['pg_recibos']);assert.deepEqual(refreshes,[927]);assert.match(messages[0],/folio #927/);
});
test('previously issued maintenance is linked only by explicit folio and same resident',()=>{
 const base={id_residente:12,estado:'activo',folio:927,total:1000,conceptos:A.validateSelection(pending.slice(0,2),pending,cv,data).map(x=>({...x,folio_mantenimiento:911}))};
 const entry=A.receiptHistory([base],cv,12)[0];
 const maint={folio:911,estado:'activo',id_residente:12,total:515};
 assert.deepEqual(A.linkedMaintenance(entry,[base,maint,{...maint,folio:912},{...maint,id_residente:13},{...maint,estado:'cancelado'}]),[maint]);
});
test('December is already paid: the real unit sheet displays both existing folios and hides new registration; January opens a clean new abono',async()=>{
 const html=fs.readFileSync(__dirname+'/index.html','utf8');
 const source=html.slice(html.indexOf('async function abrirUnidad('),html.indexOf('async function marcarPagos('));
 const concepts=A.validateSelection(pending.slice(0,2),pending,cv,data).map(x=>({...x,folio_mantenimiento:911}));
 const old={id_residente:12,estado:'activo',folio:927,total:1000,conceptos:concepts,email_enviado_a:'test@example.invalid'};
 const maint={id_residente:12,estado:'activo',folio:911,total:515,conceptos:[{c:'Mantenimiento diciembre 2026',m:515}]};
 const calls=[],nodes={};const node=id=>nodes[id]??=( {value:'',checked:false,hidden:false,disabled:false,innerHTML:'',textContent:'',querySelectorAll:()=>[]});
 const cbs=pending.slice(0,3).map(p=>({value:String(p.id_pago),dataset:{m:String(p.monto),c:p.concepto},checked:false}));
 const box=node('sheetBox');box.querySelectorAll=s=>s.includes('[data-m]')?(s.includes(':checked')?cbs.filter(x=>x.checked):cbs):[];box.querySelector=()=>null;
 const context=vm.createContext({EchoConvenioRecibo:A,uSel:null,esM80:()=>true,condominioActivo:{id:80},C:{},$:(id)=>node(id),fecha:s=>String(s),esc:s=>String(s??''),money:n=>'$'+n,MES:['','enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'],
  _hoyMx:new Date('2026-12-24T12:00:00'),sheet:(markup)=>{node('markup').innerHTML=markup;for(const id of ['cvPeriodoRec','cvNumeroRec','cvMontoRec']){const m=markup.match(new RegExp('id="'+id+'"[^>]+value="([^"]*)"'));if(m)node(id).value=m[1];}},
  rpc:async(fn)=>{calls.push(fn);if(fn==='pg_pendientes_unidad')return {ok:true,pendientes:pending.slice(0,3),nombre:'Prueba',email:'test@example.invalid',adeudo:1500};if(fn==='pg_convenios_pago')return {ok:true,convenios:[cv]};if(fn==='pg_pagados_unidad_v2')return {ok:true,pagados:[]};if(fn==='pg_recibos')return {ok:true,recibos:[old,maint]};throw Error('unexpected RPC');},
  toast(){},abrirRecibo(){}});
 vm.runInContext(source,context);await context.abrirUnidad({id_residente:12,ident:'M2-302'});
 assert.equal(node('cvNuevo').hidden,true);
 assert.match(node('cvEstado').innerHTML,/ya está pagado/);assert.match(node('cvEstado').innerHTML,/Folio #927/);assert.match(node('cvEstado').innerHTML,/Folio #911/);
 assert.match(node('cvEstado').innerHTML,/Total registrado: \$1515/);
 assert.equal(node('cvSugerir').disabled,true);
 node('cvPeriodoRec').value='2027-01';node('cvPeriodoRec').onchange();
 assert.equal(node('cvNuevo').hidden,false);assert.equal(node('cvNumeroRec').value,6);assert.equal(node('cvSugerir').disabled,false);
 node('cvSugerir').onclick();assert.equal(node('marcar').disabled,true,'require confirmation before registering');node('cvConfirmado').checked=true;node('cvConfirmado').onchange();assert.equal(node('marcar').disabled,false);
 assert.deepEqual(calls,['pg_pendientes_unidad','pg_convenios_pago','pg_pagados_unidad_v2','pg_recibos'],'no database writes');
});
test('agreement summary uses the stored receipt snapshot once; ordinary maintenance is excluded',()=>{
 const summary={version:1,monto_acordado:13500,abono_pactado:1000,pagado_acumulado:5000,saldo_restante:8500,fecha_corte:'2026-12-23'};
 const receipt=A.validateSelection([pending[0],pending[1],pending[3]],pending,cv,data).map(p=>p.tipo==='abono_convenio_aplicado'?{...p,resumen_convenio:summary}:p);
 assert.equal(A.summaries(receipt).length,1);
 assert.match(A.summaryHtml(receipt),/Monto total acordado/);
 assert.match(A.summaryHtml(receipt),/13,500\.00/);
 assert.match(A.summaryHtml(receipt),/5,000\.00/);
 assert.match(A.summaryHtml(receipt),/Saldo restante del convenio/);
 assert.match(A.summaryHtml(receipt),/8,500\.00/);
 assert.match(A.summaryHtml(receipt),/37\.0%/);
 assert.equal(A.summaryHtml([{c:'Mantenimiento diciembre 2026',m:515,resumen_convenio:summary}]),'');
 assert.equal(A.summaryHtml(receipt.map(p=>({...p,resumen_convenio:{...summary,saldo_restante:6440}}))),'');
 const html=fs.readFileSync(__dirname+'/index.html','utf8');
 const source=html.slice(html.indexOf('function abrirRecibo('),html.indexOf('async function zonaPagados('));
 let rendered='';const c=vm.createContext({EchoConvenioRecibo:A,window:{open:()=>({document:{write:s=>rendered=s,close(){}}})},esc:t=>String(t),money:n=>'$'+n,toast(){}});
 vm.runInContext(source,c);
 c.abrirRecibo(927,'Prueba','M2-302','23/12/2026',receipt,1515,'Transferencia',null,true);
 assert.match(rendered,/Saldo restante del convenio/);assert.match(rendered,/8,500\.00/);assert.match(rendered,/1,515\.00/);
 assert.equal((rendered.match(/Estado del convenio/g)||[]).length,1);
 assert.match(html,/Array\.isArray\(res\.conceptos\)\?res\.conceptos:cap/);
 assert.match(fs.readFileSync(__dirname+'/reemitir-comprobantes.html','utf8'),/EchoConvenioRecibo\.summaryHtml\(r\.conceptos/);
});
test('archived PDF download validates the file hash before exposing a download',async()=>{
 const source=fs.readFileSync(__dirname+'/convenio-aplicacion.js','utf8');
 const crypto=require('node:crypto'),bytes=Buffer.from('%PDF-1.4\nsynthetic test\n%%EOF');
 let clicked=0,storedBlob=null,download=null;
 const target={style:{},click(){clicked++;download=this.download;},remove(){}};
 const c=vm.createContext({atob,Uint8Array,Blob,crypto:crypto.webcrypto,URL:{createObjectURL:b=>{storedBlob=b;return 'blob:test';},revokeObjectURL(){}},document:{createElement:()=>target,body:{appendChild(){}}},setTimeout:(cb)=>cb()});
 vm.runInContext(source,c);
 const f={ok:true,mime_type:'application/pdf',nombre:'test.pdf',contenido:bytes.toString('base64'),sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
 await c.EchoConvenioRecibo.downloadArchivedPdf(f);
 assert.equal(clicked,1);assert.equal(download,'test.pdf');assert.deepEqual(Buffer.from(await storedBlob.arrayBuffer()),bytes);
 await assert.rejects(()=>c.EchoConvenioRecibo.downloadArchivedPdf({...f,sha256:'0'.repeat(64)}),/verificación/);
 await assert.rejects(()=>c.EchoConvenioRecibo.downloadArchivedPdf({...f,ok:false}),/recuperar/);
 assert.equal(clicked,1);
 const html=fs.readFileSync(__dirname+'/index.html','utf8');assert.match(html,/data-pdf-archivo/);assert.match(html,/pg_recibo_pdf_m80/);assert.match(html,/data-cv-pdf/);
 assert.match(fs.readFileSync(__dirname+'/reemitir-comprobantes.html','utf8'),/Descargar PDF archivado/);
});
test('portfolio excludes duplicate copies and flags conflicting active agreements without counting payments twice',()=>{
 const base={id:10,id_residente:19,estado:'activo',monto_total:18763.8,abono_mensual:1886,fecha_inicio:'2026-11-14',pagado_bajo_convenio:3000,saldo_convenio:15763.8};
 const another={...base,id:20,id_residente:20,monto_total:13500,abono_mensual:1000,pagado_bajo_convenio:5000,saldo_convenio:8500};
 const p=A.portfolio([base,{...base,id:11},{...base,id:12},another]);
 assert.equal(p.units,2);assert.equal(p.registered,4);assert.equal(p.duplicateCopies,2);assert.equal(p.acuerdo,32263.8);assert.equal(p.pagado,8000);assert.equal(p.saldo,24263.8);assert.deepEqual(p.duplicates.get('10'),[10,11,12]);
 const q=A.portfolio([base,{...base,id:11,monto_total:19000},another]);assert.equal(q.conflicts.size,1);assert.equal(q.acuerdo,13500);
});
test('reconciliation flags recorded payments missing a corresponding receipt without counting reserve',()=>{
 const c={historial_conciliacion:[{abono_historico:9500,mantenimiento:515}],comprobantes_conciliacion:[{conceptos:[{c:'Mantenimiento diciembre 2026',m:515},{c:'Fondo de reserva',m:1000}]}]};
 const a=A.reconciliation(c);assert.equal(a.total,10015);assert.equal(a.comprobado,515);assert.equal(a.diferencia,9500);assert.equal(a.disponible,true);assert.equal(A.reconciliation({}).disponible,false);
});
test('registered agreement print discloses that it is an unsigned copy and separates the remaining balance',()=>{
 const html=fs.readFileSync(__dirname+'/index.html','utf8');
 const source=html.slice(html.indexOf('function imprimirConvenioRegistrado('),html.indexOf('function editarConvenio('));
 let rendered='';const context=vm.createContext({window:{open:()=>({document:{write:s=>rendered=s,close(){}}})},esc:s=>String(s),money:n=>'$'+n,fecha:s=>String(s),toast(){}});
 vm.runInContext(source,context);
 context.imprimirConvenioRegistrado({id:4,ident:'M2-302',nombre:'Prueba',monto_total:13500,abono_mensual:1000,pagado_bajo_convenio:5000,saldo_convenio:8500,fecha_inicio:'2026-08-01'});
 assert.match(rendered,/Monto acordado/);assert.match(rendered,/\$13500/);assert.match(rendered,/Saldo restante/);assert.match(rendered,/\$8500/);assert.match(rendered,/sin firma/);assert.match(rendered,/mantenimiento mensual se contabiliza por separado/);
});
