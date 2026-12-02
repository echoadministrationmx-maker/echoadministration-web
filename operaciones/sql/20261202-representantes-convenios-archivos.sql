-- 2 dic 2026 · Manzanas 60 y 61
-- 1) Portal de representantes de manzana y edificio (solicitud de la 60)
-- 2) Convenios editables con bitácora de cambios
-- 3) Carga de archivos simplificada (categoría + edificio) para administración y presidentes
-- Todo es aditivo: no modifica ni borra datos existentes.

------------------------------------------------------------------
-- 1. Representantes
------------------------------------------------------------------
create table if not exists echo_privado.representantes_m60 (
  id bigint generated always as identity primary key,
  condominio_id bigint not null references public.condominios(id),
  usuario text not null unique,
  nombre text not null,
  rol text not null check (rol in ('edificio','manzana')),
  alcance text not null,               -- '60-A' para edificio · '60' o '61' para manzana
  telefono text,
  password_hash text not null,
  activo boolean not null default true,
  ultimo_acceso timestamptz,
  creado_por text not null,
  creado_at timestamptz not null default now()
);
alter table echo_privado.representantes_m60 enable row level security;
revoke all on echo_privado.representantes_m60 from public, anon, authenticated;

create or replace function echo_privado.rep_m60(p_user text, p_password text)
returns echo_privado.representantes_m60 language sql stable set search_path = pg_catalog as $$
  select r from echo_privado.representantes_m60 r
  where r.usuario = lower(btrim(p_user)) and r.activo and coalesce(p_password,'') <> ''
    and extensions.crypt(p_password, r.password_hash) = r.password_hash
  limit 1;
$$;

create or replace function echo_privado.rep_alcance(r echo_privado.representantes_m60, p_edificio text)
returns boolean language sql immutable set search_path = pg_catalog as $$
  select r.id is not null and p_edificio is not null and case
    when r.rol = 'edificio' then p_edificio = r.alcance
    else p_edificio like r.alcance || '-%' end;
$$;

-- Incidencias y archivos: saber de qué edificio vienen y quién las reportó.
alter table echo_privado.operaciones_registros_locales add column if not exists edificio text;
alter table echo_privado.operaciones_registros_locales add column if not exists origen text not null default 'administracion';
alter table echo_privado.operaciones_archivos_originales add column if not exists categoria text not null default 'otro';
alter table echo_privado.operaciones_archivos_originales add column if not exists edificio text;
alter table echo_privado.operaciones_archivos_originales add column if not exists origen text not null default 'administracion';
alter table echo_privado.operaciones_archivos_originales add column if not exists tipo_mime text;
create index if not exists operaciones_archivos_originales_cond_idx
  on echo_privado.operaciones_archivos_originales(condominio_id, creado_at desc);

-- Administración: alta, baja y restablecimiento de representantes.
create or replace function public.pg_operaciones_representantes_m60(
  p_user text, p_password text, p_condominio bigint, p_cambio jsonb default null
) returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  admin public.admins := echo_privado.operaciones_admin(p_user,p_password);
  accion text := p_cambio->>'accion';
  v_usuario text := lower(btrim(coalesce(p_cambio->>'usuario','')));
  v_nombre text := btrim(coalesce(p_cambio->>'nombre',''));
  v_rol text := p_cambio->>'rol';
  v_alcance text := upper(btrim(coalesce(p_cambio->>'alcance','')));
  v_tel text := nullif(btrim(coalesce(p_cambio->>'telefono','')),'');
  v_clave text; v_id bigint;
begin
  if p_condominio <> 3 or not echo_privado.operaciones_acceso(admin,p_condominio) then
    return jsonb_build_object('ok',false,'error','Acceso no autorizado.');
  end if;
  if accion = 'crear' then
    if v_usuario !~ '^r(60|61)[.][a-z0-9][a-z0-9._-]{2,40}$'
      or char_length(v_nombre) not between 3 and 100
      or coalesce(v_rol,'') not in ('edificio','manzana')
      or char_length(coalesce(v_tel,'')) > 25 then
      return jsonb_build_object('ok',false,'error','Revisa nombre, usuario (ej. r60.juan.perez), tipo y teléfono.');
    end if;
    if v_rol = 'manzana' and v_alcance not in ('60','61') then
      return jsonb_build_object('ok',false,'error','La manzana debe ser 60 o 61.');
    end if;
    if v_rol = 'edificio' and not exists(select 1 from public.unidades u
        where u.condominio_id = 3 and u.activa and u.edificio = v_alcance) then
      return jsonb_build_object('ok',false,'error','Ese edificio no existe en las manzanas 60 y 61.');
    end if;
    v_clave := encode(extensions.gen_random_bytes(6),'hex');
    insert into echo_privado.representantes_m60(condominio_id,usuario,nombre,rol,alcance,telefono,password_hash,creado_por)
    values (3,v_usuario,v_nombre,v_rol,v_alcance,v_tel,extensions.crypt(v_clave,extensions.gen_salt('bf',8)),admin.user_id)
    on conflict (usuario) do nothing returning id into v_id;
    if v_id is null then return jsonb_build_object('ok',false,'error','Ese usuario ya existe.'); end if;
  elsif accion in ('revocar','restablecer') then
    if accion = 'restablecer' then v_clave := encode(extensions.gen_random_bytes(6),'hex'); end if;
    update echo_privado.representantes_m60 r
      set activo = (accion = 'restablecer'),
          password_hash = case when accion = 'restablecer'
            then extensions.crypt(v_clave,extensions.gen_salt('bf',8)) else r.password_hash end
      where r.condominio_id = 3 and r.usuario = v_usuario returning r.id into v_id;
    if v_id is null then return jsonb_build_object('ok',false,'error','Representante no encontrado.'); end if;
  elsif p_cambio is not null then
    return jsonb_build_object('ok',false,'error','Acción inválida.');
  end if;
  return jsonb_build_object('ok',true,'usuario',v_usuario,'clave',v_clave,
    'edificios',(select jsonb_agg(distinct u.edificio order by u.edificio) from public.unidades u where u.condominio_id=3 and u.activa),
    'representantes',coalesce((select jsonb_agg(jsonb_build_object('usuario',r.usuario,'nombre',r.nombre,'rol',r.rol,
      'alcance',r.alcance,'telefono',r.telefono,'activo',r.activo,'ultimo_acceso',r.ultimo_acceso,'creado_at',r.creado_at)
      order by r.alcance, r.nombre) from echo_privado.representantes_m60 r where r.condominio_id=3),'[]'::jsonb));
end;
$$;
revoke all on function public.pg_operaciones_representantes_m60(text,text,bigint,jsonb) from public;
grant execute on function public.pg_operaciones_representantes_m60(text,text,bigint,jsonb) to anon, authenticated;

-- Portal de representantes: lectura de su alcance.
create or replace function public.pg_rep_panel(p_user text, p_password text, p_anio integer default null)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  r echo_privado.representantes_m60 := echo_privado.rep_m60(p_user,p_password);
  hoy date := (now() at time zone 'America/Cancun')::date;
  v_anio integer := coalesce(p_anio, extract(year from hoy)::integer);
begin
  if r.id is null then return jsonb_build_object('ok',false,'error','Usuario o contraseña incorrectos.'); end if;
  if v_anio not between 2022 and 2100 then v_anio := extract(year from hoy)::integer; end if;
  update echo_privado.representantes_m60 set ultimo_acceso = now() where id = r.id;
  return jsonb_build_object('ok',true,'hoy',hoy,'anio',v_anio,
    'perfil',jsonb_build_object('usuario',r.usuario,'nombre',r.nombre,'rol',r.rol,'alcance',r.alcance),
    'unidades',coalesce((select jsonb_agg(to_jsonb(x) order by x.edificio, x.numero) from (
      select u.id, u.edificio, u.numero,
        -- Solo iniciales del titular: el representante ve el estado, no datos personales.
        (select string_agg(left(w,1)||'.',' ') from regexp_split_to_table(btrim(coalesce(p.nombre,'')),'\s+') w where w<>'') as iniciales,
        exists(select 1 from echo_privado.operaciones_convenios_m60 c where c.unidad_id=u.id and c.estado='activo') as convenio,
        coalesce((select jsonb_object_agg(extract(month from h.periodo)::integer::text, h.destino)
          from echo_privado.operaciones_historial_m60 h
          where h.unidad_id=u.id and h.tipo='mensualidad'
            and h.periodo >= make_date(v_anio,1,1) and h.periodo < make_date(v_anio+1,1,1)),'{}'::jsonb) as pagos
      from public.unidades u
      left join lateral (select pr.nombre from echo_privado.operaciones_titularidades t
        join echo_privado.operaciones_propietarios pr on pr.id=t.propietario_id
        where t.unidad_id=u.id and pr.condominio_id=3 order by pr.id limit 1) p on true
      where u.condominio_id=3 and u.activa and echo_privado.rep_alcance(r,u.edificio)
    ) x),'[]'::jsonb),
    'avisos',coalesce((select jsonb_agg(jsonb_build_object('titulo',a.titulo,'mensaje',a.mensaje,'tipo',a.tipo,'fecha',a.creado_at) order by a.creado_at desc)
      from (select * from echo_privado.operaciones_avisos_m60 where condominio_id=3 and activo order by creado_at desc limit 15) a),'[]'::jsonb),
    'incidencias',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'fecha',l.fecha,'titulo',l.titulo,'descripcion',l.descripcion,
      'estado',l.estado,'edificio',l.edificio,'origen',l.origen) order by l.fecha desc, l.id desc)
      from (select * from echo_privado.operaciones_registros_locales where condominio_id=3 and tipo='incidencia'
        and echo_privado.rep_alcance(r,edificio) order by fecha desc, id desc limit 60) l),'[]'::jsonb),
    'archivos',coalesce((select jsonb_agg(jsonb_build_object('id',f.id,'nombre',f.nombre,'categoria',f.categoria,'edificio',f.edificio,
      'fecha',f.creado_at,'bytes',octet_length(f.contenido),'origen',f.origen,'mio',f.usuario='rep:'||r.usuario) order by f.creado_at desc)
      from echo_privado.operaciones_archivos_originales f
      where f.condominio_id=3 and (echo_privado.rep_alcance(r,f.edificio) or (f.edificio is null and f.categoria in ('acta','reglamento','comunicado')))),'[]'::jsonb),
    'pago',(select jsonb_build_object('cuota',i.cuota_mensual,'banco',i.banco,'clabe',i.clabe,'cuenta',i.cuenta_deposito,
      'telefono',i.telefono_contacto,'correo',i.correo_contacto) from echo_privado.operaciones_pago_info_m60 i limit 1));
end;
$$;
revoke all on function public.pg_rep_panel(text,text,integer) from public;
grant execute on function public.pg_rep_panel(text,text,integer) to anon, authenticated;

-- Portal de representantes: acciones (reportar, subir, descargar, cambiar contraseña).
create or replace function public.pg_rep_accion(p_user text, p_password text, p_cambio jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  r echo_privado.representantes_m60 := echo_privado.rep_m60(p_user,p_password);
  accion text := p_cambio->>'accion';
  v_edificio text := upper(btrim(coalesce(p_cambio->>'edificio','')));
  v_titulo text := btrim(coalesce(p_cambio->>'titulo',''));
  v_desc text := nullif(btrim(coalesce(p_cambio->>'descripcion','')),'');
  v_cat text := coalesce(p_cambio->>'categoria','otro');
  b bytea; f echo_privado.operaciones_archivos_originales; v_id bigint;
  hoy date := (now() at time zone 'America/Cancun')::date;
begin
  if r.id is null then return jsonb_build_object('ok',false,'error','Tu sesión expiró. Vuelve a entrar.'); end if;
  if r.rol = 'edificio' and v_edificio = '' then v_edificio := r.alcance; end if;
  if accion = 'incidencia' then
    if char_length(v_titulo) not between 4 and 120 or char_length(coalesce(v_desc,'')) > 1500
      or not echo_privado.rep_alcance(r,v_edificio)
      or not exists(select 1 from public.unidades u where u.condominio_id=3 and u.edificio=v_edificio) then
      return jsonb_build_object('ok',false,'error','Escribe un título de al menos 4 letras y elige un edificio de tu alcance.');
    end if;
    insert into echo_privado.operaciones_registros_locales(condominio_id,tipo,fecha,titulo,referencia,descripcion,estado,creado_por,edificio,origen)
    values (3,'incidencia',hoy,v_titulo,'Edificio '||v_edificio||' · reportó '||r.nombre,v_desc,'pendiente','rep:'||r.usuario,v_edificio,'representante')
    returning id into v_id;
    return jsonb_build_object('ok',true,'id',v_id);
  elsif accion = 'subir' then
    if v_cat not in ('acta','comprobante','foto','cotizacion','reglamento','comunicado','otro') then v_cat := 'otro'; end if;
    if char_length(coalesce(p_cambio->>'nombre','')) not between 1 and 200 or p_cambio->>'contenido' is null
      or length(p_cambio->>'contenido') > 13981016 or not echo_privado.rep_alcance(r,v_edificio) then
      return jsonb_build_object('ok',false,'error','Archivo inválido (máximo 10 MB) o edificio fuera de tu alcance.');
    end if;
    begin b := decode(p_cambio->>'contenido','base64');
    exception when others then return jsonb_build_object('ok',false,'error','No se pudo leer el archivo.'); end;
    if octet_length(b) > 10485760 then return jsonb_build_object('ok',false,'error','El archivo supera 10 MB.'); end if;
    insert into echo_privado.operaciones_archivos_originales(condominio_id,nombre,contenido,usuario,categoria,edificio,origen,tipo_mime)
    values (3,btrim(p_cambio->>'nombre'),b,'rep:'||r.usuario,v_cat,v_edificio,'representante',left(p_cambio->>'tipo',100))
    returning id into v_id;
    return jsonb_build_object('ok',true,'id',v_id);
  elsif accion = 'descargar' then
    select * into f from echo_privado.operaciones_archivos_originales a
      where a.id = nullif(p_cambio->>'id','')::bigint and a.condominio_id=3
        and (echo_privado.rep_alcance(r,a.edificio) or (a.edificio is null and a.categoria in ('acta','reglamento','comunicado')));
    if not found then return jsonb_build_object('ok',false,'error','Archivo no encontrado.'); end if;
    return jsonb_build_object('ok',true,'nombre',f.nombre,'tipo',f.tipo_mime,'contenido',encode(f.contenido,'base64'));
  elsif accion = 'clave' then
    if char_length(coalesce(p_cambio->>'nueva','')) < 8 then
      return jsonb_build_object('ok',false,'error','La nueva contraseña debe tener al menos 8 caracteres.');
    end if;
    update echo_privado.representantes_m60 set password_hash = extensions.crypt(p_cambio->>'nueva',extensions.gen_salt('bf',8)) where id = r.id;
    return jsonb_build_object('ok',true);
  end if;
  return jsonb_build_object('ok',false,'error','Acción inválida.');
end;
$$;
revoke all on function public.pg_rep_accion(text,text,jsonb) from public;
grant execute on function public.pg_rep_accion(text,text,jsonb) to anon, authenticated;

------------------------------------------------------------------
-- 2. Convenios editables (con bitácora)
------------------------------------------------------------------
create table if not exists echo_privado.operaciones_convenios_m60_ediciones (
  id bigint generated always as identity primary key,
  convenio_id bigint not null references echo_privado.operaciones_convenios_m60(id),
  antes jsonb not null,
  despues jsonb not null,
  motivo text,
  editado_por text not null,
  editado_at timestamptz not null default now()
);
alter table echo_privado.operaciones_convenios_m60_ediciones enable row level security;
revoke all on echo_privado.operaciones_convenios_m60_ediciones from public, anon, authenticated;

create or replace function public.pg_operaciones_convenio_editar_m60(
  p_user text, p_password text, p_condominio bigint, p_cambio jsonb
) returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare admin public.admins := echo_privado.operaciones_admin(p_user,p_password);
  c echo_privado.operaciones_convenios_m60; v_plan smallint; v_tipo text; v_fecha date;
  v_saldo numeric; v_monto numeric; v_abono numeric;
begin
  if p_condominio <> 3 or not echo_privado.operaciones_acceso(admin,p_condominio) then
    return jsonb_build_object('ok',false,'error','Acceso no autorizado.');
  end if;
  if coalesce(p_cambio->>'id','') !~ '^[0-9]{1,16}$'
    or coalesce(p_cambio->>'plan','') !~ '^[1-3]$'
    or coalesce(p_cambio->>'saldo','') !~ '^[0-9]{1,9}(\.[0-9]{1,2})?$'
    or coalesce(p_cambio->>'monto','') !~ '^[0-9]{1,9}(\.[0-9]{1,2})?$'
    or coalesce(p_cambio->>'abono','') !~ '^([0-9]{1,9}(\.[0-9]{1,2})?)?$'
    or char_length(coalesce(p_cambio->>'condiciones','')) > 2000
    or char_length(btrim(coalesce(p_cambio->>'motivo',''))) not between 3 and 300 then
    return jsonb_build_object('ok',false,'error','Revisa importes y escribe el motivo del cambio.');
  end if;
  v_saldo := (p_cambio->>'saldo')::numeric; v_monto := (p_cambio->>'monto')::numeric;
  v_abono := nullif(p_cambio->>'abono','')::numeric; v_plan := (p_cambio->>'plan')::smallint;
  if v_monto <= 0 or (v_abono is not null and v_abono <= 0) then
    return jsonb_build_object('ok',false,'error','El monto acordado y el abono deben ser mayores a cero.');
  end if;
  if coalesce(p_cambio->>'fecha','') <> '' then
    begin v_fecha := (p_cambio->>'fecha')::date;
    exception when others then return jsonb_build_object('ok',false,'error','Fecha inválida.'); end;
  end if;
  select * into c from echo_privado.operaciones_convenios_m60 where id=(p_cambio->>'id')::bigint and condominio_id=3 for update;
  if not found then return jsonb_build_object('ok',false,'error','Convenio no encontrado.'); end if;
  select titulo into v_tipo from echo_privado.operaciones_planes_m60 where id=v_plan;
  if v_tipo is null then return jsonb_build_object('ok',false,'error','Plan inválido.'); end if;
  update echo_privado.operaciones_convenios_m60 set plan_id=v_plan,
    tipo = case when v_plan=c.plan_id then c.tipo else v_tipo end,
    saldo_confirmado=v_saldo, monto_acordado=v_monto, abono_mensual=v_abono, proximo_pago=v_fecha,
    condiciones=btrim(coalesce(p_cambio->>'condiciones','')), actualizado_at=now()
    where id=c.id;
  insert into echo_privado.operaciones_convenios_m60_ediciones(convenio_id,antes,despues,motivo,editado_por)
  select c.id, to_jsonb(c), to_jsonb(n), btrim(p_cambio->>'motivo'), admin.user_id
  from echo_privado.operaciones_convenios_m60 n where n.id=c.id;
  return jsonb_build_object('ok',true,'ediciones',coalesce((select jsonb_agg(jsonb_build_object('fecha',e.editado_at,'por',e.editado_por,'motivo',e.motivo) order by e.editado_at desc)
    from echo_privado.operaciones_convenios_m60_ediciones e where e.convenio_id=c.id),'[]'::jsonb));
end;
$$;
revoke all on function public.pg_operaciones_convenio_editar_m60(text,text,bigint,jsonb) from public;
grant execute on function public.pg_operaciones_convenio_editar_m60(text,text,bigint,jsonb) to anon, authenticated;

------------------------------------------------------------------
-- 3. Archivos v2 para administración (categoría, edificio, origen, borrar)
------------------------------------------------------------------
create or replace function public.pg_operaciones_archivos_v2(
  p_user text, p_password text, p_condominio bigint, p_cambio jsonb
) returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare a public.admins := echo_privado.operaciones_admin(p_user,p_password);
  accion text := p_cambio->>'accion'; f echo_privado.operaciones_archivos_originales; b bytea; v_id bigint;
  v_cat text := coalesce(p_cambio->>'categoria','otro');
  v_ed text := nullif(upper(btrim(coalesce(p_cambio->>'edificio',''))),'');
begin
  if not coalesce(echo_privado.operaciones_acceso(a,p_condominio),false) then
    return jsonb_build_object('ok',false,'error','Acceso no autorizado.');
  end if;
  if accion = 'subir' then
    if v_cat not in ('acta','comprobante','foto','cotizacion','reglamento','comunicado','padron','otro') then v_cat := 'otro'; end if;
    if char_length(coalesce(p_cambio->>'nombre','')) not between 1 and 200 or p_cambio->>'contenido' is null
      or length(p_cambio->>'contenido') > 13981016
      or (v_ed is not null and not exists(select 1 from public.unidades u where u.condominio_id=p_condominio and u.edificio=v_ed)) then
      return jsonb_build_object('ok',false,'error','Archivo inválido (máximo 10 MB) o edificio inexistente.');
    end if;
    begin b := decode(p_cambio->>'contenido','base64');
    exception when others then return jsonb_build_object('ok',false,'error','No se pudo leer el archivo.'); end;
    if octet_length(b) > 10485760 then return jsonb_build_object('ok',false,'error','El archivo supera 10 MB.'); end if;
    insert into echo_privado.operaciones_archivos_originales(condominio_id,nombre,contenido,usuario,categoria,edificio,origen,tipo_mime)
    values (p_condominio,btrim(p_cambio->>'nombre'),b,a.user_id,v_cat,v_ed,'administracion',left(p_cambio->>'tipo',100))
    returning id into v_id;
    return jsonb_build_object('ok',true,'id',v_id);
  elsif accion = 'descargar' then
    select * into f from echo_privado.operaciones_archivos_originales where id=nullif(p_cambio->>'id','')::bigint and condominio_id=p_condominio;
    if not found then return jsonb_build_object('ok',false,'error','Archivo no encontrado.'); end if;
    return jsonb_build_object('ok',true,'nombre',f.nombre,'tipo',f.tipo_mime,'contenido',encode(f.contenido,'base64'));
  elsif accion = 'eliminar' then
    delete from echo_privado.operaciones_archivos_originales where id=nullif(p_cambio->>'id','')::bigint and condominio_id=p_condominio;
    if not found then return jsonb_build_object('ok',false,'error','Archivo no encontrado.'); end if;
  elsif accion is distinct from 'listar' then
    return jsonb_build_object('ok',false,'error','Acción inválida.');
  end if;
  return jsonb_build_object('ok',true,'archivos',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'nombre',x.nombre,
    'categoria',x.categoria,'edificio',x.edificio,'origen',x.origen,'usuario',x.usuario,'fecha',x.creado_at,'bytes',octet_length(x.contenido))
    order by x.creado_at desc) from echo_privado.operaciones_archivos_originales x where x.condominio_id=p_condominio),'[]'::jsonb),
    'edificios',(select jsonb_agg(distinct u.edificio order by u.edificio) from public.unidades u where u.condominio_id=p_condominio and u.activa));
end;
$$;
revoke all on function public.pg_operaciones_archivos_v2(text,text,bigint,jsonb) from public;
grant execute on function public.pg_operaciones_archivos_v2(text,text,bigint,jsonb) to anon, authenticated;
