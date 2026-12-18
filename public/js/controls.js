// Flight controls for two thumbs, or a keyboard.
//  Left thumb: a stick that appears where you touch. Up and down fly forward
//    and back, left and right turn the drone (in the top view the drone flies
//    the way you push on screen instead).
//  Right thumb: the lift slider (push up to climb, down to dive) and the BOOST
//    button. With your thumb off the slider, height is automatic (the pilot
//    code works out the lever and shows it on the slider's knob).
//  Keys: W S A D or the arrows fly and turn, E climbs, Q dives, Space is BOOST,
//    V changes the camera.
//
// The stick is small and light on purpose: full power at 85% of the throw, a
// tiny dead zone, and it follows your thumb if you go past the edge, so you
// can swing straight to the other side.

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// dead zone, then straight up to full output at 85% of the throw
function shape(v, dead) {
  const a = Math.abs(v);
  if (a <= dead) return 0;
  return Math.sign(v) * Math.min(1, (a - dead) / (0.85 - dead));
}

const KEYS = {
  KeyW: 'fwd', ArrowUp: 'fwd', KeyS: 'back', ArrowDown: 'back',
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
  KeyE: 'up', KeyR: 'up', PageUp: 'up', KeyQ: 'down', KeyF: 'down', PageDown: 'down',
};

// el: { root, zone, base, knob, lift, lbase, lknob, llabel, boost }
// cb: { onBoost(), onView() }
export function makeControls(el, cb) {
  const out = { sx: 0, sy: 0, lift: 0, held: false };
  const keys = new Set();
  const kb = { sx: 0, sy: 0, lift: 0 };   // keyboard values, eased in

  // ---------- the stick ----------
  let sp = null, ox = 0, oy = 0, tx = 0, ty = 0;
  const stickR = () => clamp(Math.min(innerWidth, innerHeight) * 0.085, 36, 56);
  const land = () => matchMedia('(orientation: landscape) and (max-height: 560px)').matches;
  function sizeStick() {
    const R = stickR();
    el.base.style.width = el.base.style.height = `${R * 2}px`;
    el.base.style.left = el.base.style.top = `${-R}px`;
    const kr = Math.round(R * 0.5);
    el.knob.style.width = el.knob.style.height = `${kr * 2}px`;
    el.knob.style.left = el.knob.style.top = `${R - kr}px`;
  }
  function placeStick(x, y, kx, ky) {
    el.base.style.transform = `translate(${x}px, ${y}px)`;
    el.knob.style.transform = `translate(${kx}px, ${ky}px)`;
  }
  function restStick() {
    const r = el.zone.getBoundingClientRect();
    el.base.classList.remove('active');
    placeStick(r.width * (land() ? 0.4 : 0.5), r.height * (land() ? 0.66 : 0.5), 0, 0);
  }
  function moveStick(e) {
    const r = el.zone.getBoundingClientRect();
    let dx = e.clientX - r.left - ox, dy = e.clientY - r.top - oy;
    const R = stickR();
    const len = Math.hypot(dx, dy);
    if (len > R) {
      // past the edge: drag the whole stick along with the thumb, but never out of its area
      ox = clamp(ox + (dx / len) * (len - R), R * 0.6, Math.max(R * 0.6, r.width - R * 0.6));
      oy = clamp(oy + (dy / len) * (len - R), R * 0.6, Math.max(R * 0.6, r.height - R * 0.6));
      dx = e.clientX - r.left - ox; dy = e.clientY - r.top - oy;
      const l2 = Math.hypot(dx, dy);
      if (l2 > R) { dx = (dx / l2) * R; dy = (dy / l2) * R; }
    }
    placeStick(ox, oy, dx, dy);
    tx = shape(dx / R, 0.07);
    ty = shape(-dy / R, 0.06);
  }
  el.zone.addEventListener('pointerdown', (e) => {
    if (sp === e.pointerId) return;
    e.preventDefault();
    // a new thumb on the stick takes over, even if the browser never told us the last one lifted
    if (sp !== null) { try { el.zone.releasePointerCapture(sp); } catch {} }
    sp = e.pointerId;
    try { el.zone.setPointerCapture(sp); } catch {}
    const r = el.zone.getBoundingClientRect();
    ox = e.clientX - r.left; oy = e.clientY - r.top;
    tx = ty = 0;
    el.base.classList.add('active');
    placeStick(ox, oy, 0, 0);
  });
  el.zone.addEventListener('pointermove', (e) => { if (e.pointerId === sp) { e.preventDefault(); moveStick(e); } });
  const endStick = (e) => { if (e.pointerId !== sp) return; sp = null; tx = ty = 0; restStick(); };
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) el.zone.addEventListener(ev, endStick);

  // ---------- the lift slider ----------
  let lp = null, ly0 = 0, lv = 0;
  const liftR = () => clamp(Math.min(innerWidth, innerHeight) * 0.085, 34, 54);
  function sizeLift() {
    const R = liftR();
    el.lbase.style.height = `${R * 2 + 40}px`;
    el.lbase.style.top = `${-R - 20}px`;
  }
  function placeLift(x, y, k) {
    el.lbase.style.transform = `translate(${x}px, ${y}px) translateX(-50%)`;
    el.lknob.style.transform = `translate(-50%, ${k}px)`;
  }
  let lx0 = 0;
  function restLift() {
    const r = el.lift.getBoundingClientRect();
    el.lbase.classList.remove('active');
    autoK = 0;
    // landscape: rest just left of the BOOST button, clear of the radar and the middle of the view
    if (land()) {
      const b = el.boost.getBoundingClientRect();
      const half = (el.lbase.offsetWidth || 70) / 2;
      const x = b.width ? b.left - r.left - half - 22 : r.width * 0.5;
      const y = b.height ? b.top - r.top + b.height * 0.25 : r.height * 0.66;
      placeLift(Math.max(half + 6, x), y, 0);
    } else placeLift(r.width * 0.5, r.height * 0.5, 0);
  }
  el.lift.addEventListener('pointerdown', (e) => {
    if (lp === e.pointerId) return;
    e.preventDefault();
    if (lp !== null) { try { el.lift.releasePointerCapture(lp); } catch {} }
    lp = e.pointerId;
    try { el.lift.setPointerCapture(lp); } catch {}
    const r = el.lift.getBoundingClientRect();
    lx0 = e.clientX - r.left;
    ly0 = e.clientY - r.top;
    lv = 0;
    el.lbase.classList.add('active');
    showAuto(0, false, true);
    placeLift(lx0, ly0, 0);
  });
  el.lift.addEventListener('pointermove', (e) => {
    if (e.pointerId !== lp) return;
    e.preventDefault();
    const r = el.lift.getBoundingClientRect();
    let dy = e.clientY - r.top - ly0;
    const R = liftR(), lim = R + 20;
    if (Math.abs(dy) > R) {
      // past the end: slide the whole slider along, but keep it inside its area
      ly0 = clamp(ly0 + dy - Math.sign(dy) * R, lim, Math.max(lim, r.height - lim));
      dy = clamp(e.clientY - r.top - ly0, -R, R);
    }
    placeLift(lx0, ly0, dy);
    lv = shape(-dy / R, 0.1);
  });
  const endLift = (e) => { if (e.pointerId !== lp) return; lp = null; lv = 0; restLift(); };
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) el.lift.addEventListener(ev, endLift);

  // auto height at work: the knob slides by itself and the slider turns gold
  let autoOn = false, autoK = 0;
  function showAuto(v, on, force) {
    if (lp !== null && !force) return;
    if (on !== autoOn) {
      autoOn = on;
      el.lbase.classList.toggle('auto', on);
      if (el.llabel) el.llabel.textContent = on ? 'AUTO HEIGHT' : 'UP · DOWN';
    }
    if (force) { autoK = 0; return; }
    const k = on ? Math.round(-v * liftR() * 0.8) : 0;
    if (k !== autoK) { autoK = k; el.lknob.style.transform = `translate(-50%, ${k}px)`; }
  }

  // ---------- BOOST ----------
  el.boost.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    el.boost.classList.add('down');
    cb.onBoost();
  });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) el.boost.addEventListener(ev, () => el.boost.classList.remove('down'));

  // ---------- keyboard ----------
  const typing = (e) => e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA');
  addEventListener('keydown', (e) => {
    if (typing(e) || e.metaKey || e.ctrlKey) return;
    if (KEYS[e.code]) { keys.add(KEYS[e.code]); e.preventDefault(); }
    else if ((e.code === 'Space' || e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'KeyJ') && !e.repeat) { cb.onBoost(); e.preventDefault(); }
    else if ((e.code === 'KeyV' || e.code === 'KeyC') && !e.repeat) cb.onView && cb.onView();
  });
  addEventListener('keyup', (e) => { if (KEYS[e.code]) keys.delete(KEYS[e.code]); });
  // lost focus, the app went to the background, a call came in: let go of everything
  function releaseAll() {
    keys.clear();
    if (sp !== null) { sp = null; tx = ty = 0; restStick(); }
    if (lp !== null) { lp = null; lv = 0; restLift(); }
  }
  addEventListener('blur', releaseAll);
  addEventListener('pagehide', releaseAll);
  document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });

  function layout() { sizeStick(); sizeLift(); if (sp === null) restStick(); if (lp === null) restLift(); }
  addEventListener('resize', layout);
  addEventListener('orientationchange', () => setTimeout(layout, 300));
  requestAnimationFrame(layout);

  // stop the page from scrolling or zooming while you fly
  const inside = (e) => el.root && el.root.contains(e.target);
  for (const ev of ['touchmove', 'gesturestart', 'gesturechange', 'dblclick']) {
    document.addEventListener(ev, (e) => { if (inside(e)) e.preventDefault(); }, { passive: false });
  }
  document.addEventListener('contextmenu', (e) => { if (inside(e)) e.preventDefault(); });
  // iPhones can still zoom in on a quick double tap (on BOOST, say), which pushes the stick off
  // the screen. Cancelling the touches on the flying controls themselves stops that; the
  // pointer events the controls use still arrive.
  for (const t of [el.zone, el.lift, el.boost]) {
    for (const ev of ['touchstart', 'touchend']) t.addEventListener(ev, (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
  }
  // ...and if the page ends up zoomed anyway, put it back
  const vv = window.visualViewport;
  const meta = document.querySelector('meta[name="viewport"]');
  if (vv && meta) {
    const base = meta.getAttribute('content');
    let fixing = false;
    vv.addEventListener('resize', () => {
      if (vv.scale > 1.02 && !fixing) {
        fixing = true;
        meta.setAttribute('content', base + ', minimum-scale=1');
        setTimeout(() => { meta.setAttribute('content', base); scrollTo(0, 0); fixing = false; layout(); }, 350);
      } else if (!fixing) layout();
    });
  }

  // Call once a frame: returns the current controls, sx/sy/lift in -1..1.
  function read(dt) {
    const k = 1 - Math.exp(-14 * dt);
    const want = (a, b) => (keys.has(a) ? 1 : 0) - (keys.has(b) ? 1 : 0);
    kb.sx += (want('right', 'left') - kb.sx) * k;
    kb.sy += (want('fwd', 'back') - kb.sy) * k;
    kb.lift += (want('up', 'down') - kb.lift) * k;
    const snap = (v) => (Math.abs(v) < 0.02 ? 0 : v);
    out.sx = sp !== null ? tx : snap(kb.sx);
    out.sy = sp !== null ? ty : snap(kb.sy);
    out.lift = lp !== null ? lv : snap(kb.lift);
    // your thumb on the slider (even held still) or E/Q down: you fly the height yourself
    out.held = lp !== null || keys.has('up') || keys.has('down') || out.lift !== 0;
    return out;
  }
  return { read, layout, showAuto, usingKeys: () => keys.size > 0 };
}
