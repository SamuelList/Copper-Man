import { describe, expect, it } from 'vitest';
import { blotch, crease, crowding, dirtAt, grainField, soil, type Wear } from './wear';

const LEATHER: Wear = { scale: 60, amount: 0.6, tint: [0.4, 0.36, 0.3], seed: 3 };

describe('blotch', () => {
  it('stays between 0 and 1 and uses most of that range', () => {
    let low = 1;
    let high = 0;
    for (let i = 0; i < 4000; i++) {
      const n = blotch(i * 0.37, i * 0.11 - 20, i * 0.23 + 5);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThanOrEqual(1);
      low = Math.min(low, n);
      high = Math.max(high, n);
    }
    expect(low).toBeLessThan(0.15);
    expect(high).toBeGreaterThan(0.85);
  });

  it('is the same every time, and different for a different seed', () => {
    expect(blotch(1.3, -2.7, 9.1, 4)).toBe(blotch(1.3, -2.7, 9.1, 4));
    let differs = 0;
    for (let i = 0; i < 50; i++) {
      if (Math.abs(blotch(i * 0.7, 0.3, 1.9, 1) - blotch(i * 0.7, 0.3, 1.9, 2)) > 0.05) differs++;
    }
    expect(differs).toBeGreaterThan(30);
  });

  it('is smooth: a small step is a small change, across cell borders too', () => {
    for (let i = 0; i < 2000; i++) {
      const x = i * 0.013 - 7;
      const step = Math.abs(blotch(x + 0.01, 0.4, -3.2) - blotch(x, 0.4, -3.2));
      expect(step).toBeLessThan(0.03);
    }
  });
});

describe('soil', () => {
  const grid = () => {
    const positions: number[] = [];
    for (let x = 0; x < 12; x++) {
      for (let y = 0; y < 12; y++) positions.push(x * 0.004, y * 0.004, 0.01);
    }
    return positions;
  };

  it('darkens in patches, never brightens, and leaves some of the surface clean', () => {
    const positions = grid();
    const colors = new Float32Array(positions.length).fill(0.5);
    soil(positions, colors, LEATHER);
    let clean = 0;
    let dirty = 0;
    for (let i = 0; i < colors.length; i += 3) {
      expect(colors[i]!).toBeLessThanOrEqual(0.5);
      expect(colors[i]!).toBeGreaterThan(0.5 * (1 - LEATHER.amount));
      if (colors[i]! > 0.49) clean++;
      if (colors[i]! < 0.42) dirty++;
    }
    expect(clean).toBeGreaterThan(5);
    expect(dirty).toBeGreaterThan(5);
  });

  it('takes the colour toward its tint: dirt on leather is browner, not just darker', () => {
    const colors = new Float32Array([0.6, 0.5, 0.2]);
    // Find somewhere properly dirty.
    let at = 0;
    for (let i = 0; i < 500 && dirtAt(at, 0, 0, LEATHER) < LEATHER.amount * 0.9; i++) at += 0.003;
    expect(dirtAt(at, 0, 0, LEATHER)).toBeGreaterThan(LEATHER.amount * 0.9);
    soil([at, 0, 0], colors, LEATHER);
    expect(colors[2]! / 0.2).toBeLessThan(colors[0]! / 0.6);
  });

  it('does nothing at no strength', () => {
    const positions = grid();
    const colors = new Float32Array(positions.length).fill(0.5);
    soil(positions, colors, { ...LEATHER, amount: 0 });
    expect([...colors].every((c) => c === 0.5)).toBe(true);
  });
});

describe('grainField', () => {
  const size = 64;
  const grain = grainField(size, 2);
  const at = (x: number, y: number, channel: number) =>
    grain[((((y % size) + size) % size) * size + (((x % size) + size) % size)) * 4 + channel]!;

  it('is the same every time, and mostly leaves a surface as it was', () => {
    expect(grainField(size, 2)).toEqual(grain);
    expect(grainField(size, 3)).not.toEqual(grain);
    const mean = [0, 1, 2, 3].map((channel) => {
      let sum = 0;
      for (let i = channel; i < grain.length; i += 4) sum += grain[i]!;
      return sum / (size * size);
    });
    // A little darker and duller on the whole (the grubby patches); level on average.
    expect(mean[0]).toBeGreaterThan(100);
    expect(mean[0]).toBeLessThan(128);
    expect(mean[1]).toBeGreaterThan(120);
    expect(mean[1]).toBeLessThan(160);
    expect(Math.abs(mean[2]! - 128)).toBeLessThan(4);
    expect(Math.abs(mean[3]! - 128)).toBeLessThan(4);
  });

  it('has something in it: darker patches, paler scuffs, a slope both ways', () => {
    for (const channel of [0, 1, 2, 3]) {
      let low = 255;
      let high = 0;
      let pinned = 0;
      for (let i = channel; i < grain.length; i += 4) {
        low = Math.min(low, grain[i]!);
        high = Math.max(high, grain[i]!);
        if (grain[i] === 0 || grain[i] === 255) pinned++;
      }
      expect(high - low).toBeGreaterThan(50);
      // Hardly any of it runs off either end of what a byte holds.
      expect(pinned).toBeLessThan(size * size * 0.02);
    }
  });

  it('repeats without a seam: the step across an edge is like any other step', () => {
    /** The mean step in tone from one column (or row) to the next. */
    const step = (from: number, across: boolean) => {
      let sum = 0;
      for (let i = 0; i < size; i++) {
        sum += across
          ? Math.abs(at(from + 1, i, 0) - at(from, i, 0))
          : Math.abs(at(i, from + 1, 0) - at(i, from, 0));
      }
      return sum / size;
    };
    for (const across of [true, false]) {
      let typical = 0;
      for (let from = 0; from < size - 1; from++) typical += step(from, across) / (size - 1);
      expect(step(size - 1, across)).toBeLessThan(typical * 1.6);
    }
  });
});

/** A square sheet of triangles through `origin`, spanned by `u` and `v`, facing u x v. */
function sheet(
  origin: readonly number[],
  u: readonly number[],
  v: readonly number[],
  cells = 8,
  into = { positions: [] as number[], normals: [] as number[], index: [] as number[] },
) {
  const first = into.positions.length / 3;
  const n = [
    u[1]! * v[2]! - u[2]! * v[1]!,
    u[2]! * v[0]! - u[0]! * v[2]!,
    u[0]! * v[1]! - u[1]! * v[0]!,
  ];
  const length = Math.hypot(n[0]!, n[1]!, n[2]!);
  for (let j = 0; j <= cells; j++) {
    for (let i = 0; i <= cells; i++) {
      for (let c = 0; c < 3; c++) {
        into.positions.push(origin[c]! + (u[c]! * i) / cells + (v[c]! * j) / cells);
        into.normals.push(n[c]! / length);
      }
    }
  }
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const a = first + j * (cells + 1) + i;
      into.index.push(a, a + 1, a + cells + 2, a, a + cells + 2, a + cells + 1);
    }
  }
  return into;
}

describe('crowding', () => {
  it('finds nothing in the way of a flat sheet, or of the outside of a corner', () => {
    const flat = sheet([0, 0, 0], [1, 0, 0], [0, 0, -1]);
    expect(Math.max(...crowding(flat.positions, flat.normals, flat.index, 0.5))).toBe(0);
    // A ridge: a floor facing up and a wall dropping away from its edge, facing out.
    const ridge = sheet([0, 0, 0], [1, 0, 0], [0, 0, -1]);
    sheet([0, 0, 0], [0, -1, 0], [1, 0, 0], 8, ridge);
    expect(Math.max(...crowding(ridge.positions, ridge.normals, ridge.index, 0.5))).toBeLessThan(
      1e-6,
    );
  });

  it('shades the inside of a corner, most at the fold', () => {
    // A floor facing up with a wall standing along its back edge, facing over it.
    const fold = sheet([0, 0, 0], [1, 0, 0], [0, 0, -1]);
    sheet([0, 0, -1], [1, 0, 0], [0, 1, 0], 8, fold);
    const crowd = crowding(fold.positions, fold.normals, fold.index, 0.5);
    /** A floor vertex in the middle of the sheet's width, `back` cells from the front edge. */
    const floorAt = (back: number) => crowd[back * 9 + 4]!;
    expect(floorAt(7)).toBeGreaterThan(0.15);
    expect(floorAt(7)).toBeGreaterThan(floorAt(5) * 1.5);
    expect(floorAt(5)).toBeGreaterThan(floorAt(2));
    // Beyond its reach the wall shades nothing.
    expect(floorAt(1)).toBe(0);
  });

  it('darkens colours in the fold and leaves the open ones alone', () => {
    const fold = sheet([0, 0, 0], [1, 0, 0], [0, 0, -1]);
    sheet([0, 0, -1], [1, 0, 0], [0, 1, 0], 8, fold);
    const colors = new Float32Array(fold.positions.length).fill(0.8);
    crease(fold.positions, fold.normals, fold.index, colors, {
      reach: 0.5,
      depth: 0.9,
      gain: 1,
      tint: [0.5, 0.4, 0.3],
    });
    const open = 1 * 9 + 4;
    const deep = 7 * 9 + 4;
    expect(colors[open * 3]).toBeCloseTo(0.8);
    expect(colors[deep * 3]!).toBeLessThan(0.78);
    // Toward the tint: blue goes further than red.
    expect(colors[deep * 3 + 2]! / 0.8).toBeLessThan(colors[deep * 3]! / 0.8);
  });
});
