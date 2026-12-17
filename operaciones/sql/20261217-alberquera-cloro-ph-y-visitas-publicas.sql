-- 2026-12-17: La alberquera registra cloro y pH desde /alberca/<manzana>, y la página pública de avances
-- muestra las visitas a la alberca por día y sus horarios (sin nombres ni departamentos).

-- Alta de una medición, compartida por Operaciones y por la página de la alberquera.
create or replace function echo_privado.alberca_medicion_insertar(p_condominio bigint,p_cambio jsonb,p_creado_por text,p_responsable text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare v_fecha date; v_tareas text[]; v_hoy date := (now() at time zone 'America/Cancun')::date;
 num text := '^[0-9]{1,3}(\.[0-9]{1,2})?$';
begin
 if coalesce(p_cambio->>'fecha','') !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' then
  return jsonb_build_object('ok',false,'error','Revisa la fecha.'); end if;
 v_fecha := (p_cambio->>'fecha')::date;
 if v_fecha > v_hoy or v_fecha < v_hoy - 400 then
  return jsonb_build_object('ok',false,'error','La fecha no puede ser futura ni de hace más de un año.'); end if;
 if coalesce(p_cambio->>'hora','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and coalesce(p_cambio->>'hora','')<>''
   or coalesce(p_cambio->>'cloro','') !~ num and coalesce(p_cambio->>'cloro','')<>''
   or coalesce(p_cambio->>'ph','') !~ num and coalesce(p_cambio->>'ph','')<>''
   or coalesce(p_cambio->>'alcalinidad','') !~ '^[0-9]{1,3}$' and coalesce(p_cambio->>'alcalinidad','')<>''
   or coalesce(p_cambio->>'temperatura','') !~ num and coalesce(p_cambio->>'temperatura','')<>''
   or jsonb_typeof(coalesce(p_cambio->'tareas','[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_cambio->'tareas','[]'::jsonb))>12
   or char_length(coalesce(p_cambio->>'quimicos',''))>200 or char_length(coalesce(p_cambio->>'responsable',''))>80
   or char_length(coalesce(p_cambio->>'nota',''))>600 then
  return jsonb_build_object('ok',false,'error','Revisa los valores capturados.'); end if;
 select coalesce(array_agg(btrim(t)),'{}') into v_tareas from jsonb_array_elements_text(coalesce(p_cambio->'tareas','[]'::jsonb)) t
  where char_length(btrim(t)) between 2 and 40;
 if nullif(p_cambio->>'cloro','') is null and nullif(p_cambio->>'ph','') is null and cardinality(v_tareas)=0
   and nullif(btrim(coalesce(p_cambio->>'nota','')),'') is null then
  return jsonb_build_object('ok',false,'error','Captura al menos cloro, pH, un trabajo o una observación.'); end if;
 begin
  insert into echo_privado.alberca_mediciones(condominio_id,fecha,hora,cloro,ph,alcalinidad,temperatura,tareas,quimicos,responsable,nota,creado_por)
  values(p_condominio,v_fecha,nullif(p_cambio->>'hora','')::time,nullif(p_cambio->>'cloro','')::numeric,nullif(p_cambio->>'ph','')::numeric,
    nullif(p_cambio->>'alcalinidad','')::int,nullif(p_cambio->>'temperatura','')::numeric,v_tareas,
    nullif(btrim(coalesce(p_cambio->>'quimicos','')),''),
    coalesce(nullif(btrim(coalesce(p_cambio->>'responsable','')),''),p_responsable),
    nullif(btrim(coalesce(p_cambio->>'nota','')),''),p_creado_por);
 exception when check_violation or numeric_value_out_of_range then
  return jsonb_build_object('ok',false,'error','Algún valor está fuera de rango (cloro 0–20, pH 5–9, temperatura 0–45).');
 end;
 return jsonb_build_object('ok',true);
end;
$$;
revoke all on function echo_privado.alberca_medicion_insertar(bigint,jsonb,text,text) from public,anon,authenticated;

-- Operaciones usa la misma alta.
create or replace function public.pg_operaciones_alberca_mediciones(
 p_user text,p_password text,p_condominio bigint,p_cambio jsonb default null
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare admin public.admins := echo_privado.operaciones_admin(p_user,p_password); accion text := p_cambio->>'accion'; r jsonb;
begin
 if not echo_privado.operaciones_acceso(admin,p_condominio) then
  return jsonb_build_object('ok',false,'error','Acceso no autorizado.');
 end if;
 if p_cambio is not null then
  if accion='crear' then
   r := echo_privado.alberca_medicion_insertar(p_condominio,p_cambio,admin.user_id,null);
   if not (r->>'ok')::boolean then return r; end if;
  elsif accion='eliminar' then
   if coalesce(p_cambio->>'id','') !~ '^[0-9]{1,16}$' then return jsonb_build_object('ok',false,'error','Registro inválido.'); end if;
   update echo_privado.alberca_mediciones set eliminado=true
    where id=(p_cambio->>'id')::bigint and condominio_id=p_condominio and not eliminado;
   if not found then return jsonb_build_object('ok',false,'error','Registro no encontrado.'); end if;
  else
   return jsonb_build_object('ok',false,'error','Acción inválida.');
  end if;
 end if;
 return jsonb_build_object('ok',true,
  'publico',(select c.avances_publicos from public.condominios c where c.id=p_condominio),
  'mediciones',echo_privado.alberca_mediciones_json(p_condominio,200,true));
end;
$$;

-- Página de la alberquera: registra y ve sus últimas mediciones. Solo puede borrar las suyas del mismo día.
create or replace function public.vig_mediciones(p_user text,p_password text,p_cambio jsonb default null)
returns jsonb language plpgsql security definer set search_path to 'public','extensions','pg_temp' as $$
declare v public.vigilantes; r jsonb; accion text := p_cambio->>'accion';
 v_hoy date := (now() at time zone 'America/Cancun')::date;
begin
 v := public.vig_auth(p_user,p_password);
 if v.user_id is null then return jsonb_build_object('ok',false,'error','Sesión inválida.'); end if;
 if p_cambio is not null then
  if accion='crear' then
   r := echo_privado.alberca_medicion_insertar(v.condominio_id,p_cambio,'alberca:'||v.user_id,v.nombre);
   if not (r->>'ok')::boolean then return r; end if;
  elsif accion='eliminar' then
   if coalesce(p_cambio->>'id','') !~ '^[0-9]{1,16}$' then return jsonb_build_object('ok',false,'error','Registro inválido.'); end if;
   update echo_privado.alberca_mediciones set eliminado=true
    where id=(p_cambio->>'id')::bigint and condominio_id=v.condominio_id and not eliminado
      and creado_por='alberca:'||v.user_id and (creado_at at time zone 'America/Cancun')::date=v_hoy;
   if not found then return jsonb_build_object('ok',false,'error','Solo puedes borrar lo que registraste hoy.'); end if;
  else
   return jsonb_build_object('ok',false,'error','Acción inválida.');
  end if;
 end if;
 return jsonb_build_object('ok',true,
  'mediciones',(select coalesce(jsonb_agg(x || jsonb_build_object('mia',
      exists(select 1 from echo_privado.alberca_mediciones m where m.id=(x->>'id')::bigint
        and m.creado_por='alberca:'||v.user_id and (m.creado_at at time zone 'America/Cancun')::date=v_hoy))
    ),'[]'::jsonb) from jsonb_array_elements(echo_privado.alberca_mediciones_json(v.condominio_id,15,false)) x));
end;
$$;
revoke all on function public.vig_mediciones(text,text,jsonb) from public;
grant execute on function public.vig_mediciones(text,text,jsonb) to anon,authenticated;

-- Visitas a la alberca para la página pública: por día, con horarios, número de personas y tipo. Sin nombres ni deptos.
create or replace function echo_privado.alberca_accesos_publicos(p_condominio bigint,p_dias int)
returns jsonb language sql stable set search_path=pg_catalog as $$
 with a as (
  select (x.hora_entrada at time zone 'America/Cancun') ent, (x.hora_salida at time zone 'America/Cancun') sal,
    1+coalesce(x.invitados,0) personas,
    case when x.tipo_visitante in ('residente','propietario') then 'Residente' when x.tipo_visitante in ('rentero','inquilino') then 'Inquilino' else 'Visita' end tipo
  from public.accesos_alberca x
  where x.condominio_id=p_condominio
    and (x.hora_entrada at time zone 'America/Cancun')::date > (now() at time zone 'America/Cancun')::date - p_dias)
 select jsonb_build_object(
  'dias',coalesce((select jsonb_agg(d order by d->>'fecha' desc) from (
    select jsonb_build_object('fecha',ent::date,'visitas',count(*),'personas',sum(personas),
      'entradas',jsonb_agg(jsonb_build_object('entrada',to_char(ent,'HH24:MI'),
         'salida',case when sal is null then null else to_char(sal,'HH24:MI') end,
         'minutos',case when sal is null then null else round(extract(epoch from sal-ent)/60) end,
         'personas',personas,'tipo',tipo) order by ent)) d
    from a group by ent::date) s),'[]'::jsonb),
  'horas',coalesce((select jsonb_object_agg(h,n) from (select extract(hour from ent)::int h,sum(personas) n from a group by 1) s),'{}'::jsonb),
  'personas',coalesce((select sum(personas) from a),0),
  'visitas',(select count(*) from a));
$$;

-- avances_publicos: agrega 'accesos' (últimos 30 días) en la primera página.
create or replace function public.avances_publicos(
 p_codigo text,p_servicio text default null,p_antes date default null
) returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare v_cond public.condominios%rowtype; v_mes date := date_trunc('month',(now() at time zone 'America/Cancun'))::date;
begin
 select * into v_cond from public.condominios c where c.codigo=p_codigo and c.activo and c.avances_publicos limit 1;
 if v_cond.id is null then return jsonb_build_object('ok',false); end if;
 if p_servicio is not null and p_servicio not in ('jardineria','limpieza','mantenimiento','alberca') then p_servicio := null; end if;

 return jsonb_build_object('ok',true,'condominio',v_cond.nombre,
  'alberca',case when p_antes is null then echo_privado.alberca_mediciones_json(v_cond.id,60,false) else null end,
  'accesos',case when p_antes is null then echo_privado.alberca_accesos_publicos(v_cond.id,30) else null end,
  'servicios',coalesce((select jsonb_agg(distinct v.servicio) from echo_privado.evidencias_visitas v
    where v.condominio_id=v_cond.id and v.publicado and not v.eliminado),'[]'::jsonb),
  'resumen',(select jsonb_build_object(
    'visitas_mes',count(distinct v.id) filter (where v.fecha>=v_mes),
    'fotos_mes',count(f.id) filter (where v.fecha>=v_mes),
    'ultima',max(v.fecha),
    'total_visitas',count(distinct v.id))
   from echo_privado.evidencias_visitas v
   left join echo_privado.evidencias_fotos f on f.visita_id=v.id and f.estado='lista'
   where v.condominio_id=v_cond.id and v.publicado and not v.eliminado and (p_servicio is null or v.servicio=p_servicio)),
  'visitas',coalesce((select jsonb_agg(x order by (x->>'fecha') desc,(x->>'id')::bigint desc) from (
    select jsonb_build_object('id',v.id,'servicio',v.servicio,'fecha',v.fecha,'zona',v.zona,'tareas',v.tareas,
      'nota',v.nota,'equipo',v.equipo,'fotos',echo_privado.evidencias_json(v.id,true)) x
    from echo_privado.evidencias_visitas v
    where v.condominio_id=v_cond.id and v.publicado and not v.eliminado
      and (p_servicio is null or v.servicio=p_servicio)
      and exists(select 1 from echo_privado.evidencias_fotos f where f.visita_id=v.id and f.estado='lista')
      and v.fecha in (select distinct v4.fecha from echo_privado.evidencias_visitas v4
        where v4.condominio_id=v_cond.id and v4.publicado and not v4.eliminado
          and (p_servicio is null or v4.servicio=p_servicio) and (p_antes is null or v4.fecha<p_antes)
          and exists(select 1 from echo_privado.evidencias_fotos f where f.visita_id=v4.id and f.estado='lista')
        order by v4.fecha desc limit 6)
    ) s),'[]'::jsonb));
end;
$$;
