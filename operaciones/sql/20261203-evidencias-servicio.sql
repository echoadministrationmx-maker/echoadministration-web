-- Evidencias de servicio (jardinería, limpieza, mantenimiento, alberca) visibles en el portal de residentes.
-- Fotos en Storage (bucket "evidencias", solo JPEG, rutas UUID no adivinables); metadatos en echo_privado.
-- El equipo sube desde Operaciones con su usuario; la base solo acepta archivos en rutas que el RPC reservó.

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('evidencias','evidencias',true,716800,array['image/jpeg'])
on conflict(id) do update set public=true,file_size_limit=716800,allowed_mime_types=array['image/jpeg'];

create table if not exists echo_privado.evidencias_visitas(
 id bigint generated always as identity primary key,
 condominio_id bigint not null references public.condominios(id),
 servicio text not null default 'jardineria' check (servicio in ('jardineria','limpieza','mantenimiento','alberca')),
 fecha date not null,
 zona text not null check (char_length(zona) between 2 and 80),
 tareas text[] not null default '{}',
 nota text check (char_length(nota)<=1000),
 equipo text check (char_length(equipo)<=120),
 publicado boolean not null default false,
 eliminado boolean not null default false,
 creado_por text not null,
 creado_at timestamptz not null default now(),
 publicado_at timestamptz
);
create index if not exists evidencias_visitas_portal on echo_privado.evidencias_visitas(condominio_id,servicio,fecha desc) where publicado and not eliminado;

create table if not exists echo_privado.evidencias_fotos(
 id bigint generated always as identity primary key,
 visita_id bigint not null references echo_privado.evidencias_visitas(id) on delete cascade,
 ruta text not null unique,
 orden int not null,
 etapa text check (etapa in ('antes','despues')),
 tomada_at timestamptz,
 ancho int, alto int,
 estado text not null default 'pendiente' check (estado in ('pendiente','lista','oculta')),
 subida_limite timestamptz not null default now()+interval '3 hours',
 creado_at timestamptz not null default now()
);
create index if not exists evidencias_fotos_visita on echo_privado.evidencias_fotos(visita_id,orden);

alter table echo_privado.evidencias_visitas enable row level security;
alter table echo_privado.evidencias_fotos enable row level security;
revoke all on echo_privado.evidencias_visitas,echo_privado.evidencias_fotos from public,anon,authenticated;

-- Solo se puede subir a una ruta reservada, pendiente y vigente (foto completa y miniatura _t).
create or replace function public.evidencia_subida_permitida(p_name text)
returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select coalesce(p_name ~ '^c[0-9]{1,6}/[0-9]{4}/[0-9]{2}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(_t)?\.jpg$'
  and exists(select 1 from echo_privado.evidencias_fotos f
   where f.estado='pendiente' and f.subida_limite>now()
     and f.ruta=regexp_replace(p_name,'(_t)?\.jpg$','')),false);
$$;
revoke all on function public.evidencia_subida_permitida(text) from public;
grant execute on function public.evidencia_subida_permitida(text) to anon,authenticated;

drop policy if exists evidencias_subida on storage.objects;
create policy evidencias_subida on storage.objects for insert to anon,authenticated
 with check (bucket_id='evidencias' and public.evidencia_subida_permitida(name));

create or replace function echo_privado.evidencias_json(p_visita bigint, p_solo_listas boolean)
returns jsonb language sql stable set search_path=pg_catalog as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'ruta',f.ruta,'etapa',f.etapa,'estado',f.estado,
   'tomada_at',f.tomada_at,'ancho',f.ancho,'alto',f.alto) order by f.orden,f.id),'[]'::jsonb)
 from echo_privado.evidencias_fotos f
 where f.visita_id=p_visita and (f.estado='lista' or (not p_solo_listas and f.estado<>'pendiente'));
$$;

-- ===================== Operaciones =====================
create or replace function public.pg_operaciones_evidencias(
 p_user text,p_password text,p_condominio bigint,p_cambio jsonb default null
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare admin public.admins := echo_privado.operaciones_admin(p_user,p_password);
 accion text := p_cambio->>'accion'; v_id bigint; v_fecha date; v_fotos jsonb; v_f jsonb; v_n int := 0;
 v_rutas jsonb := '[]'::jsonb; v_ruta text; v_tareas text[]; v_listas int; v_hoy date := (now() at time zone 'America/Mexico_City')::date;
begin
 if not echo_privado.operaciones_acceso(admin,p_condominio) then
  return jsonb_build_object('ok',false,'error','Acceso no autorizado.');
 end if;
 if p_cambio is not null then
  if accion in ('crear','editar') then
   if coalesce(p_cambio->>'fecha','') !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' then
    return jsonb_build_object('ok',false,'error','Revisa la fecha de la visita.'); end if;
   v_fecha := (p_cambio->>'fecha')::date;
   if v_fecha > v_hoy or v_fecha < v_hoy - 400 then
    return jsonb_build_object('ok',false,'error','La fecha no puede ser futura ni de hace más de un año.'); end if;
   if char_length(btrim(coalesce(p_cambio->>'zona',''))) not between 2 and 80
     or coalesce(p_cambio->>'servicio','jardineria') not in ('jardineria','limpieza','mantenimiento','alberca')
     or char_length(coalesce(p_cambio->>'nota',''))>1000 or char_length(coalesce(p_cambio->>'equipo',''))>120
     or jsonb_typeof(coalesce(p_cambio->'tareas','[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_cambio->'tareas','[]'::jsonb))>12 then
    return jsonb_build_object('ok',false,'error','Revisa zona, tareas y nota.'); end if;
   select coalesce(array_agg(btrim(t)),'{}') into v_tareas from jsonb_array_elements_text(coalesce(p_cambio->'tareas','[]'::jsonb)) t
    where char_length(btrim(t)) between 2 and 40;
  end if;

  if accion='crear' then
   v_fotos := p_cambio->'fotos';
   if jsonb_typeof(v_fotos)<>'array' or jsonb_array_length(v_fotos) not between 1 and 80 then
    return jsonb_build_object('ok',false,'error','Agrega entre 1 y 80 fotos por visita.'); end if;
   insert into echo_privado.evidencias_visitas(condominio_id,servicio,fecha,zona,tareas,nota,equipo,creado_por)
   values(p_condominio,coalesce(p_cambio->>'servicio','jardineria'),v_fecha,btrim(p_cambio->>'zona'),v_tareas,
     nullif(btrim(coalesce(p_cambio->>'nota','')),''),nullif(btrim(coalesce(p_cambio->>'equipo','')),''),admin.user_id)
   returning id into v_id;
   for v_f in select * from jsonb_array_elements(v_fotos) loop
    v_n := v_n+1;
    v_ruta := 'c'||p_condominio||'/'||to_char(v_fecha,'YYYY/MM')||'/'||gen_random_uuid()::text;
    insert into echo_privado.evidencias_fotos(visita_id,ruta,orden,etapa,tomada_at,ancho,alto)
    values(v_id,v_ruta,v_n,
      case when v_f->>'etapa' in ('antes','despues') then v_f->>'etapa' end,
      case when coalesce(v_f->>'tomada_at','') ~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}T' then (v_f->>'tomada_at')::timestamptz end,
      case when coalesce(v_f->>'ancho','') ~ '^[0-9]{1,5}$' then (v_f->>'ancho')::int end,
      case when coalesce(v_f->>'alto','') ~ '^[0-9]{1,5}$' then (v_f->>'alto')::int end);
    v_rutas := v_rutas || to_jsonb(v_ruta);
   end loop;
   return jsonb_build_object('ok',true,'id',v_id,'rutas',v_rutas);

  elsif accion='confirmar' then
   if coalesce(p_cambio->>'id','') !~ '^[0-9]{1,16}$' then return jsonb_build_object('ok',false,'error','Visita inválida.'); end if;
   v_id := (p_cambio->>'id')::bigint;
   if not exists(select 1 from echo_privado.evidencias_visitas v where v.id=v_id and v.condominio_id=p_condominio and not v.eliminado) then
    return jsonb_build_object('ok',false,'error','Visita no encontrada.'); end if;
   update echo_privado.evidencias_fotos f set estado='lista'
    where f.visita_id=v_id and f.estado='pendiente'
      and exists(select 1 from storage.objects o where o.bucket_id='evidencias' and o.name=f.ruta||'.jpg')
      and exists(select 1 from storage.objects o where o.bucket_id='evidencias' and o.name=f.ruta||'_t.jpg');
   if coalesce((p_cambio->>'final')::boolean,false) then
    delete from echo_privado.evidencias_fotos f where f.visita_id=v_id and f.estado='pendiente';
   end if;
   select count(*) into v_listas from echo_privado.evidencias_fotos f where f.visita_id=v_id and f.estado='lista';
   if coalesce((p_cambio->>'publicar')::boolean,false) and v_listas>0 then
    update echo_privado.evidencias_visitas set publicado=true,publicado_at=coalesce(publicado_at,now()) where id=v_id;
   end if;
   return jsonb_build_object('ok',true,'id',v_id,'listas',v_listas,
    'pendientes',(select count(*) from echo_privado.evidencias_fotos f where f.visita_id=v_id and f.estado='pendiente'));

  elsif accion='editar' then
   if coalesce(p_cambio->>'id','') !~ '^[0-9]{1,16}$' then return jsonb_build_object('ok',false,'error','Visita inválida.'); end if;
   update echo_privado.evidencias_visitas set fecha=v_fecha,zona=btrim(p_cambio->>'zona'),tareas=v_tareas,
     servicio=coalesce(p_cambio->>'servicio',servicio),
     nota=nullif(btrim(coalesce(p_cambio->>'nota','')),''),equipo=nullif(btrim(coalesce(p_cambio->>'equipo','')),'')
    where id=(p_cambio->>'id')::bigint and condominio_id=p_condominio and not eliminado;
   if not found then return jsonb_build_object('ok',false,'error','Visita no encontrada.'); end if;

  elsif accion in ('publicar','eliminar') then
   if coalesce(p_cambio->>'id','') !~ '^[0-9]{1,16}$' then return jsonb_build_object('ok',false,'error','Visita inválida.'); end if;
   if accion='publicar' then
    if jsonb_typeof(p_cambio->'publicado')<>'boolean' then return jsonb_build_object('ok',false,'error','Estado inválido.'); end if;
    if (p_cambio->>'publicado')::boolean and not exists(select 1 from echo_privado.evidencias_fotos f
        where f.visita_id=(p_cambio->>'id')::bigint and f.estado='lista') then
     return jsonb_build_object('ok',false,'error','Esta visita no tiene fotos visibles.'); end if;
    update echo_privado.evidencias_visitas set publicado=(p_cambio->>'publicado')::boolean,
      publicado_at=case when (p_cambio->>'publicado')::boolean then coalesce(publicado_at,now()) else publicado_at end
     where id=(p_cambio->>'id')::bigint and condominio_id=p_condominio and not eliminado;
   else
    update echo_privado.evidencias_visitas set eliminado=true,publicado=false
     where id=(p_cambio->>'id')::bigint and condominio_id=p_condominio and not eliminado;
   end if;
   if not found then return jsonb_build_object('ok',false,'error','Visita no encontrada.'); end if;

  elsif accion in ('ocultar_foto','mostrar_foto','etapa_foto') then
   if coalesce(p_cambio->>'foto','') !~ '^[0-9]{1,16}$' then return jsonb_build_object('ok',false,'error','Foto inválida.'); end if;
   if accion='etapa_foto' and coalesce(p_cambio->>'etapa','') not in ('','antes','despues') then
    return jsonb_build_object('ok',false,'error','Etapa inválida.'); end if;
   update echo_privado.evidencias_fotos f set
     estado=case accion when 'ocultar_foto' then 'oculta' when 'mostrar_foto' then 'lista' else f.estado end,
     etapa=case when accion='etapa_foto' then nullif(p_cambio->>'etapa','') else f.etapa end
    from echo_privado.evidencias_visitas v
    where f.id=(p_cambio->>'foto')::bigint and v.id=f.visita_id and v.condominio_id=p_condominio and f.estado in ('lista','oculta');
   if not found then return jsonb_build_object('ok',false,'error','Foto no encontrada.'); end if;
   if accion='ocultar_foto' then
    update echo_privado.evidencias_visitas v set publicado=false
     where v.id=(select visita_id from echo_privado.evidencias_fotos where id=(p_cambio->>'foto')::bigint)
       and not exists(select 1 from echo_privado.evidencias_fotos f where f.visita_id=v.id and f.estado='lista');
   end if;
  else
   return jsonb_build_object('ok',false,'error','Acción inválida.');
  end if;
 end if;

 return jsonb_build_object('ok',true,
  'visitas',coalesce((select jsonb_agg(x order by (x->>'fecha') desc,(x->>'id')::bigint desc) from (
    select to_jsonb(v)-'condominio_id'-'eliminado' || jsonb_build_object('fotos',echo_privado.evidencias_json(v.id,false)) x
    from echo_privado.evidencias_visitas v
    where v.condominio_id=p_condominio and not v.eliminado
    order by v.fecha desc,v.id desc limit 120) s),'[]'::jsonb),
  'zonas',coalesce((select jsonb_agg(z order by n desc,z) from (
    select v.zona z,count(*) n from echo_privado.evidencias_visitas v
    where v.condominio_id=p_condominio and not v.eliminado group by v.zona limit 30) s),'[]'::jsonb));
end;
$$;
revoke all on function public.pg_operaciones_evidencias(text,text,bigint,jsonb) from public;
grant execute on function public.pg_operaciones_evidencias(text,text,bigint,jsonb) to anon,authenticated;

-- ===================== Portal de residentes =====================
create or replace function public.portal_evidencias(
 p_user_id text,p_password text,p_servicio text default null,p_antes date default null
) returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare v_res public.residentes%rowtype; v_cond bigint; v_mes date := date_trunc('month',(now() at time zone 'America/Mexico_City'))::date;
begin
 if p_password is null or btrim(p_password)='' then return jsonb_build_object('ok',false); end if;
 select * into v_res from public.residentes where user_id=p_user_id limit 1;
 if v_res.id_residente is null or v_res.password_hash is null
   or v_res.password_hash<>extensions.crypt(p_password,v_res.password_hash) then
  return jsonb_build_object('ok',false);
 end if;
 select c.id into v_cond from public.condominios c where c.nombre=v_res.condominio and c.activo limit 1;
 if v_cond is null then return jsonb_build_object('ok',true,'visitas','[]'::jsonb,'resumen','{}'::jsonb,'servicios','[]'::jsonb); end if;

 return jsonb_build_object('ok',true,
  'servicios',coalesce((select jsonb_agg(distinct v.servicio) from echo_privado.evidencias_visitas v
    where v.condominio_id=v_cond and v.publicado and not v.eliminado),'[]'::jsonb),
  'resumen',(select jsonb_build_object(
    'visitas_mes',count(distinct v.id) filter (where v.fecha>=v_mes),
    'fotos_mes',count(f.id) filter (where v.fecha>=v_mes),
    'zonas_mes',count(distinct v.zona) filter (where v.fecha>=v_mes),
    'ultima',max(v.fecha),
    'ultima_fotos',(select count(*) from echo_privado.evidencias_fotos f2 join echo_privado.evidencias_visitas v2 on v2.id=f2.visita_id
       where v2.condominio_id=v_cond and v2.publicado and not v2.eliminado and f2.estado='lista'
         and (p_servicio is null or v2.servicio=p_servicio)
         and v2.fecha=(select max(v3.fecha) from echo_privado.evidencias_visitas v3 where v3.condominio_id=v_cond and v3.publicado and not v3.eliminado and (p_servicio is null or v3.servicio=p_servicio))),
    'total_visitas',count(distinct v.id))
   from echo_privado.evidencias_visitas v
   left join echo_privado.evidencias_fotos f on f.visita_id=v.id and f.estado='lista'
   where v.condominio_id=v_cond and v.publicado and not v.eliminado and (p_servicio is null or v.servicio=p_servicio)),
  'visitas',coalesce((select jsonb_agg(x order by (x->>'fecha') desc,(x->>'id')::bigint desc) from (
    select jsonb_build_object('id',v.id,'servicio',v.servicio,'fecha',v.fecha,'zona',v.zona,'tareas',v.tareas,
      'nota',v.nota,'equipo',v.equipo,'fotos',echo_privado.evidencias_json(v.id,true)) x
    from echo_privado.evidencias_visitas v
    where v.condominio_id=v_cond and v.publicado and not v.eliminado
      and (p_servicio is null or v.servicio=p_servicio)
      and exists(select 1 from echo_privado.evidencias_fotos f where f.visita_id=v.id and f.estado='lista')
      -- Paginación por días completos: nunca se parte un día entre dos páginas.
      and v.fecha in (select distinct v4.fecha from echo_privado.evidencias_visitas v4
        where v4.condominio_id=v_cond and v4.publicado and not v4.eliminado
          and (p_servicio is null or v4.servicio=p_servicio) and (p_antes is null or v4.fecha<p_antes)
          and exists(select 1 from echo_privado.evidencias_fotos f where f.visita_id=v4.id and f.estado='lista')
        order by v4.fecha desc limit 6)
    ) s),'[]'::jsonb));
end;
$$;
revoke all on function public.portal_evidencias(text,text,text,date) from public;
grant execute on function public.portal_evidencias(text,text,text,date) to anon,authenticated;
