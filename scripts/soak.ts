// Plays whole matches without a screen and prints what kind of cricket comes out.
//   node --import tsx scripts/soak.ts [format=t20] [matches=2] [seed=1] [pitch=true] [quick=1]
//   human=arcade|authentic [sigma=0.045]   the first side is batted by a made-up player who presses keys with that timing error (s)
import { performance } from 'node:perf_hooks';
import { MatchController } from '../src/gameplay/match-controller.ts';
import type { MatchSettings } from '../src/gameplay/match-controller.ts';
import { oversText } from '../src/physics/cricket-rules.ts';

const arg = Object.fromEntries(process.argv.slice(2).map((a) => a.split('='))) as Record<string, string>;
const format = (arg.format ?? 't20') as MatchSettings['format'], matches = Number(arg.matches ?? 2), seed0 = Number(arg.seed ?? 1), quick = arg.quick !== '0', verbose = arg.v === '1';
const sum = { runs: 0, wickets: 0, balls: 0, innings: 0, fours: 0, sixes: 0, dots: 0, wides: 0, noballs: 0, byes: 0, ones: 0, twos: 0, threes: 0 };
const strokes: Record<string, { n: number; clean: number; out: number; runs: number; six: number; miss: number }> = {};
const how: Record<string, number> = {}, ev: Record<string, number> = {}, shots: Record<string, number> = {};
let longest = 0, steps = 0;
const started = performance.now();
for (let k = 0; k < matches; k++) {
  const m = new MatchController({ format, humans: [Boolean(arg.human), false], ...(arg.human ? { assist: arg.human as MatchSettings['assist'] } : {}), seed: seed0 + k * 17, pitch: (arg.pitch ?? 'true') as MatchSettings['pitch'], tod: (arg.tod ?? 'midday') as MatchSettings['tod'], teams: k % 2 ? ['glaciers', 'tui'] : ['kea', 'falcons'] });
  m.quick = quick; m.start();
  let guard = 0, balls = 0, since = 0;
  const sigma = Number(arg.sigma ?? 0.045), any = (): number => Math.random(), bell = (): number => Math.sqrt(-2 * Math.log(1 - any())) * Math.cos(6.2832 * any());
  let press = Infinity, asked: 'ground' | 'loft' | 'defend' | null = null;
  while (m.phase !== 'result' && guard++ < 9e6) {
    if (arg.human && m.humanBats) {
      if (m.phase !== 'flight') { press = Infinity; asked = null; }
      else if (press === Infinity) {
        const hit = m.path.timeAtX(1.5), u = any();
        m.aim = [-70, -35, -10, 15, 40, 62, 90][Math.floor(any() * 7)] + bell() * 10;
        asked = u < 0.14 ? 'loft' : u < 0.3 ? 'defend' : 'ground';
        press = hit - 0.21 + bell() * sigma * m.timeScale;
      } else if (asked && m.now >= press) { m.swing(asked, asked === 'ground' && any() < 0.35 ? 0.3 : 0.92); asked = null; }
    }
    m.step(1 / 60 * (arg.human && m.humanBats && m.phase === 'flight' ? 0.5 : 1)); steps++; since++;
    for (const e of m.take()) {
      ev[e.type] = (ev[e.type] ?? 0) + 1;
      if (e.type === 'scored') {
        balls++; longest = Math.max(longest, since / 60); since = 0;
        if (e.legal) sum.balls++; if (e.symbol === '4') sum.fours++; if (e.symbol === '6') sum.sixes++;
        if (e.symbol === '1') sum.ones++; if (e.symbol === '2') sum.twos++; if (e.symbol === '3') sum.threes++; if (e.total === 0 && e.legal) sum.dots++;
        const d = m.decision;
        if (d) { const k2 = d.kind !== 'stroke' ? d.kind : d.stroke!.kind === 'defence' || d.stroke!.kind === 'backdefence' ? 'defend' : d.stroke!.loft > 0.4 ? 'loft' : d.stroke!.power < 0.35 ? 'push' : 'strike', q = strokes[k2] ??= { n: 0, clean: 0, out: 0, runs: 0, six: 0, miss: 0 }; q.n++; if (d.clean) q.clean++; if (e.symbol.includes('W')) q.out++; q.runs += e.total; if (e.symbol === '6') q.six++; if (!m.ball.hitBat) q.miss++; }
        if (verbose && m.last) console.log(oversText(m.match.innings.at(-1)!.balls).padEnd(6), m.last.symbol.padEnd(4), m.last.label.padEnd(16), m.last.kmh.toFixed(0), (m.last.shot?.name ?? '').padEnd(20), (m.last.grade ?? '').padEnd(8), m.last.timing.toFixed(0), m.last.text);
        for (const p of [...m.men, ...m.bats, ...m.umpires]) if (![p.x, p.y, p.hd, p.v].every(Number.isFinite)) throw new Error(`NaN in a ${p.role}`);
        if (![m.ball.x, m.ball.y, m.ball.z].every(Number.isFinite)) throw new Error('NaN in the ball');
      }
      if (e.type === 'wicket') how[e.kind] = (how[e.kind] ?? 0) + 1;
      if (e.type === 'bat') shots[e.shot.name] = (shots[e.shot.name] ?? 0) + 1;
      if (e.type === 'release' && e.noBall) sum.noballs++;
    }
    if (since > 60 * 120) throw new Error(`stuck in ${m.phase} after ${balls} balls; play=${JSON.stringify(m.play && { dead: m.play.dead, holder: !!m.play.holder, running: m.play.running, clock: m.clock })}`);
  }
  for (const i of m.match.innings) { sum.innings++; sum.runs += i.runs; sum.wickets += i.wickets; sum.wides += i.extras.wides; sum.byes += i.extras.byes + i.extras.legbyes; console.log(`  ${m.teams[i.side].name.padEnd(20)} ${i.runs}/${i.wickets} (${oversText(i.balls)})  rate ${(i.runs / (i.balls / 6)).toFixed(2)}`); }
  console.log(`${k + 1}. ${m.match.result}`);
}
const p = (n: number, d: number): string => ((n / Math.max(1, d)) * 100).toFixed(1) + '%', secs = (performance.now() - started) / 1000;
console.log(`\n${sum.innings} innings, ${sum.balls} balls: ${(sum.runs / sum.innings).toFixed(0)} for ${(sum.wickets / sum.innings).toFixed(1)}, ${(sum.runs / sum.balls * 6).toFixed(2)} an over, ${(sum.runs / Math.max(1, sum.wickets)).toFixed(1)} a wicket`);
console.log(`dots ${p(sum.dots, sum.balls)} ones ${p(sum.ones, sum.balls)} twos ${p(sum.twos, sum.balls)} threes ${p(sum.threes, sum.balls)} fours ${p(sum.fours, sum.balls)} sixes ${p(sum.sixes, sum.balls)} wides ${p(sum.wides, sum.balls)} no-balls ${p(sum.noballs, sum.balls)} byes ${p(sum.byes, sum.balls)}`);
for (const [k, q] of Object.entries(strokes)) console.log(`${k.padEnd(8)} ${p(q.n, sum.balls).padStart(6)} of balls, clean ${p(q.clean, q.n)}, missed ${p(q.miss, q.n)}, ${(q.runs / q.n).toFixed(2)} runs, six ${p(q.six, q.n)}, out ${p(q.out, q.n)}`);
console.log('out:', how); console.log('events:', ev); console.log('shots:', shots);
console.log(`${secs.toFixed(1)} s for ${sum.balls} balls (${((secs / sum.balls) * 1000).toFixed(1)} ms a ball); longest wait for a ball ${longest.toFixed(1)} s of play`);
