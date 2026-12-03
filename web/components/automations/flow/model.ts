import type { Edge, Node } from "@xyflow/react";
import type { Trigger } from "../types";

// ───────────── tipos del flujo ─────────────
export type Kind = "send_message" | "wait" | "add_tag" | "move_stage" | "http_request" | "condition" | "assign" | "rotator" | "ai" | "question_simple" | "question_multiple";
export type Cfg = Record<string, string | number>;
export type Pos = { x: number; y: number };

// El árbol que entiende el motor (supabase/functions/_shared/engine.ts). `pos` es solo de la interfaz.
export type TreeStep = { type: Kind; config?: Cfg; then?: TreeStep[]; else?: TreeStep[]; branches?: Record<string, TreeStep[]>; pos?: Pos };
export type NoteData = { id: string; text: string; pos: Pos };
export type Tree = { steps: TreeStep[]; trigger_pos?: Pos; notes?: NoteData[] };

export type TriggerData = { trigger_type: Trigger; conditions: Cfg; set: boolean; [k: string]: unknown };
export type StepNodeData = { kind: Kind; config: Cfg; invalid?: boolean; [k: string]: unknown };
export type NoteNodeData = { text: string; [k: string]: unknown };
// ventanita temporal "¿Qué desea agregar?" unida con una línea al paso del que salió
export type PickerData = { sourceId: string; handle: string; [k: string]: unknown };

export const NODE_W = 380;
const COL = 480;
const ROW = 300;

// ───────────── catálogo (panel "¿Qué desea agregar?") ─────────────
export const META: Record<Kind, { label: string; icon: string; blurb: string }> = {
  send_message: { label: "Enviar mensaje", icon: "💬", blurb: "Envía un mensaje de texto al contacto." },
  wait: { label: "Esperar", icon: "⏱️", blurb: "Pausa el flujo durante un tiempo." },
  add_tag: { label: "Añadir etiqueta", icon: "🏷️", blurb: "Etiqueta al contacto." },
  move_stage: { label: "Mover a etapa", icon: "🗂️", blurb: "Mueve su deal a otra etapa del pipeline." },
  http_request: { label: "Petición HTTP", icon: "🔗", blurb: "Avisa a otra plataforma (https)." },
  condition: { label: "Condición", icon: "🔀", blurb: "Bifurca el flujo según se cumpla o no." },
  assign: { label: "Asignar conversación", icon: "👤", blurb: "Asigna el chat a un agente concreto." },
  rotator: { label: "Rotador", icon: "🔄", blurb: "Reparte el chat al agente con menos conversaciones abiertas." },
  ai: { label: "Asignar asistente de IA", icon: "🤖", blurb: "Activa el asistente de IA del canal en este chat." },
  question_simple: { label: "Pregunta simple", icon: "❔", blurb: "Hace una pregunta y espera la respuesta del contacto (queda en {{answer}})." },
  question_multiple: { label: "Pregunta múltiple", icon: "🔢", blurb: "Ofrece opciones numeradas y sigue por la rama que elija el contacto." },
};

// preguntas múltiples: entre 2 y 6 opciones (opt1..opt6); cada una tiene su salida "o0".."o5" y hay una salida "other"
export const MAX_OPTIONS = 6;
export const optionCount = (c: Cfg) => Math.min(Math.max(Number(c.n) || 2, 2), MAX_OPTIONS);
export const optionHandles = (c: Cfg) => [...Array.from({ length: optionCount(c) }, (_, i) => `o${i}`), "other"];

export const UNITS = { sec: 1 / 60, min: 1, h: 60, d: 1440 } as const;
export const toSeconds = (amount: number, u: keyof typeof UNITS) => Math.round(amount * UNITS[u] * 60);
export type Unit = keyof typeof UNITS;
export const UNIT_LABEL: Record<Unit, string> = { sec: "segundos", min: "minutos", h: "horas", d: "días" };

export const defaultConfig = (k: Kind): Cfg =>
  k === "send_message" ? { mode: "text", text: "" }
  : k === "wait" ? { amount: 5, unit: "min", minutes: 5, seconds: 300 }
  : k === "http_request" ? { method: "POST", url: "" }
  : k === "condition" ? { field: "message_contains", value: "" }
  : k === "question_simple" ? { text: "" }
  : k === "question_multiple" ? { text: "", n: 2, opt1: "", opt2: "" }
  : {};

// ───────────── resumen y validación de cada nodo ─────────────
export function summary(kind: Kind, c: Cfg, agents: { id: string; name: string }[]): string | null {
  switch (kind) {
    case "send_message":
      if (c.media_path) return `📎 ${c.media_name ?? "archivo"}${String(c.text ?? "").trim() ? ` — ${c.text}` : ""}`;
      return String(c.text ?? "").trim() ? String(c.text) : null;
    case "add_tag": return String(c.name ?? "").trim() ? `Etiqueta: ${c.name}` : null;
    case "move_stage": return String(c.stage_name ?? "").trim() ? `Mover a: ${c.stage_name}` : null;
    case "http_request": return String(c.url ?? "").trim() ? `${c.method ?? "POST"} ${c.url}` : null;
    case "wait": return `${c.amount ?? 1} ${Number(c.amount ?? 1) === 1 ? ({ sec: "segundo", min: "minuto", h: "hora", d: "día" } as const)[(c.unit as Unit) ?? "min"] : UNIT_LABEL[(c.unit as Unit) ?? "min"]}`;
    case "condition": return String(c.value ?? "").trim() ? `${c.field === "has_tag" ? "Tiene la etiqueta" : "Mensaje contiene"}: «${c.value}»` : null;
    case "assign": return agents.find((a) => a.id === c.agent_id)?.name ?? null;
    case "rotator": return META.rotator.blurb;
    case "ai": return META.ai.blurb;
    case "question_simple":
    case "question_multiple": return String(c.text ?? "").trim() || null;
  }
}

export function validateStep(kind: Kind, c: Cfg): string | null {
  switch (kind) {
    case "send_message":
      if (c.media_path) return null;
      return (c.mode ?? "text") !== "text" ? "adjunta el archivo" : String(c.text ?? "").trim() ? null : "escribe el mensaje";
    case "add_tag": return String(c.name ?? "").trim() ? null : "indica la etiqueta";
    case "move_stage": return String(c.stage_name ?? "").trim() ? null : "indica la etapa";
    case "http_request": return /^https:\/\//i.test(String(c.url ?? "")) ? null : "la URL debe empezar por https://";
    case "wait": return Number(c.seconds ?? Number(c.minutes) * 60) >= 1 ? null : "indica el tiempo de espera";
    case "condition": return String(c.value ?? "").trim() ? null : "indica qué debe contener";
    case "assign": return c.agent_id ? null : "elige el agente";
    case "question_simple": return String(c.text ?? "").trim() ? null : "escribe la pregunta";
    case "question_multiple":
      if (!String(c.text ?? "").trim()) return "escribe la pregunta";
      return Array.from({ length: optionCount(c) }, (_, i) => String(c[`opt${i + 1}`] ?? "").trim()).every(Boolean) ? null : "completa todas las opciones";
    default: return null;
  }
}

// ───────────── árbol -> lienzo ─────────────
export function treeToGraph(tree: Tree, trigger: Omit<TriggerData, "set"> & { set: boolean }) {
  const nodes: Node[] = [{
    id: "trigger", type: "trigger", position: tree.trigger_pos ?? { x: 0, y: 0 }, data: trigger, deletable: false,
  }];
  const edges: Edge[] = [];
  let n = 0;

  // devuelve la siguiente fila libre; las ramas de una condición se apilan en filas distintas
  function place(steps: TreeStep[], parent: string, handle: string, depth: number, row: number): number {
    if (steps.length === 0) return row;
    const [s, ...rest] = steps;
    const id = `n${++n}`;
    nodes.push({
      id, type: "step", position: s.pos ?? { x: depth * COL, y: row * ROW },
      data: { kind: s.type, config: { ...(s.config ?? {}) } } satisfies StepNodeData,
    });
    edges.push({ id: `${parent}:${handle}->${id}`, source: parent, sourceHandle: handle, target: id, type: "smoothstep" });
    if (s.type === "condition") {
      // en el lienzo cada rama llega hasta su final: los pasos que seguían a la condición se copian a ambas ramas
      const yes = [...(s.then ?? []), ...rest];
      const no = [...(s.else ?? []), ...rest];
      let r = place(yes, id, "yes", depth + 1, row);
      r = place(no, id, "no", depth + 1, Math.max(r, row + 1));
      return Math.max(r, row + 1);
    }
    if (s.type === "question_multiple") {
      // cada opción (y "otra respuesta") lleva su propia rama; los pasos que seguían se copian a todas
      let r = row;
      optionHandles(s.config ?? {}).forEach((h, i) => {
        r = place([...(s.branches?.[h === "other" ? "other" : h.slice(1)] ?? []), ...rest], id, h, depth + 1, Math.max(r, row + i));
        r = Math.max(r, row + i + 1);
      });
      return r;
    }
    return place(rest, id, "next", depth + 1, row);
  }
  place(tree.steps ?? [], "trigger", "next", 1, 0);

  for (const note of tree.notes ?? []) {
    nodes.push({ id: note.id, type: "note", position: note.pos, data: { text: note.text } satisfies NoteNodeData });
  }
  return { nodes, edges };
}

// ───────────── lienzo -> árbol ─────────────
export function graphToTree(nodes: Node[], edges: Edge[]): { tree: Tree; orphans: string[] } {
  const byId = new Map(nodes.map((nd) => [nd.id, nd]));
  const visited = new Set<string>(["trigger"]);
  const out = (source: string, handle: string) => edges.find((e) => e.source === source && (e.sourceHandle ?? "next") === handle);

  function chain(source: string, handle: string): TreeStep[] {
    const e = out(source, handle);
    const node = e && byId.get(e.target);
    if (!node || node.type !== "step" || visited.has(node.id)) return [];
    visited.add(node.id);
    const d = node.data as StepNodeData;
    const pos = { x: Math.round(node.position.x), y: Math.round(node.position.y) };
    if (d.kind === "condition") {
      return [{ type: "condition", config: d.config, pos, then: chain(node.id, "yes"), else: chain(node.id, "no") }];
    }
    if (d.kind === "question_multiple") {
      const branches: Record<string, TreeStep[]> = {};
      for (const h of optionHandles(d.config)) branches[h === "other" ? "other" : h.slice(1)] = chain(node.id, h);
      return [{ type: "question_multiple", config: d.config, pos, branches }];
    }
    return [{ type: d.kind, config: d.config, pos }, ...chain(node.id, "next")];
  }

  const trig = byId.get("trigger");
  const steps = chain("trigger", "next");
  const notes: NoteData[] = nodes.filter((nd) => nd.type === "note").map((nd) => ({
    id: nd.id, text: String((nd.data as NoteNodeData).text ?? ""), pos: { x: Math.round(nd.position.x), y: Math.round(nd.position.y) },
  }));
  const orphans = nodes.filter((nd) => nd.type === "step" && !visited.has(nd.id)).map((nd) => nd.id);
  return {
    tree: { steps, trigger_pos: trig ? { x: Math.round(trig.position.x), y: Math.round(trig.position.y) } : undefined, notes },
    orphans,
  };
}

// ¿conectar source -> target crearía un ciclo?
export function createsCycle(edges: Edge[], source: string, target: string): boolean {
  const seen = new Set<string>();
  const stack = [target];
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === source) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const e of edges) if (e.source === cur) stack.push(e.target);
  }
  return false;
}

// Posición libre para un nodo nuevo a la derecha del padre (evita encimarse con otros)
export function freeSpot(nodes: Node[], parent: Node | undefined, handle: string): Pos {
  const base = parent ?? { position: { x: 0, y: 0 } };
  const opt = /^o(\d)$/.exec(handle);
  const dy = handle === "yes" ? -120 : handle === "no" ? 160 : opt ? Number(opt[1]) * 200 - 100 : handle === "other" ? 600 : 0;
  const x = base.position.x + COL;
  let y = base.position.y + dy;
  while (nodes.some((nd) => Math.abs(nd.position.x - x) < NODE_W && Math.abs(nd.position.y - y) < 230)) y += 250;
  return { x, y };
}
