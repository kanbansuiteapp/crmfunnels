import type { ReactNode } from "react";

// Formato de WhatsApp en las burbujas: *negrita*  _cursiva_  ~tachado~  ```monoespaciado```
// Las marcas deben pegar al texto (sin espacio por dentro) y no ir pegadas a otra palabra (snake_case no es cursiva).
const RE = new RegExp(
  [
    "```([\\s\\S]+?)```",
    "(?<![\\w*])\\*([^\\s*](?:[^*\\n]*[^\\s*])?)\\*(?![\\w*])",
    "(?<![\\w_])_([^\\s_](?:[^_\\n]*[^\\s_])?)_(?![\\w_])",
    "(?<![\\w~])~([^\\s~](?:[^~\\n]*[^\\s~])?)~(?![\\w~])",
  ].join("|"),
  "g",
);

export function renderWhatsApp(text: string, depth = 0): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let k = 0;
  for (const m of text.matchAll(RE)) {
    const i = m.index ?? 0;
    if (i > last) out.push(text.slice(last, i));
    const key = `${depth}-${k++}`;
    if (m[1] !== undefined) out.push(<code key={key} className="rounded bg-black/10 px-1 font-mono text-[0.9em]">{m[1]}</code>);
    else if (m[2] !== undefined) out.push(<strong key={key}>{depth < 4 ? renderWhatsApp(m[2], depth + 1) : m[2]}</strong>);
    else if (m[3] !== undefined) out.push(<em key={key}>{depth < 4 ? renderWhatsApp(m[3], depth + 1) : m[3]}</em>);
    else out.push(<s key={key}>{depth < 4 ? renderWhatsApp(m[4], depth + 1) : m[4]}</s>);
    last = i + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
