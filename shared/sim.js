// Drone Soccer 5v5 (3D): the whole game simulation.
// Pure JavaScript with no Node or browser APIs, so the server runs it for the
// real game, every phone runs flyDrone() to move its own drone without delay,
// and the demo page runs all of it offline.
//
// The rules follow real drone soccer: drones in round cages, a hoop hanging in
// the air at each end, and a striker who scores by flying through the other
// team's hoop. Here the striker is whoever carries the Star.

import {
  ARENA, DRONE_R, STAR_R, TEAM_SIZE, RING, HOLE_R, ringX, PHASE,
  F_BOOST, F_CRASH, F_BOT, F_READY, F_STAR, F_CREASE, F_SHIELD,
} from './field.js';

const { L, W, H, CORNER_R } = ARENA;
const POLE_R = 7;
const POLE_TOP = RING.Z - RING.R - RING.TUBE;   // each hoop stands on a pole
const STAR_HOME = { x: L / 2, y: W / 2, z: 300 };

export const TUNE = {
  acc: 2300,            // sideways/forward thrust at full stick
  damp: 3.0,            // air drag: how fast a drone settles when you let go
  maxV: 520,            // top speed
  climbAcc: 2000,       // up/down thrust at full lever
  climbDamp: 1.6,
  holdDamp: 7,          // altitude hold: let go of the lever and it hovers
  maxVz: 340,
  botSpeed: 0.86,       // bots fly a little slower than people
  starSpeed: 0.85,      // so does whoever carries the Star
  boostImpulse: 560,
  boostTime: 0.32,
  boostMaxV: 1080,
  boostDamp: 1.0,
  boostCooldown: 1.2,
  wallE: 0.35,
  droneE: 0.55,
  crashSpeed: 290,      // closing speed a BOOST ram needs to crash a rival
  fumbleSpeed: 240,     // a rival flying into the striker this fast knocks the Star loose
  gripTime: 1.0,        // a new striker can't be crashed or bumped off the Star for a moment
  crashTime: 1.15,      // motors off, falls, then reboots
  shieldTime: 1.5,      // can't be crashed again straight after a reboot
  gravity: 1500,
  wash: 900,            // downwash: hover right above a rival to push it down
  starDamp: 1.8,
  starHold: 12,         // the Star slips away if you carry it this long without scoring
  // help for people (bots don't get it): a taller catch zone, a pull on a loose
  // Star that's near you, and bot teammates hand the Star over when you fly close
  catchXY: 72,          // how close the Star must be, sideways (bots: 58)
  catchZ: 100,          // ...and up or down (bots: 58)
  magnetXY: 190,        // a loose Star this close gets pulled towards you
  magnetZ: 150,
  magnet: 1500,
  passR: 100,           // a bot carrying the Star passes it to a person this close
  creaseR: 170,         // goal zone around each hoop
  creaseTime: 3,        // seconds a defender may stay inside its own goal zone
  goalPause: 2.6,
  kickoffCount: 3,
  afterGoalCount: 2,
  goldenTime: 60,
};

// Kick-off spots for team 0 [x, y offset, height]; team 1 is mirrored. Slot 0 is the keeper.
const FORMATION = [[420, 0, RING.Z], [480, -215, 190], [480, 215, 340], [660, -120, 250], [660, 120, 310]];
// Order in which people take slots: forwards first, keeper last, so bots
// fill the defensive spots when a team is short of people.
const HUMAN_SLOT_ORDER = [3, 4, 1, 2, 0];

export function homePos(team, slot) {
  const [fx, fy, fz] = FORMATION[slot];
  return team === 0 ? { x: fx, y: W / 2 + fy, z: fz } : { x: L - fx, y: W / 2 - fy, z: fz };
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const hyp = Math.hypot;
export function normAng(a) {
  a = (a + Math.PI) % (2 * Math.PI);
  if (a < 0) a += 2 * Math.PI;
  return a - Math.PI;
}
const angLerp = (a, b, t) => normAng(a + normAng(b - a) * t);

export function cleanName(raw) {
  let s = String(raw ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim();
  s = Array.from(s).slice(0, 12).join('');
  return s;
}

// ---------- the arena: nets, floor, ceiling, hoops and their stands ----------

// Reflect velocity off a surface whose normal (nx, ny, nz) points towards the body.
function bounce(b, nx, ny, nz, e) {
  const vn = b.vx * nx + b.vy * ny + b.vz * nz;
  if (vn >= 0) return 0;
  b.vx -= (1 + e) * vn * nx; b.vy -= (1 + e) * vn * ny; b.vz -= (1 + e) * vn * nz;
  return -vn;
}

function arenaHit(b, r, e) {
  let hit = 0;
  const rc = CORNER_R - r;     // corners are rounded in plan view
  const qx = clamp(b.x, r + rc, L - r - rc), qy = clamp(b.y, r + rc, W - r - rc);
  const dx = b.x - qx, dy = b.y - qy, d = hyp(dx, dy);
  if (d > rc) {
    const nx = -dx / d, ny = -dy / d;
    b.x = qx - nx * rc; b.y = qy - ny * rc;
    hit = bounce(b, nx, ny, 0, e);
  }
  if (b.z < r) { b.z = r; hit = Math.max(hit, bounce(b, 0, 0, 1, e)); }
  else if (b.z > H - r) { b.z = H - r; hit = Math.max(hit, bounce(b, 0, 0, -1, e)); }
  return hit;
}

function hoopHit(b, r, side, e) {
  const dx = b.x - ringX(side);
  if (Math.abs(dx) >= r + RING.TUBE) return 0;
  const dy = b.y - W / 2, dz = b.z - RING.Z;
  let rho = hyp(dy, dz), uy = 0, uz = 1;
  if (rho > 1e-6) { uy = dy / rho; uz = dz / rho; } else rho = 0;
  const pr = rho - RING.R;                 // offset from the tube's centre line
  const dist = hyp(dx, pr), min = r + RING.TUBE;
  if (dist >= min || dist < 1e-6) return 0;
  const nx = dx / dist, nr = pr / dist, push = min - dist;
  b.x += nx * push; b.y += uy * nr * push; b.z += uz * nr * push;
  return bounce(b, nx, uy * nr, uz * nr, e);
}

function poleHit(b, r, side, e) {
  const dx = b.x - ringX(side), dy = b.y - W / 2, dz = b.z - clamp(b.z, 0, POLE_TOP);
  const d = hyp(dx, dy, dz), min = r + POLE_R;
  if (d >= min || d < 1e-6) return 0;
  const nx = dx / d, ny = dy / d, nz = dz / d;
  b.x += nx * (min - d); b.y += ny * (min - d); b.z += nz * (min - d);
  return bounce(b, nx, ny, nz, e);
}

// Keep a sphere inside the arena and out of the hoops. Returns the impact speed.
export function staticHit(b, r, e) {
  let hit = arenaHit(b, r, e);
  for (const side of [0, 1]) {
    hit = Math.max(hit, hoopHit(b, r, side, e), poleHit(b, r, side, e));
  }
  return hit;
}

// ---------- flying one drone ----------

// Near the target hoop, nudge the striker's line so it threads the hoop.
function assistHoop(d, dt) {
  const dir = d.team === 0 ? 1 : -1;
  const ahead = (ringX(1 - d.team) - d.x) * dir;
  const vin = d.vx * dir;
  if (ahead <= 0 || ahead > 480 || vin < 80) return;
  const dy = d.y - W / 2, dz = d.z - RING.Z;
  if (hyp(dy, dz) > 240) return;
  const t = Math.max(0.15, ahead / vin);   // time until we reach the hoop
  const k = 1 - Math.exp(-3.2 * dt);
  d.vy += (clamp(-dy / t, -400, 400) - d.vy) * k;
  d.vz += (clamp(-dz / t, -400, 400) - d.vz) * k;
}

// Auto height for people: while your thumb is off the up/down slider the phone
// flies the drone to the height that matters right now. The Star's height when
// it's loose, the rival carrier's height so you can ram them, the hoop's height
// when you carry the Star or your team has it.
// o: { mine: you carry it, loose: the loose Star's height, rival: the rival carrier's height }
export function autoLiftTarget(o) {
  if (o.mine) return RING.Z;
  if (typeof o.loose === 'number') return clamp(o.loose, 90, H - 90);
  if (typeof o.rival === 'number') return clamp(o.rival, 70, H - 70);
  return RING.Z;
}
// the up/down lever that gets there smoothly (the same steering the bots use)
export function autoLever(z, vz, tz) {
  if (Math.abs(tz - z) < 5 && Math.abs(vz) < 25) return 0;
  return clamp((tz - z) / 90 - vz / 380, -1, 1);
}

// A defender may only stay in its own goal zone for a few seconds.
function creaseRule(d, dt) {
  const dir = d.team === 0 ? 1 : -1;
  const dx = d.x - ringX(d.team), dy = d.y - W / 2, dz = d.z - RING.Z;
  const dist = hyp(dx, dy, dz);
  d.inCrease = dist < TUNE.creaseR;
  if (!d.inCrease) { d.creaseT = Math.max(0, d.creaseT - dt * 2); return; }
  d.creaseT += dt;
  if (d.creaseT <= TUNE.creaseTime) return;
  // push out towards the field
  let ux = dist > 1 ? dx / dist + dir * 0.7 : dir, uy = dist > 1 ? dy / dist : 0, uz = dist > 1 ? dz / dist : 0;
  const ul = hyp(ux, uy, uz) || 1;
  ux /= ul; uy /= ul; uz /= ul;
  const vu = d.vx * ux + d.vy * uy + d.vz * uz;
  if (vu < 0) { d.vx -= vu * ux; d.vy -= vu * uy; d.vz -= vu * uz; }
  const a = 2600 * dt;
  d.vx += ux * a; d.vy += uy * a; d.vz += uz * a;
}

// One physics step for one drone: thrust from its controls, drag, BOOST, crash
// and collisions with the arena. Shared by the server and by each phone, which
// runs it for its own drone so the controls react instantly.
// o: { control: may the pilot fly now, carrying: has the Star, crease: goal-zone rule on }
export function flyDrone(d, dt, o) {
  const T = TUNE;
  d.cd = Math.max(0, d.cd - dt);
  d.boostT = Math.max(0, d.boostT - dt);
  d.immuneT = Math.max(0, d.immuneT - dt);
  d.grabCd = Math.max(0, d.grabCd - dt);
  d.px = d.x;
  let boosted = false;
  if (d.crashT > 0) {
    // motors off: fall, tumble, bounce on the floor, then reboot
    d.crashT -= dt;
    d.vz -= T.gravity * dt;
    const f = Math.exp(-0.7 * dt);
    d.vx *= f; d.vy *= f;
    if (d.z <= DRONE_R + 1) { const g = Math.exp(-5 * dt); d.vx *= g; d.vy *= g; }
    d.yaw = normAng(d.yaw + 11 * dt);
    d.lx *= 0.9; d.ly *= 0.9;
    d.wantBoost = false;
    if (d.crashT <= 0) { d.crashT = 0; d.immuneT = T.shieldTime; d.vz = Math.max(d.vz, 160); }
  } else {
    const c = o.control;
    const ix = c ? d.ix : 0, iy = c ? d.iy : 0, iz = c ? d.iz : 0;
    if (c && d.wantBoost && d.cd <= 0 && !o.carrying) {     // the Star is heavy: no BOOST while carrying it
      let bx = ix, by = iy, bz = iz * 0.7;
      const m = hyp(bx, by, bz);
      if (m < 0.25) {
        // no stick: dash the way you are flying, or the way you face
        const s = hyp(d.vx, d.vy);
        if (s > 40) { bx = d.vx / s; by = d.vy / s; } else { bx = Math.cos(d.yaw); by = Math.sin(d.yaw); }
        bz = 0;
      } else { bx /= m; by /= m; bz /= m; }
      d.vx += bx * T.boostImpulse; d.vy += by * T.boostImpulse; d.vz += bz * T.boostImpulse * 0.7;
      d.boostT = T.boostTime;
      d.cd = T.boostCooldown;
      boosted = true;
    }
    d.wantBoost = false;
    d.vx += ix * T.acc * dt;
    d.vy += iy * T.acc * dt;
    const hd = Math.exp(-(d.boostT > 0 ? T.boostDamp : T.damp) * dt);
    d.vx *= hd; d.vy *= hd;
    if (Math.abs(iz) > 0.06) {
      d.vz += iz * T.climbAcc * dt;
      d.vz *= Math.exp(-T.climbDamp * dt);
    } else {
      d.vz *= Math.exp(-(d.boostT > 0 ? 2 : T.holdDamp) * dt);
    }
    if (o.carrying && !d.bot) assistHoop(d, dt);   // people get a little help lining up
    if (o.crease) creaseRule(d, dt); else { d.creaseT = 0; d.inCrease = false; }

    const cap = d.boostT > 0 ? T.boostMaxV : T.maxV * (d.bot ? T.botSpeed : 1) * (o.carrying ? T.starSpeed : 1);
    const sp = hyp(d.vx, d.vy);
    if (sp > cap) {
      const ns = Math.max(cap, sp - 2600 * dt);
      d.vx *= ns / sp; d.vy *= ns / sp;
    }
    const capZ = T.maxVz * (d.boostT > 0 ? 1.8 : 1);
    if (Math.abs(d.vz) > capZ) d.vz = Math.sign(d.vz) * Math.max(capZ, Math.abs(d.vz) - 2600 * dt);

    // heading: people steer it, bots face where they fly
    if (typeof d.hYaw === 'number') d.yaw = d.hYaw;
    else if (sp > 30) d.yaw = angLerp(d.yaw, Math.atan2(d.vy, d.vx), 1 - Math.exp(-8 * dt));
    // lean into the thrust like a real quadcopter
    let tlx = ix, tly = iy;
    if (d.boostT > 0 && sp > 1) { tlx = d.vx / sp; tly = d.vy / sp; }
    const k = 1 - Math.exp(-10 * dt);
    d.lx += (tlx - d.lx) * k;
    d.ly += (tly - d.ly) * k;
  }
  d.x += d.vx * dt;
  d.y += d.vy * dt;
  d.z += d.vz * dt;
  const hit = staticHit(d, DRONE_R, d.crashT > 0 ? 0.35 : T.wallE);
  return { boosted, hit };
}

// ---------- the game ----------

export class Game {
  constructor(opts = {}) {
    this.rng = opts.rng || Math.random;
    this.drones = [];
    this.nextId = 1;
    this.star = { ...STAR_HOME, vx: 0, vy: 0, vz: 0, carrier: 0, looseT: 0, carryT: 0, idleT: 0, resetT: 0 };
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
    this.lastGoal = null;
    this.result = null;
    this.results = [];
    this.rosterDirty = true;
    this.metaDirty = true;
  }

  // ---------- people and bots ----------

  dronesOf(team) { return this.drones.filter((d) => d.team === team); }
  humansOf(team) { return this.drones.filter((d) => d.team === team && !d.bot); }
  byPid(pid) { return this.drones.find((d) => d.pid === pid); }
  byId(id) { return id ? this.drones.find((d) => d.id === id) : undefined; }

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
      x: p.x, y: p.y, z: p.z, px: p.x, vx: 0, vy: 0, vz: 0, yaw: team === 0 ? 0 : Math.PI, lx: 0, ly: 0,
      ix: 0, iy: 0, iz: 0, hYaw: null, bseq: 0, wantBoost: false,
      boostT: 0, cd: 0, crashT: 0, immuneT: 0, grabCd: 0, creaseT: 0, inCrease: false, leaveCrease: false,
      goals: 0, thinkT: this.rng() * 0.08,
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
      d.ix = d.iy = d.iz = 0;
      d.hYaw = null;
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
      d.bot = true; d.pid = null; d.name = 'BOT'; d.ix = d.iy = d.iz = 0; d.hYaw = null;
    } else {
      if (this.star.carrier === d.id) this.dropStar(d, 'left');
      this.drones = this.drones.filter((x) => x !== d);
    }
    this.rosterDirty = true;
  }

  clearHumans() {
    const pids = this.drones.filter((d) => !d.bot && d.pid).map((d) => d.pid);
    this.drones = [];
    this.resetStar();
    this.rosterDirty = true;
    return pids;
  }

  // x, y: where to fly (world directions, length up to 1); z: climb (+1) or dive (-1);
  // h: the heading the pilot is looking (or null to face where it flies); b: BOOST counter.
  setInput(pid, x, y, z, h, b) {
    const d = this.byPid(pid);
    if (!d) return;
    x = Number(x); y = Number(y); z = Number(z);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (!Number.isFinite(z)) z = 0;
    const m = hyp(x, y);
    if (m > 1) { x /= m; y /= m; }
    d.ix = x; d.iy = y; d.iz = clamp(z, -1, 1);
    d.hYaw = typeof h === 'number' && Number.isFinite(h) ? normAng(h) : null;
    b = Number(b) | 0;
    if (b > d.bseq) { d.bseq = b; d.wantBoost = true; }
    else if (b < d.bseq - 1000) d.bseq = b; // client restarted its counter
  }

  // the phone lost its connection: stop flying (the drone waits, hovering, for it to come back)
  idleInput(pid) {
    const d = this.byPid(pid);
    if (d) { d.ix = d.iy = d.iz = 0; d.wantBoost = false; }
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
    const s = this.star;
    if (s.carrier && !this.drones.some((d) => d.id === s.carrier && !d.bot)) this.resetStar();
    this.drones = this.drones.filter((d) => !d.bot);
    if (this.drones.length !== n) this.rosterDirty = true;
  }

  // ---------- match flow ----------

  resetStar() {
    Object.assign(this.star, STAR_HOME, { vx: 0, vy: 0, vz: 0, carrier: 0, looseT: 0, carryT: 0, idleT: 0, resetT: 0 });
  }

  resetPositions() {
    for (const d of this.drones) {
      const p = homePos(d.team, d.slot);
      d.x = d.px = p.x; d.y = p.y; d.z = p.z;
      d.vx = d.vy = d.vz = 0;
      d.yaw = d.team === 0 ? 0 : Math.PI;
      d.lx = d.ly = 0;
      d.boostT = 0; d.crashT = 0; d.immuneT = 0; d.cd = 0; d.grabCd = 0; d.wantBoost = false;
      d.creaseT = 0; d.inCrease = false; d.leaveCrease = false;
    }
    this.resetStar();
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
    if (this.star.carrier) this.resetStar();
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
    const play = this.phase === PHASE.PLAY;
    const s = this.star;

    for (const d of this.drones) {
      if (frozen) { d.vx = d.vy = d.vz = 0; d.px = d.x; d.wantBoost = false; continue; }
      if (d.bot) {
        if (botsThink) {
          d.thinkT -= dt;
          if (d.thinkT <= 0) { d.thinkT = 0.08; this.thinkBot(d); }
        } else this.botIdle(d);
      }
      const r = flyDrone(d, dt, { control, carrying: s.carrier === d.id, crease: play });
      if (r.boosted) this.events.push({ e: 'boost', id: d.id });
      if (r.hit > 420 && d.crashT <= 0) this.events.push({ e: 'wall' });
    }
    if (!frozen) {
      for (let it = 0; it < 2; it++) this.collideDrones(dt / 2);
      for (const d of this.drones) staticHit(d, DRONE_R, TUNE.wallE);
    }
    this.checkGoal();
    this.moveStar(dt, frozen);
  }

  collideDrones(dt) {
    const ds = this.drones;
    const min = DRONE_R * 2, wash = min * 1.15;
    for (let i = 0; i < ds.length; i++) {
      const a = ds[i];
      for (let j = i + 1; j < ds.length; j++) {
        const b = ds[j];
        const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
        const dxy2 = dx * dx + dy * dy;
        if (dxy2 < wash * wash) {
          // downwash: air from the drone above pushes the one below down
          const above = dz > 0 ? b : a, below = dz > 0 ? a : b, gap = Math.abs(dz);
          if (gap > min * 0.6 && gap < 230 && above.crashT <= 0 && below.crashT <= 0) {
            below.vz -= TUNE.wash * (1 - Math.sqrt(dxy2) / wash) * (1 - gap / 230) * dt;
          }
        }
        const d2 = dxy2 + dz * dz;
        if (d2 >= min * min || d2 === 0) continue;
        const d = Math.sqrt(d2);
        const nx = dx / d, ny = dy / d, nz = dz / d;
        const push = (min - d) / 2;
        a.x -= nx * push; a.y -= ny * push; a.z -= nz * push;
        b.x += nx * push; b.y += ny * push; b.z += nz * push;
        const closing = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny + (a.vz - b.vz) * nz; // >0: moving together
        if (closing <= 0) continue;
        const jimp = (1 + TUNE.droneE) * closing / 2;
        a.vx -= jimp * nx; a.vy -= jimp * ny; a.vz -= jimp * nz;
        b.vx += jimp * nx; b.vy += jimp * ny; b.vz += jimp * nz;
        const st = this.star.carrier;
        if (closing > TUNE.crashSpeed && a.team !== b.team && (a.boostT > 0) !== (b.boostT > 0)) {
          if (a.boostT > 0) this.crash(b, a); else this.crash(a, b);
        } else if (a.team !== b.team && (st === a.id || st === b.id) && this.star.carryT > TUNE.gripTime) {
          // only if the rival flew into the striker, not the striker into a blocker
          const hitter = st === a.id ? (b.vx * -nx + b.vy * -ny + b.vz * -nz) : (a.vx * nx + a.vy * ny + a.vz * nz);
          if (hitter > TUNE.fumbleSpeed) this.dropStar(st === a.id ? a : b, 'fumble');
          else if (closing > 140) this.events.push({ e: 'bump' });
        } else if (closing > 140) {
          this.events.push({ e: 'bump' });
        }
      }
    }
  }

  crash(victim, by) {
    const gripping = this.star.carrier === victim.id && this.star.carryT < TUNE.gripTime;
    if (victim.immuneT > 0 || victim.crashT > 0 || gripping) { this.events.push({ e: 'bump' }); return; }
    victim.crashT = TUNE.crashTime;
    victim.boostT = 0;
    if (this.star.carrier === victim.id) this.dropStar(victim, 'crash');
    this.events.push({ e: 'crash', id: victim.id, by: by.id });
  }

  // kind: 'crash' (rammed), 'fumble' (bumped), 'timeout' (held too long) or 'left'
  dropStar(c, kind) {
    const s = this.star;
    const [pop, up, loose, cd] = { crash: [230, 260, 0.3, 1.5], fumble: [170, 200, 0.25, 0.9] }[kind] || [110, 140, 0.5, 2.5];
    s.carrier = 0; s.carryT = 0; s.idleT = 0;
    s.x = c.x; s.y = c.y; s.z = Math.min(H - STAR_R, c.z + DRONE_R + STAR_R);
    const a = this.rng() * Math.PI * 2;
    s.vx = c.vx * 0.35 + Math.cos(a) * pop;
    s.vy = c.vy * 0.35 + Math.sin(a) * pop;
    s.vz = up;
    s.looseT = loose;
    c.grabCd = cd;
    this.events.push({ e: 'drop', id: c.id, why: kind });
  }

  moveStar(dt, frozen) {
    const s = this.star;
    if (s.carrier) {
      const c = this.byId(s.carrier);
      if (!c) { s.carrier = 0; s.looseT = 0.3; }
      else {
        s.x = c.x; s.y = c.y; s.z = c.z + DRONE_R + STAR_R * 0.7;
        s.vx = c.vx; s.vy = c.vy; s.vz = c.vz;
        if (this.phase === PHASE.PLAY) {
          s.carryT += dt;
          if (s.carryT > TUNE.starHold) { this.dropStar(c, 'timeout'); return; }
        }
        if (c.bot && s.carryT > 0.5 && c.crashT <= 0 && this.phase !== PHASE.GOAL) this.botPass(c);
        return;
      }
    }
    if (frozen) return;
    if (s.resetT > 0) {
      s.resetT -= dt;
      if (s.resetT <= 0) this.resetStar();
      return;
    }
    // a loose Star floats where it is and never sinks to the floor
    s.looseT = Math.max(0, s.looseT - dt);
    const f = Math.exp(-TUNE.starDamp * dt);
    s.vx *= f; s.vy *= f; s.vz *= f;
    if (s.z < 150) s.vz += (150 - s.z) * 6 * dt;
    s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
    staticHit(s, STAR_R, 0.6);
    if (this.phase === PHASE.PLAY) {
      s.idleT += dt;
      if (s.idleT > 15) { this.resetStar(); this.events.push({ e: 'starHome' }); return; }
    }
    const canGrab = this.phase === PHASE.PLAY || this.phase === PHASE.LOBBY || this.phase === PHASE.END;
    if (s.looseT > 0 || !canGrab) return;
    // a bot must touch the Star; a person gets a taller catch zone and a pull on it
    const T = TUNE, R0 = DRONE_R + STAR_R + 8;
    let best = null, bq = 1, near = null, nq = 1;
    for (const d of this.drones) {
      if (d.crashT > 0 || d.grabCd > 0) continue;
      const h2 = (d.x - s.x) ** 2 + (d.y - s.y) ** 2, z2 = (d.z - s.z) ** 2;
      const q = d.bot ? (h2 + z2) / (R0 * R0) : h2 / (T.catchXY * T.catchXY) + z2 / (T.catchZ * T.catchZ);
      if (q < bq) { bq = q; best = d; }
      if (!d.bot) {
        const m = h2 / (T.magnetXY * T.magnetXY) + z2 / (T.magnetZ * T.magnetZ);
        if (m < nq) { nq = m; near = d; }
      }
    }
    if (best) {
      s.carrier = best.id; s.carryT = 0; s.idleT = 0;
      this.events.push({ e: 'grab', id: best.id, tm: best.team });
    } else if (near) {
      const dx = near.x - s.x, dy = near.y - s.y, dz = near.z - s.z, dl = hyp(dx, dy, dz) || 1;
      const a = T.magnet * (1 - nq) * dt;
      s.vx += (dx / dl) * a; s.vy += (dy / dl) * a; s.vz += (dz / dl) * a;
    }
  }

  // A bot carrying the Star hands it to a person on its team who flies up close.
  botPass(c) {
    const s = this.star;
    for (const o of this.drones) {
      if (o.bot || o.team !== c.team || o.crashT > 0 || o.grabCd > 0) continue;
      if (hyp(o.x - c.x, o.y - c.y, (o.z - c.z) * 0.7) > TUNE.passR) continue;
      s.carrier = o.id; s.carryT = 0; s.idleT = 0;
      c.grabCd = 1.5;
      this.events.push({ e: 'grab', id: o.id, tm: o.team, from: c.id });
      return;
    }
  }

  checkGoal() {
    const s = this.star;
    const c = this.byId(s.carrier);
    if (!c || c.crashT > 0) return;
    const rx = ringX(1 - c.team), dir = c.team === 0 ? 1 : -1;
    if (!((c.px - rx) * dir < 0 && (c.x - rx) * dir >= 0)) return;     // crossed the hoop's plane
    if (hyp(c.y - W / 2, c.z - RING.Z) > HOLE_R) return;               // ...through the hole
    const put = () => {
      s.carrier = 0;
      Object.assign(s, { x: rx + dir * 60, y: W / 2, z: RING.Z, vx: dir * 120, vy: 0, vz: 0 });
    };
    if (this.phase === PHASE.PLAY) {
      const team = c.team;
      this.score[team]++;
      c.goals++;
      this.lastGoal = { tm: team, n: c.name, own: false, id: c.id };
      this.events.push({ e: 'goal', tm: team, n: c.name, own: false, id: c.id });
      put();
      s.looseT = 99;
      this.phase = PHASE.GOAL;
      this.phaseT = TUNE.goalPause;
      if (this.golden) this.endAfterGoal = true;
      this.metaDirty = true;
    } else if (this.phase === PHASE.LOBBY || this.phase === PHASE.END) {
      this.events.push({ e: 'practice', tm: c.team, id: c.id });
      put();
      s.resetT = 1.2;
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
    this.steer(d, p.x, p.y, p.z, 0.6);
  }

  // Fly towards a point: sets the bot's stick and lever like a pilot would.
  steer(d, tx, ty, tz, speedScale = 1) {
    [tx, ty, tz] = this.avoidHoops(d, tx, ty, tz);
    tx = clamp(tx, DRONE_R + 12, L - DRONE_R - 12);
    ty = clamp(ty, DRONE_R + 12, W - DRONE_R - 12);
    tz = clamp(tz, DRONE_R + 12, H - DRONE_R - 12);
    const dx = tx - d.x, dy = ty - d.y;
    const dl = hyp(dx, dy);
    const maxV = TUNE.maxV * TUNE.botSpeed * speedScale;
    const want = Math.min(1, dl / 150) * maxV;
    const wx = dl > 1 ? (dx / dl) * want : 0, wy = dl > 1 ? (dy / dl) * want : 0;
    let ix = (wx - d.vx) / (maxV * 0.35), iy = (wy - d.vy) / (maxV * 0.35);
    const m = hyp(ix, iy);
    if (m > 1) { ix /= m; iy /= m; }
    d.ix = ix; d.iy = iy;
    d.iz = clamp((tz - d.z) / 90 - d.vz / 380, -1, 1);
  }

  // If the straight line to the target would hit a hoop's rim or stand, aim around it.
  avoidHoops(d, tx, ty, tz) {
    for (const side of [0, 1]) {
      const rx = ringX(side);
      const a = d.x - rx, b = tx - rx;
      if (a * b >= 0 || Math.abs(a) > 400) continue;     // not crossing this hoop's plane nearby
      const t = a / (a - b);
      const py = d.y + (ty - d.y) * t - W / 2, pz = d.z + (tz - d.z) * t - RING.Z;
      const rho = hyp(py, pz);
      const clear = DRONE_R + 8;
      if (rho < HOLE_R - clear) continue;                // straight through the hole
      const outside = rho > RING.R + RING.TUBE + clear;
      const hitsPole = Math.abs(py) < POLE_R + clear && pz + RING.Z < POLE_TOP + clear;
      if (outside && !hitsPole) continue;
      const back = a > 0 ? 40 : -40;                     // stay on our side of the hoop
      if (!outside && rho < RING.R) return [rx + back, W / 2 + py * 0.3, RING.Z + pz * 0.3];
      const uy = rho > 1 ? py / rho : 1, uz = rho > 1 ? pz / rho : 0;
      const out = RING.R + RING.TUBE + clear + 50;
      let wy = uy * out, wz = uz * out;
      if (hitsPole || wz + RING.Z < POLE_TOP + clear) { wy = (py >= 0 ? 1 : -1) * out; wz = 0; }
      return [rx + back, W / 2 + wy, RING.Z + wz];
    }
    return [tx, ty, tz];
  }

  // Should this bot BOOST-ram the drone o right now?
  wantRam(d, o) {
    if (d.cd > 0 || o.crashT > 0 || o.immuneT > 0) return false;
    const dx = o.x - d.x, dy = o.y - d.y, dz = o.z - d.z;
    const dl = hyp(dx, dy, dz);
    if (dl > 250 || dl < 1) return false;
    const closing = ((d.vx - o.vx) * dx + (d.vy - o.vy) * dy + (d.vz - o.vz) * dz) / dl;
    // BOOST goes the way the stick points
    const ix = d.ix, iy = d.iy, iz = d.iz * 0.7, im = hyp(ix, iy, iz);
    if (im < 0.25) return false;
    const cos = (ix * dx + iy * dy + iz * dz) / (dl * im);
    return closing > 40 && cos > 0.8 && this.rng() < 0.5;
  }

  thinkBot(d) {
    const T = d.team, dir = T === 0 ? 1 : -1;
    const s = this.star;
    const ownX = ringX(T);
    const carrier = this.byId(s.carrier) || null;
    if (d.creaseT > 1.6) d.leaveCrease = true;
    if (d.leaveCrease && d.creaseT < 0.3) d.leaveCrease = false;
    if (carrier === d) { this.botAttack(d); return; }

    const mates = this.dronesOf(T);
    const tgt = carrier || s;
    const lead = carrier ? 0.3 : 0.25;
    const gx = tgt.x + tgt.vx * lead, gy = tgt.y + tgt.vy * lead, gz = tgt.z + tgt.vz * lead;
    const distG = (o) => hyp(o.x - gx, o.y - gy, o.z - gz);
    const nearOwn = Math.abs(gx - ownX) < 450;
    // Bots only count on other bots to chase: a person may be standing still or looking away...
    const chasers = mates.filter((o) => o.bot && o.crashT <= 0 && o !== carrier && (o.slot !== 0 || nearOwn))
      .sort((a, b) => distG(a) - distG(b));
    // ...but they leave the Star to a person who is right on it
    const personOn = mates.some((o) => !o.bot && o.crashT <= 0 && distG(o) < 170 && hyp(o.vx, o.vy, o.vz) > 50);
    const rank = chasers.indexOf(d);
    let tx = d.x, ty = d.y, tz = d.z, boost = false;

    const guard = (threat) => {
      const cx = ownX, cy = W / 2, cz = RING.Z;
      if (d.leaveCrease) { tx = cx + dir * (TUNE.creaseR + 70); ty = cy + (d.y >= cy ? 120 : -120); tz = cz; return; }
      let vx = threat.x - cx, vy = threat.y - cy, vz = threat.z - cz;
      if (vx * dir < 40) vx = dir * 40;                 // stay on the field side of the hoop
      const vl = hyp(vx, vy, vz) || 1;
      const k = clamp(vl * 0.6, 120, TUNE.creaseR + 22);
      tx = cx + (vx / vl) * k; ty = cy + (vy / vl) * k; tz = cz + (vz / vl) * k * 0.6;
    };

    if (!carrier) {
      // loose Star: the closest bot (and a second one in our half) goes for it
      const ours = dir * (gx - L / 2) < 0;
      if (!personOn && (rank === 0 || (rank === 1 && (ours || mates.length < 3)))) {
        tx = gx; ty = gy + (rank === 1 ? 50 : 0); tz = gz;
      } else if (d.slot === 0) guard(s);
      else if (d.slot <= 2) {
        tx = ownX + (gx - ownX) * 0.45; ty = W / 2 + (gy - W / 2) * 0.5 + (d.slot === 1 ? -120 : 120); tz = 200 + (d.slot === 1 ? 0 : 140);
      } else {
        tx = gx - dir * 230; ty = gy + (d.slot === 3 ? -150 : 150); tz = clamp(gz, 150, 420);
      }
    } else if (carrier.team === T) {
      // a teammate has the Star: clear the way to the hoop
      const oppX = ringX(1 - T);
      let blocker = null, bd = Infinity;
      for (const o of this.drones) {
        if (o.team === T || o.crashT > 0) continue;
        if (dir * (o.x - carrier.x) < -40) continue;    // behind the striker: no threat
        const dd = hyp(o.x - (carrier.x + oppX) / 2, o.y - W / 2, o.z - RING.Z);
        if (dd < bd) { bd = dd; blocker = o; }
      }
      if (d.slot >= 3 && blocker) {
        tx = blocker.x + blocker.vx * 0.2; ty = blocker.y + blocker.vy * 0.2; tz = blocker.z;
        boost = this.wantRam(d, blocker);
      } else if (d.slot === 0) {
        const far = this.drones.filter((o) => o.team !== T).sort((a, b) => Math.abs(a.x - ownX) - Math.abs(b.x - ownX))[0];
        guard(far || s);
      } else {
        tx = L / 2 - dir * 120; ty = W / 2 + (d.slot === 1 ? -170 : 170); tz = d.slot === 1 ? 220 : 320;
      }
    } else {
      // the other team has the Star: chase the striker and ram it
      // a defender between the striker and our hoop steps in when it comes close
      const close = hyp(carrier.x - d.x, carrier.y - d.y, carrier.z - d.z) < 260 && !d.leaveCrease && (d.x - carrier.x) * dir < 0;
      if (close || (rank === 0 && !personOn)) {
        tx = gx; ty = gy; tz = gz;
        boost = this.wantRam(d, carrier);
      } else if (rank === 1) {
        // cut it off between the striker and our hoop
        const vx = ownX - carrier.x, vy = W / 2 - carrier.y, vz = RING.Z - carrier.z;
        const vl = hyp(vx, vy, vz) || 1;
        const k = Math.min(170, vl * 0.5);
        tx = carrier.x + (vx / vl) * k; ty = carrier.y + (vy / vl) * k; tz = carrier.z + (vz / vl) * k;
        boost = this.wantRam(d, carrier);
      } else if (d.slot === 0) {
        guard(carrier);
        boost = this.wantRam(d, carrier);
      } else {
        tx = ownX + dir * (TUNE.creaseR + 60); ty = W / 2 + (carrier.y - W / 2) * 0.4 + (d.slot % 2 ? -70 : 70);
        tz = RING.Z + (carrier.z - RING.Z) * 0.4;
        boost = this.wantRam(d, carrier);
      }
    }
    if (d.leaveCrease && d.slot !== 0) { tx = ownX + dir * (TUNE.creaseR + 80); }
    this.steer(d, tx, ty, tz);
    if (boost) d.wantBoost = true;
  }

  // The bot has the Star: line up with the other team's hoop and fly through.
  botAttack(d) {
    const T = d.team, dir = T === 0 ? 1 : -1;
    const rx = ringX(1 - T), cy = W / 2, cz = RING.Z;
    const ahead = (rx - d.x) * dir;
    const dy = d.y - cy, dz = d.z - cz, rho = hyp(dy, dz);
    let tx, ty = cy, tz = cz;
    if (ahead < 30) {
      tx = rx - dir * 320; ty = cy + (dy >= 0 ? 1 : -1) * 200;        // went past it: loop back round
    } else if (ahead > 380 || rho > 28 + ahead * 0.25) {
      tx = rx - dir * clamp(ahead * 0.6, 230, 330);                    // line up in front of the hoop
    } else {
      tx = rx + dir * 140;                                             // lined up: straight through
    }
    // someone in the way? ram them, or go over or under
    for (const o of this.drones) {
      if (o.team === T || o.crashT > 0) continue;
      const along = (o.x - d.x) * dir;
      if (along < 0 || along > Math.max(ahead, 0) + 60) continue;
      const lat = hyp(o.y - (d.y + (ty - d.y) * Math.min(1, along / Math.max(ahead, 1))), o.z - d.z);
      if (lat > DRONE_R * 2 + 12) continue;
      if (ahead > 120) tz += o.z > d.z ? -55 : 55;
      break;
    }
    this.steer(d, tx, ty, tz);
  }

  // ---------- what goes over the network ----------

  snapshot(serverMs) {
    const s = this.star;
    const r = Math.round;
    const d = this.drones.map((o) => [
      o.id, r(o.x), r(o.y), r(o.z), r(o.vx), r(o.vy), r(o.vz), r(o.yaw * 100) / 100,
      (o.boostT > 0 ? F_BOOST : 0) | (o.crashT > 0 ? F_CRASH : 0) | (o.bot ? F_BOT : 0) | (o.cd <= 0 ? F_READY : 0)
        | (s.carrier === o.id ? F_STAR : 0) | (o.inCrease && o.creaseT > TUNE.creaseTime - 1.5 ? F_CREASE : 0)
        | (o.immuneT > 0 ? F_SHIELD : 0),
      r(o.lx * 10), r(o.ly * 10),
    ]);
    return {
      t: 's', k: serverMs, p: this.phase, pz: this.paused ? 1 : 0,
      c: Math.ceil(this.phaseT), tl: Math.ceil(this.timeLeft), sc: this.score, gg: this.golden ? 1 : 0,
      st: [r(s.x), r(s.y), r(s.z), s.carrier || 0, s.carrier ? Math.ceil(TUNE.starHold - s.carryT) : 0],
      d,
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
