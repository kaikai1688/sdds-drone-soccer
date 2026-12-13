import { Game, TUNE } from '../shared/sim.js';
import { FIELD, PHASE, BALL_R } from '../shared/field.js';
let seed = Number(process.argv[2] || 1);
const rng = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const g = new Game({ rng, duration: 180 });
const idle = Number(process.argv[3] || 0);   // people who join and never move
for (let i = 0; i < idle; i++) { g.addHuman('a' + i, 'A' + i, 0); g.addHuman('b' + i, 'B' + i, 1); }
g.startMatch();
const dt = 1/60; let t = 0, goals = [], stuns = 0, kicks = 0, maxBall = 0, stuckT = 0, maxStuck = 0, events = {};
while (g.phase !== PHASE.END && t < 600) {
  g.step(dt); t += dt;
  for (const e of g.drainEvents()) { events[e.e] = (events[e.e]||0)+1; if (e.e==='goal') goals.push([+(t).toFixed(1), e.tm, e.n, e.own]); }
  const b = g.ball;
  for (const v of [b.x,b.y,b.vx,b.vy]) if (!Number.isFinite(v)) { console.log('NaN ball', t); process.exit(1); }
  for (const d of g.drones) if (!Number.isFinite(d.x+d.y+d.vx+d.vy)) { console.log('NaN drone', t); process.exit(1); }
  if (b.x < -FIELD.GOAL_D || b.x > FIELD.W + FIELD.GOAL_D || b.y < 0 || b.y > FIELD.H) { console.log('ball escaped', t, b); process.exit(1); }
  for (const d of g.drones) if (d.x < 0 || d.x > FIELD.W || d.y < 0 || d.y > FIELD.H) { console.log('drone escaped', t, d.x, d.y); process.exit(1); }
  const sp = Math.hypot(b.vx,b.vy); maxBall = Math.max(maxBall, sp);
  if (g.phase === PHASE.PLAY && sp < 8) { stuckT += dt; maxStuck = Math.max(maxStuck, stuckT); } else stuckT = 0;
}
console.log('seed', process.argv[2]||1, 'real time', t.toFixed(1)+'s', 'score', g.score, 'golden', g.golden, 'maxStillBall', maxStuck.toFixed(1)+'s');
console.log('events', JSON.stringify(events));
console.log('goals', JSON.stringify(goals));
