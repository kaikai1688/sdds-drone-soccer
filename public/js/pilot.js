// The pilot's screen, shared by the phone game and the solo demo: the 3D view
// (or a flat map on devices without WebGL), the flight controls, the camera
// choice and the instruments: radar, altitude, markers for the Star and the
// hoop, and messages.
//
// Online, the phone also predicts its own drone with the same flight code the
// server runs, so the drone reacts the moment you move the stick instead of a
// network round trip later. Each update from the server is compared with where
// the phone thought the drone was at that moment, and any difference (a bump,
// a crash) is blended in smoothly.

import { World3D, canWebGL } from './world3d.js';
import { Radar } from './radar.js';
import { makeControls } from './controls.js';
import { sfx, hum, soundOn } from './audio.js';
import { flyDrone, normAng, autoLiftTarget, autoLever } from '/shared/sim.js';
import { ARENA, DRONE_R, RING, HOLE_R, ringX, TEAMS, PHASE, F_CRASH, F_READY, F_CREASE, F_BOOST } from '/shared/field.js';

const $ = (id) => document.getElementById(id);
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const VIEWS = ['chase', 'fpv', 'top'];
const VIEW_LABEL = { chase: 'CHASE CAM', fpv: 'FPV', top: 'TOP VIEW' };
const TURN = 2.7;            // turn rate at full stick (radians a second)
const BOOST_CD = 1.2;        // matches TUNE.boostCooldown
const SNAP_DIST = 220;       // further off than this: jump instead of blending
const { H } = ARENA;

function vibrate(p) { try { navigator.vibrate && navigator.vibrate(p); } catch {} }

function newDrone(team) {
  return {
    team, bot: false, x: 0, y: 0, z: 0, px: 0, vx: 0, vy: 0, vz: 0, yaw: 0, lx: 0, ly: 0,
    ix: 0, iy: 0, iz: 0, hYaw: null, wantBoost: false, boostT: 0, cd: 0, crashT: 0, immuneT: 0,
    grabCd: 0, creaseT: 0, inCrease: false,
  };
}

export class Pilot {
  // opts.predict: run your own drone on the phone (online play)
  // opts.send(msg): called with { x, y, z, h, b } when the controls change (online play)
  constructor(opts = {}) {
    this.opts = opts;
    this.meId = null;
    this.myTeam = 0;
    this.names = ['GREEN', 'RED'];
    const v = new URLSearchParams(location.search).get('view') || store.get('dsView');
    this.view = VIEWS.includes(v) ? v : 'chase';

    // 3D if the device can, otherwise the flat map from above
    let cv = $('cv');
    try { if (canWebGL()) this.world = new World3D(cv, { kind: 'pilot' }); } catch (err) { console.warn('3D view unavailable:', err); }
    if (!this.world) {
      const fresh = cv.cloneNode(false);    // a canvas that tried WebGL can't switch to 2D
      cv.replaceWith(fresh);
      this.flat = new Radar(fresh, { full: true });
      this.view = 'top';
      $('viewBtn').hidden = true;
      $('radar').hidden = true;
    }
    this.radar = new Radar($('radar'), { range: 900 });
    this.ctrl = makeControls(
      { root: $('pad'), zone: $('zone'), base: $('base'), knob: $('knob'), lift: $('lift'), lbase: $('lbase'), lknob: $('lknob'), llabel: $('lzl'), boost: $('boost') },
      { onBoost: () => this.boost(), onView: () => this.nextView() },
    );
    $('viewBtn').onclick = () => this.nextView();
    this.paintView();

    // altitude gauge: the band where the hoops are
    const hb = $('altHoop');
    hb.style.bottom = `${((RING.Z - HOLE_R) / H) * 100}%`;
    hb.style.height = `${((2 * HOLE_R) / H) * 100}%`;

    this.heading = 0;
    this.bank = 0;
    this.boostSeq = 0;
    this.cdLocal = 0;           // BOOST cooldown shown on the button
    this.P = null;              // predicted own drone (online)
    this.hist = [];             // recent predicted states, to compare with the server
    this.corr = [];             // sizes of recent corrections
    this.vis = { x: 0, y: 0, z: 0 };   // blended-away difference after a correction
    this.lastDraw = null;
    this.following = true;
    this.rtt = 80;
    this.lastSent = null; this.sentAt = 0;
    this.ui = {};
    this.bannerTimer = 0;
    this.heavyT = 0;
    this.autoWait = 0;          // after you let go of the slider, hold your height a moment before auto takes over
    this.altTarget = null;
    document.addEventListener('visibilitychange', () => {
      // going to the background: stop the drone rather than leave the stick held
      if (document.hidden && this.opts.send) { this.lastSent = null; this.opts.send({ x: 0, y: 0, z: 0, h: null, b: this.boostSeq }); }
    });
  }

  setMe(id, team) {
    if (id !== this.meId) { this.P = null; this.following = true; this.hist = []; this.needHeading = true; }
    this.meId = id;
    this.myTeam = team;
    document.body.classList.toggle('t1', team === 1);
  }
  setNames(names) { if (names) this.names = names; }
  // carry on from the server's BOOST count (after a reload, or on a drone someone else flew)
  adoptBoost(b) { this.boostSeq = b | 0; this.lastSent = null; }
  // the server restarted: start predicting afresh once we have joined again
  resetNet() { this.P = null; this.following = true; this.hist = []; this.needHeading = true; this.vis.x = this.vis.y = this.vis.z = 0; }

  nextView() {
    if (!this.world) return;
    this.view = VIEWS[(VIEWS.indexOf(this.view) + 1) % VIEWS.length];
    store.set('dsView', this.view);
    this.paintView();
    this.banner('', VIEW_LABEL[this.view], 700);
  }
  paintView() {
    $('viewBtn').textContent = `👁 ${this.view === 'chase' ? 'CHASE' : this.view.toUpperCase()}`;
    const top = this.view === 'top';
    $('zl').textContent = top ? 'DRAG TO FLY' : 'FLY · TURN';
  }

  boost() {
    if (this.carrying) {
      // the Star is heavy: no BOOST while you carry it
      this.heavyT = 1.2;
      $('boost').classList.remove('shake'); void $('boost').offsetWidth; $('boost').classList.add('shake');
      vibrate(8);
      return;
    }
    if (this.cdLocal > 0 || this.frozen) return;
    this.boostSeq++;
    this.cdLocal = BOOST_CD;
    if (this.P && !this.following) this.P.wantBoost = true;
    this.forceSend = true;
    vibrate(15);
    sfx.boost();
  }

  // ---------- controls -> what the drone should do ----------
  input(dt, yaw) {
    const c = this.ctrl.read(dt);
    let x, y, h = null, turn = 0;
    if (this.view === 'top' || !this.world) {
      // top view: fly the way you push, on screen (your attack direction is up)
      const Y = this.myTeam === 1 ? Math.PI : 0, f0 = Math.cos(Y), f1 = Math.sin(Y);
      x = f0 * c.sy - f1 * c.sx;
      y = f1 * c.sy + f0 * c.sx;
      this.heading = yaw;
    } else {
      // chase and FPV: up/down flies forward/back, left/right turns (gentle near the middle)
      turn = c.sx * (0.35 + 0.65 * Math.abs(c.sx));
      this.heading = normAng(this.heading + turn * TURN * dt);
      const f0 = Math.cos(this.heading), f1 = Math.sin(this.heading);
      const side = c.sx * 0.5 * c.sy;      // lean into the turn so it carves round
      x = f0 * c.sy - f1 * side;
      y = f1 * c.sy + f0 * side;
      h = this.heading;
    }
    const m = Math.hypot(x, y);
    if (m > 1) { x /= m; y /= m; }
    this.bank += (turn * (0.4 + 0.6 * Math.abs(c.sy)) - this.bank) * (1 - Math.exp(-8 * dt));
    this.stickPower = Math.hypot(c.sx, c.sy);
    return { x, y, z: c.lift, h, held: c.held };
  }

  send(inp) {
    if (!this.opts.send) return;
    const t = performance.now();
    const q = (v) => Math.round(v * 100) / 100;
    const msg = { x: q(inp.x), y: q(inp.y), z: q(inp.z), h: inp.h === null ? null : Math.round(inp.h * 1000) / 1000, b: this.boostSeq };
    const L = this.lastSent;
    const changed = !L || msg.x !== L.x || msg.y !== L.y || msg.z !== L.z || msg.h !== L.h || msg.b !== L.b;
    if (this.forceSend || (changed && t - this.sentAt >= 33) || t - this.sentAt >= 250) {
      this.forceSend = false;
      this.lastSent = msg; this.sentAt = t;
      this.opts.send(msg);
    }
  }

  // ---------- prediction (online) ----------
  lag() { return clamp(this.rtt, 20, 600) + 15; }
  histAt(t) {
    const h = this.hist;
    if (!h.length || t < h[0].t) return null;
    for (let i = h.length - 1; i > 0; i--) {
      if (h[i - 1].t <= t) {
        const a = h[i - 1], b = h[i], f = b.t > a.t ? clamp((t - a.t) / (b.t - a.t), 0, 1) : 1;
        return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f, vx: a.vx + (b.vx - a.vx) * f, vy: a.vy + (b.vy - a.vy) * f, vz: a.vz + (b.vz - a.vz) * f };
      }
    }
    return h[h.length - 1];
  }
  // start predicting again from the server's state, pushed forward by the lag
  resetFrom(d) {
    const P = this.P || (this.P = newDrone(this.myTeam));
    const lag = this.lag() / 1000;
    P.team = this.myTeam;
    P.x = d[1] + d[4] * lag; P.y = d[2] + d[5] * lag; P.z = d[3] + d[6] * lag;
    P.vx = d[4]; P.vy = d[5]; P.vz = d[6];
    P.yaw = d[7]; P.lx = d[9] / 10; P.ly = d[10] / 10;
    P.crashT = 0; P.boostT = 0; P.wantBoost = false;
    P.cd = d[8] & F_READY ? 0 : 0.4;
    this.hist = [];
  }
  // a new snapshot from the server: compare it with what we predicted
  onSnap(s) {
    if (!this.opts.predict || !this.P || this.following) return;
    const d = s.d.find((q) => q[0] === this.meId);
    if (!d || (d[8] & F_CRASH)) return;
    const H0 = this.histAt(performance.now() - this.lag());
    if (!H0) return;
    const ex = d[1] - H0.x, ey = d[2] - H0.y, ez = d[3] - H0.z;
    if (Math.hypot(ex, ey, ez) > SNAP_DIST) {
      this.resetFrom(d);
      this.vis.x = this.vis.y = this.vis.z = 0;
      return;
    }
    const kv = 0.5;
    const vx = (d[4] - H0.vx) * kv, vy = (d[5] - H0.vy) * kv, vz = (d[6] - H0.vz) * kv;
    this.corr.push(Math.round(Math.hypot(ex, ey, ez)));
    if (this.corr.length > 120) this.corr.shift();
    const P = this.P;
    P.x += ex; P.y += ey; P.z += ez; P.vx += vx; P.vy += vy; P.vz += vz;
    for (const h of this.hist) { h.x += ex; h.y += ey; h.z += ez; h.vx += vx; h.vy += vy; h.vz += vz; }
    this.vis.x -= ex; this.vis.y -= ey; this.vis.z -= ez;
  }

  // ---------- one frame ----------
  // f: { dt, st: the state to draw (smoothed), latest: newest snapshot, roster,
  //      own: your drone object itself (offline demo only) }
  // Returns the controls { x, y, z, h, b } (the demo applies them itself).
  frame(f) {
    const dt = Math.min(0.1, f.dt);
    const L = f.latest || f.st;
    const st = f.st;
    let myS = null, myD = null;
    if (L && this.meId) myS = L.d.find((q) => q[0] === this.meId) || null;
    if (st && this.meId) myD = st.d.find((q) => q[0] === this.meId) || null;
    const phase = L ? L.p : PHASE.LOBBY;
    this.carrying = !!(L && this.meId && L.st[3] === this.meId);
    this.cdLocal = Math.max(0, this.cdLocal - dt);
    this.heavyT = Math.max(0, this.heavyT - dt);

    const serverYaw = myS ? myS[7] : this.heading;
    const crashed = !!(myS && (myS[8] & F_CRASH));
    const frozen = !L || phase === PHASE.COUNTDOWN || !!L.pz;
    if (this.needHeading && myS) { this.heading = serverYaw; this.needHeading = false; }
    this.frozen = frozen;
    this.lastRoster = f.roster;
    if (frozen || crashed || !myS) this.heading = serverYaw;
    const inp = this.input(dt, myS ? (f.own ? f.own.yaw : this.P && !this.following ? this.P.yaw : serverYaw) : this.heading);
    this.autoHeight(inp, dt, L, myS, f, frozen || crashed);
    this.throttle = Math.min(1, this.stickPower * 0.8 + Math.abs(inp.z) * 0.5);

    let me = null;
    if (f.own) {
      // offline: your drone is right here
      const o = f.own;
      me = { x: o.x, y: o.y, z: o.z, yaw: o.yaw, lx: o.lx, ly: o.ly, fl: myS ? myS[8] : 0 };
      this.cdLocal = Math.max(this.cdLocal, o.cd);
    } else if (myS) {
      const follow = !this.opts.predict || frozen || crashed;
      if (follow) {
        if (!this.following && this.lastDraw && myD) this.carryOver(myD[1], myD[2], myD[3]);
        this.following = true;
        const d = myD || myS;
        me = { x: d[1], y: d[2], z: d[3], yaw: d[7], lx: d[9] / 10, ly: d[10] / 10, fl: myS[8] };
        if (!(myS[8] & F_READY)) this.cdLocal = Math.max(this.cdLocal, 0.2);
      } else {
        if (this.following || !this.P) {
          this.resetFrom(myS);
          if (this.lastDraw) this.carryOver(this.P.x, this.P.y, this.P.z);
          this.following = false;
        }
        const P = this.P;
        P.ix = inp.x; P.iy = inp.y; P.iz = inp.z; P.hYaw = inp.h;
        const o = { control: phase === PHASE.PLAY || phase === PHASE.LOBBY || phase === PHASE.END, carrying: this.carrying, crease: phase === PHASE.PLAY };
        const n = Math.max(1, Math.ceil(dt * 60 - 0.01));
        for (let i = 0; i < n; i++) flyDrone(P, dt / n, o);
        const t = performance.now();
        this.hist.push({ t, x: P.x, y: P.y, z: P.z, vx: P.vx, vy: P.vy, vz: P.vz });
        while (this.hist.length > 2 && t - this.hist[0].t > 1500) this.hist.shift();
        const fl = (myS[8] & ~F_BOOST) | (P.boostT > 0 ? F_BOOST : 0);
        me = { x: P.x, y: P.y, z: P.z, yaw: P.yaw, lx: P.lx, ly: P.ly, fl, vx: P.vx, vy: P.vy };
      }
      // blend away corrections over a few frames
      const k = Math.exp(-9 * dt);
      this.vis.x *= k; this.vis.y *= k; this.vis.z *= k;
      me.x += this.vis.x; me.y += this.vis.y; me.z += this.vis.z;
    }
    if (me) { me.bank = this.bank; this.lastDraw = me; }

    // highlight the hoop to fly through, or the one under attack
    let hl = { target: -1, danger: -1 };
    if (L && L.st[3]) {
      const cTeam = this.teamOf(f.roster, L.st[3]);
      if (L.st[3] === this.meId) hl.target = 1 - this.myTeam;
      else if (cTeam === 1 - this.myTeam) hl.danger = this.myTeam;
      else if (cTeam === this.myTeam) hl.target = 1 - this.myTeam;
    }

    if (this.world) {
      this.world.frame({ st, roster: f.roster, meId: me ? this.meId : null, me, view: this.view, myTeam: this.myTeam, dt, hl });
    } else if (this.flat) {
      this.flat.draw({ st, roster: f.roster, meId: this.meId, me, yaw: this.myTeam === 1 ? Math.PI : 0, hl, dt });
    }
    if (this.world) this.radar.draw({ st, roster: f.roster, meId: this.meId, me, yaw: this.world.viewYaw, hl, dt });
    this.hud(L, myS, me, hl, dt);

    // engine sound follows the sticks; the motors stop when you crash
    hum.set(me && !crashed && !frozen && soundOn ? 0.25 + 0.75 * this.throttle : 0, me ? Math.hypot(me.vx || 0, me.vy || 0) / 520 : 0);

    const out = { x: inp.x, y: inp.y, z: inp.z, h: inp.h, b: this.boostSeq };
    if (this.meId) this.send(inp);
    return out;
  }

  // Auto height: with your thumb off the up/down slider, climb or drop to where
  // the play is (the Star, the rival carrying it, or the hoop when it's yours).
  autoHeight(inp, dt, L, myS, f, off) {
    this.autoWait = inp.held ? 0.9 : Math.max(0, this.autoWait - dt);
    let tz = null, star = false;
    if (L && myS) {
      const c = L.st[3];
      if (c === this.meId) tz = autoLiftTarget({ mine: true });
      else if (!c) { tz = autoLiftTarget({ loose: L.st[2] }); star = true; }
      else {
        const rv = this.teamOf(f.roster, c) === 1 - this.myTeam ? L.d.find((q) => q[0] === c) : null;
        tz = autoLiftTarget(rv ? { rival: rv[3] } : {});
        star = !!rv;
      }
    }
    // your own height and climb speed: the drone itself (demo), the predicted one, or the server's
    let z = null, vz = 0;
    if (f.own) { z = f.own.z; vz = f.own.vz; }
    else if (this.P && !this.following) { z = this.P.z; vz = this.P.vz; }
    else if (myS) { z = myS[3]; vz = myS[6]; }
    const on = !inp.held && this.autoWait <= 0 && tz !== null && z !== null && !off;
    if (on) inp.z = autoLever(z, vz, tz);
    this.altTarget = star ? tz : null;
    this.ctrl.showAuto(on ? inp.z : 0, !inp.held && !off && tz !== null);
  }

  // keep the drone where it was on screen when we switch between following and predicting
  carryOver(x, y, z) {
    const d = this.lastDraw;
    this.vis.x = d.x - x; this.vis.y = d.y - y; this.vis.z = d.z - z;
    if (Math.hypot(this.vis.x, this.vis.y, this.vis.z) > SNAP_DIST) this.vis.x = this.vis.y = this.vis.z = 0;
  }
  teamOf(roster, id) { const r = roster && roster.get(id); return r ? r.tm : -1; }

  // ---------- instruments ----------
  toggle(id, cls, on) {
    const key = id + '.' + cls;
    if (this.ui[key] === on) return;
    this.ui[key] = on;
    $(id).classList.toggle(cls, on);
  }
  set(id, prop, val) {
    const key = id + prop;
    if (this.ui[key] === val) return;
    this.ui[key] = val;
    const el = $(id);
    if (prop === 'text') el.textContent = val;
    else if (prop === 'hidden') el.hidden = val;
    else if (prop === 'class') el.className = val;
    else el.style.setProperty(prop, val);
  }

  hud(L, myS, me, hl, dt) {
    // altitude
    if (me) {
      this.set('altMe', 'bottom', `${clamp(me.z / H, 0, 1) * 100}%`);
      this.toggle('alt', 'lvl', Math.abs(me.z - RING.Z) < HOLE_R - DRONE_R * 0.6);
    }
    // where the Star is (or the rival carrying it): auto height flies you there
    const t = this.altTarget;
    this.set('altTgt', 'hidden', t === null || !me);
    if (t !== null) this.set('altTgt', 'bottom', `${(clamp(t / H, 0, 1) * 100).toFixed(1)}%`);
    // the Star: who has it, and how long you can still hold it
    let tag = '', tagCls = '';
    if (L) {
      const c = L.st[3];
      if (c && c === this.meId) { tag = `★ YOURS · ${L.st[4]}s`; tagCls = L.st[4] <= 3 ? 'mine low' : 'mine'; }
      else if (c && L.p === PHASE.PLAY) {
        const tm = this.teamOf(this.lastRoster, c);
        if (tm === this.myTeam) { tag = '★ YOUR TEAM HAS IT'; tagCls = 'ours'; }
        else if (tm >= 0) { tag = '★ RIVALS HAVE IT · RAM THEM'; tagCls = 'theirs'; }
      }
    }
    if (this.heavyT > 0) { tag = '★ IS HEAVY · NO BOOST'; tagCls = 'mine low'; }
    this.set('tag', 'hidden', !tag);
    if (tag) { this.set('tag', 'text', tag); this.set('tag', 'class', tagCls); }
    // goal-zone warning
    const warn = myS && (myS[8] & F_CREASE) && L.p === PHASE.PLAY;
    this.set('warn', 'hidden', !warn);
    // BOOST button: cooldown ring, and greyed out while you carry the Star
    const cd = this.cdLocal;
    this.toggle('boost', 'heavy', this.carrying);
    this.toggle('boost', 'wait', cd > 0);
    $('boost').style.setProperty('--cd', String(1 - cd / BOOST_CD));
    this.set('boostTxt', 'text', this.carrying ? '★ HEAVY' : 'BOOST');
    // markers for things that are off screen
    this.marker('mkStar', L && !L.st[3] && this.world && me ? L.st : null);
    const tgt = hl.target >= 0 && this.carrying ? [ringX(hl.target), ARENA.W / 2, RING.Z] : null;
    this.marker('mkHoop', this.world && me ? tgt : null);
  }

  marker(id, p) {
    if (!p) { this.set(id, 'hidden', true); return; }
    const w = this.world, q = w.project(p[0], p[1], p[2]);
    if (q.on) { this.set(id, 'hidden', true); return; }
    // point from the middle of the view towards it, pinned to the edge
    const cx = w.w / 2, cy = w.h / 2;
    let dx = q.x - cx, dy = q.y - cy;
    if (q.behind) { dx = -dx; dy = -dy; }
    if (Math.abs(dx) < 1e-3 && Math.abs(dy) < 1e-3) dy = 1;
    const mx = cx - 30, my = cy - 34;
    const s = Math.min(Math.abs(dx) > 1e-6 ? mx / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-6 ? my / Math.abs(dy) : Infinity);
    const x = cx + dx * s, y = cy + dy * s;
    this.set(id, 'hidden', false);
    const el = $(id);
    el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    el.firstElementChild.style.transform = `rotate(${Math.atan2(dy, dx).toFixed(3)}rad)`;
  }

  // ---------- messages ----------
  banner(big, small, ms = 1500, color = '#fff') {
    const el = $('banner');
    el.innerHTML = '';
    if (big) { const a = document.createElement('div'); a.className = 'b1'; a.textContent = big; a.style.color = color; el.appendChild(a); }
    if (small) { const b = document.createElement('div'); b.className = 'b2'; b.textContent = small; el.appendChild(b); }
    clearTimeout(this.bannerTimer);
    if (ms) this.bannerTimer = setTimeout(() => { el.innerHTML = ''; this.opts.onBannerEnd && this.opts.onBannerEnd(); }, ms);
  }

  // game events that matter to the pilot
  event(e) {
    const me = this.meId;
    switch (e.e) {
      case 'count': this.banner(String(e.n), '', 900); sfx.beep(); break;
      case 'go': this.banner('GO!', '', 700, '#8BE36B'); sfx.go(); break;
      case 'golden': this.banner('GOLDEN GOAL', 'Next goal wins', 2200, '#F2C230'); break;
      case 'goal': {
        const t = TEAMS[e.tm], nm = this.names[e.tm] || t.name;
        this.banner('GOAL!', e.id === me ? 'You scored!' : e.n && e.n !== 'BOT' ? `${e.n} scores for ${nm}` : `${nm} scores`, 2300, t.light);
        if (this.world) this.world.goal(e.tm);
        sfx.goal();
        vibrate(e.tm === this.myTeam ? [60, 40, 60, 40, 120] : 200);
        break;
      }
      case 'crash':
        if (e.id === me) { this.banner('CRASHED!', 'Motors off · rebooting…', 1300, '#FFB347'); sfx.crash(); vibrate([40, 30, 90]); }
        else if (e.by === me) { this.banner('', 'You knocked a rival out!', 1000); sfx.bump(); vibrate(20); }
        break;
      case 'grab':
        if (e.id === me) {
          this.banner(e.from ? '★ PASSED TO YOU!' : '★ GOT IT!', `Fly it through the ${this.names[1 - this.myTeam] || 'other'} hoop`, 1500, '#FFD45A');
          sfx.grab(); vibrate(25);
        }
        break;
      case 'drop':
        if (e.id === me) {
          const why = { crash: 'You crashed', fumble: 'A rival knocked it loose', timeout: 'Held too long: 12 seconds max', left: '' }[e.why] || '';
          this.banner('★ LOST', why, 1400, '#FFB347'); sfx.drop();
        }
        break;
      case 'practice':
        if (e.id === me) { this.banner('THROUGH!', 'Warm-up goal. It counts once the match starts.', 1500, '#8BE36B'); sfx.grab(); }
        break;
      case 'starHome': this.banner('', 'The ★ went back to the middle', 1100); break;
      case 'bump': break;
    }
  }
}
