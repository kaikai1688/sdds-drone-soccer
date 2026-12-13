// Sound effects made in the browser (no sound files to load).

let ac = null, master = null;
export let soundOn = true;

export function unlockAudio() {
  if (!ac) {
    const A = window.AudioContext || window.webkitAudioContext;
    if (!A) return;
    ac = new A();
    master = ac.createGain();
    master.gain.value = 0.5;
    master.connect(ac.destination);
  }
  if (ac.state === 'suspended') ac.resume();
}
export function setSound(on) { soundOn = on; }

function tone(type, f0, f1, dur, vol, when = 0) {
  if (!ac || !soundOn) return;
  const t = ac.currentTime + when;
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(master);
  o.start(t); o.stop(t + dur + 0.02);
}

function noise(dur, vol, freq = 1200, when = 0) {
  if (!ac || !soundOn) return;
  const t = ac.currentTime + when;
  const n = Math.floor(ac.sampleRate * dur);
  const buf = ac.createBuffer(1, n, ac.sampleRate);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < n; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const src = ac.createBufferSource(); src.buffer = buf;
  const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq;
  const g = ac.createGain(); g.gain.value = vol;
  src.connect(f); f.connect(g); g.connect(master);
  src.start(t);
}

export const sfx = {
  beep() { tone('sine', 880, 880, 0.14, 0.35); },
  go() { tone('square', 1320, 1320, 0.32, 0.18); tone('sine', 1760, 1760, 0.32, 0.2); },
  whistle(long = false) {
    if (!ac || !soundOn) return;
    const dur = long ? 1.1 : 0.45;
    const t = ac.currentTime;
    const o = ac.createOscillator(), lfo = ac.createOscillator(), lg = ac.createGain(), g = ac.createGain();
    o.type = 'sine'; o.frequency.value = 2900;
    lfo.frequency.value = 32; lg.gain.value = 140;
    lfo.connect(lg); lg.connect(o.frequency);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
    g.gain.setValueAtTime(0.25, t + dur - 0.08);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master);
    o.start(t); lfo.start(t); o.stop(t + dur); lfo.stop(t + dur);
  },
  goal() {
    for (const f of [220, 277, 330, 440]) tone('sawtooth', f, f * 1.01, 1.3, 0.09);
    noise(1.4, 0.35, 2400, 0.05);
  },
  kick(p = 1) { noise(0.05, 0.25 * p, 900); tone('sine', 160, 60, 0.09, 0.3 * p); },
  bump() { tone('sine', 110, 55, 0.12, 0.25); },
  stun() { tone('triangle', 700, 180, 0.35, 0.22); },
  boost() { noise(0.18, 0.08, 3000); },
};
