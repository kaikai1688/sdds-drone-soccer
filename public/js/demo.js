// Solo practice: the same game running entirely in this browser,
// you plus 4 bots against 5 bots. No server needed.

import { Game } from '/shared/sim.js';
import { PHASE } from '/shared/field.js';
import { rosterMap } from './net.js';
import { Pilot } from './pilot.js';
import { sfx, unlockAudio, setSound, soundOn, hum } from './audio.js';

const $ = (id) => document.getElementById(id);
const ME = 'solo-player';
const game = new Game({ duration: 120 });
game.addHuman(ME, 'YOU', 0);
game.fillBots();
let meId = game.byPid(ME).id;
let roster = rosterMap(game.roster().d);

const pilot = new Pilot({ predict: false });
window.__pilot = pilot;   // for automated tests
window.__game = game;
pilot.setMe(meId, 0);

$('sndBtn').onclick = () => { unlockAudio(); setSound(!soundOn); paintSound(); };
function paintSound() { $('sndBtn').textContent = soundOn ? '🔊' : '🔇'; }
paintSound();

$('play').onclick = () => {
  unlockAudio();
  $('start').hidden = true;
  game.startMatch();
  meId = game.byPid(ME).id;
  pilot.setMe(meId, 0);
};

function onEvent(e) {
  pilot.event(e);
  switch (e.e) {
    case 'boost': if (e.id !== meId) sfx.boost(); break;
    case 'end': {
      sfx.whistle(true);
      const [a, b] = game.score;
      const res = $('res');
      res.hidden = false;
      res.textContent = a > b ? `YOU WIN ${a} – ${b}` : a < b ? `RED WINS ${a} – ${b}` : `DRAW ${a} – ${b}`;
      $('play').textContent = 'FLY AGAIN';
      setTimeout(() => { $('start').hidden = false; hum.set(0); }, 1500);
      break;
    }
  }
}

function fmt(s) { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }

let last = performance.now(), acc = 0, inp = { x: 0, y: 0, z: 0, h: null, b: 0 };
function frame(t) {
  requestAnimationFrame(frame);     // first, so one bad frame can never stop the game
  try { step(t); } catch (err) { console.error(err); }
}
function step(t) {
  const dt = Math.min(0.1, Math.max(0, (t - last) / 1000));
  last = t;
  acc += dt;
  while (acc >= 1 / 60) {
    game.setInput(ME, inp.x, inp.y, inp.z, inp.h, inp.b);
    game.step(1 / 60);
    acc -= 1 / 60;
  }
  for (const e of game.drainEvents()) onEvent(e);
  if (game.rosterDirty) { game.rosterDirty = false; roster = rosterMap(game.roster().d); }
  const st = game.snapshot(0);
  inp = pilot.frame({ dt, st, latest: st, roster, own: game.byPid(ME) });
  $('s0').textContent = game.score[0];
  $('s1').textContent = game.score[1];
  $('clock').textContent = game.phase === PHASE.LOBBY ? 'WARM UP' : (game.golden ? 'GOLDEN ' : '') + fmt(game.timeLeft);
}
requestAnimationFrame(frame);
