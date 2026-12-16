-- 2026-12-16: Página pública de avances por manzana (sin inicio de sesión) + control de cloro y pH de la alberca.
-- - condominios.avances_publicos: si es true, /avances/<manzana> muestra a cualquiera las evidencias PUBLICADAS
--   y las mediciones de la alberca. Empieza solo con la Manzana 77 (id 4), que no tiene padrón de residentes.
-- - echo_privado.alberca_mediciones: cloro, pH, alcalinidad, temperatura y trabajos por visita; se capturan en Operaciones.

alter table public.condominios add column if not exists avances_publicos boolean not null default false;
update public.condominios set avances_publicos=true where id=4 and codigo='M77';

create table if not exists echo_privado.alberca_mediciones(
 id bigint generated always as identity primary key,
 condominio_id bigint not null references public.condominios(id),
 fecha date not null,
 hora time,
 cloro numeric(4,2) check (cloro between 0 and 20),
 ph numeric(3,1) check (ph between 5 and 9),
 alcalinidad int check (alcalinidad between 0 and 400),
 temperatura numeric(4,1) check (temperatura between 0 and 45),
 tareas text[] not null default '{}',
 quimicos text check (char_length(quimicos)<=200),
 responsable text check (char_length(responsable)<=80),
 nota text check (char_length(nota)<=600),
 eliminado boolean not null default false,
 creado_por text not null,
 creado_at timestamptz not null default now()
);
create index if not exists alberca_mediciones_cond on echo_privado.alberca_mediciones(condominio_id,fecha desc,hora desc) where not eliminado;
alter table echo_privado.alberca_mediciones enable row level security;
revoke all on echo_privado.alberca_mediciones from public,anon,authenticated;

create or replace function echo_privado.alberca_mediciones_json(p_condominio bigint,p_limite int,p_interno boolean)
returns jsonb language sql stable set search_path=pg_catalog as $$
 select coalesce(jsonb_agg(x order by (x->>'fecha') desc,coalesce(x->>'hora','') desc,(x->>'id')::bigint desc),'[]'::jsonb) from (
  select jsonb_build_object('id',m.id,'fecha',m.fecha,'hora',to_char(m.hora,'HH24:MI'),'cloro',m.cloro,'ph',m.ph,
    'alcalinidad',m.alcalinidad,'temperatura',m.temperatura,'tareas',m.tareas,'quimicos',m.quimicos,
    'responsable',m.responsable,'nota',m.nota) ||
    case when p_interno then jsonb_build_object('creado_por',m.creado_por,'creado_at',m.creado_at) else '{}'::jsonb end x
  from echo_privado.alberca_mediciones m
  where m.condominio_id=p_condominio and not m.eliminado
  order by m.fecha desc,m.hora desc nulls last,m.id desc limit p_limite) s;
$$;

-- ===================== Operaciones =====================
create or replace function public.pg_operaciones_alberca_mediciones(
 p_user text,p_password text,p_condominio bigint,p_cambio jsonb default null
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare admin public.admins := echo_privado.operaciones_admin(p_user,p_password);
 accion text := p_cambio->>'accion'; v_fecha date; v_tareas text[];
 v_hoy date := (now() at time zone 'America/Cancun')::date;
 num text := '^[0-9]{1,3}(\.[0-9]{1,2})?$';
begin
 if not echo_privado.operaciones_acceso(admin,p_condominio) then
  return jsonb_build_object('ok',false,'error','Acceso no autorizado.');
 end if;
 if p_cambio is not null then
  if accion='crear' then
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
      nullif(btrim(coalesce(p_cambio->>'quimicos','')),''),nullif(btrim(coalesce(p_cambio->>'responsable','')),''),
      nullif(btrim(coalesce(p_cambio->>'nota','')),''),admin.user_id);
   exception when check_violation or numeric_value_out_of_range then
    return jsonb_build_object('ok',false,'error','Algún valor está fuera de rango (cloro 0–20, pH 5–9, temperatura 0–45).');
   end;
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
revoke all on function public.pg_operaciones_alberca_mediciones(text,text,bigint,jsonb) from public;
grant execute on function public.pg_operaciones_alberca_mediciones(text,text,bigint,jsonb) to anon,authenticated;

-- ===================== Página pública =====================
-- Solo condominios con avances_publicos=true. Devuelve lo mismo que portal_evidencias (solo jornadas publicadas)
-- y, en la primera página, las últimas 60 mediciones de la alberca.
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
revoke all on function public.avances_publicos(text,text,date) from public;
grant execute on function public.avances_publicos(text,text,date) to anon,authenticated;
