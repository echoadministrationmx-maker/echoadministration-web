-- Todo el archivo A11 CONTROL PAGOS Ac.xlsx se recibió como historial pagado a CADU.
-- La clasificación inicial por periodo (octubre-diciembre de 2026) no identifica al receptor del pago.
-- Sólo corrige los registros importados no modificados manualmente; conserva la bitácora.
with corregidos as (
  update echo_privado.operaciones_historial_m60
  set destino='CADU',editado_por='Corrección de origen del Excel',editado_at=now()
  where fuente='A11 CONTROL PAGOS Ac.xlsx' and tipo='mensualidad'
    and destino='Nueva administración' and editado_at is null
  returning id
)
insert into echo_privado.operaciones_historial_m60_ediciones
  (historial_id,destino_anterior,destino_nuevo,editado_por)
select id,'Nueva administración','CADU','Corrección de origen del Excel' from corregidos;
