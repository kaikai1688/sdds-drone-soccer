// Big screen: shows the match, the QR codes and the station controls.

import { Net, Interp, rosterMap, errorReporter } from './net.js';
import { World3D, canWebGL } from './world3d.js';
import { Radar } from './radar.js';
import { sfx, hum, unlockAudio, setSound, soundOn } from './audio.js';
import { qrcode } from './vendor/qrcode.mjs';
import { PHASE, TEAMS, F_CRASH } from '/shared/field.js';

const $ = (id) => document.getElementById(id);
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};

// Station rotation: 6 groups, each plays two matches against different groups.
const ROUNDS = [[1, 2], [3, 4], [5, 6], [1, 3], [2, 5], [4, 6]];

let roster = new Map(), meta = null, admin = false, lastSnapPhase = -1, showQr = false;
const interp = new Interp(90);

// The 3D arena; a flat map from above if this computer can't do WebGL.
let world = null, flat = null;
try { if (canWebGL()) world = new World3D($('cv'), { kind: 'host' }); } catch (err) { console.warn('3D view unavailable:', err); }
if (!world) {
  const fresh = $('cv').cloneNode(false);
  $('cv').replaceWith(fresh);
  flat = new Radar(fresh, { full: true });
}

// ---------- layout: the overlay is a 1920x1080 stage scaled to the window ----------
function fit() {
  const s = Math.min(innerWidth / 1920, innerHeight / 1080);
  $('stage').style.setProperty('--s', s);
}
addEventListener('resize', fit);
fit();

// Render's free plan sleeps after 15 minutes without visitors: while this
// screen is open, check in now and then so the game stays awake.
setInterval(() => { fetch('/healthz', { cache: 'no-store' }).catch(() => {}); }, 4 * 60 * 1000);

// ---------- QR codes ----------
const params = new URLSearchParams(location.search);
const base = (params.get('join') || location.origin).replace(/\/$/, '');
const local = /^(localhost|127\.|\[::1\])/.test(new URL(base).hostname);
$('localWarn').hidden = !local;
function qrSvg(text) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
  return `<svg viewBox="-2 -2 ${n + 4} ${n + 4}" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg"><rect x="-2" y="-2" width="${n + 4}" height="${n + 4}" fill="#fff"/><path d="${d}" fill="#101512"/></svg>`;
}
for (const t of [0, 1]) {
  const url = `${base}/?t=${TEAMS[t].key}`;
  $('qr' + t).innerHTML = qrSvg(url);
  $('qs' + t).innerHTML = qrSvg(url);
  $('url' + t).textContent = url.replace(/^https?:\/\//, '');
}

// ---------- network ----------
const net = new Net({
  open() { net.send({ t: 'hello', role: 'host', pin: store.get('dsPin') || '' }); },
  restart() { interp.reset(); },   // the server restarted: drop the old game's snapshots
  msg(m) {
    switch (m.t) {
      case 's': interp.push(m); onSnap(m); break;
      case 'r': roster = rosterMap(m.d); paintSlots(); break;
      case 'm': meta = m; paintMeta(); break;
      case 'e': for (const e of m.l) onEvent(e); break;
      case 'admin':
        admin = m.ok;
        $('adminUI').hidden = !admin;
        $('pinUI').hidden = admin;
        $('endBtns').hidden = !admin;
        paintCtl();
        if (!admin && store.get('dsPin')) $('pinErr').textContent = 'That PIN did not work.';
        break;
    }
  },
});
const cmd = (c, extra = {}) => { unlockAudio(); net.send({ t: 'a', cmd: c, ...extra }); };

// ---------- controls ----------
$('startBtn').onclick = () => cmd('start');
$('nextBtn').onclick = () => cmd('next');
$('nextBtn2').onclick = () => cmd('next');
$('rematchBtn').onclick = () => cmd('start');
$('lobbyBtn').onclick = () => cmd('lobby');
$('fsBtn').onclick = toggleFs;

// ---------- in-match host controls ----------
// End and Cancel need a second tap within 3 s, so a stray touch can't stop a match.
let armed = null, armTimer = 0;
function disarm() {
  armed = null;
  clearTimeout(armTimer);
  $('endMatchBtn').classList.remove('armed');
  $('cancelBtn').classList.remove('armed');
  $('endMatchBtn').textContent = 'END MATCH';
  $('cancelBtn').textContent = 'CANCEL MATCH';
}
function twoTap(id, label, run) {
  return () => {
    if (armed === id) { disarm(); run(); return; }
    disarm();
    armed = id;
    $(id).classList.add('armed');
    $(id).textContent = label;
    armTimer = setTimeout(disarm, 3000);
  };
}
$('pauseBtn').onclick = () => cmd('pause');
$('endMatchBtn').onclick = twoTap('endMatchBtn', 'TAP AGAIN TO END', () => cmd('end'));
$('cancelBtn').onclick = twoTap('cancelBtn', 'TAP AGAIN TO CANCEL', () => cmd('lobby'));
$('qrBtn').onclick = () => { showQr = !showQr; paintQrCorner(); };
for (const b of document.querySelectorAll('[data-dur]')) b.onclick = () => cmd('set', { dur: Number(b.dataset.dur) });
$('botsChip').onclick = () => meta && cmd('set', { bots: !meta.bots });
$('goldChip').onclick = () => meta && cmd('set', { gold: !meta.gold });
$('soundChip').onclick = () => { unlockAudio(); setSound(!soundOn); store.set('dsSound', soundOn ? '1' : '0'); paintMeta(); };
if (store.get('dsSound') === '0') setSound(false);
$('renameBtn').onclick = () => {
  const cur = meta ? meta.names : ['GREEN', 'RED'];
  const a = prompt('Green team name', cur[0]);
  if (a === null) return;
  const b = prompt('Red team name', cur[1]);
  if (b === null) return;
  cmd('set', { names: [a, b] });
};
const rounds = $('rounds');
ROUNDS.forEach(([a, b], i) => {
  const c = document.createElement('button');
  c.className = 'chip';
  c.textContent = String(i + 1);
  c.title = `Group ${a} vs Group ${b}`;
  c.onclick = () => cmd('set', { names: [`GROUP ${a}`, `GROUP ${b}`] });
  rounds.appendChild(c);
});
$('pinBtn').onclick = () => {
  store.set('dsPin', $('pin').value.trim());
  $('pinErr').textContent = '';
  net.send({ t: 'hello', role: 'host', pin: $('pin').value.trim() });
};
function toggleFs() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
}
addEventListener('keydown', (e) => {
  if (e.target && e.target.tagName === 'INPUT') return;
  const s = interp.latest();
  if (e.code === 'KeyF') toggleFs();
  else if (e.code === 'KeyQ') { showQr = !showQr; paintQrCorner(); }
  else if (!admin) return;
  else if (e.code === 'Space') {
    e.preventDefault();
    if (!s || s.p === PHASE.LOBBY || s.p === PHASE.END) cmd('start');
    else cmd('pause');
  } else if (e.code === 'KeyE') cmd('end');
  else if (e.code === 'KeyC' && s && s.p !== PHASE.LOBBY && s.p !== PHASE.END) cmd('lobby');
  else if (e.code === 'KeyN') cmd('next');
});
addEventListener('pointerdown', unlockAudio, { once: true });

// ---------- painting ----------
function paintSlots() {
  for (const t of [0, 1]) {
    const people = [...roster.values()].filter((r) => r.tm === t && !r.bot);
    const ul = $('slots' + t);
    ul.innerHTML = '';
    for (let i = 0; i < 5; i++) {
      const li = document.createElement('li');
      const num = document.createElement('b');
      num.textContent = String(i + 1);
      li.appendChild(num);
      const span = document.createElement('span');
      if (people[i]) { span.textContent = people[i].n; li.className = 'on'; }
      else { span.textContent = meta && !meta.bots ? 'open' : 'open · a bot plays'; li.className = 'open'; }
      li.appendChild(span);
      ul.appendChild(li);
    }
  }
}

function tableHtml(rows) {
  if (!rows || !rows.length) return '';
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let h = '<table class="tbl"><tr><th>#</th><th>TEAM</th><th class="n">P</th><th class="n">W</th><th class="n">D</th><th class="n">L</th><th class="n">GD</th><th class="n">PTS</th></tr>';
  rows.slice(0, 8).forEach((r, i) => {
    const gd = r.gf - r.ga;
    h += `<tr><td>${i + 1}</td><td>${esc(r.n)}</td><td class="n">${r.p}</td><td class="n">${r.w}</td><td class="n">${r.d}</td><td class="n">${r.l}</td><td class="n">${gd > 0 ? '+' + gd : gd}</td><td class="n pts">${r.pts}</td></tr>`;
  });
  return h + '</table>';
}

function paintMeta() {
  if (!meta) return;
  const [a, b] = meta.names;
  for (const [id, v] of [['n0', a], ['n1', b], ['ln0', a], ['ln1', b], ['qn0', a], ['qn1', b], ['en0', a], ['en1', b]]) $(id).textContent = v;
  for (const c of document.querySelectorAll('[data-dur]')) c.classList.toggle('on', Number(c.dataset.dur) === meta.dur);
  $('botsChip').classList.toggle('on', !!meta.bots);
  $('goldChip').classList.toggle('on', !!meta.gold);
  $('soundChip').classList.toggle('on', soundOn);
  [...rounds.children].forEach((c, i) => {
    const [x, y] = ROUNDS[i];
    c.classList.toggle('on', a === `GROUP ${x}` && b === `GROUP ${y}`);
  });
  $('tableWrap').innerHTML = tableHtml(meta.table);
  $('endTable').innerHTML = tableHtml(meta.table);
  if (meta.result) {
    const r = meta.result;
    $('endFt').textContent = r.golden ? 'FULL TIME · GOLDEN GOAL' : 'FULL TIME';
    $('escore').textContent = `${r.score[0]} – ${r.score[1]}`;
    $('en0').textContent = r.names[0];
    $('en1').textContent = r.names[1];
    const w = $('ewin');
    w.textContent = r.winner < 0 ? 'DRAW' : `${r.names[r.winner]} WINS`;
    w.style.color = r.winner < 0 ? '#fff' : TEAMS[r.winner].light;
    const sc = r.scorers.filter((x) => !x.bot).slice(0, 5).map((x) => `${x.n} ${x.g}`).join('   ·   ');
    $('escorers').textContent = sc ? `Goals: ${sc}` : '';
  }
  paintSlots();
  paintPhase();
}

function paintPhase() {
  const s = interp.latest();
  const p = s ? s.p : PHASE.LOBBY;
  $('lobby').hidden = p !== PHASE.LOBBY;
  $('end').hidden = p !== PHASE.END;
  $('help').hidden = p !== PHASE.LOBBY;
  $('score').style.visibility = p === PHASE.LOBBY || p === PHASE.END ? 'hidden' : 'visible';
  paintQrCorner();
  paintCtl();
}
function paintQrCorner() {
  const s = interp.latest();
  const p = s ? s.p : PHASE.LOBBY;
  $('qrc').hidden = !(showQr && p !== PHASE.LOBBY);
  $('qrBtn').textContent = showQr ? 'HIDE QR' : 'SHOW QR';
  $('qrBtn').classList.toggle('hot', showQr);
}
let lastPz = -1;
function paintCtl() {
  const s = interp.latest();
  const p = s ? s.p : PHASE.LOBBY;
  const live = admin && p !== PHASE.LOBBY && p !== PHASE.END;
  $('ctl').hidden = !live;
  if (!live) disarm();
  const pz = s && s.pz ? 1 : 0;
  lastPz = pz;
  $('pauseBtn').textContent = pz ? 'RESUME' : 'PAUSE';
  $('pauseBtn').classList.toggle('hot', !!pz);
}

function fmt(sec) {
  sec = Math.max(0, sec | 0);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

let carrierKey = '';
function paintCarrier(s) {
  // who has the Star, and how long they can still keep it
  const c = s.st[3];
  const r = c && s.p === PHASE.PLAY ? roster.get(c) : null;
  const key = r ? `${c}:${s.st[4]}` : '';
  if (key === carrierKey) return;
  carrierKey = key;
  const el = $('carrier');
  el.hidden = !r;
  if (!r) return;
  const tm = TEAMS[r.tm];
  el.style.background = tm.color;
  $('carName').textContent = r.bot ? `${meta ? meta.names[r.tm] : tm.name} BOT` : r.n;
  $('carT').textContent = `${s.st[4]}s`;
  el.classList.toggle('low', s.st[4] <= 3);
}

function onSnap(s) {
  paintCarrier(s);
  $('s0').textContent = s.sc[0];
  $('s1').textContent = s.sc[1];
  $('clock').textContent = s.p === PHASE.LOBBY ? fmt(meta ? meta.dur : 180) : fmt(s.tl);
  $('clkL').textContent = s.pz ? 'PAUSED' : s.p === PHASE.LOBBY ? 'WARM UP' : s.p === PHASE.END ? 'FULL TIME' : s.gg ? 'GOLDEN GOAL' : '';
  if ((s.pz ? 1 : 0) !== lastPz) paintCtl();
  if (s.p !== lastSnapPhase) {
    lastSnapPhase = s.p;
    paintPhase();
    if (s.p === PHASE.LOBBY) banner('', '', 0);
  }
}

let bannerTimer = 0;
function banner(big, small, ms = 1500, color = '#fff') {
  const el = $('banner');
  el.innerHTML = '';
  if (big) { const a = document.createElement('div'); a.className = 'b1'; a.textContent = big; a.style.color = color; el.appendChild(a); }
  if (small) { const b = document.createElement('div'); b.className = 'b2'; b.textContent = small; el.appendChild(b); }
  clearTimeout(bannerTimer);
  if (ms) bannerTimer = setTimeout(() => { el.innerHTML = ''; }, ms);
}

function onEvent(e) {
  switch (e.e) {
    case 'count': banner(String(e.n), '', 950); sfx.beep(); break;
    case 'go': banner('GO!', '', 700, '#8BE36B'); sfx.go(); sfx.whistle(false); break;
    case 'golden': banner('GOLDEN GOAL', 'Next goal wins', 2400, '#F2C230'); sfx.whistle(false); break;
    case 'goal': {
      const t = TEAMS[e.tm];
      const nm = meta ? meta.names[e.tm] : t.name;
      banner('GOAL!', e.n && e.n !== 'BOT' ? `${e.n} scores for ${nm}` : `${nm} scores`, 2300, t.light);
      if (world) world.goal(e.tm);
      sfx.goal();
      break;
    }
    case 'end': sfx.whistle(true); break;
    case 'bump': sfx.bump(); break;
    case 'crash': {
      sfx.crash();
      const v = roster.get(e.id), b = roster.get(e.by);
      if (v && b && (!v.bot || !b.bot)) smallNote(`${b.bot ? 'A bot' : b.n} crashed ${v.bot ? 'a bot' : v.n}!`, TEAMS[b.tm].light);
      break;
    }
    case 'grab': sfx.grab(); break;
    case 'drop': sfx.drop(); break;
    case 'boost': sfx.boost(); break;
    case 'practice': sfx.grab(); break;
  }
}

let noteTimer = 0;
function smallNote(text, color) {
  const el = $('note');
  el.textContent = text;
  el.style.color = color || '#fff';
  el.hidden = false;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => { el.hidden = true; }, 1800);
}

const report = errorReporter(net);
let lastT = performance.now();
function frame(t) {
  requestAnimationFrame(frame);     // first, so one bad frame can never stop the big screen
  const dt = Math.min(0.05, Math.max(0, (t - lastT) / 1000));
  lastT = t;
  try { drawFrame(dt); } catch (err) { report(err, 'frame'); }
}
function drawFrame(dt) {
  const st = interp.sample();
  // light up the hoop under attack when someone carries the Star
  const c = st && st.st[3] ? roster.get(st.st[3]) : null;
  const hl = { target: -1, danger: c ? 1 - c.tm : -1 };
  if (world) world.frame({ st, roster, view: 'tv', dt, hl });
  else flat.draw({ st, roster, yaw: -Math.PI / 2, hl, dt });
  // the buzz of the drones follows how fast they fly
  if (st && !st.pz && st.p !== PHASE.COUNTDOWN && soundOn) {
    let sp = 0, n = 0;
    for (const d of st.d) if (!(d[8] & F_CRASH)) { sp += Math.hypot(d[4], d[5], d[6]); n++; }
    hum.set(n ? 0.15 + 0.5 * Math.min(1, sp / n / 450) : 0, sp / Math.max(1, n) / 520);
  } else hum.set(0);
}
requestAnimationFrame(frame);
window.__world = world;   // for automated tests
