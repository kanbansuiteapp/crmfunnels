"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon as LineIcon } from "@/components/ui/Icon";
import { createClient } from "@/lib/supabase/client";
import { ImportDialog, type Device } from "./ImportDialog";

export type WaGroup = {
  id: string; name: string; origin: string; type: "group" | "community" | "channel";
  clicks: number; admins: number; participants: number; scheduled_messages: number;
  capacity: number | null; auto_capacity: boolean; invite_link: string | null; avatar_url: string | null; created_at: string; updated_at: string; last_synced_at: string | null; chat_enabled: boolean; capacity_alert: "near" | "full" | null;
};

type ColKey = "origin" | "clicks" | "admins" | "participants" | "scheduled_messages" | "type" | "capacity" | "chat" | "created_at" | "updated_at" | "last_synced_at";
const COLS: { key: ColKey; label: string }[] = [
  { key: "origin", label: "Origen" }, { key: "clicks", label: "Clicks" }, { key: "admins", label: "Admins" },
  { key: "participants", label: "Participantes" }, { key: "scheduled_messages", label: "Msg. programados" },
  { key: "type", label: "Tipo" }, { key: "chat", label: "Chat" }, { key: "capacity", label: "Capacidad" }, { key: "created_at", label: "Creado" },
  { key: "updated_at", label: "Actualización" }, { key: "last_synced_at", label: "Última sincronización" },
];
const TYPES = { group: "Grupo", community: "Comunidad", channel: "Canal" } as const;
const ORIGINS: Record<string, string> = { import: "Importado", created: "Creado" };
const day = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString("es", { day: "2-digit", month: "short", year: "numeric" }).replace(/\./g, "")}, ${d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}`;
};
const Icon = ({ children }: { children: string }) => <span className="mr-1.5 text-slate-400" aria-hidden>{children}</span>;

// círculos verdes de los administradores (máximo 3) y "+N" con el resto
function Admins({ n }: { n: number }) {
  if (n <= 0) return <span className="text-slate-400">0</span>;
  return (
    <span className="flex items-center" title={`${n} admins`}>
      {Array.from({ length: Math.min(n, 3) }, (_, i) => (
        <span key={i} className="-mr-1.5 flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-green-100 text-xs text-green-600" aria-hidden>✆</span>
      ))}
      {n > 3 && <span className="ml-3 flex h-7 min-w-7 items-center justify-center rounded-full border bg-white px-1 text-[11px]">+{n - 3}</span>}
    </span>
  );
}

export function GroupsTable({ groups, devices, isAdmin }: { groups: WaGroup[]; devices: Device[]; isAdmin: boolean }) {
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [sort, setSort] = useState<{ key: "name" | "created_at"; dir: 1 | -1 }>({ key: "created_at", dir: -1 });
  const [cols, setCols] = useState<Record<ColKey, boolean>>(Object.fromEntries(COLS.map((c) => [c.key, true])) as Record<ColKey, boolean>);
  const [menu, setMenu] = useState<null | "cols" | "filter">(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [importOpen, setImportOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const router = useRouter();

  const [rowMenu, setRowMenu] = useState<string | null>(null);

  async function remove(ids: string[]) {
    if (!confirm(ids.length === 1 ? "¿Eliminar este registro de la lista?" : `¿Eliminar ${ids.length} registros de la lista?`)) return;
    setErr(null);
    const { error } = await createClient().rpc("delete_wa_groups", { p_ids: ids });
    if (error) return setErr(error.message);
    setPicked(new Set());
    setRowMenu(null);
    router.refresh();
  }

  async function toggleCapacity(id: string, on: boolean) {
    setErr(null);
    const { error } = await createClient().rpc("set_group_capacity", { p_id: id, p_on: on });
    if (error) return setErr(error.message);
    router.refresh();
  }
  // activar el chat de un grupo: se elige si solo se guarda lo que llegue desde ahora o también el historial anterior
  const [chatFor, setChatFor] = useState<WaGroup | null>(null);
  const [chatBusy, setChatBusy] = useState(false);
  async function setChat(id: string, on: boolean) {
    setErr(null);
    const { error } = await createClient().rpc("set_group_chat", { p_id: id, p_on: on });
    if (error) return setErr(error.message);
    router.refresh();
  }
  async function enableChat(g: WaGroup, history: boolean) {
    setChatBusy(true);
    setErr(null);
    const sb = createClient();
    const { error } = await sb.rpc("set_group_chat", { p_id: g.id, p_on: true });
    if (error) { setChatBusy(false); return setErr(error.message); }
    if (history) {
      const { data, error: e2 } = await sb.functions.invoke("group-chat", { body: { action: "history", group_id: g.id } });
      if (e2 || data?.ok === false) setErr(`Chat activado, pero no se pudo traer el historial: ${data?.error ?? "error del proveedor"}`);
      else setErr(data?.imported ? null : "Chat activado. No se encontró historial anterior en el dispositivo.");
    }
    setChatBusy(false);
    setChatFor(null);
    router.refresh();
  }
  async function editMax(g: WaGroup) {
    const v = prompt(`Máximo de participantes de «${g.name}» (2 a 5000). Déjalo vacío para usar 1024:`, String(g.capacity ?? 1024));
    if (v === null) return;
    setErr(null);
    const { error } = await createClient().rpc("set_group_max", { p_id: g.id, p_max: v.trim() === "" ? null : Number(v) });
    if (error) return setErr(error.message);
    router.refresh();
  }
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setMenu(null);
      if (!(e.target as HTMLElement).closest("[data-rowmenu]")) setRowMenu(null);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return groups
      .filter((g) => (!type || g.type === type) && (!s || g.name.toLowerCase().includes(s)))
      .sort((a, b) => (sort.key === "name" ? a.name.localeCompare(b.name) : +new Date(a.created_at) - +new Date(b.created_at)) * sort.dir);
  }, [groups, q, type, sort]);

  const toggleSort = (key: "name" | "created_at") => setSort((s) => (s.key === key ? { key, dir: (s.dir * -1) as 1 | -1 } : { key, dir: key === "name" ? 1 : -1 }));
  const allOn = rows.length > 0 && rows.every((r) => picked.has(r.id));
  const th = "whitespace-nowrap px-5 py-4 text-sm font-semibold uppercase tracking-wide text-slate-700";
  const visible = COLS.filter((c) => cols[c.key]);
  const cell = (g: WaGroup, k: ColKey): React.ReactNode => {
    switch (k) {
      case "origin":
        return g.origin === "created"
          ? <span className="inline-flex items-center rounded-md bg-slate-100 px-2.5 py-1 text-base font-medium">✦ <span className="ml-1">Funnelchat</span></span>
          : <span className="inline-flex items-center rounded-md bg-green-50 px-2.5 py-1 text-base font-medium text-green-700">⇪ <span className="ml-1">WhatsApp</span></span>;
      case "clicks": return <span className="font-medium"><Icon>↖</Icon>{g.clicks}</span>;
      case "admins": return <Admins n={g.admins} />;
      case "participants": return <span className="font-medium"><Icon>👥</Icon>{g.participants}</span>;
      case "scheduled_messages": return <span className="font-medium"><Icon>💬</Icon>{g.scheduled_messages}</span>;
      case "type":
        return g.type === "community"
          ? <span className="inline-flex items-center rounded-full bg-slate-900 px-4 py-2 text-base font-medium text-white">👥 <span className="ml-2">Comunidad</span></span>
          : <span className="inline-flex items-center rounded-full bg-slate-100 px-4 py-2 text-base font-medium">👥 <span className="ml-2">{TYPES[g.type]}</span></span>;
      case "chat":
        return (
          <button type="button" role="switch" aria-checked={g.chat_enabled} aria-label={`Chat de ${g.name}`} disabled={!isAdmin || g.type === "channel"}
            title={g.type === "channel" ? "Los canales son de solo envío" : undefined}
            onClick={() => (g.chat_enabled ? setChat(g.id, false) : setChatFor(g))}
            className={`relative h-6 w-11 rounded-full transition ${g.chat_enabled ? "bg-green-600" : "bg-slate-200"} disabled:opacity-50`}>
            <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${g.chat_enabled ? "left-[22px]" : "left-0.5"}`} />
          </button>
        );
      case "capacity": {
        const max = g.capacity ?? 1024;
        const pct = Math.min(100, Math.round((g.participants / max) * 100));
        const full = g.participants >= max;
        const near = !full && g.participants >= max * 0.9;
        return (
          <div className="flex items-center gap-3">
            <button type="button" role="switch" aria-checked={g.auto_capacity} aria-label={`Capacidad de ${g.name}`} disabled={!isAdmin || g.type === "channel"}
              title="Al llenarse, las campañas dejan de enviarle gente y te avisamos por WhatsApp"
              onClick={() => toggleCapacity(g.id, !g.auto_capacity)}
              className={`relative h-6 w-11 shrink-0 rounded-full transition ${g.auto_capacity ? "bg-slate-900" : "bg-slate-200"} disabled:opacity-50`}>
              <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${g.auto_capacity ? "left-[22px]" : "left-0.5"}`} />
            </button>
            {g.auto_capacity && (
              <button type="button" disabled={!isAdmin} onClick={() => editMax(g)} title="Cambiar el máximo" className="text-left text-sm disabled:cursor-default">
                <span className={`block font-medium ${full ? "text-red-600" : near ? "text-amber-600" : "text-slate-800"}`}>
                  {g.participants}/{max}{full ? " · Lleno" : near ? " · Casi lleno" : ""}
                </span>
                <span className="mt-1 block h-1.5 w-24 overflow-hidden rounded-full bg-slate-200">
                  <span className={`block h-full ${full ? "bg-red-500" : near ? "bg-amber-500" : "bg-green-500"}`} style={{ width: `${pct}%` }} />
                </span>
              </button>
            )}
          </div>
        );
      }
      case "created_at": return day(g.created_at);
      case "updated_at": return day(g.updated_at);
      case "last_synced_at": return g.last_synced_at ? day(g.last_synced_at) : "—";
    }
  };

  return (
    <div>
      <div className="mb-6 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-slate-900">Grupos, Comunidades y Canales</h1>
          <p className="text-base text-slate-600">{groups.length} registros en total</p>
        </div>
        {isAdmin && (
          <button onClick={() => setImportOpen(true)} className="inline-flex shrink-0 items-center gap-2 rounded-full bg-slate-900 px-6 py-3 text-base font-medium text-white hover:bg-slate-700"><LineIcon name="upload" /> Importar</button>
        )}
      </div>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <input type="search" aria-label="Buscar por nombre" placeholder="Buscar por nombre..." value={q} onChange={(e) => setQ(e.target.value)}
          className="w-full max-w-md rounded-full border border-slate-300 bg-white px-5 py-3 text-base text-slate-900" />
        <div className="relative flex gap-3" ref={box}>
          <button onClick={() => setMenu(menu === "cols" ? null : "cols")} className="inline-flex items-center gap-2 rounded-full border border-slate-300 bg-white px-5 py-3 text-base text-slate-900 shadow-sm"><LineIcon name="columns" /> Columnas</button>
          <button onClick={() => setMenu(menu === "filter" ? null : "filter")} className="inline-flex items-center gap-2 rounded-full border border-slate-300 bg-white px-5 py-3 text-base text-slate-900 shadow-sm"><LineIcon name="filter" /> Filtrar</button>
          {menu === "cols" && (
            <ul className="absolute right-0 top-full z-20 mt-2 w-56 rounded-xl border bg-white py-2 shadow-lg">
              {COLS.map((c) => (
                <li key={c.key}>
                  <label className="flex cursor-pointer items-center gap-2 px-4 py-2 text-sm hover:bg-slate-50">
                    <input type="checkbox" checked={cols[c.key]} onChange={() => setCols({ ...cols, [c.key]: !cols[c.key] })} /> {c.label}
                  </label>
                </li>
              ))}
            </ul>
          )}
          {menu === "filter" && (
            <div className="absolute right-0 top-full z-20 mt-2 w-56 rounded-xl border bg-white p-4 shadow-lg">
              <label className="block text-xs text-slate-600">Tipo
                <select value={type} onChange={(e) => setType(e.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm">
                  <option value="">Todos</option>
                  {Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
              {type && <button onClick={() => setType("")} className="mt-3 text-sm text-indigo-600 hover:underline">Limpiar filtro</button>}
            </div>
          )}
        </div>
      </div>

      {err && <p className="mb-3 text-sm text-red-600" role="alert">{err}</p>}
      {isAdmin && picked.size > 0 && (
        <div className="mb-3 flex items-center gap-4 text-sm">
          <span>{picked.size} seleccionados</span>
          <button onClick={() => remove([...picked])} className="rounded-full border px-4 py-1.5 text-red-600 hover:bg-red-50">Eliminar</button>
        </div>
      )}
      <div className="scroll-x max-h-[calc(100vh-17rem)] rounded-2xl border border-slate-300 bg-white">
        <table className="w-full min-w-[1500px] text-left text-base text-slate-900">
          <thead className="sticky top-0 z-10 bg-slate-100">
            <tr>
              <th className="w-12 px-4 py-4">
                <input type="checkbox" aria-label="Seleccionar todos" checked={allOn}
                  onChange={() => setPicked(allOn ? new Set() : new Set(rows.map((r) => r.id)))} />
              </th>
              <th className={th}><button onClick={() => toggleSort("name")} className="uppercase">Nombre ⇅</button></th>
              {visible.map((c) => (
                <th key={c.key} className={th}>
                  {c.key === "created_at"
                    ? <button onClick={() => toggleSort("created_at")} className="uppercase">{c.label} {sort.key === "created_at" ? (sort.dir === -1 ? "↓" : "↑") : ""}</button>
                    : c.label}
                </th>
              ))}
              <th className="w-12 px-4 py-4" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={visible.length + 3} className="px-5 py-16 text-center text-base text-slate-600">
                {groups.length === 0 ? "Aún no hay grupos, comunidades ni canales." : "Ningún registro coincide con los filtros."}
              </td></tr>
            )}
            {rows.map((g) => (
              <tr key={g.id} className="border-t">
                <td className="px-4 py-4">
                  <input type="checkbox" aria-label={`Seleccionar ${g.name}`} checked={picked.has(g.id)}
                    onChange={() => setPicked((p) => { const n = new Set(p); n.has(g.id) ? n.delete(g.id) : n.add(g.id); return n; })} />
                </td>
                <td className="px-5 py-4">
                  <div className="flex items-center gap-3">
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full border bg-slate-100 text-slate-400">
                      {g.avatar_url
                        // eslint-disable-next-line @next/next/no-img-element
                        ? <img src={g.avatar_url} alt="" className="h-full w-full object-cover" />
                        : "👥"}
                    </span>
                    <span className="min-w-0">
                      <span className="block max-w-[300px] truncate text-base font-semibold text-slate-900" title={g.name}>{g.name}</span>
                      {g.invite_link && <a href={g.invite_link} target="_blank" rel="noreferrer" className="block max-w-[300px] truncate text-sm text-slate-600 hover:underline">{g.invite_link}</a>}
                    </span>
                  </div>
                </td>
                {visible.map((c) => <td key={c.key} className="whitespace-nowrap px-5 py-4 text-slate-800">{cell(g, c.key)}</td>)}
                <td className="relative px-4 py-3 text-right" data-rowmenu>
                  <button aria-label={`Acciones de ${g.name}`} aria-haspopup="menu" aria-expanded={rowMenu === g.id}
                    onClick={() => setRowMenu(rowMenu === g.id ? null : g.id)} className="px-2 text-lg leading-none text-slate-500 hover:text-slate-900"><LineIcon name="more" size={22} /></button>
                  {rowMenu === g.id && (
                    <ul role="menu" className="absolute right-4 top-full z-20 w-44 rounded-xl border bg-white py-1 text-left text-sm shadow-lg">
                      {g.invite_link && (
                        <li><button role="menuitem" className="w-full px-4 py-2 text-left hover:bg-slate-50"
                          onClick={() => { navigator.clipboard?.writeText(g.invite_link!); setRowMenu(null); }}>Copiar enlace</button></li>
                      )}
                      {isAdmin && <li><button role="menuitem" className="w-full px-4 py-2 text-left text-red-600 hover:bg-red-50" onClick={() => remove([g.id])}>Eliminar</button></li>}
                    </ul>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {chatFor && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="Activar chat">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <h2 className="mb-1 text-lg font-bold">Activar el chat de «{chatFor.name}»</h2>
            <p className="mb-4 text-sm text-slate-600">Los mensajes del grupo se verán en <b>Mensajes</b> y podrás responder desde el CRM. ¿Qué quieres guardar?</p>
            <button disabled={chatBusy} onClick={() => enableChat(chatFor, false)}
              className="mb-2 w-full rounded-xl border p-4 text-left hover:border-indigo-400 disabled:opacity-60">
              <span className="block font-semibold">Solo desde ahora</span>
              <span className="text-sm text-slate-600">Se guarda lo que se escriba a partir de este momento.</span>
            </button>
            <button disabled={chatBusy} onClick={() => enableChat(chatFor, true)}
              className="w-full rounded-xl border p-4 text-left hover:border-indigo-400 disabled:opacity-60">
              <span className="block font-semibold">También el historial anterior</span>
              <span className="text-sm text-slate-600">Además trae hasta los últimos 500 mensajes que guarde el dispositivo (solo texto; los archivos antiguos se muestran como marcador).</span>
            </button>
            {chatBusy && <p className="mt-3 text-sm text-slate-600">Activando…</p>}
            <button disabled={chatBusy} onClick={() => setChatFor(null)} className="mt-4 text-sm text-slate-600 hover:underline">Cancelar</button>
          </div>
        </div>
      )}

      {importOpen && <ImportDialog devices={devices} onClose={() => setImportOpen(false)} />}
    </div>
  );
}
