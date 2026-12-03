import type { LevelDef, RoomKind, TileRect } from '../level/types';
import type { TilePos, Vec2 } from '../model/types';
import type { Goal, GoalKind } from './guidance';

/**
 * The school as the worker knows it, for a map: only what they've laid eyes on. Everything is
 * measured in tiles (the whole part of a point is its column or row), so whoever draws it
 * needn't know how big a tile is in the simulation.
 */
export interface FloorPlan {
  cols: number;
  rows: number;
  /** Row-major, one `GROUND` value per tile. */
  ground: Uint8Array;
  /** Rooms the worker has seen into. */
  rooms: PlanRoom[];
  doors: PlanDoor[];
  fixtures: PlanFixture[];
  /** Where the van is parked (the part of it that's been seen). */
  van: TileRect | null;
  /** The napping coworker, once spotted and until woken. */
  coworker: Vec2 | null;
  player: Vec2 & {
    /** The way they're facing: radians, clockwise on the page from due east. */
    facing: number;
  };
  /** What the guide suggests, if it's somewhere, and the walk there from the worker's feet. */
  goal: (Vec2 & { kind: GoalKind }) | null;
  route: Vec2[];
  /** Share of the school seen so far, 0..1. */
  explored: number;
}

/** What a tile is known to be. */
export const GROUND = { unseen: 0, wall: 1, room: 2, hall: 3, outdoors: 4 } as const;

export interface PlanRoom {
  id: string;
  name: string;
  kind: RoomKind;
  /** All of it, seen or not. */
  rect: TileRect;
  /** The part that's been seen: the smallest rectangle around every tile of it that has. */
  seen: TileRect;
  /** The worker is standing in it. */
  here: boolean;
}

export interface PlanDoor extends TilePos {
  locked: boolean;
  /** Needs the Master Key (or bolt cutters). */
  security: boolean;
  /** It stands in a wall that runs across the page (so you walk through it up or down). */
  across: boolean;
}

/** Worth the walk, stripped and growing back, or more than the worker can handle yet. */
export type PlanFixtureState = 'ready' | 'spent' | 'beyond';

export interface PlanFixture extends Vec2 {
  state: PlanFixtureState;
}

export interface FloorPlanInput {
  level: LevelDef;
  /** Simulation units per tile: positions below are in those. */
  tileSize: number;
  seen(col: number, row: number): boolean;
  /** Share of the level seen, 0..1. */
  explored: number;
  player: { pos: Vec2; facing: number };
  fixtures: readonly { tile: TilePos; pos: Vec2; state: PlanFixtureState }[];
  doors: readonly { tile: TilePos; locked: boolean; security: boolean }[];
  /** The coworker still to be found, wherever they are (drawn only once seen). */
  coworker: { tile: TilePos; pos: Vec2 } | null;
  goal: Goal;
  route: readonly Vec2[];
}

const inside = (r: TileRect, col: number, row: number) =>
  col >= r.col && row >= r.row && col < r.col + r.w && row < r.row + r.h;

/** The smallest rectangle around some tiles, or null if there are none. */
function around(tiles: readonly TilePos[]): TileRect | null {
  if (tiles.length === 0) return null;
  let c0 = Infinity;
  let r0 = Infinity;
  let c1 = -Infinity;
  let r1 = -Infinity;
  for (const t of tiles) {
    c0 = Math.min(c0, t.col);
    r0 = Math.min(r0, t.row);
    c1 = Math.max(c1, t.col);
    r1 = Math.max(r1, t.row);
  }
  return { col: c0, row: r0, w: c1 - c0 + 1, h: r1 - r0 + 1 };
}

/** Draw up what the worker knows of the level. Nothing unseen leaks into it. */
export function buildFloorPlan(input: FloorPlanInput): FloorPlan {
  const { level, tileSize, seen } = input;
  const { cols, rows } = level;
  const inTiles = (p: Vec2): Vec2 => ({ x: p.x / tileSize, y: p.y / tileSize });
  const isWall = (col: number, row: number) =>
    col < 0 || row < 0 || col >= cols || row >= rows || level.tiles[row * cols + col] === 'wall';

  // Which kind of room each tile belongs to: the first room listed wins, as in `roomAt`.
  const kinds = new Array<RoomKind | undefined>(cols * rows);
  for (let i = level.rooms.length - 1; i >= 0; i--) {
    const { kind, rect } = level.rooms[i]!;
    const from = Math.max(0, rect.col);
    const to = Math.min(cols, rect.col + rect.w);
    for (let row = Math.max(0, rect.row); row < Math.min(rows, rect.row + rect.h); row++) {
      kinds.fill(kind, row * cols + from, row * cols + to);
    }
  }
  const ground = new Uint8Array(cols * rows);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (!seen(col, row)) continue;
      const i = row * cols + col;
      const kind = kinds[i];
      ground[i] = isWall(col, row)
        ? GROUND.wall
        : kind === 'exterior'
          ? GROUND.outdoors
          : kind === 'hallway'
            ? GROUND.hall
            : GROUND.room;
    }
  }

  const at = {
    col: Math.floor(input.player.pos.x / tileSize),
    row: Math.floor(input.player.pos.y / tileSize),
  };
  const here = level.rooms.find((r) => inside(r.rect, at.col, at.row));
  const rooms: PlanRoom[] = [];
  for (const room of level.rooms) {
    const tiles: TilePos[] = [];
    const { rect } = room;
    for (let row = rect.row; row < rect.row + rect.h; row++) {
      for (let col = rect.col; col < rect.col + rect.w; col++) {
        // (A wall along a room's edge is no view of the room.)
        if (seen(col, row) && !isWall(col, row)) tiles.push({ col, row });
      }
    }
    const part = around(tiles);
    if (!part) continue;
    rooms.push({
      id: room.id,
      name: room.name,
      kind: room.kind,
      rect: { ...rect },
      seen: part,
      here: room === here,
    });
  }

  const { goal } = input;
  return {
    cols,
    rows,
    ground,
    rooms,
    doors: input.doors
      .filter((d) => seen(d.tile.col, d.tile.row))
      .map((d) => ({
        col: d.tile.col,
        row: d.tile.row,
        locked: d.locked,
        security: d.security,
        across: isWall(d.tile.col - 1, d.tile.row) && isWall(d.tile.col + 1, d.tile.row),
      })),
    fixtures: input.fixtures
      .filter((f) => seen(f.tile.col, f.tile.row))
      .map((f) => ({ ...inTiles(f.pos), state: f.state })),
    van: around(level.vanTiles.filter((t) => seen(t.col, t.row))),
    coworker:
      input.coworker && seen(input.coworker.tile.col, input.coworker.tile.row)
        ? inTiles(input.coworker.pos)
        : null,
    player: { ...inTiles(input.player.pos), facing: input.player.facing },
    goal: goal.target ? { ...inTiles(goal.target), kind: goal.kind } : null,
    route: input.route.map(inTiles),
    explored: input.explored,
  };
}
