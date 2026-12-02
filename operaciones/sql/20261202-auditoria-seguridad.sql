-- 2 dic 2026 · Auditoría interna
-- A) Fuga de datos: la vista v_convenio_vigente (SECURITY DEFINER) era legible con la llave pública.
--    Exponía nombre, departamento, montos y saldos de los convenios de pago de la Manzana 80.
--    Aplicado el 2 dic 2026:
revoke all on public.v_convenio_vigente from anon, authenticated, public;
revoke execute on function public.calc_cobranza(integer,integer) from anon, authenticated, public;
revoke execute on function public._notificar_nueva_incidencia() from anon, authenticated, public;

-- B) Representantes: bloqueo por intentos, aceptación de confidencialidad y
--    detalle por departamento solo con acuerdo de asamblea (Ley de Condominio QRoo art. 69).
alter table echo_privado.representantes_m60 add column if not exists ver_detalle boolean not null default false;
alter table echo_privado.representantes_m60 add column if not exists acta_referencia text;
alter table echo_privado.representantes_m60 add column if not exists confidencialidad_aceptada_at timestamptz;
alter table echo_privado.representantes_m60 add column if not exists fallos integer not null default 0;
alter table echo_privado.representantes_m60 add column if not exists bloqueado_hasta timestamptz;

create or replace function echo_privado.rep_login(p_user text, p_password text)
returns echo_privado.representantes_m60 language plpgsql volatile set search_path = pg_catalog as $$
declare r echo_privado.representantes_m60;
begin
  select * into r from echo_privado.representantes_m60 where usuario = lower(btrim(coalesce(p_user,''))) and activo;
  if r.id is null then return null; end if;
  if r.bloqueado_hasta is not null and r.bloqueado_hasta > now() then return null; end if;
  if coalesce(p_password,'') = '' or extensions.crypt(p_password, r.password_hash) <> r.password_hash then
    update echo_privado.representantes_m60
      set fallos = case when fallos + 1 >= 5 then 0 else fallos + 1 end,
          bloqueado_hasta = case when fallos + 1 >= 5 then now() + interval '15 minutes' else bloqueado_hasta end
      where id = r.id;
    return null;
  end if;
  if r.fallos > 0 or r.bloqueado_hasta is not null then
    update echo_privado.representantes_m60 set fallos = 0, bloqueado_hasta = null where id = r.id;
  end if;
  return r;
end; $$;
revoke all on function echo_privado.rep_login(text,text) from public, anon, authenticated;

create or replace function public.pg_rep_panel(p_user text, p_password text, p_anio integer default null)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  r echo_privado.representantes_m60 := echo_privado.rep_login(p_user,p_password);
  hoy date := (now() at time zone 'America/Cancun')::date;
  v_anio integer := coalesce(p_anio, extract(year from hoy)::integer);
begin
  if r.id is null then return jsonb_build_object('ok',false,'error','Usuario o contraseña incorrectos. Tras 5 intentos fallidos el acceso se bloquea 15 minutos.'); end if;
  if v_anio not between 2022 and 2100 then v_anio := extract(year from hoy)::integer; end if;
  update echo_privado.representantes_m60 set ultimo_acceso = now() where id = r.id;
  if r.confidencialidad_aceptada_at is null then
    return jsonb_build_object('ok',true,'requiere_confidencialidad',true,
      'perfil',jsonb_build_object('usuario',r.usuario,'nombre',r.nombre,'rol',r.rol,'alcance',r.alcance));
  end if;
  return jsonb_build_object('ok',true,'hoy',hoy,'anio',v_anio,
    'perfil',jsonb_build_object('usuario',r.usuario,'nombre',r.nombre,'rol',r.rol,'alcance',r.alcance,'ver_detalle',r.ver_detalle),
    -- Sin acuerdo de asamblea: solo totales por edificio y mes, sin departamentos.
    'resumen',coalesce((select jsonb_agg(jsonb_build_object('edificio',e.edificio,'total',e.total,'pagados',e.pagados) order by e.edificio)
      from (select u.edificio, count(*) total,
        (select jsonb_object_agg(m::text, (select count(distinct h.unidad_id) from echo_privado.operaciones_historial_m60 h
            join public.unidades u2 on u2.id=h.unidad_id
            where u2.condominio_id=3 and u2.activa and u2.edificio=u.edificio and h.tipo='mensualidad'
              and h.periodo=make_date(v_anio,m,1)))
          from generate_series(1,12) m) pagados
        from public.unidades u where u.condominio_id=3 and u.activa and echo_privado.rep_alcance(r,u.edificio)
        group by u.edificio) e),'[]'::jsonb),
    'unidades',case when not r.ver_detalle then '[]'::jsonb else coalesce((select jsonb_agg(to_jsonb(x) order by x.edificio, x.numero) from (
      select u.id, u.edificio, u.numero,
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
    ) x),'[]'::jsonb) end,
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

-- Acciones: misma verificación con bloqueo + aceptar confidencialidad.
create or replace function public.pg_rep_accion(p_user text, p_password text, p_cambio jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  r echo_privado.representantes_m60 := echo_privado.rep_login(p_user,p_password);
  accion text := p_cambio->>'accion';
  v_edificio text := upper(btrim(coalesce(p_cambio->>'edificio','')));
  v_titulo text := btrim(coalesce(p_cambio->>'titulo',''));
  v_desc text := nullif(btrim(coalesce(p_cambio->>'descripcion','')),'');
  v_cat text := coalesce(p_cambio->>'categoria','otro');
  b bytea; f echo_privado.operaciones_archivos_originales; v_id bigint;
  hoy date := (now() at time zone 'America/Cancun')::date;
begin
  if r.id is null then return jsonb_build_object('ok',false,'error','Tu sesión expiró o el acceso está bloqueado. Vuelve a entrar.'); end if;
  if accion = 'aceptar_confidencialidad' then
    update echo_privado.representantes_m60 set confidencialidad_aceptada_at = now() where id = r.id;
    return jsonb_build_object('ok',true);
  end if;
  if r.confidencialidad_aceptada_at is null then
    return jsonb_build_object('ok',false,'error','Primero acepta el compromiso de confidencialidad.');
  end if;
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

-- Administración: permiso de detalle por departamento solo con referencia al acta de asamblea.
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
  v_acta text := nullif(btrim(coalesce(p_cambio->>'acta','')),'');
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
      set activo = (accion = 'restablecer'), fallos = 0, bloqueado_hasta = null,
          password_hash = case when accion = 'restablecer'
            then extensions.crypt(v_clave,extensions.gen_salt('bf',8)) else r.password_hash end
      where r.condominio_id = 3 and r.usuario = v_usuario returning r.id into v_id;
    if v_id is null then return jsonb_build_object('ok',false,'error','Representante no encontrado.'); end if;
  elsif accion = 'permisos' then
    if jsonb_typeof(p_cambio->'ver_detalle') <> 'boolean'
      or ((p_cambio->>'ver_detalle')::boolean and char_length(coalesce(v_acta,'')) not between 5 and 200) then
      return jsonb_build_object('ok',false,'error','Para mostrar el estado por departamento anota el acta de asamblea que lo autoriza (fecha y punto del orden del día).');
    end if;
    update echo_privado.representantes_m60 set ver_detalle = (p_cambio->>'ver_detalle')::boolean,
      acta_referencia = case when (p_cambio->>'ver_detalle')::boolean then v_acta else acta_referencia end
      where condominio_id = 3 and usuario = v_usuario returning id into v_id;
    if v_id is null then return jsonb_build_object('ok',false,'error','Representante no encontrado.'); end if;
  elsif p_cambio is not null then
    return jsonb_build_object('ok',false,'error','Acción inválida.');
  end if;
  return jsonb_build_object('ok',true,'usuario',v_usuario,'clave',v_clave,
    'edificios',(select jsonb_agg(distinct u.edificio order by u.edificio) from public.unidades u where u.condominio_id=3 and u.activa),
    'representantes',coalesce((select jsonb_agg(jsonb_build_object('usuario',r.usuario,'nombre',r.nombre,'rol',r.rol,
      'alcance',r.alcance,'telefono',r.telefono,'activo',r.activo,'ultimo_acceso',r.ultimo_acceso,'creado_at',r.creado_at,
      'ver_detalle',r.ver_detalle,'acta',r.acta_referencia,'confidencialidad',r.confidencialidad_aceptada_at,
      'bloqueado',r.bloqueado_hasta is not null and r.bloqueado_hasta > now())
      order by r.alcance, r.nombre) from echo_privado.representantes_m60 r where r.condominio_id=3),'[]'::jsonb));
end;
$$;
