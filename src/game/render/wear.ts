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
