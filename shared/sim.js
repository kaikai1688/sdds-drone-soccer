// Drone Soccer 5v5: the whole game simulation.
// Pure JavaScript with no Node or browser APIs, so the server runs it for the
// real game and the demo page can run the same code offline.

import {
  FIELD, DRONE_R, BALL_R, TEAM_SIZE, MOUTH_T, MOUTH_B, PHASE,
  F_BOOST, F_STUN, F_BOT, F_READY,
} from './field.js';

const { W, H, GOAL_D, CORNER_R, POST_R } = FIELD;

export const TUNE = {
  acc: 1750,            // thrust from the joystick
  damp: 2.4,            // air drag: how fast a drone settles when you let go
  maxV: 470,            // top speed
  botSpeed: 0.84,       // bots fly a little slower than people
  boostImpulse: 540,
  boostTime: 0.3,
  boostMaxV: 1000,
  boostDamp: 1.1,
  boostCooldown: 1.3,
  ballDamp: 0.42,
  ballMaxV: 1300,
  ballWallE: 0.82,
  ballMass: 0.45,
  hitE: 0.62,
  kickBonus: 420,       // extra push when a boosting drone hits the ball
  droneWallE: 0.35,
  droneDroneE: 0.5,
  stunSpeed: 280,       // closing speed needed for a boost ram to spin someone out
  stunTime: 0.8,
  immuneTime: 1.6,
  goalPause: 2.4,
  kickoffCount: 3,
  afterGoalCount: 2,
  goldenTime: 60,
};

// Kick-off spots for team 0 (team 1 is mirrored). Slot 0 is the keeper.
const FORMATION = [[110, 0], [330, -170], [330, 170], [600, -95], [600, 95]];
// Order in which people take slots: forwards first, keeper last, so bots
// fill the defensive spots when a team is short of people.
const HUMAN_SLOT_ORDER = [3, 4, 1, 2, 0];

export function homePos(team, slot) {
  const [fx, fy] = FORMATION[slot];
  return { x: team === 0 ? fx : W - fx, y: H / 2 + fy };
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const hyp = Math.hypot;

function angLerp(a, b, t) {
  let d = ((b - a + Math.PI) % (2 * Math.PI)) - Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return a + d * t;
}

export function cleanName(raw) {
  let s = String(raw ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim();
  s = Array.from(s).slice(0, 12).join('');
  return s;
}

// Keep a circle's centre inside the field (a rectangle with rounded corners).
// Returns the speed it hit the wall with (0 if no contact).
function rrConstrain(b, r, e) {
  const rc = Math.max(0, CORNER_R - r);
  const minX = r + rc, maxX = W - r - rc, minY = r + rc, maxY = H - r - rc;
  const qx = clamp(b.x, minX, maxX), qy = clamp(b.y, minY, maxY);
  const dx = b.x - qx, dy = b.y - qy;
  const d = hyp(dx, dy);
  if (d <= rc) return 0;
  const nx = dx / d, ny = dy / d;      // outward normal
  b.x = qx + nx * rc;
  b.y = qy + ny * rc;
  const vn = b.vx * nx + b.vy * ny;
  if (vn > 0) {
    b.vx -= (1 + e) * vn * nx;
    b.vy -= (1 + e) * vn * ny;
    return vn;
  }
  return 0;
}

function circleBounce(b, cx, cy, rr, e) {
  const dx = b.x - cx, dy = b.y - cy;
  const d = hyp(dx, dy);
  if (d >= rr || d === 0) return 0;
  const nx = dx / d, ny = dy / d;
  b.x = cx + nx * rr;
  b.y = cy + ny * rr;
  const vn = b.vx * nx + b.vy * ny;
  if (vn < 0) {
    b.vx -= (1 + e) * vn * nx;
    b.vy -= (1 + e) * vn * ny;
    return -vn;
  }
  return 0;
}

const POSTS = [[0, MOUTH_T], [0, MOUTH_B], [W, MOUTH_T], [W, MOUTH_B]];

function ballWalls(b, e) {
  let hit = 0;
  for (const [px, py] of POSTS) hit = Math.max(hit, circleBounce(b, px, py, BALL_R + POST_R, e));
  const inMouth = b.y > MOUTH_T && b.y < MOUTH_B;
  if (inMouth && (b.x < BALL_R || b.x > W - BALL_R)) {
    if (b.x < 0 || b.x > W) {             // inside a goal: side nets
      if (b.y - BALL_R < MOUTH_T) { b.y = MOUTH_T + BALL_R; if (b.vy < 0) b.vy = -b.vy * 0.5; }
      if (b.y + BALL_R > MOUTH_B) { b.y = MOUTH_B - BALL_R; if (b.vy > 0) b.vy = -b.vy * 0.5; }
    }
    if (b.x < -GOAL_D + BALL_R) { b.x = -GOAL_D + BALL_R; if (b.vx < 0) b.vx = -b.vx * 0.3; }
    if (b.x > W + GOAL_D - BALL_R) { b.x = W + GOAL_D - BALL_R; if (b.vx > 0) b.vx = -b.vx * 0.3; }
    return hit;
  }
  return Math.max(hit, rrConstrain(b, BALL_R, e));
}

export class Game {
  constructor(opts = {}) {
    this.rng = opts.rng || Math.random;
    this.drones = [];
    this.nextId = 1;
    this.ball = { x: W / 2, y: H / 2, vx: 0, vy: 0 };
    this.phase = PHASE.LOBBY;
    this.phaseT = 0;
    this.duration = opts.duration || 180;
    this.timeLeft = this.duration;
    this.score = [0, 0];
    this.golden = false;
    this.endAfterGoal = false;
    this.botsOn = opts.bots !== false;
    this.goldenOn = opts.golden !== false;
    this.teamNames = ['GREEN', 'RED'];
    this.paused = false;
    this.time = 0;
    this.frame = 0;
    this.events = [];
    this.lastTouch = null;
    this.teamTouch = [null, null];
    this.lastGoal = null;
    this.result = null;
    this.results = [];
    this.practiceReset = 0;
    this.stillT = 0;
    this.rosterDirty = true;
    this.metaDirty = true;
  }

  // ---------- people and bots ----------

  dronesOf(team) { return this.drones.filter((d) => d.team === team); }
  humansOf(team) { return this.drones.filter((d) => d.team === team && !d.bot); }
  byPid(pid) { return this.drones.find((d) => d.pid === pid); }

  uniqueName(name, except) {
    const base = name || 'Pilot';
    const taken = (n) => this.drones.some((d) => d !== except && !d.bot && d.name.toLowerCase() === n.toLowerCase());
    if (!taken(base)) return base;
    for (let i = 2; i < 99; i++) {
      const n = `${base.slice(0, 10)}${i}`;
      if (!taken(n)) return n;
    }
    return base;
  }

  makeDrone(team, slot, bot) {
    const p = homePos(team, slot);
    return {
      id: this.nextId++, team, slot, bot, pid: null, name: bot ? 'BOT' : '',
      x: p.x, y: p.y, vx: 0, vy: 0, ang: team === 0 ? 0 : Math.PI,
      ix: 0, iy: 0, bseq: 0, wantBoost: false,
      boostT: 0, cd: 0, stunT: 0, immuneT: 0, goals: 0, thinkT: this.rng() * 0.08,
    };
  }

  addHuman(pid, rawName, team) {
    if (team !== 0 && team !== 1) return { ok: false, reason: 'team' };
    const name = cleanName(rawName) || 'Pilot';
    let d = this.byPid(pid);
    if (d) {
      if (d.team === team) {
        d.name = this.uniqueName(name, d);
        this.rosterDirty = true;
        return { ok: true, drone: d };
      }
      if (this.humansOf(team).length >= TEAM_SIZE) return { ok: false, reason: 'full' };
      this.removeHuman(pid);
    }
    if (this.humansOf(team).length >= TEAM_SIZE) return { ok: false, reason: 'full' };

    // Take over a bot if this team has one (forward spots first).
    const bots = this.dronesOf(team).filter((x) => x.bot)
      .sort((a, b) => HUMAN_SLOT_ORDER.indexOf(a.slot) - HUMAN_SLOT_ORDER.indexOf(b.slot));
    if (bots.length) {
      d = bots[0];
      d.bot = false;
      d.pid = pid;
      d.goals = 0;
      d.ix = d.iy = 0;
      d.name = this.uniqueName(name, d);
      this.rosterDirty = true;
      return { ok: true, drone: d };
    }
    const used = new Set(this.dronesOf(team).map((x) => x.slot));
    const slot = HUMAN_SLOT_ORDER.find((s) => !used.has(s));
    if (slot === undefined) return { ok: false, reason: 'full' };
    d = this.makeDrone(team, slot, false);
    d.pid = pid;
    d.name = this.uniqueName(name, d);
    this.drones.push(d);
    this.rosterDirty = true;
    return { ok: true, drone: d };
  }

  removeHuman(pid) {
    const d = this.byPid(pid);
    if (!d) return;
    const live = this.phase === PHASE.COUNTDOWN || this.phase === PHASE.PLAY || this.phase === PHASE.GOAL;
    if (live && this.botsOn) {
      d.bot = true; d.pid = null; d.name = 'BOT'; d.ix = d.iy = 0;
    } else {
      this.drones = this.drones.filter((x) => x !== d);
    }
    this.rosterDirty = true;
  }

  clearHumans() {
    const pids = this.drones.filter((d) => !d.bot && d.pid).map((d) => d.pid);
    this.drones = [];
    this.rosterDirty = true;
    return pids;
  }

  setInput(pid, x, y, b) {
    const d = this.byPid(pid);
    if (!d) return;
    x = Number(x); y = Number(y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const m = hyp(x, y);
    if (m > 1) { x /= m; y /= m; }
    d.ix = x; d.iy = y;
    b = Number(b) | 0;
    if (b > d.bseq) { d.bseq = b; d.wantBoost = true; }
    else if (b < d.bseq - 1000) d.bseq = b; // client restarted its counter
  }

  fillBots() {
    for (const team of [0, 1]) {
      const used = new Set(this.dronesOf(team).map((x) => x.slot));
      for (let s = 0; s < TEAM_SIZE; s++) {
        if (!used.has(s)) this.drones.push(this.makeDrone(team, s, true));
      }
    }
    this.rosterDirty = true;
  }

  removeBots() {
    const n = this.drones.length;
    this.drones = this.drones.filter((d) => !d.bot);
    if (this.drones.length !== n) this.rosterDirty = true;
  }

  // ---------- match flow ----------

  resetPositions() {
    for (const d of this.drones) {
      const p = homePos(d.team, d.slot);
      d.x = p.x; d.y = p.y; d.vx = d.vy = 0;
      d.ang = d.team === 0 ? 0 : Math.PI;
      d.boostT = 0; d.stunT = 0; d.immuneT = 0; d.cd = 0; d.wantBoost = false;
    }
    Object.assign(this.ball, { x: W / 2, y: H / 2, vx: 0, vy: 0 });
    this.lastTouch = null;
    this.teamTouch = [null, null];
  }

  kickoff(count) {
    this.resetPositions();
    this.phase = PHASE.COUNTDOWN;
    this.phaseT = count;
    this.events.push({ e: 'count', n: count });
    this.metaDirty = true;
  }

  startMatch() {
    this.removeBots();
    if (this.botsOn) this.fillBots();
    for (const d of this.drones) d.goals = 0;
    this.score = [0, 0];
    this.golden = false;
    this.endAfterGoal = false;
    this.timeLeft = this.duration;
    this.lastGoal = null;
    this.result = null;
    this.paused = false;
    this.kickoff(TUNE.kickoffCount);
  }

  endMatch() {
    this.phase = PHASE.END;
    this.phaseT = 0;
    const [a, b] = this.score;
    const scorers = this.drones.filter((d) => d.goals > 0)
      .map((d) => ({ n: d.name, tm: d.team, g: d.goals, bot: d.bot }))
      .sort((x, y) => y.g - x.g);
    this.result = {
      names: [...this.teamNames], score: [a, b],
      winner: a > b ? 0 : b > a ? 1 : -1, golden: this.golden, scorers, at: Date.now(),
    };
    this.results.unshift(this.result);
    if (this.results.length > 40) this.results.length = 40;
    this.events.push({ e: 'end', w: this.result.winner });
    this.metaDirty = true;
  }

  toLobby(clearPeople) {
    this.removeBots();
    let kicked = [];
    if (clearPeople) kicked = this.clearHumans();
    this.phase = PHASE.LOBBY;
    this.paused = false;
    this.score = [0, 0];
    this.golden = false;
    this.timeLeft = this.duration;
    this.lastGoal = null;
    this.resetPositions();
    this.metaDirty = true;
    return kicked;
  }

  setPaused(p) {
    if (this.phase === PHASE.LOBBY || this.phase === PHASE.END) p = false;
    this.paused = !!p;
    this.metaDirty = true;
  }

  // ---------- simulation ----------

  step(dt) {
    if (this.paused) return;
    this.time += dt;
    this.frame++;

    if (this.phase === PHASE.COUNTDOWN) {
      const before = Math.ceil(this.phaseT);
      this.phaseT -= dt;
      const after = Math.ceil(this.phaseT);
      if (this.phaseT <= 0) {
        this.phase = PHASE.PLAY;
        this.events.push({ e: 'go' });
        this.metaDirty = true;
      } else if (after !== before) {
        this.events.push({ e: 'count', n: after });
      }
    } else if (this.phase === PHASE.PLAY) {
      this.timeLeft -= dt;
      if (this.timeLeft <= 0) { this.timeLeft = 0; this.timeUp(); }
    } else if (this.phase === PHASE.GOAL) {
      this.phaseT -= dt;
      if (this.phaseT <= 0) {
        if (this.endAfterGoal) this.endMatch();
        else this.kickoff(TUNE.afterGoalCount);
      }
    }

    const frozen = this.phase === PHASE.COUNTDOWN;
    const control = this.phase === PHASE.PLAY || this.phase === PHASE.LOBBY || this.phase === PHASE.END;
    const botsThink = this.phase === PHASE.PLAY || this.phase === PHASE.GOAL;

    for (const d of this.drones) {
      d.cd = Math.max(0, d.cd - dt);
      d.boostT = Math.max(0, d.boostT - dt);
      d.immuneT = Math.max(0, d.immuneT - dt);
      if (d.stunT > 0) {
        d.stunT -= dt;
        if (d.stunT <= 0) { d.stunT = 0; d.immuneT = TUNE.immuneTime; }
      }
      if (frozen) { d.vx = d.vy = 0; d.wantBoost = false; continue; }

      if (d.bot) {
        if (botsThink) {
          d.thinkT -= dt;
          if (d.thinkT <= 0) { d.thinkT = 0.08; this.thinkBot(d); }
        } else {
          this.botIdle(d);
        }
      }
      this.moveDrone(d, dt, control && d.stunT <= 0);
    }

    if (!frozen) {
      const b = this.ball;
      const f = Math.exp(-TUNE.ballDamp * dt);
      b.vx *= f; b.vy *= f;
      const sp = hyp(b.vx, b.vy);
      if (sp > TUNE.ballMaxV) { b.vx *= TUNE.ballMaxV / sp; b.vy *= TUNE.ballMaxV / sp; }
      b.x += b.vx * dt; b.y += b.vy * dt;
    }

    for (let it = 0; it < 2; it++) {
      this.collideDrones();
      this.collideBall();
    }
    for (const d of this.drones) rrConstrain(d, DRONE_R, TUNE.droneWallE);
    const wallHit = ballWalls(this.ball, TUNE.ballWallE);
    if (this.phase === PHASE.PLAY && hyp(this.ball.vx, this.ball.vy) < 15) this.stillT += dt; else this.stillT = 0;
    if (wallHit > 350) this.events.push({ e: 'wall' });

    this.checkGoal(dt);
  }

  moveDrone(d, dt, canControl) {
    const T = TUNE;
    if (canControl) {
      if (d.wantBoost && d.cd <= 0) {
        let dx = d.ix, dy = d.iy;
        let m = hyp(dx, dy);
        if (m < 0.25) {
          const s = hyp(d.vx, d.vy);
          if (s > 40) { dx = d.vx / s; dy = d.vy / s; } else { dx = Math.cos(d.ang); dy = Math.sin(d.ang); }
        } else { dx /= m; dy /= m; }
        d.vx += dx * T.boostImpulse;
        d.vy += dy * T.boostImpulse;
        d.boostT = T.boostTime;
        d.cd = T.boostCooldown;
        this.events.push({ e: 'boost', id: d.id });
      }
      d.vx += d.ix * T.acc * dt;
      d.vy += d.iy * T.acc * dt;
    }
    d.wantBoost = false;
    const damp = d.boostT > 0 ? T.boostDamp : T.damp;
    const f = Math.exp(-damp * dt);
    d.vx *= f; d.vy *= f;
    const maxV = (d.boostT > 0 ? T.boostMaxV : T.maxV) * (d.bot ? T.botSpeed : 1);
    const sp = hyp(d.vx, d.vy);
    if (sp > maxV) {
      const ns = Math.max(maxV, sp - 2400 * dt);
      d.vx *= ns / sp; d.vy *= ns / sp;
    }
    d.x += d.vx * dt;
    d.y += d.vy * dt;
    if (d.stunT > 0) d.ang += 13 * dt;
    else if (sp > 25) d.ang = angLerp(d.ang, Math.atan2(d.vy, d.vx), 1 - Math.exp(-10 * dt));
  }

  collideDrones() {
    const ds = this.drones;
    const min = DRONE_R * 2;
    for (let i = 0; i < ds.length; i++) {
      const a = ds[i];
      for (let j = i + 1; j < ds.length; j++) {
        const b = ds[j];
        const dx = b.x - a.x, dy = b.y - a.y;
        const d2 = dx * dx + dy * dy;
        if (d2 >= min * min || d2 === 0) continue;
        const d = Math.sqrt(d2);
        const nx = dx / d, ny = dy / d;
        const push = (min - d) / 2;
        a.x -= nx * push; a.y -= ny * push;
        b.x += nx * push; b.y += ny * push;
        const closing = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny; // >0: moving together
        if (closing <= 0) continue;
        const jimp = (1 + TUNE.droneDroneE) * closing / 2;
        a.vx -= jimp * nx; a.vy -= jimp * ny;
        b.vx += jimp * nx; b.vy += jimp * ny;
        if (closing > TUNE.stunSpeed) {
          const aRam = a.boostT > 0, bRam = b.boostT > 0;
          if (aRam && !bRam && a.team !== b.team) this.stun(b, a);
          else if (bRam && !aRam && a.team !== b.team) this.stun(a, b);
          else this.events.push({ e: 'bump' });
        } else if (closing > 140) {
          this.events.push({ e: 'bump' });
        }
      }
    }
  }

  stun(victim, by) {
    if (victim.immuneT > 0 || victim.stunT > 0) { this.events.push({ e: 'bump' }); return; }
    victim.stunT = TUNE.stunTime;
    victim.boostT = 0;
    this.events.push({ e: 'stun', id: victim.id, by: by.id });
  }

  collideBall() {
    const b = this.ball;
    const min = DRONE_R + BALL_R;
    const mb = TUNE.ballMass, md = 1;
    for (const d of this.drones) {
      const dx = b.x - d.x, dy = b.y - d.y;
      const d2 = dx * dx + dy * dy;
      if (d2 >= min * min || d2 === 0) continue;
      const dist = Math.sqrt(d2);
      const nx = dx / dist, ny = dy / dist;
      const overlap = min - dist;
      // the light ball moves more than the drone
      const wb = (1 / mb) / (1 / mb + 1 / md);
      b.x += nx * overlap * wb; b.y += ny * overlap * wb;
      d.x -= nx * overlap * (1 - wb); d.y -= ny * overlap * (1 - wb);
      const closing = (d.vx - b.vx) * nx + (d.vy - b.vy) * ny;
      if (closing <= 0) continue;
      const jimp = (1 + TUNE.hitE) * closing / (1 / mb + 1 / md);
      b.vx += (jimp / mb) * nx; b.vy += (jimp / mb) * ny;
      d.vx -= (jimp / md) * nx; d.vy -= (jimp / md) * ny;
      if (d.boostT > 0) {
        b.vx += nx * TUNE.kickBonus; b.vy += ny * TUNE.kickBonus;
        this.events.push({ e: 'kick', p: 2 });
      } else if (closing > 220) {
        this.events.push({ e: 'kick', p: 1 });
      }
      if (this.phase === PHASE.PLAY) {
        this.lastTouch = { id: d.id, team: d.team };
        this.teamTouch[d.team] = { id: d.id, t: this.time };
      }
    }
  }

  checkGoal(dt) {
    const b = this.ball;
    let side = -1;
    if (b.x < -BALL_R) side = 0;            // ball in the LEFT goal: team 1 scores
    else if (b.x > W + BALL_R) side = 1;    // ball in the RIGHT goal: team 0 scores
    if (this.phase === PHASE.PLAY && side >= 0) {
      const team = side === 0 ? 1 : 0;
      this.score[team]++;
      // Credit the last attacker who touched it (a keeper deflection still counts
      // for the shooter); only call it an own goal if no attacker was involved.
      const att = this.teamTouch[team];
      let toucher = null, own = false;
      if (att && this.time - att.t < 6) toucher = this.drones.find((x) => x.id === att.id) || null;
      if (!toucher && this.lastTouch) {
        toucher = this.drones.find((x) => x.id === this.lastTouch.id) || null;
        own = !!toucher && toucher.team !== team;
      }
      if (toucher && !own) toucher.goals++;
      this.lastGoal = { tm: team, n: toucher ? toucher.name : '', own, id: toucher ? toucher.id : 0 };
      this.events.push({ e: 'goal', tm: team, n: this.lastGoal.n, own, id: this.lastGoal.id });
      this.phase = PHASE.GOAL;
      this.phaseT = TUNE.goalPause;
      if (this.golden) this.endAfterGoal = true;
      this.metaDirty = true;
      return;
    }
    if ((this.phase === PHASE.LOBBY || this.phase === PHASE.END)) {
      if (side >= 0 && this.practiceReset <= 0) {
        this.practiceReset = 1.0;
        this.events.push({ e: 'practice', side });
      }
      if (this.practiceReset > 0) {
        this.practiceReset -= dt;
        if (this.practiceReset <= 0) Object.assign(b, { x: W / 2, y: H / 2, vx: 0, vy: 0 });
      }
    }
  }

  timeUp() {
    if (this.score[0] === this.score[1] && this.goldenOn && !this.golden) {
      this.golden = true;
      this.timeLeft = TUNE.goldenTime;
      this.events.push({ e: 'golden' });
      this.kickoff(TUNE.afterGoalCount);
    } else {
      this.endMatch();
    }
  }

  // ---------- bots ----------

  botIdle(d) {
    const p = homePos(d.team, d.slot);
    this.steer(d, p.x, p.y, 0.6);
  }

  steer(d, tx, ty, speedScale = 1) {
    tx = clamp(tx, DRONE_R + 4, W - DRONE_R - 4);
    ty = clamp(ty, DRONE_R + 4, H - DRONE_R - 4);
    const dx = tx - d.x, dy = ty - d.y;
    const dl = hyp(dx, dy);
    const maxV = TUNE.maxV * TUNE.botSpeed * speedScale;
    const want = Math.min(1, dl / 140) * maxV;
    const wx = dl > 1 ? (dx / dl) * want : 0, wy = dl > 1 ? (dy / dl) * want : 0;
    let ix = (wx - d.vx) / (maxV * 0.35), iy = (wy - d.vy) / (maxV * 0.35);
    const m = hyp(ix, iy);
    if (m > 1) { ix /= m; iy /= m; }
    d.ix = ix; d.iy = iy;
  }

  thinkBot(d) {
    const b = this.ball;
    const dir = d.team === 0 ? 1 : -1;
    const ownX = d.team === 0 ? 0 : W, oppX = d.team === 0 ? W : 0;
    const lead = 0.15 + this.rng() * 0.12;
    const bx = clamp(b.x + b.vx * lead, 0, W), by = clamp(b.y + b.vy * lead, 0, H);
    const mates = this.dronesOf(d.team);
    const distB = (o) => hyp(o.x - b.x, o.y - b.y);
    // Bots only count on other bots: a person may be standing still or looking away.
    const bots = mates.filter((o) => o.bot);
    let closest = bots[0];
    for (const o of bots) if (distB(o) < distB(closest)) closest = o;
    // ...but they leave the ball to a person who is right on it and moving
    const personOnBall = mates.some((o) => !o.bot && distB(o) < 110 && hyp(o.vx, o.vy) > 40);
    const firstOf = (slots) => {
      let f = null;
      for (const o of bots) if (slots.includes(o.slot) && (!f || distB(o) < distB(f))) f = o;
      return f;
    };

    let tx = d.x, ty = d.y, boost = false;
    const chase = () => {
      const gx = oppX - bx, gy = H / 2 - by;
      const gl = hyp(gx, gy) || 1;
      const ux = gx / gl, uy = gy / gl;       // from ball towards the goal we attack
      const px = -uy, py = ux;                // sideways
      const reach = BALL_R + DRONE_R + 6;
      const rx = d.x - bx, ry = d.y - by;
      const along = rx * ux + ry * uy;        // > 0: drone is on the wrong side of the ball
      const side = rx * px + ry * py;
      const s = side >= 0 ? 1 : -1;
      const behX = bx - ux * (reach + 30), behY = by - uy * (reach + 30);
      const pinned = behX < DRONE_R + 6 || behX > W - DRONE_R - 6 || behY < DRONE_R + 6 || behY > H - DRONE_R - 6;
      if (pinned || this.stillT > 1.5) {
        // ball stuck against a wall: just charge it to get play moving
        const dd = distB(d) || 1;
        tx = b.x + ((b.x - d.x) / dd) * 50; ty = b.y + ((b.y - d.y) / dd) * 50;
        if (dd < 150 && d.cd <= 0 && this.rng() < 0.15) boost = true;
        return;
      }
      if (along > -reach * 0.6) {
        if (Math.abs(side) < reach + 18) {
          // step sideways first so we don't knock the ball towards our own goal
          tx = bx + px * s * (reach + 45) - ux * 10;
          ty = by + py * s * (reach + 45) - uy * 10;
        } else {
          tx = bx - ux * (reach + 30) + px * s * (reach * 0.6);
          ty = by - uy * (reach + 30) + py * s * (reach * 0.6);
        }
      } else {
        tx = bx + ux * 60; ty = by + uy * 60;
        const dd = distB(d) || 1;
        const ax = (b.x - d.x) / dd, ay = (b.y - d.y) / dd;
        if (dd < 160 && ax * ux + ay * uy > 0.88 && d.cd <= 0 && this.rng() < 0.3) boost = true;
      }
    };

    const onIt = closest === d && !personOnBall;
    if (this.stillT > 1.2 && closest === d) {
      chase();
    } else if (d.slot === 0) {
      const nearOwn = Math.abs(b.x - ownX) < 300 && Math.abs(b.y - H / 2) < 280;
      d.keepY = (d.keepY ?? H / 2) + (by - (d.keepY ?? H / 2)) * 0.35;   // keepers react a bit late
      if (nearOwn && (onIt || Math.abs(b.x - ownX) < 150)) chase();
      else { tx = ownX + dir * 70; ty = clamp(d.keepY, MOUTH_T + 30, MOUTH_B - 30); }
    } else if (d.slot <= 2) {
      const ballOwnHalf = dir * (b.x - W / 2) < 0;
      if ((ballOwnHalf && firstOf([1, 2]) === d && !personOnBall) || onIt) chase();
      else {
        const k = 0.48;
        tx = ownX + (bx - ownX) * k;
        ty = H / 2 + (by - H / 2) * k + (d.slot === 1 ? -95 : 95);
      }
    } else {
      if ((firstOf([3, 4]) === d && !personOnBall) || onIt) chase();
      else { tx = bx - dir * 230; ty = by + (by > H / 2 ? -170 : 170); }
    }
    this.steer(d, tx, ty);
    if (boost) d.wantBoost = true;
  }

  // ---------- what goes over the network ----------

  snapshot(serverMs) {
    const b = this.ball;
    const d = this.drones.map((o) => [
      o.id, Math.round(o.x), Math.round(o.y), Math.round(o.ang * 100) / 100,
      (o.boostT > 0 ? F_BOOST : 0) | (o.stunT > 0 ? F_STUN : 0) | (o.bot ? F_BOT : 0) | (o.cd <= 0 ? F_READY : 0),
    ]);
    return {
      t: 's', k: serverMs, p: this.phase, pz: this.paused ? 1 : 0,
      c: Math.ceil(this.phaseT), tl: Math.ceil(this.timeLeft), sc: this.score, gg: this.golden ? 1 : 0,
      b: [Math.round(b.x), Math.round(b.y)], d,
    };
  }

  roster() {
    return {
      t: 'r',
      d: this.drones.map((o) => ({ id: o.id, n: o.name, tm: o.team, s: o.slot, bot: o.bot ? 1 : 0 })),
    };
  }

  meta() {
    return {
      t: 'm', p: this.phase, pz: this.paused ? 1 : 0, names: this.teamNames, dur: this.duration,
      bots: this.botsOn ? 1 : 0, gold: this.goldenOn ? 1 : 0, sc: this.score, gg: this.golden ? 1 : 0,
      lastGoal: this.lastGoal, result: this.result, results: this.results.slice(0, 12),
      table: standings(this.results),
    };
  }

  drainEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }
}

// League table from finished matches, grouped by team name. 3 points a win.
export function standings(results) {
  const rows = new Map();
  const row = (name) => {
    const key = name.trim().toLowerCase();
    if (!rows.has(key)) rows.set(key, { n: name.trim(), p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0 });
    return rows.get(key);
  };
  for (const r of results) {
    const [a, b] = r.score;
    const A = row(r.names[0]), B = row(r.names[1]);
    A.p++; B.p++;
    A.gf += a; A.ga += b; B.gf += b; B.ga += a;
    if (a > b) { A.w++; B.l++; A.pts += 3; }
    else if (b > a) { B.w++; A.l++; B.pts += 3; }
    else { A.d++; B.d++; A.pts++; B.pts++; }
  }
  return [...rows.values()].sort((x, y) => y.pts - x.pts || (y.gf - y.ga) - (x.gf - x.ga) || y.gf - x.gf);
}
