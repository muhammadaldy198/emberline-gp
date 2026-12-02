'use strict';
// EMBERLINE GP — 3 laps, 8 racers, 1 volcano. Top-down circuit racer:
// follow the ember line around Caldera Circuit, draft rivals, spend nitro
// on the crater straight, and cross the chequered finish before lap 3 ends.
const cv = document.getElementById('cv'), ctx = cv.getContext('2d');
const W = 1280, H = 720;
const TAU = Math.PI * 2;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
function angDiff(a, b) { let d = (a - b) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; }

// ---- Track: closed Catmull-Rom spline through control points (world px) ----
const CTRL = [
  [0, -1500], [900, -1450], [1550, -900], [1400, -150], [1850, 450],
  [1300, 1050], [450, 850], [-150, 1350], [-1050, 1150], [-1600, 500],
  [-1250, -250], [-1750, -950], [-950, -1400]
];
const SAMPLES = 900, track = [];
function splinePoint(t) {
  const n = CTRL.length, f = ((t % 1) + 1) % 1 * n, i = Math.floor(f), u = f - i;
  const p = k => CTRL[(i + k + n) % n];
  const [x0, y0] = p(-1), [x1, y1] = p(0), [x2, y2] = p(1), [x3, y3] = p(2);
  const cr = (a, b, c, d) => 0.5 * ((2 * b) + (-a + c) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (-a + 3 * b - 3 * c + d) * u * u * u);
  return [cr(x0, x1, x2, x3), cr(y0, y1, y2, y3)];
}
for (let i = 0; i < SAMPLES; i++) {
  const [x, y] = splinePoint(i / SAMPLES);
  const [nx, ny] = splinePoint((i + 1) / SAMPLES);
  track.push({ x, y, ang: Math.atan2(ny - y, nx - x) });
}
const ROAD_HALF = 118;
function nearestIdx(x, y, hint) {
  let best = hint, bd = 1e18;
  for (let k = -60; k <= 60; k++) {
    const i = (hint + k + SAMPLES) % SAMPLES, dx = track[i].x - x, dy = track[i].y - y;
    const d = dx * dx + dy * dy;
    if (d < bd) { bd = d; best = i; }
  }
  return { idx: best, dist: Math.sqrt(bd) };
}

// ---- Scenery: volcano, pines, rocks, grandstand (deterministic scatter) ----
let seed = 1234567;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const trees = [], rocks = [];
for (let i = 0; i < 520; i++) {
  const x = (rnd() - 0.5) * 5200, y = (rnd() - 0.5) * 4200;
  let ok = true;
  for (let s = 0; s < SAMPLES; s += 6) { const dx = track[s].x - x, dy = track[s].y - y; if (dx * dx + dy * dy < 210 * 210) { ok = false; break; } }
  if (!ok) continue;
  if (rnd() < 0.78) trees.push({ x, y, r: 16 + rnd() * 22, hue: rnd() });
  else rocks.push({ x, y, r: 10 + rnd() * 20, a: rnd() * TAU });
}

// ---- Racers ----
const NAMES = ['YOU', 'VESK', 'MIRA', 'OTTO', 'JUNO', 'PIKE', 'SABLE', 'RENN'];
const COLORS = ['#ffd23e', '#e8483f', '#3fa7e8', '#7ed957', '#b06ee8', '#ff8c42', '#e8e3d8', '#42e8c8'];
const LAPS = 3;
let racers = [], state = 'title', raceTime = 0, countdown = 0, cam = { x: 0, y: 0, zoom: 0.62 };
let particles = [], skid = [], banner = '', bannerT = 0;
function gridSlot(i) {
  const back = 40 + Math.floor(i / 2) * 64, side = (i % 2 ? 1 : -1) * 44;
  const p = track[(SAMPLES - Math.round(back / 11)) % SAMPLES];
  return { x: p.x + Math.cos(p.ang + Math.PI / 2) * side, y: p.y + Math.sin(p.ang + Math.PI / 2) * side, ang: p.ang, idx: (SAMPLES - Math.round(back / 11)) % SAMPLES };
}
function resetRace() {
  racers = NAMES.map((name, i) => {
    const g = gridSlot(i);
    return {
      name, color: COLORS[i], x: g.x, y: g.y, ang: g.ang, vx: 0, vy: 0,
      idx: g.idx, lap: 1, prog: -Math.floor(i / 2) * 6 - 4, finished: 0,
      skill: i === 0 ? 1 : 0.86 + rnd() * 0.13, lane: (rnd() - 0.5) * 90,
      nitro: 1, best: 0, lapStart: 0, offroad: false, speed: 0
    };
  });
  particles = []; skid = []; raceTime = 0; countdown = 3.2; state = 'count';
  banner = ''; bannerT = 0;
}
const player = () => racers[0];
function rankOf(r) {
  return 1 + racers.filter(o => o !== r && (o.finished && !r.finished || o.prog > r.prog)).length;
}

// ---- Input ----
const keys = {};
addEventListener('keydown', e => { keys[e.code] = true; if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].includes(e.code)) e.preventDefault(); });
addEventListener('keyup', e => keys[e.code] = false);
let mouseDown = false;
cv.addEventListener('mousedown', () => { mouseDown = true; if (state === 'title' || state === 'done') resetRace(); });
addEventListener('mouseup', () => mouseDown = false);

// ---- Physics ----
function stepCar(r, input, dt) {
  const fx = Math.cos(r.ang), fy = Math.sin(r.ang);
  const fwd = r.vx * fx + r.vy * fy;
  const latx = r.vx - fx * fwd, laty = r.vy - fy * fwd;
  const near = nearestIdx(r.x, r.y, r.idx);
  const prevIdx = r.idx; r.idx = near.idx;
  let dIdx = r.idx - prevIdx;
  if (dIdx > SAMPLES / 2) dIdx -= SAMPLES; if (dIdx < -SAMPLES / 2) dIdx += SAMPLES;
  if (state === 'race' && !r.finished) {
    r.prog += dIdx;
    if (prevIdx > SAMPLES * 0.8 && r.idx < SAMPLES * 0.2 && r.prog > SAMPLES * 0.5) {
      const lt = raceTime - r.lapStart; r.lapStart = raceTime;
      if (!r.best || lt < r.best) r.best = lt;
      r.lap++;
      if (r === player()) {
        if (r.lap > LAPS) { banner = 'FINISH!'; }
        else banner = r.lap === LAPS ? 'FINAL LAP!' : 'LAP ' + r.lap + ' / ' + LAPS;
        bannerT = 2.2;
      }
      if (r.lap > LAPS) { r.finished = raceTime; r.lap = LAPS; }
    }
  }
  r.offroad = near.dist > ROAD_HALF;
  const grip = input.hand ? 2.2 : 9.5;
  r.vx -= latx * Math.min(1, grip * dt); r.vy -= laty * Math.min(1, grip * dt);
  const topSpeed = (r.offroad ? 235 : 560) * r.skill;
  let accel = 0;
  if (input.up) accel = 340;
  if (input.down) accel = fwd > 30 ? -520 : -190;
  const boosting = input.nitro && r.nitro > 0 && input.up;
  if (boosting) { accel += 430; r.nitro = Math.max(0, r.nitro - dt * 0.34); spawnFlame(r); }
  else r.nitro = Math.min(1, r.nitro + dt * 0.055);
  r.vx += fx * accel * dt; r.vy += fy * accel * dt;
  const drag = r.offroad ? 1.5 : 0.32;
  r.vx -= r.vx * drag * dt; r.vy -= r.vy * drag * dt;
  const sp = Math.hypot(r.vx, r.vy), cap = boosting ? topSpeed * 1.38 : topSpeed;
  if (sp > cap) { r.vx *= cap / sp; r.vy *= cap / sp; }
  const steerAuthority = clamp(Math.abs(fwd) / 150, 0, 1) * (fwd < 0 ? -1 : 1);
  r.ang += input.steer * 2.55 * steerAuthority * dt * (input.hand ? 1.45 : 1);
  r.x += r.vx * dt; r.y += r.vy * dt;
  r.speed = Math.hypot(r.vx, r.vy);
  if (Math.abs(latx) + Math.abs(laty) > 130 && sp > 180) {
    skid.push({ x: r.x, y: r.y, a: r.ang, life: 5 });
    if (skid.length > 700) skid.shift();
  }
  if (r.offroad && sp > 120 && Math.random() < 0.5)
    particles.push({ x: r.x, y: r.y, vx: -r.vx * 0.2 + (Math.random() - 0.5) * 60, vy: -r.vy * 0.2 + (Math.random() - 0.5) * 60, life: 0.7, col: '#9a7d55', r: 5 + Math.random() * 7 });
}
function spawnFlame(r) {
  const bx = r.x - Math.cos(r.ang) * 30, by = r.y - Math.sin(r.ang) * 30;
  particles.push({ x: bx, y: by, vx: -Math.cos(r.ang) * 260 + (Math.random() - 0.5) * 70, vy: -Math.sin(r.ang) * 260 + (Math.random() - 0.5) * 70, life: 0.32, col: Math.random() < 0.5 ? '#ffb03a' : '#ff5a2a', r: 6 + Math.random() * 8 });
}
function aiInput(r) {
  const look = 26 + Math.round(r.speed / 22);
  const tp = track[(r.idx + look) % SAMPLES];
  const tx = tp.x + Math.cos(tp.ang + Math.PI / 2) * r.lane;
  const ty = tp.y + Math.sin(tp.ang + Math.PI / 2) * r.lane;
  const want = Math.atan2(ty - r.y, tx - r.x);
  const diff = angDiff(want, r.ang);
  const ahead = track[(r.idx + 70) % SAMPLES];
  const curve = Math.abs(angDiff(ahead.ang, track[r.idx].ang));
  const targetSpeed = 560 * r.skill * clamp(1.15 - curve * 1.5, 0.42, 1);
  return {
    up: r.speed < targetSpeed, down: r.speed > targetSpeed + 90,
    steer: clamp(diff * 2.4, -1, 1), hand: false,
    nitro: curve < 0.12 && r.nitro > 0.55 && r.speed > 380
  };
}
function playerInput() {
  return {
    up: !!(keys.KeyW || keys.ArrowUp), down: !!(keys.KeyS || keys.ArrowDown),
    steer: (keys.KeyA || keys.ArrowLeft ? -1 : 0) + (keys.KeyD || keys.ArrowRight ? 1 : 0),
    hand: !!keys.Space, nitro: !!(keys.ShiftLeft || keys.ShiftRight)
  };
}
function collide() {
  for (let i = 0; i < racers.length; i++) for (let j = i + 1; j < racers.length; j++) {
    const a = racers[i], b = racers[j];
    const dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
    if (d2 < 46 * 46 && d2 > 0.01) {
      const d = Math.sqrt(d2), push = (46 - d) / 2, nx = dx / d, ny = dy / d;
      a.x -= nx * push; a.y -= ny * push; b.x += nx * push; b.y += ny * push;
      const rvx = b.vx - a.vx, rvy = b.vy - a.vy, rel = rvx * nx + rvy * ny;
      if (rel < 0) { a.vx += nx * rel * 0.7; a.vy += ny * rel * 0.7; b.vx -= nx * rel * 0.7; b.vy -= ny * rel * 0.7; }
    }
  }
}
function update(dt) {
  if (state === 'count') { countdown -= dt; if (countdown <= 0) { state = 'race'; banner = 'GO!'; bannerT = 1.1; racers.forEach(r => r.lapStart = 0); } }
  if (state === 'race') {
    raceTime += dt;
    if (keys.KeyR) { const g = gridSlot(0), p = player(); p.x = track[p.idx].x; p.y = track[p.idx].y; p.ang = track[p.idx].ang; p.vx = p.vy = 0; }
    racers.forEach((r, i) => stepCar(r, i === 0 ? playerInput() : aiInput(r), dt));
    collide();
    if (player().finished && state === 'race') state = 'done';
  }
  particles = particles.filter(p => (p.life -= dt) > 0);
  particles.forEach(p => { p.x += p.vx * dt; p.y += p.vy * dt; });
  skid = skid.filter(s => (s.life -= dt) > 0);
  if (bannerT > 0) bannerT -= dt;
  const p = racers.length ? player() : { x: 0, y: -1500, vx: 0, vy: 0 };
  cam.x = lerp(cam.x, p.x + p.vx * 0.35, Math.min(1, dt * 4));
  cam.y = lerp(cam.y, p.y + p.vy * 0.35, Math.min(1, dt * 4));
}

// ---- Drawing ----
function worldToScreen(x, y) { return [(x - cam.x) * cam.zoom + W / 2, (y - cam.y) * cam.zoom + H / 2]; }
function drawTrack() {
  // grass
  ctx.fillStyle = '#274d24'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#2d5729';
  for (let i = 0; i < 40; i++) {
    const gx = ((i * 733) % 2600) - 1300 - cam.x * cam.zoom % 2600, gy = ((i * 389) % 1600) - 800 - cam.y * cam.zoom % 1600;
    ctx.beginPath(); ctx.ellipse(gx + W / 2, gy + H / 2, 190, 90, i, 0, TAU); ctx.fill();
  }
  // volcano inside the circuit
  const [vx, vy] = worldToScreen(80, -180);
  const vg = ctx.createRadialGradient(vx, vy - 30, 30, vx, vy, 430 * cam.zoom);
  vg.addColorStop(0, '#ff7a2a'); vg.addColorStop(0.18, '#8a4a2b'); vg.addColorStop(0.55, '#5d4632'); vg.addColorStop(1, 'rgba(60,45,30,0)');
  ctx.fillStyle = vg; ctx.beginPath(); ctx.arc(vx, vy, 430 * cam.zoom, 0, TAU); ctx.fill();
  ctx.fillStyle = '#ffb03a'; ctx.beginPath(); ctx.ellipse(vx, vy - 26 * cam.zoom, 74 * cam.zoom, 26 * cam.zoom, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = '#ff5a2a'; ctx.beginPath(); ctx.ellipse(vx, vy - 26 * cam.zoom, 46 * cam.zoom, 16 * cam.zoom, 0, 0, TAU); ctx.fill();
  // lava stream
  ctx.strokeStyle = '#ff6a2a'; ctx.lineWidth = 13 * cam.zoom; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(vx, vy); ctx.quadraticCurveTo(vx + 160 * cam.zoom, vy + 210 * cam.zoom, vx + 90 * cam.zoom, vy + 430 * cam.zoom); ctx.stroke();
  // road: kerb, asphalt, ember centre line
  const path = () => { ctx.beginPath(); track.forEach((p, i) => { const [x, y] = worldToScreen(p.x, p.y); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.closePath(); };
  ctx.lineJoin = 'round';
  path(); ctx.strokeStyle = '#c33'; ctx.lineWidth = (ROAD_HALF * 2 + 26) * cam.zoom; ctx.stroke();
  path(); ctx.strokeStyle = '#e8e3d8'; ctx.lineWidth = (ROAD_HALF * 2 + 12) * cam.zoom; ctx.setLineDash([46 * cam.zoom, 46 * cam.zoom]); ctx.stroke(); ctx.setLineDash([]);
  path(); ctx.strokeStyle = '#3a3f46'; ctx.lineWidth = ROAD_HALF * 2 * cam.zoom; ctx.stroke();
  path(); ctx.strokeStyle = 'rgba(255,150,50,.85)'; ctx.lineWidth = 5 * cam.zoom; ctx.setLineDash([34 * cam.zoom, 30 * cam.zoom]); ctx.stroke(); ctx.setLineDash([]);
  // skid marks
  ctx.strokeStyle = 'rgba(15,15,18,.5)'; ctx.lineWidth = 7 * cam.zoom;
  skid.forEach(s => { const [x, y] = worldToScreen(s.x, s.y); ctx.beginPath(); ctx.moveTo(x - Math.cos(s.a) * 14 * cam.zoom, y - Math.sin(s.a) * 14 * cam.zoom); ctx.lineTo(x + Math.cos(s.a) * 14 * cam.zoom, y + Math.sin(s.a) * 14 * cam.zoom); ctx.stroke(); });
  // start / finish chequers + gantry
  const s0 = track[0], [fx, fy] = worldToScreen(s0.x, s0.y);
  ctx.save(); ctx.translate(fx, fy); ctx.rotate(s0.ang); ctx.scale(cam.zoom, cam.zoom);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 12; c++) {
    ctx.fillStyle = (r + c) % 2 ? '#111' : '#f4f1e8';
    ctx.fillRect(-14 + r * 14, -ROAD_HALF + c * (ROAD_HALF * 2 / 12), 14, ROAD_HALF * 2 / 12);
  }
  ctx.fillStyle = '#20242b'; ctx.fillRect(-34, -ROAD_HALF - 66, 16, 66); ctx.fillRect(-34, ROAD_HALF, 16, 66);
  ctx.fillRect(-38, -ROAD_HALF - 96, 24, ROAD_HALF * 2 + 192);
  ctx.fillStyle = '#ffd23e'; ctx.font = 'bold 34px Verdana'; ctx.textAlign = 'center';
  ctx.save(); ctx.translate(-26, 0); ctx.rotate(Math.PI / 2); ctx.fillText('EMBERLINE GP · FINISH', 0, 12); ctx.restore();
  ctx.restore();
  // trees & rocks
  trees.forEach(t => {
    const [x, y] = worldToScreen(t.x, t.y); if (x < -60 || y < -60 || x > W + 60 || y > H + 60) return;
    ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.beginPath(); ctx.ellipse(x + 6, y + 8, t.r * cam.zoom, t.r * 0.6 * cam.zoom, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = t.hue < 0.5 ? '#1e5c2e' : '#2a7038';
    ctx.beginPath(); ctx.arc(x, y, t.r * cam.zoom, 0, TAU); ctx.fill();
    ctx.fillStyle = '#3a8a4a'; ctx.beginPath(); ctx.arc(x - t.r * 0.3 * cam.zoom, y - t.r * 0.3 * cam.zoom, t.r * 0.55 * cam.zoom, 0, TAU); ctx.fill();
  });
  rocks.forEach(r => {
    const [x, y] = worldToScreen(r.x, r.y); if (x < -60 || y < -60 || x > W + 60 || y > H + 60) return;
    ctx.save(); ctx.translate(x, y); ctx.rotate(r.a); ctx.fillStyle = '#6b6259';
    ctx.beginPath(); ctx.moveTo(-r.r * cam.zoom, r.r * 0.6 * cam.zoom); ctx.lineTo(0, -r.r * cam.zoom); ctx.lineTo(r.r * cam.zoom, r.r * 0.6 * cam.zoom); ctx.closePath(); ctx.fill(); ctx.restore();
  });
  particles.forEach(p => { const [x, y] = worldToScreen(p.x, p.y); ctx.globalAlpha = clamp(p.life * 2, 0, 1); ctx.fillStyle = p.col; ctx.beginPath(); ctx.arc(x, y, p.r * cam.zoom, 0, TAU); ctx.fill(); });
  ctx.globalAlpha = 1;
}
function drawCar(r) {
  const [x, y] = worldToScreen(r.x, r.y);
  ctx.save(); ctx.translate(x, y); ctx.rotate(r.ang); ctx.scale(cam.zoom, cam.zoom);
  ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.ellipse(4, 7, 34, 17, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = '#15171c';
  [[-20, -19], [16, -19], [-20, 13], [16, 13]].forEach(([wx, wy]) => ctx.fillRect(wx, wy, 15, 8));
  ctx.fillStyle = r.color;
  ctx.beginPath(); ctx.moveTo(34, 0); ctx.lineTo(16, -15); ctx.lineTo(-24, -15); ctx.lineTo(-32, -8); ctx.lineTo(-32, 8); ctx.lineTo(-24, 15); ctx.lineTo(16, 15); ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fillRect(-26, -3, 54, 6);
  ctx.fillStyle = '#1b2a3a'; ctx.beginPath(); ctx.ellipse(2, 0, 15, 10, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = '#9fd8ff'; ctx.beginPath(); ctx.ellipse(7, 0, 8, 7, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = '#20242b'; ctx.fillRect(-36, -17, 8, 34);
  ctx.fillStyle = '#fff6c8'; ctx.beginPath(); ctx.arc(31, -9, 4, 0, TAU); ctx.arc(31, 9, 4, 0, TAU); ctx.fill();
  ctx.restore();
  ctx.font = 'bold 13px Verdana'; ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(0,0,0,.55)'; const w = ctx.measureText(r.name).width + 12;
  ctx.fillRect(x - w / 2, y - 52, w, 19);
  ctx.fillStyle = r === player() ? '#ffd23e' : '#fff'; ctx.fillText(r.name, x, y - 38);
}
function fmt(t) { const m = Math.floor(t / 60), s = t - m * 60; return m + ':' + (s < 10 ? '0' : '') + s.toFixed(2); }
function panel(x, y, w, h) { ctx.fillStyle = 'rgba(16,18,24,.82)'; ctx.strokeStyle = '#ffd23e'; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(x, y, w, h, 10); ctx.fill(); ctx.stroke(); }
function drawHUD() {
  const p = player(), kmh = Math.round((p.speed || 0) * 0.42);
  panel(18, 16, 300, 118);
  ctx.textAlign = 'left'; ctx.fillStyle = '#ffd23e'; ctx.font = 'bold 30px Verdana';
  ctx.fillText('LAP ' + Math.min(p.lap, LAPS) + ' / ' + LAPS, 36, 56);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 22px Verdana';
  ctx.fillText('POS ' + rankOf(p) + ' / 8', 36, 90);
  ctx.font = '16px Verdana'; ctx.fillStyle = '#d8c9a8';
  ctx.fillText('TIME ' + fmt(raceTime) + (p.best ? '   BEST ' + fmt(p.best) : ''), 36, 118);
  // speedometer
  panel(W - 252, H - 158, 234, 140);
  ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.font = 'bold 62px Verdana';
  ctx.fillText(kmh, W - 135, H - 72);
  ctx.font = 'bold 17px Verdana'; ctx.fillStyle = '#d8c9a8'; ctx.fillText('km/h', W - 135, H - 44);
  ctx.fillStyle = '#333'; ctx.fillRect(W - 232, H - 36, 194, 13);
  ctx.fillStyle = p.nitro > 0.25 ? '#ff8c2a' : '#c33'; ctx.fillRect(W - 232, H - 36, 194 * p.nitro, 13);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 11px Verdana'; ctx.fillText('NITRO · SHIFT', W - 135, H - 25);
  // standings
  panel(W - 252, 16, 234, 196);
  ctx.textAlign = 'left'; ctx.fillStyle = '#ffd23e'; ctx.font = 'bold 17px Verdana'; ctx.fillText('STANDINGS', W - 232, 42);
  [...racers].sort((a, b) => (b.finished ? 1e9 - b.finished : b.prog) - (a.finished ? 1e9 - a.finished : a.prog)).forEach((r, i) => {
    ctx.fillStyle = r.color; ctx.fillRect(W - 232, 54 + i * 19, 14, 12);
    ctx.fillStyle = r === p ? '#ffd23e' : '#fff'; ctx.font = 'bold 14px Verdana';
    ctx.fillText((i + 1) + '. ' + r.name + (r.finished ? '  ' + fmt(r.finished) : '  L' + Math.min(r.lap, LAPS)), W - 210, 65 + i * 19);
  });
  // minimap
  panel(18, H - 218, 200, 200);
  ctx.strokeStyle = '#8a94a6'; ctx.lineWidth = 7; ctx.lineJoin = 'round'; ctx.beginPath();
  track.forEach((tp, i) => { const x = 118 + tp.x * 0.042, y = H - 118 + tp.y * 0.042; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  ctx.closePath(); ctx.stroke();
  racers.forEach(r => { ctx.fillStyle = r.color; ctx.beginPath(); ctx.arc(118 + r.x * 0.042, H - 118 + r.y * 0.042, r === p ? 6 : 4, 0, TAU); ctx.fill(); });
  ctx.fillStyle = '#d8c9a8'; ctx.font = 'bold 12px Verdana'; ctx.textAlign = 'center'; ctx.fillText('CALDERA CIRCUIT', 118, H - 28);
  if (p.offroad && state === 'race') { ctx.fillStyle = '#ffb03a'; ctx.font = 'bold 24px Verdana'; ctx.fillText('OFF ROAD — SLOW!', W / 2, 54); }
  if (bannerT > 0 && banner) {
    ctx.font = 'bold 64px Verdana'; ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillText(banner, W / 2 + 3, 153);
    ctx.fillStyle = '#ffd23e'; ctx.fillText(banner, W / 2, 150);
  }
  if (state === 'count') {
    ctx.font = 'bold 110px Verdana'; ctx.textAlign = 'center';
    ctx.fillStyle = countdown > 0.2 ? '#fff' : '#7ed957';
    ctx.fillText(countdown > 0.2 ? Math.ceil(countdown) : 'GO!', W / 2, H / 2 - 60);
    ctx.font = 'bold 24px Verdana'; ctx.fillStyle = '#ffd23e';
    ctx.fillText('3 LAPS · BEAT 7 RIVALS · NITRO ON THE CRATER STRAIGHT', W / 2, H / 2 - 10);
  }
}
function drawTitle() {
  drawTrack(); racers.forEach(drawCar);
  ctx.fillStyle = 'rgba(10,8,6,.55)'; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd23e'; ctx.font = 'bold 92px Verdana'; ctx.fillText('EMBERLINE GP', W / 2, 210);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 30px Verdana';
  ctx.fillText('3 LAPS · 8 RACERS · 1 VOLCANO', W / 2, 262);
  ctx.font = '21px Verdana'; ctx.fillStyle = '#e8dcc0';
  ctx.fillText('Race the Caldera Circuit: draft rivals, drift the hairpins,', W / 2, 330);
  ctx.fillText('burn nitro down the crater straight, cross the chequered finish.', W / 2, 362);
  ctx.fillText('WASD / arrows drive · SHIFT nitro · SPACE handbrake · R reset', W / 2, 420);
  ctx.fillStyle = '#c33'; ctx.beginPath(); ctx.roundRect(W / 2 - 170, 470, 340, 76, 14); ctx.fill();
  ctx.strokeStyle = '#ffd23e'; ctx.lineWidth = 4; ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.font = 'bold 40px Verdana'; ctx.fillText('▶ START RACE', W / 2, 522);
}
function drawDone() {
  drawTrack(); racers.forEach(drawCar); drawHUD();
  const p = player(), pos = rankOf(p);
  ctx.fillStyle = 'rgba(10,8,6,.62)'; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center'; ctx.fillStyle = '#ffd23e'; ctx.font = 'bold 84px Verdana';
  ctx.fillText(pos === 1 ? '🏆 YOU WIN!' : 'FINISHED P' + pos, W / 2, 240);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 30px Verdana';
  ctx.fillText('TIME ' + fmt(p.finished || raceTime) + (p.best ? '   BEST LAP ' + fmt(p.best) : ''), W / 2, 300);
  ctx.font = '22px Verdana'; ctx.fillStyle = '#e8dcc0';
  ctx.fillText('Click to race again — 3 laps, 8 racers, 1 volcano.', W / 2, 360);
}
function draw() {
  if (state === 'title') return drawTitle();
  if (state === 'done') return drawDone();
  drawTrack(); racers.forEach(drawCar); drawHUD();
}
// Demo / screenshot mode: ?demo=race|title|done places cars mid-action.
const demo = new URLSearchParams(location.search).get('demo');
resetRace();
if (demo === 'title') { state = 'title'; cam.x = track[0].x; cam.y = track[0].y; }
else if (demo) {
  state = 'race'; raceTime = 74.32;
  racers.forEach((r, i) => {
    const idx = (240 - i * 17 + SAMPLES) % SAMPLES, tp = track[idx];
    r.idx = idx; r.x = tp.x + Math.cos(tp.ang + Math.PI / 2) * (i % 2 ? 42 : -42);
    r.y = tp.y + Math.sin(tp.ang + Math.PI / 2) * (i % 2 ? 42 : -42);
    r.ang = tp.ang; r.vx = Math.cos(tp.ang) * 470; r.vy = Math.sin(tp.ang) * 470;
    r.speed = 470; r.lap = 2; r.prog = SAMPLES + idx - i * 17; r.nitro = 0.72; r.best = 38.41;
  });
  if (demo === 'done') { player().finished = 118.64; player().lap = LAPS; state = 'done'; }
  cam.x = player().x; cam.y = player().y;
} else state = 'title';
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.033, (now - last) / 1000); last = now;
  if (!demo) update(dt);
  draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
