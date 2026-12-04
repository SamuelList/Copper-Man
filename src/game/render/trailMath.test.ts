import { describe, expect, it } from 'vitest';
import { CHEVRON, CHEVRON_FILL, headingAt, inflate, ribbon, soften, type Point } from './trailMath';

const SQUARE: Point[] = [
  [0, 0],
  [2, 0],
  [2, 2],
  [0, 2],
];

/** Shortest distance from a point to the outline of a closed shape. */
function toOutline(p: Point, ring: readonly Point[]) {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const t = Math.max(
      0,
      Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)),
    );
    best = Math.min(best, Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t));
  }
  return best;
}

describe('inflate', () => {
  it('grows a square by the same amount on every side, whichever way round it is drawn', () => {
    for (const ring of [SQUARE, [...SQUARE].reverse()]) {
      const grown = inflate(ring, 0.5);
      const xs = grown.map((p) => p[0]);
      const ys = grown.map((p) => p[1]);
      expect(Math.min(...xs)).toBeCloseTo(-0.5);
      expect(Math.max(...xs)).toBeCloseTo(2.5);
      expect(Math.min(...ys)).toBeCloseTo(-0.5);
      expect(Math.max(...ys)).toBeCloseTo(2.5);
    }
  });

  it('shrinks with a negative amount', () => {
    const shrunk = inflate(SQUARE, -0.25);
    expect(shrunk[0]![0]).toBeCloseTo(0.25);
    expect(shrunk[2]![1]).toBeCloseTo(1.75);
  });

  it('puts every point of a grown chevron outside it, about that far from its outline', () => {
    const by = 0.04;
    const grown = inflate(CHEVRON, by);
    expect(grown).toHaveLength(CHEVRON.length);
    grown.forEach((p) => {
      const d = toOutline(p, CHEVRON);
      expect(d).toBeGreaterThan(by * 0.95);
      // A sharp corner sticks out further than a flat side, but never off to a spike.
      expect(d).toBeLessThan(by * 2.6);
    });
    // The tip moves forward; the notch, a corner the other way, moves back between the arms.
    expect(grown[0]![0]).toBeGreaterThan(CHEVRON[0]![0]);
    expect(grown[3]![0]).toBeLessThan(CHEVRON[3]![0]);
    // And it's still the same either side of the middle.
    expect(grown[1]![1]).toBeCloseTo(-grown[5]![1]);
    expect(grown[2]![0]).toBeCloseTo(grown[4]![0]);
  });

  it('describes the chevron as two arms that cover it', () => {
    expect(CHEVRON_FILL).toHaveLength(12);
    const triangle = (a: Point, b: Point, c: Point) =>
      Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
    let filled = 0;
    for (let i = 0; i < CHEVRON_FILL.length; i += 3) {
      filled += triangle(
        CHEVRON[CHEVRON_FILL[i]!]!,
        CHEVRON[CHEVRON_FILL[i + 1]!]!,
        CHEVRON[CHEVRON_FILL[i + 2]!]!,
      );
    }
    // Each arm is a parallelogram 0.14 thick (along the way it points) and 0.26 out to the side.
    expect(filled).toBeCloseTo(2 * 0.14 * 0.26);
  });
});

describe('soften', () => {
  const corner: Point[] = [];
  for (let i = 0; i <= 10; i++) corner.push([i * 0.1, 0]);
  for (let i = 1; i <= 10; i++) corner.push([1, i * 0.1]);

  it('leaves the ends where they are and a straight run straight', () => {
    const straight: Point[] = [0, 1, 2, 3, 4].map((x) => [x, 0]);
    expect(soften(straight, 5)).toEqual(straight);
    const rounded = soften(corner, 4);
    expect(rounded[0]).toEqual(corner[0]);
    expect(rounded[rounded.length - 1]).toEqual(corner[corner.length - 1]);
  });

  it('rounds a square corner: it cuts inside, and no single turn stays sharp', () => {
    const rounded = soften(corner, 4);
    // The corner itself has moved in toward the inside of the bend.
    expect(rounded[10]![0]).toBeLessThan(1);
    expect(rounded[10]![1]).toBeGreaterThan(0);
    /** The biggest change of heading from one point to the next. */
    const sharpest = (path: Point[]) => {
      let most = 0;
      for (let i = 0; i < path.length - 1; i++) {
        const a = headingAt(path, i);
        const b = headingAt(path, i + 1);
        most = Math.max(most, Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1])));
      }
      return most;
    };
    expect(sharpest(corner)).toBeCloseTo(Math.PI / 4);
    expect(sharpest(rounded)).toBeLessThan(0.5);
    // And the more it's smoothed, the gentler the bend.
    expect(sharpest(soften(corner, 10))).toBeLessThan(sharpest(rounded) * 0.8);
  });
});

describe('ribbon', () => {
  it('lays an edge a set distance either side of the path', () => {
    const path: Point[] = [
      [0, 0],
      [1, 0],
      [2, 0],
    ];
    const { left, right } = ribbon(path, 0.1);
    expect(left).toHaveLength(3);
    left.forEach((p, i) => {
      expect(p[0]).toBeCloseTo(i);
      expect(p[1]).toBeCloseTo(0.1);
    });
    right.forEach((p) => expect(p[1]).toBeCloseTo(-0.1));
  });

  it('follows a bend, staying the right way round', () => {
    const bend: Point[] = [
      [0, 0],
      [1, 0],
      [1, 1],
    ];
    const { left, right } = ribbon(bend, 0.1);
    // Heading up the page at the end: left is toward -x.
    expect(left[2]![0]).toBeCloseTo(0.9);
    expect(right[2]![0]).toBeCloseTo(1.1);
    expect(headingAt(bend, 0)).toEqual([1, 0]);
  });
});
