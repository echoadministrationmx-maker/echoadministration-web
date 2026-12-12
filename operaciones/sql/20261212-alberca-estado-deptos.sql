-- 2026-12-12: Estado de cuenta para la alberca en manzanas sin padrón (hoy: Manzana 77).
-- El admin decide si lo usa: puede marcar cada depto como "Deudor" (con meses y nota opcionales)
-- o "Al corriente". Si no marca nada, la alberquera solo ve "Sin dato" y registra como siempre.
-- En M80 y M60 el estado sigue saliendo automático de la cobranza.

create table if not exists public.alberca_estado_depto (
  id bigserial primary key,
  condominio_id integer not null references public.condominios(id),
  ident text not null,
  estado text not null check (estado in ('deudor','al_corriente')),
  meses integer check (meses is null or meses between 1 and 120),
  nota text,
  actualizado_por text,
  updated_at timestamptz not null default now(),
  unique (condominio_id, ident)
);
alter table public.alberca_estado_depto enable row level security;
revoke all on public.alberca_estado_depto from anon, authenticated;

create or replace function echo_privado.alberca_ident(p text) returns text
language sql immutable set search_path to 'pg_catalog' as $$
  select nullif(upper(regexp_replace(regexp_replace(btrim(coalesce(p,'')),'[\s_]+','-','g'),'[^A-Za-z0-9-]','','g')),'');
$$;

-- Panel de operaciones: lista y resumen.
create or replace function public.pg_operaciones_alberca_estados(p_user text, p_password text, p_condominio bigint)
returns jsonb language plpgsql stable security definer set search_path to 'pg_catalog' as $$
declare admin public.admins := echo_privado.operaciones_admin(p_user,p_password);
begin
  if not echo_privado.operaciones_acceso(admin,p_condominio) then return jsonb_build_object('ok',false,'error','Acceso no autorizado.'); end if;
  return jsonb_build_object('ok',true,
    'deptos',coalesce((select jsonb_agg(jsonb_build_object('ident',e.ident,'estado',e.estado,'meses',e.meses,'nota',e.nota,
        'actualizado_por',e.actualizado_por,'updated_at',e.updated_at) order by e.ident)
      from public.alberca_estado_depto e where e.condominio_id=p_condominio),'[]'::jsonb),
    -- Deptos que ya fueron a la alberca y no tienen estado: sugerencias para marcarlos.
    'sin_marcar',coalesce((select jsonb_agg(x order by x) from (select distinct upper(a.ident) x from public.accesos_alberca a
        where a.condominio_id=p_condominio and a.ident is not null and btrim(a.ident)<>''
          and not exists(select 1 from public.alberca_estado_depto e where e.condominio_id=p_condominio and e.ident=upper(a.ident))) s),'[]'::jsonb));
end $$;

-- Guardar uno o varios: p_items = [{"ident":"B-12","estado":"deudor"|"al_corriente"|null,"meses":2,"nota":"..."}]
-- estado null borra la marca (vuelve a "Sin dato").
create or replace function public.pg_operaciones_alberca_estado_guardar(p_user text, p_password text, p_condominio bigint, p_items jsonb)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog' as $$
declare admin public.admins := echo_privado.operaciones_admin(p_user,p_password); it jsonb; v_ident text; v_estado text; n int := 0;
begin
  if not echo_privado.operaciones_acceso(admin,p_condominio) then return jsonb_build_object('ok',false,'error','Acceso no autorizado.'); end if;
  if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 or jsonb_array_length(p_items)>1000 then
    return jsonb_build_object('ok',false,'error','Nada que guardar.'); end if;
  for it in select * from jsonb_array_elements(p_items) loop
    v_ident := echo_privado.alberca_ident(it->>'ident');
    if v_ident is null or length(v_ident)>20 then continue; end if;
    v_estado := nullif(it->>'estado','');
    if v_estado is null then
      delete from public.alberca_estado_depto where condominio_id=p_condominio and ident=v_ident;
    elsif v_estado in ('deudor','al_corriente') then
      insert into public.alberca_estado_depto(condominio_id,ident,estado,meses,nota,actualizado_por,updated_at)
      values (p_condominio,v_ident,v_estado,
        case when v_estado='deudor' then nullif((it->>'meses')::int,0) end,
        nullif(left(btrim(coalesce(it->>'nota','')),200),''),admin.user_id,now())
      on conflict (condominio_id,ident) do update set estado=excluded.estado,meses=excluded.meses,nota=excluded.nota,
        actualizado_por=excluded.actualizado_por,updated_at=now();
    else continue; end if;
    n := n+1;
  end loop;
  return jsonb_build_object('ok',true,'guardados',n);
exception when invalid_text_representation then
  return jsonb_build_object('ok',false,'error','Los meses deben ser un número.');
end $$;

-- App de la alberquera (modo libre): estado del depto al registrar la visita.
create or replace function public.vig_unidad_libre(p_user text, p_password text, p_depto text) returns json
language plpgsql stable security definer set search_path to 'public','extensions','pg_temp' as $$
declare v public.vigilantes; v_ident text := upper(regexp_replace(btrim(coalesce(p_depto,'')),'[\s_]+','-','g'));
begin
  v := public.vig_auth(p_user,p_password);
  if v.user_id is null then return json_build_object('ok',false); end if;
  return json_build_object('ok',true,'ident',v_ident,
    'residente',(select json_build_object('nombre',a.nombre,'email',a.contacto_email,'telefono',a.contacto_telefono,'chip',a.chip) from public.accesos_alberca a
      where a.condominio_id=v.condominio_id and a.ident=v_ident and a.tipo_visitante='residente' order by a.hora_entrada desc limit 1),
    'rentero',(select json_build_object('nombre',a.nombre,'email',a.contacto_email,'telefono',a.contacto_telefono,'chip',a.chip) from public.accesos_alberca a
      where a.condominio_id=v.condominio_id and a.ident=v_ident and a.tipo_visitante='rentero' order by a.hora_entrada desc limit 1),
    'hoy',(select count(*) from public.accesos_alberca a where a.condominio_id=v.condominio_id and a.ident=v_ident
      and (a.hora_entrada at time zone 'America/Cancun')::date=(now() at time zone 'America/Cancun')::date),
    'estado',(select json_build_object('estado',e.estado,'meses',e.meses,'nota',e.nota) from public.alberca_estado_depto e
      where e.condominio_id=v.condominio_id and e.ident=v_ident));
end;$$;

-- App de la alberquera (modo libre): "Buscar depa" con la lista que marcó el admin.
create or replace function public.vig_estados_libre(p_user text, p_password text) returns json
language plpgsql stable security definer set search_path to 'public','extensions','pg_temp' as $$
declare v public.vigilantes;
begin
  v := public.vig_auth(p_user,p_password);
  if v.user_id is null then return json_build_object('ok',false); end if;
  return json_build_object('ok',true,'deptos',coalesce((select json_agg(json_build_object('ident',e.ident,'estado',e.estado,'meses',e.meses,'nota',e.nota) order by e.ident)
    from public.alberca_estado_depto e where e.condominio_id=v.condominio_id),'[]'::json));
end;$$;

revoke all on function public.pg_operaciones_alberca_estados(text,text,bigint), public.pg_operaciones_alberca_estado_guardar(text,text,bigint,jsonb),
  public.vig_unidad_libre(text,text,text), public.vig_estados_libre(text,text) from public;
grant execute on function public.pg_operaciones_alberca_estados(text,text,bigint), public.pg_operaciones_alberca_estado_guardar(text,text,bigint,jsonb),
  public.vig_unidad_libre(text,text,text), public.vig_estados_libre(text,text) to anon, authenticated;
