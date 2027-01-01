// The picture while playing: as fine as the machine can draw it, and never left soft after one busy moment.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Governor, QUALITY, detectQuality, learn, pixelRatioFor, readMeasured } from '../core/quality.ts';

/** A machine whose frames take `cpu` ms and `gpu` ms at full size, shown by a screen of `hz`. */
function run(g: Governor, seconds: number, cpu: number, gpu: number, hz = 60): number {
  const tick = 1000 / hz; let changes = 0;
  for (let t = 0; t < seconds;) { const ms = Math.max(1, Math.ceil(Math.max(cpu, gpu * g.scale ** 2) / tick - 1e-6)) * tick; if (g.frame(ms / 1000) !== null) changes++; t += ms / 1000; }
  return changes;
}

test('a slow moment costs sharpness only while it lasts', () => {
  const g = new Governor(1);
  run(g, 20, 4, 9); assert.equal(g.scale, 1);
  run(g, 8, 4, 26); assert.ok(g.scale < 0.9, `${g.scale} while it is busy`);
  run(g, 60, 4, 9); assert.equal(g.scale, 1, 'and all of it is back');
});

test('a machine that is too slow settles where it is smooth, without going up and down all the time', () => {
  const g = new Governor(1.24);
  run(g, 40, 4, 24); assert.ok(g.scale < 0.86 && g.scale > 0.62, `${g.scale}`);
  assert.ok(run(g, 120, 4, 24) <= 8, 'tries again now and then');
});

test('no sharpness is given up where that does not help: a screen held at 30, or a slow processor', () => {
  for (const [cpu, gpu, hz] of [[4, 9, 30], [30, 6, 60]]) { const g = new Governor(1); run(g, 40, cpu, gpu, hz); assert.equal(g.scale, 1, `${cpu} ms, ${hz} Hz`); assert.ok(run(g, 90, cpu, gpu, hz) <= 4); }
});

test('what a machine shows it can do decides the next start, one step at a time', () => {
  const fast = new Governor(1.24); run(fast, 90, 3, 5); assert.equal(fast.verdict, 'more'); assert.equal(fast.scale, 1.24);
  const slow = new Governor(1.24); run(slow, 90, 3, 80); assert.equal(slow.verdict, 'less');
  const up = learn('medium', 'G', 'more', null); assert.equal(up.tier, 'high');
  const down = learn('high', 'G', 'less', up); assert.deepEqual([down.tier, down.never], ['medium', 'high']);
  assert.equal(learn('medium', 'G', 'more', down).tier, 'medium', 'not again to what was too much');
  assert.equal(readMeasured(JSON.stringify(down), 'G')?.tier, 'medium'); assert.equal(readMeasured(JSON.stringify(down), 'another card'), null); assert.equal(readMeasured('{"gpu":"G","tier":"best"}', 'G'), null); assert.equal(readMeasured('nonsense', 'G'), null);
});

test('phones draw a fine picture, and the good ones the full one', () => {
  for (const [gpu, tier] of [['Adreno (TM) 750', 'medium'], ['Adreno (TM) 830', 'medium'], ['Mali-G715-Immortalis MC11', 'medium'], ['Mali-G610', 'medium'], ['Apple GPU', 'medium'], ['Adreno (TM) 618', 'low'], ['Mali-G57', 'low'], ['', 'low']] as const) assert.equal(detectQuality({ gpu, cores: 8, mobile: true }), tier, gpu);
  // 390 by 844 points at three pixels each: no longer one pixel for every nine
  for (const [q, least] of [['low', 1.6], ['medium', 2], ['high', 2.7]] as const) { const r = pixelRatioFor(QUALITY[q], 3, 390, 844); assert.ok(r > least && r <= 3, `${q} ${r.toFixed(2)}`); assert.ok((390 * 844 * r * r) / 1e6 <= QUALITY[q].pixels + 0.01); }
  // and a monitor what it always did
  assert.equal(pixelRatioFor(QUALITY.low, 1, 1920, 1080), 1); assert.equal(pixelRatioFor(QUALITY.medium, 1, 1920, 1080), 1); assert.equal(pixelRatioFor(QUALITY.high, 2, 1920, 1080), 1.5); assert.equal(pixelRatioFor(QUALITY.ultra, 2, 1920, 1080), 2);
});
