const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync(__dirname+'/index.html','utf8');
const source=html.slice(html.indexOf('function conceptosComprobanteConvenio('),html.indexOf('async function enviarRecibo('));
const receipt=html.slice(html.indexOf('function abrirRecibo('),html.indexOf('async function zonaPagados('));
function setup(){
  const nodes=new Map(), calls=[], opened=[], messages=[];
  const node=id=>nodes.get(id)||null;
  function make(id){let n={id,value:'',checked:false,disabled:false,hidden:false,isConnected:true,textContent:'',onclick:null,oninput:null,onchange:null};Object.defineProperty(n,'innerHTML',{get(){return this._html||''},set(str){this._html=str;for(const match of str.matchAll(/id="([^"]+)"/g)){if(!nodes.has(match[1]))make(match[1]);}}});nodes.set(id,n);return n}
  make('uMail').value='admin-test@example.test';make('reciboZone');make('vista');
  const c=vm.createContext({console,Intl,Number,String,Math,Array,Map,Promise,
    $:node,money:n=>'$'+Number(n||0).toLocaleString('es-MX'),
    esc:t=>String(t??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])),
    C:{p_user:'test',p_password:'test'},D:{},condominioActivo:{codigo:'M80'},V:'convenios',
    rpc:async(fn,args)=>{calls.push({fn,args});if(fn==='pg_convenios_pago')return {ok:true,convenios:[{id:7,id_residente:12,estado:'activo',abono_mensual:1371}]};if(fn==='pg_emitir_recibo')return {ok:true,folio:9,nombre:'Prueba',ident:'A-101',fecha:'23/12/2026'};throw Error(fn)},
    toast:(m)=>messages.push(m),abrirRecibo:(...args)=>opened.push(args),enviarRecibo:async()=>true,
    cerrarSheet(){},vConvenios(){},vPagos(){},ir(){},sheet(){},fecha:s=>s});
  vm.runInContext(source,c);
  return {c,node,calls,opened,messages};
}
const cv={id:7,id_residente:12,estado:'activo',abono_mensual:1371};
const args={monto:'1371',numero:'2',pagos:'6',confirmado:true};
test('ordinary maintenance receipt is unchanged and never adds scheduled amount automatically',()=>{
  const {c}=setup();const r=c.conceptosComprobanteConvenio([{c:'Cuota Diciembre 2026',m:515}],cv,null);
  assert.equal(r.total,515);assert.equal(r.conceptos.length,1);assert.equal(r.conceptos[0].c,'Mantenimiento Diciembre 2026');
});
test('combined receipt has separate persisted payment concept and exact total',()=>{
  const {c}=setup();const r=c.conceptosComprobanteConvenio([{c:'Cuota Diciembre 2026',m:515}],cv,args);
  assert.equal(r.total,1886);assert.deepEqual(JSON.parse(JSON.stringify(r.conceptos[1])),{c:'Abono de convenio · Pago 2 de 6',m:1371,tipo:'abono_convenio',convenio_id:7,numero_pago:2,total_pagos:6,abono_pactado:1371});
});
test('convenio-only partial payment supports unknown plan length and the agreed amount is a reference',()=>{
  const {c}=setup();const r=c.conceptosComprobanteConvenio([],cv,{...args,monto:'500.25',pagos:''});
  assert.equal(r.total,500.25);assert.match(r.conceptos[0].c,/Pago 2 · Pactado/);assert.equal(r.conceptos[0].total_pagos,null);
});
test('invalid, unconfirmed or unlinked abono cannot become a receipt',()=>{
  const {c}=setup();for(const d of [{monto:0},{monto:-1},{monto:'1.001'},{numero:0},{numero:'1.5'},{pagos:1},{confirmado:false}])assert.throws(()=>c.conceptosComprobanteConvenio([],cv,{...args,...d}));
  assert.throws(()=>c.conceptosComprobanteConvenio([],null,args));assert.throws(()=>c.conceptosComprobanteConvenio([],null,null));
});
test('confirmed combined issuance sends both concepts and the total to the existing receipt RPC',async()=>{
  const {c,node,calls,opened}=setup();c.zonaRecibo({id_residente:12},{},[{c:'Cuota Diciembre 2026',m:515}],515,{convenioInicial:cv});
  node('rbIncluirConvenio').checked=true;node('rbIncluirConvenio').onchange();
  node('rbAbonoMonto').value='1371';node('rbAbonoNumero').value='2';node('rbAbonoPagos').value='6';node('rbAbonoConfirmado').checked=true;
  node('rbAbonoMonto').oninput();assert.equal(node('rbTotal').textContent,'$1,886');
  await node('rbGo').onclick();assert.equal(calls.length,1);assert.equal(calls[0].fn,'pg_emitir_recibo');assert.equal(calls[0].args.p_total,1886);
  assert.equal(calls[0].args.p_conceptos[1].c,'Abono de convenio · Pago 2 de 6');assert.equal(opened[0][5],1886);
  await node('rbGo').onclick();assert.equal(calls.length,1,'does not issue a second folio on double-click');
});
test('PDF copy preserves paid installment, escapes text and does not show a misleading saldo',()=>{
  const {c}=setup();let rendered='';c.window={open:()=>({document:{write:s=>rendered=s,close(){}}})};vm.runInContext(receipt,c);
  c.abrirRecibo(123,'Ana & Luis','A-101','23/12/2026',[{c:'Abono de convenio · Pago 2 de 6',m:1371,tipo:'abono_convenio'}],1371,'Transferencia',cv,true);
  assert.match(rendered,/Pago 2 de 6/);assert.match(rendered,/Ana &amp; Luis/);assert.match(rendered,/1,371\.00/);assert.doesNotMatch(rendered,/Saldo del convenio/);
});
