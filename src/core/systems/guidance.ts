import { BALANCE } from '../content/balance';
import type { TilePos, Vec2 } from '../model/types';
import { dist } from '../util/math';
import type { Passable } from './pathfinding';

/**
 * What the worker would be wise to do next, for players who'd like to be told: sell a full bag,
 * strip the nearest thing they know about, get out of sight. It only ever points at what the
 * worker has already seen, so it's a nudge, not a map of the school.
 */
export type GoalKind = 'hide' | 'sell' | 'scrap' | 'coworker' | 'explore' | 'door' | 'wait';

export interface Goal {
  kind: GoalKind;
  /** A few words for the HUD. */
  text: string;
  /** Where it is (map pixels), or null when it isn't a place. */
  target: Vec2 | null;
}

export interface GoalInput {
  pos: Vec2;
  /** Someone is after you right now. */
  chased: boolean;
  /** Scrap in the bag, and the room left in it. */
  carried: number;
  free: number;
  timeLeft: number;
  heartsLeft: number;
  /** The napping coworker, while there's still one to find. */
  coworker: Vec2 | null;
  van: Vec2 | null;
  /** Fixtures the worker has seen and could strip right now. */
  fixtures: readonly { name: string; pos: Vec2 }[];
  /** Locked doors the worker has seen and has the means to open. */
  doors: readonly Vec2[];
  /** Walking distance to a point (pixels), or null if there's no way there. */
  walk(to: Vec2): number | null;
  /** The nearest place from which there's more of the school to see (asked only if needed). */
  frontier(): Vec2 | null;
}

/** The single most useful thing to be doing, in order of urgency. */
export function chooseGoal(input: GoalInput): Goal {
  const { van } = input;
  if (input.chased) return { kind: 'hide', text: 'Get out of sight!', target: null };
  if (input.carried > 0 && van) {
    if (input.free <= 0) return { kind: 'sell', text: 'Bag full: sell at the van', target: van };
    if (input.timeLeft <= BALANCE.guidance.lastCallSeconds) {
      return { kind: 'sell', text: 'Nearly quitting time: sell up', target: van };
    }
  }
  if (input.heartsLeft <= 1 && input.coworker && input.walk(input.coworker) !== null) {
    return { kind: 'coworker', text: 'Last heart: wake your coworker', target: input.coworker };
  }
  if (input.free > 0) {
    const nearest = nearestByWalking(input, input.fixtures);
    if (nearest) return { kind: 'scrap', text: `Scrap the ${nearest.name}`, target: nearest.pos };
  }
  if (input.carried > 0 && van) return { kind: 'sell', text: 'Sell at the van', target: van };
  // Nothing known is worth the walk: go and find more, through a locked door if need be.
  const edge = input.frontier();
  if (edge) return { kind: 'explore', text: 'Look for more to scrap', target: edge };
  const door = nearestByWalking(
    input,
    input.doors.map((pos) => ({ pos })),
  );
  if (door) return { kind: 'door', text: 'Unlock a door', target: door.pos };
  return { kind: 'wait', text: 'Picked clean for now: lie low', target: null };
}

/**
 * Whichever of some places is the shortest walk away. Walking distance is costly to work out,
 * so only the few that are nearest as the crow flies are measured: one of those is the answer
 * unless the building is a maze.
 */
function nearestByWalking<T extends { pos: Vec2 }>(
  input: Pick<GoalInput, 'pos' | 'walk'>,
  places: readonly T[],
): T | null {
  const shortlist = places
    .map((place) => ({ place, crow: dist(input.pos, place.pos) }))
    .sort((a, b) => a.crow - b.crow)
    .slice(0, BALANCE.guidance.shortlist);
  let best: T | null = null;
  let bestWalk = Infinity;
  for (const { place, crow } of shortlist) {
    // Nothing further off as the crow flies can be a shorter walk than this.
    if (crow >= bestWalk) break;
    const walk = input.walk(place.pos);
    if (walk !== null && walk < bestWalk) {
      best = place;
      bestWalk = walk;
    }
  }
  return best;
}

const AROUND = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

/**
 * The edge of what the worker knows: the nearest tile they can walk to, by way of tiles they've
 * seen, that has somewhere to walk they haven't seen yet beside it. `wanted` narrows what
 * counts as worth seeing (indoors, say). Null when there's no such place.
 */
export function nearestFrontier(
  cols: number,
  rows: number,
  start: TilePos,
  canWalk: Passable,
  known: Passable,
  wanted: Passable = () => true,
): TilePos | null {
  if (start.col < 0 || start.row < 0 || start.col >= cols || start.row >= rows) return null;
  const reached = new Uint8Array(cols * rows);
  const queue = [start.row * cols + start.col];
  reached[queue[0]!] = 1;
  // Breadth first, so the first edge met is the fewest steps away.
  for (let head = 0; head < queue.length; head++) {
    const col = queue[head]! % cols;
    const row = (queue[head]! - col) / cols;
    for (const [dc, dr] of AROUND) {
      const c = col + dc;
      const r = row + dr;
      if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
      const i = r * cols + c;
      if (reached[i] || !canWalk(c, r)) continue;
      reached[i] = 1;
      if (known(c, r)) queue.push(i);
      else if (wanted(c, r)) return { col, row };
    }
  }
  return null;
}

/** How long a route is, pixels. */
export function routeLength(route: readonly Vec2[]): number {
  let total = 0;
  for (let i = 1; i < route.length; i++) total += dist(route[i - 1]!, route[i]!);
  return total;
}

/**
 * How far along a route (pixels) the point on it nearest to `pos` is. A route is worked out
 * every so often rather than every frame, and this is where on it the walker has got to since.
 */
export function progressAlong(route: readonly Vec2[], pos: Vec2): number {
  let best = 0;
  let bestGap = Infinity;
  let walked = 0;
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1]!;
    const b = route[i]!;
    const length = dist(a, b);
    if (length <= 0) continue;
    const t = Math.max(
      0,
      Math.min(1, ((pos.x - a.x) * (b.x - a.x) + (pos.y - a.y) * (b.y - a.y)) / (length * length)),
    );
    const gap = Math.hypot(a.x + (b.x - a.x) * t - pos.x, a.y + (b.y - a.y) * t - pos.y);
    if (gap < bestGap) {
      bestGap = gap;
      best = walked + length * t;
    }
    walked += length;
  }
  return best;
}

/** A point along a route and the way it runs there. */
export interface RouteMark extends Vec2 {
  /** Heading of the route at this point, radians (a map angle). */
  heading: number;
  /** How far along the route it is, pixels. */
  along: number;
}

/**
 * Evenly spaced marks along a route, for drawing a trail: the first `start` pixels in, then
 * every `spacing`, up to `count` of them, never past the end.
 */
export function marksAlong(
  route: readonly Vec2[],
  start: number,
  spacing: number,
  count: number,
): RouteMark[] {
  const marks: RouteMark[] = [];
  if (spacing <= 0) return marks;
  let next = Math.max(0, start);
  let walked = 0;
  for (let i = 1; i < route.length && marks.length < count; i++) {
    const a = route[i - 1]!;
    const b = route[i]!;
    const length = dist(a, b);
    if (length <= 0) continue;
    const heading = Math.atan2(b.y - a.y, b.x - a.x);
    while (next <= walked + length && marks.length < count) {
      const t = (next - walked) / length;
      marks.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, heading, along: next });
      next += spacing;
    }
    walked += length;
  }
  return marks;
}
