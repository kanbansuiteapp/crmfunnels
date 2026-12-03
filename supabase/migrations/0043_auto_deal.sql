-- 0043_auto_deal.sql — todo contacto que escribe tiene su deal en la primera etapa del primer pipeline (aparece en Tableros)

create or replace function public.ensure_deal(p_org uuid, p_contact uuid, p_assignee uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare pid uuid; sid uuid; ttl text;
begin
  if exists (select 1 from public.deals where contact_id = p_contact) then return; end if;
  select id into pid from public.pipelines where organization_id = p_org order by created_at limit 1;
  if pid is null then return; end if;
  select id into sid from public.stages where pipeline_id = pid order by order_position limit 1;
  if sid is null then return; end if;
  select coalesce(nullif(trim(name), ''), phone_number) into ttl from public.contacts where id = p_contact;
  insert into public.deals (organization_id, pipeline_id, stage_id, contact_id, assignee_id, title, position)
  values (p_org, pid, sid, p_contact, p_assignee, coalesce(ttl, 'Nuevo contacto'),
          (select coalesce(max(position) + 1, 0) from public.deals where stage_id = sid));
end $$;
revoke execute on function public.ensure_deal(uuid, uuid, uuid) from public, anon, authenticated;

create or replace function public.ingest_message(
  p_channel_id uuid, p_phone text, p_name text, p_content text, p_media_url text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  org uuid;
  phone text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  cid uuid; conv uuid; assignee uuid;
begin
  select organization_id into org from public.channels where id = p_channel_id;
  if org is null then raise exception 'Canal inexistente'; end if;
  if not (select active from public.organizations where id = org) then return null; end if;
  if length(phone) < 6 then raise exception 'Teléfono inválido'; end if;
  phone := '+' || phone;

  begin
    insert into public.contacts (organization_id, phone_number, name)
    values (org, phone, nullif(trim(p_name), ''))
    on conflict (organization_id, phone_number)
      do update set name = coalesce(public.contacts.name, nullif(trim(p_name), ''))
    returning id into cid;
  exception when sqlstate 'LC001' then
    update public.organizations set contact_limit_hits = contact_limit_hits + 1 where id = org;
    return null;
  end;

  select id, assignee_id into conv, assignee
    from public.conversations where channel_id = p_channel_id and contact_id = cid;

  if conv is null then
    insert into public.conversations (organization_id, channel_id, contact_id, ai_enabled)
    values (org, p_channel_id, cid,
            exists (select 1 from public.channels where id = p_channel_id and ai_agent_id is not null))
    returning id into conv;
  end if;

  if assignee is null then
    select p.id into assignee
      from public.profiles p
     where p.organization_id = org
       and (p.assigned_phone_ids = '{}' or p_channel_id = any (p.assigned_phone_ids))
     order by (select count(*) from public.conversations c
                where c.assignee_id = p.id and c.status = 'open'), p.created_at
     limit 1;
    update public.conversations set assignee_id = assignee where id = conv;
  end if;

  insert into public.messages (organization_id, conversation_id, contact_id, direction, content, media_url, status)
  values (org, conv, cid, 'in', p_content, p_media_url, 'received');
  update public.conversations set last_message_at = now(), status = 'open' where id = conv;

  -- encola el evento si hay automatizaciones por mensaje o si el contacto tiene una pregunta esperando respuesta
  if exists (select 1 from public.automations a where a.organization_id = org
              and a.trigger_type = 'incoming_message' and a.enabled)
     or exists (select 1 from public.automation_runs r where r.contact_id = cid and r.status = 'awaiting_reply') then
    insert into public.automation_events (organization_id, type, contact_id, conversation_id, payload)
    values (org, 'incoming_message', cid, conv, jsonb_build_object('text', coalesce(p_content, '')));
  end if;
  perform public.ensure_deal(org, cid, assignee);
  return conv;
end $$;

-- contactos que ya existían sin deal
select public.ensure_deal(c.organization_id, c.id,
       (select cv.assignee_id from public.conversations cv where cv.contact_id = c.id order by cv.last_message_at desc nulls last limit 1))
  from public.contacts c
 where not exists (select 1 from public.deals d where d.contact_id = c.id);
