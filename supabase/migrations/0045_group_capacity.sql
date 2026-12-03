-- 0045_group_capacity.sql — "Capacidad": con el interruptor activo, el grupo se considera lleno al llegar a su máximo
-- (capacity, o 1024 si no se definió) y las campañas dejan de enviarle gente.

alter table public.wa_groups
  add column if not exists capacity_alert text check (capacity_alert in ('near', 'full')),
  add column if not exists capacity_checked_at timestamptz;

-- los grupos creados por campañas ya tenían tope: conservan su comportamiento
update public.wa_groups set auto_capacity = true where capacity is not null and not auto_capacity;

-- clic público (versión de 0029 + capacidad por grupo): un grupo cuenta como lleno si supera el máximo de la campaña
-- o, con su interruptor "Capacidad" activo, su propio máximo (capacity, o 1024 por defecto)
drop function if exists public.group_campaign_click(text);
create or replace function public.group_campaign_click(p_slug text, p_prev uuid default null)
returns table (link text, group_id uuid) language plpgsql security definer set search_path = '' as $$
declare c public.group_campaigns; gid uuid; l text;
begin
  update public.group_campaigns set clicks = clicks + 1 where slug = p_slug returning * into c;
  if c.id is null then return; end if;

  if c.remember_visitor and p_prev is not null then
    select g.invite_link, g.id into l, gid
      from public.group_campaign_groups cg join public.wa_groups g on g.id = cg.group_id
     where cg.campaign_id = c.id and g.id = p_prev and g.invite_link is not null
       and not (g.auto_capacity and g.participants >= coalesce(g.capacity, 1024));
  end if;

  if gid is null then
    select g.invite_link, g.id into l, gid
      from public.group_campaign_groups cg join public.wa_groups g on g.id = cg.group_id
     where cg.campaign_id = c.id and g.invite_link is not null
     order by (g.participants >= c.max_participants or cg.clicks >= c.max_clicks
               or (g.auto_capacity and g.participants >= coalesce(g.capacity, 1024))),
              case when c.strategy = 'balanced' then cg.clicks else 0 end, cg.position
     limit 1;
  end if;

  if gid is null then return; end if;
  update public.group_campaign_groups cg set clicks = cg.clicks + 1 where cg.campaign_id = c.id and cg.group_id = gid;
  return query select l, gid;
end $$;
revoke execute on function public.group_campaign_click(text, uuid) from public;
grant execute on function public.group_campaign_click(text, uuid) to anon, authenticated;

-- máximo de participantes del grupo (null = el predeterminado de WhatsApp, 1024)
create or replace function public.set_group_max(p_id uuid, p_max int)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_org_admin() then raise exception 'Solo administradores'; end if;
  if p_max is not null and (p_max < 2 or p_max > 5000) then raise exception 'El máximo debe estar entre 2 y 5000'; end if;
  update public.wa_groups set capacity = p_max, capacity_alert = null, capacity_checked_at = null, updated_at = now()
   where id = p_id and organization_id = public.current_org_id();
  if not found then raise exception 'Grupo no encontrado'; end if;
end $$;
revoke execute on function public.set_group_max(uuid, int) from public, anon;
grant execute on function public.set_group_max(uuid, int) to authenticated;

-- al encender el interruptor se vuelve a medir enseguida
create or replace function public.set_group_capacity(p_id uuid, p_on boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_org_admin() then raise exception 'Solo administradores'; end if;
  update public.wa_groups set auto_capacity = coalesce(p_on, false), capacity_alert = null, capacity_checked_at = null, updated_at = now()
   where id = p_id and organization_id = public.current_org_id();
  if not found then raise exception 'Grupo no encontrado'; end if;
end $$;
