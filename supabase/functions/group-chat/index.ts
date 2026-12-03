// Chat de grupos desde el panel: { action: "send", group_id, content?, media? } | { action: "history", group_id }
// Con el JWT del usuario: RLS decide qué grupos puede ver.
// deno-lint-ignore-file no-explicit-any
import { createClient } from "npm:@supabase/supabase-js@2";
import { mediaTypeOf, sendMedia, sendText, toBase64 } from "../_shared/provider.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const MAX_BYTES = 16 * 1024 * 1024;
const HISTORY_PAGES = 5; // 5 × 100 = hasta 500 mensajes anteriores
const PAGE = 100;

// texto de un mensaje de Evolution; los archivos del historial quedan como marcador (no se descargan)
function textOf(m: any): string | null {
  const x = m ?? {};
  const t = x.conversation ?? x.extendedTextMessage?.text ?? x.imageMessage?.caption ?? x.videoMessage?.caption ?? x.documentMessage?.caption ?? null;
  if (t) return String(t);
  if (x.imageMessage) return "📷 Foto";
  if (x.videoMessage) return "🎥 Video";
  if (x.audioMessage) return "🎤 Audio";
  if (x.documentMessage) return "📄 Documento";
  if (x.stickerMessage) return "Sticker";
  return null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  const auth = req.headers.get("Authorization") ?? "";
  const url = Deno.env.get("SUPABASE_URL")!;
  const user = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const { data: u } = await user.auth.getUser();
  if (!u.user) return json({ error: "unauthorized" }, 401);

  const { action, group_id, content, media } = await req.json().catch(() => ({}));
  if (!group_id) return json({ error: "datos inválidos" }, 400);

  const { data: g } = await user.from("wa_groups")
    .select("id, organization_id, channel_id, jid, name, chat_enabled, chat_since").eq("id", group_id).maybeSingle();
  if (!g) return json({ error: "grupo no encontrado" }, 404);
  const { data: me } = await user.from("profiles").select("name, role").eq("id", u.user.id).maybeSingle();
  const { data: ch } = await admin.from("channels").select("api_url, api_key, instance_name").eq("id", g.channel_id).single();
  if (!ch) return json({ error: "canal no encontrado" }, 404);

  // ───────── historial anterior (solo administradores) ─────────
  if (action === "history") {
    if (me?.role !== "admin") return json({ error: "Solo administradores" }, 403);
    if (!ch.api_url || !ch.api_key || !ch.instance_name) return json({ error: "canal sin credenciales" }, 400);
    const rows: any[] = [];
    try {
      for (let page = 1; page <= HISTORY_PAGES; page++) {
        const r = await fetch(`${ch.api_url.replace(/\/$/, "")}/chat/findMessages/${ch.instance_name}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", apikey: ch.api_key },
          body: JSON.stringify({ where: { key: { remoteJid: g.jid } }, page, offset: PAGE }),
          signal: AbortSignal.timeout(30_000),
        });
        if (!r.ok) throw new Error(`proveedor respondió ${r.status}`);
        const j = await r.json();
        const recs: any[] = Array.isArray(j) ? j : j?.messages?.records ?? j?.records ?? [];
        for (const m of recs) {
          const text = textOf(m.message);
          if (!text || !m.key?.id) continue;
          const ts = Number(m.messageTimestamp);
          rows.push({
            wa_id: String(m.key.id),
            sender_jid: m.key.participant ?? null,
            sender_name: m.pushName ?? null,
            content: text,
            out: !!m.key.fromMe,
            ts: new Date((ts > 1e12 ? ts : ts * 1000) || Date.now()).toISOString(),
          });
        }
        if (recs.length < PAGE) break;
      }
    } catch (e) {
      return json({ ok: false, error: String(e instanceof Error ? e.message : e) }, 502);
    }
    const { data: n, error } = await admin.rpc("import_group_history", { p_group: g.id, p_rows: rows });
    if (error) return json({ ok: false, error: error.message }, 500);
    return json({ ok: true, imported: n ?? 0, found: rows.length });
  }

  // ───────── enviar ─────────
  if (action !== "send") return json({ error: "acción inválida" }, 400);
  const text = String(content ?? "").trim();
  if (!text && !media?.path) return json({ error: "datos inválidos" }, 400);
  if (!g.chat_enabled) return json({ error: "El chat de este grupo no está activado" }, 400);
  if (media && !String(media.path).startsWith(`${g.organization_id}/groups/${g.id}/`)) return json({ error: "archivo no válido" }, 400);

  let status = "sent";
  let detail: string | null = null;
  let mime: string | null = null;
  let type: ReturnType<typeof mediaTypeOf> | null = null;
  try {
    if (media) {
      const dl = await admin.storage.from("chat-media").download(String(media.path));
      if (dl.error || !dl.data) throw new Error("no se encontró el archivo subido");
      if (dl.data.size > MAX_BYTES) throw new Error("archivo demasiado grande");
      mime = (dl.data.type || String(media.mime ?? "application/octet-stream")).split(";")[0];
      type = mediaTypeOf(mime);
      const bytes = new Uint8Array(await dl.data.arrayBuffer());
      await sendMedia(ch, g.jid, { type, mime, name: String(media.name ?? "archivo").slice(0, 120), base64: toBase64(bytes), caption: text });
    } else {
      await sendText(ch, g.jid, text);
    }
  } catch (e) {
    status = "failed";
    detail = String(e instanceof Error ? e.message : e);
  }

  const { error } = await admin.from("group_chat_messages").insert({
    organization_id: g.organization_id, group_id: g.id, direction: "out", sender_id: u.user.id, sender_name: me?.name ?? null,
    content: text || null, status,
    ...(media ? { media_url: String(media.path), media_type: type, media_mime: mime, media_name: String(media.name ?? "").slice(0, 120) || null } : {}),
  });
  if (error) return json({ error: error.message }, 500);
  if (status === "sent") {
    await admin.from("wa_groups").update({ last_message_at: new Date().toISOString(), last_message_preview: (text || "📎 Archivo").slice(0, 80) }).eq("id", g.id);
  }
  return json({ ok: status === "sent", status, detail });
});
