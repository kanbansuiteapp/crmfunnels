import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { Sidebar } from "@/components/Sidebar";
import { UserMenu } from "@/components/UserMenu";
import { AlertsBar } from "@/components/AlertsBar";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const supabase = createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const uid = auth?.claims?.sub ?? "";
  const email = String(auth?.claims?.email ?? "");
  const [{ data: me }, { data: pipeline }, { data: isPlatform }, { data: ov }] = await Promise.all([
    supabase.from("profiles").select("name, role").eq("id", uid).maybeSingle(),
    supabase.from("pipelines").select("id").order("created_at").limit(1).maybeSingle(),
    supabase.rpc("is_platform_admin"),
    supabase.rpc("connections_overview"), // solo la usa el administrador; para otros roles devuelve lo suyo o nada
  ]);
  // sin perfil visible = empresa suspendida o usuario sin empresa
  if (!me) redirect("/account-suspended");

  return (
    <div className="flex h-screen flex-col md:flex-row">
      <Sidebar pipelineId={pipeline?.id ?? null} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-end border-b bg-white px-4">
          <UserMenu name={me?.name || email} email={email} role={me?.role ?? "agent"} isPlatform={isPlatform === true} />
        </header>
        <AlertsBar ov={me.role === "admin" ? ov : null} />
        <div className="min-h-0 flex-1 overflow-auto">{children}</div>
      </div>
    </div>
  );
}
