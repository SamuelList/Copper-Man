import { TILE_SIZE } from '../content/balance';
import type { RoomDef } from '../level/types';
import { ShiftSession } from '../session/ShiftSession';
import type { ShiftConfig } from '../session/types';
import { input, testLevel } from '../test/helpers';
import { encodeExplored } from './exploration';
import { GROUND, type FloorPlan } from './floorPlan';

/**
 * A yard with the van (west), a hallway with a fountain, and a classroom behind a locked door
 * with a toilet in it. The coworker naps at the far end of the hallway.
 */
const MAP = [
  '=====#########',
  '=VV==#.F....Z#',
  '=VVP=D......1#',
  '=====#..2....#',
  '=====###L#####',
  '=====#......T#',
  '=====#########',
];
const COLS = MAP[0]!.length;
const ROOMS: RoomDef[] = [
  { id: 'yard', name: 'Yard', kind: 'exterior', rect: { col: 0, row: 0, w: 5, h: 7 } },
  { id: 'hall', name: 'Hall', kind: 'hallway', rect: { col: 6, row: 1, w: 7, h: 3 } },
  { id: 'class', name: 'Classroom', kind: 'classroom', rect: { col: 6, row: 5, w: 7, h: 1 } },
];

const level = () => testLevel(MAP, '12', ROOMS);

function session(overrides: Partial<ShiftConfig> = {}) {
  return new ShiftSession({
    level: level(),
    characterId: 'dalton',
    ownedUpgrades: [],
    day: 1,
    warnings: 0,
    seed: 7,
    durationSeconds: 120,
    ...overrides,
  });
}

/** Everything seen. */
const all = () => encodeExplored(new Uint8Array(COLS * MAP.length).fill(1));

const GLYPH = {
  [GROUND.unseen]: ' ',
  [GROUND.wall]: '#',
  [GROUND.room]: '.',
  [GROUND.hall]: '-',
  [GROUND.outdoors]: '=',
};

const rowsOf = (plan: FloorPlan) =>
  Array.from({ length: plan.rows }, (_, row) =>
    Array.from(
      { length: plan.cols },
      (_, col) => GLYPH[plan.ground[row * plan.cols + col] as keyof typeof GLYPH],
    ).join(''),
  );

describe('floor plan', () => {
  it('draws the whole school once it has all been seen', () => {
    const plan = session({ explored: all() }).floorPlan();
    expect(rowsOf(plan)).toEqual([
      '=====#########',
      '=====#-------#',
      '=====.-------#',
      '=====#-------#',
      '=====###.#####',
      '=====#.......#',
      '=====#########',
    ]);
    expect(plan.explored).toBe(1);
    expect(plan.rooms.map((r) => r.name)).toEqual(['Yard', 'Hall', 'Classroom']);
  });

  it('shows nothing the worker has not laid eyes on', () => {
    const s = session();
    // A look around from the spawn: the yard, and through the doorway into the hall.
    s.tick(0.5, input());
    const plan = s.floorPlan();
    const seen = (col: number, row: number) => plan.ground[row * plan.cols + col] !== GROUND.unseen;
    expect(seen(3, 2)).toBe(true);
    // The classroom is behind a wall and a locked door.
    for (let col = 6; col <= 12; col++) expect(seen(col, 5)).toBe(false);
    expect(plan.rooms.map((r) => r.id)).not.toContain('class');
    // (Its door is another matter: that can be seen from the hall.)
    expect(plan.fixtures.every((f) => f.y < 4)).toBe(true);
    expect(plan.explored).toBeGreaterThan(0);
    expect(plan.explored).toBeLessThan(1);
  });

  it('measures in tiles, and says which way the worker faces', () => {
    const s = session({ explored: all() });
    s.player.pos = { x: 8.5 * TILE_SIZE, y: 2.25 * TILE_SIZE };
    s.player.facing = 1.2;
    const plan = s.floorPlan();
    expect(plan.player).toEqual({ x: 8.5, y: 2.25, facing: 1.2 });
    expect(plan.van).toEqual({ col: 1, row: 1, w: 2, h: 2 });
    const hall = plan.rooms.find((r) => r.id === 'hall')!;
    expect(hall.here).toBe(true);
    expect(hall.rect).toEqual({ col: 6, row: 1, w: 7, h: 3 });
    expect(plan.rooms.filter((r) => r.here)).toHaveLength(1);
  });

  it('knows a room only by the part of it that has been seen', () => {
    const bits = new Uint8Array(COLS * MAP.length);
    // Two tiles of the classroom, glimpsed through its door.
    bits[5 * COLS + 8] = 1;
    bits[5 * COLS + 9] = 1;
    // And a stretch of its wall, which is no view of a room at all.
    for (let col = 5; col < COLS; col++) bits[6 * COLS + col] = 1;
    const plan = session({ explored: encodeExplored(bits) }).floorPlan();
    expect(plan.rooms.map((r) => r.id)).toEqual(['class']);
    expect(plan.rooms[0]!.seen).toEqual({ col: 8, row: 5, w: 2, h: 1 });
  });

  it('marks doors by their lock and by the wall they stand in', () => {
    const plan = session({ explored: all() }).floorPlan();
    expect(plan.doors).toEqual([
      { col: 5, row: 2, locked: false, security: false, across: false },
      { col: 8, row: 4, locked: true, security: false, across: true },
    ]);
  });

  it('tells fixtures worth the walk from those stripped or out of reach', () => {
    const s = session({ explored: all() });
    const fountain = s.fixtures.find((f) => f.tile.row === 1)!;
    const state = () =>
      s.floorPlan().fixtures.find((f) => Math.floor(f.x) === 7 && Math.floor(f.y) === 1)!.state;
    expect(state()).toBe('ready');
    fountain.rechargeLeft = 30;
    expect(state()).toBe('spent');
    expect(s.floorPlan().fixtures).toHaveLength(2);
  });

  it('shows the coworker only once spotted, and not once woken', () => {
    const hidden = session().floorPlan();
    expect(hidden.coworker).toBeNull();
    const s = session({ explored: all() });
    expect(s.floorPlan().coworker).toEqual({ x: 12.5, y: 1.5 });
    s.coworker.found = true;
    expect(s.floorPlan().coworker).toBeNull();
  });

  it("carries the guide's suggestion and the walk to it", () => {
    const s = session({ explored: all() });
    const plan = s.floorPlan();
    const { goal, route } = s.guidance();
    expect(goal.kind).toBe('scrap');
    expect(plan.goal).toEqual({
      kind: 'scrap',
      x: goal.target!.x / TILE_SIZE,
      y: goal.target!.y / TILE_SIZE,
    });
    expect(plan.route).toHaveLength(route.length);
    expect(plan.route[0]).toEqual({ x: plan.player.x, y: plan.player.y });
  });
});
