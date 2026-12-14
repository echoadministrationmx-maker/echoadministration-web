-- Módulo "Pagar agua" (MVP): contrato por residente, reporte de pago con comprobante y revisión en operaciones.

create table if not exists public.organismos_servicio(
  codigo text primary key,
  nombre text not null,
  tipo text not null default 'agua',
  url_pago text,
  instrucciones text,
  orden int not null default 100
);
alter table public.organismos_servicio enable row level security;
insert into public.organismos_servicio(codigo,nombre,orden,instrucciones) values
 ('CAPA','CAPA Quintana Roo (CAPANet)',1,'Entra como "Invitado", elige el municipio y pega tu número de contrato.'),
 ('AGUAKAN','Aguakan',2,null),
 ('SACMEX','SACMEX (CDMX)',3,null),
 ('COMAPA','COMAPA Tampico',4,null),
 ('JUMAPAM','JUMAPAM Mazatlán',5,null),
 ('SADM','Agua y Drenaje de Monterrey (SADM)',6,null),
 ('OTRO','Otro organismo',99,null)
on conflict (codigo) do nothing;

create table if not exists public.contratos_servicio(
  id bigint generated always as identity primary key,
  condominio_id int,
  id_residente int not null,
  tipo text not null default 'agua',
  organismo text not null default 'CAPA',
  numero_contrato text not null,
  municipio text,
  titular text,
  actualizado_en timestamptz not null default now(),
  unique(id_residente,tipo)
);
alter table public.contratos_servicio enable row level security;

alter table public.recibos_servicios
  add column if not exists estado text not null default 'pendiente',
  add column if not exists reportado_en timestamptz,
  add column if not exists referencia_pago text,
  add column if not exists revisado_por text,
  add column if not exists revisado_en timestamptz,
  add column if not exists motivo_rechazo text;
update public.recibos_servicios set estado = case when pagado then 'pagado' else 'pendiente' end;
do $$ begin
  alter table public.recibos_servicios add constraint recibos_servicios_estado_chk
    check (estado in ('pendiente','en_revision','pagado','rechazado'));
exception when duplicate_object then null; end $$;

create table if not exists public.comprobantes_servicio(
  id bigint generated always as identity primary key,
  recibo_id bigint not null references public.recibos_servicios(id) on delete cascade,
  mime text not null,
  data text not null,
  created_at timestamptz not null default now()
);
alter table public.comprobantes_servicio enable row level security;
create index if not exists comprobantes_servicio_recibo_idx on public.comprobantes_servicio(recibo_id);

revoke all on public.organismos_servicio, public.contratos_servicio, public.comprobantes_servicio from anon, authenticated;

-- ===== Residente =====
create or replace function public.mi_agua(p_user_id text, p_password text)
returns json language plpgsql security definer set search_path to 'public','extensions','pg_temp' as $f$
declare v_r record; v_u bigint;
begin
  if p_password is null or btrim(p_password)='' then return json_build_object('ok',false); end if;
  select * into v_r from public.residentes where user_id=p_user_id limit 1;
  if v_r is null or v_r.password_hash is null or v_r.password_hash <> extensions.crypt(p_password, v_r.password_hash)
    then return json_build_object('ok',false); end if;
  select id into v_u from public.unidades
   where upper(identificador)=upper(regexp_replace(coalesce(v_r.num,''),'\s+','','g'))||'-'||regexp_replace(coalesce(v_r.departamento,''),'\s+','','g') limit 1;
  return json_build_object('ok',true,
    'contrato',(select row_to_json(c) from (select organismo, numero_contrato, municipio, titular, actualizado_en
       from public.contratos_servicio where id_residente=v_r.id_residente and tipo='agua') c),
    'organismos',coalesce((select json_agg(row_to_json(o) order by o.orden) from (select codigo,nombre,url_pago,instrucciones,orden
       from public.organismos_servicio where tipo='agua') o),'[]'::json),
    'recibos',coalesce((select json_agg(row_to_json(s)) from (
       select rs.id, rs.periodo, rs.consumo, rs.monto, rs.fecha_vencimiento, rs.estado, rs.reportado_en,
              rs.referencia_pago, rs.motivo_rechazo, rs.archivo_url,
              exists(select 1 from public.comprobantes_servicio cs where cs.recibo_id=rs.id) as tiene_comprobante
       from public.recibos_servicios rs
       where rs.tipo='agua' and (rs.id_residente=v_r.id_residente or (v_u is not null and rs.unidad_id=v_u))
       order by rs.periodo desc, rs.id desc limit 24) s),'[]'::json));
end;$f$;

create or replace function public.guardar_mi_contrato_agua(p_user_id text, p_password text, p_organismo text, p_numero text, p_municipio text, p_titular text)
returns json language plpgsql security definer set search_path to 'public','extensions','pg_temp' as $f$
declare v_r record;
begin
  if p_password is null or btrim(p_password)='' then return json_build_object('ok',false); end if;
  select * into v_r from public.residentes where user_id=p_user_id limit 1;
  if v_r is null or v_r.password_hash is null or v_r.password_hash <> extensions.crypt(p_password, v_r.password_hash)
    then return json_build_object('ok',false); end if;
  if coalesce(btrim(p_numero),'')='' or length(btrim(p_numero))>40 then return json_build_object('ok',false,'error','numero'); end if;
  if not exists(select 1 from public.organismos_servicio where codigo=p_organismo) then return json_build_object('ok',false,'error','organismo'); end if;
  insert into public.contratos_servicio(condominio_id,id_residente,tipo,organismo,numero_contrato,municipio,titular)
  values (v_r.condominio_id, v_r.id_residente, 'agua', p_organismo, btrim(p_numero), nullif(btrim(coalesce(p_municipio,'')),''), nullif(btrim(coalesce(p_titular,'')),''))
  on conflict (id_residente,tipo) do update set organismo=excluded.organismo, numero_contrato=excluded.numero_contrato,
     municipio=excluded.municipio, titular=excluded.titular, actualizado_en=now();
  return json_build_object('ok',true);
end;$f$;

create or replace function public.reportar_pago_agua(p_user_id text, p_password text, p_recibo_id bigint, p_periodo text, p_monto numeric,
  p_referencia text, p_mime text, p_data text)
returns json language plpgsql security definer set search_path to 'public','extensions','pg_temp' as $f$
declare v_r record; v_u bigint; v_id bigint; v_rec record;
begin
  if p_password is null or btrim(p_password)='' then return json_build_object('ok',false); end if;
  select * into v_r from public.residentes where user_id=p_user_id limit 1;
  if v_r is null or v_r.password_hash is null or v_r.password_hash <> extensions.crypt(p_password, v_r.password_hash)
    then return json_build_object('ok',false); end if;
  if p_data is null or length(p_data) < 100 or length(p_data) > 4000000 then return json_build_object('ok',false,'error','archivo'); end if;
  if p_mime not in ('image/jpeg','image/png','image/webp','application/pdf') then return json_build_object('ok',false,'error','tipo'); end if;
  select id into v_u from public.unidades
   where upper(identificador)=upper(regexp_replace(coalesce(v_r.num,''),'\s+','','g'))||'-'||regexp_replace(coalesce(v_r.departamento,''),'\s+','','g') limit 1;
  if p_recibo_id is not null then
    select * into v_rec from public.recibos_servicios where id=p_recibo_id and tipo='agua'
      and (id_residente=v_r.id_residente or (v_u is not null and unidad_id=v_u));
    if v_rec is null then return json_build_object('ok',false,'error','recibo'); end if;
    if v_rec.estado='pagado' then return json_build_object('ok',false,'error','pagado'); end if;
    v_id := v_rec.id;
    update public.recibos_servicios set estado='en_revision', reportado_en=now(),
      referencia_pago=nullif(btrim(coalesce(p_referencia,'')),''), motivo_rechazo=null,
      monto=case when coalesce(monto,0)=0 and coalesce(p_monto,0)>0 then p_monto else monto end
    where id=v_id;
  else
    if coalesce(btrim(p_periodo),'')='' or coalesce(p_monto,0)<=0 then return json_build_object('ok',false,'error','datos'); end if;
    insert into public.recibos_servicios(condominio_id,unidad_id,id_residente,tipo,periodo,monto,estado,reportado_en,referencia_pago,creado_por)
    values (coalesce(v_r.condominio_id,1), v_u, v_r.id_residente, 'agua', btrim(p_periodo), p_monto, 'en_revision', now(),
            nullif(btrim(coalesce(p_referencia,'')),''), 'residente')
    returning id into v_id;
  end if;
  delete from public.comprobantes_servicio where recibo_id=v_id;
  insert into public.comprobantes_servicio(recibo_id,mime,data) values (v_id,p_mime,p_data);
  return json_build_object('ok',true,'id',v_id);
end;$f$;

-- ===== Operaciones (Manzana 80, igual que el resto de Luz y agua) =====
create or replace function public.pg_recibos_servicios(p_user text, p_password text, p_condominio integer default 1, p_periodo text default null)
returns json language plpgsql security definer set search_path to 'public','extensions','pg_temp' as $f$
declare v_hash text;
begin
  if p_password is null or btrim(p_password) = '' then return json_build_object('ok',false); end if;
  select password_hash into v_hash from public.admins where user_id=p_user limit 1;
  if v_hash is null or v_hash <> extensions.crypt(p_password, v_hash) then return json_build_object('ok',false); end if;
  if not echo_privado.operaciones_acceso((select a from public.admins a where a.user_id=p_user),coalesce(p_condominio,1)) then
    return json_build_object('ok',false);
  end if;
  return json_build_object('ok',true,
    'recibos', coalesce((select json_agg(row_to_json(t)) from (
      select rs.id, rs.tipo, rs.periodo, rs.consumo, rs.monto, rs.fecha_vencimiento, rs.pagado, rs.archivo_url,
             coalesce(u.identificador,'Áreas comunes') as ident, r.nombre_completo as propietario, rs.creado_por,
             rs.estado, rs.reportado_en, rs.referencia_pago, rs.motivo_rechazo,
             exists(select 1 from public.comprobantes_servicio cs where cs.recibo_id=rs.id) as tiene_comprobante,
             (select c.organismo||' · '||c.numero_contrato from public.contratos_servicio c
               where c.id_residente=rs.id_residente and c.tipo=rs.tipo) as contrato
      from public.recibos_servicios rs
      left join public.unidades u on u.id=rs.unidad_id
      left join public.residentes r on r.id_residente=rs.id_residente
      where rs.condominio_id=p_condominio and (p_periodo is null or rs.periodo=p_periodo)
      order by (rs.estado='en_revision') desc, rs.periodo desc, rs.id desc limit 300) t),'[]'::json),
    'resumen', (select json_build_object(
      'total', coalesce(sum(monto),0),
      'luz', coalesce(sum(monto) filter (where tipo='luz'),0),
      'agua', coalesce(sum(monto) filter (where tipo='agua'),0),
      'pendiente', coalesce(sum(monto) filter (where not pagado),0),
      'revision', count(*) filter (where estado='en_revision'),
      'num', count(*))
      from public.recibos_servicios where condominio_id=p_condominio and (p_periodo is null or periodo=p_periodo)),
    'periodos', coalesce((select json_agg(distinct periodo order by periodo desc) from public.recibos_servicios where condominio_id=p_condominio),'[]'::json),
    'organismos', coalesce((select json_agg(row_to_json(o) order by o.orden) from (select codigo,nombre,url_pago,orden from public.organismos_servicio) o),'[]'::json),
    'contratos', (select count(*) from public.contratos_servicio where condominio_id=p_condominio and tipo='agua'));
end;$f$;

create or replace function public.pg_recibo_servicio_estado(p_user text, p_password text, p_id bigint, p_pagado boolean)
returns json language plpgsql security definer set search_path to 'public','extensions','pg_temp' as $f$
declare v_hash text;
begin
  if p_password is null or btrim(p_password) = '' then return json_build_object('ok',false); end if;
  select password_hash into v_hash from public.admins where user_id=p_user limit 1;
  if v_hash is null or v_hash <> extensions.crypt(p_password, v_hash) then return json_build_object('ok',false); end if;
  update public.recibos_servicios set pagado=coalesce(p_pagado,pagado),
    estado=case when coalesce(p_pagado,pagado) then 'pagado' else 'pendiente' end,
    revisado_por=p_user, revisado_en=now()
  where id=p_id;
  return json_build_object('ok',true);
end;$f$;

create or replace function public.pg_comprobante_servicio(p_user text, p_password text, p_id bigint)
returns json language plpgsql security definer set search_path to 'public','extensions','pg_temp' as $f$
declare v_hash text; v_c record;
begin
  if p_password is null or btrim(p_password) = '' then return json_build_object('ok',false); end if;
  select password_hash into v_hash from public.admins where user_id=p_user limit 1;
  if v_hash is null or v_hash <> extensions.crypt(p_password, v_hash) then return json_build_object('ok',false); end if;
  if not echo_privado.operaciones_acceso((select a from public.admins a where a.user_id=p_user),
       (select condominio_id from public.recibos_servicios where id=p_id)) then return json_build_object('ok',false); end if;
  select mime, data into v_c from public.comprobantes_servicio where recibo_id=p_id order by id desc limit 1;
  if v_c is null then return json_build_object('ok',false); end if;
  return json_build_object('ok',true,'mime',v_c.mime,'data',v_c.data);
end;$f$;

create or replace function public.pg_revisar_pago_servicio(p_user text, p_password text, p_id bigint, p_aprobar boolean, p_motivo text)
returns json language plpgsql security definer set search_path to 'public','extensions','pg_temp' as $f$
declare v_hash text;
begin
  if p_password is null or btrim(p_password) = '' then return json_build_object('ok',false); end if;
  select password_hash into v_hash from public.admins where user_id=p_user limit 1;
  if v_hash is null or v_hash <> extensions.crypt(p_password, v_hash) then return json_build_object('ok',false); end if;
  if not echo_privado.operaciones_acceso((select a from public.admins a where a.user_id=p_user),
       (select condominio_id from public.recibos_servicios where id=p_id)) then return json_build_object('ok',false); end if;
  update public.recibos_servicios set
    estado=case when p_aprobar then 'pagado' else 'rechazado' end,
    pagado=coalesce(p_aprobar,false),
    motivo_rechazo=case when p_aprobar then null else nullif(btrim(coalesce(p_motivo,'')),'') end,
    revisado_por=p_user, revisado_en=now()
  where id=p_id;
  return json_build_object('ok',true);
end;$f$;

create or replace function public.pg_organismo_url(p_user text, p_password text, p_codigo text, p_url text)
returns json language plpgsql security definer set search_path to 'public','extensions','pg_temp' as $f$
declare v_hash text;
begin
  if p_password is null or btrim(p_password) = '' then return json_build_object('ok',false); end if;
  select password_hash into v_hash from public.admins where user_id=p_user limit 1;
  if v_hash is null or v_hash <> extensions.crypt(p_password, v_hash) then return json_build_object('ok',false); end if;
  if coalesce(btrim(p_url),'')<>'' and btrim(p_url) !~* '^https://' then return json_build_object('ok',false,'error','url'); end if;
  update public.organismos_servicio set url_pago=nullif(btrim(coalesce(p_url,'')),'') where codigo=p_codigo;
  return json_build_object('ok',true);
end;$f$;

revoke all on function public.mi_agua(text,text), public.guardar_mi_contrato_agua(text,text,text,text,text,text),
  public.reportar_pago_agua(text,text,bigint,text,numeric,text,text,text), public.pg_comprobante_servicio(text,text,bigint),
  public.pg_revisar_pago_servicio(text,text,bigint,boolean,text), public.pg_organismo_url(text,text,text,text) from public;
grant execute on function public.mi_agua(text,text), public.guardar_mi_contrato_agua(text,text,text,text,text,text),
  public.reportar_pago_agua(text,text,bigint,text,numeric,text,text,text), public.pg_comprobante_servicio(text,text,bigint),
  public.pg_revisar_pago_servicio(text,text,bigint,boolean,text), public.pg_organismo_url(text,text,text,text) to anon, authenticated;
