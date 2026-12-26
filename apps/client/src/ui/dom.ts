// Tiny element builder. Text always goes in as text nodes, so imported question sets
// can never inject markup.

type Child = Node | string | null | undefined | false;
type Props = { class?: string; on?: Partial<Record<keyof HTMLElementEventMap, (e: Event) => void>>; attrs?: Record<string, string> };

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props | string = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  const p = typeof props === 'string' ? { class: props } : props;
  if (p.class) e.className = p.class;
  for (const [k, v] of Object.entries(p.attrs ?? {})) e.setAttribute(k, v);
  for (const [k, f] of Object.entries(p.on ?? {})) e.addEventListener(k, f as EventListener);
  for (const c of children) if (c) e.append(c);
  return e;
}

export function button(cls: string, label: string, run: () => void, ...extra: Child[]): HTMLButtonElement {
  return h('button', { class: cls, attrs: { type: 'button' }, on: { click: run } }, label, ...extra);
}

export function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
