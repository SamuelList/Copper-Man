import { describe, expect, it } from 'vitest';
import { blotch, dirtAt, soil, type Wear } from './wear';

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
