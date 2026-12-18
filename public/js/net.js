// Connection to the game server, with automatic reconnect, plus a snapshot
// buffer that smooths 30 updates a second into 60 fps movement.

import { PHASE } from '/shared/field.js';

export class Net {
  constructor(h) {
    this.h = h;
    this.retry = 0;
    this.rtt = 0;          // round trip to the server in ms (0 until measured)
    this.rttN = 0;
    this.open();
    setInterval(() => this.ping(), 2000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && (!this.ws || this.ws.readyState > 1)) this.open();
    });
  }
  ping() { this.send({ t: 'ping', c: performance.now() }); }
  open() {
    clearTimeout(this.timer);
    if (this.ws && this.ws.readyState <= 1) return;
    const url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
    let ws;
    try { ws = new WebSocket(url); } catch { this.later(); return; }
    this.ws = ws;
    ws.onopen = () => { this.retry = 0; this.ping(); this.h.open && this.h.open(); };
    ws.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.t === 'pong') {
        const r = performance.now() - m.c;
        if (r >= 0 && r < 5000) this.rtt = this.rttN++ ? this.rtt + (r - this.rtt) * 0.3 : r;
        return;
      }
      if (m.t === 'hi') {
        // a different boot id: the server restarted (a redeploy or a wake-up), its game starts afresh
        const restarted = !!this.boot && m.boot !== this.boot;
        this.boot = m.boot;
        if (restarted && this.h.restart) this.h.restart();
        return;
      }
      this.h.msg(m);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.h.close && this.h.close();
      this.later();
    };
  }
  later() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.open(), Math.min(3000, 250 * 2 ** this.retry++));
  }
  send(o) {
    if (this.ws && this.ws.readyState === 1) { this.ws.send(JSON.stringify(o)); return true; }
    return false;
  }
  get ok() { return !!this.ws && this.ws.readyState === 1; }
}

// Script errors on a real phone are invisible to us, so send the first few to the
// server, which prints them in its log. Returns report(err, where) for try/catch blocks.
export function errorReporter(net) {
  let n = 0;
  const report = (err, where) => {
    console.error(err);
    if (n++ >= 5) return;
    const m = err && err.message ? err.message : String(err);
    const stack = err && err.stack ? String(err.stack).split('\n').slice(0, 4).join(' < ') : '';
    net.send({ t: 'err', m, at: `${where || ''} ${stack}`.trim(), ua: navigator.userAgent });
  };
  addEventListener('error', (e) => report(e.error || e.message, 'page'));
  addEventListener('unhandledrejection', (e) => report(e.reason, 'promise'));
  return report;
}

// Holds recent snapshots and returns a smoothly interpolated state, drawn a
// little in the past so there is always a newer snapshot to move towards.
export class Interp {
  constructor(delay = 75) {
    this.snaps = [];
    this.offs = [];
    this.off = null;
    this.delay = delay;
  }
  reset() { this.snaps = []; this.offs = []; this.off = null; }
  push(s) {
    const t = performance.now();
    // the server's clock went back a long way: it restarted, so the old snapshots mean nothing now
    const last = this.snaps[this.snaps.length - 1];
    if (last && s.k < last.k - 3000) this.reset();
    const o = t - s.k;
    this.offs.push([t, o]);
    while (this.offs.length > 1 && t - this.offs[0][0] > 3000) this.offs.shift();
    let mn = Infinity;
    for (const [, v] of this.offs) if (v < mn) mn = v;
    if (this.off === null || Math.abs(mn - this.off) > 1000) this.off = mn;
    else this.off += (mn - this.off) * 0.08;
    const S = this.snaps;
    if (S.length && s.k <= S[S.length - 1].k) return;
    S.push(s);
    if (S.length > 40) S.shift();
  }
  latest() { return this.snaps[this.snaps.length - 1] || null; }
  sample() {
    const S = this.snaps;
    if (!S.length) return null;
    const rt = performance.now() - this.off - this.delay;
    let i = S.length - 1;
    if (rt >= S[i].k || S.length === 1) {
      // nothing newer yet (a late packet): carry on along the last velocities for a moment
      const ahead = Math.min(120, rt - S[i].k);
      return ahead > 2 ? extrapolate(S[i], ahead / 1000) : S[i];
    }
    while (i > 0 && S[i - 1].k > rt) i--;
    if (i === 0) return S[0];
    const a = S[i - 1], b = S[i];
    const f = Math.min(1, Math.max(0, (rt - a.k) / ((b.k - a.k) || 1)));
    return mix(a, b, f);
  }
}

export function rosterMap(list) {
  const m = new Map();
  for (const r of list || []) m.set(r.id, r);
  return m;
}

function lerpAng(a, b, f) {
  let d = b - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return a + d * f;
}

// drone: [id, x, y, z, vx, vy, vz, yaw, flags, leanX*10, leanY*10]; Star: [x, y, z, carrier, secondsLeft]
const LERP = [1, 2, 3, 4, 5, 6, 9, 10];
function mix(a, b, f) {
  const byId = new Map();
  for (const d of a.d) byId.set(d[0], d);
  const d = b.d.map((q) => {
    const p = byId.get(q[0]);
    if (!p) return q;
    if (Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) + Math.abs(p[3] - q[3]) > 300) return q;   // kick-off teleport
    const o = q.slice();
    for (const k of LERP) o[k] = p[k] + (q[k] - p[k]) * f;
    o[7] = lerpAng(p[7], q[7], f);
    return o;
  });
  const sa = a.st, sb = b.st;
  const jump = sa[3] !== sb[3] || Math.abs(sa[0] - sb[0]) + Math.abs(sa[1] - sb[1]) + Math.abs(sa[2] - sb[2]) > 300;
  const st = jump ? sb : [sa[0] + (sb[0] - sa[0]) * f, sa[1] + (sb[1] - sa[1]) * f, sa[2] + (sb[2] - sa[2]) * f, sb[3], sb[4]];
  return { ...b, d, st };
}

function extrapolate(s, sec) {
  if (s.pz || s.p === PHASE.COUNTDOWN || s.p === PHASE.GOAL) return s;   // only while drones fly freely
  const d = s.d.map((q) => {
    const o = q.slice();
    o[1] += q[4] * sec; o[2] += q[5] * sec; o[3] += q[6] * sec;
    return o;
  });
  return { ...s, d };
}
