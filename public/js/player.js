// Phone page: join a team, then fly with the joystick and BOOST.

import { Net, Interp } from './net.js';
import { Renderer, rosterMap } from './render.js';
import { makeControls } from './controls.js';
import { PHASE, TEAMS, F_READY } from '/shared/field.js';

const $ = (id) => document.getElementById(id);
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};

const qs = new URLSearchParams(location.search);
let team = qs.get('t') === 'r' ? 1 : qs.get('t') === 'g' ? 0 : Number(store.get('dsTeam')) === 1 ? 1 : 0;
let pid = store.get('dsPid');
if (!pid || !/^[A-Za-z0-9_-]{6,40}$/.test(pid)) {
  pid = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => (b % 36).toString(36)).join('');
  store.set('dsPid', pid);
}

let meId = null, joined = false, wantJoin = false, myTeam = team;
let roster = new Map(), meta = null, lastPhase = -1;
let mx = 0, my = 0, boostSeq = 0, sentX = 9, sentY = 9, sentAt = 0, cdUntil = 0;
const interp = new Interp(80);
let renderer = null;

// ---------- join screen ----------
const nameEl = $('name');
nameEl.value = store.get('dsName') || '';
function paintTeam() {
  document.body.classList.toggle('t1', team === 1);
  for (const b of document.querySelectorAll('.tbtn')) b.classList.toggle('on', Number(b.dataset.tm) === team);
  $('go').textContent = `JOIN ${TEAMS[team].name}`;
}
paintTeam();
for (const b of document.querySelectorAll('.tbtn')) {
  b.addEventListener('click', () => { team = Number(b.dataset.tm); $('joinErr').textContent = ''; paintTeam(); });
}
$('go').addEventListener('click', join);
nameEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });

function join() {
  const n = nameEl.value.trim();
  if (!n) { $('joinErr').textContent = 'Type your name first.'; nameEl.focus(); return; }
  store.set('dsName', n);
  store.set('dsTeam', String(team));
  wantJoin = true;
  $('joinErr').textContent = net.ok ? '' : 'Connecting…';
  sendJoin();
  wakeLock();
  try { navigator.vibrate && navigator.vibrate(10); } catch {}
}
function sendJoin() {
  if (wantJoin) net.send({ t: 'join', n: nameEl.value.trim(), tm: team });
}

function countTeams() {
  const c = [0, 0];
  for (const r of roster.values()) if (!r.bot) c[r.tm]++;
  $('c0').textContent = `${c[0]} / 5`;
  $('c1').textContent = `${c[1]} / 5`;
}

// ---------- network ----------
const net = new Net({
  open() {
    net.send({ t: 'hello', role: 'player', pid });
    if (wantJoin && !joined) sendJoin();
    hideSheet('offline');
  },
  close() { setTimeout(() => { if (!net.ok && joined) showSheet('offline', 'Reconnecting…', 'Hold on, your drone is waiting for you.', null); }, 1500); },
  msg(m) {
    switch (m.t) {
      case 's': interp.push(m); onSnap(m); break;
      case 'r': roster = rosterMap(m.d); countTeams(); break;
      case 'm': meta = m; break;
      case 'e': for (const e of m.l) onEvent(e); break;
      case 'joined':
        joined = true; wantJoin = true; meId = m.id; myTeam = m.tm; team = m.tm;
        paintTeam();
        $('meName').textContent = m.n;
        nameEl.value = m.n;
        showPad();
        break;
      case 'deny':
        if (m.why === 'full') {
          wantJoin = false;
          const other = 1 - team;
          const err = $('joinErr');
          err.textContent = `${TEAMS[team].name} is full (5 of 5).`;
          const b = document.createElement('button');
          b.textContent = `Join ${TEAMS[other].name} instead`;
          b.onclick = () => { team = other; paintTeam(); err.textContent = ''; join(); };
          err.appendChild(b);
        }
        break;
      case 'kicked':
        joined = false; wantJoin = false; meId = null;
        showJoin();
        showSheet('kicked', 'Thanks for flying!', 'Your match is done. Head to your next station.', ['Play again', () => hideSheet('kicked')]);
        break;
      case 'left':
        joined = false; wantJoin = false; meId = null; showJoin(); break;
    }
  },
});

// ---------- controller screen ----------
function showPad() {
  $('join').hidden = true;
  $('pad').hidden = false;
  paintAttack();
  if (!renderer) {
    renderer = new Renderer($('cv'), { mode: 'phone' });
    const fitView = () => {
      const land = matchMedia('(orientation: landscape) and (max-height: 560px)').matches;
      renderer.opts.top = land ? $('hud').offsetHeight : 0;
      renderer.resize();
    };
    addEventListener('resize', fitView);
    requestAnimationFrame(fitView);
    makeControls({
      zone: $('zone'), base: $('base'), knob: $('knob'), boostBtn: $('boost'),
      onMove(x, y) { mx = x; my = y; sendInput(false); },
      onBoost() {
        if (!joined) return;
        boostSeq++;
        cdUntil = performance.now() + 1300;
        sendInput(true);
        try { navigator.vibrate && navigator.vibrate(15); } catch {}
      },
    });
    requestAnimationFrame(frame);
  } else renderer.resize();
}
function paintAttack() {
  const o = TEAMS[1 - myTeam];
  $('atk').textContent = myTeam === 0 ? 'ATTACK →' : '← ATTACK';
  const el = $('atkBig');
  el.innerHTML = '';
  const b = document.createElement('b');
  b.textContent = o.name;
  b.style.color = o.color;
  el.append(myTeam === 0 ? 'Score in the ' : '← Score in the ', b, myTeam === 0 ? ' goal →' : ' goal');
}
function paintTip(s) {
  let tip = 'Drag anywhere on the left to fly. Tap BOOST to dash.';
  if (s) {
    if (s.pz) tip = 'Paused by the station master.';
    else if (s.p === PHASE.LOBBY) tip = 'Warm up: fly around and try BOOST. The match starts when everyone is in.';
    else if (s.p === PHASE.COUNTDOWN) tip = 'Get ready…';
    else if (s.p === PHASE.END) tip = 'Full time! Look at the big screen for the results.';
    else tip = 'BOOST into the ball to shoot. BOOST into a rival to spin them out.';
  }
  if ($('tip').textContent !== tip) $('tip').textContent = tip;
}
function showJoin() {
  $('pad').hidden = true;
  $('join').hidden = false;
}

function sendInput(force) {
  if (!joined) return;
  const t = performance.now();
  const changed = Math.abs(mx - sentX) > 0.02 || Math.abs(my - sentY) > 0.02;
  if (!force && !changed && t - sentAt < 400) return;
  if (!force && changed && t - sentAt < 45 && (mx || my)) { pendingSend = true; return; }
  pendingSend = false;
  sentX = mx; sentY = my; sentAt = t;
  net.send({ t: 'in', x: Math.round(mx * 100) / 100, y: Math.round(my * 100) / 100, b: boostSeq });
}
let pendingSend = false;
setInterval(() => { if (pendingSend) sendInput(true); else sendInput(false); }, 50);

function fmt(s) {
  s = Math.max(0, s | 0);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

let bannerTimer = 0, bannerSticky = '';
function banner(big, small, ms = 1600, color = '#fff') {
  const el = $('banner');
  el.innerHTML = '';
  if (big) { const a = document.createElement('div'); a.className = 'b1'; a.textContent = big; a.style.color = color; el.appendChild(a); }
  if (small) { const b = document.createElement('div'); b.className = 'b2'; b.textContent = small; el.appendChild(b); }
  clearTimeout(bannerTimer);
  if (ms) bannerTimer = setTimeout(() => setSticky(), ms);
}
function setSticky() {
  const s = interp.latest();
  if (!s) { banner('', '', 0); return; }
  if (s.pz) banner('PAUSED', '', 0);
  else if (s.p === PHASE.LOBBY) banner('', 'Warm up! The match starts soon', 0);
  else if (s.p === PHASE.END && meta && meta.result) {
    const r = meta.result;
    const w = r.winner;
    banner(w < 0 ? 'DRAW' : `${TEAMS[w].name} WINS`, `${r.score[0]} – ${r.score[1]}`, 0, w < 0 ? '#fff' : TEAMS[w].light);
  } else banner('', '', 0);
}

function onSnap(s) {
  $('s0').textContent = s.sc[0];
  $('s1').textContent = s.sc[1];
  $('clock').textContent = s.p === PHASE.LOBBY ? 'WARM UP' : (s.gg ? 'GOLDEN ' : '') + fmt(s.tl);
  if (s.p !== lastPhase || s.pz !== onSnap.pz) {
    const prev = lastPhase;
    lastPhase = s.p; onSnap.pz = s.pz;
    if (s.p === PHASE.LOBBY || s.p === PHASE.END || s.pz || prev === PHASE.LOBBY || prev === PHASE.END) setSticky();
  }
  paintTip(s);
  const me = meId && s.d.find((d) => d[0] === meId);
  if (me && !(me[4] & F_READY) && cdUntil < performance.now()) cdUntil = performance.now() + 300;
}

function onEvent(e) {
  if (!joined) return;
  if (e.e === 'count') banner(String(e.n), '', 900);
  else if (e.e === 'go') banner('GO!', '', 700, '#8BE36B');
  else if (e.e === 'golden') banner('GOLDEN GOAL', 'Next goal wins', 2200, '#F2C230');
  else if (e.e === 'goal') {
    const t = TEAMS[e.tm];
    const nm = meta ? meta.names[e.tm] : t.name;
    banner('GOAL!', e.own ? `Own goal · point to ${nm}` : e.id === meId ? 'You scored!' : e.n && e.n !== 'BOT' ? `${e.n} scores for ${nm}` : `${nm} scores`, 2300, t.light);
    renderer && renderer.flashTeam(e.tm);
    try { navigator.vibrate && navigator.vibrate(e.tm === myTeam ? [60, 40, 60, 40, 120] : 200); } catch {}
  } else if (e.e === 'stun' && e.id === meId) {
    banner('SPUN OUT!', '', 800, '#F2C230');
    try { navigator.vibrate && navigator.vibrate([30, 30, 30, 30, 80]); } catch {}
  } else if (e.e === 'end') setTimeout(setSticky, 50);
}

let lastT = performance.now();
function frame(t) {
  const dt = Math.min(0.05, (t - lastT) / 1000);
  lastT = t;
  if (!$('pad').hidden) {
    renderer.draw(interp.sample(), roster, meId, dt);
    const left = Math.max(0, cdUntil - performance.now());
    const btn = $('boost');
    btn.style.setProperty('--cd', String(1 - left / 1300));
    btn.classList.toggle('wait', left > 0);
  }
  requestAnimationFrame(frame);
}

// ---------- helpers ----------
let lock = null;
async function wakeLock() {
  try { if ('wakeLock' in navigator && !lock) { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); } } catch {}
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && joined) wakeLock(); });

let sheetKind = '';
function showSheet(kind, title, text, btn) {
  sheetKind = kind;
  $('shT').textContent = title;
  $('shP').textContent = text;
  const b = $('shB');
  if (btn) { b.hidden = false; b.textContent = btn[0]; b.onclick = btn[1]; } else b.hidden = true;
  $('sheet').hidden = false;
}
function hideSheet(kind) {
  if (!kind || kind === sheetKind) { $('sheet').hidden = true; sheetKind = ''; }
}
