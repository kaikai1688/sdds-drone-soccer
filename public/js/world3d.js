// The 3D view of the arena, shared by the big screen, the phones and the demo.
// Draws the netted arena, the two hoops, the caged drones and the Star with
// three.js, and moves the camera: a TV camera for the big screen, and a chase,
// first-person (FPV) or top camera for pilots.

import * as THREE from './vendor/three.min.js';
import {
  ARENA, DRONE_R, STAR_R, RING, HOLE_R, ringX, TEAMS, PHASE,
  F_BOOST, F_CRASH, F_STAR, F_CREASE, F_SHIELD,
} from '/shared/field.js';
import { TUNE } from '/shared/sim.js';

const { L, W, H, CORNER_R } = ARENA;
const POLE_R = 7, POLE_TOP = RING.Z - RING.R - RING.TUBE;
const UP = new THREE.Vector3(0, 1, 0);
const WHITE = new THREE.Color('#FFFFFF'), WARM = new THREE.Color('#FFF6D8'), GOLD = new THREE.Color('#FFD45A'), DANGER = new THREE.Color('#FF5A5A');

// sim (x along, y across, z up) -> three (x right, y up, z towards the TV camera)
const toV = (x, y, z, out) => out.set(x - L / 2, z, y - W / 2);

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);
function angDiff(a, b) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// Rounded rectangle path (canvas roundRect is missing on older iPhones).
function rrect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Join indexed geometries (already moved into place) into one, optionally
// painting each part one colour so a single draw call shows several colours.
function merge(parts) {
  let nv = 0, ni = 0;
  for (const p of parts) { nv += p.geo.attributes.position.count; ni += p.geo.index.count; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 3);
  const idx = new Uint32Array(ni);
  let ov = 0, oi = 0;
  for (const p of parts) {
    const g = p.geo, n = g.attributes.position.count;
    pos.set(g.attributes.position.array, ov * 3);
    nor.set(g.attributes.normal.array, ov * 3);
    const c = new THREE.Color(p.color || '#ffffff');
    for (let i = 0; i < n; i++) { col[(ov + i) * 3] = c.r; col[(ov + i) * 3 + 1] = c.g; col[(ov + i) * 3 + 2] = c.b; }
    const gi = g.index.array;
    for (let i = 0; i < gi.length; i++) idx[oi + i] = gi[i] + ov;
    ov += n; oi += gi.length;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}
const placed = (geo, { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0 } = {}) => {
  geo.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
  geo.translate(x, y, z);
  return geo;
};

// Points along the arena's rounded-rectangle outline, about `step` apart.
function outline(step, inset = 0) {
  const pts = [];
  const r = CORNER_R - inset, x0 = inset, y0 = inset, x1 = L - inset, y1 = W - inset;
  const seg = (ax, ay, bx, by) => {
    const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / step));
    for (let i = 0; i < n; i++) pts.push([ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n]);
  };
  const arc = (cx, cy, a0) => {
    const n = Math.max(2, Math.round((Math.PI / 2) * r / step));
    for (let i = 0; i < n; i++) { const a = a0 + (Math.PI / 2) * (i / n); pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); }
  };
  seg(x0 + CORNER_R - inset, y0, x1 - CORNER_R + inset, y0); arc(x1 - r, y0 + r, -Math.PI / 2);
  seg(x1, y0 + CORNER_R - inset, x1, y1 - CORNER_R + inset); arc(x1 - r, y1 - r, 0);
  seg(x1 - CORNER_R + inset, y1, x0 + CORNER_R - inset, y1); arc(x0 + r, y1 - r, Math.PI / 2);
  seg(x0, y1 - CORNER_R + inset, x0, y0 + CORNER_R - inset); arc(x0 + r, y0 + r, Math.PI);
  return pts;
}

// ---------- particles (boost trails, sparks, confetti) ----------
class Particles {
  constructor(parent, max, size, map, additive) {
    this.max = max; this.n = 0; this.additive = additive;
    this.pos = new Float32Array(max * 3); this.col = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3); this.base = new Float32Array(max * 3);
    this.age = new Float32Array(max); this.life = new Float32Array(max); this.grav = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    this.pa = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.ca = new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.pa);
    g.setAttribute('color', this.ca);
    g.setDrawRange(0, 0);
    this.points = new THREE.Points(g, new THREE.PointsMaterial({
      size, map, vertexColors: true, transparent: true, depthWrite: false, sizeAttenuation: true,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, alphaTest: additive ? 0 : 0.3,
    }));
    this.points.frustumCulled = false;
    parent.add(this.points);
  }
  emit(p, vx, vy, vz, color, life, grav = 0) {
    if (this.n >= this.max) return;
    const i = this.n++, j = i * 3;
    this.pos[j] = p.x; this.pos[j + 1] = p.y; this.pos[j + 2] = p.z;
    this.vel[j] = vx; this.vel[j + 1] = vy; this.vel[j + 2] = vz;
    this.base[j] = color.r; this.base[j + 1] = color.g; this.base[j + 2] = color.b;
    this.age[i] = 0; this.life[i] = life; this.grav[i] = grav;
  }
  update(dt) {
    let i = 0;
    while (i < this.n) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) {
        const last = --this.n;
        if (i !== last) {
          for (let k = 0; k < 3; k++) {
            this.pos[i * 3 + k] = this.pos[last * 3 + k]; this.vel[i * 3 + k] = this.vel[last * 3 + k];
            this.base[i * 3 + k] = this.base[last * 3 + k];
          }
          this.age[i] = this.age[last]; this.life[i] = this.life[last]; this.grav[i] = this.grav[last];
        }
        continue;
      }
      const j = i * 3, f = Math.exp(-1.8 * dt);
      this.vel[j] *= f; this.vel[j + 2] *= f; this.vel[j + 1] = this.vel[j + 1] * f - this.grav[i] * dt;
      this.pos[j] += this.vel[j] * dt; this.pos[j + 1] += this.vel[j + 1] * dt; this.pos[j + 2] += this.vel[j + 2] * dt;
      if (this.pos[j + 1] < 2) { this.pos[j + 1] = 2; this.vel[j + 1] = 0; }
      const fade = this.additive ? 1 - this.age[i] / this.life[i] : 1;
      this.col[j] = this.base[j] * fade; this.col[j + 1] = this.base[j + 1] * fade; this.col[j + 2] = this.base[j + 2] * fade;
      i++;
    }
    this.points.geometry.setDrawRange(0, this.n);
    if (this.n) { this.pa.needsUpdate = true; this.ca.needsUpdate = true; }
  }
}

// ---------- one drone ----------
class DroneView {
  constructor(w, id) {
    this.w = w;
    this.id = id;
    this.team = -1; this.name = null; this.bot = false;
    this.root = new THREE.Group();           // position
    this.body = new THREE.Group();           // heading, lean and tumble
    this.root.add(this.body);
    const G = w.geo;
    this.cage = new THREE.LineSegments(G.cage, w.mat.cage[0]);
    this.shell = new THREE.Mesh(G.shell, w.mat.shell[0]);
    this.belt = new THREE.Mesh(G.belt, w.mat.belt[0]);
    this.frame = new THREE.Mesh(G.frame[0], w.mat.frame);
    this.body.add(this.shell, this.cage, this.belt, this.frame);
    this.shield = new THREE.Mesh(G.shield, w.mat.shield);
    this.shield.visible = false;
    this.root.add(this.shield);
    w.scene.add(this.root);
    this.label = null;
    this.spin = Math.random() * 6;
    this.propsOn = true;
    this.z = 0;
    this.crashT = 0; this.wasCrash = false;
    this.pos = new THREE.Vector3();
    this.q = new THREE.Quaternion();
  }
  setInfo(team, name, bot) {
    if (team !== this.team) {
      this.team = team;
      const m = this.w.mat;
      this.cage.material = m.cage[team]; this.shell.material = m.shell[team];
      this.belt.material = m.belt[team]; this.frame.geometry = this.w.geo.frame[team];
    }
    if (name !== this.name || bot !== this.bot || team !== this.labelTeam) {
      this.name = name; this.bot = bot; this.labelTeam = team;
      this.dropLabel();
      if (!bot && name) {          // bots have no name tag: less clutter
        this.label = this.w.makeLabel(name, TEAMS[team]);
        this.label.position.y = DRONE_R + 26;
        this.root.add(this.label);
      }
    }
  }
  dropLabel() {
    if (!this.label) return;
    this.root.remove(this.label);
    this.label.material.map.dispose(); this.label.material.dispose();
    this.label = null;
  }
  remove() {
    this.w.scene.remove(this.root);
    this.dropLabel();
  }
}

export class World3D {
  // opts.kind: 'host' (big screen) or 'pilot' (phone or demo)
  constructor(canvas, opts = {}) {
    this.kind = opts.kind || 'host';
    const host = this.kind === 'host';
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: host, powerPreference: 'high-performance' });
    this.maxPR = Math.min(window.devicePixelRatio || 1, 2);
    this.pr = host ? this.maxPR : Math.min(this.maxPR, 1.5);
    this.renderer.setPixelRatio(this.pr);
    this.frameMs = 16; this.slowT = 0; this.fastT = 0;
    canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());

    const scene = this.scene = new THREE.Scene();
    scene.background = new THREE.Color('#0B1420');
    scene.fog = new THREE.Fog('#0B1420', host ? 2600 : 1500, host ? 6000 : 4200);
    this.camera = new THREE.PerspectiveCamera(40, 1, 8, 9000);
    this.camPos = new THREE.Vector3(0, 950, 1550);
    this.camLook = new THREE.Vector3(0, 80, 0);
    this.camera.position.copy(this.camPos);
    this.camUp = new THREE.Vector3(0, 1, 0);
    this.shake = 0;
    this.followX = 0;

    scene.add(new THREE.HemisphereLight('#DCEBFF', '#2C3A31', 1.6));
    const sun = new THREE.DirectionalLight('#FFFFFF', 1.9);
    sun.position.set(400, 1200, 500);
    scene.add(sun);

    this.tmp = new THREE.Vector3(); this.tmp2 = new THREE.Vector3(); this.tmpC = new THREE.Color();
    this.makeAssets();
    this.buildArena();
    this.buildHoops();
    this.buildStar();
    this.buildSurroundings();
    this.sparks = new Particles(scene, 700, host ? 12 : 10, this.dotTex, true);
    this.confetti = new Particles(scene, 500, host ? 16 : 13, this.flakeTex, false);
    this.drones = new Map();
    const MAXD = 16;
    this.propMesh = new THREE.InstancedMesh(this.geo.prop, this.mat.prop, MAXD * 4);
    this.shadowMesh = new THREE.InstancedMesh(this.geo.shadow, this.mat.shadow, MAXD);
    for (const m of [this.propMesh, this.shadowMesh]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.count = 0; m.frustumCulled = false;
      scene.add(m);
    }
    this.shadowMesh.renderOrder = 1;
    this.m4 = new THREE.Matrix4(); this.m4b = new THREE.Matrix4(); this.q2 = new THREE.Quaternion();
    this.v3 = new THREE.Vector3(); this.s3 = new THREE.Vector3(1, 1, 1);
    this.propLocal = this.geo.propAt.map(([px, pz]) => new THREE.Matrix4().makeTranslation(px, 6, pz).multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2)));
    this.time = 0;
    this.lobbyA = 0;
    this.viewYaw = -Math.PI / 2;
    this.resize();
  }

  // ---------- assets ----------
  makeAssets() {
    const host = this.kind === 'host';
    this.dotTex = canvasTex(64, 64, (c) => {
      const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,0.8)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g; c.fillRect(0, 0, 64, 64);
    });
    this.flakeTex = canvasTex(32, 32, (c) => { c.fillStyle = '#fff'; c.beginPath(); c.arc(16, 16, 14, 0, Math.PI * 2); c.fill(); });
    const propTex = canvasTex(64, 64, (c) => {
      // a spinning propeller looks like a soft disc with two faint blades
      const g = c.createRadialGradient(32, 32, 4, 32, 32, 31);
      g.addColorStop(0, 'rgba(255,255,255,0.15)'); g.addColorStop(0.8, 'rgba(255,255,255,0.32)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g; c.beginPath(); c.arc(32, 32, 31, 0, Math.PI * 2); c.fill();
      c.fillStyle = 'rgba(30,36,33,0.55)';
      c.beginPath(); c.ellipse(32, 32, 30, 4, 0.3, 0, Math.PI * 2); c.fill();
    });
    const R = DRONE_R, arm = R * 0.52;
    const propAt = [[arm, arm], [arm, -arm], [-arm, arm], [-arm, -arm]];
    const frameParts = (team) => {
      const dark = '#1E2622';
      const parts = [
        { geo: placed(new THREE.BoxGeometry(R * 1.55, 2.6, 3.4), { ry: Math.PI / 4 }), color: dark },
        { geo: placed(new THREE.BoxGeometry(R * 1.55, 2.6, 3.4), { ry: -Math.PI / 4 }), color: dark },
        { geo: placed(new THREE.BoxGeometry(14, 8, 12), { y: 1 }), color: TEAMS[team].color },
        { geo: placed(new THREE.BoxGeometry(5, 3, 7), { x: 8, y: 1 }), color: '#FFFFFF' },   // camera at the front
      ];
      for (const [px, pz] of propAt) parts.push({ geo: placed(new THREE.CylinderGeometry(3.2, 3.2, 5, 10), { x: px, y: 2, z: pz }), color: dark });
      return merge(parts);
    };
    this.geo = {
      cage: new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(R, 1)),
      shell: new THREE.IcosahedronGeometry(R * 0.97, 2),
      belt: new THREE.TorusGeometry(R * 0.99, 2.1, 6, 40).rotateX(Math.PI / 2),
      frame: [frameParts(0), frameParts(1)],
      prop: new THREE.CircleGeometry(9.5, 18),
      propAt,
      shield: new THREE.IcosahedronGeometry(R * 1.32, 2),
      shadow: new THREE.CircleGeometry(R * 0.95, 22),
    };
    const team = (f) => [0, 1].map(f);
    this.mat = {
      cage: team((t) => new THREE.LineBasicMaterial({ color: new THREE.Color(TEAMS[t].light).lerp(new THREE.Color('#FFFFFF'), 0.55), transparent: true, opacity: 0.85 })),
      shell: team((t) => new THREE.MeshLambertMaterial({ color: TEAMS[t].color, transparent: true, opacity: host ? 0.3 : 0.26, depthWrite: false })),
      belt: team((t) => new THREE.MeshBasicMaterial({ color: TEAMS[t].light })),
      frame: new THREE.MeshLambertMaterial({ vertexColors: true }),
      prop: new THREE.MeshBasicMaterial({ map: propTex, transparent: true, depthWrite: false, side: THREE.DoubleSide }),
      shield: new THREE.MeshBasicMaterial({ color: '#FFFFFF', transparent: true, opacity: 0.16, depthWrite: false }),
      shadow: new THREE.MeshBasicMaterial({ color: '#0E1A14', transparent: true, opacity: 0.28, depthWrite: false }),
    };
  }

  makeLabel(text, team) {
    const host = this.kind === 'host';
    const tex = canvasTex(256, 64, (c) => {
      c.font = '700 38px Poppins, Arial, sans-serif';
      const w = Math.min(248, c.measureText(text).width + 34);
      c.globalAlpha = 0.92;
      c.fillStyle = team.dark;
      rrect(c, (256 - w) / 2, 6, w, 52, 18); c.fill();
      c.globalAlpha = 1;
      c.fillStyle = '#FFFFFF';
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(text, 128, 34, 236);
    });
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false }));
    const k = host ? 0.62 : 0.4;
    s.scale.set(256 * k, 64 * k, 1);
    s.renderOrder = 5;
    return s;
  }

  // ---------- the arena ----------
  buildArena() {
    const host = this.kind === 'host';
    const M = 90;                           // floor drawn a little beyond the nets
    const s = host ? 1.25 : 0.68;           // texture pixels per world unit
    const drawFloor = (c) => {
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.scale(s, s); c.translate(M, M);
      c.fillStyle = '#26302B'; c.fillRect(-M, -M, L + 2 * M, W + 2 * M);
      const rr = (x, y, w, h, r) => rrect(c, x, y, w, h, r);
      rr(0, 0, L, W, CORNER_R); c.fillStyle = '#EAF2ED'; c.fill();
      c.save(); rr(0, 0, L, W, CORNER_R); c.clip();
      c.fillStyle = '#E0EBE5';
      for (let x = 0; x < L; x += 200) c.fillRect(x, 0, 100, W);
      for (const side of [0, 1]) {
        const g = c.createLinearGradient(side ? L : 0, 0, side ? L - 520 : 520, 0);
        g.addColorStop(0, side ? 'rgba(216,40,63,0.20)' : 'rgba(30,158,69,0.22)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        c.fillStyle = g; c.fillRect(side ? L - 520 : 0, 0, 520, W);
      }
      c.strokeStyle = '#B5CCBF'; c.lineWidth = 6;
      c.beginPath(); c.moveTo(L / 2, 0); c.lineTo(L / 2, W / 2 - 130); c.moveTo(L / 2, W / 2 + 130); c.lineTo(L / 2, W); c.stroke();
      c.beginPath(); c.arc(L / 2, W / 2, 130, 0, Math.PI * 2); c.stroke();
      for (const side of [0, 1]) {
        const x = ringX(side), tm = TEAMS[side];
        // the hoop's goal zone, drawn on the floor below it
        c.fillStyle = side ? 'rgba(216,40,63,0.10)' : 'rgba(30,158,69,0.12)';
        c.beginPath(); c.arc(x, W / 2, 175, 0, Math.PI * 2); c.fill();
        c.setLineDash([22, 16]); c.strokeStyle = tm.color; c.lineWidth = 5;
        c.beginPath(); c.arc(x, W / 2, 175, 0, Math.PI * 2); c.stroke(); c.setLineDash([]);
        c.strokeStyle = tm.color; c.lineWidth = 9;
        c.beginPath(); c.moveTo(x, W / 2 - RING.R); c.lineTo(x, W / 2 + RING.R); c.stroke();
      }
      c.fillStyle = '#D3E2D9';
      c.font = '400 120px Anton, Impact, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText('SDDS', L / 2, W / 2 + 4);
      c.restore();
      rr(0, 0, L, W, CORNER_R); c.strokeStyle = '#FFFFFF'; c.lineWidth = 7; c.stroke();
    };
    const tex = canvasTex(Math.round((L + 2 * M) * s), Math.round((W + 2 * M) * s), drawFloor);
    tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.floorTex = tex;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(L + 2 * M, W + 2 * M), new THREE.MeshLambertMaterial({ map: tex }));
    floor.rotation.x = -Math.PI / 2;
    this.scene.add(floor);
    // redraw once the fonts have loaded (the club name uses Anton)
    if (document.fonts && document.fonts.load) {
      document.fonts.load('120px Anton').then(() => { drawFloor(tex.image.getContext('2d')); tex.needsUpdate = true; }).catch(() => {});
    }

    // the net: posts, rails and mesh lines
    const net = [], rail = [];
    const ring = outline(host ? 62 : 90);
    const push = (arr, a, b) => arr.push(a[0], a[1], a[2], b[0], b[1], b[2]);
    const P = ([x, y], z) => [x - L / 2, z, y - W / 2];
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      push(net, P(a, 0), P(a, H));
      for (let z = 70; z < H; z += 70) push(net, P(a, z), P(b, z));
      push(rail, P(a, H), P(b, H));
      push(rail, P(a, 0.5), P(b, 0.5));
    }
    // ceiling mesh
    for (let y = 75; y < W; y += 75) {
      const dy = Math.max(0, CORNER_R - Math.min(y, W - y));
      const dx = dy > 0 ? CORNER_R - Math.sqrt(Math.max(0, CORNER_R ** 2 - dy ** 2)) : 0;
      push(net, P([dx, y], H), P([L - dx, y], H));
    }
    for (let x = 75; x < L; x += 75) {
      const ddx = Math.max(0, CORNER_R - Math.min(x, L - x));
      const dy = ddx > 0 ? CORNER_R - Math.sqrt(Math.max(0, CORNER_R ** 2 - ddx ** 2)) : 0;
      push(net, P([x, dy], H), P([x, W - dy], H));
    }
    const lines = (arr, opacity) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
      return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#FFFFFF', transparent: true, opacity, depthWrite: false }));
    };
    this.scene.add(lines(net, host ? 0.13 : 0.1), lines(rail, 0.55));
    const postGeo = new THREE.CylinderGeometry(6, 6, H, 8);
    const postMat = new THREE.MeshLambertMaterial({ color: '#3A4741' });
    for (const [cx, cy, a] of [[CORNER_R, CORNER_R, 225], [L - CORNER_R, CORNER_R, 315], [L - CORNER_R, W - CORNER_R, 45], [CORNER_R, W - CORNER_R, 135]]) {
      const r = (a * Math.PI) / 180;
      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(cx + Math.cos(r) * CORNER_R - L / 2, H / 2, cy + Math.sin(r) * CORNER_R - W / 2);
      this.scene.add(post);
    }

    // Christmas lights along the top of the net
    const bulbs = outline(host ? 44 : 60);
    const bm = new THREE.InstancedMesh(new THREE.SphereGeometry(host ? 4.5 : 5.5, 8, 6), new THREE.MeshBasicMaterial(), bulbs.length);
    const m4 = new THREE.Matrix4();
    const palette = ['#FF3B3B', '#2BD65B', '#FFD23F', '#FFFFFF'].map((c) => new THREE.Color(c));
    bulbs.forEach(([x, y], i) => { m4.makeTranslation(x - L / 2, H + 4, y - W / 2); bm.setMatrixAt(i, m4); bm.setColorAt(i, palette[i % 4]); });
    this.bulbs = { mesh: bm, palette, t: 0 };
    this.scene.add(bm);
  }

  // ---------- hoops ----------
  buildHoops() {
    this.hoops = [];
    const bulbGeo = new THREE.SphereGeometry(4, 8, 6);
    for (const side of [0, 1]) {
      const tm = TEAMS[side];
      const g = new THREE.Group();
      g.position.set(ringX(side) - L / 2, 0, 0);
      const ringMesh = new THREE.Mesh(new THREE.TorusGeometry(RING.R, RING.TUBE, 14, 60),
        new THREE.MeshLambertMaterial({ color: tm.color, emissive: new THREE.Color(tm.color).multiplyScalar(0.45) }));
      ringMesh.rotation.y = Math.PI / 2;
      ringMesh.position.y = RING.Z;
      const film = new THREE.Mesh(new THREE.CircleGeometry(HOLE_R, 40),
        new THREE.MeshBasicMaterial({ color: tm.light, transparent: true, opacity: 0.07, depthWrite: false, side: THREE.DoubleSide }));
      film.rotation.y = Math.PI / 2;
      film.position.y = RING.Z;
      const n = 28;
      const bulbs = new THREE.InstancedMesh(bulbGeo, new THREE.MeshBasicMaterial(), n);
      const m4 = new THREE.Matrix4();
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        m4.makeTranslation(0, RING.Z + Math.sin(a) * (RING.R + RING.TUBE * 0.4), Math.cos(a) * (RING.R + RING.TUBE * 0.4));
        bulbs.setMatrixAt(i, m4);
        bulbs.setColorAt(i, new THREE.Color('#FFF6D8'));
      }
      const metal = new THREE.MeshLambertMaterial({ color: '#56625C' });
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(POLE_R, POLE_R, POLE_TOP, 10), metal);
      pole.position.y = POLE_TOP / 2;
      const base = new THREE.Mesh(new THREE.CylinderGeometry(40, 48, 7, 20), metal);
      base.position.y = 3.5;
      // the goal zone: a defender may only stay this close to its own hoop for 3 seconds
      const zone = new THREE.Mesh(new THREE.TorusGeometry(170, 1.6, 6, 80),
        new THREE.MeshBasicMaterial({ color: tm.light, transparent: true, opacity: 0.35, depthWrite: false }));
      zone.rotation.y = Math.PI / 2;
      zone.position.y = RING.Z;
      // ...and the zone itself: a faint bubble round the hoop
      const bubble = new THREE.Mesh(new THREE.SphereGeometry(170, 28, 18),
        new THREE.MeshBasicMaterial({ color: tm.light, transparent: true, opacity: 0.045, depthWrite: false, side: THREE.DoubleSide }));
      bubble.position.y = RING.Z;
      g.add(ringMesh, film, bulbs, pole, base, zone, bubble);
      this.scene.add(g);
      this.hoops.push({ group: g, ringMesh, film, bulbs, n, flash: 0, flashColor: new THREE.Color(), glow: 0, tm });
    }
  }

  // ---------- the Star ----------
  buildStar() {
    const shape = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + Math.PI / 2, r = i % 2 ? STAR_R * 0.45 : STAR_R * 1.08;
      if (i === 0) shape.moveTo(Math.cos(a) * r, Math.sin(a) * r); else shape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 7, bevelEnabled: true, bevelThickness: 2.5, bevelSize: 2, bevelSegments: 1 });
    geo.translate(0, 0, -3.5);
    const star = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: '#F6C83A', emissive: '#9A6A00' }));
    const glowTex = canvasTex(128, 128, (c) => {
      const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
      g.addColorStop(0, 'rgba(255,226,120,0.9)'); g.addColorStop(0.3, 'rgba(255,200,60,0.35)'); g.addColorStop(1, 'rgba(255,190,40,0)');
      c.fillStyle = g; c.fillRect(0, 0, 128, 128);
    });
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    glow.scale.set(150, 150, 1);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 9, 1, 10, 1, true),
      new THREE.MeshBasicMaterial({ color: '#FFD45A', transparent: true, opacity: 0.32, depthWrite: false, blending: THREE.AdditiveBlending }));
    const halo = new THREE.Mesh(new THREE.TorusGeometry(DRONE_R * 1.35, 2.2, 6, 40).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#FFD45A', transparent: true, opacity: 0.9 }));
    // a flat ring at a loose Star's height: how close you need to get to catch it
    const catchRing = new THREE.Mesh(new THREE.TorusGeometry(TUNE.catchXY, 1.8, 6, 48).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#FFD45A', transparent: true, opacity: 0.5, depthWrite: false }));
    const g = new THREE.Group();
    g.add(star, glow);
    this.scene.add(g, beam, halo, catchRing);
    this.star = { group: g, mesh: star, glow, beam, halo, catchRing, pos: new THREE.Vector3(), carrier: 0 };
  }

  // ---------- around the arena ----------
  buildSurroundings() {
    const host = this.kind === 'host';
    const ground = new THREE.Mesh(new THREE.CircleGeometry(6000, 40), new THREE.MeshLambertMaterial({ color: '#16211B' }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -1.5;
    this.scene.add(ground);
    // a few Christmas trees outside the net
    const spots = [[-1500, -900], [-800, -1350], [0, -1500], [800, -1350], [1500, -900], [-1750, 150], [1750, 150], [-1550, 950], [1550, 950]];
    const cone = new THREE.ConeGeometry(1, 1, 8);
    const tiers = new THREE.InstancedMesh(cone, new THREE.MeshLambertMaterial({ color: '#1B5E34' }), spots.length * 3);
    const tops = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), new THREE.MeshBasicMaterial({ color: '#FFD45A' }), spots.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3();
    spots.forEach(([x, z], i) => {
      const h = 300 + ((i * 53) % 120);
      for (let k = 0; k < 3; k++) {
        const r = (0.42 - k * 0.1) * h, y = h * (0.28 + k * 0.22);
        m4.compose(v.set(x, y, z), q, sc.set(r, h * 0.42, r));
        tiers.setMatrixAt(i * 3 + k, m4);
      }
      m4.compose(v.set(x, h * 0.95, z), q, sc.set(16, 16, 16));
      tops.setMatrixAt(i, m4);
    });
    this.scene.add(tiers, tops);
    // falling snow
    const n = host ? 520 : 260;
    const pos = new Float32Array(n * 3), spd = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 2800; pos[i * 3 + 1] = Math.random() * 1100; pos[i * 3 + 2] = (Math.random() - 0.5) * 2200;
      spd[i] = 30 + Math.random() * 45;
    }
    const g = new THREE.BufferGeometry();
    const pa = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', pa);
    const snow = new THREE.Points(g, new THREE.PointsMaterial({ size: host ? 7 : 6, map: this.flakeTex, transparent: true, opacity: 0.8, depthWrite: false, alphaTest: 0.2 }));
    snow.frustumCulled = false;
    this.scene.add(snow);
    this.snow = { pos, spd, pa, n };
  }

  // ---------- sizing and quality ----------
  resize() {
    const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight;
    if (w === this.w && h === this.h) return;
    this.w = w; this.h = h;
    this.renderer.setPixelRatio(this.pr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }
  // Lower the resolution if this device can't keep up, raise it again when it can.
  adapt(dt) {
    this.frameMs += (dt * 1000 - this.frameMs) * 0.05;
    if (this.frameMs > 30) { this.slowT += dt; this.fastT = 0; } else if (this.frameMs < 18) { this.fastT += dt; this.slowT = 0; } else { this.slowT = 0; this.fastT = 0; }
    const floor = this.frameMs > 45 ? 0.6 : 0.85;
    if (this.slowT > 2 && this.pr > floor) { this.pr = Math.max(floor, this.pr - 0.25); this.slowT = 0; this.w = 0; this.resize(); }
    if (this.fastT > 8 && this.pr < (this.kind === 'host' ? this.maxPR : Math.min(this.maxPR, 1.5))) { this.pr = Math.min(this.maxPR, this.pr + 0.25); this.fastT = 0; this.w = 0; this.resize(); }
  }
  setFov(hDeg) {
    const a = this.camera.aspect;
    const v = clamp((2 * Math.atan(Math.tan((hDeg * Math.PI) / 360) / a) * 180) / Math.PI, 42, 80);
    if (Math.abs(v - this.camera.fov) > 0.05) { this.camera.fov = v; this.camera.updateProjectionMatrix(); }
  }

  // ---------- effects ----------
  goal(team) {
    const side = 1 - team, h = this.hoops[side];
    this.lastGoalSide = side;
    h.flash = 2.6; h.flashColor.set(TEAMS[team].light);
    const p = toV(ringX(side), W / 2, RING.Z, this.tmp);
    const cols = [TEAMS[team].color, TEAMS[team].light, '#FFFFFF', '#F2C230'].map((c) => new THREE.Color(c));
    for (let i = 0; i < 160; i++) {
      const a = Math.random() * Math.PI * 2, e = (Math.random() - 0.3) * 1.2, v = 220 + Math.random() * 380;
      this.confetti.emit(p, Math.cos(a) * Math.cos(e) * v, Math.sin(e) * v + 180, Math.sin(a) * Math.cos(e) * v, cols[i % 4], 1.8 + Math.random() * 1.2, 260);
    }
    this.shake = this.kind === 'host' ? 1 : 0.4;
  }
  burstAt(id, color, n, speed) {
    const v = this.drones.get(id);
    if (!v) return;
    const c = new THREE.Color(color);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, e = (Math.random() - 0.5) * 2, s = speed * (0.4 + Math.random() * 0.6);
      this.sparks.emit(v.pos, Math.cos(a) * s, e * s * 0.6, Math.sin(a) * s, c, 0.35 + Math.random() * 0.3, 300);
    }
  }
  crash(id) { this.burstAt(id, '#FFB347', 26, 380); }
  grab(id) { this.burstAt(id, '#FFD45A', 18, 200); }

  // Where a point in the arena shows up on screen (CSS pixels), and whether it is behind the camera.
  project(x, y, z) {
    const v = toV(x, y, z, this.tmp2).project(this.camera);
    const behind = v.z > 1;
    return { x: (v.x * 0.5 + 0.5) * this.w, y: (-v.y * 0.5 + 0.5) * this.h, behind, on: !behind && Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1 };
  }

  // ---------- one frame ----------
  // o: { st: snapshot, roster: Map, meId, me: predicted own drone {x,y,z,yaw,lx,ly,fl}, view: 'tv'|'chase'|'fpv'|'top',
  //      myTeam, dt, hl: { target: hoop side to fly through or -1, danger: hoop side under attack or -1 } }
  frame(o) {
    const dt = Math.min(0.1, o.dt || 0.016);
    this.time += dt;
    this.adapt(dt);
    this.resize();
    const st = o.st;
    const roster = o.roster || new Map();
    const seen = new Set();
    let meView = null;
    this.nProps = 0; this.nShadows = 0;
    if (st) {
      for (const d of st.d) {
        const id = d[0];
        seen.add(id);
        let v = this.drones.get(id);
        if (!v) { v = new DroneView(this, id); this.drones.set(id, v); }
        const info = roster.get(id);
        v.setInfo(info ? info.tm : 0, info ? info.n : '', info ? !!info.bot : true);
        const mine = id === o.meId && o.me;
        const s = mine ? o.me : { x: d[1], y: d[2], z: d[3], yaw: d[7], fl: d[8], lx: d[9] / 10, ly: d[10] / 10, vx: d[4], vy: d[5], vz: d[6] };
        this.placeDrone(v, s, dt, id === o.meId, o.view);
        if (id === o.meId) meView = v;
      }
    }
    for (const [id, v] of this.drones) if (!seen.has(id)) { v.remove(); this.drones.delete(id); }
    this.propMesh.count = this.nProps; this.propMesh.instanceMatrix.needsUpdate = true;
    this.shadowMesh.count = this.nShadows; this.shadowMesh.instanceMatrix.needsUpdate = true;

    this.placeStar(st, dt);
    this.animate(dt, o.hl);
    this.sparks.update(dt);
    this.confetti.update(dt);
    if (this.kind === 'host' || !meView) this.tvCamera(st, dt);
    else this.pilotCamera(meView, o, dt);
    this.renderer.render(this.scene, this.camera);
  }

  placeDrone(v, s, dt, isMe, view) {
    const fl = s.fl | 0;
    toV(s.x, s.y, s.z, v.pos);
    v.root.position.copy(v.pos);
    const crashed = !!(fl & F_CRASH);
    if (crashed && !v.wasCrash) { v.crashT = 0; this.crash(v.id); }
    v.wasCrash = crashed;
    // heading + lean (nose dips the way it accelerates, banks into turns) or a tumble when crashed
    const yaw = s.yaw;
    if (crashed) {
      v.crashT += dt;
      v.body.rotation.set(v.crashT * 9, -yaw, v.crashT * 5);
    } else {
      const k = 0.42, bank = (s.bank || 0) * 0.5;
      // sideways lean from a turn: along the drone's right-hand side
      const lx = s.lx - Math.sin(yaw) * bank, ly = s.ly + Math.cos(yaw) * bank;
      this.tmp.set(lx * k, 1, ly * k).normalize();
      v.q.setFromUnitVectors(UP, this.tmp);
      v.body.quaternion.setFromAxisAngle(UP, -yaw).premultiply(v.q);
    }
    // props spin (they stop when crashed); all props are one instanced mesh
    const showBody = !(isMe && view === 'fpv');
    v.body.visible = showBody;
    if (!crashed && showBody && this.nProps + 4 <= this.propMesh.instanceMatrix.count) {
      v.spin += 32 * dt;
      this.m4.compose(v.pos, v.body.quaternion, this.s3);
      for (let i = 0; i < 4; i++) {
        this.m4b.makeRotationZ(i % 2 ? v.spin : -v.spin);
        this.m4b.premultiply(this.propLocal[i]).premultiply(this.m4);
        this.propMesh.setMatrixAt(this.nProps++, this.m4b);
      }
    }
    // belt glow: brighter when boosting, blinking in the goal zone, dark when crashed
    v.belt.visible = !crashed && !((fl & F_CREASE) && Math.floor(this.time * 7) % 2);
    v.belt.scale.setScalar(fl & F_BOOST ? 1.08 : 1);
    v.shield.visible = !!(fl & F_SHIELD) || (!!(fl & F_STAR) && this.gripping);
    if (v.label) v.label.visible = !(isMe && this.kind !== 'host');
    // shadow on the floor: bigger and softer the higher it flies
    if (this.nShadows < this.shadowMesh.instanceMatrix.count) {
      const sc = 1 + (s.z - DRONE_R) / 900;
      this.m4.makeRotationX(-Math.PI / 2).scale(this.v3.set(sc, sc, sc)).setPosition(v.pos.x, 0.8, v.pos.z);
      this.shadowMesh.setMatrixAt(this.nShadows++, this.m4);
    }
    // boost trail
    if (fl & F_BOOST) {
      const c = this.tmpC.set(TEAMS[v.team].light);
      for (let i = 0; i < 2; i++) {
        this.sparks.emit(v.pos, (Math.random() - 0.5) * 60 - (s.vx || 0) * 0.15, (Math.random() - 0.5) * 60, (Math.random() - 0.5) * 60 - (s.vy || 0) * 0.15, c, 0.35, 0);
      }
    }
  }

  placeStar(st, dt) {
    const S = this.star;
    if (!st) { S.group.visible = S.beam.visible = S.halo.visible = S.catchRing.visible = false; return; }
    const [sx, sy, sz, carrier] = st.st;
    const cv = carrier ? this.drones.get(carrier) : null;
    if (carrier !== S.carrier) { if (carrier) this.grab(carrier); S.carrier = carrier; }
    if (cv) S.pos.copy(cv.pos).y += DRONE_R + STAR_R * 0.9;
    else toV(sx, sy, sz, S.pos).y += Math.sin(this.time * 2.4) * 5;
    S.group.position.copy(S.pos);
    S.group.visible = true;
    S.mesh.rotation.y += dt * (cv ? 3.2 : 1.6);
    S.glow.material.opacity = 0.75 + Math.sin(this.time * 5) * 0.2;
    // a beam of light down to the floor shows where a loose Star is from anywhere
    S.beam.visible = !cv && st.p !== PHASE.GOAL;
    if (S.beam.visible) { S.beam.scale.y = Math.max(1, S.pos.y); S.beam.position.set(S.pos.x, S.pos.y / 2, S.pos.z); }
    S.catchRing.visible = S.beam.visible;
    if (S.catchRing.visible) {
      S.catchRing.position.copy(S.pos);
      S.catchRing.scale.setScalar(1 + Math.sin(this.time * 3) * 0.06);
    }
    S.halo.visible = !!cv;
    if (cv) { S.halo.position.copy(cv.pos); S.halo.rotation.y += dt * 2; }
    this.gripping = !!cv && st.st[4] > 11;   // just grabbed: shield bubble
  }

  animate(dt, hl) {
    // twinkling lights on the net
    const B = this.bulbs;
    B.t += dt;
    if (B.t > 0.12) {
      B.t = 0;
      const n = B.mesh.count;
      for (let k = 0; k < 6; k++) {
        const i = (Math.random() * n) | 0;
        B.mesh.setColorAt(i, this.tmpC.copy(B.palette[i % 4]).multiplyScalar(0.35 + Math.random() * 0.65));
      }
      B.mesh.instanceColor.needsUpdate = true;
    }
    // hoops: flash after a goal, glow for the hoop you should fly through
    for (let side = 0; side < 2; side++) {
      const h = this.hoops[side];
      const want = hl && hl.target === side ? 1 : hl && hl.danger === side ? 0.6 : 0;
      h.glow += (want - h.glow) * ease(6, dt);
      h.flash = Math.max(0, h.flash - dt);
      const pulse = 0.5 + 0.5 * Math.sin(this.time * 7);
      h.film.material.opacity = h.flash > 0 ? 0.25 + 0.25 * pulse : 0.07 + h.glow * (0.12 + 0.14 * pulse);
      if (h.flash > 0 || h.glow > 0.02 || h.lit) {
        for (let i = 0; i < h.n; i++) {
          if (h.flash > 0) this.tmpC.copy((i + Math.floor(this.time * 12)) % 2 ? h.flashColor : WHITE);
          else if (h.glow > 0.02) this.tmpC.copy(hl && hl.danger === side ? DANGER : GOLD).lerp(WARM, 1 - h.glow * pulse);
          else this.tmpC.copy(WARM);
          h.bulbs.setColorAt(i, this.tmpC);
        }
        h.bulbs.instanceColor.needsUpdate = true;
        h.lit = h.flash > 0 || h.glow > 0.02;
      }
    }
    // snow
    const S = this.snow;
    for (let i = 0; i < S.n; i++) {
      const j = i * 3;
      S.pos[j + 1] -= S.spd[i] * dt;
      S.pos[j] += Math.sin(this.time * 0.7 + i) * 9 * dt;
      if (S.pos[j + 1] < 0) S.pos[j + 1] += 1100;
    }
    S.pa.needsUpdate = true;
  }

  // ---------- cameras ----------
  // Big screen: a TV camera above the near side that drifts towards the Star,
  // and swoops to the hoop after a goal.
  tvCamera(st, dt) {
    this.setFov(this.camera.aspect > 1.2 ? 60 : 76);
    this.camUp.set(0, 1, 0);
    const S = this.star;
    const pos = this.tmp, look = this.tmp2;
    const p = st ? st.p : PHASE.LOBBY;
    if (p === PHASE.LOBBY || p === PHASE.END) {
      // attract mode: a slow orbit round the arena
      this.lobbyA += dt * 0.07;
      const a = this.lobbyA;
      pos.set(Math.sin(a) * 1650, 760, Math.cos(a) * 1650);
      look.set(0, 160, 0);
      this.moveCam(pos, look, dt, 1.5, 2);
      this.viewYaw = Math.atan2(-Math.cos(a), -Math.sin(a));
      return;
    }
    this.lobbyA = Math.atan2(this.camPos.x, this.camPos.z);
    const fx = clamp(S.pos.x * 0.45, -300, 300);
    this.followX += (fx - this.followX) * ease(1.2, dt);
    pos.set(this.followX * 0.75, 800, 1190);
    look.set(this.followX, 60, -30);
    if (p === PHASE.GOAL) {
      const hx = ringX(this.lastGoalSide ?? 0) - L / 2;
      pos.set(hx * 0.55, 520, 900);
      look.set(hx, RING.Z * 0.85, 0);
    }
    this.moveCam(pos, look, dt, 2.2, 3);
    this.viewYaw = -Math.PI / 2;
  }

  // Pilots: chase camera behind the drone, first-person (FPV), or high top view.
  pilotCamera(v, o, dt) {
    const view = o.view || 'chase';
    const me = o.me || { yaw: 0, lx: 0, ly: 0 };
    // the chase camera swings round a little behind the drone's heading
    if (view !== 'top') this.camYaw = (this.camYaw ?? me.yaw) + angDiff(this.camYaw ?? me.yaw, me.yaw) * ease(view === 'fpv' ? 30 : 7, dt);
    else this.camYaw = me.yaw;
    const yaw = view === 'top' ? (o.myTeam === 1 ? Math.PI : 0) : this.camYaw;
    this.viewYaw = yaw;
    const fx = Math.cos(yaw), fz = Math.sin(yaw);
    const p = v.pos;
    const pos = this.tmp, look = this.tmp2;
    this.camUp.set(0, 1, 0);
    if (view === 'fpv') {
      this.setFov(104);
      pos.set(p.x + fx * 8, p.y + 9, p.z + fz * 8);
      look.set(p.x + fx * 300, p.y - 25, p.z + fz * 300);
      // bank with the drone, like real FPV goggles
      const side = me.lx * -fz + me.ly * fx + (me.bank || 0) * 0.5;
      const roll = side * 0.28, rx = -fz, rz = fx;
      this.camUp.set(rx * Math.sin(roll), Math.cos(roll), rz * Math.sin(roll));
      this.moveCam(pos, look, dt, 40, 40);
    } else if (view === 'top') {
      this.setFov(this.camera.aspect > 1 ? 80 : 88);
      pos.set(p.x - fx * 470, Math.max(p.y, 150) + 860, p.z - fz * 470);
      look.set(p.x + fx * 230, Math.min(p.y, 200), p.z + fz * 230);
      this.moveCam(pos, look, dt, 6, 8);
    } else {
      this.setFov(92);
      pos.set(p.x - fx * 215, p.y + 92, p.z - fz * 215);
      pos.y = clamp(pos.y, 40, H + 220);
      look.set(p.x + fx * 260, p.y + 10, p.z + fz * 260);
      this.moveCam(pos, look, dt, 10, 14);
    }
  }

  moveCam(pos, look, dt, rp, rl) {
    this.camPos.lerp(pos, ease(rp, dt));
    this.camLook.lerp(look, ease(rl, dt));
    const c = this.camera;
    c.position.copy(this.camPos);
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt * 1.4);
      const a = this.shake * 9;
      c.position.x += (Math.random() - 0.5) * a; c.position.y += (Math.random() - 0.5) * a;
    }
    c.up.copy(this.camUp);
    c.lookAt(this.camLook);
  }
}

// Is WebGL available on this device at all?
export function canWebGL() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch { return false; }
}
