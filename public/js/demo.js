// Solo practice: the same game running entirely in this browser,
// you plus 4 bots against 5 bots. No server needed.

import { Game } from '/shared/sim.js';
import { PHASE, TEAMS, FIELD } from '/shared/field.js';
import { Renderer, rosterMap } from './render.js';
import { makeControls } from './controls.js';
import { sfx, unlockAudio } from './audio.js';

const $ = (id) => document.getElementById(id);
const ME = 'solo-player';
const game = new Game({ duration: 120 });
game.addHuman(ME, 'YOU', 0);
let meId = game.byPid(ME).id;
let roster = rosterMap(game.roster().d);
let mx = 0, my = 0, seq = 0, cdUntil = 0;

const renderer = new Renderer($('cv'), { mode: 'phone' });
const land = () => matchMedia('(orientation: landscape) and (max-height: 560px)').matches;
function fitView() { renderer.opts.top = land() ? $('hud').offsetHeight : 0; renderer.resize(); }
addEventListener('resize', fitView);
requestAnimationFrame(fitView);

makeControls({
  zone: $('zone'), base: $('base'), knob: $('knob'), boostBtn: $('boost'),
  onMove(x, y) { mx = x; my = y; game.setInput(ME, mx, my, seq); },
  onBoost() {
    seq++; game.setInput(ME, mx, my, seq);
    cdUntil = performance.now() + 1300;
    try { navigator.vibrate && navigator.vibrate(15); } catch {}
  },
});

$('play').onclick = () => {
  unlockAudio();
  $('start').hidden = true;
  game.startMatch();
  meId = game.byPid(ME).id;
};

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
    case 'count': banner(String(e.n), '', 900); sfx.beep(); break;
    case 'go': banner('GO!', '', 700, '#8BE36B'); sfx.go(); break;
    case 'golden': banner('GOLDEN GOAL', 'Next goal wins', 2200, '#F2C230'); break;
    case 'goal': {
      const t = TEAMS[e.tm];
      banner('GOAL!', e.id === meId ? 'You scored!' : e.own ? 'Own goal' : `${t.name} scores`, 2200, t.light);
      renderer.burst(e.tm === 0 ? FIELD.W + 20 : -20, FIELD.H / 2, [t.color, t.light, '#FFFFFF', '#F2C230'], 90, 650);
      renderer.flashTeam(e.tm);
      sfx.goal();
      try { navigator.vibrate && navigator.vibrate(e.tm === 0 ? [60, 40, 60, 40, 120] : 200); } catch {}
      break;
    }
    case 'stun': if (e.id === meId) { banner('SPUN OUT!', '', 800, '#F2C230'); sfx.stun(); } break;
    case 'kick': sfx.kick(e.p === 2 ? 1 : 0.5); break;
    case 'bump': sfx.bump(); break;
    case 'end': {
      sfx.whistle(true);
      const [a, b] = game.score;
      const res = $('res');
      res.hidden = false;
      res.textContent = a > b ? `YOU WIN ${a} – ${b}` : a < b ? `RED WINS ${a} – ${b}` : `DRAW ${a} – ${b}`;
      $('play').textContent = 'PLAY AGAIN';
      setTimeout(() => { $('start').hidden = false; }, 1200);
      break;
    }
  }
}

function fmt(s) { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }

let last = performance.now(), acc = 0;
function frame(t) {
  const dt = Math.min(0.1, (t - last) / 1000);
  last = t;
  acc += dt;
  while (acc >= 1 / 60) { game.step(1 / 60); acc -= 1 / 60; }
  for (const e of game.drainEvents()) onEvent(e);
  if (game.rosterDirty) { game.rosterDirty = false; roster = rosterMap(game.roster().d); }
  renderer.draw(game.snapshot(0), roster, meId, dt);
  $('s0').textContent = game.score[0];
  $('s1').textContent = game.score[1];
  $('clock').textContent = game.phase === PHASE.LOBBY ? '2:00' : (game.golden ? 'GOLDEN ' : '') + fmt(game.timeLeft);
  const left = Math.max(0, cdUntil - performance.now());
  $('boost').style.setProperty('--cd', String(1 - left / 1300));
  $('boost').classList.toggle('wait', left > 0);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
