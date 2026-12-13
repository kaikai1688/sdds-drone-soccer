// Connection to the game server, with automatic reconnect, plus a snapshot
// buffer that smooths 30 updates a second into 60 fps movement.

export class Net {
  constructor(h) {
    this.h = h;
    this.retry = 0;
    this.rtt = 0;
    this.open();
    setInterval(() => this.send({ t: 'ping', c: performance.now() }), 4000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && (!this.ws || this.ws.readyState > 1)) this.open();
    });
  }
  open() {
    clearTimeout(this.timer);
    if (this.ws && this.ws.readyState <= 1) return;
    const url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
    let ws;
    try { ws = new WebSocket(url); } catch { this.later(); return; }
    this.ws = ws;
    ws.onopen = () => { this.retry = 0; this.h.open && this.h.open(); };
    ws.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.t === 'pong') { this.rtt = performance.now() - m.c; return; }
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

// Holds recent snapshots and returns a smoothly interpolated state.
export class Interp {
  constructor(delay = 75) {
    this.snaps = [];
    this.offs = [];
    this.off = null;
    this.delay = delay;
  }
  push(s) {
    const t = performance.now();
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
    if (rt >= S[i].k || S.length === 1) return S[i];
    while (i > 0 && S[i - 1].k > rt) i--;
    if (i === 0) return S[0];
    const a = S[i - 1], b = S[i];
    const f = Math.min(1, Math.max(0, (rt - a.k) / ((b.k - a.k) || 1)));
    return mix(a, b, f);
  }
}

function lerpAng(a, b, f) {
  let d = b - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return a + d * f;
}

function mix(a, b, f) {
  const byId = new Map();
  for (const d of a.d) byId.set(d[0], d);
  const d = b.d.map((q) => {
    const p = byId.get(q[0]);
    if (!p) return q;
    if (Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) > 260) return q;   // kick-off teleport
    return [q[0], p[1] + (q[1] - p[1]) * f, p[2] + (q[2] - p[2]) * f, lerpAng(p[3], q[3], f), q[4]];
  });
  const jump = Math.abs(a.b[0] - b.b[0]) + Math.abs(a.b[1] - b.b[1]) > 300;
  const ball = jump ? b.b : [a.b[0] + (b.b[0] - a.b[0]) * f, a.b[1] + (b.b[1] - a.b[1]) * f];
  return { ...b, b: ball, d };
}
