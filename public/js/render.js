// Draws the field, drones and ball on a canvas. Used by the big screen,
// the phones and the offline demo.

import { FIELD, DRONE_R, BALL_R, MOUTH_T, MOUTH_B, TEAMS, F_BOOST, F_STUN, F_BOT } from '/shared/field.js';

const { W, H, GOAL_D, CORNER_R } = FIELD;
const PAD = 26;
const VX0 = -GOAL_D - PAD, VY0 = -PAD, VW = W + 2 * (GOAL_D + PAD), VH = H + 2 * PAD;

const INK = '#101512';
const ICE = '#F3F8F5';
const ICE2 = '#E8F1EC';
const LINE = '#BFD4CA';

function rrPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export class Renderer {
  // opts: { mode: 'host' | 'phone', top: css px kept free at the top, bottom: css px kept free at the bottom }
  constructor(canvas, opts = {}) {
    this.c = canvas;
    this.ctx = canvas.getContext('2d');
    this.opts = Object.assign({ mode: 'host', top: 0, bottom: 0 }, opts);
    this.trails = new Map();
    this.parts = [];
    this.snow = [];
    this.flash = null;
    this.field = document.createElement('canvas');
    this.resize();
    addEventListener('resize', () => this.resize());
    // redraw the field once the club font has loaded
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => this.resize());
    if (document.fonts && document.fonts.load) document.fonts.load('86px Anton').then(() => this.resize()).catch(() => {});
    if (this.opts.mode === 'host') {
      for (let i = 0; i < 70; i++) this.snow.push(this.newFlake(true));
    }
  }

  get phone() { return this.opts.mode === 'phone'; }

  resize() {
    const cssW = this.c.clientWidth || innerWidth, cssH = this.c.clientHeight || innerHeight;
    const dpr = Math.min(devicePixelRatio || 1, this.phone ? 2 : 2);
    this.dpr = dpr;
    this.c.width = Math.round(cssW * dpr);
    this.c.height = Math.round(cssH * dpr);
    const availH = cssH - this.opts.top - this.opts.bottom;
    const s = Math.min(cssW / VW, availH / VH);
    this.s = s;
    this.ox = (cssW - VW * s) / 2 - VX0 * s;
    this.oy = this.opts.top + (availH - VH * s) / 2 - VY0 * s;
    this.cssW = cssW; this.cssH = cssH;
    this.field.width = this.c.width;
    this.field.height = this.c.height;
    this.drawField(this.field.getContext('2d'));
  }

  // pixel size for text that must stay readable on small screens
  px(world, min) { return Math.max(world * this.s, min); }

  setWorld(ctx) {
    ctx.setTransform(this.dpr * this.s, 0, 0, this.dpr * this.s, this.dpr * this.ox, this.dpr * this.oy);
  }

  drawField(ctx) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = INK;
    ctx.fillRect(0, 0, this.field.width, this.field.height);
    this.setWorld(ctx);

    // goals (nets) behind each line
    for (const side of [0, 1]) {
      const team = TEAMS[side];
      const x0 = side === 0 ? -GOAL_D : W;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(x0, MOUTH_T, GOAL_D, MOUTH_B - MOUTH_T);
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, MOUTH_T, GOAL_D, MOUTH_B - MOUTH_T);
      ctx.clip();
      ctx.strokeStyle = team.color;
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = 2;
      for (let k = -300; k < 400; k += 18) {
        ctx.beginPath(); ctx.moveTo(x0 + k, MOUTH_T); ctx.lineTo(x0 + k + 300, MOUTH_B); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x0 + k + 300, MOUTH_T); ctx.lineTo(x0 + k, MOUTH_B); ctx.stroke();
      }
      ctx.restore();
      ctx.strokeStyle = team.color;
      ctx.lineWidth = 8;
      ctx.beginPath();
      if (side === 0) { ctx.moveTo(0, MOUTH_T); ctx.lineTo(-GOAL_D, MOUTH_T); ctx.lineTo(-GOAL_D, MOUTH_B); ctx.lineTo(0, MOUTH_B); }
      else { ctx.moveTo(W, MOUTH_T); ctx.lineTo(W + GOAL_D, MOUTH_T); ctx.lineTo(W + GOAL_D, MOUTH_B); ctx.lineTo(W, MOUTH_B); }
      ctx.stroke();
    }

    // ice with mowing stripes
    ctx.save();
    rrPath(ctx, 0, 0, W, H, CORNER_R);
    ctx.fillStyle = ICE;
    ctx.fill();
    ctx.clip();
    ctx.fillStyle = ICE2;
    for (let x = 0; x < W; x += 200) ctx.fillRect(x, 0, 100, H);
    // team ends, lightly tinted
    for (const side of [0, 1]) {
      const g = ctx.createLinearGradient(side === 0 ? 0 : W, 0, side === 0 ? 420 : W - 420, 0);
      g.addColorStop(0, side === 0 ? 'rgba(30,158,69,0.16)' : 'rgba(216,40,63,0.14)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(side === 0 ? 0 : W - 420, 0, 420, H);
    }
    // markings
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H / 2 - 120); ctx.moveTo(W / 2, H / 2 + 120); ctx.lineTo(W / 2, H); ctx.stroke();
    ctx.beginPath(); ctx.arc(W / 2, H / 2, 120, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = LINE;
    for (const side of [0, 1]) {
      const bw = 250, bh = 560, gw = 95, gh = 380;
      const xb = side === 0 ? 0 : W - bw, xg = side === 0 ? 0 : W - gw;
      ctx.strokeRect(xb, H / 2 - bh / 2, bw, bh);
      ctx.strokeRect(xg, H / 2 - gh / 2, gw, gh);
      ctx.beginPath();
      ctx.arc(side === 0 ? 180 : W - 180, H / 2, 6, 0, Math.PI * 2);
      ctx.fill();
    }
    // club mark in the centre circle
    ctx.fillStyle = '#D5E3DB';
    ctx.font = '400 86px Anton, Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('SDDS', W / 2, H / 2 + 2);
    ctx.restore();

    // boards around the rink
    ctx.lineWidth = 12;
    ctx.strokeStyle = '#2A332D';
    rrPath(ctx, -6, -6, W + 12, H + 12, CORNER_R + 6);
    ctx.stroke();
    // goal mouths in team colours
    for (const side of [0, 1]) {
      ctx.strokeStyle = TEAMS[side].color;
      ctx.lineWidth = 14;
      const x = side === 0 ? -6 : W + 6;
      ctx.beginPath(); ctx.moveTo(x, MOUTH_T); ctx.lineTo(x, MOUTH_B); ctx.stroke();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(side === 0 ? 0 : W, MOUTH_T); ctx.lineTo(side === 0 ? 0 : W, MOUTH_B); ctx.stroke();
      ctx.fillStyle = TEAMS[side].dark;
      for (const y of [MOUTH_T, MOUTH_B]) {
        ctx.beginPath(); ctx.arc(side === 0 ? 0 : W, y, 11, 0, Math.PI * 2); ctx.fill();
      }
    }
  }

  newFlake(anywhere) {
    return {
      x: Math.random() * this.cssW, y: anywhere ? Math.random() * this.cssH : -10,
      r: 1 + Math.random() * 2.6, vy: 18 + Math.random() * 34, vx: -8 + Math.random() * 16, ph: Math.random() * 6,
    };
  }

  // ---------- effects ----------
  burst(x, y, colors, n = 70, speed = 520) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = speed * (0.3 + Math.random() * 0.7);
      this.parts.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1.2 + Math.random() * 0.8, t: 0,
        c: colors[i % colors.length], s: 6 + Math.random() * 8, rot: Math.random() * 6, vr: -8 + Math.random() * 16, kind: 'conf',
      });
    }
  }
  puff(x, y) {
    for (let i = 0; i < 8; i++) {
      const a = Math.random() * Math.PI * 2, v = 60 + Math.random() * 120;
      this.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.35, t: 0, c: '#FFFFFF', s: 7, kind: 'puff' });
    }
  }
  flashTeam(team) { this.flash = { c: TEAMS[team].color, t: 0 }; }

  // ---------- frame ----------
  draw(st, roster, meId, dt) {
    const ctx = this.ctx;
    const now = performance.now() / 1000;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.field, 0, 0);
    if (!st) return;
    this.setWorld(ctx);

    const drones = st.d;
    // boost trails
    for (const d of drones) {
      let tr = this.trails.get(d[0]);
      if (!tr) { tr = []; this.trails.set(d[0], tr); }
      if (d[4] & F_BOOST) tr.push({ x: d[1], y: d[2], t: now });
      while (tr.length && now - tr[0].t > 0.28) tr.shift();
    }
    for (const d of drones) {
      const tr = this.trails.get(d[0]);
      if (!tr || !tr.length) continue;
      const info = roster.get(d[0]);
      const team = TEAMS[info ? info.tm : 0];
      for (const p of tr) {
        const a = 1 - (now - p.t) / 0.28;
        ctx.globalAlpha = 0.35 * a;
        ctx.fillStyle = team.light;
        ctx.beginPath(); ctx.arc(p.x, p.y, DRONE_R * (0.6 + 0.5 * a), 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    const up = this.phone ? 1.25 : 1;
    // shadows first, so everything floats above them
    ctx.fillStyle = 'rgba(16,21,18,0.16)';
    for (const d of drones) {
      ctx.beginPath(); ctx.ellipse(d[1] + 9, d[2] + 12, DRONE_R * 1.05 * up, DRONE_R * 0.8 * up, 0, 0, Math.PI * 2); ctx.fill();
    }
    const [bx, by] = st.b;
    ctx.beginPath(); ctx.ellipse(bx + 6, by + 9, BALL_R * up, BALL_R * 0.8 * up, 0, 0, Math.PI * 2); ctx.fill();

    this.drawBall(ctx, bx, by, up);
    for (const d of drones) this.drawDrone(ctx, d, roster.get(d[0]), d[0] === meId, now, up);
    if (!this.phone) for (const d of drones) this.drawLabel(ctx, d, roster.get(d[0]));
    const me = meId ? drones.find((d) => d[0] === meId) : null;
    if (me) this.drawMe(ctx, me, roster.get(meId), now);

    // particles (world space)
    for (const p of this.parts) {
      p.t += dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vx *= Math.exp(-2.2 * dt); p.vy = p.vy * Math.exp(-2.2 * dt) + (p.kind === 'conf' ? 260 * dt : 0);
      const a = Math.max(0, 1 - p.t / p.life);
      ctx.globalAlpha = a;
      ctx.fillStyle = p.c;
      if (p.kind === 'conf') {
        p.rot += p.vr * dt;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
        ctx.restore();
      } else {
        ctx.beginPath(); ctx.arc(p.x, p.y, p.s * (1.4 - a), 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    this.parts = this.parts.filter((p) => p.t < p.life);

    // screen-space extras
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (this.flash) {
      this.flash.t += dt;
      const a = Math.max(0, 0.45 - this.flash.t * 0.6);
      if (a <= 0) this.flash = null;
      else { ctx.globalAlpha = a; ctx.fillStyle = this.flash.c; ctx.fillRect(0, 0, this.cssW, this.cssH); ctx.globalAlpha = 1; }
    }
    if (this.snow.length) {
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      for (const f of this.snow) {
        f.y += f.vy * dt; f.x += (f.vx + Math.sin(now + f.ph) * 10) * dt;
        if (f.y > this.cssH + 5) Object.assign(f, this.newFlake(false));
        ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2); ctx.fill();
      }
    }
  }

  drawBall(ctx, x, y, up) {
    const r = BALL_R * up;
    const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
    g.addColorStop(0, '#FFF1B8');
    g.addColorStop(0.45, '#F2C230');
    g.addColorStop(1, '#B98500');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = '#6E4F00'; ctx.stroke();
    // ornament band and cap
    ctx.strokeStyle = 'rgba(110,79,0,0.55)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.ellipse(x, y, r * 0.95, r * 0.32, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#9AA39E';
    ctx.fillRect(x - r * 0.28, y - r - r * 0.22, r * 0.56, r * 0.3);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath(); ctx.ellipse(x - r * 0.38, y - r * 0.42, r * 0.2, r * 0.12, -0.6, 0, Math.PI * 2); ctx.fill();
  }

  drawDrone(ctx, d, info, isMe, now, up) {
    const team = TEAMS[info ? info.tm : 0];
    const [, x, y, ang, fl] = d;
    const r = DRONE_R * up;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    const arm = r * 0.95;
    // arms
    ctx.strokeStyle = INK; ctx.lineWidth = r * 0.24; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-arm * 0.7, -arm * 0.7); ctx.lineTo(arm * 0.7, arm * 0.7);
    ctx.moveTo(-arm * 0.7, arm * 0.7); ctx.lineTo(arm * 0.7, -arm * 0.7);
    ctx.stroke();
    // rotors
    const spin = now * 38 + d[0];
    for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const cx = sx * arm * 0.7, cy = sy * arm * 0.7, rr = r * 0.46;
      ctx.fillStyle = 'rgba(255,255,255,0.72)';
      ctx.beginPath(); ctx.arc(cx, cy, rr, 0, Math.PI * 2); ctx.fill();
      ctx.lineWidth = r * 0.09; ctx.strokeStyle = team.color; ctx.stroke();
      ctx.strokeStyle = 'rgba(16,21,18,0.55)'; ctx.lineWidth = r * 0.07;
      const a = spin * (sx * sy);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * rr * 0.85, cy + Math.sin(a) * rr * 0.85);
      ctx.lineTo(cx - Math.cos(a) * rr * 0.85, cy - Math.sin(a) * rr * 0.85);
      ctx.stroke();
    }
    // body
    const bw = r * 0.95;
    ctx.fillStyle = team.color;
    rrPath(ctx, -bw / 2, -bw / 2, bw, bw, r * 0.22);
    ctx.fill();
    ctx.lineWidth = r * 0.08; ctx.strokeStyle = team.dark; ctx.stroke();
    // nose light shows which way it faces
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath(); ctx.arc(bw * 0.32, 0, r * 0.13, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    if (fl & F_STUN) {
      ctx.fillStyle = '#FFD23F';
      for (let i = 0; i < 3; i++) {
        const a = now * 6 + (i * Math.PI * 2) / 3;
        this.star(ctx, x + Math.cos(a) * r * 1.2, y - r * 0.2 + Math.sin(a) * r * 0.5, r * 0.28);
      }
    }
  }

  star(ctx, x, y, s) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = (i * Math.PI) / 5 - Math.PI / 2, rr = i % 2 ? s * 0.45 : s;
      ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    ctx.closePath(); ctx.fill();
  }

  drawLabel(ctx, d, info) {
    if (!info) return;
    const team = TEAMS[info.tm];
    const name = info.bot ? 'BOT' : info.n;
    const fs = 21;
    ctx.font = `600 ${fs}px Poppins, Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const w = ctx.measureText(name).width + 18;
    const x = d[1], y = d[2] - DRONE_R - 22;
    ctx.globalAlpha = info.bot ? 0.7 : 0.95;
    ctx.fillStyle = team.dark;
    rrPath(ctx, x - w / 2, y - fs * 0.72, w, fs * 1.44, 9);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(name, x, y + 1);
  }

  drawMe(ctx, d, info, now) {
    const x = d[1], y = d[2];
    const pulse = 0.5 + 0.5 * Math.sin(now * 6);
    const r = DRONE_R * (this.phone ? 1.25 : 1);
    ctx.lineWidth = this.phone ? 7 : 5;
    ctx.strokeStyle = '#FFD23F';
    ctx.globalAlpha = 0.65 + 0.35 * pulse;
    ctx.beginPath(); ctx.arc(x, y, r + 12 + pulse * 4, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = 1;
    // arrow + label above
    const fs = this.px(20, 12) / this.s;
    const ay = y - r - 18;
    ctx.fillStyle = '#FFD23F';
    ctx.beginPath(); ctx.moveTo(x, ay); ctx.lineTo(x - fs * 0.5, ay - fs * 0.7); ctx.lineTo(x + fs * 0.5, ay - fs * 0.7); ctx.closePath(); ctx.fill();
    ctx.font = `700 ${fs}px Poppins, Arial, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.lineWidth = fs * 0.22; ctx.strokeStyle = INK; ctx.lineJoin = 'round';
    ctx.strokeText('YOU', x, ay - fs * 0.75);
    ctx.fillText('YOU', x, ay - fs * 0.75);
  }
}

export function rosterMap(list) {
  const m = new Map();
  for (const r of list || []) m.set(r.id, r);
  return m;
}
