/**
 * The shapes the guide trail is drawn from, as plain geometry on the floor plan: outlines grown
 * into edges and glows, a path with its corners rounded, a ribbon laid along it. Pure, so it's
 * pinned by tests; `guide.ts` only copies the results into a mesh.
 */

export type Point = readonly [number, number];

/**
 * A chevron pointing along +x, in tiles, as a closed outline: its tip, then round one arm (its
 * corner, the back of it), the notch between the arms, and back round the other arm.
 */
export const CHEVRON: readonly Point[] = [
  [0.17, 0],
  [-0.03, 0.26],
  [-0.17, 0.26],
  [0.03, 0],
  [-0.17, -0.26],
  [-0.03, -0.26],
];

/** The inside of that outline as triangles: one arm, then the other. */
export const CHEVRON_FILL: readonly number[] = [0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5];

const area = (ring: readonly Point[]) => {
  let twice = 0;
  for (let i = 0; i < ring.length; i++) {
    const [ax, ay] = ring[i]!;
    const [bx, by] = ring[(i + 1) % ring.length]!;
    twice += ax * by - bx * ay;
  }
  return twice / 2;
};

/**
 * A closed outline grown outward by `by` all the way round (inward if negative). Corners stay
 * sharp, but a very pointed one is cut back to `limit` times `by` rather than running off to a
 * spike. Point for point the same outline, so two of them make a band.
 */
export function inflate(ring: readonly Point[], by: number, limit = 2.5): Point[] {
  const sign = area(ring) >= 0 ? 1 : -1;
  const count = ring.length;
  /** Which way is out from the edge that leaves point `i`. */
  const out = (i: number): Point => {
    const [ax, ay] = ring[i]!;
    const [bx, by2] = ring[(i + 1) % count]!;
    const length = Math.hypot(bx - ax, by2 - ay) || 1;
    return [(sign * (by2 - ay)) / length, (-sign * (bx - ax)) / length];
  };
  return ring.map(([x, y], i) => {
    const before = out((i + count - 1) % count);
    const after = out(i);
    let mx = before[0] + after[0];
    let my = before[1] + after[1];
    const length = Math.hypot(mx, my);
    if (length < 1e-6) return [x + before[0] * by, y + before[1] * by] as const;
    mx /= length;
    my /= length;
    const reach = by / Math.max(1 / limit, mx * before[0] + my * before[1]);
    return [x + mx * reach, y + my * reach] as const;
  });
}

/**
 * A path with its corners rounded off: each pass moves every point but the two ends a quarter
 * of the way toward each of its neighbours. A square corner sampled closely becomes a curve.
 */
export function soften(path: readonly Point[], passes: number): Point[] {
  let points = path.map(([x, y]) => [x, y] as Point);
  for (let pass = 0; pass < passes; pass++) {
    points = points.map((p, i) => {
      if (i === 0 || i === points.length - 1) return p;
      const a = points[i - 1]!;
      const b = points[i + 1]!;
      return [(a[0] + 2 * p[0] + b[0]) / 4, (a[1] + 2 * p[1] + b[1]) / 4] as const;
    });
  }
  return points;
}

/** Which way a path is heading at one of its points, as a unit vector (from its neighbours). */
export function headingAt(path: readonly Point[], i: number): Point {
  const a = path[Math.max(0, i - 1)]!;
  const b = path[Math.min(path.length - 1, i + 1)]!;
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return length > 1e-9 ? [(b[0] - a[0]) / length, (b[1] - a[1]) / length] : [1, 0];
}

/**
 * The two edges of a ribbon laid along a path: for each point of it, the point `half` to its
 * left and the one `half` to its right (left being a quarter turn anticlockwise of its heading).
 */
export function ribbon(path: readonly Point[], half: number): { left: Point[]; right: Point[] } {
  const left: Point[] = [];
  const right: Point[] = [];
  path.forEach(([x, y], i) => {
    const [dx, dy] = headingAt(path, i);
    left.push([x - dy * half, y + dx * half]);
    right.push([x + dy * half, y - dx * half]);
  });
  return { left, right };
}
