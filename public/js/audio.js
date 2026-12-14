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
export function setSound(on) { soundOn = on; if (!on) hum.set(0); }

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
  boost() { noise(0.18, 0.08, 3000); tone('sawtooth', 220, 660, 0.18, 0.05); },
  // motors cut out, then the cage hits the floor
  crash() { tone('sawtooth', 520, 70, 0.55, 0.1); noise(0.3, 0.32, 600, 0.12); },
  grab() { tone('sine', 880, 880, 0.09, 0.2); tone('sine', 1320, 1320, 0.1, 0.18, 0.07); tone('sine', 1760, 1760, 0.16, 0.16, 0.14); },
  drop() { tone('triangle', 660, 220, 0.32, 0.2); },
};

// The buzz of propellers: two slightly detuned saws through a soft filter.
// level 0..1 is how hard the motors work, speed 0..1 raises the pitch a little.
let hn = null;
export const hum = {
  set(level, speed = 0) {
    if (!ac) return;
    if (!hn) {
      if (!level) return;
      const t = ac.currentTime;
      const g = ac.createGain(); g.gain.value = 0;
      const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 700; f.Q.value = 0.7;
      const o1 = ac.createOscillator(), o2 = ac.createOscillator();
      o1.type = 'sawtooth'; o2.type = 'sawtooth';
      o1.frequency.value = 120; o2.frequency.value = 123;
      // a fast wobble, like blades beating
      const lfo = ac.createOscillator(), lg = ac.createGain();
      lfo.frequency.value = 23; lg.gain.value = 0.25;
      const am = ac.createGain(); am.gain.value = 0.75;
      lfo.connect(lg); lg.connect(am.gain);
      o1.connect(f); o2.connect(f); f.connect(am); am.connect(g); g.connect(master);
      o1.start(t); o2.start(t); lfo.start(t);
      hn = { g, f, o1, o2, lv: -1, p: 0 };
    }
    const t = ac.currentTime, lv = soundOn ? Math.max(0, Math.min(1, level)) : 0;
    const p = 105 + 55 * lv + 45 * Math.min(1, speed);
    if (Math.abs(lv - hn.lv) < 0.02 && Math.abs(p - hn.p) < 1.5) return;   // nothing new to schedule
    hn.lv = lv; hn.p = p;
    hn.g.gain.setTargetAtTime(lv * 0.09, t, 0.06);
    hn.o1.frequency.setTargetAtTime(p, t, 0.08);
    hn.o2.frequency.setTargetAtTime(p * 1.025, t, 0.08);
    hn.f.frequency.setTargetAtTime(450 + 1100 * lv, t, 0.08);
  },
};
