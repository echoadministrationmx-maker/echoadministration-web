-- Control de alberca separado por manzana: un link y un usuario por condominio.
-- /alberca/manzana-80 (catálogo de residentes), /alberca/manzana-60 (padrón M60),
-- /alberca/manzana-77 (sin datos: edificio y depto escritos a mano). Cada usuario solo ve su manzana.

insert into public.condominios(codigo,nombre,ciudad,estado,pais,activo,zona_horaria)
select 'M77','Manzana 77','Tulum','Quintana Roo','México',false,'America/Cancun'
where not exists(select 1 from public.condominios where codigo='M77');

alter table public.accesos_alberca add column if not exists contacto_email text;
alter table public.accesos_alberca add column if not exists contacto_telefono text;
create index if not exists accesos_alberca_cond_ident on public.accesos_alberca(condominio_id, ident, hora_entrada desc);

-- Sesión: a qué manzana pertenece el usuario y cómo trabaja.
create or replace function public.vig_sesion(p_user text, p_password text) returns json
language plpgsql stable security definer set search_path to 'public','extensions','pg_temp' as $$
declare v public.vigilantes; c public.condominios;
begin
  v := public.vig_auth(p_user,p_password);
  if v.user_id is null then return json_build_object('ok',false); end if;
  select * into c from public.condominios where id=v.condominio_id;
  return json_build_object('ok',true,'nombre',v.nombre,'codigo',c.codigo,'manzana',c.nombre,
    'modo',case when c.codigo in ('M80','M60') then 'catalogo' else 'libre' end);
end;$$;

-- Meses de 2026 (hasta el mes pasado) sin mensualidad registrada en M60.
create or replace function echo_privado.vig_vencidos_m60(p_unidad bigint) returns integer
language sql stable set search_path to 'pg_catalog' as $$
  select count(*)::int from generate_series(date '2026-01-01',
      (date_trunc('month',(now() at time zone 'America/Cancun'))::date - interval '1 month')::date, interval '1 month') m
  where not exists(select 1 from echo_privado.operaciones_historial_m60 h
    where h.unidad_id=p_unidad and h.tipo='mensualidad' and date_trunc('month',h.periodo)=m);
$$;

create or replace function public.vig_catalogo(p_user text, p_password text) returns json
language plpgsql stable security definer set search_path to 'public','extensions','pg_temp' as $$
declare v public.vigilantes; v_corte date; v_cond text; v_cod text;
begin
  v := public.vig_auth(p_user,p_password);
  if v.user_id is null then return json_build_object('ok',false); end if;
  select nombre,codigo into v_cond,v_cod from public.condominios where id=v.condominio_id;
  if v_cod='M80' then
    select (mes_corte + interval '1 month - 1 day')::date into v_corte from public.config_operacion where id=1;
    return json_build_object('ok',true,'edificios',coalesce((
      select json_agg(json_build_object('edificio',e,'deptos',d) order by e) from (
        select upper(regexp_replace(coalesce(r.num,''),'\s+','','g')) e,
          json_agg(json_build_object('id',r.id_residente,'depto',regexp_replace(r.departamento,'\s+','','g'),
            'vencidos',(select count(*) from public.pagos p where p.id_residente=r.id_residente and p.estado='pendiente' and p.fecha_vencimiento::date <= v_corte))
            order by lpad(regexp_replace(r.departamento,'\D','','g'),4,'0'), r.departamento) d
        from public.residentes r where r.condominio = v_cond or r.condominio_id = v.condominio_id
        group by 1) x where e<>''),'[]'::json));
  elsif v_cod='M60' then
    return json_build_object('ok',true,'edificios',coalesce((
      select json_agg(json_build_object('edificio',e,'deptos',d) order by e) from (
        select upper(btrim(u.edificio)) e,
          json_agg(json_build_object('id',u.id,'depto',btrim(u.numero),'vencidos',echo_privado.vig_vencidos_m60(u.id))
            order by lpad(regexp_replace(u.numero,'\D','','g'),4,'0'), u.numero) d
        from public.unidades u where u.condominio_id=v.condominio_id and u.activa group by 1) x where e<>''),'[]'::json));
  end if;
  return json_build_object('ok',true,'edificios','[]'::json);
end;$$;

-- Ficha: M80 (residentes) o M60 (padrón). El chip cae al último usado en la alberca si no hay registrado.
create or replace function public.vig_unidad(p_user text, p_password text, p_id_residente integer) returns json
language plpgsql stable security definer set search_path to 'public','extensions','pg_temp' as $$
declare v public.vigilantes; r public.residentes; u public.unidades; p record; v_corte date; v_cond text; v_cod text; v_ident text; v_hoy date := (now() at time zone 'America/Cancun')::date;
begin
  v := public.vig_auth(p_user,p_password);
  if v.user_id is null then return json_build_object('ok',false); end if;
  select nombre,codigo into v_cond,v_cod from public.condominios where id=v.condominio_id;
  if v_cod='M80' then
    select * into r from public.residentes x where x.id_residente=p_id_residente and (x.condominio=v_cond or x.condominio_id=v.condominio_id);
    if r.id_residente is null then return json_build_object('ok',false,'error','Departamento no encontrado'); end if;
    select (mes_corte + interval '1 month - 1 day')::date into v_corte from public.config_operacion where id=1;
    v_ident := upper(regexp_replace(coalesce(r.num,''),'\s+','','g'))||'-'||regexp_replace(r.departamento,'\s+','','g');
    return json_build_object('ok',true,'id',r.id_residente,'ident',v_ident,'propietario',r.nombre_completo,
      'email',nullif(btrim(coalesce(r.email,'')),''),'telefono',nullif(btrim(coalesce(r.telefono,r.whatsapp,'')),''),
      'chip',coalesce(nullif(btrim(coalesce(r.chip,'')),''),(select a.chip from public.accesos_alberca a where a.condominio_id=v.condominio_id and a.id_residente=r.id_residente and a.tipo_visitante='residente' and a.chip is not null order by a.hora_entrada desc limit 1)),
      'rentando',coalesce(r.rentando,false),'ocupante',nullif(btrim(coalesce(r.ocupante,'')),''),
      'vencidos',(select count(*) from public.pagos x where x.id_residente=r.id_residente and x.estado='pendiente' and x.fecha_vencimiento::date <= v_corte),
      'renteros',coalesce((select json_agg(json_build_object('id',i.id,'nombre',i.nombre_completo,'email',nullif(i.email,''),'telefono',nullif(i.telefono,''),
          'personas',i.personas,'chip',nullif(i.chip,''),'vehiculo',nullif(i.vehiculo,''),'hasta',i.fecha_fin) order by i.created_at desc)
        from public.inquilinos i where i.id_residente=r.id_residente and i.activo and (i.fecha_fin is null or i.fecha_fin >= current_date)),'[]'::json),
      'hoy',(select count(*) from public.accesos_alberca a where a.condominio_id=v.condominio_id and a.id_residente=r.id_residente and (a.hora_entrada at time zone 'America/Cancun')::date=v_hoy));
  elsif v_cod='M60' then
    select * into u from public.unidades x where x.id=p_id_residente and x.condominio_id=v.condominio_id and x.activa;
    if u.id is null then return json_build_object('ok',false,'error','Departamento no encontrado'); end if;
    select pp.id,pp.nombre,pp.email,pp.telefono,pp.whatsapp into p from echo_privado.operaciones_titularidades t
      join echo_privado.operaciones_propietarios pp on pp.id=t.propietario_id where t.unidad_id=u.id and pp.condominio_id=v.condominio_id order by pp.id limit 1;
    return json_build_object('ok',true,'id',u.id,'ident',upper(btrim(u.edificio))||'-'||btrim(u.numero),'propietario',p.nombre,
      'email',nullif(btrim(coalesce(p.email,'')),''),'telefono',nullif(btrim(coalesce(p.whatsapp,p.telefono,'')),''),
      'chip',(select a.chip from public.accesos_alberca a where a.condominio_id=v.condominio_id and a.unidad_id=u.id and a.tipo_visitante='residente' and a.chip is not null order by a.hora_entrada desc limit 1),
      'rentando',exists(select 1 from public.inquilinos i where i.unidad_id=u.id and i.condominio_id=v.condominio_id and i.activo),'ocupante',null,
      'vencidos',echo_privado.vig_vencidos_m60(u.id),
      'renteros',coalesce((select json_agg(json_build_object('id',i.id,'nombre',i.nombre_completo,'email',nullif(i.email,''),'telefono',nullif(i.telefono,''),
          'personas',i.personas,'chip',nullif(i.chip,''),'vehiculo',nullif(i.vehiculo,''),'hasta',i.fecha_fin) order by i.created_at desc)
        from public.inquilinos i where i.unidad_id=u.id and i.condominio_id=v.condominio_id and i.activo and (i.fecha_fin is null or i.fecha_fin >= current_date)),'[]'::json),
      'hoy',(select count(*) from public.accesos_alberca a where a.condominio_id=v.condominio_id and a.unidad_id=u.id and (a.hora_entrada at time zone 'America/Cancun')::date=v_hoy));
  end if;
  return json_build_object('ok',false,'error','Esta manzana no tiene catálogo');
end;$$;

-- Manzana sin datos (M77): lo último que se registró de ese depto para precargar el formulario.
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
      and (a.hora_entrada at time zone 'America/Cancun')::date=(now() at time zone 'America/Cancun')::date));
end;$$;

-- Registro de visita. M80 conserva su lógica (vig_registrar_visita_m80); M60 actualiza el padrón; M77 guarda en la bitácora.
do $$ begin
  if not exists(select 1 from pg_proc where proname='vig_registrar_visita_m80') then
    alter function public.vig_registrar_visita(text,text,integer,text,text,integer,text,text,text,text) rename to vig_registrar_visita_m80;
  end if;
end $$;
revoke all on function public.vig_registrar_visita_m80(text,text,integer,text,text,integer,text,text,text,text) from public, anon, authenticated;

create or replace function public.vig_registrar_visita(p_user text, p_password text, p_id_residente integer, p_tipo text, p_nombre text, p_personas integer, p_chip text, p_notas text, p_email text, p_telefono text, p_depto text default null) returns json
language plpgsql security definer set search_path to 'public','extensions','pg_temp' as $$
declare v public.vigilantes; v_cod text; u public.unidades; p echo_privado.operaciones_propietarios; i public.inquilinos; res json;
  v_chip text := nullif(upper(btrim(coalesce(p_chip,''))),'');
  v_mail text := nullif(lower(btrim(coalesce(p_email,''))),'');
  v_tel text := nullif(regexp_replace(coalesce(p_telefono,''),'[^0-9+]','','g'),'');
  v_nombre text := left(btrim(coalesce(p_nombre,'')),120);
  v_ident text; v_cambios text[] := '{}';
begin
  v := public.vig_auth(p_user,p_password);
  if v.user_id is null then return json_build_object('ok',false,'error','Sesión vencida, vuelve a entrar.'); end if;
  if p_tipo not in ('residente','rentero') then return json_build_object('ok',false,'error','Indica si es residente o rentero.'); end if;
  if char_length(v_nombre) < 3 then return json_build_object('ok',false,'error','Escribe el nombre de quien entra.'); end if;
  if coalesce(p_personas,0) not between 1 and 30 then return json_build_object('ok',false,'error','Revisa el número de personas.'); end if;
  if v_chip is not null and char_length(v_chip) > 40 then return json_build_object('ok',false,'error','Revisa el número de chip.'); end if;
  if v_mail is not null and (v_mail !~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' or char_length(v_mail)>120) then return json_build_object('ok',false,'error','Revisa el correo.'); end if;
  if v_tel is not null and char_length(regexp_replace(v_tel,'\D','','g')) not between 10 and 13 then return json_build_object('ok',false,'error','El celular debe tener 10 dígitos.'); end if;
  select codigo into v_cod from public.condominios where id=v.condominio_id;

  if v_cod='M80' then
    res := public.vig_registrar_visita_m80(p_user,p_password,p_id_residente,p_tipo,p_nombre,p_personas,p_chip,p_notas,p_email,p_telefono);
    if (res->>'ok')::boolean then
      update public.accesos_alberca set contacto_email=v_mail, contacto_telefono=v_tel
      where id=(select max(id) from public.accesos_alberca where condominio_id=v.condominio_id and id_residente=p_id_residente);
    end if;
    return res;

  elsif v_cod='M60' then
    select * into u from public.unidades x where x.id=p_id_residente and x.condominio_id=v.condominio_id and x.activa;
    if u.id is null then return json_build_object('ok',false,'error','Departamento no encontrado.'); end if;
    v_ident := upper(btrim(u.edificio))||'-'||btrim(u.numero);
    if p_tipo='residente' then
      select pp.* into p from echo_privado.operaciones_titularidades t join echo_privado.operaciones_propietarios pp on pp.id=t.propietario_id
        where t.unidad_id=u.id and pp.condominio_id=v.condominio_id order by pp.id limit 1;
      if p.id is not null then
        if v_mail is not null and v_mail is distinct from lower(btrim(coalesce(p.email,''))) then v_cambios := v_cambios||'correo'::text; end if;
        if v_tel is not null and v_tel is distinct from regexp_replace(coalesce(p.whatsapp,p.telefono,''),'[^0-9+]','','g') then v_cambios := v_cambios||'celular'::text; end if;
        if array_length(v_cambios,1) > 0 then
          insert into echo_privado.operaciones_contacto_ediciones_m60(propietario_id,anterior,nuevo,editado_por)
          values(p.id, jsonb_build_object('email',p.email,'telefono',p.telefono,'whatsapp',p.whatsapp),
            jsonb_build_object('email',case when 'correo'=any(v_cambios) then v_mail else p.email end,
              'whatsapp',case when 'celular'=any(v_cambios) then v_tel else p.whatsapp end), 'alberca:'||p_user);
          update echo_privado.operaciones_propietarios set
            email=case when 'correo'=any(v_cambios) then v_mail else email end,
            whatsapp=case when 'celular'=any(v_cambios) then v_tel else whatsapp end
          where id=p.id;
        end if;
      end if;
    else
      select * into i from public.inquilinos x where x.unidad_id=u.id and x.condominio_id=v.condominio_id and x.activo and (x.fecha_fin is null or x.fecha_fin>=current_date)
        order by (lower(x.nombre_completo)=lower(v_nombre)) desc, x.created_at desc limit 1;
      if i.id is null then
        insert into public.inquilinos(unidad_id,condominio_id,nombre_completo,email,telefono,tipo,fecha_inicio,personas,chip,activo,notas)
        values(u.id,v.condominio_id,v_nombre,v_mail,v_tel,'renta',current_date,p_personas,v_chip,true,'Alta desde control de alberca ('||p_user||')');
        v_cambios := v_cambios||'rentero nuevo'::text;
      else
        if v_mail is not null and v_mail is distinct from lower(coalesce(i.email,'')) then v_cambios := v_cambios||'correo'::text; end if;
        if v_tel is not null and v_tel is distinct from regexp_replace(coalesce(i.telefono,''),'[^0-9+]','','g') then v_cambios := v_cambios||'celular'::text; end if;
        update public.inquilinos set email=case when 'correo'=any(v_cambios) then v_mail else email end,
          telefono=case when 'celular'=any(v_cambios) then v_tel else telefono end,
          chip=coalesce(nullif(btrim(chip),''),v_chip), updated_at=now() where id=i.id;
      end if;
    end if;
    insert into public.accesos_alberca(condominio_id, unidad_id, ident, nombre, chip, invitados, notas, registrado_por, tipo_visitante, contacto_email, contacto_telefono)
    values (v.condominio_id, u.id, v_ident, v_nombre, v_chip, p_personas-1, nullif(left(btrim(coalesce(p_notas,'')),300),''), p_user, p_tipo, v_mail, v_tel);
    return json_build_object('ok',true,'ident',v_ident,'actualizado',v_cambios);

  else
    v_ident := upper(regexp_replace(btrim(coalesce(p_depto,'')),'[\s_]+','-','g'));
    if v_ident !~ '^[A-Z0-9]{1,4}-[A-Z0-9]{1,5}$' then return json_build_object('ok',false,'error','Escribe la letra del edificio y el número de depto.'); end if;
    insert into public.accesos_alberca(condominio_id, ident, nombre, chip, invitados, notas, registrado_por, tipo_visitante, contacto_email, contacto_telefono)
    values (v.condominio_id, v_ident, v_nombre, v_chip, p_personas-1, nullif(left(btrim(coalesce(p_notas,'')),300),''), p_user, p_tipo, v_mail, v_tel);
    return json_build_object('ok',true,'ident',v_ident,'actualizado','{}'::text[]);
  end if;
end;$$;
revoke all on function public.vig_sesion(text,text), public.vig_unidad_libre(text,text,text),
  public.vig_registrar_visita(text,text,integer,text,text,integer,text,text,text,text,text) from public;
grant execute on function public.vig_sesion(text,text), public.vig_unidad_libre(text,text,text),
  public.vig_registrar_visita(text,text,integer,text,text,integer,text,text,text,text,text) to anon, authenticated;

-- Salida e incidencias: siempre dentro de la manzana del usuario.
create or replace function public.vig_salida(p_user text, p_password text, p_id bigint) returns json
language plpgsql security definer set search_path to 'public','extensions','pg_temp' as $$
declare v public.vigilantes;
begin
  v := public.vig_auth(p_user,p_password);
  if v.user_id is null then return json_build_object('ok',false); end if;
  update public.accesos_alberca set hora_salida=now() where id=p_id and hora_salida is null and condominio_id=v.condominio_id;
  return json_build_object('ok',found);
end;$$;

CREATE OR REPLACE FUNCTION public.vig_tablero(p_user text, p_password text)
 RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
declare v public.vigilantes; v_hoy date := (now() at time zone 'America/Cancun')::date;
begin
  v := public.vig_auth(p_user,p_password);
  if v.user_id is null then return json_build_object('ok',false); end if;
  return json_build_object('ok',true,
    'accesos', coalesce((select json_agg(row_to_json(t)) from (
      select id, ident, nombre, chip, invitados, hora_entrada, hora_salida, notas, tipo_visitante
      from public.accesos_alberca
      where condominio_id=v.condominio_id and (hora_entrada at time zone 'America/Cancun')::date = v_hoy
      order by hora_entrada desc) t),'[]'::json),
    'resumen', (select json_build_object(
        'visitas', count(*), 'personas', coalesce(sum(1+invitados),0),
        'dentro', coalesce(sum(1+invitados) filter (where hora_salida is null),0),
        'invitados', coalesce(sum(invitados),0))
      from public.accesos_alberca where condominio_id=v.condominio_id and (hora_entrada at time zone 'America/Cancun')::date = v_hoy),
    'incidencias', coalesce((select json_agg(row_to_json(i)) from (
      select id, categoria, descripcion, estado, departamento, created_at, respuesta
      from public.incidencias
      where estado <> 'resuelta' and (condominio_id = v.condominio_id or (condominio_id is null and v.condominio_id = 1))
        and (asignado_a = p_user or (asignado_a is null and lower(coalesce(categoria,'')) like '%alberca%'))
      order by created_at desc limit 40) i),'[]'::json));
end;$function$;

CREATE OR REPLACE FUNCTION public.vig_actualizar_incidencia(p_user text, p_password text, p_id bigint, p_estado text, p_nota text default null)
 RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
declare v public.vigilantes;
begin
  v := public.vig_auth(p_user,p_password);
  if v.user_id is null then return json_build_object('ok',false); end if;
  if p_estado not in ('en_proceso','resuelta') then return json_build_object('ok',false,'error','Estado inválido'); end if;
  update public.incidencias set estado=p_estado, updated_at=now(),
    respuesta=case when p_estado='resuelta' and nullif(btrim(coalesce(p_nota,'')),'') is not null then left(btrim(p_nota),1000) else respuesta end,
    respondido_por=case when p_estado='resuelta' then coalesce(v.nombre, p_user) else respondido_por end,
    respondido_at=case when p_estado='resuelta' then now() else respondido_at end
  where id=p_id and estado <> 'resuelta' and (condominio_id = v.condominio_id or (condominio_id is null and v.condominio_id = 1))
    and (asignado_a = p_user or (asignado_a is null and lower(coalesce(categoria,'')) like '%alberca%'));
  if not found then return json_build_object('ok',false,'error','Incidencia no encontrada'); end if;
  return json_build_object('ok',true);
end;$function$;

-- Usuarios por manzana (la de M80 ya existe: alberca / Tulum1).
insert into public.vigilantes(user_id,password_hash,nombre,condominio_id,puesto,activo)
select x.u, extensions.crypt(x.p,extensions.gen_salt('bf')), x.n, (select id from public.condominios where codigo=x.c), 'Alberca', true
from (values ('alberca60','Tulum60','Alberca Manzana 60','M60'),('alberca77','Tulum77','Alberca Manzana 77','M77')) x(u,p,n,c)
where not exists(select 1 from public.vigilantes v where v.user_id=x.u);
