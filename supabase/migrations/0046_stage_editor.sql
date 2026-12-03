-- 0046_stage_editor.sql — editar las columnas (etapas) del tablero: agregar, renombrar, reordenar y eliminar. Solo administradores.

create or replace function public.add_stage(p_pipeline uuid, p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare org uuid := public.current_org_id(); sid uuid; n int;
begin
  if org is null or not public.is_org_admin() then raise exception 'Solo administradores'; end if;
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'El nombre es obligatorio'; end if;
  if length(trim(p_name)) > 40 then raise exception 'El nombre es muy largo (máx. 40)'; end if;
  if not exists (select 1 from public.pipelines where id = p_pipeline and organization_id = org) then raise exception 'Tablero no encontrado'; end if;
  select count(*) into n from public.stages where pipeline_id = p_pipeline;
  if n >= 12 then raise exception 'Máximo 12 columnas por tablero'; end if;
  insert into public.stages (organization_id, pipeline_id, name, order_position)
  values (org, p_pipeline, trim(p_name), (select coalesce(max(order_position) + 1, 0) from public.stages where pipeline_id = p_pipeline))
  returning id into sid;
  return sid;
end $$;

create or replace function public.rename_stage(p_id uuid, p_name text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_org_admin() then raise exception 'Solo administradores'; end if;
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'El nombre es obligatorio'; end if;
  if length(trim(p_name)) > 40 then raise exception 'El nombre es muy largo (máx. 40)'; end if;
  update public.stages set name = trim(p_name) where id = p_id and organization_id = public.current_org_id();
  if not found then raise exception 'Columna no encontrada'; end if;
end $$;

-- ids en el orden final deseado
create or replace function public.reorder_stages(p_pipeline uuid, p_ids uuid[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_org_admin() then raise exception 'Solo administradores'; end if;
  update public.stages s set order_position = t.idx - 1
    from unnest(p_ids) with ordinality as t(id, idx)
   where s.id = t.id and s.pipeline_id = p_pipeline and s.organization_id = public.current_org_id();
end $$;

-- elimina una columna; si tiene deals, se mueven al final de p_move_to
create or replace function public.delete_stage(p_id uuid, p_move_to uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare org uuid := public.current_org_id(); s public.stages; n int; base int;
begin
  if org is null or not public.is_org_admin() then raise exception 'Solo administradores'; end if;
  select * into s from public.stages where id = p_id and organization_id = org;
  if s.id is null then raise exception 'Columna no encontrada'; end if;
  select count(*) into n from public.stages where pipeline_id = s.pipeline_id;
  if n <= 1 then raise exception 'El tablero necesita al menos una columna'; end if;

  if exists (select 1 from public.deals where stage_id = p_id) then
    if p_move_to is null or p_move_to = p_id
       or not exists (select 1 from public.stages where id = p_move_to and pipeline_id = s.pipeline_id) then
      raise exception 'Elige a qué columna mover los deals';
    end if;
    select coalesce(max(position) + 1, 0) into base from public.deals where stage_id = p_move_to;
    update public.deals d set stage_id = p_move_to, position = base + r.rn - 1
      from (select id, row_number() over (order by position) as rn from public.deals where stage_id = p_id) r
     where d.id = r.id;
  end if;

  delete from public.stages where id = p_id;
  update public.stages st set order_position = r.rn - 1
    from (select id, row_number() over (order by order_position) as rn from public.stages where pipeline_id = s.pipeline_id) r
   where st.id = r.id;
end $$;

revoke execute on function public.add_stage(uuid, text), public.rename_stage(uuid, text),
  public.reorder_stages(uuid, uuid[]), public.delete_stage(uuid, uuid) from public, anon;
grant execute on function public.add_stage(uuid, text), public.rename_stage(uuid, text),
  public.reorder_stages(uuid, uuid[]), public.delete_stage(uuid, uuid) to authenticated;
