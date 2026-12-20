// Emberhaven Post — game logic: flight model, courier course, scoring,
// input (keyboard + mouse), particles, and deterministic screenshot scenes.
// A dawn mail run over the Shattered Coast: take off from the Emberhaven
// grass strip, thread eight delivery rings around five islands, and land
// back home before the kettle boils.

import { Renderer } from './render.js';
import { SoundBank } from './audio.js';
import { groundHeight, RINGS, RING_RADIUS, RUNWAY } from './world.js';

const canvas = document.getElementById('game');
const status = document.getElementById('status');
const renderer = new Renderer(canvas);
const sound = new SoundBank();
renderer.resize();
window.addEventListener('resize', () => renderer.resize());

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
function angleLerp(a, b, t) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

const game = {
  mode: 'menu', // menu | takeoff | flying | complete | crashed | paused
  time: 0,
  timer: 0,
  score: 0,
  camMode: 'chase',
  nextRing: 0,
  ringsDone: RINGS.map(() => false),
  particles: [],
  banner: '',
  bannerSub: '',
  bannerUntil: -1,
  endLine: '',
  landingGrade: '',
  stall: false,
  terrainWarning: false,
  wind: { x: 1.6, z: 0.7 },
  windLabel: 'E 4 kt',
  input: { pitch: 0, roll: 0 },
  plane: null,
  prevRingSide: 0,
  stallBeepAt: 0,
  shotMode: null,
};

function freshPlane() {
  return {
    x: RUNWAY.x, y: RUNWAY.elev + 2.4, z: RUNWAY.z + 205,
    heading: 0, pitch: 0, roll: 0,
    speed: 0, vspeed: 0, throttle: 0,
    gear: 1, gearTarget: 1, flaps: false,
    airborne: false, propwash: 0,
  };
}
game.plane = freshPlane();

function say(text) { if (status) status.textContent = text; }

function banner(text, sub = '', seconds = 2.6) {
  game.banner = text;
  game.bannerSub = sub;
  game.bannerUntil = game.time + seconds;
  say(`${text}. ${sub}`);
}

function resetRun() {
  game.plane = freshPlane();
  game.mode = 'takeoff';
  game.timer = 0;
  game.score = 0;
  game.nextRing = 0;
  game.ringsDone = RINGS.map(() => false);
  game.particles = [];
  game.landingGrade = '';
  game.endLine = '';
  game.prevRingSide = ringSide(RINGS[0]);
  banner('Engine running', 'Shift for throttle — rotate at 55 kt, gear up with G', 3.4);
}

// Signed distance of the plane from a ring's plane, along its heading.
function ringSide(ring) {
  const fx = Math.sin(ring.heading), fz = -Math.cos(ring.heading);
  return (game.plane.x - ring.x) * fx + (game.plane.z - ring.z) * fz;
}

function burst(x, y, z, colour, count, speed, size, life = 1.1) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const up = (Math.random() - 0.25) * speed;
    game.particles.push({
      x, y, z,
      vx: Math.cos(a) * speed * Math.random(),
      vy: up,
      vz: Math.sin(a) * speed * Math.random(),
      life: life * (0.6 + Math.random() * 0.7),
      maxLife: life,
      colour, size: size * (0.6 + Math.random() * 0.9),
    });
  }
}

function checkRing() {
  if (game.nextRing >= RINGS.length) return;
  const ring = RINGS[game.nextRing];
  const side = ringSide(ring);
  const crossed = (game.prevRingSide < 0 && side >= 0) || (game.prevRingSide > 0 && side <= 0);
  if (crossed && game.mode === 'flying') {
    // Where in the hoop did we pass? Radial offset from the centre.
    const right = [Math.cos(ring.heading), Math.sin(ring.heading)];
    const dx = game.plane.x - ring.x, dz = game.plane.z - ring.z;
    const lateral = dx * right[0] + dz * right[1];
    const vertical = game.plane.y - ring.y;
    const radial = Math.hypot(lateral, vertical);
    if (radial <= RING_RADIUS) {
      const centred = radial < RING_RADIUS * 0.38;
      const points = centred ? 1500 : 1000;
      game.score += points;
      game.ringsDone[game.nextRing] = true;
      burst(ring.x, ring.y, ring.z, centred ? '#ffd98a' : '#8fe3ee', centred ? 70 : 44, 16, 1.5, 1.3);
      burst(game.plane.x, game.plane.y, game.plane.z, '#ffffff', 18, 7, 0.9, 0.8);
      sound.ring(centred);
      const delivered = game.nextRing + 1;
      game.nextRing++;
      if (game.nextRing >= RINGS.length) {
        banner('All eight parcels away!', `+${points} · now bring her home to Emberhaven`, 3.6);
      } else {
        banner(
          centred ? `Bullseye at ${ring.label}!` : `Delivered — ${ring.label}`,
          `+${points} · parcel ${delivered} of ${RINGS.length} · next: ${RINGS[game.nextRing].label}`,
          2.8);
      }
      game.prevRingSide = game.nextRing < RINGS.length ? ringSide(RINGS[game.nextRing]) : 0;
      return;
    }
  }
  game.prevRingSide = side;
}

function endRun(mode, line, grade = '') {
  game.mode = mode;
  game.endLine = line;
  game.landingGrade = grade;
  say(line);
}

function crash(kind) {
  const p = game.plane;
  renderer.shake = 7;
  if (kind === 'water') {
    burst(p.x, 3, p.z, '#cfeef4', 90, 15, 1.7, 1.5);
    burst(p.x, 3, p.z, '#7fc4d4', 50, 10, 2.2, 1.8);
    sound.splash();
    endRun('crashed', 'The parcels are soggy, but the fishing boats saw you down safe.');
  } else {
    burst(p.x, p.y + 3, p.z, '#ffb84d', 70, 14, 1.6, 1.3);
    burst(p.x, p.y + 3, p.z, '#6b6259', 60, 9, 2.4, 2);
    sound.thud(true);
    endRun('crashed', 'A bent prop and a bruised ego — the islanders will tow her home.');
  }
}

function land() {
  const p = game.plane;
  const onStrip = Math.abs(p.x - RUNWAY.x) < RUNWAY.width / 2 + 6
    && Math.abs(p.z - RUNWAY.z) < RUNWAY.length / 2;
  const sink = Math.abs(p.vspeed);
  const allDelivered = game.nextRing >= RINGS.length;
  if (!onStrip) {
    // A field landing: survivable, but the run is over.
    sound.thud(false);
    burst(p.x, p.y, p.z, '#cbb98c', 40, 8, 1.8, 1.4);
    endRun('complete',
      allDelivered
        ? 'Down in a meadow with the mail delivered — the farmer sends his regards.'
        : 'Down in a meadow short of the full round. The kettle wins this time.',
      'Field landing');
    if (allDelivered) { game.score += 400; sound.fanfare(); }
    return;
  }
  let grade, bonus;
  if (sink < 1.6) { grade = 'Feather — the tea did not spill'; bonus = 1200; }
  else if (sink < 3.2) { grade = 'Smooth arrival'; bonus = 800; }
  else if (sink < 5) { grade = 'Firm, but fair'; bonus = 450; }
  else { grade = 'A controlled arrival, mostly'; bonus = 150; }
  game.score += bonus;
  sound.thud(false);
  burst(p.x, p.y - 1, p.z, '#e8e0cc', 34, 7, 1.5, 1.1);
  if (allDelivered) {
    const timeBonus = Math.max(0, Math.round(6000 - game.timer * 14));
    game.score += timeBonus;
    sound.fanfare();
    endRun('complete',
      `Home before the kettle boiled. Landing +${bonus}, time bonus +${timeBonus}.`, grade);
  } else {
    endRun('complete',
      `Back on the strip with ${RINGS.length - game.nextRing} parcels still aboard.`,
      grade);
  }
}

// --- Input ---------------------------------------------------------------
const keys = new Set();
const mouse = { x: 0.5, y: 0.5, active: false, down: false };

window.addEventListener('keydown', (event) => {
  sound.unlock();
  const key = event.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)) event.preventDefault();
  if (event.repeat) return;
  keys.add(key);
  if (key === 'enter') {
    if (game.mode === 'menu' || game.mode === 'complete' || game.mode === 'crashed') {
      sound.click();
      resetRun();
    }
  } else if (key === 'r') {
    if (game.mode !== 'menu') { sound.click(); resetRun(); }
  } else if (key === 'p') {
    if (game.mode === 'flying' || game.mode === 'takeoff') {
      game.modeBeforePause = game.mode;
      game.mode = 'paused';
    } else if (game.mode === 'paused') {
      game.mode = game.modeBeforePause || 'flying';
    }
  } else if (key === 'c') {
    game.camMode = game.camMode === 'chase' ? 'cockpit' : 'chase';
    sound.click();
  } else if (key === 'm') {
    banner(sound.toggleMute() ? 'Sound off' : 'Sound on', '', 1.2);
  } else if (key === 'g') {
    const p = game.plane;
    if (p.airborne) {
      p.gearTarget = p.gearTarget > 0.5 ? 0 : 1;
      sound.click();
    }
  } else if (key === 'f') {
    game.plane.flaps = !game.plane.flaps;
    sound.click();
  }
});
window.addEventListener('keyup', (event) => keys.delete(event.key.toLowerCase()));
window.addEventListener('blur', () => keys.clear());

canvas.addEventListener('pointermove', (event) => {
  mouse.x = event.clientX / window.innerWidth;
  mouse.y = event.clientY / window.innerHeight;
  mouse.active = true;
});
canvas.addEventListener('pointerdown', () => {
  sound.unlock();
  mouse.down = true;
  if (game.mode === 'menu' || game.mode === 'complete' || game.mode === 'crashed') {
    sound.click();
    resetRun();
  }
});
window.addEventListener('pointerup', () => { mouse.down = false; });

function readInput() {
  let pitch = 0, roll = 0;
  if (keys.has('arrowup') || keys.has('w')) pitch += 1;    // pull back, climb
  if (keys.has('arrowdown') || keys.has('s')) pitch -= 1;  // push, descend
  if (keys.has('arrowleft') || keys.has('a')) roll -= 1;
  if (keys.has('arrowright') || keys.has('d')) roll += 1;
  if (mouse.active && mouse.down && (game.mode === 'flying' || game.mode === 'takeoff')) {
    roll += clamp((mouse.x - 0.5) * 2.6, -1, 1);
    pitch += clamp((0.5 - mouse.y) * 2.6, -1, 1);
  }
  game.input.pitch = clamp(pitch, -1, 1);
  game.input.roll = clamp(roll, -1, 1);
  const p = game.plane;
  if (keys.has('shift')) p.throttle = clamp(p.throttle + 0.012, 0, 1);
  if (keys.has('control')) p.throttle = clamp(p.throttle - 0.014, 0, 1);
  if (keys.has('pageup')) p.throttle = clamp(p.throttle + 0.012, 0, 1);
  if (keys.has('pagedown')) p.throttle = clamp(p.throttle - 0.014, 0, 1);
}

// --- Flight model ----------------------------------------------------------
function stepFlight(dt) {
  const p = game.plane;
  const ground = groundHeight(p.x, p.z);
  const heightAbove = p.y - ground;
  const stallSpeed = p.flaps ? 21 : 26;

  // Gear travels over about two seconds.
  p.gear = clamp(p.gear + Math.sign(p.gearTarget - p.gear) * dt * 0.5, 0, 1);

  // Attitude: pitch and bank chase the stick, with speed-dependent authority.
  const authority = clamp(p.speed / 34, 0.25, 1.15);
  const targetPitch = game.input.pitch * 0.52 * authority
    + (p.airborne ? 0.015 : 0);
  const targetRoll = game.input.roll * 1.05 * authority;
  p.pitch = lerp(p.pitch, targetPitch, 1 - Math.exp(-dt * 2.6));
  p.roll = lerp(p.roll, targetRoll, 1 - Math.exp(-dt * 3.1));

  // Turn rate from bank angle (coordinated turn), gentler on the ground.
  if (p.airborne) {
    p.heading += Math.tan(p.roll) * 9.81 / Math.max(18, p.speed) * dt * 1.55;
  } else if (p.speed > 4) {
    p.heading += game.input.roll * dt * 0.32 * clamp(p.speed / 22, 0, 1);
  }

  // Speed: thrust, drag (gear/flaps/bank), gravity along the flight path.
  const drag = 0.00042 * p.speed * p.speed
    + (p.gear > 0.5 ? 0.55 : 0.12)
    + (p.flaps ? 0.8 : 0)
    + Math.abs(Math.sin(p.roll)) * 0.7;
  const thrust = p.throttle * 13.5;
  const gravityAlong = -Math.sin(p.pitch) * 9.81 * (p.airborne ? 1 : 0);
  p.speed = clamp(p.speed + (thrust - drag + gravityAlong) * dt, 0, 96);

  // Stall: below flying speed the nose drops and lift fades.
  game.stall = p.airborne && p.speed < stallSpeed && heightAbove > 6;
  if (game.stall) {
    p.pitch = lerp(p.pitch, -0.34, dt * 1.4);
    if (game.time > game.stallBeepAt) {
      sound.stallBeep();
      game.stallBeepAt = game.time + 0.55;
    }
  }

  // Velocity from attitude; sink grows when slow or banked hard.
  const liftFactor = clamp(p.speed / (stallSpeed * 1.35), 0.25, 1);
  const sink = p.airborne
    ? (1 - liftFactor) * 11 + Math.abs(Math.sin(p.roll)) * 2.2 - (p.flaps ? 0.8 : 0)
    : 0;
  const vx = Math.sin(p.heading) * Math.cos(p.pitch) * p.speed;
  const vz = -Math.cos(p.heading) * Math.cos(p.pitch) * p.speed;
  p.vspeed = Math.sin(p.pitch) * p.speed * liftFactor - sink;
  if (!p.airborne) p.vspeed = 0;

  p.x += (vx + game.wind.x * (p.airborne ? 1 : 0)) * dt;
  p.z += (vz + game.wind.z * (p.airborne ? 1 : 0)) * dt;
  p.y += p.vspeed * dt;

  // Gentle turbulence near the peaks and in the harbour thermal.
  if (p.airborne && heightAbove < 190) {
    p.y += Math.sin(game.time * 2.3 + p.x * 0.01) * dt * 1.5;
    p.roll += Math.sin(game.time * 1.7 + p.z * 0.008) * dt * 0.05;
  }

  // Ground contact.
  const newGround = groundHeight(p.x, p.z);
  const floorY = Math.max(newGround, 0) + 2.4;
  if (!p.airborne) {
    p.y = floorY;
    if (keys.has(' ') && p.speed > 0) p.speed = Math.max(0, p.speed - dt * 16);
    // Rotate: enough speed and a pull on the stick lifts her off.
    if (p.speed > stallSpeed * 1.12 && game.input.pitch > 0.25) {
      p.airborne = true;
      p.y += 1.5;
      if (game.mode === 'takeoff') {
        game.mode = 'flying';
        banner('Airborne!', 'First parcel: Harbour Gate, straight ahead', 2.6);
      }
    }
    // Rolling off the strip into rough ground at speed is unkind.
    const onStrip = Math.abs(p.x - RUNWAY.x) < RUNWAY.width && Math.abs(p.z - RUNWAY.z) < RUNWAY.length / 2 + 60;
    if (!onStrip && p.speed > 26 && newGround > 2) crash('ground');
    if (newGround <= 0 && p.speed > 12) crash('water');
  } else if (p.y <= floorY) {
    p.y = floorY;
    const gentle = p.vspeed > -5.4 && Math.abs(p.roll) < 0.42 && p.speed < 62;
    if (newGround <= 0.5) {
      if (gentle && p.speed < 40) {
        endRun('complete', 'A tidy ditching by the fishing fleet — parcels dry, dignity damp.', 'Ditched');
        sound.splash();
      } else crash('water');
    } else if (p.gear < 0.6) {
      crash('ground');
      banner('Belly landing!', 'The gear was up — press G next time', 3);
    } else if (gentle) {
      p.airborne = false;
      land();
    } else {
      crash('ground');
    }
  }

  // Terrain warning: ground rising ahead within a few seconds of flight.
  const aheadX = p.x + Math.sin(p.heading) * p.speed * 3.2;
  const aheadZ = p.z - Math.cos(p.heading) * p.speed * 3.2;
  game.terrainWarning = p.airborne
    && groundHeight(aheadX, aheadZ) > p.y - 26
    && heightAbove < 220;

  // Exhaust puffs and wingtip vapour in hard turns.
  if (p.throttle > 0.25 && Math.random() < dt * 22) {
    game.particles.push({
      x: p.x - Math.sin(p.heading) * 7, y: p.y - 0.6, z: p.z + Math.cos(p.heading) * 7,
      vx: -Math.sin(p.heading) * 6, vy: 0.6, vz: Math.cos(p.heading) * 6,
      life: 0.7, maxLife: 0.7, colour: 'rgba(235,238,240,0.8)', size: 0.85,
    });
  }
  if (p.airborne && Math.abs(p.roll) > 0.62 && Math.random() < dt * 30) {
    const side = Math.sign(p.roll);
    game.particles.push({
      x: p.x + Math.cos(p.heading) * side * 13,
      y: p.y + 1,
      z: p.z + Math.sin(p.heading) * side * 13,
      vx: 0, vy: -0.4, vz: 0,
      life: 0.55, maxLife: 0.55, colour: 'rgba(255,255,255,0.9)', size: 0.65,
    });
  }

  checkRing();
}

function stepParticles(dt) {
  for (const particle of game.particles) {
    particle.x += particle.vx * dt;
    particle.y += particle.vy * dt;
    particle.z += particle.vz * dt;
    particle.vy -= dt * 2.2;
    particle.life -= dt / (particle.maxLife || 1);
  }
  game.particles = game.particles.filter(p => p.life > 0);
}

// --- Screenshot scenes -----------------------------------------------------
// ?shot=cover|cockpit|takeoff|landing|menu poses the game deterministically
// so the entry screenshots are real renders of exactly these states.
function poseShot(name) {
  game.shotMode = name;
  const p = game.plane;
  if (name === 'menu') {
    game.mode = 'menu';
    game.time = 42;
    return;
  }
  game.mode = 'flying';
  game.timer = 96;
  game.score = 2500;
  if (name === 'cover') {
    // Banking over the harbour toward the golden first ring, coast below.
    Object.assign(p, {
      x: -285, y: 158, z: -415, heading: 0.52, pitch: 0.03, roll: -0.36,
      speed: 52, vspeed: 2.4, throttle: 0.82, gear: 0, gearTarget: 0, airborne: true,
    });
    game.nextRing = 0;
    game.time = 30;
    banner('Deliver to Harbour Gate', '', 99);
    game.bannerUntil = -1; // keep the cover clean
  } else if (name === 'cockpit') {
    game.camMode = 'cockpit';
    game.ringsDone = [true, true, false, false, false, false, false, false];
    game.nextRing = 2;
    game.score = 4000;
    Object.assign(p, {
      x: -985, y: 262, z: -1495, heading: -1.42, pitch: -0.04, roll: 0.18,
      speed: 55, vspeed: 1.8, throttle: 0.86, gear: 0, gearTarget: 0, airborne: true,
    });
    game.time = 64;
  } else if (name === 'takeoff') {
    game.mode = 'takeoff';
    game.timer = 9;
    game.score = 0;
    Object.assign(p, {
      x: 0, y: RUNWAY.elev + 3.4, z: -88, heading: 0.02, pitch: 0.1, roll: 0.03,
      speed: 34, vspeed: 1.2, throttle: 1, gear: 1, gearTarget: 1, airborne: true,
    });
    game.time = 18;
  } else if (name === 'landing') {
    game.ringsDone = RINGS.map(() => true);
    game.nextRing = RINGS.length;
    game.score = 11800;
    game.timer = 312;
    Object.assign(p, {
      x: 14, y: 84, z: 545, heading: -0.03, pitch: -0.06, roll: 0.12,
      speed: 38, vspeed: -2.6, throttle: 0.34, gear: 1, gearTarget: 1,
      flaps: true, airborne: true,
    });
    game.time = 88;
    banner('All eight parcels away!', 'Bring her home to Emberhaven', 99);
    game.bannerUntil = game.time + 99;
  }
  game.prevRingSide = game.nextRing < RINGS.length ? ringSide(RINGS[game.nextRing]) : 0;
  say(`Emberhaven Post screenshot scene: ${name}`);
}

const shotParam = new URLSearchParams(window.location.search).get('shot');
if (shotParam) poseShot(shotParam);

// --- Main loop ---------------------------------------------------------------
let last = performance.now();
function frame(now) {
  const dt = clamp((now - last) / 1000, 0, 0.05);
  last = now;
  if (game.mode !== 'paused') {
    if (!game.shotMode) game.time += dt;
    else game.time += dt * 0.35; // gentle motion for screenshots
    readInput();
    if (game.mode === 'takeoff' || game.mode === 'flying') {
      if (!game.shotMode) {
        game.timer += dt;
        stepFlight(dt);
      } else {
        // Screenshot scenes hold their pose; only particles drift.
        game.plane.throttle = game.plane.throttle;
      }
    }
    stepParticles(dt);
  }
  const p = game.plane;
  sound.update(
    p.throttle, p.speed, p.airborne,
    game.mode === 'takeoff' || game.mode === 'flying');
  renderer.draw(game);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
say('Emberhaven Post. Press Enter to start the dawn mail run.');
