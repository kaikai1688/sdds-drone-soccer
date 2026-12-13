// Phone controls: a floating joystick (put your thumb anywhere in the zone)
// and a BOOST button. Keyboard works too: WASD / arrows to fly, Space to boost.

export function makeControls({ zone, base, knob, boostBtn, onMove, onBoost }) {
  let pid = null, ox = 0, oy = 0, vx = 0, vy = 0;
  const keys = new Set();
  const radius = () => Math.max(46, Math.min(80, Math.min(innerWidth, innerHeight) * 0.13));

  function emit() {
    let x = vx, y = vy;
    if (pid === null && keys.size) {
      x = (keys.has('right') ? 1 : 0) - (keys.has('left') ? 1 : 0);
      y = (keys.has('down') ? 1 : 0) - (keys.has('up') ? 1 : 0);
      const m = Math.hypot(x, y); if (m > 1) { x /= m; y /= m; }
    }
    onMove(x, y);
  }

  function place(x, y, kx, ky) {
    base.style.transform = `translate(${x}px, ${y}px)`;
    knob.style.transform = `translate(${kx}px, ${ky}px)`;
  }
  function rest() {
    const r = zone.getBoundingClientRect();
    base.classList.remove('active');
    const land = matchMedia('(orientation: landscape) and (max-height: 560px)').matches;
    place(r.width * (land ? 0.36 : 0.5), r.height * (land ? 0.72 : 0.5), 0, 0);
  }

  zone.addEventListener('pointerdown', (e) => {
    if (pid !== null) return;
    e.preventDefault();
    pid = e.pointerId;
    try { zone.setPointerCapture(pid); } catch {}
    const r = zone.getBoundingClientRect();
    ox = e.clientX - r.left; oy = e.clientY - r.top;
    base.classList.add('active');
    place(ox, oy, 0, 0);
    vx = vy = 0; emit();
  });
  zone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pid) return;
    e.preventDefault();
    const r = zone.getBoundingClientRect();
    let dx = e.clientX - r.left - ox, dy = e.clientY - r.top - oy;
    const R = radius();
    const len = Math.hypot(dx, dy);
    if (len > R) { dx *= R / len; dy *= R / len; }
    place(ox, oy, dx, dy);
    const l2 = Math.hypot(dx, dy);
    let m = Math.min(1, l2 / R);
    m = m < 0.12 ? 0 : (m - 0.12) / 0.88;   // small dead zone in the middle
    vx = l2 ? (dx / l2) * m : 0;
    vy = l2 ? (dy / l2) * m : 0;
    emit();
  });
  const end = (e) => {
    if (e.pointerId !== pid) return;
    pid = null; vx = vy = 0; rest(); emit();
  };
  zone.addEventListener('pointerup', end);
  zone.addEventListener('pointercancel', end);
  zone.addEventListener('lostpointercapture', end);

  const press = (e) => {
    e.preventDefault();
    boostBtn.classList.add('down');
    onBoost();
  };
  boostBtn.addEventListener('pointerdown', press);
  const up = () => boostBtn.classList.remove('down');
  boostBtn.addEventListener('pointerup', up);
  boostBtn.addEventListener('pointercancel', up);
  boostBtn.addEventListener('pointerleave', up);

  const KEYMAP = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right' };
  addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    if (KEYMAP[e.code]) { keys.add(KEYMAP[e.code]); emit(); e.preventDefault(); }
    else if ((e.code === 'Space' || e.code === 'ShiftLeft' || e.code === 'KeyJ') && !e.repeat) { onBoost(); e.preventDefault(); }
  });
  addEventListener('keyup', (e) => { if (KEYMAP[e.code]) { keys.delete(KEYMAP[e.code]); emit(); } });
  addEventListener('blur', () => { keys.clear(); pid = null; vx = vy = 0; rest(); emit(); });
  addEventListener('resize', rest);
  // stop the page from scrolling or zooming while you play
  for (const ev of ['touchmove', 'gesturestart', 'dblclick']) {
    document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
  }
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  requestAnimationFrame(rest);
  return { rest };
}
