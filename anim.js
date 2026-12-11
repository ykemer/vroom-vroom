// anim.js
// ---------------------------------------------------------------------------
// 3D crankshaft + pistons animation (software-rendered on a 2D canvas, no
// libraries). Every cylinder gets its own crank throw, rod and piston. The
// throw angle is derived from that cylinder's real firing angle, so the
// pistons reach combustion TDC in exactly the engine's firing order. Banks are
// tilted by the engine's V angle (180° for boxers). Drag to rotate the view.
// Units: 1 = crank radius.
// ---------------------------------------------------------------------------

const STROKE_COLORS = ['#ff8a3d', '#8b93a6', '#3db8ff', '#e6c84a']; // power, exhaust, intake, compression
const ROD_L = 3.4, BORE_R = 1.15, PISTON_H = 1.5;

const view = { yaw: -0.55, pitch: 0.3, dragging: false };

const V_ANGLES = { 'v6-odd': 90, v6: 60, 'v10-f1': 72, 'v10-even': 72, v12: 60, w8: 40, w12: 40, w16: 40 };
function vAngleFor(engine) {
  if (engine.group === 'Boxer (flat)') return 180;
  if (engine.group !== 'V engines' && engine.group !== 'W engines') return 0;
  return V_ANGLES[engine.id] ?? 90;
}

const throwCache = {};
/** One entry per cylinder: crank slot (axial position), bank axis angle (rad) and firing angle. */
function throwsFor(engine) {
  if (throwCache[engine.id]) return throwCache[engine.id];
  const fire = {};
  buildEvents(engine).forEach((e) => { fire[e.cyl] = e.angle; });
  const n = engine.firingOrder.length;
  const vAng = vAngleFor(engine);
  let order, pitch;
  if (vAng === 0) {
    order = Array.from({ length: n }, (_, i) => ({ cyl: i + 1, axis: 0 }));
    pitch = 2.5;
  } else {
    const side = (c) => (engine.group === 'Boxer (flat)' ? (c % 2 === 1 ? 0 : 1) : engine.bankOf(c));
    const banks = [[], []];
    for (let c = 1; c <= n; c++) banks[side(c)].push(c);
    order = [];
    for (let i = 0; i < Math.max(banks[0].length, banks[1].length); i++) {
      if (banks[0][i]) order.push({ cyl: banks[0][i], axis: -vAng / 2, bank: 0 });
      if (banks[1][i]) order.push({ cyl: banks[1][i], axis: vAng / 2, bank: 1 });
    }
    pitch = 1.5;
  }
  const t = order.map((o, i) => ({
    cyl: o.cyl, axis: (o.axis * Math.PI) / 180, bank: o.bank ?? 0, fire: fire[o.cyl], x: i * pitch,
  }));
  const length = (t.length - 1) * pitch;
  t.forEach((o) => { o.x -= length / 2; });
  return (throwCache[engine.id] = { throws: t, length, pitch });
}

// ---- tiny 3D helpers --------------------------------------------------------
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const yz = (phi) => [0, Math.cos(phi), Math.sin(phi)];  // direction in the plane perpendicular to the crank axis (phi from +Y)

/** Extrude a closed ring of points by vector e. Pushes sides + caps into `faces`. */
function prism(faces, ring, e, color, opt = {}) {
  const n = ring.length;
  const top = ring.map((p) => add(p, e));
  let c = [0, 0, 0];
  ring.forEach((p) => { c = add(c, p); });
  c = add(mul(c, 1 / n), mul(e, 0.5));
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    faces.push({ pts: [ring[i], ring[j], top[j], top[i]], color: opt.sideColor || color, center: c, cull: !opt.concave, shine: opt.shine });
  }
  if (!opt.noCaps) {
    faces.push({ pts: ring, color: opt.capColor || color, center: c, cull: !opt.concave, shine: opt.shine, cap: true });
    faces.push({ pts: top, color: opt.capColor || color, center: c, cull: !opt.concave, shine: opt.shine, cap: true });
  }
}

/** Cylinder of radius R, length len, centred at c along unit axis a. */
function cyl(faces, c, a, R, len, color, opt = {}) {
  const ref = Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const b1 = norm(cross(a, ref)), b2 = cross(a, b1);
  const N = opt.n || 18;
  const start = sub(c, mul(a, len / 2));
  const ring = [];
  for (let i = 0; i < N; i++) {
    const t = (i / N) * Math.PI * 2;
    ring.push(add(start, add(mul(b1, R * Math.cos(t)), mul(b2, R * Math.sin(t)))));
  }
  prism(faces, ring, mul(a, len), color, opt);
}

function buildScene(engine, crankDeg, glow) {
  const { throws, length } = throwsFor(engine);
  const faces = [];
  const labels = [];
  const X = [1, 0, 0];
  const METAL = '#a3a9b8', DARK = '#5c6272', STEEL = '#c5cad6', IRON = '#6b7080';

  // Main shaft, flange at the output end.
  const halfLen = length / 2 + 1.7;
  cyl(faces, [0, 0, 0], X, 0.75, halfLen * 2, IRON, { n: 16 });
  cyl(faces, [-halfLen - 0.5, 0, 0], X, 1.5, 1.0, STEEL, { n: 24 });
  for (let k = 0; k < 4; k++) {   // flange bolt holes
    const a = (k * Math.PI) / 2 + Math.PI / 4;
    cyl(faces, [-halfLen - 1.02, 0.95 * Math.cos(a), 0.95 * Math.sin(a)], X, 0.22, 0.06, '#2a2e38', { n: 8 });
  }

  for (const t of throws) {
    const delta = ((crankDeg - t.fire) * Math.PI) / 180;      // 0 = this cylinder's combustion TDC
    const theta = (((crankDeg - t.fire) % 720) + 720) % 720;
    const stroke = Math.floor(theta / 180);
    const flash = theta < 90 ? (1 - theta / 90) * glow : 0;

    const u = yz(t.axis);                                      // bank axis (up the bore)
    const w = yz(t.axis + Math.PI / 2);
    const pinDir = add(mul(u, Math.cos(delta)), mul(w, Math.sin(delta)));
    const origin = [t.x, 0, 0];
    const P = add(origin, pinDir);                             // crank pin centre (r = 1)
    const s = Math.cos(delta) + Math.sqrt(ROD_L * ROD_L - Math.sin(delta) ** 2);
    const Q = add(origin, mul(u, s));                          // piston pin centre

    // Pin journal + both webs with counterweights.
    cyl(faces, P, X, 0.42, 0.8, STEEL, { n: 12 });
    const phiPin = Math.atan2(pinDir[2], pinDir[1]);
    for (const dx of [-0.55, 0.55]) {
      const ring = [];
      const tang = yz(phiPin + Math.PI / 2);
      const pc = (k) => add([t.x + dx - 0.15, 0, 0], k);
      ring.push(pc(add(pinDir, mul(tang, 0.5))));
      for (let k = 0; k <= 8; k++) {                           // counterweight arc opposite the pin
        const a = phiPin + Math.PI * (0.62 + (0.76 * k) / 8);
        ring.push(pc(mul(yz(a), 1.5)));
      }
      ring.push(pc(sub(pinDir, mul(tang, 0.5))));
      prism(faces, ring, [0.3, 0, 0], IRON, { concave: true, capColor: '#80869a' });
    }

    // Connecting rod: big end, beam, small end.
    cyl(faces, P, X, 0.66, 0.6, DARK, { n: 14 });
    const dir = norm(sub(Q, P));
    const side = norm(cross(dir, X));
    const beam = (p, wd, th) => [
      add(p, add(mul(side, wd), mul(X, th))), add(p, add(mul(side, wd), mul(X, -th))),
      add(p, add(mul(side, -wd), mul(X, -th))), add(p, add(mul(side, -wd), mul(X, th))),
    ];
    const rodRing = beam(add(P, mul(dir, 0.5)), 0.42, 0.22);
    const rodEnd = sub(sub(Q, mul(dir, 0.35)), add(P, mul(dir, 0.5)));
    prism(faces, rodRing, rodEnd, METAL, { shine: 0.5 });
    cyl(faces, Q, X, 0.28, 0.55, DARK, { n: 10 });

    // Piston: skirt, ring bands, crown, wrist-pin bosses.
    const crownC = add(origin, mul(u, s + PISTON_H * 0.45));
    const pistonC = add(origin, mul(u, s + PISTON_H * 0.05));
    const crownColor = flash > 0.04 ? mix('#c9ced9', '#ffb15a', Math.min(1, flash * 1.4)) : '#b9bfcc';
    cyl(faces, pistonC, u, BORE_R, PISTON_H * 0.9, METAL, { n: 22, capColor: crownColor, shine: 0.6 });
    for (const off of [0.25, 0.42]) {
      cyl(faces, add(origin, mul(u, s + PISTON_H * 0.45 - off * 0.7 - 0.05)), u, BORE_R + 0.025, 0.07, '#3d414d', { n: 22, noCaps: true });
    }
    cyl(faces, Q, X, 0.46, BORE_R * 2 - 0.1, '#7b8192', { n: 10 });

    // Combustion flash: bright glow disc above the crown.
    if (flash > 0.04) {
      cyl(faces, add(crownC, mul(u, 0.4)), u, BORE_R * 0.95, 0.5, mix('#ff9a3c', '#fff4cf', flash), { n: 22, glow: flash });
    }
    labels.push({ p: add(crownC, mul(u, 1.6)), text: String(t.cyl), color: STROKE_COLORS[stroke], flash });
  }
  return { faces, labels, length };
}

// ---- rendering -------------------------------------------------------------
const LIGHT = norm([-0.4, 0.8, -0.5]);

function shade(hex, n, shine) {
  const p = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const d = Math.max(0, dot(n, LIGHT));
  const k = 0.3 + 0.75 * d;
  const spec = (shine || 0.25) * Math.pow(d, 12) * 120;
  return `rgb(${p.map((v) => Math.min(255, Math.round(v * k + spec))).join(',')})`;
}

function drawEngineAnim(canvas, engine, crank, glow) {
  const dpr = window.devicePixelRatio || 1;
  const W = Math.round(canvas.clientWidth * dpr);
  if (!W) return;
  const H = Math.round(W * 0.5);
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  const g = canvas.getContext('2d');
  attachDrag(canvas);

  // Backdrop.
  const bg = g.createRadialGradient(W / 2, H * 0.45, H * 0.05, W / 2, H / 2, W * 0.6);
  bg.addColorStop(0, '#2c303a'); bg.addColorStop(1, '#0e1015');
  g.fillStyle = bg; g.fillRect(0, 0, W, H);

  const { faces, labels, length } = buildScene(engine, crank, glow);

  const cy = Math.cos(view.yaw), sy = Math.sin(view.yaw), cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
  const rot = (p) => {            // world -> view; +z = away from camera
    const x = p[0] * cy + p[2] * sy, z1 = -p[0] * sy + p[2] * cy;
    return [x, p[1] * cp + z1 * sp, -p[1] * sp + z1 * cp];
  };
  const D = 70;
  const span = (length + 6) * Math.abs(cy) + 9 * Math.abs(sy) + 1;
  const scale = Math.min((W * 0.95) / span, (H * 0.95) / (11 + length * Math.abs(sy) * 0.5));
  const proj = (v) => { const k = D / (D + v[2]); return [W / 2 + v[0] * scale * k, H * 0.62 - v[1] * scale * k]; };

  const out = [];
  for (const f of faces) {
    const v = f.pts.map(rot);
    const c = v.reduce((a, p) => add(a, p), [0, 0, 0]).map((x) => x / v.length);
    let n = norm(cross(sub(f.pts[1], f.pts[0]), sub(f.pts[2], f.pts[1])));
    const fc = f.pts.reduce((a, p) => add(a, p), [0, 0, 0]).map((x) => x / f.pts.length);
    if (dot(n, sub(fc, f.center)) < 0) n = mul(n, -1);
    const nv = rot(n);
    if (f.cull && nv[2] > 0.02) continue;                         // facing away
    out.push({ f, v, depth: c[2], n: nv });
  }
  out.sort((a, b) => b.depth - a.depth);

  for (const { f, v, n } of out) {
    g.beginPath();
    v.forEach((p, i) => { const q = proj(p); if (i) g.lineTo(q[0], q[1]); else g.moveTo(q[0], q[1]); });
    g.closePath();
    if (f.glow) { g.fillStyle = f.color; g.globalAlpha = 0.45 + 0.4 * f.glow; }
    else { g.fillStyle = shade(f.color, n, f.shine); }
    g.fill();
    if (!f.glow) { g.strokeStyle = 'rgba(0,0,0,0.28)'; g.lineWidth = 0.6 * dpr; g.stroke(); }
    g.globalAlpha = 1;
  }

  // Cylinder numbers (coloured by current stroke) and flash halos.
  g.font = `600 ${12 * dpr}px system-ui, sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const l of labels) {
    const q = proj(rot(l.p));
    if (l.flash > 0.04) {
      const halo = g.createRadialGradient(q[0], q[1], 0, q[0], q[1], 40 * dpr);
      halo.addColorStop(0, `rgba(255,190,100,${0.55 * l.flash})`); halo.addColorStop(1, 'rgba(255,150,50,0)');
      g.fillStyle = halo; g.fillRect(q[0] - 40 * dpr, q[1] - 40 * dpr, 80 * dpr, 80 * dpr);
    }
    g.fillStyle = l.color;
    g.fillText(l.text, q[0], q[1]);
  }

  // Legend.
  g.textAlign = 'left'; g.font = `${11 * dpr}px system-ui, sans-serif`;
  ['power', 'exhaust', 'intake', 'compression'].forEach((name, i) => {
    const lx = 10 * dpr + i * 92 * dpr, ly = H - 12 * dpr;
    g.fillStyle = STROKE_COLORS[i]; g.fillRect(lx, ly - 4 * dpr, 8 * dpr, 8 * dpr);
    g.fillStyle = '#9aa1b2'; g.fillText(name, lx + 12 * dpr, ly);
  });
  g.textAlign = 'right';
  g.fillText('drag to rotate', W - 10 * dpr, H - 12 * dpr);
}

function attachDrag(canvas) {
  if (canvas._drag) return;
  canvas._drag = true;
  canvas.style.cursor = 'grab';
  let last = null;
  canvas.addEventListener('pointerdown', (e) => { last = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); canvas.style.cursor = 'grabbing'; });
  canvas.addEventListener('pointerup', () => { last = null; canvas.style.cursor = 'grab'; });
  canvas.addEventListener('pointermove', (e) => {
    if (!last) return;
    view.yaw += (e.clientX - last[0]) * 0.01;
    view.pitch = Math.max(-1.2, Math.min(1.3, view.pitch + (e.clientY - last[1]) * 0.01));
    last = [e.clientX, e.clientY];
  });
}

function mix(a, b, t) {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [pa, pb] = [p(a), p(b)];
  return '#' + pa.map((v, i) => Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, '0')).join('');
}
