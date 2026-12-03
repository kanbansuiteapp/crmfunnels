-- 0044_group_chat.sql — chat de grupos, comunidades y canales: se guarda solo lo de los grupos con "Chat" activado

alter table public.wa_groups
  add column if not exists chat_enabled boolean not null default false,
  add column if not exists chat_since timestamptz,
  add column if not exists last_message_at timestamptz,
  add column if not exists last_message_preview text;

create table public.group_chat_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  group_id uuid not null references public.wa_groups(id) on delete cascade,
  direction text not null check (direction in ('in', 'out')),
  wa_message_id text,
  sender_jid text,
  sender_name text,
  sender_id uuid references public.profiles(id) on delete set null,   -- quien lo envió desde el CRM
  content text,
  media_url text, media_type text, media_mime text, media_name text,
  status text not null default 'received',
  timestamp timestamptz not null default now()
);
create unique index group_chat_wa_id on public.group_chat_messages (group_id, wa_message_id) where wa_message_id is not null;
create index on public.group_chat_messages (group_id, timestamp desc);
alter table public.group_chat_messages enable row level security;
revoke all on public.group_chat_messages from anon;
revoke insert, update, delete on public.group_chat_messages from authenticated;
create policy "group_chat_read" on public.group_chat_messages for select to authenticated
  using (organization_id = (select public.current_org_id()));
alter publication supabase_realtime add table public.group_chat_messages;

-- interruptor "Chat" de la tabla de grupos (solo administradores). Al activarlo por primera vez se fija el punto de partida.
create or replace function public.set_group_chat(p_id uuid, p_on boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_org_admin() then raise exception 'Solo administradores'; end if;
  update public.wa_groups
     set chat_enabled = coalesce(p_on, false),
         chat_since = case when coalesce(p_on, false) then coalesce(chat_since, now()) else chat_since end,
         updated_at = now()
   where id = p_id and organization_id = public.current_org_id();
  if not found then raise exception 'Grupo no encontrado'; end if;
end $$;
revoke execute on function public.set_group_chat(uuid, boolean) from public, anon;
grant execute on function public.set_group_chat(uuid, boolean) to authenticated;

-- mensaje que llega por el webhook (solo service_role). Devuelve el id si se guardó; null si el grupo no tiene el chat activo,
-- si ya estaba guardado o si es el eco de un mensaje que el CRM acaba de enviar.
create or replace function public.ingest_group_message(
  p_channel uuid, p_jid text, p_wa_id text, p_sender_jid text, p_sender_name text, p_content text, p_out boolean, p_ts timestamptz
) returns uuid language plpgsql security definer set search_path = '' as $$
declare g uuid; org uuid; mid uuid;
begin
  select id, organization_id into g, org from public.wa_groups where channel_id = p_channel and jid = p_jid and chat_enabled;
  if g is null then return null; end if;

  if p_out then
    update public.group_chat_messages set wa_message_id = p_wa_id
     where id = (select id from public.group_chat_messages
                  where group_id = g and direction = 'out' and wa_message_id is null and sender_id is not null
                    and coalesce(content, '') = coalesce(p_content, '') and timestamp > now() - interval '2 minutes'
                  order by timestamp desc limit 1)
    returning id into mid;
    if mid is not null then return null; end if;
  end if;

  insert into public.group_chat_messages (organization_id, group_id, direction, wa_message_id, sender_jid, sender_name, content, timestamp)
  values (org, g, case when p_out then 'out' else 'in' end, p_wa_id, p_sender_jid, nullif(trim(p_sender_name), ''), p_content, coalesce(p_ts, now()))
  on conflict (group_id, wa_message_id) where wa_message_id is not null do nothing
  returning id into mid;
  if mid is null then return null; end if;

  update public.wa_groups set last_message_at = greatest(coalesce(last_message_at, '-infinity'), coalesce(p_ts, now())),
         last_message_preview = left(coalesce(nullif(p_content, ''), '📎 Archivo'), 80)
   where id = g;
  return mid;
end $$;
revoke execute on function public.ingest_group_message(uuid, text, text, text, text, text, boolean, timestamptz) from public, anon, authenticated;

-- historial anterior (solo service_role): [{wa_id, sender_jid, sender_name, content, out, ts}]
create or replace function public.import_group_history(p_group uuid, p_rows jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare org uuid; n int; last_ts timestamptz;
begin
  select organization_id into org from public.wa_groups where id = p_group;
  if org is null then raise exception 'Grupo no encontrado'; end if;
  with ins as (
    insert into public.group_chat_messages (organization_id, group_id, direction, wa_message_id, sender_jid, sender_name, content, timestamp)
    select org, p_group, case when (r ->> 'out')::boolean then 'out' else 'in' end, r ->> 'wa_id', r ->> 'sender_jid',
           nullif(trim(r ->> 'sender_name'), ''), r ->> 'content', (r ->> 'ts')::timestamptz
      from jsonb_array_elements(p_rows) r
     where coalesce(r ->> 'wa_id', '') <> ''
    on conflict (group_id, wa_message_id) where wa_message_id is not null do nothing
    returning timestamp, content)
  select count(*), max(timestamp) into n, last_ts from ins;
  update public.wa_groups g set
         last_message_at = greatest(coalesce(g.last_message_at, '-infinity'), coalesce(last_ts, '-infinity')),
         last_message_preview = coalesce(g.last_message_preview,
           (select left(coalesce(nullif(m.content, ''), '📎 Archivo'), 80) from public.group_chat_messages m where m.group_id = p_group order by m.timestamp desc limit 1))
   where g.id = p_group;
  return n;
end $$;
revoke execute on function public.import_group_history(uuid, jsonb) from public, anon, authenticated;
