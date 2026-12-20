// Emberhaven Post — the world: a dawn archipelago of five islands in a
// turquoise sea, one grass-strip airfield, a lighthouse point, a fishing
// village, and a courier course of eight glowing delivery rings.
// Coordinates: x = east, y = up, z = south (so heading 0 flies toward -z).
// All terrain is analytic: island domes shaped by ridged value noise, so the
// same height function drives rendering, collision and the minimap.

export const SEA = 0;
export const RUNWAY = {
  x: 0, z: 0, heading: 0, // strip runs north-south, take off toward -z
  length: 520, width: 34, elev: 22,
};

// Island domes: centre, radius, peak height, ruggedness, seed.
export const ISLANDS = [
  { x: 120, z: 340, r: 980, h: 108, rough: 0.42, seed: 11, name: 'Emberhaven' },
  { x: -1500, z: -1250, r: 760, h: 330, rough: 0.95, seed: 23, name: 'Kestrel Peak' },
  { x: 1450, z: -1050, r: 680, h: 210, rough: 0.7, seed: 37, name: 'Solace Isle' },
  { x: 1250, z: 1150, r: 820, h: 260, rough: 0.85, seed: 41, name: 'Brinewatch' },
  { x: -1350, z: 1050, r: 620, h: 170, rough: 0.6, seed: 53, name: 'Mothlight Cay' },
  { x: 150, z: -2350, r: 900, h: 420, rough: 1.1, seed: 67, name: 'The Anvil' },
  { x: -2600, z: -300, r: 700, h: 240, rough: 0.8, seed: 71, name: 'Far Lantern' },
  { x: 2650, z: 250, r: 760, h: 300, rough: 0.9, seed: 83, name: 'Gullspire' },
];

function hash2(x, z, seed) {
  let n = Math.sin(x * 127.1 + z * 311.7 + seed * 74.7) * 43758.5453;
  return n - Math.floor(n);
}

function smooth(t) { return t * t * (3 - 2 * t); }
function clamp01(v) { return Math.max(0, Math.min(1, v)); }

// Value noise in [0,1], cell size `scale` metres.
export function noise(x, z, scale, seed) {
  const gx = x / scale, gz = z / scale;
  const ix = Math.floor(gx), iz = Math.floor(gz);
  const fx = smooth(gx - ix), fz = smooth(gz - iz);
  const a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed);
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}

// Ridged fractal noise in [0,1]: sharp crests for mountain spines.
function ridged(x, z, seed) {
  let sum = 0, amp = 0.55, scale = 620;
  for (let o = 0; o < 4; o++) {
    const n = 1 - Math.abs(noise(x, z, scale, seed + o * 13) * 2 - 1);
    sum += n * n * amp;
    amp *= 0.5; scale *= 0.45;
  }
  return Math.min(1, sum);
}

// Terrain height at (x,z). Negative below the sea.
export function groundHeight(x, z) {
  let h = -26; // seabed
  for (const isl of ISLANDS) {
    const dx = x - isl.x, dz = z - isl.z;
    const d = Math.sqrt(dx * dx + dz * dz) / isl.r;
    if (d > 1.45) continue;
    // Dome profile with a flattened summit plateau on the home island.
    const dome = Math.max(0, 1 - d * d);
    const ridge = ridged(x, z, isl.seed);
    const detail = noise(x, z, 130, isl.seed + 5) * 14;
    let ih = -18 + dome * dome * isl.h * (0.45 + 0.75 * ridge * isl.rough)
      + dome * detail;
    // Beach shelf: ease the shoreline so sand meets water gently.
    if (ih > -6 && ih < 10) ih = -6 + (ih + 6) * 0.55;
    if (ih > h) h = ih;
  }
  // Carve the departure valley: a low green corridor from the strip north
  // to the harbour, so the first ring hangs over coast, not a mountainside.
  if (Math.abs(x) < 430 && z > -1250 && z < 420) {
    const side = smooth(clamp01((Math.abs(x) - 150) / 280));
    const capped = Math.min(h, 34 + noise(x, z, 240, 17) * 22);
    h = capped * (1 - side) + h * side;
  }
  // Flatten the airfield plateau around the runway and village.
  const ax = Math.abs(x - RUNWAY.x), az = Math.abs(z - RUNWAY.z);
  const flat = Math.max(ax / 210, az / 420);
  if (flat < 1.6) {
    const t = smooth(Math.min(1, Math.max(0, (flat - 0.55) / 0.9)));
    h = RUNWAY.elev * (1 - t) + h * t;
  }
  return h;
}

// Biome colour for a terrain point, before fog and lighting.
export function terrainColour(x, z, h, slope) {
  const n = noise(x, z, 90, 99);
  const n2 = noise(x, z, 26, 7);
  if (h < 1.2) return [0.93, 0.82, 0.58];                    // wet sand
  if (h < 5) return mix3([0.95, 0.86, 0.62], [0.55, 0.72, 0.38], (h - 1.2) / 3.8);
  if (h > 235 && slope < 0.9) return mix3([0.82, 0.85, 0.9], [0.97, 0.98, 1], n2); // snow
  if (slope > 0.62 || h > 190) {                              // rock faces
    const g = 0.42 + n * 0.18;
    return [g + 0.06, g, g - 0.03];
  }
  // Meadow to deep forest, patchy with altitude and noise.
  const forest = Math.min(1, Math.max(0, (h - 26) / 90 + n * 0.55));
  let c = mix3([0.45, 0.68, 0.3], [0.13, 0.38, 0.2], forest);
  if (n2 > 0.78) c = mix3(c, [0.72, 0.66, 0.3], 0.45);      // dry grass flecks
  return c;
}

export function mix3(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

// The courier course: eight delivery rings threading the archipelago.
// heading = direction of travel through the ring (radians, 0 = north).
export const RINGS = [
  { x: 0, y: 150, z: -780, heading: 0, label: 'Harbour Gate' },
  { x: -760, y: 215, z: -1250, heading: -0.9, label: 'Kestrel Shoulder' },
  { x: -1480, y: 330, z: -1680, heading: -1.5, label: 'Peak Window' },
  { x: -420, y: 300, z: -2280, heading: 1.25, label: 'Anvil Door' },
  { x: 760, y: 240, z: -1980, heading: 1.9, label: 'Solace Arc' },
  { x: 1480, y: 205, z: -1020, heading: 2.75, label: 'Gullspire Turn' },
  { x: 1180, y: 190, z: 260, heading: 3.35, label: 'Brinewatch Run' },
  { x: 330, y: 135, z: 760, heading: -2.75, label: 'Homecoming' },
];
export const RING_RADIUS = 46;

// Deterministic scatter: pine trees on forested slopes.
export const TREES = [];
{
  let placed = 0;
  for (let i = 0; placed < 900 && i < 9000; i++) {
    const x = (hash2(i, 3, 5) - 0.5) * 6200;
    const z = (hash2(i, 9, 5) - 0.5) * 6200;
    const h = groundHeight(x, z);
    if (h < 14 || h > 185) continue;
    if (Math.abs(x) < 120 && Math.abs(z) < 460) continue; // keep the strip clear
    const s = 0.75 + hash2(i, 21, 5) * 0.9;
    TREES.push({ x, z, h, s, tone: hash2(i, 33, 5) });
    placed++;
  }
}

// Village houses east of the strip, plus hangars and the lighthouse.
export const HOUSES = [];
{
  const spots = [
    [150, -180], [205, -120], [160, -40], [230, 30], [175, 110], [245, 165],
    [140, 210], [300, -70], [310, 90], [-190, 150], [-240, 60], [-175, -90],
  ];
  spots.forEach(([x, z], i) => {
    HOUSES.push({
      x, z, h: groundHeight(x, z), rot: hash2(i, 4, 8) * 0.9 - 0.45,
      w: 22 + hash2(i, 6, 8) * 12, d: 18 + hash2(i, 8, 8) * 10,
      wall: i % 3, roof: i % 4,
    });
  });
}
export const LIGHTHOUSE = { x: -430, z: -560 };
LIGHTHOUSE.h = groundHeight(LIGHTHOUSE.x, LIGHTHOUSE.z);

// Fishing boats drifting on the morning sea.
export const BOATS = [
  { x: -620, z: -900, heading: 0.7, speed: 3.2, hue: 0 },
  { x: 880, z: -620, heading: -2.1, speed: 2.6, hue: 1 },
  { x: 560, z: 980, heading: 2.8, speed: 3.6, hue: 2 },
  { x: -1050, z: 420, heading: 1.4, speed: 2.9, hue: 1 },
  { x: 1900, z: 620, heading: -0.6, speed: 3.1, hue: 0 },
];

// Cloud puffs: fixed billboards the renderer drifts slowly east.
export const CLOUDS = [];
for (let i = 0; i < 46; i++) {
  CLOUDS.push({
    x: (hash2(i, 51, 3) - 0.5) * 9000,
    y: 520 + hash2(i, 53, 3) * 420,
    z: (hash2(i, 57, 3) - 0.5) * 9000,
    s: 260 + hash2(i, 59, 3) * 520,
    tone: hash2(i, 61, 3),
  });
}

// Birds circling the harbour thermal.
export const BIRDS = [];
for (let i = 0; i < 14; i++) {
  BIRDS.push({
    cx: -260 + hash2(i, 71, 2) * 320, cz: -700 + hash2(i, 73, 2) * 260,
    r: 60 + hash2(i, 79, 2) * 130, h: 150 + hash2(i, 83, 2) * 90,
    phase: hash2(i, 89, 2) * Math.PI * 2, speed: 0.14 + hash2(i, 97, 2) * 0.1,
  });
}
