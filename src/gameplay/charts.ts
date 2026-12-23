// The analyst's pictures, drawn as SVG from the scorebook: where the runs went, where the ball pitched and passed the
// stumps, how the innings grew, and the snickometer. Colours were checked for colour-blind readers against the panel.
import { h, s } from '../core/dom.ts';
import { clamp } from '../core/math.ts';
import { PITCH } from '../physics/cricket-ball.ts';
import { PACE_ZONES, SPIN_ZONES } from '../physics/cricket-bowling.ts';
import type { BowlingStyle } from '../physics/cricket-bowling.ts';
import { fieldDirection, offSign, oversText } from '../physics/cricket-rules.ts';
import type { BallRecord, Hand, Innings, Match } from '../physics/cricket-rules.ts';
import { ROPE } from './fields.ts';

export const RUN = '#4a98cc', FOUR = '#c98a1b', SIX = '#c8507a';

/** One tooltip for every chart on the page. */
const tip = h('div.tip', { role: 'status', 'aria-live': 'polite' });
export function mountTip(parent: Node): void { parent.appendChild(tip); }
function hover(e: Element, text: string): void {
  e.addEventListener('pointerenter', (ev) => { tip.textContent = text; tip.classList.add('on'); move(ev as PointerEvent); });
  e.addEventListener('pointermove', (ev) => move(ev as PointerEvent));
  e.addEventListener('pointerleave', () => tip.classList.remove('on'));
}
function move(e: PointerEvent): void { const w = tip.offsetWidth + 14; tip.style.transform = `translate(${Math.min(innerWidth - w, e.clientX + 14)}px, ${Math.max(6, e.clientY - 38)}px)`; }
export function hideTip(): void { tip.classList.remove('on'); }

export interface BallFilter { batter?: number; bowler?: number }
export const pickBalls = (i: Innings, f: BallFilter): BallRecord[] => i.log.filter((b) => (f.batter === undefined || b.striker === f.batter) && (f.bowler === undefined || b.bowler === f.bowler));
const words = (id: string): string => id.replace(/-/g, ' ');
const colour = (b: BallRecord): string => (b.boundary === 6 ? SIX : b.boundary === 4 ? FOUR : RUN);
const named = (b: BallRecord): string => `${b.wicket ? 'Wicket' : b.batRuns === 0 ? 'No run' : b.boundary ? (b.boundary === 6 ? 'Six' : 'Four') : `${b.batRuns} run${b.batRuns === 1 ? '' : 's'}`}${b.shot ? `, ${words(b.shot)}` : ''}`;

function key(items: readonly (readonly [string, string, number | null])[]): HTMLElement {
  return h('ul.key', {}, ...items.map(([label, c, n]) => h('li', {}, h('i', { style: { background: c }, class: c === 'x' ? 'cross' : 'dot' }), h('span', {}, label), n === null ? null : h('b', {}, n))));
}

/** Every scoring stroke from the bat to where it finished, seen from above with the bowler at the top. */
export function wagonWheel(balls: readonly BallRecord[], handOf: (batter: number) => Hand): HTMLElement {
  const hit = balls.filter((b) => b.batRuns > 0 && b.distance > 0), W = 300, H = 380, k = (H - 24) / (2 * ROPE.rx), cx = W / 2, cy = H / 2;
  // up the page is up the pitch; off side to the right, as a right-hander's field looks from behind him
  const at = (x: number, y: number): [number, number] => [cx + y * k, cy - (x - ROPE.centreX) * k];
  const g = s('svg.chart', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Wagon wheel: ${hit.length} scoring strokes` });
  g.append(s('ellipse.field', { cx, cy, rx: ROPE.ry * k, ry: ROPE.rx * k }));
  const [px, py] = at(PITCH.length, 0), [sx, sy] = at(0, 0), r30 = 27.43 * k;
  g.append(s('path.ring', { d: `M${px - r30} ${py} A${r30} ${r30} 0 0 1 ${px + r30} ${py} L${sx + r30} ${sy} A${r30} ${r30} 0 0 1 ${sx - r30} ${sy} Z` }), s('rect.strip', { x: px - 1.7 * k, y: py - 1, width: 3.4 * k, height: sy - py + 2, rx: 1 }));
  g.append(s('text.side', { x: W - 6, y: 16, 'text-anchor': 'end' }, 'Off side'), s('text.side', { x: 6, y: 16 }, 'Leg side'));
  for (const b of [...hit].sort((a, c) => a.batRuns - c.batRuns)) {
    const [dx, dy] = fieldDirection(b.angle, 'right'), hand = handOf(b.striker);
    let d = b.distance;
    if (b.boundary) { d = 0; while (ROPE.k(dx * d, dy * d) < 1 && d < 90) d += 1; } else while (d > 1 && ROPE.k(dx * d, dy * d) > 0.98) d -= 1;
    const [ex, ey] = at(dx * d, -dy * d), l = s('g.mark', {}, s('line', { x1: sx, y1: sy, x2: ex, y2: ey, stroke: colour(b), 'stroke-width': b.boundary ? 2 : 1.6, 'stroke-linecap': 'round', opacity: b.boundary ? 0.95 : 0.75 }), s('line', { x1: sx, y1: sy, x2: ex, y2: ey, stroke: 'transparent', 'stroke-width': 9 }));
    hover(l, `${named(b)}, ${Math.round(d)} m${hand === 'left' ? ', left-hander' : ''}`);
    g.append(l);
  }
  const n = (f: (b: BallRecord) => boolean): number => hit.filter(f).length;
  return h('figure.plot', {}, g, key([['Ones, twos, threes', RUN, n((b) => !b.boundary)], ['Fours', FOUR, n((b) => b.boundary === 4)], ['Sixes', SIX, n((b) => b.boundary === 6)]]));
}

/** Balls as marks: grey for no run, blue for runs, amber for boundaries, a cross for a wicket. */
function ballMark(b: BallRecord, x: number, y: number, r: number): SVGElement {
  const m = b.wicket
    ? s('g', {}, s('circle', { cx: x, cy: y, r: r + 2, fill: '#0c1319' }), s('path', { d: `M${x - r} ${y - r} L${x + r} ${y + r} M${x + r} ${y - r} L${x - r} ${y + r}`, stroke: '#ffffff', 'stroke-width': 2.4, 'stroke-linecap': 'round' }))
    : s('circle', { cx: x, cy: y, r, fill: b.boundary ? FOUR : b.batRuns ? RUN : '#8b97a3', stroke: '#0c1319', 'stroke-width': 1.4 });
  const g = s('g.mark', {}, m, s('circle', { cx: x, cy: y, r: r + 6, fill: 'transparent' }));
  hover(g, `${named(b)}, ${Math.round(b.kmh)} km/h`);
  return g;
}
const ballKey = (b: readonly BallRecord[]): HTMLElement => key([['No run', '#8b97a3', b.filter((x) => !x.batRuns && !x.wicket).length], ['Runs', RUN, b.filter((x) => x.batRuns && !x.boundary).length], ['Boundaries', FOUR, b.filter((x) => x.boundary).length], ['Wickets', 'x', b.filter((x) => x.wicket).length]]);
const across = (y: number, hand: Hand): number => y * offSign(hand);

/** Where the balls pitched, seen from the bowler's end with off to the left, as every broadcaster draws it. */
export function pitchMap(balls: readonly BallRecord[], handOf: (batter: number) => Hand, style: BowlingStyle): HTMLElement {
  const W = 220, H = 380, k = 60, top = 26, m = (x: number): number => top + clamp(x, -0.4, 11.4) * ((H - top - 12) / 11.6), c = W / 2 + 14;
  const g = s('svg.chart', { viewBox: `-22 0 ${W + 22} ${H}`, role: 'img', 'aria-label': `Pitch map: ${balls.length} balls` });
  g.append(s('rect.strip', { x: c - 1.53 * k, y: m(-0.4), width: 3.06 * k, height: H - 6 - m(-0.4), rx: 3 }), s('rect.lane', { x: c - PITCH.halfWicket * k, y: m(0), width: 2 * PITCH.halfWicket * k, height: H - 6 - m(0) }));
  g.append(s('line.crease', { x1: c - 1.53 * k, x2: c + 1.53 * k, y1: m(PITCH.popping), y2: m(PITCH.popping) }), s('line.crease', { x1: c - 1.3 * k, x2: c + 1.3 * k, y1: m(0), y2: m(0) }));
  for (const y of [-1, 0, 1]) g.append(s('circle', { cx: c + y * PITCH.stumpGap * k, cy: m(0), r: 2.6, fill: '#f0e2c0' }));
  let from = 0;
  for (const [id, to] of style === 'pace' ? PACE_ZONES : SPIN_ZONES) { const a = from; from = to; if (id === 'full-toss' || a > 11) continue; const mid = m((a + Math.min(11.4, to)) / 2); g.append(s('text.zone', { x: -20, y: mid + 4 }, { yorker: 'Yorker', 'half-volley': 'Full', good: 'Good', 'back-of-a-length': 'Back', short: 'Short', bouncer: 'Bouncer' }[id] ?? ''), s('line.grid', { x1: c - 1.53 * k, x2: c + 1.53 * k, y1: m(Math.min(11.4, to)), y2: m(Math.min(11.4, to)) })); }
  for (const b of balls) if (Number.isFinite(b.pitchX) && Number.isFinite(b.pitchY)) g.append(ballMark(b, c - clamp(across(b.pitchY, handOf(b.striker)), -1.5, 1.5) * k, m(b.pitchX), 4.2));
  return h('figure.plot', {}, g, ballKey(balls.filter((b) => Number.isFinite(b.pitchX))));
}

/** Where they passed the stumps, from the same end. */
export function beehive(balls: readonly BallRecord[], handOf: (batter: number) => Hand): HTMLElement {
  const W = 300, H = 250, k = 92, base = H - 16, c = W / 2, seen = balls.filter((b) => Number.isFinite(b.stumpY) && Number.isFinite(b.stumpZ));
  const g = s('svg.chart', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Beehive: ${seen.length} balls as they passed the stumps` });
  g.append(s('line.crease', { x1: 6, x2: W - 6, y1: base, y2: base }));
  for (const y of [-1, 0, 1]) g.append(s('rect', { x: c + y * PITCH.stumpGap * k - PITCH.stumpR * k, y: base - PITCH.stumpH * k, width: 2 * PITCH.stumpR * k, height: PITCH.stumpH * k, rx: 1.4, fill: '#f0e2c0', opacity: 0.85 }));
  g.append(s('text.side', { x: 6, y: 14 }, 'Off'), s('text.side', { x: W - 6, y: 14, 'text-anchor': 'end' }, 'Leg'));
  for (const b of seen) g.append(ballMark(b, c - clamp(across(b.stumpY, handOf(b.striker)), -1.55, 1.55) * k, base - clamp(b.stumpZ, 0.03, 2.4) * k, 4.2));
  return h('figure.plot', {}, g, ballKey(seen));
}

/** Runs over by over, one line a side, a ring at every wicket. */
export function worm(m: Match, names: readonly string[]): HTMLElement {
  const W = 560, H = 280, L = 40, R = 66, T = 14, B = 30, lines = m.innings.filter((i) => i.balls > 0);
  const overs = Math.max(Number.isFinite(m.format.overs) ? m.format.overs : 0, ...lines.map((i) => Math.ceil(i.balls / 6)), 1), most = Math.max(20, ...lines.map((i) => Math.max(i.runs, i.target ?? 0)));
  const step = [5, 10, 20, 25, 50, 100, 200].find((q) => most / q <= 5) ?? 200, top = Math.ceil(most / step) * step, X = (o: number): number => L + (o / overs) * (W - L - R), Y = (r: number): number => H - B - (r / top) * (H - T - B);
  const g = s('svg.chart', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Runs by over for each innings' });
  for (let r = 0; r <= top; r += step) g.append(s('line.grid', { x1: L, x2: W - R, y1: Y(r), y2: Y(r) }), s('text.tick', { x: L - 8, y: Y(r) + 4, 'text-anchor': 'end' }, r));
  const every = [1, 2, 5, 10, 20].find((q) => overs / q <= 10) ?? 20;
  for (let o = 0; o <= overs; o += every) g.append(s('text.tick', { x: X(o), y: H - 9, 'text-anchor': 'middle' }, o));
  const ends: { y: number; e: SVGElement }[] = [];
  lines.forEach((i, n) => {
    const c = n % 2 ? FOUR : RUN, pts: [number, number][] = [[0, 0], ...i.worm.map((r, o): [number, number] => [o + 1, r])];
    if (i.balls % 6) pts.push([i.balls / 6, i.runs]);
    g.append(s('path', { d: pts.map(([o, r], q) => `${q ? 'L' : 'M'}${X(o).toFixed(1)} ${Y(r).toFixed(1)}`).join(' '), fill: 'none', stroke: c, 'stroke-width': 2.2, 'stroke-linejoin': 'round', 'stroke-dasharray': n > 1 ? '5 4' : undefined }));
    for (const f of i.fow) { const q = s('g.mark', {}, s('circle', { cx: X(f.balls / 6), cy: Y(f.runs), r: 4, fill: '#0c1319', stroke: c, 'stroke-width': 2 }), s('circle', { cx: X(f.balls / 6), cy: Y(f.runs), r: 11, fill: 'transparent' })); hover(q, `Wicket at ${f.runs}, over ${oversText(f.balls)}`); g.append(q); }
    const [lo, lr] = pts[pts.length - 1];
    const label = s('text.name', { x: X(lo) + 8, y: Y(lr) + 4 }, `${names[i.side]} ${i.runs}`);
    ends.push({ y: Y(lr) + 4, e: label }); g.append(label);
    i.worm.forEach((r, o) => { const q = s('rect', { x: X(o + 0.5), y: T, width: X(1) - X(0), height: H - T - B, fill: 'transparent' }); if (n === lines.length - 1) { hover(q, `After ${o + 1}: ${lines.map((j) => `${names[j.side]} ${j.worm[o] ?? j.runs}`).join(', ')}`); g.prepend(q); } void r; });
  });
  // names at the ends must not sit on one another
  ends.sort((a, b) => a.y - b.y).forEach((e, i) => { const p = ends[i - 1]; if (p && e.y - p.y < 15) { e.y = p.y + 15; e.e.setAttribute('y', String(e.y)); } });
  return h('figure.plot', {}, g);
}

/** Runs in each over, with a ring above it for every wicket. */
export function overBars(i: Innings, overs: number): HTMLElement {
  const W = 560, H = 190, L = 30, B = 24, T = 26, per = i.worm.map((r, o) => r - (i.worm[o - 1] ?? 0));
  if (i.balls % 6 || i.worm.length === 0) per.push(i.runs - (i.worm.at(-1) ?? 0));
  const n = Math.max(per.length, Math.min(overs, 50)), top = Math.max(12, ...per), w = (W - L - 6) / n, Y = (r: number): number => H - B - (r / top) * (H - T - B);
  const g = s('svg.chart', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Runs in each over' });
  for (const r of [0, Math.round(top / 2), top]) g.append(s('line.grid', { x1: L, x2: W - 4, y1: Y(r), y2: Y(r) }), s('text.tick', { x: L - 7, y: Y(r) + 4, 'text-anchor': 'end' }, r));
  per.forEach((r, o) => {
    const x = L + o * w, down = i.fow.filter((f) => Math.min(per.length - 1, Math.floor(Math.max(0, f.balls - 1) / 6)) === o).length, bw = Math.max(2, Math.min(26, w - 2)), bx = x + (w - bw) / 2, y = Y(r), rr = Math.min(4, bw / 2, (H - B - y));
    const m = s('g.mark', {}, r > 0 ? s('path', { d: `M${bx} ${H - B} V${y + rr} Q${bx} ${y} ${bx + rr} ${y} H${bx + bw - rr} Q${bx + bw} ${y} ${bx + bw} ${y + rr} V${H - B} Z`, fill: RUN }) : null, ...Array.from({ length: down }, (_, q) => s('circle', { cx: x + w / 2, cy: y - 8 - q * 10, r: 3.6, fill: '#0c1319', stroke: '#ffffff', 'stroke-width': 1.8 })), s('rect', { x, y: T - 20, width: w, height: H - B - T + 20, fill: 'transparent' }));
    hover(m, `Over ${o + 1}: ${r} run${r === 1 ? '' : 's'}${down ? `, ${down} wicket${down > 1 ? 's' : ''}` : ''}`);
    g.append(m);
    if (n <= 20 || (o + 1) % 5 === 0) g.append(s('text.tick', { x: x + w / 2, y: H - 7, 'text-anchor': 'middle' }, o + 1));
  });
  return h('figure.plot', {}, g);
}

/** The snickometer's trace, drawn up to `k` of its length on a canvas that the review panel owns. */
export function drawTrace(c: HTMLCanvasElement, trace: Float32Array, k: number, spike: boolean): void {
  const g = c.getContext('2d'), W = c.width, H = c.height, mid = H / 2;
  if (!g) return;
  g.clearRect(0, 0, W, H);
  g.strokeStyle = 'rgba(255,255,255,.13)'; g.lineWidth = 1; g.beginPath(); g.moveTo(0, mid); g.lineTo(W, mid); g.moveTo(W / 2, 6); g.lineTo(W / 2, H - 6); g.stroke();
  const n = Math.floor(trace.length * clamp(k, 0, 1));
  g.beginPath();
  for (let i = 0; i < n; i++) { const x = (i / (trace.length - 1)) * W, y = mid - clamp(trace[i], -1, 1) * mid * 0.86; if (i) g.lineTo(x, y); else g.moveTo(x, y); }
  g.strokeStyle = spike && k > 0.52 ? '#ff9c8a' : '#bfe4f7'; g.lineWidth = 2; g.lineJoin = 'round'; g.stroke();
}
