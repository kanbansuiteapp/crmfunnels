"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Composer, type Attachment } from "@/components/inbox/Composer";
import { MessageList } from "@/components/inbox/MessageList";
import type { Message } from "@/components/inbox/types";

export type ChatGroup = {
  id: string; name: string; type: "group" | "community" | "channel"; participants: number; avatar_url: string | null;
  last_message_at: string | null; last_message_preview: string | null; channel_name: string;
};

const PAGE = 300;
const when = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("es", { day: "2-digit", month: "2-digit" });
};

export function GroupChat({ initial, isAdmin, orgId }: { initial: ChatGroup[]; isAdmin: boolean; orgId: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [groups, setGroups] = useState(initial);
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const urlsRef = useRef(urls);
  urlsRef.current = urls;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const [err, setErr] = useState<string | null>(null);

  const loadGroups = useCallback(async () => {
    const { data } = await supabase.from("wa_groups")
      .select("id, name, type, participants, avatar_url, last_message_at, last_message_preview, channel:channels(name)")
      .eq("chat_enabled", true).order("last_message_at", { ascending: false, nullsFirst: false });
    if (data) setGroups(data.map((g: any) => ({ ...g, channel_name: g.channel?.name ?? "" })) as ChatGroup[]);
  }, [supabase]);

  const loadMessages = useCallback(async (id: string) => {
    const { data } = await supabase.from("group_chat_messages")
      .select("id, group_id, direction, content, status, timestamp, media_url, media_type, media_mime, media_name, sender_name")
      .eq("group_id", id).order("timestamp", { ascending: false }).limit(PAGE);
    if (!data || selectedRef.current !== id) return;
    const list = data.reverse().map((m: any) => ({ ...m, conversation_id: m.group_id, by_ai: false })) as Message[];
    setMessages(list);
    const missing = list.map((m) => m.media_url).filter((p): p is string => !!p && !urlsRef.current[p]);
    if (missing.length) {
      const { data: signed } = await supabase.storage.from("chat-media").createSignedUrls([...new Set(missing)], 3600);
      if (signed) {
        const add: Record<string, string> = {};
        for (const x of signed) if (x.signedUrl && x.path) add[x.path] = x.signedUrl;
        setUrls((u) => ({ ...u, ...add }));
      }
    }
  }, [supabase]);

  useEffect(() => {
    if (selected) loadMessages(selected);
    else setMessages([]);
  }, [selected, loadMessages]);

  // tiempo real: mensajes nuevos de grupos
  useEffect(() => {
    const ch = supabase.channel("group-chat")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "group_chat_messages" }, (p) => {
        const gid = (p.new as { group_id?: string }).group_id;
        if (gid && gid === selectedRef.current) loadMessages(gid);
        loadGroups();
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "group_chat_messages" }, (p) => {
        const gid = (p.new as { group_id?: string }).group_id;
        if (gid && gid === selectedRef.current) loadMessages(gid);
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [supabase, loadMessages, loadGroups]);

  async function send(content: string, media?: Attachment) {
    if (!selected) return;
    setErr(null);
    const { data, error } = await supabase.functions.invoke("group-chat", {
      body: { action: "send", group_id: selected, content, media: media && { path: media.path, name: media.name, mime: media.mime } },
    });
    if (error) setErr("No se pudo enviar el mensaje.");
    else if (data && data.ok === false) setErr(`Envío fallido: ${data.detail ?? data.error ?? "error"}`);
    loadMessages(selected);
    loadGroups();
  }

  const list = groups.filter((g) => g.name.toLowerCase().includes(q.trim().toLowerCase()));
  const current = groups.find((g) => g.id === selected) ?? null;

  return (
    <main className="flex h-full min-h-[calc(100vh-3.5rem)]">
      <section className={`${selected ? "hidden md:flex" : "flex"} w-full max-w-sm shrink-0 flex-col border-r border-slate-200 bg-white`} aria-label="Conversaciones de grupos">
        <div className="p-5">
          <h1 className="mb-4 text-2xl font-bold text-slate-900">Mensajes</h1>
          <input type="search" aria-label="Buscar" placeholder="Buscar grupo, comunidad o canal" value={q} onChange={(e) => setQ(e.target.value)}
            className="w-full rounded-full border border-slate-300 px-5 py-3 text-base" />
        </div>
        {groups.length === 0 ? (
          <div className="px-6 py-10 text-center text-base text-slate-600">
            <p>Aún no hay chats de grupos.</p>
            <p className="mt-2 text-sm">{isAdmin ? <>Activa el interruptor <b>Chat</b> de un grupo en <Link href="/groups" className="text-indigo-600 underline">Grupos, Comunidades y Canales</Link>.</> : "Pide a un administrador que active el chat de un grupo."}</p>
          </div>
        ) : (
          <ul className="min-h-0 flex-1 overflow-y-auto">
            {list.map((g) => (
              <li key={g.id}>
                <button onClick={() => setSelected(g.id)} className={`flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-slate-50 ${g.id === selected ? "bg-indigo-50" : ""}`}>
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full border bg-slate-100 text-slate-400">
                    {g.avatar_url
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={g.avatar_url} alt="" className="h-full w-full object-cover" />
                      : "👥"}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="truncate font-semibold text-slate-900">{g.name}</span>
                      <span className="shrink-0 text-xs text-slate-500">{when(g.last_message_at)}</span>
                    </span>
                    <span className="block truncate text-sm text-slate-600">{g.last_message_preview ?? "Sin mensajes todavía"}</span>
                  </span>
                </button>
              </li>
            ))}
            {list.length === 0 && <li className="px-6 py-6 text-center text-sm text-slate-500">Ningún chat coincide.</li>}
          </ul>
        )}
      </section>

      {current ? (
        <section className="flex min-w-0 flex-1 flex-col bg-slate-50" aria-label={`Chat de ${current.name}`}>
          <header className="flex items-center gap-3 border-b bg-white px-5 py-3">
            <button className="md:hidden" onClick={() => setSelected(null)} aria-label="Volver a la lista">←</button>
            <div className="min-w-0">
              <h2 className="truncate text-lg font-semibold">{current.name}</h2>
              <p className="text-xs text-slate-500">{current.participants} participantes · {current.channel_name}</p>
            </div>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto"><MessageList messages={messages} urls={urls} /></div>
          {err && <p className="px-4 pb-1 text-sm text-red-600" role="alert">{err}</p>}
          <div className="border-t bg-white p-3">
            <Composer channelName={current.channel_name} isAdmin={isAdmin} orgId={orgId} conversationId={`groups/${current.id}`} onSend={send} />
          </div>
        </section>
      ) : (
        <section className="hidden flex-1 items-center justify-center bg-slate-50 text-base text-slate-500 md:flex">Selecciona una conversación</section>
      )}
    </main>
  );
}
