-- 2026-12-17 (b): Página pública también para la Manzana 80; visitas de 8 semanas (vista por día o por semana);
-- y en Operaciones el admin cambia el usuario y la contraseña de la alberquera de cada manzana.

update public.condominios set avances_publicos=true where id=1 and codigo='M80';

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
  'accesos',case when p_antes is null then echo_privado.alberca_accesos_publicos(v_cond.id,56) else null end,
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

-- Usuario de la alberquera por manzana. Solo admins de plataforma o con acceso a la manzana (no usuarios locales).
create or replace function public.pg_operaciones_alberquera(p_user text,p_password text,p_condominio bigint,p_cambio jsonb default null)
returns jsonb language plpgsql security definer set search_path to 'public','extensions','pg_temp' as $$
declare admin public.admins := echo_privado.operaciones_admin(p_user,p_password); v public.vigilantes;
 nuevo text := lower(btrim(coalesce(p_cambio->>'usuario',''))); clave text := coalesce(p_cambio->>'clave','');
begin
 if not echo_privado.operaciones_acceso(admin,p_condominio) or admin.rol='operaciones_local' then
  return jsonb_build_object('ok',false,'error','Acceso no autorizado.');
 end if;
 select * into v from public.vigilantes where condominio_id=p_condominio order by activo desc,id limit 1;
 if p_cambio is not null then
  if nuevo !~ '^[a-z0-9._-]{4,30}$' then return jsonb_build_object('ok',false,'error','El usuario debe tener de 4 a 30 letras o números, sin espacios.'); end if;
  if clave<>'' and char_length(clave) not between 6 and 64 then return jsonb_build_object('ok',false,'error','La contraseña debe tener al menos 6 caracteres.'); end if;
  if exists(select 1 from public.vigilantes x where x.user_id=nuevo and x.id is distinct from v.id) then
   return jsonb_build_object('ok',false,'error','Ese usuario ya lo usa otra manzana.'); end if;
  if v.id is null then
   if clave='' then return jsonb_build_object('ok',false,'error','Pon una contraseña para el usuario nuevo.'); end if;
   insert into public.vigilantes(user_id,password_hash,nombre,condominio_id,puesto,activo)
   values(nuevo,crypt(clave,gen_salt('bf',8)),'Alberca '||(select nombre from public.condominios where id=p_condominio),p_condominio,'Alberca',true)
   returning * into v;
  else
   update public.vigilantes set user_id=nuevo,activo=true,
     password_hash=case when clave<>'' then crypt(clave,gen_salt('bf',8)) else password_hash end
   where id=v.id returning * into v;
  end if;
 end if;
 return jsonb_build_object('ok',true,'usuario',v.user_id,'nombre',v.nombre,'activo',v.activo,
  'codigo',(select codigo from public.condominios where id=p_condominio));
end;
$$;
revoke all on function public.pg_operaciones_alberquera(text,text,bigint,jsonb) from public;
grant execute on function public.pg_operaciones_alberquera(text,text,bigint,jsonb) to anon,authenticated;
