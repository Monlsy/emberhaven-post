// Emberhaven Post — software 3D renderer on a 2D canvas. A painter-sorted
// analytic terrain mesh, dawn sky, sea, village, lighthouse, delivery rings
// and a hand-drawn courier plane, with a lit instrument panel and HUD.
// No libraries, no images: every pixel is drawn from the world model.

import {
  groundHeight, terrainColour, mix3, ISLANDS, RINGS, RING_RADIUS, RUNWAY,
  TREES, HOUSES, LIGHTHOUSE, BOATS, CLOUDS, BIRDS, noise,
} from './world.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

function css(c, a = 1) {
  return `rgba(${Math.round(clamp(c[0], 0, 1) * 255)},${Math.round(clamp(c[1], 0, 1) * 255)},${Math.round(clamp(c[2], 0, 1) * 255)},${a})`;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = 1280; this.h = 720;
    this.cam = { x: 0, y: 200, z: 400, yaw: 0, pitch: 0 };
    this.shake = 0;
  }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = window.innerWidth; this.h = window.innerHeight;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // Build the camera basis for this frame and return a projector.
  beginCamera(g) {
    const p = g.plane;
    const cockpit = g.camMode === 'cockpit' && g.mode !== 'menu';
    let cx, cy, cz, yaw, pitch;
    if (g.mode === 'menu') {
      const t = g.time * 0.045;
      cx = Math.sin(t) * 1150; cz = Math.cos(t) * 1150 - 250; cy = 330;
      yaw = Math.atan2(-cx, cz + 250) + Math.PI; // look toward the harbour
      yaw = Math.atan2(0 - cx, -( -250 - cz));
      pitch = -0.13;
    } else if (cockpit) {
      cx = p.x; cy = p.y + 2.2; cz = p.z;
      yaw = p.heading; pitch = p.pitch * 0.92;
    } else {
      const back = 30 + p.speed * 0.1;
      const fx = Math.sin(p.heading), fz = -Math.cos(p.heading);
      cx = p.x - fx * back;
      cz = p.z - fz * back;
      cy = p.y + 10.5 - p.pitch * 14;
      const ground = groundHeight(cx, cz);
      cy = Math.max(cy, ground + 7, 8);
      yaw = p.heading; pitch = p.pitch * 0.55 - 0.055;
    }
    if (this.shake > 0.01) {
      cx += (Math.random() - 0.5) * this.shake;
      cy += (Math.random() - 0.5) * this.shake;
      this.shake *= 0.86;
    }
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const F = [Math.sin(yaw) * cp, sp, -Math.cos(yaw) * cp];
    const R = [Math.cos(yaw), 0, Math.sin(yaw)];
    const U = [
      R[1] * F[2] - R[2] * F[1],
      R[2] * F[0] - R[0] * F[2],
      R[0] * F[1] - R[1] * F[0],
    ];
    // Roll the whole view a little with the plane in cockpit mode.
    const roll = cockpit ? p.roll * 0.55 : p.roll * 0.16;
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const R2 = [R[0] * cr + U[0] * sr, R[1] * cr + U[1] * sr, R[2] * cr + U[2] * sr];
    const U2 = [U[0] * cr - R[0] * sr, U[1] * cr - R[1] * sr, U[2] * cr - R[2] * sr];
    this.cam = { x: cx, y: cy, z: cz, yaw, pitch, F, R: R2, U: U2 };
    this.focal = this.h * 1.05;
    this.cx = this.w / 2; this.cy = this.h * (cockpit ? 0.42 : 0.46);
  }

  // Project a world point. Returns {x,y,depth,scale} or null behind camera.
  project(x, y, z) {
    const c = this.cam;
    const dx = x - c.x, dy = y - c.y, dz = z - c.z;
    const depth = dx * c.F[0] + dy * c.F[1] + dz * c.F[2];
    if (depth < 2) return null;
    const sx = dx * c.R[0] + dy * c.R[1] + dz * c.R[2];
    const sy = dx * c.U[0] + dy * c.U[1] + dz * c.U[2];
    return {
      x: this.cx + (sx / depth) * this.focal,
      y: this.cy - (sy / depth) * this.focal,
      depth,
      scale: this.focal / depth,
    };
  }

  // Camera-space coordinates of a world point (x right, y up, depth ahead).
  camSpace(x, y, z) {
    const c = this.cam;
    const dx = x - c.x, dy = y - c.y, dz = z - c.z;
    return {
      x: dx * c.R[0] + dy * c.R[1] + dz * c.R[2],
      y: dx * c.U[0] + dy * c.U[1] + dz * c.U[2],
      depth: dx * c.F[0] + dy * c.F[1] + dz * c.F[2],
    };
  }

  // Project a world polygon with near-plane clipping, so terrain and the
  // runway right under the camera fill the frame instead of vanishing.
  clipPoly(corners) {
    let pts = corners.map(([x, y, z]) => this.camSpace(x, y, z));
    const near = 3;
    const clipped = [];
    for (let i = 0; i < pts.length; i++) {
      const cur = pts[i], prev = pts[(i + pts.length - 1) % pts.length];
      const curIn = cur.depth >= near, prevIn = prev.depth >= near;
      if (curIn !== prevIn) {
        const t = (near - prev.depth) / (cur.depth - prev.depth);
        clipped.push({
          x: prev.x + (cur.x - prev.x) * t,
          y: prev.y + (cur.y - prev.y) * t,
          depth: near,
        });
      }
      if (curIn) clipped.push(cur);
    }
    pts = clipped;
    if (pts.length < 3) return null;
    return pts.map(pt => ({
      x: this.cx + (pt.x / pt.depth) * this.focal,
      y: this.cy - (pt.y / pt.depth) * this.focal,
      depth: pt.depth,
      scale: this.focal / pt.depth,
    }));
  }

  poly(points, fill, stroke = null, lineWidth = 1) {
    const ctx = this.ctx;
    ctx.beginPath();
    points.forEach((pt, i) => i === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y));
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke(); }
  }

  fogMix(colour, depth) {
    const t = 1 - Math.exp(-depth / 2900);
    return mix3(colour, [0.83, 0.78, 0.72], clamp(t, 0, 0.88));
  }

  drawSky(g) {
    const ctx = this.ctx;
    const horizonY = this.cy + Math.tan(-this.cam.pitch) * this.focal * 0.55;
    const grad = ctx.createLinearGradient(0, 0, 0, Math.max(horizonY, this.h * 0.4));
    grad.addColorStop(0, '#1d2b52');
    grad.addColorStop(0.38, '#3d5a80');
    grad.addColorStop(0.68, '#7fb0b5');
    grad.addColorStop(0.88, '#f2c48d');
    grad.addColorStop(1, '#ffd9a0');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, this.w, this.h);

    // Fading dawn stars in the upper sky.
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    for (let i = 0; i < 90; i++) {
      const sx = ((i * 173.3) % this.w);
      const sy = ((i * 97.7) % (this.h * 0.34));
      const tw = 0.25 + 0.35 * Math.abs(Math.sin(g.time * 0.7 + i));
      ctx.globalAlpha = tw * (1 - sy / (this.h * 0.4));
      ctx.fillRect(sx, sy, 1.6, 1.6);
    }
    ctx.globalAlpha = 1;

    // The rising sun, east-north-east, with a warm halo.
    const sunDir = { yaw: 1.15, pitch: 0.055 };
    const dyaw = Math.atan2(Math.sin(sunDir.yaw - this.cam.yaw), Math.cos(sunDir.yaw - this.cam.yaw));
    if (Math.abs(dyaw) < 1.5) {
      const sx = this.cx + Math.tan(dyaw) * this.focal;
      const sy = this.cy - Math.tan(sunDir.pitch - this.cam.pitch) * this.focal;
      const halo = ctx.createRadialGradient(sx, sy, 4, sx, sy, this.h * 0.55);
      halo.addColorStop(0, 'rgba(255,236,190,0.95)');
      halo.addColorStop(0.12, 'rgba(255,196,120,0.55)');
      halo.addColorStop(0.45, 'rgba(255,160,110,0.16)');
      halo.addColorStop(1, 'rgba(255,160,110,0)');
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, this.w, this.h);
      ctx.beginPath();
      ctx.arc(sx, sy, this.h * 0.035, 0, TAU);
      ctx.fillStyle = '#fff3d6';
      ctx.fill();
    }
    this.horizonY = horizonY;
  }

  drawSea(g) {
    const ctx = this.ctx;
    const c = this.cam;
    // One huge quad at sea level, clipped by projection.
    const ext = 16000;
    const corners = [
      [c.x - ext, 0, c.z - ext], [c.x + ext, 0, c.z - ext],
      [c.x + ext, 0, c.z + ext], [c.x - ext, 0, c.z + ext],
    ].map(([x, y, z]) => this.project(x, y, z));
    // Sea base: fill below the horizon first (robust when corners clip).
    const grad = ctx.createLinearGradient(0, this.horizonY - 40, 0, this.h);
    grad.addColorStop(0, '#8fc3bd');
    grad.addColorStop(0.25, '#3e8b96');
    grad.addColorStop(0.7, '#1f6178');
    grad.addColorStop(1, '#174e66');
    ctx.fillStyle = grad;
    ctx.fillRect(0, Math.max(0, this.horizonY - 2), this.w, this.h);
    if (corners.every(Boolean)) this.poly(corners, 'rgba(46,120,138,0.25)');

    // Wave sparkles on a deterministic grid near the camera.
    const step = 95;
    const ox = Math.round(c.x / step) * step, oz = Math.round(c.z / step) * step;
    ctx.lineCap = 'round';
    for (let i = -16; i <= 16; i++) {
      for (let j = -16; j <= 16; j++) {
        const x = ox + i * step + noise(i + ox, j + oz, 1, 3) * 40;
        const z = oz + j * step + noise(i - ox, j - oz, 1, 4) * 40;
        if (groundHeight(x, z) > -3) continue;
        const pt = this.project(x, 0.4, z);
        if (!pt || pt.x < -30 || pt.x > this.w + 30 || pt.y < this.horizonY || pt.y > this.h + 10) continue;
        const glint = 0.5 + 0.5 * Math.sin(g.time * 1.7 + x * 0.05 + z * 0.03);
        const len = clamp(pt.scale * 7, 2, 26);
        ctx.strokeStyle = `rgba(255,230,190,${0.05 + glint * 0.16 * clamp(900 / pt.depth, 0, 1)})`;
        ctx.lineWidth = clamp(pt.scale * 0.5, 0.6, 2.4);
        ctx.beginPath();
        ctx.moveTo(pt.x - len / 2, pt.y);
        ctx.lineTo(pt.x + len / 2, pt.y);
        ctx.stroke();
      }
    }
  }

  drawTerrain(g) {
    const c = this.cam;
    const step = 84, half = 26; // 4.4 km mesh around the camera
    const ox = Math.round(c.x / step) * step, oz = Math.round(c.z / step) * step;
    const n = half * 2 + 1;
    const heights = new Float32Array(n * n);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        heights[j * n + i] = groundHeight(ox + (i - half) * step, oz + (j - half) * step);
      }
    }
    const quads = [];
    for (let j = 0; j < n - 1; j++) {
      for (let i = 0; i < n - 1; i++) {
        const x0 = ox + (i - half) * step, z0 = oz + (j - half) * step;
        const h00 = heights[j * n + i], h10 = heights[j * n + i + 1];
        const h01 = heights[(j + 1) * n + i], h11 = heights[(j + 1) * n + i + 1];
        const hMax = Math.max(h00, h10, h01, h11);
        if (hMax < -4) continue; // open sea already drawn
        const mx = x0 + step / 2, mz = z0 + step / 2;
        const mh = (h00 + h10 + h01 + h11) / 4;
        const dx = mx - c.x, dz = mz - c.z;
        const depth = dx * c.F[0] + (mh - c.y) * c.F[1] + dz * c.F[2];
        if (depth < -step) continue;
        quads.push({ x0, z0, h00, h10, h01, h11, mh, depth, mx, mz });
      }
    }
    quads.sort((a, b) => b.depth - a.depth);
    const sun = [0.72, 0.42, -0.4]; // dawn sun direction (east, up, north)
    for (const q of quads) {
      const pts = this.clipPoly([
        [q.x0, Math.max(q.h00, -3), q.z0],
        [q.x0 + step, Math.max(q.h10, -3), q.z0],
        [q.x0 + step, Math.max(q.h11, -3), q.z0 + step],
        [q.x0, Math.max(q.h01, -3), q.z0 + step],
      ]);
      if (!pts) continue;
      if (pts.every(p => p.x < -80 || p.x > this.w + 80 || p.y < -80 || p.y > this.h + 80)) continue;
      const slope = Math.max(Math.abs(q.h10 - q.h00), Math.abs(q.h01 - q.h00)) / step;
      let colour = q.mh < 0.5
        ? mix3([0.55, 0.78, 0.72], [0.93, 0.84, 0.6], clamp((q.mh + 4) / 5, 0, 1))
        : terrainColour(q.mx, q.mz, q.mh, slope);
      // Lambert-ish shading from the height gradient.
      const gx = (q.h10 + q.h11 - q.h00 - q.h01) / (2 * step);
      const gz = (q.h01 + q.h11 - q.h00 - q.h10) / (2 * step);
      const inv = 1 / Math.sqrt(gx * gx + 1 + gz * gz);
      const lambert = clamp((-gx * sun[0] + sun[1] - gz * sun[2]) * inv, 0, 1);
      const shade = 0.58 + lambert * 0.62;
      colour = [colour[0] * shade, colour[1] * shade, colour[2] * shade];
      colour = this.fogMix(colour, Math.max(0, q.depth));
      this.poly(pts, css(colour));
    }
  }

  // A world-space quad from four [x,y,z] corners.
  quad3(corners, fill) {
    const pts = this.clipPoly(corners);
    if (!pts) return null;
    this.poly(pts, fill);
    return pts;
  }

  drawRunway(g) {
    const { x, z, length, width, elev } = RUNWAY;
    const hw = width / 2, hl = length / 2, y = elev + 0.35;
    // Apron and strip.
    this.quad3([[x - hw - 26, y - 0.1, z - hl - 30], [x + hw + 60, y - 0.1, z - hl - 30],
      [x + hw + 60, y - 0.1, z + hl + 30], [x - hw - 26, y - 0.1, z + hl + 30]], '#5d6b52');
    this.quad3([[x - hw, y, z - hl], [x + hw, y, z - hl], [x + hw, y, z + hl], [x - hw, y, z + hl]], '#3c4148');
    // Edge stripes.
    for (const s of [-1, 1]) {
      this.quad3([[x + s * (hw - 1.6), y + 0.05, z - hl], [x + s * hw, y + 0.05, z - hl],
        [x + s * hw, y + 0.05, z + hl], [x + s * (hw - 1.6), y + 0.05, z + hl]], '#e8e4d8');
    }
    // Threshold piano keys at both ends.
    for (const end of [-1, 1]) {
      for (let i = -2; i <= 2; i++) {
        const bx = x + i * 6.4;
        const bz = z + end * (hl - 22);
        this.quad3([[bx - 1.7, y + 0.06, bz - 14], [bx + 1.7, y + 0.06, bz - 14],
          [bx + 1.7, y + 0.06, bz + 14], [bx - 1.7, y + 0.06, bz + 14]], '#f4f1e6');
      }
    }
    // Centreline dashes.
    for (let d = -hl + 55; d < hl - 40; d += 46) {
      this.quad3([[x - 0.9, y + 0.06, z + d], [x + 0.9, y + 0.06, z + d],
        [x + 0.9, y + 0.06, z + d + 24], [x - 0.9, y + 0.06, z + d + 24]], '#f7f3e2');
    }
    // Amber edge lights, still lit at dawn.
    const ctx = this.ctx;
    for (let d = -hl; d <= hl; d += 52) {
      for (const s of [-1, 1]) {
        const pt = this.project(x + s * (hw + 3), y + 1, z + d);
        if (!pt) continue;
        const r = clamp(pt.scale * 0.9, 1, 5);
        const glow = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, r * 4);
        glow.addColorStop(0, 'rgba(255,190,90,0.9)');
        glow.addColorStop(1, 'rgba(255,190,90,0)');
        ctx.fillStyle = glow;
        ctx.beginPath(); ctx.arc(pt.x, pt.y, r * 4, 0, TAU); ctx.fill();
        ctx.fillStyle = '#ffd98a';
        ctx.beginPath(); ctx.arc(pt.x, pt.y, r, 0, TAU); ctx.fill();
      }
    }
    // Hangars beside the apron.
    this.drawHangar(x + 78, z - 120, elev);
    this.drawHangar(x + 84, z + 40, elev);
    // Windsock: pole and an orange cone streaming with the wind.
    const wx = x - hw - 18, wz = z - 60;
    const base = this.project(wx, elev, wz);
    const top = this.project(wx, elev + 11, wz);
    if (base && top) {
      ctx.strokeStyle = '#d8d8d8'; ctx.lineWidth = clamp(top.scale * 0.35, 1, 3);
      ctx.beginPath(); ctx.moveTo(base.x, base.y); ctx.lineTo(top.x, top.y); ctx.stroke();
      const wave = Math.sin(g.time * 5) * 2;
      const tip = this.project(wx + 7 + g.wind.x * 2, elev + 10 + wave * 0.3, wz + g.wind.z * 2);
      if (tip) {
        ctx.strokeStyle = '#ff7a2f'; ctx.lineWidth = clamp(top.scale * 1.1, 2, 7);
        ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(top.x, top.y); ctx.lineTo(tip.x, tip.y); ctx.stroke();
      }
    }
  }

  drawHangar(x, z, elev) {
    const w = 34, d = 44, h = 13;
    const y = elev;
    this.quad3([[x - w / 2, y, z - d / 2], [x + w / 2, y, z - d / 2],
      [x + w / 2, y + h, z - d / 2], [x - w / 2, y + h, z - d / 2]], '#7d8a94');
    this.quad3([[x - w / 2, y, z - d / 2], [x - w / 2, y, z + d / 2],
      [x - w / 2, y + h, z + d / 2], [x - w / 2, y + h, z - d / 2]], '#66737e');
    // Arched roof suggested by two sloped quads.
    this.quad3([[x - w / 2, y + h, z - d / 2], [x, y + h + 7, z - d / 2],
      [x, y + h + 7, z + d / 2], [x - w / 2, y + h, z + d / 2]], '#a8503c');
    this.quad3([[x, y + h + 7, z - d / 2], [x + w / 2, y + h, z - d / 2],
      [x + w / 2, y + h, z + d / 2], [x, y + h + 7, z + d / 2]], '#8f4433');
    // Door.
    this.quad3([[x - w / 4, y, z - d / 2 - 0.2], [x + w / 4, y, z - d / 2 - 0.2],
      [x + w / 4, y + h - 2, z - d / 2 - 0.2], [x - w / 4, y + h - 2, z - d / 2 - 0.2]], '#4a545e');
  }

  drawVillage(g) {
    const walls = ['#f2e3c8', '#e8cfae', '#dfe6ea'];
    const roofs = ['#a8503c', '#7a4a3a', '#546e7a', '#8f5a2b'];
    const sorted = [...HOUSES].sort((a, b) => {
      const da = (a.x - this.cam.x) ** 2 + (a.z - this.cam.z) ** 2;
      const db = (b.x - this.cam.x) ** 2 + (b.z - this.cam.z) ** 2;
      return db - da;
    });
    for (const house of sorted) {
      const { x, z, h, w, d } = house;
      const wallH = 9;
      const y = h - 1;
      this.quad3([[x - w / 2, y, z - d / 2], [x + w / 2, y, z - d / 2],
        [x + w / 2, y + wallH, z - d / 2], [x - w / 2, y + wallH, z - d / 2]], walls[house.wall]);
      this.quad3([[x + w / 2, y, z - d / 2], [x + w / 2, y, z + d / 2],
        [x + w / 2, y + wallH, z + d / 2], [x + w / 2, y + wallH, z - d / 2]], '#c9b896');
      this.quad3([[x - w / 2 - 2, y + wallH, z - d / 2 - 2], [x, y + wallH + 7, z - d / 2 - 2],
        [x, y + wallH + 7, z + d / 2 + 2], [x - w / 2 - 2, y + wallH, z + d / 2 + 2]], roofs[house.roof]);
      this.quad3([[x, y + wallH + 7, z - d / 2 - 2], [x + w / 2 + 2, y + wallH, z - d / 2 - 2],
        [x + w / 2 + 2, y + wallH, z + d / 2 + 2], [x, y + wallH + 7, z + d / 2 + 2]], roofs[(house.roof + 1) % 4]);
      // Lit windows: dawn lamps in the village.
      const ctx = this.ctx;
      for (const [ox, oz] of [[-w / 4, -d / 2 - 0.3], [w / 4, -d / 2 - 0.3]]) {
        const pt = this.project(x + ox, y + 5, z + oz);
        if (pt && pt.depth < 1600) {
          const s = clamp(pt.scale * 2.2, 1.5, 9);
          ctx.fillStyle = 'rgba(255,196,96,0.95)';
          ctx.fillRect(pt.x - s / 2, pt.y - s / 2, s, s * 1.25);
        }
      }
    }
  }

  drawLighthouse(g) {
    const { x, z, h } = LIGHTHOUSE;
    const ctx = this.ctx;
    const topY = h + 46;
    // Striped tower as stacked projected quads (billboard width by depth).
    const base = this.project(x, h - 2, z);
    const top = this.project(x, topY, z);
    if (!base || !top) return;
    const wBase = clamp(base.scale * 7, 2, 60);
    const wTop = clamp(top.scale * 4.4, 1.5, 40);
    for (let i = 0; i < 5; i++) {
      const t0 = i / 5, t1 = (i + 1) / 5;
      const y0 = lerp(base.y, top.y, t0), y1 = lerp(base.y, top.y, t1);
      const w0 = lerp(wBase, wTop, t0), w1 = lerp(wBase, wTop, t1);
      this.poly([
        { x: base.x - w0 / 2, y: y0 }, { x: base.x + w0 / 2, y: y0 },
        { x: top.x + w1 / 2, y: y1 }, { x: top.x - w1 / 2, y: y1 },
      ], i % 2 ? '#c33d2e' : '#f4efe4');
    }
    // Lamp room and rotating beam.
    const lampR = clamp(top.scale * 3, 2, 16);
    ctx.fillStyle = '#2c3540';
    ctx.fillRect(top.x - lampR, top.y - lampR * 1.7, lampR * 2, lampR * 1.7);
    const beamAngle = g.time * 0.55;
    const beamYaw = beamAngle;
    const dyaw = Math.atan2(Math.sin(beamYaw - this.cam.yaw), Math.cos(beamYaw - this.cam.yaw));
    const facing = Math.cos(dyaw);
    if (facing > -0.2) {
      const len = this.w * 0.42 * clamp(facing + 0.3, 0, 1);
      const dir = Math.sin(dyaw) >= 0 ? 1 : -1;
      const grad = ctx.createLinearGradient(top.x, top.y, top.x + dir * len, top.y + len * 0.16);
      grad.addColorStop(0, 'rgba(255,240,190,0.5)');
      grad.addColorStop(1, 'rgba(255,240,190,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(top.x, top.y - lampR);
      ctx.lineTo(top.x + dir * len, top.y + len * 0.1);
      ctx.lineTo(top.x + dir * len, top.y + len * 0.3);
      ctx.lineTo(top.x, top.y + lampR * 0.4);
      ctx.closePath(); ctx.fill();
    }
    const glow = ctx.createRadialGradient(top.x, top.y - lampR * 0.8, 0, top.x, top.y - lampR * 0.8, lampR * 5);
    glow.addColorStop(0, 'rgba(255,244,200,0.95)');
    glow.addColorStop(1, 'rgba(255,244,200,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(top.x, top.y - lampR * 0.8, lampR * 5, 0, TAU); ctx.fill();
  }

  drawTrees(g) {
    const ctx = this.ctx;
    const c = this.cam;
    const visible = [];
    for (const tree of TREES) {
      const dx = tree.x - c.x, dz = tree.z - c.z;
      const dist2 = dx * dx + dz * dz;
      if (dist2 > 2400 * 2400) continue;
      const depth = dx * c.F[0] + dz * c.F[2];
      if (depth < 4) continue;
      visible.push({ tree, depth });
    }
    visible.sort((a, b) => b.depth - a.depth);
    for (const { tree, depth } of visible) {
      const base = this.project(tree.x, tree.h - 1, tree.z);
      if (!base || base.x < -40 || base.x > this.w + 40 || base.y > this.h + 40) continue;
      const heightPx = clamp(base.scale * 15 * tree.s, 2, 150);
      const widthPx = heightPx * 0.42;
      const fogT = clamp(1 - Math.exp(-depth / 2900), 0, 0.85);
      const green = mix3(
        mix3([0.1, 0.32, 0.16], [0.2, 0.45, 0.2], tree.tone),
        [0.83, 0.78, 0.72], fogT);
      // Trunk then three stacked pine tiers.
      ctx.fillStyle = css(mix3([0.32, 0.22, 0.14], [0.83, 0.78, 0.72], fogT));
      ctx.fillRect(base.x - widthPx * 0.05, base.y - heightPx * 0.18, widthPx * 0.1, heightPx * 0.18);
      ctx.fillStyle = css(green);
      for (let tier = 0; tier < 3; tier++) {
        const ty = base.y - heightPx * (0.14 + tier * 0.27);
        const tw = widthPx * (1 - tier * 0.26);
        ctx.beginPath();
        ctx.moveTo(base.x - tw / 2, ty);
        ctx.lineTo(base.x + tw / 2, ty);
        ctx.lineTo(base.x, ty - heightPx * 0.42);
        ctx.closePath(); ctx.fill();
      }
    }
  }

  drawBoats(g) {
    const ctx = this.ctx;
    const hulls = ['#b84a32', '#2e6f8e', '#d9a441'];
    for (const boat of BOATS) {
      const x = boat.x + Math.sin(boat.heading) * ((g.time * boat.speed) % 500 - 250);
      const z = boat.z - Math.cos(boat.heading) * ((g.time * boat.speed) % 500 - 250);
      const pt = this.project(x, 1.5, z);
      if (!pt || pt.depth > 3200) continue;
      const s = clamp(pt.scale, 0.02, 2.2);
      const bob = Math.sin(g.time * 1.3 + boat.x) * 1.2 * s;
      // Wake.
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = clamp(s * 1.4, 0.6, 3);
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y + bob);
      ctx.lineTo(pt.x - Math.sin(boat.heading - this.cam.yaw) * 46 * s, pt.y + bob + 7 * s);
      ctx.stroke();
      // Hull and sail.
      ctx.fillStyle = hulls[boat.hue];
      ctx.beginPath();
      ctx.moveTo(pt.x - 13 * s, pt.y + bob);
      ctx.lineTo(pt.x + 13 * s, pt.y + bob);
      ctx.lineTo(pt.x + 8 * s, pt.y + bob + 5 * s);
      ctx.lineTo(pt.x - 8 * s, pt.y + bob + 5 * s);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(250,246,235,0.95)';
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y + bob - 26 * s);
      ctx.lineTo(pt.x, pt.y + bob - 2 * s);
      ctx.lineTo(pt.x + 11 * s, pt.y + bob - 2 * s);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#5a4632';
      ctx.lineWidth = clamp(s, 0.6, 2);
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y + bob - 27 * s);
      ctx.lineTo(pt.x, pt.y + bob);
      ctx.stroke();
    }
  }

  drawClouds(g) {
    const ctx = this.ctx;
    const sorted = [...CLOUDS].sort((a, b) => {
      const da = (a.x - this.cam.x) ** 2 + (a.z - this.cam.z) ** 2;
      const db = (b.x - this.cam.x) ** 2 + (b.z - this.cam.z) ** 2;
      return db - da;
    });
    for (const cloud of sorted) {
      const x = cloud.x + ((g.time * 6) % 1200);
      const pt = this.project(x, cloud.y, cloud.z);
      if (!pt || pt.depth < 60) continue;
      const w = clamp(pt.scale * cloud.s, 30, 900);
      const hgt = w * 0.24;
      if (pt.x < -w || pt.x > this.w + w || pt.y < -hgt || pt.y > this.h) continue;
      const alpha = clamp(2200 / pt.depth, 0.1, 0.58);
      // Warm-lit dawn cloud: peach belly, pale top.
      for (let i = 0; i < 7; i++) {
        const ox = (i - 3) * w * 0.13;
        const oy = Math.sin(i * 2.1 + cloud.tone * 9) * hgt * 0.34 - Math.abs(i - 3) * -hgt * 0.06;
        const r = w * (0.17 - Math.abs(i - 3) * 0.02);
        const grad = ctx.createRadialGradient(pt.x + ox, pt.y + oy - r * 0.3, r * 0.1, pt.x + ox, pt.y + oy, r);
        grad.addColorStop(0, `rgba(255,248,240,${alpha})`);
        grad.addColorStop(0.65, `rgba(250,214,190,${alpha * 0.75})`);
        grad.addColorStop(1, 'rgba(250,214,190,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.ellipse(pt.x + ox, pt.y + oy, r, r * 0.62, 0, 0, TAU);
        ctx.fill();
      }
    }
  }

  drawBirds(g) {
    const ctx = this.ctx;
    ctx.strokeStyle = 'rgba(38,44,58,0.8)';
    ctx.lineCap = 'round';
    for (const bird of BIRDS) {
      const a = bird.phase + g.time * bird.speed;
      const x = bird.cx + Math.cos(a) * bird.r;
      const z = bird.cz + Math.sin(a) * bird.r;
      const y = bird.h + Math.sin(g.time * 0.9 + bird.phase) * 6;
      const pt = this.project(x, y, z);
      if (!pt || pt.depth > 1400) continue;
      const s = clamp(pt.scale * 2.6, 1.5, 16);
      const flap = Math.sin(g.time * 9 + bird.phase * 7) * s * 0.55;
      ctx.lineWidth = clamp(s * 0.16, 0.7, 2.4);
      ctx.beginPath();
      ctx.moveTo(pt.x - s, pt.y + flap);
      ctx.quadraticCurveTo(pt.x - s * 0.4, pt.y - s * 0.25, pt.x, pt.y);
      ctx.quadraticCurveTo(pt.x + s * 0.4, pt.y - s * 0.25, pt.x + s, pt.y + flap);
      ctx.stroke();
    }
  }

  drawRings(g) {
    const ctx = this.ctx;
    // Far rings first so the next ring glows on top.
    const order = RINGS.map((ring, i) => ({
      ring, i,
      depth: (ring.x - this.cam.x) * this.cam.F[0] + (ring.z - this.cam.z) * this.cam.F[2],
    })).sort((a, b) => b.depth - a.depth);
    for (const { ring, i } of order) {
      const done = g.ringsDone[i];
      const isNext = i === g.nextRing && g.mode !== 'menu';
      const right = [Math.cos(ring.heading), 0, Math.sin(ring.heading)];
      const pts = [];
      let behind = false;
      for (let sIdx = 0; sIdx <= 40; sIdx++) {
        const a = (sIdx / 40) * TAU;
        const px = ring.x + right[0] * Math.cos(a) * RING_RADIUS;
        const py = ring.y + Math.sin(a) * RING_RADIUS;
        const pz = ring.z + right[2] * Math.cos(a) * RING_RADIUS;
        const pt = this.project(px, py, pz);
        if (!pt) { behind = true; break; }
        pts.push(pt);
      }
      if (behind) continue;
      const centre = this.project(ring.x, ring.y, ring.z);
      if (!centre) continue;
      const pulse = isNext ? 0.75 + 0.25 * Math.sin(g.time * 4) : 1;
      const colour = done ? '110,220,150' : isNext ? '255,190,64' : '96,220,230';
      const alpha = done ? 0.35 : isNext ? 0.95 * pulse : 0.55;
      // Translucent disc so the gate reads as a target, not a wire.
      ctx.beginPath();
      pts.forEach((pt, k) => k === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y));
      ctx.closePath();
      ctx.fillStyle = `rgba(${colour},${done ? 0.04 : isNext ? 0.13 : 0.06})`;
      ctx.fill();
      // Glow pass then bright core.
      for (const [width, a] of [[9, alpha * 0.25], [4.5, alpha * 0.6], [2, alpha]]) {
        ctx.beginPath();
        pts.forEach((pt, k) => k === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y));
        ctx.closePath();
        ctx.strokeStyle = `rgba(${colour},${a})`;
        ctx.lineWidth = clamp(centre.scale * width * 0.55, 1, width * 2.2);
        ctx.stroke();
      }
      // Rim lights around the ring.
      for (let sIdx = 0; sIdx < 12; sIdx++) {
        const pt = pts[Math.floor(sIdx * 40 / 12)];
        const r = clamp(centre.scale * 1.5, 1, 5);
        ctx.fillStyle = `rgba(255,255,255,${alpha})`;
        ctx.beginPath(); ctx.arc(pt.x, pt.y, r, 0, TAU); ctx.fill();
      }
      // Beacon pillar of light for the active ring.
      if (isNext) {
        const top = this.project(ring.x, ring.y + 340, ring.z);
        const bottom = this.project(ring.x, Math.max(2, ring.y - 300), ring.z);
        if (top && bottom) {
          const wdt = clamp(centre.scale * 15, 4, 90);
          const grad = ctx.createLinearGradient(0, top.y, 0, bottom.y);
          grad.addColorStop(0, 'rgba(255,200,90,0)');
          grad.addColorStop(0.5, `rgba(255,200,90,${0.2 * pulse})`);
          grad.addColorStop(1, 'rgba(255,200,90,0)');
          ctx.fillStyle = grad;
          ctx.fillRect(centre.x - wdt / 2, top.y, wdt, bottom.y - top.y);
        }
      }
    }
  }

  drawParticles(g) {
    const ctx = this.ctx;
    for (const particle of g.particles) {
      const pt = this.project(particle.x, particle.y, particle.z);
      if (!pt) continue;
      const r = clamp(pt.scale * particle.size, 0.6, 26);
      ctx.globalAlpha = clamp(particle.life, 0, 1) * 0.85;
      ctx.fillStyle = particle.colour;
      ctx.beginPath(); ctx.arc(pt.x, pt.y, r, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // The courier plane in chase view: a cream-and-ember high-wing monoplane
  // with a spinning prop, glass canopy, parcel panniers and nav lights.
  drawPlane(g) {
    if (g.camMode === 'cockpit' && g.mode !== 'menu') return;
    if (g.mode === 'menu') return;
    const ctx = this.ctx;
    const p = g.plane;
    const cx = this.w / 2 + Math.sin(p.roll) * this.w * 0.012;
    const cy = this.h * 0.665 + p.pitch * this.h * 0.05;
    const s = Math.min(this.w, this.h * 1.7) / 1480; // plane scale
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(p.roll * 0.82);
    ctx.scale(s, s);

    // Soft shadow blob is skipped in the air; exhaust handled by particles.

    // Tailplane and fin (behind fuselage).
    ctx.fillStyle = '#d95f33';
    ctx.beginPath();
    ctx.moveTo(-118, 26); ctx.lineTo(-30, 14); ctx.lineTo(-24, 30); ctx.lineTo(-104, 42);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(118, 26); ctx.lineTo(30, 14); ctx.lineTo(24, 30); ctx.lineTo(104, 42);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#e86a3a';
    ctx.beginPath();
    ctx.moveTo(-7, 18); ctx.lineTo(0, -52); ctx.lineTo(16, -46); ctx.lineTo(14, 20);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#fff3df';
    ctx.beginPath();
    ctx.moveTo(1, -44); ctx.lineTo(13, -40); ctx.lineTo(13, -24); ctx.lineTo(2, -28);
    ctx.closePath(); ctx.fill();

    // Main wing with dihedral and ember tips.
    const wingGrad = ctx.createLinearGradient(0, -30, 0, 46);
    wingGrad.addColorStop(0, '#fff6e6');
    wingGrad.addColorStop(0.55, '#f3dfc2');
    wingGrad.addColorStop(1, '#d9b98c');
    ctx.fillStyle = wingGrad;
    ctx.beginPath();
    ctx.moveTo(-330, -18); ctx.quadraticCurveTo(-170, 2, -38, 10);
    ctx.lineTo(-38, 40); ctx.quadraticCurveTo(-190, 38, -322, 16);
    ctx.quadraticCurveTo(-338, -2, -330, -18);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(330, -18); ctx.quadraticCurveTo(170, 2, 38, 10);
    ctx.lineTo(38, 40); ctx.quadraticCurveTo(190, 38, 322, 16);
    ctx.quadraticCurveTo(338, -2, 330, -18);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#d95f33';
    ctx.beginPath();
    ctx.moveTo(-330, -18); ctx.quadraticCurveTo(-300, -8, -268, -2);
    ctx.lineTo(-262, 24); ctx.quadraticCurveTo(-300, 22, -322, 16);
    ctx.quadraticCurveTo(-338, -2, -330, -18);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(330, -18); ctx.quadraticCurveTo(300, -8, 268, -2);
    ctx.lineTo(262, 24); ctx.quadraticCurveTo(300, 22, 322, 16);
    ctx.quadraticCurveTo(338, -2, 330, -18);
    ctx.closePath(); ctx.fill();
    // Aileron hinge lines.
    ctx.strokeStyle = 'rgba(120,84,50,0.45)';
    ctx.lineWidth = 2;
    for (const sgn of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(sgn * 120, 30); ctx.quadraticCurveTo(sgn * 220, 30, sgn * 310, 12);
      ctx.stroke();
    }
    // Wing struts.
    ctx.strokeStyle = '#8a6a48';
    ctx.lineWidth = 5;
    for (const sgn of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(sgn * 34, 66); ctx.lineTo(sgn * 150, 22); ctx.stroke();
    }

    // Fuselage: tapered teardrop seen from behind-above.
    const fuseGrad = ctx.createLinearGradient(-52, 0, 52, 0);
    fuseGrad.addColorStop(0, '#cbb28c');
    fuseGrad.addColorStop(0.32, '#fff6e6');
    fuseGrad.addColorStop(0.55, '#ffeeda');
    fuseGrad.addColorStop(1, '#c4a87e');
    ctx.fillStyle = fuseGrad;
    ctx.beginPath();
    ctx.moveTo(0, -118);
    ctx.bezierCurveTo(40, -108, 54, -52, 50, 8);
    ctx.bezierCurveTo(47, 58, 30, 96, 0, 112);
    ctx.bezierCurveTo(-30, 96, -47, 58, -50, 8);
    ctx.bezierCurveTo(-54, -52, -40, -108, 0, -118);
    ctx.closePath(); ctx.fill();
    // Ember cheatline.
    ctx.fillStyle = '#d95f33';
    ctx.beginPath();
    ctx.moveTo(-50, 22); ctx.quadraticCurveTo(0, 40, 50, 22);
    ctx.lineTo(46, 46); ctx.quadraticCurveTo(0, 62, -46, 46);
    ctx.closePath(); ctx.fill();

    // Parcel panniers slung on both flanks, stamped with the post horn mark.
    for (const sgn of [-1, 1]) {
      ctx.fillStyle = '#a9743f';
      ctx.beginPath();
      ctx.roundRect(sgn > 0 ? 48 : -86, 34, 38, 44, 7);
      ctx.fill();
      ctx.fillStyle = '#8a5a30';
      ctx.fillRect(sgn > 0 ? 48 : -86, 52, 38, 6);
      ctx.fillStyle = '#fff3df';
      ctx.font = 'bold 17px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillText('✉', sgn * 67, 70);
    }

    // Glass canopy with dawn reflection.
    const glass = ctx.createLinearGradient(-34, -92, 34, -18);
    glass.addColorStop(0, '#bfe6ef');
    glass.addColorStop(0.45, '#4d7d96');
    glass.addColorStop(0.72, '#f7c489');
    glass.addColorStop(1, '#33566b');
    ctx.fillStyle = glass;
    ctx.beginPath();
    ctx.moveTo(0, -96);
    ctx.bezierCurveTo(30, -90, 38, -58, 34, -26);
    ctx.bezierCurveTo(20, -12, -20, -12, -34, -26);
    ctx.bezierCurveTo(-38, -58, -30, -90, 0, -96);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(70,50,32,0.65)';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-20, -84); ctx.quadraticCurveTo(-28, -56, -22, -34);
    ctx.stroke();
    // Pilot silhouette.
    ctx.fillStyle = 'rgba(43,36,32,0.88)';
    ctx.beginPath(); ctx.arc(0, -52, 13, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.ellipse(0, -26, 17, 12, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = '#d95f33'; // scarf
    ctx.beginPath(); ctx.ellipse(0, -40, 14, 6, 0, 0, TAU); ctx.fill();

    // Engine cowl and spinning propeller disc ahead of the nose.
    ctx.fillStyle = '#37424e';
    ctx.beginPath(); ctx.ellipse(0, -112, 30, 17, 0, 0, TAU); ctx.fill();
    const propAngle = g.time * (6 + p.throttle * 46);
    ctx.save();
    ctx.translate(0, -120);
    ctx.fillStyle = 'rgba(230,238,244,0.13)';
    ctx.beginPath(); ctx.ellipse(0, 0, 128, 30, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(240,246,250,0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(0, 0, 128, 30, 0, 0, TAU); ctx.stroke();
    for (let i = 0; i < 3; i++) {
      const a = propAngle + i * TAU / 3;
      const bx = Math.cos(a) * 122, by = Math.sin(a) * 28;
      ctx.strokeStyle = 'rgba(52,42,34,0.78)';
      ctx.lineWidth = 9;
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(bx, by); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,214,130,0.9)';
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.moveTo(bx * 0.86, by * 0.86); ctx.lineTo(bx, by);
      ctx.stroke();
    }
    ctx.fillStyle = '#e8b34b';
    ctx.beginPath(); ctx.arc(0, 0, 11, 0, TAU); ctx.fill();
    ctx.restore();

    // Landing gear when down.
    if (p.gear > 0.05) {
      ctx.strokeStyle = '#4a4238';
      ctx.lineWidth = 6;
      for (const sgn of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(sgn * 30, 78);
        ctx.lineTo(sgn * 52, 78 + 44 * p.gear);
        ctx.stroke();
        ctx.fillStyle = '#26221e';
        ctx.beginPath();
        ctx.ellipse(sgn * 54, 84 + 44 * p.gear, 11, 16, 0, 0, TAU);
        ctx.fill();
        ctx.fillStyle = '#c9c2b4';
        ctx.beginPath(); ctx.arc(sgn * 54, 84 + 44 * p.gear, 5, 0, TAU); ctx.fill();
      }
    }

    // Navigation lights: red left, green right, white tail strobe.
    const strobe = (g.time % 1.1) < 0.07;
    const lights = [
      [-330, 0, '#ff4444', true], [330, 0, '#39e07a', true],
      [0, 108, '#ffffff', strobe],
    ];
    for (const [lx, ly, colour, on] of lights) {
      if (!on) continue;
      const glow = ctx.createRadialGradient(lx, ly, 0, lx, ly, 26);
      glow.addColorStop(0, colour);
      glow.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.globalAlpha = 0.75;
      ctx.fillStyle = glow;
      ctx.beginPath(); ctx.arc(lx, ly, 26, 0, TAU); ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = colour;
      ctx.beginPath(); ctx.arc(lx, ly, 5, 0, TAU); ctx.fill();
    }
    ctx.restore();
  }

  // Cockpit view: cowl, windshield frame, yoke and the full panel.
  drawCockpit(g) {
    if (g.camMode !== 'cockpit' || g.mode === 'menu') return;
    const ctx = this.ctx;
    const p = g.plane;
    const w = this.w, h = this.h;
    // Engine cowl nose.
    const cowlGrad = ctx.createLinearGradient(0, h * 0.52, 0, h * 0.78);
    cowlGrad.addColorStop(0, '#8a4a30');
    cowlGrad.addColorStop(0.4, '#c65a33');
    cowlGrad.addColorStop(1, '#7c3c24');
    ctx.fillStyle = cowlGrad;
    ctx.beginPath();
    ctx.moveTo(w * 0.36, h * 0.78);
    ctx.quadraticCurveTo(w * 0.42, h * 0.56, w * 0.5, h * 0.545);
    ctx.quadraticCurveTo(w * 0.58, h * 0.56, w * 0.64, h * 0.78);
    ctx.closePath(); ctx.fill();
    // Prop arc.
    ctx.strokeStyle = 'rgba(240,246,250,0.28)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(w / 2, h * 0.55, w * 0.17, h * 0.045, 0, 0, TAU);
    ctx.stroke();
    // Windshield pillars and top frame.
    ctx.fillStyle = '#2e2a26';
    for (const sgn of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(w / 2 + sgn * w * 0.5, h);
      ctx.lineTo(w / 2 + sgn * w * 0.335, h * 0.1);
      ctx.lineTo(w / 2 + sgn * w * 0.375, h * 0.1);
      ctx.lineTo(w / 2 + sgn * w * 0.5, h * 0.72);
      ctx.closePath(); ctx.fill();
    }
    ctx.fillRect(0, 0, w, h * 0.045);
    ctx.beginPath();
    ctx.moveTo(w * 0.485, h * 0.045); ctx.lineTo(w * 0.515, h * 0.045);
    ctx.lineTo(w * 0.512, h * 0.3); ctx.lineTo(w * 0.488, h * 0.3);
    ctx.closePath(); ctx.fill();
    // Gunsight-style ring marker at centre (the courier's aiming hoop).
    ctx.strokeStyle = 'rgba(255,220,150,0.85)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(w / 2, h * 0.42, 26, 0, TAU); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(w / 2 - 40, h * 0.42); ctx.lineTo(w / 2 - 14, h * 0.42);
    ctx.moveTo(w / 2 + 14, h * 0.42); ctx.lineTo(w / 2 + 40, h * 0.42);
    ctx.stroke();
    // Panel.
    const panelY = h * 0.735;
    const panelGrad = ctx.createLinearGradient(0, panelY, 0, h);
    panelGrad.addColorStop(0, '#3a332c');
    panelGrad.addColorStop(0.12, '#2b2622');
    panelGrad.addColorStop(1, '#17140f');
    ctx.fillStyle = panelGrad;
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, panelY + 26);
    ctx.quadraticCurveTo(w / 2, panelY - 34, w, panelY + 26);
    ctx.lineTo(w, h);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(232,179,75,0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, panelY + 26);
    ctx.quadraticCurveTo(w / 2, panelY - 34, w, panelY + 26);
    ctx.stroke();
    // Yoke that moves with the controls.
    const yokeX = w / 2 + g.input.roll * w * 0.035;
    const yokeY = h * 0.93 + g.input.pitch * h * 0.03;
    ctx.strokeStyle = '#12100d';
    ctx.lineWidth = 13;
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(w / 2, h * 1.02); ctx.lineTo(yokeX, yokeY); ctx.stroke();
    ctx.save();
    ctx.translate(yokeX, yokeY);
    ctx.rotate(g.input.roll * 0.7);
    ctx.strokeStyle = '#241f1a';
    ctx.lineWidth = 11;
    ctx.beginPath();
    ctx.moveTo(-74, -16); ctx.quadraticCurveTo(0, 22, 74, -16);
    ctx.stroke();
    ctx.fillStyle = '#c65a33';
    ctx.beginPath(); ctx.arc(0, 4, 15, 0, TAU); ctx.fill();
    ctx.fillStyle = '#fff3df';
    ctx.font = 'bold 13px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText('✉', 0, 9);
    ctx.restore();
    void p;
  }

  gauge(cx, cy, r, label, value, min, max, format, dangerFrom = null) {
    const ctx = this.ctx;
    const t = clamp((value - min) / (max - min), 0, 1);
    const start = Math.PI * 0.75, sweep = Math.PI * 1.5;
    // Bezel and lit face.
    ctx.fillStyle = '#101216';
    ctx.beginPath(); ctx.arc(cx, cy, r + 4, 0, TAU); ctx.fill();
    const face = ctx.createRadialGradient(cx, cy - r * 0.3, r * 0.1, cx, cy, r);
    face.addColorStop(0, '#2c3542');
    face.addColorStop(1, '#141a22');
    ctx.fillStyle = face;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(232,179,75,0.65)';
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.stroke();
    // Ticks.
    for (let i = 0; i <= 10; i++) {
      const a = start + (i / 10) * sweep;
      const inner = i % 5 === 0 ? r * 0.72 : r * 0.82;
      ctx.strokeStyle = dangerFrom !== null && i / 10 >= dangerFrom ? '#ff6a55' : '#e8e2d2';
      ctx.lineWidth = i % 5 === 0 ? 2.4 : 1.2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
      ctx.lineTo(cx + Math.cos(a) * r * 0.92, cy + Math.sin(a) * r * 0.92);
      ctx.stroke();
    }
    // Needle.
    const na = start + t * sweep;
    ctx.strokeStyle = '#ffb84d';
    ctx.lineWidth = 3.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - Math.cos(na) * r * 0.16, cy - Math.sin(na) * r * 0.16);
    ctx.lineTo(cx + Math.cos(na) * r * 0.8, cy + Math.sin(na) * r * 0.8);
    ctx.stroke();
    ctx.fillStyle = '#e8b34b';
    ctx.beginPath(); ctx.arc(cx, cy, r * 0.11, 0, TAU); ctx.fill();
    // Label and digital readout.
    ctx.fillStyle = '#cfd6de';
    ctx.font = `600 ${Math.max(9, r * 0.24)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(label, cx, cy + r * 0.52);
    ctx.fillStyle = '#ffd98a';
    ctx.font = `700 ${Math.max(11, r * 0.34)}px ui-monospace, monospace`;
    ctx.fillText(format(value), cx, cy + r * 0.86);
  }

  panelBox(x, y, w, h, alpha = 0.62) {
    const ctx = this.ctx;
    ctx.fillStyle = `rgba(16,22,32,${alpha})`;
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 12); ctx.fill();
    ctx.strokeStyle = 'rgba(232,179,75,0.45)';
    ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 12); ctx.stroke();
  }

  drawHUD(g) {
    if (g.mode === 'menu') return;
    const ctx = this.ctx;
    const p = g.plane;
    const w = this.w, h = this.h;
    const knots = p.speed * 1.944;
    const feet = Math.max(0, p.y * 3.281);
    const headingDeg = ((p.heading * 180 / Math.PI) % 360 + 360) % 360;

    // Heading tape across the top centre.
    const tapeW = Math.min(460, w * 0.44), tapeX = w / 2 - tapeW / 2, tapeY = 14;
    this.panelBox(tapeX, tapeY, tapeW, 44, 0.55);
    ctx.save();
    ctx.beginPath(); ctx.roundRect(tapeX + 4, tapeY + 4, tapeW - 8, 36, 8); ctx.clip();
    ctx.textAlign = 'center';
    for (let d = -70; d <= 70; d += 10) {
      const deg = Math.round((headingDeg + d) / 10) * 10;
      const off = ((deg - headingDeg + 540) % 360) - 180;
      const x = w / 2 + off * (tapeW / 130);
      const norm = ((deg % 360) + 360) % 360;
      const label = norm === 0 ? 'N' : norm === 90 ? 'E' : norm === 180 ? 'S'
        : norm === 270 ? 'W' : String(norm / 10).padStart(2, '0');
      ctx.fillStyle = norm % 90 === 0 ? '#ffd98a' : '#dfe6ee';
      ctx.font = norm % 90 === 0 ? '700 17px system-ui, sans-serif' : '600 13px system-ui, sans-serif';
      ctx.fillText(label, x, tapeY + 30);
      ctx.fillRect(x - 1, tapeY + 34, 2, 6);
    }
    ctx.restore();
    ctx.fillStyle = '#ffb84d';
    ctx.beginPath();
    ctx.moveTo(w / 2 - 8, tapeY + 46); ctx.lineTo(w / 2 + 8, tapeY + 46); ctx.lineTo(w / 2, tapeY + 56);
    ctx.closePath(); ctx.fill();
    ctx.font = '700 15px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd98a';
    ctx.fillText(`${String(Math.round(headingDeg)).padStart(3, '0')}°`, w / 2, tapeY + 76);

    // Objective panel, top-left.
    this.panelBox(16, 14, 262, 104);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffd98a';
    ctx.font = '700 13px system-ui, sans-serif';
    ctx.fillText('✉  EMBERHAVEN POST', 30, 38);
    ctx.fillStyle = '#eef3f8';
    ctx.font = '600 16px system-ui, sans-serif';
    const objective = g.nextRing < RINGS.length
      ? `Deliver to ${RINGS[g.nextRing].label}`
      : 'All parcels away — land at Emberhaven';
    ctx.fillText(objective, 30, 62, 238);
    ctx.fillStyle = '#b9c6d4';
    ctx.font = '600 14px system-ui, sans-serif';
    ctx.fillText(`Rings  ${g.ringsDone.filter(Boolean).length} / ${RINGS.length}`, 30, 86);
    ctx.fillText(`Score  ${g.score.toLocaleString('en-US')}`, 150, 86);
    const mins = Math.floor(g.timer / 60), secs = Math.floor(g.timer % 60);
    ctx.fillText(`Time  ${mins}:${String(secs).padStart(2, '0')}`, 30, 106);
    ctx.fillText(`Wind  ${g.windLabel}`, 150, 106);

    // Instrument cluster, bottom-left (in cockpit it sits on the panel).
    const cockpit = g.camMode === 'cockpit';
    const gy = cockpit ? h * 0.865 : h - 86;
    const gr = cockpit ? Math.min(58, h * 0.078) : 52;
    const gx0 = cockpit ? w * 0.5 - gr * 4.6 : 84;
    if (!cockpit) this.panelBox(14, h - 162, 356, 148, 0.58);
    this.gauge(gx0, gy, gr, 'AIRSPEED kt', knots, 0, 220, v => String(Math.round(v)), 0.82);
    this.gauge(gx0 + gr * 2.3, gy, gr, 'ALTITUDE ft', feet, 0, 3000, v => String(Math.round(v / 10) * 10));
    this.gauge(gx0 + gr * 4.6, gy, gr, 'CLIMB ft/m', clamp(p.vspeed * 196.85, -2000, 2000), -2000, 2000,
      v => `${v >= 0 ? '+' : ''}${Math.round(v / 100) * 100}`);
    if (cockpit) {
      this.gauge(gx0 + gr * 6.9, gy, gr, 'HEADING', headingDeg, 0, 360,
        v => `${String(Math.round(v)).padStart(3, '0')}°`);
      this.gauge(gx0 + gr * 9.2, gy, gr, 'THROTTLE', p.throttle * 100, 0, 100,
        v => `${Math.round(v)}%`, 0.92);
    }

    // Throttle / flaps / gear strip, bottom-right.
    const bx = w - 216, by = h - 128;
    this.panelBox(bx, by, 200, 112, 0.58);
    ctx.textAlign = 'left';
    ctx.font = '700 12px system-ui, sans-serif';
    ctx.fillStyle = '#cfd6de';
    ctx.fillText('THROTTLE', bx + 16, by + 26);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.beginPath(); ctx.roundRect(bx + 16, by + 34, 168, 12, 6); ctx.fill();
    const thrGrad = ctx.createLinearGradient(bx + 16, 0, bx + 184, 0);
    thrGrad.addColorStop(0, '#57c785'); thrGrad.addColorStop(0.7, '#e8b34b'); thrGrad.addColorStop(1, '#e86a3a');
    ctx.fillStyle = thrGrad;
    ctx.beginPath(); ctx.roundRect(bx + 16, by + 34, 168 * p.throttle, 12, 6); ctx.fill();
    ctx.font = '600 14px system-ui, sans-serif';
    ctx.fillStyle = p.flaps ? '#7ee2a0' : '#8fa0b2';
    ctx.fillText(`FLAPS ${p.flaps ? 'DOWN' : 'UP'}`, bx + 16, by + 72);
    ctx.fillStyle = p.gear > 0.9 ? '#7ee2a0' : p.gear < 0.1 ? '#8fa0b2' : '#ffd98a';
    ctx.fillText(`GEAR ${p.gear > 0.9 ? 'DOWN' : p.gear < 0.1 ? 'UP' : 'MOVING'}`, bx + 112, by + 72);
    ctx.fillStyle = '#b9c6d4';
    ctx.font = '600 13px system-ui, sans-serif';
    ctx.fillText(g.camMode === 'cockpit' ? 'CAMERA  COCKPIT (C)' : 'CAMERA  CHASE (C)', bx + 16, by + 96);

    this.drawMinimap(g);
    this.drawTargetMarker(g);

    // Centre reticle in chase view.
    if (!cockpit && g.mode === 'flying') {
      ctx.strokeStyle = 'rgba(255,230,180,0.8)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(w / 2, h * 0.46, 17, 0, TAU); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(w / 2 - 30, h * 0.46); ctx.lineTo(w / 2 - 8, h * 0.46);
      ctx.moveTo(w / 2 + 8, h * 0.46); ctx.lineTo(w / 2 + 30, h * 0.46);
      ctx.stroke();
    }

    // Warnings.
    const warnings = [];
    if (g.stall && g.mode === 'flying') warnings.push(['STALL — nose down, add power', '#ff6a55']);
    if (g.terrainWarning && g.mode === 'flying') warnings.push(['TERRAIN AHEAD', '#ffb84d']);
    if (g.mode === 'flying' && p.y - groundHeight(p.x, p.z) < 55 && p.gear < 0.5 && p.vspeed < -2) {
      warnings.push(['GEAR UP — press G', '#ffd98a']);
    }
    warnings.forEach(([text, colour], i) => {
      const blink = Math.sin(g.time * 7) > -0.35;
      if (!blink) return;
      ctx.font = '800 21px system-ui, sans-serif';
      ctx.textAlign = 'center';
      const tw = ctx.measureText(text).width + 36;
      this.panelBox(w / 2 - tw / 2, h * 0.2 + i * 46, tw, 38, 0.72);
      ctx.fillStyle = colour;
      ctx.fillText(text, w / 2, h * 0.2 + i * 46 + 26);
    });

    // Transient banner message (ring delivered, etc.).
    if (g.banner && g.time < g.bannerUntil) {
      const fade = clamp((g.bannerUntil - g.time) / 0.5, 0, 1);
      ctx.globalAlpha = fade;
      ctx.font = '800 34px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(20,16,10,0.55)';
      ctx.fillText(g.banner, w / 2 + 2, h * 0.3 + 2);
      ctx.fillStyle = '#ffe9bd';
      ctx.fillText(g.banner, w / 2, h * 0.3);
      if (g.bannerSub) {
        ctx.font = '600 18px system-ui, sans-serif';
        ctx.fillStyle = '#e8f0f6';
        ctx.fillText(g.bannerSub, w / 2, h * 0.3 + 32);
      }
      ctx.globalAlpha = 1;
    }
  }

  drawMinimap(g) {
    const ctx = this.ctx;
    const size = 168, x0 = this.w - size - 16, y0 = 14;
    this.panelBox(x0, y0, size, size + 24, 0.6);
    ctx.save();
    ctx.beginPath(); ctx.roundRect(x0 + 6, y0 + 6, size - 12, size - 12, 10); ctx.clip();
    const seaGrad = ctx.createLinearGradient(x0, y0, x0, y0 + size);
    seaGrad.addColorStop(0, '#2c7286'); seaGrad.addColorStop(1, '#1b5069');
    ctx.fillStyle = seaGrad;
    ctx.fillRect(x0, y0, size, size);
    const scale = (size - 16) / 6800;
    const mx = wx => x0 + size / 2 + wx * scale;
    const mz = wz => y0 + size / 2 + wz * scale;
    for (const isl of ISLANDS) {
      // Irregular coastline from angular noise, sandy rim under green core.
      for (const [shrink, colour] of [[1.0, '#e6d3a3'], [0.88, isl.h > 300 ? '#7e9077' : '#54824a']]) {
        ctx.fillStyle = colour;
        ctx.beginPath();
        for (let i = 0; i <= 28; i++) {
          const a = (i / 28) * TAU;
          const wobble = 0.78 + noise(Math.cos(a) * 2.2 + isl.seed, Math.sin(a) * 2.2, 1.4, isl.seed) * 0.42;
          const rr = isl.r * scale * shrink * wobble;
          const px = mx(isl.x) + Math.cos(a) * rr;
          const py = mz(isl.z) + Math.sin(a) * rr;
          i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
        }
        ctx.closePath(); ctx.fill();
      }
    }
    // Runway tick.
    ctx.strokeStyle = '#f4f1e6';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(mx(0), mz(-RUNWAY.length / 2));
    ctx.lineTo(mx(0), mz(RUNWAY.length / 2));
    ctx.stroke();
    // Rings.
    RINGS.forEach((ring, i) => {
      ctx.fillStyle = g.ringsDone[i] ? '#57c785' : i === g.nextRing ? '#ffb84d' : '#7fd8e2';
      ctx.beginPath(); ctx.arc(mx(ring.x), mz(ring.z), i === g.nextRing ? 5 : 3.6, 0, TAU); ctx.fill();
      if (i === g.nextRing) {
        ctx.strokeStyle = 'rgba(255,184,77,0.8)';
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(mx(ring.x), mz(ring.z), 8 + Math.sin(g.time * 4) * 2, 0, TAU); ctx.stroke();
      }
    });
    // Plane arrow.
    const px = mx(g.plane.x), py = mz(g.plane.z);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(g.plane.heading);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#20303e';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, -9); ctx.lineTo(6, 7); ctx.lineTo(0, 3.5); ctx.lineTo(-6, 7);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
    ctx.restore();
    ctx.fillStyle = '#ffd98a';
    ctx.font = '700 12px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('N ↑', x0 + 12, y0 + size + 16);
    ctx.fillStyle = '#b9c6d4';
    ctx.textAlign = 'right';
    ctx.fillText('SHATTERED COAST', x0 + size - 12, y0 + size + 16);
  }

  // Off-screen / on-screen marker for the next ring (or the runway at the end).
  drawTargetMarker(g) {
    if (g.mode !== 'flying' && g.mode !== 'takeoff') return;
    const ctx = this.ctx;
    const target = g.nextRing < RINGS.length
      ? RINGS[g.nextRing]
      : { x: RUNWAY.x, y: RUNWAY.elev + 30, z: RUNWAY.z - 120, label: 'Emberhaven strip' };
    const dist = Math.hypot(target.x - g.plane.x, target.y - g.plane.y, target.z - g.plane.z);
    const pt = this.project(target.x, target.y, target.z);
    let mx, my, onScreen = false;
    if (pt && pt.x > 50 && pt.x < this.w - 50 && pt.y > 90 && pt.y < this.h - 60) {
      mx = pt.x; my = pt.y; onScreen = true;
    } else {
      const bearing = Math.atan2(target.x - g.plane.x, -(target.z - g.plane.z));
      let rel = bearing - g.plane.heading;
      rel = Math.atan2(Math.sin(rel), Math.cos(rel));
      mx = clamp(this.w / 2 + Math.sin(rel) * this.w * 0.4, 64, this.w - 64);
      my = clamp(this.h * 0.42 - (target.y - g.plane.y) * 0.55, 110, this.h - 190);
      // Arrow pointing toward the target.
      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(rel);
      ctx.fillStyle = '#ffb84d';
      ctx.beginPath();
      ctx.moveTo(0, -20); ctx.lineTo(11, 8); ctx.lineTo(0, 2); ctx.lineTo(-11, 8);
      ctx.closePath(); ctx.fill();
      ctx.restore();
      my += 30;
    }
    if (onScreen) {
      ctx.strokeStyle = 'rgba(255,184,77,0.95)';
      ctx.lineWidth = 2.4;
      const r = 15 + Math.sin(g.time * 4) * 3;
      ctx.beginPath();
      ctx.moveTo(mx, my - r); ctx.lineTo(mx + r, my); ctx.lineTo(mx, my + r); ctx.lineTo(mx - r, my);
      ctx.closePath(); ctx.stroke();
      my += r + 8;
    }
    ctx.font = '700 14px system-ui, sans-serif';
    ctx.textAlign = 'center';
    const label = `${target.label} · ${dist >= 1000 ? `${(dist / 1000).toFixed(1)} km` : `${Math.round(dist)} m`}`;
    const tw = ctx.measureText(label).width + 22;
    this.panelBox(mx - tw / 2, my, tw, 26, 0.62);
    ctx.fillStyle = '#ffe9bd';
    ctx.fillText(label, mx, my + 18);
  }

  drawMenu(g) {
    if (g.mode !== 'menu') return;
    const ctx = this.ctx;
    const w = this.w, h = this.h;
    // Vignette so the title sits on the dawn scene.
    const vig = ctx.createRadialGradient(w / 2, h * 0.42, h * 0.2, w / 2, h * 0.5, h * 0.95);
    vig.addColorStop(0, 'rgba(10,16,28,0.05)');
    vig.addColorStop(1, 'rgba(10,16,28,0.55)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd98a';
    ctx.font = '700 17px system-ui, sans-serif';
    ctx.fillText('✉   T H E   D A W N   M A I L   R U N   ✉', w / 2, h * 0.16);
    ctx.fillStyle = 'rgba(12,18,30,0.6)';
    ctx.font = '800 86px Georgia, serif';
    ctx.fillText('Emberhaven Post', w / 2 + 3, h * 0.16 + 89);
    ctx.fillStyle = '#fff6e6';
    ctx.fillText('Emberhaven Post', w / 2, h * 0.16 + 86);
    ctx.font = 'italic 600 21px Georgia, serif';
    ctx.fillStyle = '#ffe2b0';
    ctx.fillText('Eight parcels, five islands, one small plane — deliver before the kettle boils.', w / 2, h * 0.16 + 128);

    // Controls card.
    const cardW = Math.min(760, w * 0.86), cardH = 252;
    const cardX = w / 2 - cardW / 2, cardY = h * 0.52;
    this.panelBox(cardX, cardY, cardW, cardH, 0.78);
    const rows = [
      ['Shift / Ctrl', 'throttle up / down'],
      ['↑ ↓  or  W S', 'pitch  (mouse steers too)'],
      ['← →  or  A D', 'bank & turn'],
      ['F', 'flaps      G  landing gear'],
      ['Space', 'wheel brakes      C  cockpit / chase'],
      ['P', 'pause      M  mute      R  restart'],
    ];
    ctx.font = '600 17px system-ui, sans-serif';
    rows.forEach(([key, what], i) => {
      const y = cardY + 42 + i * 34;
      ctx.textAlign = 'right';
      ctx.fillStyle = '#ffd98a';
      ctx.fillText(key, w / 2 - 18, y);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#e6edf4';
      ctx.fillText(what, w / 2 + 18, y);
    });

    const pulse = 0.75 + 0.25 * Math.sin(g.time * 3.2);
    ctx.globalAlpha = pulse;
    ctx.textAlign = 'center';
    ctx.font = '800 27px system-ui, sans-serif';
    ctx.fillStyle = '#ffb84d';
    ctx.fillText('Press ENTER or click to start the engine', w / 2, cardY + cardH + 52);
    ctx.globalAlpha = 1;
    ctx.font = '600 15px system-ui, sans-serif';
    ctx.fillStyle = '#cfe0ea';
    ctx.fillText('Take off north, thread the golden rings in order, then land back at Emberhaven.', w / 2, cardY + cardH + 82);
  }

  drawEnd(g) {
    if (g.mode !== 'complete' && g.mode !== 'crashed' && g.mode !== 'paused') return;
    const ctx = this.ctx;
    const w = this.w, h = this.h;
    ctx.fillStyle = 'rgba(10,16,28,0.52)';
    ctx.fillRect(0, 0, w, h);
    const cardW = Math.min(620, w * 0.88), cardH = g.mode === 'paused' ? 210 : 330;
    const cardX = w / 2 - cardW / 2, cardY = h / 2 - cardH / 2;
    this.panelBox(cardX, cardY, cardW, cardH, 0.88);
    ctx.textAlign = 'center';
    if (g.mode === 'paused') {
      ctx.fillStyle = '#fff6e6';
      ctx.font = '800 44px Georgia, serif';
      ctx.fillText('Paused', w / 2, cardY + 78);
      ctx.font = '600 18px system-ui, sans-serif';
      ctx.fillStyle = '#dfe6ee';
      ctx.fillText('Press P to keep flying · R to restart the run', w / 2, cardY + 128);
      return;
    }
    const done = g.mode === 'complete';
    ctx.fillStyle = done ? '#ffd98a' : '#ff9a7a';
    ctx.font = '800 46px Georgia, serif';
    ctx.fillText(done ? 'Mail delivered!' : 'Down in the drink', w / 2, cardY + 70);
    ctx.font = 'italic 600 19px Georgia, serif';
    ctx.fillStyle = '#e6edf4';
    ctx.fillText(g.endLine, w / 2, cardY + 106, cardW - 60);
    const mins = Math.floor(g.timer / 60), secs = Math.floor(g.timer % 60);
    const lines = [
      ['Parcels delivered', `${g.ringsDone.filter(Boolean).length} / ${RINGS.length}`],
      ['Flight time', `${mins}:${String(secs).padStart(2, '0')}`],
      ['Landing', g.landingGrade || '—'],
      ['Final score', g.score.toLocaleString('en-US')],
    ];
    ctx.font = '600 19px system-ui, sans-serif';
    lines.forEach(([label, value], i) => {
      const y = cardY + 156 + i * 38;
      ctx.textAlign = 'right';
      ctx.fillStyle = '#b9c6d4';
      ctx.fillText(label, w / 2 - 16, y);
      ctx.textAlign = 'left';
      ctx.fillStyle = i === 3 ? '#ffd98a' : '#eef3f8';
      ctx.font = i === 3 ? '800 23px system-ui, sans-serif' : '600 19px system-ui, sans-serif';
      ctx.fillText(value, w / 2 + 16, y);
      ctx.font = '600 19px system-ui, sans-serif';
    });
    ctx.textAlign = 'center';
    ctx.font = '800 21px system-ui, sans-serif';
    ctx.fillStyle = '#ffb84d';
    ctx.fillText('Press R or ENTER to fly again', w / 2, cardY + cardH - 28);
  }

  draw(g) {
    this.beginCamera(g);
    this.drawSky(g);
    this.drawSea(g);
    this.drawClouds(g);
    this.drawTerrain(g);
    this.drawRunway(g);
    this.drawVillage(g);
    this.drawLighthouse(g);
    this.drawBoats(g);
    this.drawTrees(g);
    this.drawRings(g);
    this.drawBirds(g);
    this.drawParticles(g);
    this.drawPlane(g);
    this.drawCockpit(g);
    this.drawHUD(g);
    this.drawMenu(g);
    this.drawEnd(g);
  }
}
