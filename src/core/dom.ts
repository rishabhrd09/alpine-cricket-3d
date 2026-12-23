// Just enough to write interface markup in TypeScript without a framework.
export type Child = Node | string | number | null | undefined | false;
export type Props = Record<string, unknown>;

/** `h('button.big', { onclick: go, title: 'Go' }, 'Go')`: an element with classes, attributes, handlers and children. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K | `${K}.${string}`, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const [name, ...classes] = tag.split('.'), e = document.createElement(name) as HTMLElementTagNameMap[K];
  if (classes.length) e.className = classes.join(' ');
  dress(e, props);
  e.append(...children.filter(present).map((c) => (typeof c === 'number' ? String(c) : c)));
  return e;
}
export function s(tag: string, props: Props = {}, ...children: Child[]): SVGElement {
  const [name, ...classes] = tag.split('.'), e = document.createElementNS('http://www.w3.org/2000/svg', name);
  if (classes.length) e.setAttribute('class', classes.join(' '));
  dress(e, props);
  e.append(...children.filter(present).map((c) => (typeof c === 'number' ? String(c) : c)));
  return e;
}
const present = (c: Child): c is Node | string | number => c !== null && c !== undefined && c !== false;
function dress(e: Element, props: Props): void {
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'style' && typeof v === 'object') for (const [p, x] of Object.entries(v as Record<string, string>)) (e as HTMLElement).style.setProperty(p, x);
    else e.setAttribute(k, v === true ? '' : String(v));
  }
}
/** Sets text only when it has changed: the interface is told the score sixty times a second. */
export function put(e: Element, text: string): void { if (e.textContent !== text) e.textContent = text; }
export function toggle(e: Element, name: string, on: boolean): void { if (e.classList.contains(name) !== on) e.classList.toggle(name, on); }
export const nextFrame = (): Promise<void> => new Promise((r) => { const t = setTimeout(r, 60); requestAnimationFrame(() => { clearTimeout(t); setTimeout(r, 0); }); });
