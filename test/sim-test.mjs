// Plays bots-only matches as fast as possible and checks the game stays sane.
// Usage: node test/sim-test.mjs [seeds=6] [idlePeoplePerTeam=0]
import { Game } from '../shared/sim.js';
import { ARENA, PHASE, DRONE_R, STAR_R } from '../shared/field.js';

const seeds = Number(process.argv[2] || 6);
const idle = Number(process.argv[3] || 0);   // people who join and never move
let failed = false;
const totals = { goals: 0, matches: 0 };

for (let seed0 = 1; seed0 <= seeds; seed0++) {
  let seed = seed0 * 7919;
  const rng = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const g = new Game({ rng, duration: 180 });
  for (let i = 0; i < idle; i++) { g.addHuman('a' + i, 'A' + i, 0); g.addHuman('b' + i, 'B' + i, 1); }
  g.startMatch();
  const dt = 1 / 60;
  let t = 0, looseT = 0, maxLoose = 0, carried = 0;
  const goals = [], events = {};
  const t0 = performance.now();
  const fail = (msg, extra) => { console.log(`seed ${seed0} FAIL at ${t.toFixed(2)}s: ${msg}`, extra || ''); failed = true; };
  while (g.phase !== PHASE.END && t < 600) {
    g.step(dt); t += dt;
    for (const e of g.drainEvents()) {
      events[e.e] = (events[e.e] || 0) + 1;
      if (e.e === 'goal') goals.push([+t.toFixed(1), e.tm, e.n]);
    }
    const s = g.star;
    for (const v of [s.x, s.y, s.z, s.vx, s.vy, s.vz]) if (!Number.isFinite(v)) { fail('NaN star'); break; }
    if (s.x < 0 || s.x > ARENA.L || s.y < 0 || s.y > ARENA.W || s.z < STAR_R - 1 || s.z > ARENA.H + 60) fail('star escaped', s);
    for (const d of g.drones) {
      if (!Number.isFinite(d.x + d.y + d.z + d.vx + d.vy + d.vz + d.yaw)) { fail('NaN drone'); break; }
      if (d.x < DRONE_R - 1 || d.x > ARENA.L - DRONE_R + 1 || d.y < DRONE_R - 1 || d.y > ARENA.W - DRONE_R + 1 ||
          d.z < DRONE_R - 1 || d.z > ARENA.H - DRONE_R + 1) { fail('drone escaped', [d.x, d.y, d.z]); break; }
    }
    if (failed) break;
    if (g.phase === PHASE.PLAY) {
      if (s.carrier) { carried += dt; looseT = 0; } else { looseT += dt; maxLoose = Math.max(maxLoose, looseT); }
    } else looseT = 0;
  }
  const ms = performance.now() - t0;
  totals.goals += goals.length; totals.matches++;
  console.log(`seed ${seed0}: ${t.toFixed(0)}s of play in ${ms.toFixed(0)}ms (${(ms / (t * 60) * 1000).toFixed(1)}µs/step) ` +
    `score ${g.score.join('-')}${g.golden ? ' (golden)' : ''} | Star carried ${(100 * carried / Math.max(1, t)).toFixed(0)}% ` +
    `| longest loose ${maxLoose.toFixed(1)}s`);
  console.log('   events', JSON.stringify(events));
  if (goals.length) console.log('   goals', JSON.stringify(goals));
  if (failed) break;
}
console.log(failed ? 'FAILED' : `OK: ${totals.matches} matches, ${(totals.goals / totals.matches).toFixed(1)} goals per match`);
process.exit(failed ? 1 : 0);
