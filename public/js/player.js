// Phone page: join a team, then fly your drone.

import { Net, Interp, rosterMap, errorReporter } from './net.js';
import { Pilot } from './pilot.js';
import { unlockAudio, setSound, soundOn, hum } from './audio.js';
import { PHASE, TEAMS } from '/shared/field.js';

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
if (store.get('dsSound') === '0') setSound(false);

let meId = null, joined = false, wantJoin = false, myTeam = team;
let roster = new Map(), meta = null, lastPhase = -1, lastPz = -1;
const interp = new Interp(80);
let pilot = null;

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
  unlockAudio();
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
  // the server restarted: its game is new, so forget the old one and join again
  restart() {
    interp.reset();
    lastPhase = -1; lastPz = -1;
    if (pilot) pilot.resetNet();
    if (joined || wantJoin) { joined = false; wantJoin = true; sendJoin(); }
  },
  msg(m) {
    switch (m.t) {
      case 's':
        interp.push(m);
        if (pilot) pilot.onSnap(m);
        onSnap(m);
        break;
      case 'r': roster = rosterMap(m.d); countTeams(); break;
      case 'm': meta = m; if (pilot) pilot.setNames(m.names); break;
      case 'e': for (const e of m.l) onEvent(e); break;
      case 'joined':
        joined = true; wantJoin = true; meId = m.id; myTeam = m.tm; team = m.tm;
        paintTeam();
        $('meName').textContent = m.n;
        nameEl.value = m.n;
        showPad();
        if (typeof m.b === 'number') pilot.adoptBoost(m.b);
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

// ---------- flying screen ----------
function showPad() {
  $('join').hidden = true;
  $('pad').hidden = false;
  if (!pilot) {
    pilot = new Pilot({
      predict: true,
      send: (m) => { if (joined) net.send({ t: 'in', ...m }); },
      onBannerEnd: () => setSticky(),
    });
    window.__pilot = pilot;   // for automated tests
    window.__interp = interp;
    $('sndBtn').onclick = () => {
      unlockAudio();
      setSound(!soundOn);
      store.set('dsSound', soundOn ? '1' : '0');
      paintSound();
    };
    paintSound();
    requestAnimationFrame(frame);
  }
  if (meta) pilot.setNames(meta.names);
  pilot.setMe(meId, myTeam);
}
function paintSound() { $('sndBtn').textContent = soundOn ? '🔊' : '🔇'; }
function showJoin() {
  $('pad').hidden = true;
  $('join').hidden = false;
  if (pilot) pilot.setMe(null, myTeam);
  hum.set(0);
}

function paintTip(s) {
  let tip = 'Left thumb flies and turns. Height is automatic: slide UP · DOWN only to take over. BOOST to dash.';
  if (s) {
    const c = s.st[3];
    if (s.pz) tip = 'Paused by the station master.';
    else if (s.p === PHASE.LOBBY) tip = 'Warm up: grab the ★ and fly it through a hoop. The match starts when everyone is in.';
    else if (s.p === PHASE.COUNTDOWN) tip = 'Get ready…';
    else if (s.p === PHASE.END) tip = 'Full time! Look at the big screen for the results.';
    else if (c && c === meId) tip = `Fly through the ${meta ? meta.names[1 - myTeam] : TEAMS[1 - myTeam].name} hoop! Auto height lines you up with it.`;
    else if (c && roster.get(c) && roster.get(c).tm !== myTeam) tip = 'A rival has the ★: BOOST into them to crash them, or bump them hard to knock it loose.';
    else if (c && roster.get(c) && roster.get(c).bot) tip = 'A bot on your team has the ★: fly up close and it passes it to you.';
    else if (c) tip = 'Your team has the ★: block rivals in its way.';
    else tip = 'Fly at the ★ (follow the gold arrow). Your height lines up by itself; get close and it pulls in.';
  }
  if ($('tip').textContent !== tip) $('tip').textContent = tip;
}

function fmt(s) {
  s = Math.max(0, s | 0);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// banners that stay up (warm-up, pause, results) between the short ones
function setSticky() {
  const s = interp.latest();
  if (!pilot) return;
  if (!s) { pilot.banner('', '', 0); return; }
  if (s.pz) pilot.banner('PAUSED', '', 0);
  else if (s.p === PHASE.LOBBY) pilot.banner('', 'Warm up! The match starts soon', 0);
  else if (s.p === PHASE.END && meta && meta.result) {
    const r = meta.result;
    const w = r.winner;
    pilot.banner(w < 0 ? 'DRAW' : `${r.names[w]} WINS`, `${r.score[0]} – ${r.score[1]}`, 0, w < 0 ? '#fff' : TEAMS[w].light);
  } else pilot.banner('', '', 0);
}

function onSnap(s) {
  $('s0').textContent = s.sc[0];
  $('s1').textContent = s.sc[1];
  $('clock').textContent = s.p === PHASE.LOBBY ? 'WARM UP' : (s.gg ? 'GOLDEN ' : '') + fmt(s.tl);
  if (s.p !== lastPhase || s.pz !== lastPz) {
    const prev = lastPhase;
    lastPhase = s.p; lastPz = s.pz;
    if (s.p === PHASE.LOBBY || s.p === PHASE.END || s.pz || prev === PHASE.LOBBY || prev === PHASE.END) setSticky();
  }
}

function onEvent(e) {
  if (!joined || !pilot) return;
  pilot.event(e);
  if (e.e === 'end') setTimeout(setSticky, 50);
}

const report = errorReporter(net);
let lastT = performance.now(), tipT = 0;
function frame(t) {
  requestAnimationFrame(frame);     // first, so one bad frame can never stop the game
  const dt = Math.min(0.1, Math.max(0, (t - lastT) / 1000));
  lastT = t;
  if ($('pad').hidden || !pilot) return;
  try {
    pilot.rtt = net.rtt || 80;
    pilot.frame({ dt, st: interp.sample(), latest: interp.latest(), roster });
    tipT -= dt;
    if (tipT <= 0) { tipT = 0.25; paintTip(interp.latest()); }
  } catch (err) { report(err, 'frame'); }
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
