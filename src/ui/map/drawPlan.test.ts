import { GROUND, type FloorPlan } from '@core/systems/floorPlan';
import {
  drawPlan,
  fitLabel,
  MAX_TILE,
  MIN_TILE,
  placeLabel,
  roomAtPoint,
  seenBounds,
  tileSize,
  wrapName,
  ZOOMED_TILE,
} from './drawPlan';

/** A plan from rows of glyphs: ' ' unseen, '#' wall, '.' room, '-' hall, '=' outdoors. */
function plan(rows: string[], overrides: Partial<FloorPlan> = {}): FloorPlan {
  const cols = rows[0]!.length;
  const code = { ' ': GROUND.unseen, '#': GROUND.wall, '.': GROUND.room, '-': GROUND.hall, '=': 4 };
  return {
    cols,
    rows: rows.length,
    ground: Uint8Array.from([...rows.join('')].map((ch) => code[ch as keyof typeof code])),
    rooms: [],
    doors: [],
    fixtures: [],
    van: null,
    coworker: null,
    player: { x: 1.5, y: 1.5, facing: 0 },
    goal: null,
    route: [],
    explored: 0.5,
    ...overrides,
  };
}

const HALL = {
  id: 'hall',
  name: 'Main Hallway',
  kind: 'hallway' as const,
  rect: { col: 1, row: 1, w: 10, h: 2 },
  seen: { col: 1, row: 1, w: 10, h: 2 },
  here: true,
};

/** A canvas context that only writes down what it's asked to do. */
function recorder() {
  const calls: { op: string; args: unknown[]; fill: string }[] = [];
  const state = { fillStyle: '', strokeStyle: '', font: '' };
  const ctx = new Proxy(state as Record<string, unknown>, {
    get(target, key: string) {
      if (key in target) return target[key];
      if (key === 'measureText') return (text: string) => ({ width: text.length * 6 });
      return (...args: unknown[]) => void calls.push({ op: key, args, fill: state.fillStyle });
    },
    set(target, key: string, value) {
      target[key] = value;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

describe('map: how big to draw it', () => {
  it('shows all of it when a tile stays readable', () => {
    expect(tileSize(92, 44, 1060, 507)).toBeCloseTo(1060 / 92);
    // Limited by whichever side runs out first.
    expect(tileSize(92, 44, 1060, 300)).toBeCloseTo(300 / 44);
  });

  it("doesn't blow a small corner of the school up to fill the screen", () => {
    expect(tileSize(12, 10, 1000, 600)).toBe(MAX_TILE);
  });

  it('gives up on showing all of it when a tile would be too small to read', () => {
    // A phone held upright: 92 tiles across won't fit in 346px, so fill the height and scroll.
    expect(tileSize(92, 44, 346, 600)).toBe(ZOOMED_TILE);
    expect(tileSize(92, 44, 346, 350)).toBeCloseTo(350 / 44);
    // Never smaller than readable, however small the window.
    expect(tileSize(92, 44, 100, 100)).toBe(MIN_TILE);
  });
});

describe('map: what there is to show', () => {
  const p = plan(['          ', '   ##     ', '   #.     ', '          ']);

  it('frames what has been seen, with a margin, inside the plan', () => {
    expect(seenBounds(p, 1)).toEqual({ col: 2, row: 0, w: 4, h: 4 });
    expect(seenBounds(p, 0)).toEqual({ col: 3, row: 1, w: 2, h: 2 });
    expect(seenBounds(p, 50)).toEqual({ col: 0, row: 0, w: 10, h: 4 });
  });

  it('frames the lot when nothing has been seen', () => {
    expect(seenBounds(plan(['    ', '    ']))).toEqual({ col: 0, row: 0, w: 4, h: 2 });
  });

  it('names the room under a point, but only where the worker has looked', () => {
    const rooms = [{ ...HALL, rect: { col: 3, row: 1, w: 4, h: 2 } }];
    const q = plan(['          ', '   ##     ', '   #.     ', '          '], { rooms });
    expect(roomAtPoint(q, 4.5, 2.5)?.name).toBe('Main Hallway');
    // Inside the room's walls on paper, but never seen.
    expect(roomAtPoint(q, 6.5, 2.5)).toBeNull();
    expect(roomAtPoint(q, -1, 2)).toBeNull();
    expect(roomAtPoint(q, 4.5, 99)).toBeNull();
  });
});

describe('map: room names', () => {
  const measure = (text: string) => text.length * 6;

  it('breaks a name in two near its middle', () => {
    expect(wrapName('Library')).toEqual([['Library']]);
    expect(wrapName('Main Hallway')).toEqual([['Main Hallway'], ['Main', 'Hallway']]);
    expect(wrapName("Teachers' Lounge Annex")[1]).toEqual(["Teachers'", 'Lounge Annex']);
  });

  it('fits a name on one line, then two, then on its side, or not at all', () => {
    expect(fitLabel('Main Hallway', 80, 14, 12, measure)).toMatchObject({
      lines: ['Main Hallway'],
      upright: false,
      width: 72,
      height: 12,
    });
    expect(fitLabel('Main Hallway', 50, 30, 12, measure)).toMatchObject({
      lines: ['Main', 'Hallway'],
      upright: false,
      width: 42,
      height: 24,
    });
    // A corridor running up the page: the name is turned to run along it.
    expect(fitLabel('Main Hallway', 16, 90, 12, measure)).toMatchObject({
      lines: ['Main Hallway'],
      upright: true,
      width: 12,
      height: 72,
    });
    expect(fitLabel('Main Hallway', 16, 30, 12, measure)).toBeNull();
  });

  it('moves a name along its room to keep clear of the markers', () => {
    const room = { x: 100, y: 20, w: 200, h: 20 };
    expect(placeLabel(room, 60, 12, [])).toEqual({ x: 100, y: 20 });
    // The worker is standing in the middle of the corridor.
    const worker = { x: 100, y: 20, w: 20, h: 20 };
    const moved = placeLabel(room, 60, 12, [worker]);
    expect(moved.y).toBe(20);
    expect(Math.abs(moved.x - 100)).toBeGreaterThanOrEqual(40);
    expect(Math.abs(moved.x - 100)).toBeLessThanOrEqual(70);
    // A corridor running up the page moves it up or down instead.
    const tall = placeLabel({ x: 20, y: 100, w: 20, h: 200 }, 12, 60, [
      { x: 20, y: 100, w: 20, h: 20 },
    ]);
    expect(tall.x).toBe(20);
    expect(tall.y).not.toBe(100);
    // Nowhere is clear: the middle it is.
    expect(placeLabel(room, 60, 12, [{ ...room }])).toEqual({ x: 100, y: 20 });
  });
});

describe('map: drawing', () => {
  const rows = ['############', '#----------#', '#----------#', '######=#####', '            '];
  const look = { dpr: 1, font: 'sans-serif', guide: true };
  const whole = { col: 0, row: 0, w: 12, h: 5 };

  it('paints every tile that has been seen, and none that have not', () => {
    const { ctx, calls } = recorder();
    drawPlan(ctx, plan(rows), whole, 10, look);
    const tiles = calls.filter((c) => c.op === 'fillRect');
    expect(tiles).toHaveLength(48);
    expect(tiles.some((c) => c.args[1] === 40)).toBe(false);
    // Walls, hallway floor and the ground outside are told apart.
    expect(new Set(tiles.map((c) => c.fill)).size).toBe(3);
  });

  it('draws only what is inside the part being shown, placed as on the whole plan', () => {
    const { ctx, calls } = recorder();
    drawPlan(ctx, plan(rows), { col: 4, row: 1, w: 3, h: 2 }, 10, look);
    expect(calls.filter((c) => c.op === 'fillRect')).toHaveLength(6);
    expect(calls.find((c) => c.op === 'translate')!.args).toEqual([-40, -10]);
  });

  it('lights the room the worker is in, and writes its name where it fits', () => {
    const { ctx, calls } = recorder();
    drawPlan(ctx, plan(rows, { rooms: [HALL] }), whole, 10, look);
    const floor = calls.filter((c) => c.op === 'fillRect' && c.args[1] === 10 && c.args[0] !== 0);
    const outside = calls.find((c) => c.op === 'fillRect' && c.args[1] === 30 && c.args[0] === 60)!;
    expect(new Set(floor.slice(0, 10).map((c) => c.fill)).size).toBe(1);
    expect(floor[0]!.fill).not.toBe(outside.fill);
    expect(calls.filter((c) => c.op === 'fillText').map((c) => c.args[0])).toEqual([
      'Main Hallway',
    ]);
  });

  it('leaves a name off a room too small for it', () => {
    const { ctx, calls } = recorder();
    const cupboard = { ...HALL, name: 'Supply Closet', seen: { col: 1, row: 1, w: 2, h: 2 } };
    drawPlan(ctx, plan(rows, { rooms: [cupboard] }), whole, 10, look);
    expect(calls.some((c) => c.op === 'fillText')).toBe(false);
  });

  it("shows the guide's way only when the guide is on", () => {
    const guided = plan(rows, {
      goal: { kind: 'scrap', x: 8.5, y: 1.5 },
      route: [
        { x: 1.5, y: 1.5 },
        { x: 8.5, y: 1.5 },
      ],
    });
    const on = recorder();
    drawPlan(on.ctx, guided, whole, 10, look);
    expect(on.calls.some((c) => c.op === 'setLineDash')).toBe(true);
    const off = recorder();
    drawPlan(off.ctx, guided, whole, 10, { ...look, guide: false });
    expect(off.calls.some((c) => c.op === 'setLineDash')).toBe(false);
    expect(off.calls.some((c) => c.op === 'lineTo' && c.args[0] === 85)).toBe(false);
  });

  it('marks fixtures by what they are worth, doors by their lock, and the worker last', () => {
    const { ctx, calls } = recorder();
    const busy = plan(rows, {
      fixtures: [
        { x: 2.5, y: 1.2, state: 'ready' },
        { x: 4.5, y: 1.2, state: 'spent' },
        { x: 6.5, y: 1.2, state: 'beyond' },
      ],
      doors: [
        { col: 6, row: 3, locked: true, security: true, across: true },
        { col: 0, row: 1, locked: false, security: false, across: false },
      ],
      van: { col: 1, row: 4, w: 2, h: 1 },
      coworker: { x: 9.5, y: 2.5 },
      player: { x: 3.5, y: 2.5, facing: 1 },
    });
    drawPlan(ctx, busy, whole, 10, look);
    // One filled dot (ready) and the coworker's; two rings (stripped, out of reach).
    const arcs = calls.filter((c) => c.op === 'arc');
    expect(arcs).toHaveLength(4);
    // A locked door fills more of its doorway than an open one, across the way through it.
    const doors = calls.filter((c) => c.op === 'fillRect').slice(-2);
    expect(doors[0]!.args).toEqual([60, 30 + 2.8, 10, 4.4]);
    expect(doors[1]!.args[2]).toBeCloseTo(2);
    expect(doors[1]!.args[3]).toBe(10);
    // The arrowhead is turned the way the worker faces, and nothing is drawn over it.
    expect(calls.find((c) => c.op === 'rotate')!.args).toEqual([1]);
    expect(calls.at(-1)!.op).toBe('restore');
    expect(calls.filter((c) => c.op === 'fill').at(-1)!.fill).toBe('#ffffff');
  });
});
