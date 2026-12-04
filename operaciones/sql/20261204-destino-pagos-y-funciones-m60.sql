-- 1) M80: a quién se pagó cada cuota (CADU / Nueva administración), editable y con historial.
-- 2) M60: Análisis de cobranza, Histórico por edificio, Llamadas de atención y Gastos e IVA.
-- 3) Llamadas de atención separadas por manzana (antes la lista no filtraba condominio).

-- ============ 1) Destino de pago en M80 ============
alter table public.pagos add column if not exists destino text;
update public.pagos set destino='Nueva administración' where estado='pagado' and destino is null;

create table if not exists echo_privado.pagos_destino_ediciones(
  id bigint generated always as identity primary key,
  id_pago bigint not null,
  destino_anterior text,
  destino_nuevo text not null,
  editado_por text not null,
  editado_at timestamptz not null default now()
);
alter table echo_privado.pagos_destino_ediciones enable row level security;
revoke all on echo_privado.pagos_destino_ediciones from public, anon, authenticated;

-- Todo pago marcado como pagado nace como "Nueva administración"; si se regresa a pendiente, pierde el destino.
create or replace function echo_privado.pagos_destino_auto() returns trigger
language plpgsql set search_path to 'pg_catalog' as $$
begin
  if new.estado='pagado' and new.destino is null then new.destino := 'Nueva administración'; end if;
  if new.estado is distinct from 'pagado' then new.destino := null; end if;
  return new;
end $$;
drop trigger if exists pagos_destino_auto on public.pagos;
create trigger pagos_destino_auto before insert or update of estado, destino on public.pagos
  for each row execute function echo_privado.pagos_destino_auto();

create or replace function public.pg_pagos_destino(p_user text, p_password text, p_ids bigint[], p_destino text) returns jsonb
language plpgsql security definer set search_path to 'pg_catalog' as $$
declare admin public.admins := echo_privado.operaciones_admin(p_user,p_password);
  nuevo text := btrim(coalesce(p_destino,'')); n int := 0; r record;
begin
  if admin.id is null then return jsonb_build_object('ok',false,'error','Sesión inválida.'); end if;
  if char_length(nuevo) not between 2 and 80 then return jsonb_build_object('ok',false,'error','Indica a quién se pagó.'); end if;
  if coalesce(array_length(p_ids,1),0) not between 1 and 200 then return jsonb_build_object('ok',false,'error','Selecciona los pagos.'); end if;
  for r in select p.id_pago, p.destino, coalesce(p.condominio_id,1) c from public.pagos p
           where p.id_pago = any(p_ids) and p.estado='pagado' for update loop
    if not echo_privado.operaciones_acceso(admin, r.c) then continue; end if;
    if r.destino is distinct from nuevo then
      update public.pagos set destino=nuevo where id_pago=r.id_pago;
      insert into echo_privado.pagos_destino_ediciones(id_pago,destino_anterior,destino_nuevo,editado_por)
      values (r.id_pago, r.destino, nuevo, admin.user_id);
      n := n+1;
    end if;
  end loop;
  return jsonb_build_object('ok',true,'actualizados',n);
end $$;
revoke all on function public.pg_pagos_destino(text,text,bigint[],text) from public;
grant execute on function public.pg_pagos_destino(text,text,bigint[],text) to anon, authenticated;

CREATE OR REPLACE FUNCTION public.pg_pagados_unidad(p_user text, p_password text, p_id_residente integer)
 RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
declare v_hash text;
begin
  if p_password is null or btrim(p_password) = '' then return json_build_object('ok',false); end if;
  select password_hash into v_hash from public.admins where user_id=p_user limit 1;
  if v_hash is null or p_password is null or v_hash <> extensions.crypt(p_password, v_hash) then return json_build_object('ok',false); end if;
  return json_build_object('ok',true,
    'pagados', coalesce((select json_agg(row_to_json(t)) from (
      select id_pago, concepto, monto, periodo, fecha_pago, origen, destino
      from public.pagos where id_residente=p_id_residente and estado='pagado'
      order by fecha_pago desc nulls last, periodo desc limit 40) t),'[]'::json),
    'recibos', coalesce((select json_agg(row_to_json(r)) from (
      select folio, total, forma_pago, created_at, estado, conceptos, email_enviado_a
      from public.recibos where id_residente=p_id_residente order by folio desc limit 20) r),'[]'::json));
end;$function$;

-- ============ 2a) Gastos e IVA para cualquier manzana ============
CREATE OR REPLACE FUNCTION public.pg_gastos(p_user text, p_password text, p_condominio integer DEFAULT 1, p_anio integer DEFAULT NULL::integer, p_mes integer DEFAULT NULL::integer)
 RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
declare admin public.admins := echo_privado.operaciones_admin(p_user,p_password); v_y int; v_m int; v_cod text;
begin
  if admin.id is null or not echo_privado.operaciones_acceso(admin,coalesce(p_condominio,1)) then return json_build_object('ok',false); end if;
  select codigo into v_cod from public.condominios where id=coalesce(p_condominio,1);
  v_y := coalesce(p_anio, extract(year from current_date)::int);
  v_m := coalesce(p_mes, extract(month from current_date)::int);
  return json_build_object('ok',true,'anio',v_y,'mes',v_m,
    'gastos', coalesce((select json_agg(row_to_json(t)) from (
      select id, fecha, proveedor, concepto, categoria, subtotal, iva, total, facturado, uuid_cfdi, forma_pago, creado_por
      from public.gastos_operacion
      where condominio_id=p_condominio and extract(year from fecha)=v_y and extract(month from fecha)=v_m
      order by fecha desc, id desc) t),'[]'::json),
    'resumen', (select json_build_object(
        'total_gastos', coalesce(sum(total),0), 'subtotal', coalesce(sum(subtotal),0),
        'iva_acreditable', coalesce(sum(iva) filter (where facturado),0),
        'sin_factura', coalesce(sum(total) filter (where not facturado),0),
        'cuenta_facturados', count(*) filter (where facturado), 'cuenta_pendientes', count(*) filter (where not facturado)
      ) from public.gastos_operacion
      where condominio_id=p_condominio and extract(year from fecha)=v_y and extract(month from fecha)=v_m),
    'por_categoria', coalesce((select json_agg(row_to_json(c)) from (
      select categoria, sum(total) as total, count(*) as num from public.gastos_operacion
      where condominio_id=p_condominio and extract(year from fecha)=v_y and extract(month from fecha)=v_m
      group by categoria order by sum(total) desc) c),'[]'::json),
    -- Ingresos = lo que recibió la nueva administración; lo pagado a CADU se reporta aparte.
    'ingresos_mes', case when v_cod='M60' then
        (select coalesce(sum(h.monto),0) from echo_privado.operaciones_historial_m60 h join public.unidades u on u.id=h.unidad_id
         where u.condominio_id=p_condominio and h.tipo='mensualidad' and h.destino<>'CADU' and extract(year from h.fecha_pago)=v_y and extract(month from h.fecha_pago)=v_m)
      else (select coalesce(sum(monto),0) from public.pagos
         where coalesce(condominio_id,1)=p_condominio and estado='pagado' and coalesce(destino,'')<>'CADU' and extract(year from fecha_pago)=v_y and extract(month from fecha_pago)=v_m) end,
    'ingresos_cadu', case when v_cod='M60' then
        (select coalesce(sum(h.monto),0) from echo_privado.operaciones_historial_m60 h join public.unidades u on u.id=h.unidad_id
         where u.condominio_id=p_condominio and h.tipo='mensualidad' and h.destino='CADU' and extract(year from h.fecha_pago)=v_y and extract(month from h.fecha_pago)=v_m)
      else (select coalesce(sum(monto),0) from public.pagos
         where coalesce(condominio_id,1)=p_condominio and estado='pagado' and destino='CADU' and extract(year from fecha_pago)=v_y and extract(month from fecha_pago)=v_m) end);
end;$function$;

CREATE OR REPLACE FUNCTION public.pg_crear_gasto(p_user text, p_password text, p_condominio integer, p_fecha date, p_proveedor text, p_concepto text, p_categoria text, p_subtotal numeric, p_iva numeric, p_facturado boolean, p_uuid text, p_forma text, p_notas text)
 RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
declare admin public.admins := echo_privado.operaciones_admin(p_user,p_password);
begin
  if admin.id is null or not echo_privado.operaciones_acceso(admin,coalesce(p_condominio,1)) then return json_build_object('ok',false); end if;
  if coalesce(trim(p_concepto),'')='' or coalesce(p_subtotal,0)<=0 then return json_build_object('ok',false,'error','datos incompletos'); end if;
  insert into public.gastos_operacion(condominio_id, fecha, proveedor, concepto, categoria, subtotal, iva, total,
      facturado, uuid_cfdi, forma_pago, notas, creado_por)
  values (coalesce(p_condominio,1), coalesce(p_fecha,current_date), nullif(trim(p_proveedor),''), trim(p_concepto),
      coalesce(nullif(trim(p_categoria),''),'operativo'), p_subtotal, coalesce(p_iva,0),
      p_subtotal + coalesce(p_iva,0), coalesce(p_facturado,false), nullif(trim(p_uuid),''),
      coalesce(nullif(trim(p_forma),''),'Transferencia'), nullif(trim(p_notas),''), admin.user_id);
  return json_build_object('ok',true);
end;$function$;

CREATE OR REPLACE FUNCTION public.pg_borrar_gasto(p_user text, p_password text, p_id bigint)
 RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
declare admin public.admins := echo_privado.operaciones_admin(p_user,p_password); v_c bigint;
begin
  if admin.id is null then return json_build_object('ok',false); end if;
  select condominio_id into v_c from public.gastos_operacion where id=p_id;
  if v_c is null or not echo_privado.operaciones_acceso(admin,v_c) then return json_build_object('ok',false); end if;
  delete from public.gastos_operacion where id=p_id;
  return json_build_object('ok',true);
end;$function$;

-- ============ 3) Llamadas de atención: las de M80 se quedan en M80 ============
CREATE OR REPLACE FUNCTION public.pg_llamadas(p_user text, p_password text, p_flujo text DEFAULT NULL::text)
 RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
declare v_hash text;
begin
  if p_password is null or btrim(p_password) = '' then return json_build_object('ok',false); end if;
  select password_hash into v_hash from public.admins where user_id=p_user limit 1;
  if v_hash is null or p_password is null or v_hash <> extensions.crypt(p_password, v_hash) then return json_build_object('ok',false); end if;
  return json_build_object('ok',true,
    'resumen',(select json_build_object(
       'pendiente_revision',count(*) filter (where flujo='pendiente_revision'),
       'revisada',count(*) filter (where flujo='revisada'),
       'enviada',count(*) filter (where flujo='enviada_admin'),
       'archivada',count(*) filter (where flujo='archivada')) from public.llamadas_atencion where coalesce(condominio_id,1)=1),
    'llamadas', coalesce((select json_agg(row_to_json(t)) from (
      select l.id, l.id_residente, coalesce(l.unidad_ident, l.departamento) as ident, r.nombre_completo,
        r.telefono, r.ocupante_tipo, l.motivo, l.descripcion, l.evidencia_url, l.estado, l.flujo,
        l.observaciones_rosaura, l.fecha_seguimiento, l.revisado_por, l.revisado_at, l.enviado_admin_at,
        l.origen, l.created_at
      from public.llamadas_atencion l left join public.residentes r on r.id_residente=l.id_residente
      where coalesce(l.condominio_id,1)=1 and (p_flujo is null or l.flujo=p_flujo)
      order by case l.flujo when 'pendiente_revision' then 0 when 'revisada' then 1 else 2 end, l.created_at desc
      limit 120) t),'[]'::json));
end;$function$;

CREATE OR REPLACE FUNCTION public.pg_llamadas_admin(p_user text, p_password text)
 RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
declare v_hash text;
begin
  if p_password is null or btrim(p_password) = '' then return json_build_object('ok',false); end if;
  select password_hash into v_hash from public.admins where user_id=p_user limit 1;
  if v_hash is null or p_password is null or v_hash <> extensions.crypt(p_password, v_hash) then return json_build_object('ok',false); end if;
  return json_build_object('ok',true,'llamadas', coalesce((select json_agg(row_to_json(t)) from (
    select l.id, coalesce(l.unidad_ident,l.departamento) as ident, r.nombre_completo, r.ocupante_tipo,
      l.motivo, l.descripcion, l.evidencia_url, l.observaciones_rosaura, l.fecha_seguimiento,
      l.revisado_por, l.enviado_admin_at, l.estado, l.created_at
    from public.llamadas_atencion l left join public.residentes r on r.id_residente=l.id_residente
    where l.flujo='enviada_admin' and coalesce(l.condominio_id,1)=1 order by l.enviado_admin_at desc limit 100) t),'[]'::json));
end;$function$;

CREATE OR REPLACE FUNCTION public.pg_llamada_flujo(p_user text, p_password text, p_id bigint, p_flujo text, p_obs text, p_seguimiento date)
 RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
declare v_hash text;
begin
  if p_password is null or btrim(p_password) = '' then return json_build_object('ok',false); end if;
  select password_hash into v_hash from public.admins where user_id=p_user limit 1;
  if v_hash is null or p_password is null or v_hash <> extensions.crypt(p_password, v_hash) then return json_build_object('ok',false); end if;
  if p_flujo not in ('pendiente_revision','revisada','enviada_admin','archivada') then return json_build_object('ok',false); end if;
  update public.llamadas_atencion
     set flujo=p_flujo,
         observaciones_rosaura=coalesce(nullif(trim(p_obs),''),observaciones_rosaura),
         fecha_seguimiento=coalesce(p_seguimiento,fecha_seguimiento),
         revisado_por=case when p_flujo in ('revisada','enviada_admin') then p_user else revisado_por end,
         revisado_at=case when p_flujo in ('revisada','enviada_admin') then now() else revisado_at end,
         enviado_admin_at=case when p_flujo='enviada_admin' then now() else enviado_admin_at end,
         estado=case when p_flujo='archivada' then 'Resuelta' else estado end
   where id=p_id and coalesce(condominio_id,1)=1;
  return json_build_object('ok',found);
end;$function$;

-- Llamadas para manzanas con padrón por unidad (M60 y las que vengan).
create or replace function public.pg_llamadas_cond(p_user text, p_password text, p_condominio bigint, p_flujo text default null) returns jsonb
language plpgsql security definer set search_path to 'pg_catalog' as $$
declare admin public.admins := echo_privado.operaciones_admin(p_user,p_password);
begin
  if p_condominio=1 or not echo_privado.operaciones_acceso(admin,p_condominio) then return jsonb_build_object('ok',false,'error','Acceso no autorizado.'); end if;
  return jsonb_build_object('ok',true,
    'resumen',(select jsonb_build_object(
       'pendiente_revision',count(*) filter (where flujo='pendiente_revision'),'revisada',count(*) filter (where flujo='revisada'),
       'enviada',count(*) filter (where flujo='enviada_admin'),'archivada',count(*) filter (where flujo='archivada'))
       from public.llamadas_atencion where condominio_id=p_condominio),
    'llamadas', coalesce((select jsonb_agg(to_jsonb(t)) from (
      select l.id, l.unidad_id, l.unidad_ident as ident, p.nombre as nombre_completo, coalesce(p.whatsapp,p.telefono) as telefono,
        null::text as ocupante_tipo, l.motivo, l.descripcion, l.evidencia_url, l.estado, l.flujo, l.observaciones_rosaura,
        l.fecha_seguimiento, l.revisado_por, l.revisado_at, l.enviado_admin_at, l.origen, l.created_at
      from public.llamadas_atencion l
      left join lateral (select pp.nombre, pp.whatsapp, pp.telefono from echo_privado.operaciones_titularidades t
        join echo_privado.operaciones_propietarios pp on pp.id=t.propietario_id where t.unidad_id=l.unidad_id order by pp.id limit 1) p on true
      where l.condominio_id=p_condominio and (p_flujo is null or l.flujo=p_flujo)
      order by case l.flujo when 'pendiente_revision' then 0 when 'revisada' then 1 else 2 end, l.created_at desc
      limit 120) t),'[]'::jsonb));
end $$;

create or replace function public.pg_crear_llamada_cond(p_user text, p_password text, p_condominio bigint, p_unidad bigint, p_motivo text, p_descripcion text, p_evidencia text, p_seguimiento date, p_origen text default 'operaciones') returns jsonb
language plpgsql security definer set search_path to 'pg_catalog' as $$
declare admin public.admins := echo_privado.operaciones_admin(p_user,p_password); u public.unidades; v_id bigint;
begin
  if p_condominio=1 or not echo_privado.operaciones_acceso(admin,p_condominio) then return jsonb_build_object('ok',false,'error','Acceso no autorizado.'); end if;
  select * into u from public.unidades where id=p_unidad and condominio_id=p_condominio and activa;
  if u.id is null then return jsonb_build_object('ok',false,'error','Unidad no encontrada.'); end if;
  if coalesce(btrim(p_motivo),'')='' or coalesce(btrim(p_descripcion),'')='' then return jsonb_build_object('ok',false,'error','Motivo y descripción son obligatorios.'); end if;
  insert into public.llamadas_atencion(condominio_id, unidad_id, unidad_ident, departamento, motivo, descripcion, estado, flujo, evidencia_url, fecha_seguimiento, origen)
  values (p_condominio, u.id, upper(btrim(u.edificio))||'-'||btrim(u.numero), btrim(u.numero), left(btrim(p_motivo),120), left(btrim(p_descripcion),2000),
    'Activa','pendiente_revision', nullif(btrim(coalesce(p_evidencia,'')),''), p_seguimiento, coalesce(nullif(btrim(p_origen),''),'operaciones'))
  returning id into v_id;
  return jsonb_build_object('ok',true,'id',v_id);
end $$;

create or replace function public.pg_llamada_flujo_cond(p_user text, p_password text, p_condominio bigint, p_id bigint, p_flujo text, p_obs text, p_seguimiento date) returns jsonb
language plpgsql security definer set search_path to 'pg_catalog' as $$
declare admin public.admins := echo_privado.operaciones_admin(p_user,p_password);
begin
  if p_condominio=1 or not echo_privado.operaciones_acceso(admin,p_condominio) then return jsonb_build_object('ok',false); end if;
  if p_flujo not in ('pendiente_revision','revisada','enviada_admin','archivada') then return jsonb_build_object('ok',false); end if;
  update public.llamadas_atencion
     set flujo=p_flujo, observaciones_rosaura=coalesce(nullif(btrim(p_obs),''),observaciones_rosaura),
         fecha_seguimiento=coalesce(p_seguimiento,fecha_seguimiento),
         revisado_por=case when p_flujo in ('revisada','enviada_admin') then admin.user_id else revisado_por end,
         revisado_at=case when p_flujo in ('revisada','enviada_admin') then now() else revisado_at end,
         enviado_admin_at=case when p_flujo='enviada_admin' then now() else enviado_admin_at end,
         estado=case when p_flujo='archivada' then 'Resuelta' else estado end
   where id=p_id and condominio_id=p_condominio;
  return jsonb_build_object('ok',found);
end $$;

create or replace function public.pg_unidades_cond(p_user text, p_password text, p_condominio bigint) returns jsonb
language plpgsql stable security definer set search_path to 'pg_catalog' as $$
declare admin public.admins := echo_privado.operaciones_admin(p_user,p_password);
begin
  if not echo_privado.operaciones_acceso(admin,p_condominio) then return jsonb_build_object('ok',false); end if;
  return jsonb_build_object('ok',true,'unidades',coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'ident',upper(btrim(u.edificio))||'-'||btrim(u.numero),'nombre',p.nombre)
      order by u.edificio, lpad(regexp_replace(u.numero,'\D','','g'),4,'0'))
    from public.unidades u left join lateral (select pp.nombre from echo_privado.operaciones_titularidades t
      join echo_privado.operaciones_propietarios pp on pp.id=t.propietario_id where t.unidad_id=u.id order by pp.id limit 1) p on true
    where u.condominio_id=p_condominio and u.activa),'[]'::jsonb));
end $$;

-- ============ 2b) Análisis de cobranza M60 (mismo formato que M80) ============
-- La cartera histórica se cuenta desde enero 2026 (mismo criterio que la leyenda de la alberca).
create or replace function public.pg_analisis_m60(p_user text, p_password text, p_condominio bigint, p_anio int, p_mes int) returns jsonb
language plpgsql stable security definer set search_path to 'pg_catalog' as $$
declare admin public.admins := echo_privado.operaciones_admin(p_user,p_password);
  m0 date; cuota numeric; desde date := date '2026-01-01';
begin
  if p_condominio=1 or not echo_privado.operaciones_acceso(admin,p_condominio) or p_mes not between 1 and 12 or p_anio not between 2022 and 2100 then
    return jsonb_build_object('ok',false,'error','Acceso o periodo inválido.'); end if;
  m0 := make_date(p_anio,p_mes,1);
  select coalesce(cuota_ordinaria,500) into cuota from public.condominios where id=p_condominio;
  return (
  with u as (select x.id, upper(btrim(x.edificio)) edificio from public.unidades x where x.condominio_id=p_condominio and x.activa),
  h as (select h.* from echo_privado.operaciones_historial_m60 h join u on u.id=h.unidad_id where h.tipo='mensualidad'),
  per as (
    select u.id, u.edificio,
      exists(select 1 from h where h.unidad_id=u.id and date_trunc('month',h.periodo)=m0) pago_mes,
      coalesce((select sum(h.monto) from h where h.unidad_id=u.id and date_trunc('month',h.periodo)=m0),0) cobrado_mes,
      (select count(*) from generate_series(greatest(desde, date '2022-10-01'), (m0 - interval '1 month')::date, interval '1 month') g
         where not exists(select 1 from h where h.unidad_id=u.id and date_trunc('month',h.periodo)=g))::int meses_hist,
      (select min(g)::date from generate_series(greatest(desde, date '2022-10-01'), (m0 - interval '1 month')::date, interval '1 month') g
         where not exists(select 1 from h where h.unidad_id=u.id and date_trunc('month',h.periodo)=g)) mas_viejo,
      exists(select 1 from echo_privado.operaciones_convenios_m60 c where c.unidad_id=u.id and coalesce(c.estado,'') not in ('cancelado','cerrado','liquidado','cumplido')) convenio,
      coalesce((select sum(c.monto_acordado) from echo_privado.operaciones_convenios_m60 c where c.unidad_id=u.id and coalesce(c.estado,'') not in ('cancelado','cerrado','liquidado','cumplido')),0) saldo_conv
    from u),
  caja as (select h.* from h where extract(year from h.fecha_pago)=p_anio and extract(month from h.fecha_pago)=p_mes)
  select jsonb_build_object('ok',true,'anio',p_anio,'mes',p_mes,'cartera_desde',desde,
    'global',(select jsonb_build_object(
      'unidades',count(*),'facturadas',count(*),'ideal_mes',count(*)*cuota,
      'cobrado_mes',sum(cobrado_mes),'pagaron_mes',count(*) filter (where pago_mes),
      'deben_mes',count(*) filter (where not pago_mes),'pendiente_mes',count(*) filter (where not pago_mes)*cuota,
      'pct_mes',case when count(*)>0 then round(100.0*count(*) filter (where pago_mes)/count(*),1) else 0 end,
      'adeudo_historico',sum(meses_hist)*cuota,'con_historico',count(*) filter (where meses_hist>0),
      'antiguedad_max',coalesce(max((extract(year from age(m0,mas_viejo))*12+extract(month from age(m0,mas_viejo)))::int),0),
      'adeudo_total',sum(meses_hist)*cuota + count(*) filter (where not pago_mes)*cuota,
      'al_corriente',count(*) filter (where meses_hist=0 and pago_mes and not convenio),
      'pct_al_corriente',case when count(*)>0 then round(100.0*count(*) filter (where meses_hist=0 and pago_mes and not convenio)/count(*),1) else 0 end,
      'con_adeudo',count(*) filter (where (meses_hist>0 or not pago_mes) and not convenio),
      'en_convenio',count(*) filter (where convenio),'saldo_convenios',sum(saldo_conv)) from per),
    'caja',(select jsonb_build_object('total',coalesce(sum(monto),0),'movimientos',count(*),'unidades',count(distinct unidad_id),
      'del_mes',coalesce(sum(monto) filter (where date_trunc('month',periodo)=m0),0),
      'recuperado',coalesce(sum(monto) filter (where periodo<m0),0),'mov_recuperado',count(*) filter (where periodo<m0),
      'nueva_admin',coalesce(sum(monto) filter (where destino<>'CADU'),0),'cadu',coalesce(sum(monto) filter (where destino='CADU'),0)) from caja),
    'edificios',(select coalesce(jsonb_agg(jsonb_build_object('edificio',edificio,'unidades',n,'pagaron_mes',pag,'cobrado',cob,
        'pct',case when n>0 then round(100.0*pag/n,1) else 0 end,'adeudo_historico',hist*cuota,'antiguedad_max',ant,
        'en_convenio',conv,'adeudo_total',hist*cuota+(n-pag)*cuota) order by edificio),'[]'::jsonb)
      from (select edificio,count(*) n,count(*) filter (where pago_mes) pag,sum(cobrado_mes) cob,sum(meses_hist) hist,
              coalesce(max((extract(year from age(m0,mas_viejo))*12+extract(month from age(m0,mas_viejo)))::int),0) ant,
              count(*) filter (where convenio) conv from per group by edificio) e)));
end $$;

-- ============ 2c) Histórico por edificio M60 (formato de pg_reporte_cobranza) ============
create or replace function public.pg_historico_m60(p_user text, p_password text, p_condominio bigint, p_anio int) returns jsonb
language plpgsql stable security definer set search_path to 'pg_catalog' as $$
declare admin public.admins := echo_privado.operaciones_admin(p_user,p_password);
  cuota numeric; hoy date := (now() at time zone 'America/Mexico_City')::date;
begin
  if p_condominio=1 or not echo_privado.operaciones_acceso(admin,p_condominio) or p_anio not between 2022 and 2100 then
    return jsonb_build_object('ok',false,'error','Acceso o año inválido.'); end if;
  select coalesce(cuota_ordinaria,500) into cuota from public.condominios where id=p_condominio;
  return (
  with u as (select x.id, upper(btrim(x.edificio)) edificio from public.unidades x where x.condominio_id=p_condominio and x.activa),
  h as (select h.unidad_id, date_trunc('month',h.periodo)::date periodo, h.monto, h.destino from echo_privado.operaciones_historial_m60 h join u on u.id=h.unidad_id
        where h.tipo='mensualidad' and extract(year from h.periodo)=p_anio),
  em as (select u.edificio, g.mes, count(*) n,
           coalesce(sum((select sum(h.monto) from h where h.unidad_id=u.id and extract(month from h.periodo)=g.mes)),0) cobrado,
           coalesce(sum((select sum(h.monto) from h where h.unidad_id=u.id and extract(month from h.periodo)=g.mes and h.destino='CADU')),0) cadu
         from u cross join generate_series(1,12) g(mes) group by u.edificio, g.mes)
  select jsonb_build_object('ok',true,'anio',p_anio,
    'anios',(select coalesce(jsonb_agg(distinct extract(year from periodo)::int),'[]'::jsonb) from echo_privado.operaciones_historial_m60 where tipo='mensualidad'),
    'edificios',(select coalesce(jsonb_agg(jsonb_build_object('edificio',edificio,'unidades',max_n,'meses',meses) order by edificio),'[]'::jsonb) from (
      select edificio, max(n) max_n, jsonb_agg(
        case when make_date(p_anio,mes,1) > date_trunc('month',hoy)::date then jsonb_build_object('mes',mes,'estado_mes','futuro','cargos',0,'facturado',0,'cobrado',0,'pendiente',0,'sin_registro',0)
             when make_date(p_anio,mes,1) < date '2022-10-01' then jsonb_build_object('mes',mes,'estado_mes','sin_cargos','cargos',0,'facturado',0,'cobrado',0,'pendiente',0,'sin_registro',0)
             else jsonb_build_object('mes',mes,'estado_mes','normal','cargos',n,'facturado',n*cuota,'cobrado',cobrado,'cobrado_cadu',cadu,
               'pendiente',greatest(n*cuota-cobrado,0),'sin_registro',0,'pct',case when n>0 then round(100.0*cobrado/(n*cuota),1) else 0 end) end order by mes) meses
      from em group by edificio) e)));
end $$;

revoke all on function public.pg_llamadas_cond(text,text,bigint,text), public.pg_crear_llamada_cond(text,text,bigint,bigint,text,text,text,date,text),
  public.pg_llamada_flujo_cond(text,text,bigint,bigint,text,text,date), public.pg_unidades_cond(text,text,bigint),
  public.pg_analisis_m60(text,text,bigint,int,int), public.pg_historico_m60(text,text,bigint,int) from public;
grant execute on function public.pg_llamadas_cond(text,text,bigint,text), public.pg_crear_llamada_cond(text,text,bigint,bigint,text,text,text,date,text),
  public.pg_llamada_flujo_cond(text,text,bigint,bigint,text,text,date), public.pg_unidades_cond(text,text,bigint),
  public.pg_analisis_m60(text,text,bigint,int,int), public.pg_historico_m60(text,text,bigint,int) to anon, authenticated;

-- Marcar gasto como facturado: mismo acceso por manzana (incluye usuarios locales de M60).
CREATE OR REPLACE FUNCTION public.pg_marcar_facturado(p_user text, p_password text, p_id bigint, p_facturado boolean, p_uuid text)
 RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
declare admin public.admins := echo_privado.operaciones_admin(p_user,p_password); v_c bigint;
begin
  if admin.id is null then return json_build_object('ok',false); end if;
  select condominio_id into v_c from public.gastos_operacion where id=p_id;
  if v_c is null or not echo_privado.operaciones_acceso(admin,v_c) then return json_build_object('ok',false); end if;
  update public.gastos_operacion set facturado=coalesce(p_facturado,false),
    uuid_cfdi=case when coalesce(p_facturado,false) then coalesce(nullif(trim(p_uuid),''),uuid_cfdi) else null end
  where id=p_id;
  return json_build_object('ok',true);
end;$function$;

-- NOTA DE APLICACIÓN (2026-12-04): en producción NO se reemplazaron las funciones existentes ni se corrió el
-- UPDATE/trigger de pagos (Supabase pedía confirmación). Se crearon versiones nuevas que usa el panel:
-- pg_pagados_unidad_v2, pg_gastos_v2, pg_crear_gasto_v2, pg_borrar_gasto_v2, pg_marcar_facturado_v2,
-- pg_llamadas_m80, pg_llamada_flujo_m80, pg_llamadas_admin_m80. Un pago con destino NULL cuenta como Echo.
