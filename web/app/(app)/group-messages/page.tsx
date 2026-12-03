import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { GroupChat, type ChatGroup } from "@/components/groups/GroupChat";

// Bandeja de mensajes de grupos, comunidades y canales (no incluye los chats 1 a 1).
// Solo aparecen los grupos con el interruptor "Chat" activado en Grupos, Comunidades y Canales.
export default async function GroupMessagesPage() {
  const supabase = createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const uid = auth?.claims?.sub ?? "";
  const [{ data: me }, { data: groups }] = await Promise.all([
    supabase.from("profiles").select("role, organization_id").eq("id", uid).maybeSingle(),
    supabase.from("wa_groups")
      .select("id, name, type, participants, avatar_url, last_message_at, last_message_preview, channel:channels(name)")
      .eq("chat_enabled", true).order("last_message_at", { ascending: false, nullsFirst: false }),
  ]);
  if (!me) redirect("/");

  const initial = (groups ?? []).map((g: any) => ({ ...g, channel_name: g.channel?.name ?? "" })) as ChatGroup[];
  return <GroupChat initial={initial} isAdmin={me.role === "admin"} orgId={me.organization_id} />;
}
