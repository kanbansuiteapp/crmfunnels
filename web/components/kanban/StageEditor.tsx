"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { stageColor } from "./stageColor";
import type { Stage } from "./types";

// Editor de columnas del tablero: agregar, renombrar, reordenar y eliminar (solo administradores)
export function StageEditor({
  pipelineId, stages, counts, onClose, onChanged,
}: { pipelineId: string; stages: Stage[]; counts: Record<string, number>; onClose: () => void; onChanged: () => void }) {
  const supabase = createClient();
  const router = useRouter();
  const sorted = [...stages].sort((a, b) => a.order_position - b.order_position);
  const [names, setNames] = useState<Record<string, string>>(Object.fromEntries(sorted.map((s) => [s.id, s.name])));
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [del, setDel] = useState<{ id: string; to: string } | null>(null);

  async function run(fn: () => PromiseLike<{ error: { message: string } | null }>) {
    setBusy(true);
    setErr(null);
    const { error } = await fn();
    setBusy(false);
    if (error) { setErr(error.message); return false; }
    router.refresh();
    onChanged();
    return true;
  }

  const rename = (s: Stage) => {
    const v = (names[s.id] ?? "").trim();
    if (v === s.name) return;
    if (!v) { setNames((n) => ({ ...n, [s.id]: s.name })); return; }
    run(() => supabase.rpc("rename_stage", { p_id: s.id, p_name: v }));
  };

  const move = (i: number, dir: -1 | 1) => {
    const ids = sorted.map((s) => s.id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    run(() => supabase.rpc("reorder_stages", { p_pipeline: pipelineId, p_ids: ids }));
  };

  const add = async () => {
    const v = newName.trim();
    if (!v) return;
    if (await run(() => supabase.rpc("add_stage", { p_pipeline: pipelineId, p_name: v }))) setNewName("");
  };

  function askDelete(s: Stage) {
    if ((counts[s.id] ?? 0) === 0) {
      if (confirm(`¿Eliminar la columna «${s.name}»?`)) run(() => supabase.rpc("delete_stage", { p_id: s.id, p_move_to: null }));
      return;
    }
    setDel({ id: s.id, to: sorted.find((x) => x.id !== s.id)?.id ?? "" });
  }

  const input = "min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-400";
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="Editar columnas">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-lg font-bold">Editar columnas</h2>
          <button onClick={onClose} aria-label="Cerrar" className="text-xl leading-none text-slate-500 hover:text-slate-900">✕</button>
        </div>
        <p className="mb-4 text-sm text-slate-600">Cambia el nombre, el orden o elimina columnas. Los cambios se guardan al instante.</p>

        <ul className="space-y-2">
          {sorted.map((s, i) => (
            <li key={s.id} className="rounded-xl border border-slate-100 p-2">
              <div className="flex items-center gap-2">
                <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: stageColor(s.name, i) }} aria-hidden />
                <input aria-label={`Nombre de la columna ${i + 1}`} value={names[s.id] ?? ""} maxLength={40} disabled={busy}
                  onChange={(e) => setNames((n) => ({ ...n, [s.id]: e.target.value }))} onBlur={() => rename(s)}
                  onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} className={input} />
                <span className="w-8 text-center text-xs text-slate-500" title="Deals en la columna">{counts[s.id] ?? 0}</span>
                <button onClick={() => move(i, -1)} disabled={busy || i === 0} aria-label="Subir columna (a la izquierda)" className="px-1.5 text-slate-500 hover:text-slate-900 disabled:opacity-30">←</button>
                <button onClick={() => move(i, 1)} disabled={busy || i === sorted.length - 1} aria-label="Bajar columna (a la derecha)" className="px-1.5 text-slate-500 hover:text-slate-900 disabled:opacity-30">→</button>
                <button onClick={() => askDelete(s)} disabled={busy || sorted.length <= 1} aria-label={`Eliminar ${s.name}`} className="px-1.5 text-slate-400 hover:text-red-600 disabled:opacity-30">🗑</button>
              </div>
              {del?.id === s.id && (
                <div className="mt-2 rounded-lg bg-amber-50 p-3 text-sm">
                  <p className="mb-2">Esta columna tiene {counts[s.id]} deal{counts[s.id] === 1 ? "" : "s"}. Muévelos a:</p>
                  <div className="flex items-center gap-2">
                    <select value={del.to} onChange={(e) => setDel({ id: s.id, to: e.target.value })} className={input}>
                      {sorted.filter((x) => x.id !== s.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </select>
                    <button disabled={busy} onClick={async () => { if (await run(() => supabase.rpc("delete_stage", { p_id: s.id, p_move_to: del.to }))) setDel(null); }}
                      className="rounded-lg bg-red-600 px-3 py-2 text-white hover:bg-red-700 disabled:opacity-50">Eliminar</button>
                    <button onClick={() => setDel(null)} className="text-slate-600 hover:underline">Cancelar</button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>

        <div className="mt-4 flex items-center gap-2">
          <input aria-label="Nombre de la nueva columna" placeholder="Nueva columna (ej. Negociación)" value={newName} maxLength={40} disabled={busy}
            onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} className={input} />
          <button onClick={add} disabled={busy || !newName.trim() || sorted.length >= 12} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50">+ Agregar</button>
        </div>
        {err && <p className="mt-3 text-sm text-red-600" role="alert">{err}</p>}
        <div className="mt-5 flex justify-end">
          <button onClick={onClose} className="rounded-lg border px-4 py-2 text-sm hover:bg-slate-50">Listo</button>
        </div>
      </div>
    </div>
  );
}
