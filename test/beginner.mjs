// How does a beginner do? A test pilot that flies flat out at the Star (or the rival
// carrier, or the hoop) and never touches the height slider, with one person and
// bots on each team. 'auto' leaves height to auto height, as on the phone;
// 'none' holds the starting height, like a pilot who never slides up or down.
// Usage: node test/beginner.mjs [auto|none] [matches=8] [peopleOnGreen=1]
import { Game, autoLiftTarget, autoLever } from '../shared/sim.js';
import { ARENA, PHASE, ringX } from '../shared/field.js';
const mode = process.argv[2] || 'auto', N = Number(process.argv[3] || 8), HP = Number(process.argv[4] || 1);
const { W } = ARENA;
let tot = { grabs: 0, carry: 0, goals: 0, time: 0, teamGoals: 0, oppGoals: 0, wrong: 0 };
for (let m = 1; m <= N; m++) {
  let seed = m * 104729;
  const rng = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const g = new Game({ rng, duration: 180 });
  const pids = [];
  for (let i = 0; i < HP; i++) { g.addHuman('h' + i, 'H' + i, 0); pids.push('h' + i); }
  g.fillBots();
  g.startMatch();
  const dt = 1 / 60;
  let t = 0, think = 0;
  const tgt = {};
  while (g.phase !== PHASE.END && t < 400) {
    think -= dt;
    for (const pid of pids) {
      const d = g.byPid(pid), s = g.star;
      const c = s.carrier ? g.byId(s.carrier) : null;
      if (think <= 0 || !tgt[pid]) {
        const rx = ringX(1);
        let tx, ty;
        if (c === d) { const ahead = rx - d.x; tx = ahead > 260 ? rx - 230 : rx + 150; ty = W / 2; }
        else if (!c) { tx = s.x + s.vx * 0.2; ty = s.y + s.vy * 0.2; }
        else if (c.team !== d.team) { tx = c.x; ty = c.y; }
        else { tx = c.x - 120; ty = c.y + (d.y > c.y ? 110 : -110); }
        tgt[pid] = [tx, ty];
      }
      const [tx, ty] = tgt[pid];
      const dx = tx - d.x, dy = ty - d.y, dl = Math.hypot(dx, dy) || 1;
      const want = Math.min(1, dl / 150) * 520;
      let ix = ((dx / dl) * want - d.vx) / 180, iy = ((dy / dl) * want - d.vy) / 180;
      const mm = Math.hypot(ix, iy); if (mm > 1) { ix /= mm; iy /= mm; }
      let iz = 0;
      if (mode === 'auto') {
        const tz = autoLiftTarget({ mine: c === d, loose: c ? null : s.z, rival: c && c.team !== d.team ? c.z : null });
        iz = autoLever(d.z, d.vz, tz);
      }
      g.setInput(pid, ix, iy, iz, null, 0);
    }
    if (think <= 0) think = 0.15;   // beginners react a bit late
    g.step(dt); t += dt;
    const me = new Set(pids.map((p) => g.byPid(p).id));
    for (const e of g.drainEvents()) {
      if (e.e === 'grab' && me.has(e.id) && g.phase === PHASE.PLAY) tot.grabs++;
      if (e.e === 'goal') { if (me.has(e.id)) tot.goals++; if (e.tm === 0) tot.teamGoals++; else tot.oppGoals++; }
    }
    if (g.phase === PHASE.PLAY) { tot.time += dt; if (me.has(g.star.carrier)) tot.carry += dt; }
  }
}
const per = (v) => (v / N).toFixed(1);
console.log(`${mode.padEnd(5)} grabs/match ${per(tot.grabs)} | holds the Star ${(100 * tot.carry / tot.time).toFixed(0)}% of play | own goals scored/match ${per(tot.goals)} | team ${per(tot.teamGoals)} - ${per(tot.oppGoals)} rivals`);
