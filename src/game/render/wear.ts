/**
 * Dirt that doesn't follow the modelling: smooth noise over space, worked into the colours a
 * mesh carries on its vertices. Leather that's been handled, paint that's been knocked about.
 * It costs nothing to draw (the colours are there anyway), and it's pure, so it's pinned by
 * tests.
 */

function corner(x: number, y: number, z: number, seed: number) {
  let h =
    (Math.imul(x, 374761393) +
      Math.imul(y, 668265263) +
      Math.imul(z, 1440662683) +
      Math.imul(seed, 1274126177)) |
    0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

const ease = (t: number) => t * t * (3 - 2 * t);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Smooth noise, 0..1, about one blotch per unit of space. The same everywhere it's asked. */
export function blotch(x: number, y: number, z: number, seed = 0): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = ease(x - ix);
  const fy = ease(y - iy);
  const fz = ease(z - iz);
  const at = (dx: number, dy: number, dz: number) => corner(ix + dx, iy + dy, iz + dz, seed);
  return mix(
    mix(mix(at(0, 0, 0), at(1, 0, 0), fx), mix(at(0, 1, 0), at(1, 1, 0), fx), fy),
    mix(mix(at(0, 0, 1), at(1, 0, 1), fx), mix(at(0, 1, 1), at(1, 1, 1), fx), fy),
    fz,
  );
}

export interface Wear {
  /** Blotches per unit of length. */
  scale: number;
  /** How strong the dirt is where it's thickest, 0 (clean) to 1. */
  amount: number;
  /** What a colour is multiplied by under the thickest dirt: red, green, blue. */
  tint: readonly [number, number, number];
  seed?: number;
}

/** How dirty the surface is at a point, 0..1: broad smears with smaller smudges inside them. */
export function dirtAt(x: number, y: number, z: number, wear: Wear): number {
  const s = wear.scale;
  const seed = wear.seed ?? 0;
  const broad = blotch(x * s, y * s, z * s, seed);
  const fine = blotch(x * s * 2.7 + 11.3, y * s * 2.7 - 4.1, z * s * 2.7 + 7.7, seed + 1);
  const n = broad * 0.68 + fine * 0.32;
  const t = Math.min(1, Math.max(0, (n - 0.36) / 0.34));
  return ease(t) * wear.amount;
}

/**
 * Soil a mesh's vertex colours where it stands. `positions` and `colors` are flat triples, one
 * per vertex; the colours are changed in place.
 */
export function soil(positions: ArrayLike<number>, colors: Float32Array | number[], wear: Wear) {
  const count = Math.min(positions.length, colors.length) / 3;
  for (let i = 0; i < count; i++) {
    const at = i * 3;
    const dirt = dirtAt(positions[at]!, positions[at + 1]!, positions[at + 2]!, wear);
    for (let c = 0; c < 3; c++) colors[at + c] = colors[at + c]! * mix(1, wear.tint[c]!, dirt);
  }
}

/** Smooth noise over a square that repeats: `cells` blotches along each side of it. */
function tiled(u: number, v: number, cells: number, seed: number) {
  const x = u * cells;
  const y = v * cells;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = ease(x - ix);
  const fy = ease(y - iy);
  const wrap = (i: number) => ((i % cells) + cells) % cells;
  const at = (dx: number, dy: number) => corner(wrap(ix + dx), wrap(iy + dy), cells, seed);
  return mix(mix(at(0, 0), at(1, 0), fx), mix(at(0, 1), at(1, 1), fx), fy);
}

/** The steepest slope a grain's bytes can hold, in heights per repeat of the square. */
export const GRAIN_SLOPE = 40;

/**
 * A square of surface grain that repeats without a seam, four bytes a point: how much darker
 * or paler the surface is there (128 leaves it alone), how much rougher or smoother (128
 * again), and which way its fine texture slopes, across and then up (128 is level,
 * `GRAIN_SLOPE` the most it holds). Paint that has been knocked about, leather that has been
 * worked: mostly even, with duller patches, a fine tooth, and the odd scuff.
 */
export function grainField(size: number, seed = 0): Uint8Array {
  const tone = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const broad = tiled(u, v, 3, seed);
      const mid = tiled(u, v, 9, seed + 1);
      const fine = tiled(u, v, 37, seed + 2);
      const speck = tiled(u, v, 101, seed + 3);
      // Grubby patches, with smaller ones inside them.
      const patch = tiled(u, v, 4, seed + 4) * 0.7 + tiled(u, v, 13, seed + 5) * 0.3;
      const dirt = ease(Math.min(1, Math.max(0, (patch - 0.5) / 0.26)));
      const i = y * size + x;
      tone[i] =
        0.5 + (broad - 0.5) * 0.2 + (mid - 0.5) * 0.16 + (fine - 0.5) * 0.14 + (speck - 0.5) * 0.1;
      tone[i] -= dirt * 0.14;
      rough[i] = 0.5 + (mid - 0.5) * 0.45 + (speck - 0.5) * 0.25 + dirt * 0.25;
      height[i] = fine * 0.55 + speck * 0.3 + mid * 0.15;
    }
  }
  // Scuffs: short strokes, most of them nearly level, where something rubbed the finish off.
  for (let n = 0; n < Math.round((size * size) / 1400); n++) {
    const pick = (k: number) => corner(n, k, 17, seed + 6);
    const angle = (pick(0) - 0.5) * (pick(1) < 0.75 ? 0.5 : 3);
    const length = size * (0.04 + pick(2) * 0.14);
    const deep = 0.05 + pick(3) * 0.07;
    let x = pick(4) * size;
    let y = pick(5) * size;
    for (let step = 0; step < length; step++) {
      const i =
        (((Math.round(y) % size) + size) % size) * size + (((Math.round(x) % size) + size) % size);
      // Fainter toward both ends.
      const fade = Math.sin((Math.PI * (step + 0.5)) / length);
      tone[i] = tone[i]! + deep * fade;
      rough[i] = rough[i]! - 0.35 * fade;
      x += Math.cos(angle);
      y += Math.sin(angle);
    }
  }
  const out = new Uint8Array(size * size * 4);
  const byte = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 255);
  const at = (x: number, y: number) =>
    height[(((y % size) + size) % size) * size + (((x % size) + size) % size)]!;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      out[i * 4] = byte(tone[i]!);
      out[i * 4 + 1] = byte(rough[i]!);
      // The slope from one neighbour to the other, per repeat of the square.
      const across = ((at(x + 1, y) - at(x - 1, y)) * size) / 2;
      const up = ((at(x, y + 1) - at(x, y - 1)) * size) / 2;
      out[i * 4 + 2] = byte(0.5 + across / GRAIN_SLOPE / 2);
      out[i * 4 + 3] = byte(0.5 + up / GRAIN_SLOPE / 2);
    }
  }
  return out;
}

/** How far round to the side of a point something still shades it (0: only what's in front). */
const BESIDE = 0.5;

export interface Creasing {
  /** How far away (in the mesh's own units) something still shades a point. */
  reach: number;
  /** How dark the deepest fold gets, 0 (not at all) to 1. */
  depth: number;
  /** How readily a fold counts as deep: 1 only where a point is all but buried, more for less. */
  gain: number;
  /** What a colour is multiplied by in the deepest fold. */
  tint: readonly [number, number, number];
}

/**
 * How much of what each vertex faces is crowded out by the rest of the mesh, 0 (open) to 1
 * (buried): the gaps between fingers, the fold where one curls against the palm. Every
 * triangle shades the points it faces that also face it, by how big it looks from there.
 * `positions` and `normals` are flat triples, `index` three corners a triangle.
 */
export function crowding(
  positions: ArrayLike<number>,
  normals: ArrayLike<number>,
  index: ArrayLike<number>,
  reach: number,
): Float32Array {
  const faces = Math.floor(index.length / 3);
  // Each triangle as a patch: where its middle is, which way it faces, how big it is.
  const patch = new Float32Array(faces * 7);
  const cells = new Map<number, number[]>();
  const cell = (x: number, y: number, z: number) =>
    (Math.floor(x / reach) * 73856093) ^
    (Math.floor(y / reach) * 19349663) ^
    (Math.floor(z / reach) * 83492791);
  for (let f = 0; f < faces; f++) {
    const a = index[f * 3]! * 3;
    const b = index[f * 3 + 1]! * 3;
    const c = index[f * 3 + 2]! * 3;
    const ux = positions[b]! - positions[a]!;
    const uy = positions[b + 1]! - positions[a + 1]!;
    const uz = positions[b + 2]! - positions[a + 2]!;
    const vx = positions[c]! - positions[a]!;
    const vy = positions[c + 1]! - positions[a + 1]!;
    const vz = positions[c + 2]! - positions[a + 2]!;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const twice = Math.hypot(nx, ny, nz);
    if (twice < 1e-12) continue;
    const x = (positions[a]! + positions[b]! + positions[c]!) / 3;
    const y = (positions[a + 1]! + positions[b + 1]! + positions[c + 1]!) / 3;
    const z = (positions[a + 2]! + positions[b + 2]! + positions[c + 2]!) / 3;
    patch.set([x, y, z, nx / twice, ny / twice, nz / twice, twice / 2], f * 7);
    const key = cell(x, y, z);
    const list = cells.get(key);
    if (list) list.push(f);
    else cells.set(key, [f]);
  }
  const count = Math.floor(positions.length / 3);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const px = positions[i * 3]!;
    const py = positions[i * 3 + 1]!;
    const pz = positions[i * 3 + 2]!;
    const nx = normals[i * 3]!;
    const ny = normals[i * 3 + 1]!;
    const nz = normals[i * 3 + 2]!;
    let crowd = 0;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const list = cells.get(cell(px + dx * reach, py + dy * reach, pz + dz * reach));
          if (!list) continue;
          for (const f of list) {
            const at = f * 7;
            const tx = patch[at]! - px;
            const ty = patch[at + 1]! - py;
            const tz = patch[at + 2]! - pz;
            const far = tx * tx + ty * ty + tz * tz;
            if (far > reach * reach || far < 1e-14) continue;
            const away = Math.sqrt(far);
            // It has to face back at the point, and be in front of it: or beside it, which
            // counts for something too (a finger is shaded by its neighbours well before the
            // gap between them), so the shade comes on gently round a curve.
            const front = ((tx * nx + ty * ny + tz * nz) / away + BESIDE) / (1 + BESIDE);
            if (front <= 0) continue;
            const facing =
              -(tx * patch[at + 3]! + ty * patch[at + 4]! + tz * patch[at + 5]!) / away;
            if (facing <= 0) continue;
            const area = patch[at + 6]!;
            crowd +=
              ((area * front * facing) / (Math.PI * far + area)) * (1 - far / (reach * reach));
          }
        }
      }
    }
    out[i] = Math.min(1, crowd);
  }
  return out;
}

/** Darken a mesh's vertex colours in its own folds (see `crowding`). Changed in place. */
export function crease(
  positions: ArrayLike<number>,
  normals: ArrayLike<number>,
  index: ArrayLike<number>,
  colors: Float32Array | number[],
  creasing: Creasing,
) {
  const crowd = crowding(positions, normals, index, creasing.reach);
  for (let i = 0; i < crowd.length; i++) {
    const fold = ease(Math.min(1, crowd[i]! * creasing.gain)) * creasing.depth;
    for (let c = 0; c < 3; c++) {
      colors[i * 3 + c] = colors[i * 3 + c]! * mix(1, creasing.tint[c]!, fold);
    }
  }
}
