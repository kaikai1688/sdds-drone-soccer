// A flat map of the arena on a 2D canvas. Two uses:
//  - the round radar in the corner of the phone screen, centred on your drone
//    and turned so that "up" is the way the camera looks;
//  - the whole view, seen from above, on devices that can't run WebGL.

import { ARENA, DRONE_R, STAR_R, RING, ringX, TEAMS, F_CRASH, F_STAR } from '/shared/field.js';

const { L, W, H, CORNER_R } = ARENA;
const CREASE_R = 170;

function rrect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

function starPath(c, x, y, r) {
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 - Math.PI / 2, rr = i % 2 ? r * 0.45 : r;
    if (i) c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); else c.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  c.closePath();
}

export class Radar {
  // opts.full: draw the whole arena; otherwise a round radar `range` units across from the centre
  constructor(canvas, opts = {}) {
    this.cv = canvas;
    this.c = canvas.getContext('2d');
    this.full = !!opts.full;
    this.range = opts.range || 900;
    this.w = 0; this.h = 0; this.dpr = 1;
    this.sweep = 0;
  }

  resize() {
    const w = this.cv.clientWidth, h = this.cv.clientHeight;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (w === this.w && h === this.h && dpr === this.dpr) return;
    this.w = w; this.h = h; this.dpr = dpr;
    this.cv.width = Math.max(1, Math.round(w * dpr));
    this.cv.height = Math.max(1, Math.round(h * dpr));
  }

  // o: { st: snapshot, roster: Map, meId, me: {x, y, z, yaw} (your drone, may be predicted),
  //      yaw: the world direction that points up on screen, hl: { target, danger }, dt }
  draw(o) {
    this.resize();
    const { c, w, h, dpr } = this;
    if (!w || !h) return;
    const st = o.st;
    const yaw = o.yaw ?? -Math.PI / 2;
    const f0 = Math.cos(yaw), f1 = Math.sin(yaw), r0 = -f1, r1 = f0;
    let k, cx, cy, ox = w / 2, oy = h / 2, R = 0;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    if (this.full) {
      // fit the whole (turned) arena with a margin
      const bw = Math.abs(L * r0) + Math.abs(W * r1), bh = Math.abs(L * f0) + Math.abs(W * f1);
      k = Math.min((w - 24) / bw, (h - 24) / bh);
      cx = L / 2; cy = W / 2;
      c.fillStyle = '#0B1420';
      c.fillRect(0, 0, w, h);
    } else {
      R = Math.min(w, h) / 2;
      k = (R - 2) / this.range;
      cx = o.me ? o.me.x : L / 2; cy = o.me ? o.me.y : W / 2;
      c.save();
      c.beginPath(); c.arc(ox, oy, R - 1, 0, Math.PI * 2);
      c.fillStyle = 'rgba(8,16,12,0.66)'; c.fill();
      c.clip();
    }
    // world (x, y) -> screen
    const sx = (x, y) => ox + ((x - cx) * r0 + (y - cy) * r1) * k;
    const sy = (x, y) => oy - ((x - cx) * f0 + (y - cy) * f1) * k;
    const world = () => c.setTransform(dpr * k * r0, -dpr * k * f0, dpr * k * r1, -dpr * k * f1,
      dpr * (ox - k * (r0 * cx + r1 * cy)), dpr * (oy + k * (f0 * cx + f1 * cy)));
    const screen = () => c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const px = 1 / k;   // one screen pixel in world units

    // the floor, centre line and goal zones
    world();
    rrect(c, 0, 0, L, W, CORNER_R);
    c.fillStyle = this.full ? '#DDE9E2' : 'rgba(220,235,226,0.10)'; c.fill();
    c.lineWidth = 2 * px; c.strokeStyle = this.full ? '#FFFFFF' : 'rgba(255,255,255,0.55)'; c.stroke();
    c.beginPath(); c.moveTo(L / 2, 0); c.lineTo(L / 2, W);
    c.strokeStyle = this.full ? '#B5CCBF' : 'rgba(255,255,255,0.22)'; c.lineWidth = 1.5 * px; c.stroke();
    const hl = o.hl || {};
    for (const side of [0, 1]) {
      const tm = TEAMS[side], x = ringX(side);
      c.beginPath(); c.arc(x, W / 2, CREASE_R, 0, Math.PI * 2);
      c.fillStyle = side ? 'rgba(216,40,63,0.16)' : 'rgba(30,158,69,0.18)'; c.fill();
      // the hoop seen from above: a bar across the arena
      c.beginPath(); c.moveTo(x, W / 2 - RING.R); c.lineTo(x, W / 2 + RING.R);
      c.lineCap = 'round';
      c.lineWidth = Math.max(RING.TUBE * 2, 5 * px);
      c.strokeStyle = hl.target === side ? '#FFD45A' : hl.danger === side ? '#FF5A5A' : tm.color;
      c.stroke();
    }

    // drones
    screen();
    const roster = o.roster;
    let meDot = null;
    if (st) {
      for (const d of st.d) {
        const id = d[0];
        const mine = id === o.meId && o.me;
        const x = mine ? o.me.x : d[1], y = mine ? o.me.y : d[2], z = mine ? o.me.z : d[3];
        const info = roster && roster.get(id);
        const tm = TEAMS[info ? info.tm : 0];
        const fl = d[8];
        const X = sx(x, y), Y = sy(x, y);
        // a little bigger the higher it flies
        const r = Math.max(this.full ? 5 : 3.2, DRONE_R * k * (0.85 + 0.35 * z / H) * (this.full ? 1 : 1.25));
        if (id === o.meId) { meDot = { X, Y, r, yaw: mine ? o.me.yaw : d[7] }; continue; }
        c.beginPath(); c.arc(X, Y, r, 0, Math.PI * 2);
        if (fl & F_CRASH) { c.strokeStyle = tm.light; c.lineWidth = 1.5; c.stroke(); }
        else { c.fillStyle = tm.color; c.fill(); c.strokeStyle = 'rgba(255,255,255,0.85)'; c.lineWidth = this.full ? 2 : 1; c.stroke(); }
        if (fl & F_STAR) { c.beginPath(); c.arc(X, Y, r + 3, 0, Math.PI * 2); c.strokeStyle = '#FFD45A'; c.lineWidth = 2; c.stroke(); }
        if (this.full && info && !info.bot) {
          c.font = '700 12px Poppins, Arial, sans-serif'; c.textAlign = 'center';
          c.fillStyle = '#101512'; c.fillText(info.n, X, Y - r - 5);
        }
      }
      // the Star
      const s = st.st;
      if (!s[3]) {
        let X = sx(s[0], s[1]), Y = sy(s[0], s[1]);
        if (!this.full) {
          // off the radar: pin it to the edge
          const dx = X - ox, dy = Y - oy, d = Math.hypot(dx, dy), lim = R - 8;
          if (d > lim) { X = ox + (dx / d) * lim; Y = oy + (dy / d) * lim; }
        }
        starPath(c, X, Y, Math.max(this.full ? 9 : 6, STAR_R * k * 1.6));
        c.fillStyle = '#FFD45A'; c.fill();
        c.strokeStyle = '#7A5200'; c.lineWidth = 1; c.stroke();
      }
    }
    // you: a white arrow
    if (meDot) {
      const { X, Y, r } = meDot;
      const a = meDot.yaw;   // heading in world space -> screen direction
      const hx = Math.cos(a) * r0 + Math.sin(a) * r1, hy = -(Math.cos(a) * f0 + Math.sin(a) * f1);
      const s = Math.max(r * 1.5, 6);
      c.beginPath();
      c.moveTo(X + hx * s * 1.4, Y + hy * s * 1.4);
      c.lineTo(X - hx * s * 0.8 - hy * s * 0.9, Y - hy * s * 0.8 + hx * s * 0.9);
      c.lineTo(X - hx * s * 0.35, Y - hy * s * 0.35);
      c.lineTo(X - hx * s * 0.8 + hy * s * 0.9, Y - hy * s * 0.8 - hx * s * 0.9);
      c.closePath();
      c.fillStyle = '#FFFFFF'; c.fill();
      c.strokeStyle = '#101512'; c.lineWidth = 1.5; c.stroke();
      if (st && st.st[3] === o.meId) { c.beginPath(); c.arc(X, Y, s + 3, 0, Math.PI * 2); c.strokeStyle = '#FFD45A'; c.lineWidth = 2; c.stroke(); }
    }
    if (!this.full) {
      // a slow radar sweep and the rim
      this.sweep = (this.sweep + (o.dt || 0.016) * 2.2) % (Math.PI * 2);
      const g = c.createLinearGradient(ox, oy, ox + Math.cos(this.sweep) * R, oy + Math.sin(this.sweep) * R);
      g.addColorStop(0, 'rgba(139,227,107,0)'); g.addColorStop(1, 'rgba(139,227,107,0.35)');
      c.beginPath(); c.moveTo(ox, oy); c.arc(ox, oy, R, this.sweep - 0.5, this.sweep); c.closePath();
      c.fillStyle = g; c.fill();
      c.restore();
      c.beginPath(); c.arc(ox, oy, R - 1, 0, Math.PI * 2);
      c.strokeStyle = 'rgba(255,255,255,0.5)'; c.lineWidth = 1.5; c.stroke();
    }
  }
}
