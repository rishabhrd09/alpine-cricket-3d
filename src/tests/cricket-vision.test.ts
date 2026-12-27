// The webcam tracker without a camera. The motion detector watches small drawn pictures; the body tracker watches a
// textbook batter through the eyes of a pose model, with its noise, its shallow depth and its habit of making the hands
// travel less than they did. The session is given a browser made of cardboard, to see what it says when things go wrong.
import assert from 'node:assert/strict';
import test from 'node:test';
import { DEG, smooth } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { qRotate } from '../physics/cricket-ball.ts';
import { STROKES } from '../physics/cricket-swing.ts';
import {
  BOOK_STROKES, CAMERA_FOV, CREASE, FIGURE_CAMERA, LANDMARK_COUNT, LM, MotionTracker, OneEuro, PointFilter, PoseTracker, SMALL_H as H, SMALL_W as W, assistLead, assistStroke, bookFigure, captureNeutral,
  classifySwing, defaultNeutral, detectStride, distanceFromShoulders, estimateQuality, figureLandmarks, fitRoom, guessHand, headOffset, makeBatReading, makeFigure, makeLandmarks, makeQuality, makeRoomFit,
  makeStride, measureLight, nameStroke, poseToBat, swingToStroke, toGrey,
} from '../vision/cricket-vision.ts';
import type { BookStroke, Figure, FigureCamera, Hand, Pose, Stroke, StrokeEvent, SwingEvent } from '../vision/cricket-vision.ts';
import { MESSAGES, VisionSession, findModel } from '../vision/vision-session.ts';
import type { VisionCode } from '../vision/vision-session.ts';

const HANDS: readonly Hand[] = ['right', 'left'];
function rng(seed: number): () => number {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const angle = (a: Vec3, b: Vec3): number => Math.acos(Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) / DEG;
const apart = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// The motion detector on a striped bar that sweeps across a textured background

type Path = (u: number) => readonly [x: number, y: number, angle: number];
const ease = (u: number): number => (u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u));
const BARS: Record<'drive' | 'cut' | 'pull' | 'defence', Path> = {
  drive: (u) => [58 - 18 * ease(u), 8 + 44 * ease(u), 1.4], cut: (u) => [40 + 34 * ease(u), 26 + 4 * ease(u), 0.2],
  pull: (u) => [70 - 60 * ease(u), 24 + 4 * ease(u), 0.2], defence: (u) => [46 - 2 * ease(u), 34 + 8 * ease(u), 1.5],
};

function barEvents(path: Path, dur = 0.5, fps = 30): (SwingEvent & { at: number })[] {
  const m = new MotionTracker(), r = rng(7), base = new Uint8Array(W * H), f = new Uint8Array(W * H), out: (SwingEvent & { at: number })[] = [], n = Math.round(dur * fps), lead = Math.round((20 / 30) * fps);
  for (let i = 0; i < base.length; i++) base[i] = 90 + ((r() * 40) | 0);
  for (let y = 12; y < H; y++) for (let x = 30; x < 50; x++) base[y * W + x] = 150 + ((x * 7 + y * 3) % 11);
  for (let i = 0; i <= lead + n + 10; i++) {
    const [cx, cy, ang] = path(Math.min(1, Math.max(0, i - lead) / n));
    f.set(base);
    for (let s = -14; s <= 14; s += 0.5) for (let w = -2; w <= 2; w++) {
      const x = Math.round(cx + Math.cos(ang) * s - Math.sin(ang) * w), y = Math.round(cy + Math.sin(ang) * s + Math.cos(ang) * w);
      if (x >= 0 && y >= 0 && x < W && y < H) f[y * W + x] = Math.round(s) & 2 ? 240 : 30;
    }
    const e = m.push(f, i / fps);
    if (e) out.push({ ...e, at: i / fps });
  }
  return out;
}

test('motion: still frames give no swing', () => { assert.equal(barEvents(() => [46, 30, 1.4]).length, 0); });

test('motion: the stroke is named early in the swing, and its end agrees', () => {
  const right: Record<keyof typeof BARS, (s: Stroke) => boolean> = { drive: (s) => s.kind === 'drive' && Math.abs(s.aim) < 25, cut: (s) => s.kind === 'cut', pull: (s) => s.kind === 'pull', defence: (s) => s.kind === 'defence' };
  for (const fps of [30, 60]) for (const name of Object.keys(BARS) as (keyof typeof BARS)[]) {
    const all = barEvents(BARS[name], name === 'defence' ? 0.6 : 0.5, fps), commit = all.find((e) => e.type === 'commit'), done = all.find((e) => e.type === 'swing');
    assert.deepEqual(all.map((e) => e.type), ['onset', 'commit', 'swing'], `${name} at ${fps}`);
    for (const e of [commit!, done!]) assert.ok(right[name](swingToStroke(e, 'right')), `${name} ${e.type}: ${JSON.stringify(swingToStroke(e, 'right'))}`);
    // the bar sets off at 20/30 s; within about 0.3 s the stroke can still meet the ball
    if (name !== 'defence') assert.ok(commit!.at - 20 / 30 < 0.3, `${name}: named late, after ${commit!.at - 20 / 30} s`);
    if (name === 'cut') assert.equal(swingToStroke(commit!, 'left').kind, 'pull', 'a left-hander mirrors');
    if (name === 'pull') assert.equal(swingToStroke(commit!, 'left').kind, 'cut', 'a left-hander mirrors');
  }
});

// Filters

test('One-Euro filter smooths jitter and follows motion', () => {
  const f = new OneEuro(1.2, 0.05), r = rng(3);
  let still = 0, y = 0;
  for (let i = 0; i < 120; i++) { const v = f.filter(1 + (r() - 0.5) * 0.04, i / 60); if (i > 30) still = Math.max(still, Math.abs(v - 1)); }
  assert.ok(still < 0.012, `still jitter ${still}`);
  for (let i = 0; i < 60; i++) y = f.filter(1 + i * 0.05, (120 + i) / 60);
  assert.ok(Math.abs(y - (1 + 59 * 0.05)) < 0.3, `lag ${y}`);
});

test('One-Euro prediction makes up for the filter and for the latency of the camera', () => {
  // at a steady speed the value a tenth of a second ahead is known almost exactly
  const steady = new OneEuro(1.2, 0.05);
  for (let i = 0; i < 90; i++) steady.filter(3 * (i / 60), i / 60);
  assert.ok(Math.abs(steady.predict(0.1) - 3 * (89 / 60 + 0.1)) < 0.02, `${steady.predict(0.1)}`);
  assert.ok(Math.abs(steady.velocity - 3) < 0.01);
  // hands that swing to and fro over a metre, with a centimetre of noise: far closer to where they are than what was last seen
  const at = (t: number): number => 0.5 * Math.sin(5 * t);
  for (const fps of [30, 60]) for (const lead of [0.05, 0.09]) {
    const f = new OneEuro(3, 2.5, 7), p = new PointFilter(3, 2.5, 7), r = rng(5), o: Vec3 = [0, 0, 0];
    let late = 0, ahead = 0, point = 0, n = 0;
    for (let i = 0; i < 6 * fps; i++) {
      const t = i / fps, x = at(t) + (r() - 0.5) * 0.02, now = at(t + lead);
      f.filter(x, t); p.filter(x, 0, 0, t); p.predict(lead, o);
      if (t < 1) continue;
      late += (f.value - now) ** 2; ahead += (f.predict(lead) - now) ** 2; point += (o[0] - now) ** 2; n++;
    }
    const rms = (v: number): number => Math.sqrt(v / n);
    assert.ok(rms(ahead) < 0.4 * rms(late), `${fps} fps, ${lead} s ahead: ${rms(ahead)} against ${rms(late)}`);
    assert.ok(rms(point) < 0.4 * rms(late), `point filter, ${fps} fps, ${lead} s: ${rms(point)} against ${rms(late)}`);
  }
});

// The motion detector on a whole batter, drawn as the camera sees one: unmirrored, in colour, with noise

const picture = new Uint8Array(W * H), rgba = new Uint8ClampedArray(W * H * 4).fill(255), grey = new Uint8Array(W * H), grain = rng(11);
const room = ((): Uint8Array => { const r = rng(7), b = new Uint8Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) b[y * W + x] = 105 + ((x * 3 + y) % 17) + ((r() * 14) | 0) + (y > 48 ? -30 : 0); return b; })();
const k = makeFigure(), world = makeLandmarks(), image = makeLandmarks();

function limb(x0: number, y0: number, x1: number, y1: number, r: number, shade: number): void {
  const n = Math.ceil(Math.hypot((x1 - x0) * W, (y1 - y0) * H)) + 1;
  for (let i = 0; i <= n; i++) {
    const cx = (x0 + ((x1 - x0) * i) / n) * W, cy = (y0 + ((y1 - y0) * i) / n) * H;
    for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(H - 1, cy + r); y++) for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(W - 1, cx + r); x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) picture[y * W + x] = shade + ((x + y) % 5) * 4;
  }
}
/** legs: how far the feet and the hands swing apart, for somebody walking; null for a batter with both hands on the bat */
function drawPlayer(f: Figure, hand: Hand, side = 0, legs: number | null = null): void {
  picture.set(room);
  figureLandmarks(f, hand, world, image, { ...FIGURE_CAMERA, side });
  const line = (a: number, b: number, r: number, shade: number, da = 0, db = 0): void => limb(image[a].x + da, image[a].y, image[b].x + db, image[b].y, r, shade), g = legs ?? 0;
  const mid = (a: number, b: number): [number, number] => [(image[a].x + image[b].x) / 2, (image[a].y + image[b].y) / 2];
  line(LM.hipL, LM.kneeL, 3, 60, 0, g * 0.2); line(LM.hipR, LM.kneeR, 3, 60, 0, -g * 0.2); line(LM.kneeL, LM.ankleL, 2.2, 60, g * 0.2, g * 0.4); line(LM.kneeR, LM.ankleR, 2.2, 60, -g * 0.2, -g * 0.4);
  limb(...mid(LM.shoulderL, LM.shoulderR), ...mid(LM.hipL, LM.hipR), 5, 190); line(LM.shoulderL, LM.shoulderR, 3, 190); line(LM.nose, LM.nose, 4, 160);
  if (legs !== null) {
    for (const [i, q] of [[LM.shoulderL, -1], [LM.shoulderR, 1]] as const) { const { x, y } = image[i]; limb(x, y, x + q * g * 0.2, y + 0.14, 1.8, 190); limb(x + q * g * 0.2, y + 0.14, x + q * g * 0.45, y + 0.27, 1.5, 160); }
  } else {
    line(LM.shoulderL, LM.elbowL, 1.8, 190); line(LM.shoulderR, LM.elbowR, 1.8, 190); line(LM.elbowL, LM.wristL, 1.5, 160); line(LM.elbowR, LM.wristR, 1.5, 160);
    const m = hand === 'left' ? -1 : 1, fl = 0.5 / Math.tan((CAMERA_FOV * DEG) / 2), eye = (s: number): [number, number] => { const d = FIGURE_CAMERA.distance - f.grip[0] - f.axis[0] * s; return [0.5 + (fl * ((f.grip[1] + f.axis[1] * s) * m + side)) / d / (4 / 3), 0.5 - (fl * (f.grip[2] + f.axis[2] * s - 1)) / d]; };
    limb(...eye(0), ...eye(0.73), 1.4, 225);
  }
  for (let i = 0; i < picture.length; i++) picture[i] = Math.max(0, Math.min(255, picture[i] + (grain() - 0.5) * 6));
}
/** Through the same door as a camera picture: colour in, mirrored grey out. */
function look(): Uint8Array {
  for (let i = 0; i < picture.length; i++) rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = picture[i];
  return toGrey(rgba, W, H, grey, true);
}
/** From the stance through the stroke and back into guard. ball: when it reaches the bat, 0 for a stroke that is on time */
function motionStroke(stroke: BookStroke, hand: Hand, plate: boolean, ball: number | null = null): Stroke[] {
  const m = new MotionTracker(), out: Stroke[] = [];
  m.hand = hand; m.ballAt = ball;
  if (plate) { picture.set(room); m.captureBackground(look()); }
  for (let i = 0; i < 108; i++) {
    const t = -2 + i / 30;
    drawPlayer(bookFigure(t < -1 ? 'stance' : stroke, t, k), hand);
    const e = m.push(look(), t);
    if (plate && i === 29) m.captureStance();
    if (e?.type === 'commit') out.push(e.stroke);
  }
  return out;
}

test('toGrey keeps grey levels, weighs colours like the eye and mirrors on request', () => {
  const px = [10, 10, 10, 255, 200, 200, 200, 255, 0, 255, 0, 255, 0, 0, 255, 255];
  assert.deepEqual([...toGrey(px, 2, 2, new Uint8Array(4))], [10, 200, 149, 28]);
  assert.deepEqual([...toGrey(px, 2, 2, new Uint8Array(4), true)], [200, 10, 28, 149]);
});

test('motion: a drawn batter plays strokes that are named the same for either hand', () => {
  const kinds: Partial<Record<BookStroke, string>> = { drive: 'drive', coverdrive: 'coverdrive', flick: 'flick', defence: 'defence', cut: 'cut', pull: 'pull', hook: 'pull', sweep: 'sweep' };
  for (const plate of [true, false]) for (const hand of HANDS) for (const name of Object.keys(kinds) as BookStroke[]) {
    const got = motionStroke(name, hand, plate), which = `${name}, ${hand}-handed, ${plate ? 'with' : 'without'} the empty room`;
    assert.deepEqual(got.map((s) => s.kind), [kinds[name]], which);
    const s = got[0], off = name === 'coverdrive' || name === 'cut' ? 1 : name === 'drive' || name === 'defence' ? 0 : -1;
    assert.ok(off === 0 ? Math.abs(s.aim) < 15 : s.aim * off > 24, `${which}: aim ${s.aim}`);
    assert.equal(s.foot, name === 'cut' || name === 'pull' || name === 'hook' ? 'back' : 'front', which);
    assert.ok(name === 'defence' ? s.power <= 0.35 : s.power > 0.35, `${which}: power ${s.power}`);
  }
});

test('motion: with a ball on its way, only what is played at it is a stroke', () => {
  const kinds: Partial<Record<BookStroke, string>> = { drive: 'drive', coverdrive: 'coverdrive', cut: 'cut', hook: 'pull', sweep: 'sweep' };
  for (const hand of HANDS) for (const name of Object.keys(kinds) as BookStroke[]) {
    assert.deepEqual(motionStroke(name, hand, true, 0).map((s) => s.kind), [kinds[name]], `${name}, ${hand}-handed, on time`);
    assert.equal(motionStroke(name, hand, true, 2.5).length, 0, `${name}, ${hand}-handed, long before the ball`);
  }
});

test('motion: a backlift, a ball left alone and a player standing still are no strokes', () => {
  for (const hand of HANDS) for (const name of ['backlift', 'leave'] as const) assert.equal(motionStroke(name, hand, true).length, 0, `${name}, ${hand}`);
  // breathing and swaying by a centimetre, under a lamp that flickers
  const m = new MotionTracker();
  for (let i = 0; i < 300; i++) {
    drawPlayer(bookFigure('stance', 0, k), 'right', 0.01 * Math.sin(i * 0.11));
    for (let j = 0; j < picture.length; j++) picture[j] += Math.round(2 * Math.sin(i * 1.9));
    assert.equal(m.push(look(), i / 30), null, `frame ${i}`);
  }
});

test('motion: walking about the room is never a stroke', () => {
  for (const [i, v] of [0.6, 0.9, 1.2, 1.6].entries()) {
    const m = new MotionTracker(), cross = 1.6 / v, leg = cross + 1.2;
    if (i % 2) { picture.set(room); m.captureBackground(look()); }
    for (let j = 0; j < 450; j++) {
      const t = j / 30, n = Math.floor(t / leg), u = t - n * leg, go = smooth(0, cross, u);
      drawPlayer(bookFigure('stance', 0, k), 'right', (n % 2 ? 1 - go : go) * 1.6 - 0.8, u < cross ? Math.sin(t * v * 5.5) * 0.22 : 0);
      const e = m.push(look(), t);
      assert.ok(e?.type !== 'commit' && e?.type !== 'swing', `${v} m/s, ${t.toFixed(2)} s: ${e?.stroke.kind}`);
    }
  }
});

test('motion: the head is found against the empty room, on the player\'s own side', () => {
  const m = new MotionTracker();
  picture.set(room);
  m.captureBackground(look());
  assert.equal(m.findHead(look()).ok, false, 'nobody there');
  for (const side of [-0.4, 0, 0.35]) {
    drawPlayer(bookFigure('stance', 0, k), 'right', side);
    const head = m.findHead(look());
    assert.ok(head.ok && Math.abs(head.x - (1 - image[LM.nose].x)) < 0.05 && Math.abs(head.y - image[LM.nose].y) < 0.07, `${side}: ${JSON.stringify(head)}`);
  }
});

test('swingToStroke: a knee, a side and a height each change the name', () => {
  const s = { kind: 'cross', side: 1, dx: 0.2, dy: 0.02, power: 0.7, loft: 0, low: false, foot: 'none' } as const;
  assert.equal(swingToStroke(s).kind, 'cut');
  assert.equal(swingToStroke({ ...s, side: -1 }).kind, 'pull');
  assert.equal(swingToStroke({ ...s, side: -1, low: true }).kind, 'sweep');
  assert.equal(swingToStroke({ ...s, side: -1, low: true, loft: 0.8 }).kind, 'slogsweep');
  assert.equal(swingToStroke({ ...s, low: true, dx: 0.4 }).kind, 'reversesweep');
  assert.equal(swingToStroke({ ...s, side: -1 }, 'left').kind, 'cut');
  assert.equal(swingToStroke({ ...s, kind: 'drive', side: 0, dx: 0.02, dy: 0.4, loft: 0.9 }).kind, 'loft');
  assert.equal(swingToStroke({ ...s, kind: 'defence', side: 0, foot: 'back' }).kind, 'backdefence');
  const path = { t0: 0, tPeak: 0.1, x0: 0.5, y0: 0.4, x1: 0.8, y1: 0.42, dx: 0.3, dy: 0.02, minX: 0.5, maxX: 0.8, minY: 0.4, maxY: 0.42, drop: 0, hips: 0.6, frames: 9, low: false, knee: 0, foot: 'none' } as const;
  assert.ok(classifySwing({ ...path, peak: 1.2 }, 0.3).power < classifySwing({ ...path, peak: 3 }, 0.3).power, 'a faster swing is a harder one');
});

// The body tracker

test('poseToBat finds the grip, the blade and the face in the pitch frame, for either hand', () => {
  const r = makeBatReading();
  for (const hand of HANDS) for (const [stroke, t] of [['stance', 0], ['drive', 0], ['drive', 0.1], ['cut', 0], ['pull', 0], ['sweep', 0]] as const) {
    figureLandmarks(bookFigure(stroke, t, k), hand, world);
    const m = hand === 'left' ? -1 : 1, which = `${stroke} at ${t}, ${hand}`;
    assert.ok(poseToBat(world, hand, r).ok, which);
    const grip: Vec3 = [k.grip[0] - k.hips[0], (k.grip[1] - k.hips[1]) * m, k.grip[2] - k.hips[2]], axis: Vec3 = [k.axis[0], k.axis[1] * m, k.axis[2]];
    assert.ok(apart(r.grip, grip) < 0.05, `${which}: grip off by ${apart(r.grip, grip)}`);
    assert.ok(angle(r.axis, axis) < 25, `${which}: blade off by ${angle(r.axis, axis)}`);
    assert.ok(Math.abs(Math.hypot(...r.axis) - 1) < 1e-9 && Math.abs(Math.hypot(...r.face) - 1) < 1e-9 && Math.abs(r.face[0] * r.axis[0] + r.face[1] * r.axis[1] + r.face[2] * r.axis[2]) < 1e-9, `${which}: not square`);
    assert.ok(Math.abs(r.shoulderW - 0.36) < 0.01 && Math.abs(r.turn / DEG - k.turn) < 1, `${which}: shoulders ${r.shoulderW}, turn ${r.turn / DEG}`);
  }
  // a right-hander's off side is -y, so the hands of the two stand on opposite sides
  figureLandmarks(bookFigure('cut', 0, k), 'right', world);
  assert.ok(poseToBat(world, 'right', r).axis[1] < -0.7);
  figureLandmarks(k, 'left', world);
  assert.ok(poseToBat(world, 'left', r).axis[1] > 0.7);
});

test('poseToBat leans on the prior when a hand is hidden, and gives up when both are', () => {
  const r = makeBatReading(), prior = { axis: [0.6, 0, -0.8] as Vec3, face: [0.8, 0, 0.6] as Vec3 };
  figureLandmarks(bookFigure('stance', 0, k), 'right', world);
  for (const i of [LM.wristR, LM.indexR, LM.pinkyR]) { world[i].visibility = 0.1; world[i].x += 0.2; }
  assert.ok(poseToBat(world, 'right', r, prior).ok);
  assert.ok(angle(r.axis, prior.axis) < 1 && angle(r.face, prior.face) < 1 && r.seen < 0.01);
  world[LM.wristL].visibility = 0.1;
  assert.equal(poseToBat(world, 'right', r).ok, false);
  assert.equal(poseToBat(null, 'right', r).ok, false);
  assert.equal(poseToBat([], 'right', r).ok, false);
});

test('detectStride tells the front foot from the back foot and sees a knee go down', () => {
  const s = makeStride();
  for (const hand of HANDS) for (const seen of [true, false]) {
    const im = seen ? image : null, n = defaultNeutral(hand), read = (stroke: BookStroke, t: number): typeof s => { figureLandmarks(bookFigure(stroke, t, k), hand, world, image); return detectStride(world, n, s, im); }, how = `${hand}, ${seen ? 'with' : 'without'} the picture`;
    figureLandmarks(bookFigure('stance', 0, k), hand, world, image);
    captureNeutral(world, im, 4 / 3, hand, n);
    assert.deepEqual({ ...read('stance', 0) }, { foot: 'none', amount: 0, crouch: 0, front: s.front, body: s.body }, how);
    for (const name of ['drive', 'defence', 'coverdrive'] as const) { read(name, 0); assert.ok(s.foot === 'front' && s.amount > 0.4 && s.crouch < 0.4, `${name}, ${how}: ${JSON.stringify(s)}`); }
    // Landmarks in metres are centred on the hips, so without the picture a step back shows only as weight over the rear foot.
    if (seen) for (const name of ['backdefence', 'cut', 'pull'] as const) { read(name, 0); assert.ok(s.foot === 'back' && s.amount > 0.1, `${name}, ${how}: ${JSON.stringify(s)}`); }
    else {
      bookFigure('stance', 0, k);
      k.hips[0] -= 0.2; k.shoulders[0] -= 0.2; k.grip[0] -= 0.2;
      figureLandmarks(k, hand, world);
      assert.equal(detectStride(world, n, s).foot, 'back', `rocking back, ${how}: ${JSON.stringify(s)}`);
    }
    read('sweep', 0);
    assert.ok(s.foot === 'front' && s.crouch > 0.8, `sweep, ${how}: ${JSON.stringify(s)}`);
  }
});

test('the head moves the view by as much as it has moved', () => {
  const o: Vec3 = [0, 0, 0], n = defaultNeutral('right'), at = (cam: Partial<FigureCamera>): Vec3 => { figureLandmarks(bookFigure('stance', 0, k), 'right', world, image, { ...FIGURE_CAMERA, ...cam }); return headOffset(world, n, o, image); };
  figureLandmarks(bookFigure('stance', 0, k), 'right', world, image);
  captureNeutral(world, image, 4 / 3, 'right', n);
  assert.ok(apart(at({}), [0, 0, 0]) < 1e-9);
  assert.ok(Math.abs(at({ side: 0.2 })[1] - 0.2) < 0.03, `sideways ${o}`);
  assert.ok(Math.abs(at({ distance: 2.3 })[0] - 0.3) < 0.08, `forward ${o}`);
  assert.ok(at({ side: -5 })[1] >= -0.7, 'never further than a head can go');
});

test('the distance of the player comes from the size of the body, or of the shoulders', () => {
  const fit = makeRoomFit();
  for (const hand of HANDS) for (const distance of [1.8, 2.5, 3.2]) for (const stroke of ['stance', 'pull'] as const) {
    figureLandmarks(bookFigure(stroke, 0, k), hand, world, image, { ...FIGURE_CAMERA, distance });
    assert.ok(fitRoom(world, image, 4 / 3, fit).ok && Math.abs(fit.distance / distance - 1) < 0.1, `${stroke} at ${distance}: ${fit.distance}`);
  }
  const share = (0.37 * 0.5) / Math.tan((CAMERA_FOV * DEG) / 2) / 2.4 / (4 / 3);
  assert.ok(Math.abs(distanceFromShoulders(share, 4 / 3) - 2.4) < 1e-9);
  assert.equal(distanceFromShoulders(0, 4 / 3), Infinity);
});

/** Plays figures to a tracker the way the pose model would report them. */
class Player {
  readonly tracker: PoseTracker;
  readonly commits: (StrokeEvent & { at: number })[] = [];
  readonly fps: number;
  private readonly home = makeLandmarks();
  private readonly r = rng(5);
  private readonly hand: Hand;
  constructor(hand: Hand, fps = 30) {
    this.hand = hand; this.fps = fps; this.tracker = new PoseTracker(hand);
    figureLandmarks(bookFigure('stance', 0, k), hand, this.home);
    for (let i = 0; i < fps / 2; i++) { this.see(bookFigure('stance', 0, k)); this.tracker.calibrate(world, image, 4 / 3, i === 0); this.tracker.update(world, image, 4 / 3, -2.2 + i / fps); }
  }
  /** Of the way the hands go, the model reports most across the picture, two thirds up it and a quarter in depth. */
  see(f: Figure, cam: FigureCamera = FIGURE_CAMERA): void {
    figureLandmarks(f, this.hand, world, image, cam);
    for (let i = 0; i < LANDMARK_COUNT; i++) {
      const a = world[i], b = this.home[i], n = (s: number): number => (this.r() - 0.5) * s;
      if (i >= LM.elbowL && i <= LM.thumbR) { a.x = b.x + (a.x - b.x) * 0.87; a.y = b.y + (a.y - b.y) * 0.67; a.z = b.z + (a.z - b.z) * 0.23; }
      a.x += n(0.016); a.y += n(0.016); a.z += n(0.04); image[i].x += n(0.004); image[i].y += n(0.004);
    }
  }
  tell(t: number): StrokeEvent | null {
    const e = this.tracker.update(world, image, 4 / 3, t);
    if (e?.type === 'commit') this.commits.push({ ...e, at: t });
    return e;
  }
  /** The bat meets the ball at t = 0. */
  play(stroke: BookStroke, tempo = 1, from = -1.6, to = 1.4): this {
    for (let i = 0, n = Math.round((to - from) * this.fps); i <= n; i++) { const t = from + i / this.fps; this.see(bookFigure(stroke, t * tempo, k)); this.tell(t); }
    return this;
  }
}

test('a stroke played before the camera is named once, with its side, its foot and its moment', () => {
  const book: Partial<Record<BookStroke, [kinds: string[], aim: [number, number], foot: string]>> = {
    coverdrive: [['coverdrive'], [30, 65], 'front'], ondrive: [['ondrive'], [-45, -15], 'front'], loft: [['loft'], [-15, 15], 'front'], flick: [['flick'], [-75, -35], 'front'],
    cut: [['cut'], [70, 100], 'back'], pull: [['pull'], [-100, -60], 'back'], hook: [['hook'], [-130, -95], 'back'], sweep: [['sweep'], [-110, -80], 'front'],
    // whether a straight bat was swung or pushed shows only after the ball, so between those two the tracker may err
    drive: [['drive', 'loft', 'defence'], [-15, 15], 'front'],
  };
  for (const hand of HANDS) for (const tempo of [0.85, 1.2]) for (const name of Object.keys(book) as BookStroke[]) {
    const { commits } = new Player(hand).play(name, tempo, -1.4, 0.8), [kinds, aim, foot] = book[name]!, which = `${name} at ${tempo}, ${hand}`;
    assert.equal(commits.length, 1, `${which}: ${commits.map((c) => c.stroke.kind)}`);
    const { stroke: s, contactAt, at, batSpeed } = commits[0];
    assert.ok(kinds.includes(s.kind) && s.kind in STROKES, `${which}: ${s.kind}`);
    assert.ok(s.aim >= aim[0] && s.aim <= aim[1], `${which}: aim ${s.aim}`);
    assert.equal(s.foot, foot, which);
    assert.ok(Math.abs(contactAt) < 0.1 && at < 0.15, `${which}: contact ${contactAt}, named at ${at}`);
    assert.ok(s.power >= 0 && s.power <= 1 && batSpeed > 0 && batSpeed < 40, `${which}: power ${s.power}, ${batSpeed} m/s`);
  }
});

test('a left-hander is the mirror image of a right-hander', () => {
  for (const name of BOOK_STROKES) {
    const a = new Player('right').play(name).commits.map((c) => c.stroke), b = new Player('left').play(name).commits.map((c) => c.stroke);
    assert.deepEqual(a.map((s) => s.kind), b.map((s) => s.kind), name);
    a.forEach((s, i) => assert.ok(Math.abs(s.aim - b[i].aim) < 8 && Math.abs(s.power - b[i].power) < 0.15, `${name}: ${JSON.stringify([s, b[i]])}`));
  }
});

test('a faster swing is a harder one, and a faster camera changes nothing', () => {
  const power = (name: BookStroke, tempo: number, fps = 30): number => new Player('right', fps).play(name, tempo, -1.4, 0.5).commits[0].stroke.power;
  for (const name of ['cut', 'pull', 'coverdrive'] as const) assert.ok(power(name, 0.8) + 0.1 < power(name, 1.25), name);
  for (const name of ['cut', 'pull', 'coverdrive', 'sweep', 'loft'] as const) assert.deepEqual(new Player('right', 60).play(name).commits.map((c) => c.stroke.kind), [name]);
});

test('a stroke is named no later when the ball is known to be due, and a plain one before it arrives', () => {
  for (const name of ['cut', 'pull', 'hook', 'sweep', 'coverdrive', 'loft'] as const) {
    const free = new Player('right').play(name, 1, -1.4, 0.4), p = new Player('right');
    p.tracker.ballAt = 0;
    p.play(name, 1, -1.4, 0.8);
    assert.ok(p.commits.length === 1 && p.commits[0].stroke.kind === name && p.commits[0].at <= free.commits[0].at, `${name}: ${p.commits.map((c) => c.at)}`);
    if (name !== 'coverdrive') assert.ok(p.commits[0].at < 0, `${name}: ${p.commits[0].at}`);
  }
});

test('standing, lifting the bat, leaving the ball, walking and waving are no strokes', () => {
  for (const hand of HANDS) {
    assert.equal(new Player(hand).play('stance', 1, -1.6, 7).commits.length, 0, 'standing');
    for (const name of ['backlift', 'leave'] as const) for (const tempo of [0.8, 1.25]) assert.equal(new Player(hand).play(name, tempo).commits.length, 0, `${name} at ${tempo}`);
    const p = new Player(hand), hang = (q: number, x: number, y: number, z: number): void => {
      // elbow, wrist and fingers of one arm, hanging or held up from its shoulder
      const s = world[LM.shoulderL + q];
      for (const [i, u] of [[LM.elbowL, 0.5], [LM.wristL, 0.95], [LM.pinkyL, 1.1], [LM.indexL, 1.1], [LM.thumbL, 1.02]] as const) { const j = world[i + q]; j.x = s.x + x * u; j.y = s.y + y * u; j.z = s.z + z * u; }
    };
    for (let i = 0; i < 600; i++) {
      const t = i / 30, there = Math.floor(t / 2) % 2, u = (t % 2) / 2;
      p.see(bookFigure('stance', 0, k), { ...FIGURE_CAMERA, side: (there ? 1 - u : u) * 1.6 - 0.8 });
      const swing = 0.22 * Math.sin(t * 6);
      if (t < 12) { hang(0, 0.05, 0.52, swing); hang(1, -0.05, 0.52, -swing); } else { hang(0, 0.12 + 0.2 * Math.sin(t * 9), -0.45, -0.1); hang(1, -0.05, 0.52, 0); }
      p.tell(t);
    }
    assert.deepEqual(p.commits.map((c) => `${c.stroke.kind} at ${c.at.toFixed(1)}`), [], `walking and waving, ${hand}`);
  }
});

test('going down without a stroke is a duck', () => {
  for (const ball of [null, 0.2]) {
    const p = new Player('right');
    p.tracker.ballAt = ball;
    for (let i = 0; i < 60; i++) {
      const t = -0.5 + i / 30, d = smooth(-0.2, 0.1, t), f = bookFigure('stance', 0, k);
      f.hips[2] -= 0.42 * d; f.shoulders[2] -= 0.5 * d; f.grip[2] -= 0.4 * d;
      p.see(f); p.tell(t);
    }
    assert.deepEqual(p.commits.map((c) => c.stroke.kind), ['duck'], `${ball}`);
    if (ball !== null) assert.ok(p.commits[0].at < ball + 0.1, `${p.commits[0].at}`);
  }
});

test('the bat for the 1:1 mode hangs from the hands, faces the bowler and stays above the ground', () => {
  const pose: Pose = { p: [0, 0, 0], q: [0, 0, 0, 1] }, blade: Vec3 = [0, 0, 0], face: Vec3 = [0, 0, 0];
  for (const hand of HANDS) {
    const p = new Player(hand), o = hand === 'left' ? 1 : -1, bat = (t: number): Pose => { p.tracker.batAt(t, pose); qRotate(pose.q, 0, 1, 0, blade); qRotate(pose.q, 0, 0, 1, face); return pose; };
    bat(-2);
    assert.ok(blade[2] < -0.85 && face[0] > 0.6, `${hand}: blade ${blade}, face ${face}`);
    assert.ok(Math.abs(pose.p[0] - CREASE.x) < 0.25 && Math.abs(pose.p[1]) < 0.2 && pose.p[2] > 0.6 && pose.p[2] < 1.1, `${hand}: ${pose.p}`);
    for (let i = 0; i < 75; i++) {
      const t = -1.6 + i / 30;
      p.see(bookFigure('cut', t, k)); p.tell(t);
      for (const ahead of [0, 0.05, 0.4]) {
        bat(t + ahead);
        assert.ok([...pose.p, ...pose.q].every(Number.isFinite) && Math.abs(Math.hypot(...pose.q) - 1) < 1e-6);
        assert.ok(pose.p[2] + blade[2] * 0.73 > 0, `${hand}: the toe is ${pose.p[2] + blade[2] * 0.73} m high at ${t}`);
      }
      // at the ball a cut has the blade out to the off side
      if (Math.abs(t) < 0.02) { bat(t); assert.ok(blade[1] * o > 0.5, `${hand}: ${blade}`); }
    }
  }
});

test('a player who leaves the picture is lost, and found again', () => {
  const p = new Player('right');
  for (let i = 0; i < 30; i++) p.tracker.update(null, null, 4 / 3, -2 + i / 30);
  assert.ok(!p.tracker.state.ok && p.tracker.state.phase === 'away' && p.tracker.state.guess === null);
  assert.equal(p.play('pull', 1, -0.95).commits[0]?.stroke.kind, 'pull');
});

test('guessHand sees which way round the player stands', () => {
  for (const hand of HANDS) { figureLandmarks(bookFigure('stance', 0, k), hand, world); assert.equal(guessHand(world), hand); }
  const facing = makeLandmarks();
  facing[LM.shoulderL].x = facing[LM.wristL].x = 0.18; facing[LM.shoulderR].x = facing[LM.wristR].x = -0.18;
  assert.equal(guessHand(facing), null, 'somebody facing the camera could be either');
});

test('nameStroke: pace, height and footwork refine the name', () => {
  const still = makeStride(), back = { ...still, foot: 'back' as const }, knee = { ...still, foot: 'front' as const, crouch: 0.9 };
  const name = (...a: Parameters<typeof nameStroke>): string => { const s = nameStroke(...a); assert.ok(s.kind in STROKES, s.kind); return s.kind; };
  assert.equal(name('coverdrive', 46, 0.7, 0, still), 'coverdrive');
  assert.equal(name('coverdrive', 70, 0.7, 0, still), 'squaredrive');
  assert.equal(name('coverdrive', 46, 0.7, 0.9, still), 'insideout');
  assert.equal(name('cut', 86, 0.1, 0, back), 'latecut');
  assert.equal(name('cut', 86, 0.8, 0, knee), 'reversesweep');
  assert.equal(name('flick', -60, 0.1, 0, still), 'glance');
  assert.equal(name('sweep', -96, 0.8, 0.9, knee), 'slogsweep');
  assert.equal(name('pull', -80, 0.8, 0, knee), 'sweep');
  assert.equal(name('defence', 0, 0.2, 0, back), 'backdefence');
  assert.equal(name('drive', 4, 0.6, 0, back), 'punch');
  assert.equal(name('coverdrive', 40, 0.6, 0, back), 'punch');
  assert.equal(name('cut', 86, 0.8, 0.9, back), 'uppercut');
  assert.equal(name('flick', -60, 0.8, 0.9, still), 'pickup');
  assert.equal(name('sweep', -96, 0.1, 0, knee), 'paddle');
  const forward = { ...still, foot: 'front' as const, amount: 0.8 };
  assert.equal(name('pull', -80, 0.8, 0, still), 'pull');
  assert.equal(name('pull', -80, 0.8, 0, forward), 'frontpull');
  assert.equal(name('pull', -80, 0.1, 0, back), 'jab');
  assert.equal(name('pull', -80, 0.8, 0.9, knee), 'slogsweep');
  assert.equal(name('cut', 86, 0.8, 0.9, knee), 'switchhit');
  assert.equal(name('cut', 86, 0.1, 0, forward), 'steer');
  // the foot he has stepped on to is the one he plays it off
  const foot = (...a: Parameters<typeof nameStroke>): string | undefined => nameStroke(...a).foot;
  assert.equal(foot('cut', 86, 0.8, 0, forward), 'front'); assert.equal(foot('cut', 86, 0.8, 0, still), 'back'); assert.equal(foot('cut', 86, 0.8, 0.9, forward), 'front');
  assert.equal(name('pull', -80, 0.1, 0, forward), 'jab'); assert.equal(foot('pull', -80, 0.1, 0, forward), 'front'); assert.equal(foot('pull', -80, 0.8, 0, still), 'back');
  assert.equal(name('loft', 0, 0.8, 1, back), 'swat');
  assert.equal(name('loft', 0, 0.4, 1, knee), 'scoop');
  assert.equal(name('loft', 0, 0.9, 1, knee), 'loft', 'a hard one finished on one knee is still a hit over the top');
  assert.equal(name('coverdrive', 46, 0.7, 0, knee), 'coverdrive', 'so is a cover drive');
});

test('both hands held above the head ask for a pause, once each time', () => {
  const p = new Player('right'), up = makeLandmarks(), at = (t: number, w: typeof up): boolean => { p.tracker.update(w, w, 4 / 3, t); return p.tracker.raised(); };
  figureLandmarks(bookFigure('stance', 0, k), 'right', up); const stance = structuredClone(up);
  let t = 0, asked = 0;
  for (; t < 1; t += 1 / 30) if (at(t, stance)) asked++;
  assert.equal(asked, 0, 'a stance is no signal');
  for (const [i, x] of [[LM.wristL, -0.3], [LM.wristR, 0.3]] as const) { up[i].x = x; up[i].y = Math.min(up[LM.eyeL].y, up[LM.eyeR].y) - 0.35; up[i].visibility = 1; }
  for (; t < 3; t += 1 / 30) if (at(t, up)) asked++;
  assert.equal(asked, 1, 'held up for two seconds, asked once');
  for (; t < 3.5; t += 1 / 30) at(t, stance);
  for (; t < 5; t += 1 / 30) if (at(t, up)) asked++;
  assert.equal(asked, 2, 'and again the next time');
  // a high finish has both hands together on the handle
  const finish = structuredClone(up); finish[LM.wristL].x = 0.02; finish[LM.wristR].x = 0.1;
  for (; t < 6; t += 1 / 30) at(t, stance);
  for (; t < 8; t += 1 / 30) if (at(t, finish)) asked++;
  assert.equal(asked, 2, 'hands together on a bat are a finish');
});

// Quality and assistance

test('the quality of the picture is graded, and the worst of it is what the player hears about', () => {
  const q = makeQuality(), good = { distance: 2.5, luma: 120, contrast: 45, fps: 30, target: 30, latency: 70 }, grade = (o: Partial<typeof good>): typeof q => estimateQuality({ ...good, ...o }, q);
  assert.ok(grade({}).overall === 'good' && q.advice === '');
  for (const [d, g] of [[1, 'poor'], [1.5, 'fair'], [2, 'good'], [2.8, 'good'], [3.8, 'fair'], [5, 'poor'], [0, 'unknown']] as const) assert.equal(grade({ distance: d }).distance.grade, g, `${d} m`);
  assert.match(grade({ distance: 1.1 }).advice, /back/);
  assert.match(grade({ distance: 5 }).advice, /closer/);
  assert.ok(grade({ luma: 20 }).lighting.grade === 'poor' && /light in front/.test(q.advice));
  assert.ok(grade({ luma: 240 }).lighting.grade === 'poor' && /bright/.test(q.advice));
  assert.equal(grade({ contrast: 10 }).lighting.grade, 'fair');
  assert.deepEqual([30, 20, 9].map((fps) => grade({ fps }).fps.grade), ['good', 'fair', 'poor']);
  assert.equal(grade({ fps: 31, target: 60 }).fps.grade, 'good', 'thirty is plenty, also when sixty were asked for');
  assert.deepEqual([60, 120, 260].map((latency) => grade({ latency }).latency.grade), ['good', 'fair', 'poor']);
  assert.ok(grade({ fps: 20, latency: 400 }).overall === 'poor' && /late/.test(q.advice), 'the worst one speaks');
  const light = { luma: 0, contrast: 0 };
  measureLight([100, 100, 200, 200], light);
  assert.deepEqual(light, { luma: 150, contrast: 50 });
});

test('assist modes: arcade draws a stroke to the gaps and the ball, the others leave it as it was played', () => {
  const s: Stroke = { kind: 'coverdrive', aim: 44, power: 0.5, loft: 0.3, foot: 'front' };
  const eased = assistStroke(s, 'arcade');
  assert.ok(eased.kind === 'coverdrive' && eased.foot === 'front' && eased.aim > 44 && eased.aim < 52 && eased.power > 0.5 && eased.loft === 0, JSON.stringify(eased));
  assert.ok(assistStroke({ ...s, loft: 0.6 }, 'arcade').loft > 0.6, 'over the top or along the ground');
  for (const mode of ['authentic', 'raw'] as const) assert.deepEqual(assistStroke(s, mode), s);
  for (const kind of ['defence', 'backdefence', 'leave', 'duck'] as const) assert.deepEqual(assistStroke({ ...s, kind }, 'arcade'), { ...s, kind });
  assert.deepEqual(s, { kind: 'coverdrive', aim: 44, power: 0.5, loft: 0.3, foot: 'front' }, 'the original is left alone');

  // a bat a fifth of a second early, one a hair late, one hopelessly late
  assert.equal(assistLead(0.2, 0.4, 'arcade'), 0.4);
  assert.equal(assistLead(0.2, 0.4, 'authentic'), 0.2);
  assert.equal(assistLead(0.44, 0.4, 'authentic'), 0.4);
  assert.equal(assistLead(0.44, 0.4, 'raw'), 0.44);
  assert.ok(Math.abs(assistLead(0.9, 0.4, 'arcade') - 0.6) < 1e-9, 'help has its limits');
  for (const mode of ['arcade', 'authentic', 'raw'] as const) { assert.equal(assistLead(-0.2, null, mode), 0.03, 'never in the past'); assert.equal(assistLead(0.25, null, mode), 0.25); }
});

// The session, in a browser of cardboard

test('a camera that cannot be had is explained in plain words, and nothing is thrown', async () => {
  const g = globalThis as unknown as Record<string, unknown>, before = { document: g.document, window: g.window }, deaf = { addEventListener() {}, removeEventListener() {} };
  Object.assign(g, { document: { ...deaf, visibilityState: 'visible', baseURI: 'http://localhost/' }, window: { ...deaf, isSecureContext: false } });
  try {
    const cases: [name: string, code: VisionCode, words: RegExp][] = [
      ['NotAllowedError', 'permission-denied', /blocked.*allow/i], ['NotFoundError', 'no-camera', /no camera found/i], ['NotReadableError', 'camera-busy', /another program/i], ['TypeError', 'unknown', /could not be started/i],
    ];
    for (const [name, code, words] of cases) {
      const heard: string[] = [], s = new VisionSession({ openCamera: () => Promise.reject(Object.assign(new Error('x'), { name })) });
      s.onStatus = (st) => heard.push(st.state);
      assert.equal(s.running, false);
      assert.equal(await s.start({ hand: 'left' }), false);
      assert.deepEqual([s.status.state, s.status.code, heard], ['error', code, ['starting', 'error']]);
      assert.match(s.status.message, words);
      assert.equal(await s.calibrate(), false, 'nothing to calibrate');
      s.stop();
      assert.equal(s.status.state, 'off');
      s.dispose();
    }
    const page = new VisionSession();
    await page.start();
    assert.equal(page.status.code, 'insecure');
    // the player changes their mind while the browser is still asking: the camera that comes too late goes straight off
    let stopped = 0, give: (s: unknown) => void = () => undefined;
    const slow = new VisionSession({ openCamera: () => new Promise((r) => { give = r as typeof give; }) }), wait = slow.start();
    slow.stop();
    give({ getTracks: () => [{ stop: () => { stopped++; } }], getVideoTracks: () => [] });
    assert.deepEqual([await wait, stopped, slow.status.state], [false, 1, 'off']);
  } finally { Object.assign(g, before); }
  for (const text of Object.values(MESSAGES)) assert.ok(/^[A-Z].*[.a-z]$/.test(text) && !/error|exception|undefined|null/i.test(text), text);
  assert.match(MESSAGES['model-missing'], /npm run fetch:mediapipe/);
});

test('the model is taken from the game\'s own folder, and from elsewhere only when it is not there', async () => {
  const real = globalThis.fetch, files = { 'vision_bundle.mjs': {}, 'wasm/vision_wasm_module_internal.js': {}, 'wasm/vision_wasm_module_internal.wasm': {}, 'pose_landmarker_lite.task': {} };
  const answer = (body: string): void => { globalThis.fetch = () => Promise.resolve(new Response(body)); };
  try {
    for (const base of ['https://game.example/play/', 'tauri://localhost/', 'http://tauri.localhost/index.html']) {
      answer(JSON.stringify({ version: '0.10.35', files }));
      const lite = await findModel('lite', true, base), dir = new URL('vendor/mediapipe/', base).href;
      assert.ok(lite.installed && lite.list.length === 1 && lite.list[0].files.source === 'local', base);
      for (const f of [lite.list[0].files.bundle, lite.list[0].files.loader, lite.list[0].files.wasm, lite.list[0].files.model]) assert.ok(f.startsWith(dir), f);
      const full = await findModel('full', false, base);
      assert.deepEqual(full.list.map((c) => c.size), ['lite'], 'the small model at hand, when nothing may be fetched');
    }
    // a server that answers a missing file with the game's own page, and one that has another version
    for (const body of ['<!doctype html><title>Game</title>', JSON.stringify({ version: '0.9', files })]) {
      answer(body);
      assert.deepEqual(await findModel('lite', false, 'http://localhost/'), { list: [], installed: false });
      const { list } = await findModel('lite', true, 'http://localhost/');
      assert.ok(list.length === 1 && list[0].files.source === 'cdn');
      assert.ok(Object.values(list[0].files.hashes).length === 4 && Object.values(list[0].files.hashes).every((h) => /^[0-9a-f]{64}$/.test(h!)), 'whatever comes from elsewhere is checked');
    }
  } finally { globalThis.fetch = real; }
});
