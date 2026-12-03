import { BALANCE, TILE_SIZE } from '../content/balance';
import type { Vec2 } from '../model/types';
import {
  chooseGoal,
  marksAlong,
  nearestFrontier,
  progressAlong,
  routeLength,
  type GoalInput,
} from './guidance';

const at = (col: number, row: number): Vec2 => ({ x: col * TILE_SIZE, y: row * TILE_SIZE });
const VAN = at(1, 1);

/** A worker in an open room: every walk is as the crow flies unless a test says otherwise. */
const worker = (over: Partial<GoalInput> = {}): GoalInput => {
  const pos = over.pos ?? at(5, 5);
  return {
    pos,
    chased: false,
    carried: 0,
    free: 1.5,
    timeLeft: 200,
    heartsLeft: 3,
    coworker: null,
    van: VAN,
    fixtures: [],
    doors: [],
    walk: (to) => Math.hypot(to.x - pos.x, to.y - pos.y),
    frontier: () => null,
    ...over,
  };
};

describe('what to do next', () => {
  it('sends the worker to see more of the school when they know of nothing to strip', () => {
    const edge = at(9, 2);
    expect(chooseGoal(worker({ frontier: () => edge }))).toEqual({
      kind: 'explore',
      text: 'Look for more to scrap',
      target: edge,
    });
  });

  it("doesn't go looking while there's something to strip or to sell", () => {
    const frontier = () => {
      throw new Error('asked where to explore');
    };
    const fixtures = [{ name: 'Radiator', pos: at(7, 5) }];
    expect(chooseGoal(worker({ fixtures, frontier })).kind).toBe('scrap');
    expect(chooseGoal(worker({ carried: 0.5, free: 1, frontier })).kind).toBe('sell');
  });

  it('tries a locked door once everything in the open has been seen', () => {
    const near = at(6, 9);
    const far = at(20, 5);
    expect(chooseGoal(worker({ doors: [far, near] }))).toEqual({
      kind: 'door',
      text: 'Unlock a door',
      target: near,
    });
    // Seeing more of what's open comes first: it costs nothing.
    expect(chooseGoal(worker({ doors: [near], frontier: () => far })).kind).toBe('explore');
    // A door that can't be walked to is no use.
    expect(chooseGoal(worker({ doors: [near], walk: () => null })).kind).toBe('wait');
  });

  it('says to wait when there is nothing left to do', () => {
    expect(chooseGoal(worker())).toEqual({
      kind: 'wait',
      text: 'Picked clean for now: lie low',
      target: null,
    });
  });

  it('points at the nearest thing worth stripping', () => {
    const near = { name: 'Radiator', pos: at(7, 5) };
    const far = { name: 'Toilet', pos: at(15, 5) };
    const goal = chooseGoal(worker({ fixtures: [far, near] }));
    expect(goal.kind).toBe('scrap');
    expect(goal.text).toBe('Scrap the Radiator');
    expect(goal.target).toBe(near.pos);
  });

  it('goes by the walk, not the straight line', () => {
    // The radiator is just through the wall; the long way round makes the toilet nearer.
    const behindWall = { name: 'Radiator', pos: at(6, 5) };
    const downTheHall = { name: 'Toilet', pos: at(9, 5) };
    const walk = (to: Vec2) => (to === behindWall.pos ? 20 * TILE_SIZE : 4 * TILE_SIZE);
    expect(chooseGoal(worker({ fixtures: [behindWall, downTheHall], walk })).target).toBe(
      downTheHall.pos,
    );
  });

  it("skips what can't be walked to", () => {
    const locked = { name: 'Server Rack', pos: at(6, 5) };
    const open = { name: 'Sink', pos: at(12, 5) };
    const walk = (to: Vec2) => (to === locked.pos ? null : 7 * TILE_SIZE);
    expect(chooseGoal(worker({ fixtures: [locked, open], walk })).target).toBe(open.pos);
    expect(chooseGoal(worker({ fixtures: [locked], walk })).kind).toBe('wait');
  });

  it('only measures the walk to the few nearest', () => {
    const fixtures = Array.from({ length: 30 }, (_, i) => ({
      name: `Thing ${i}`,
      pos: at(6 + i, 5),
    }));
    let walks = 0;
    const goal = chooseGoal(
      worker({
        fixtures,
        walk: (to) => {
          walks++;
          return Math.abs(to.x - at(5, 5).x);
        },
      }),
    );
    expect(goal.target).toBe(fixtures[0]!.pos);
    expect(walks).toBeLessThanOrEqual(BALANCE.guidance.shortlist);
  });

  it('sends a full bag to the van', () => {
    const fixtures = [{ name: 'Radiator', pos: at(6, 5) }];
    const goal = chooseGoal(worker({ carried: 1.5, free: 0, fixtures }));
    expect(goal.kind).toBe('sell');
    expect(goal.target).toBe(VAN);
  });

  it('keeps scrapping with room in the bag, then sells when there is nothing left to strip', () => {
    const fixtures = [{ name: 'Radiator', pos: at(6, 5) }];
    expect(chooseGoal(worker({ carried: 0.5, free: 1, fixtures })).kind).toBe('scrap');
    expect(chooseGoal(worker({ carried: 0.5, free: 1 })).kind).toBe('sell');
  });

  it('calls time while there is still scrap to sell', () => {
    const fixtures = [{ name: 'Radiator', pos: at(6, 5) }];
    const late = BALANCE.guidance.lastCallSeconds - 1;
    expect(chooseGoal(worker({ carried: 0.5, free: 1, timeLeft: late, fixtures })).kind).toBe(
      'sell',
    );
    // Nothing to sell: carry on.
    expect(chooseGoal(worker({ timeLeft: late, fixtures })).kind).toBe('scrap');
  });

  it('puts getting away before everything else', () => {
    const goal = chooseGoal(worker({ chased: true, carried: 1.5, free: 0 }));
    expect(goal).toEqual({ kind: 'hide', text: 'Get out of sight!', target: null });
  });

  it('suggests the coworker on the last heart, if he can be reached', () => {
    const coworker = at(9, 9);
    const fixtures = [{ name: 'Radiator', pos: at(6, 5) }];
    expect(chooseGoal(worker({ heartsLeft: 1, coworker, fixtures })).target).toBe(coworker);
    expect(chooseGoal(worker({ heartsLeft: 2, coworker, fixtures })).kind).toBe('scrap');
    const walk = (to: Vec2) => (to === coworker ? null : TILE_SIZE);
    expect(chooseGoal(worker({ heartsLeft: 1, coworker, fixtures, walk })).kind).toBe('scrap');
  });

  it('has nowhere to send scrap without a van', () => {
    expect(chooseGoal(worker({ carried: 1.5, free: 0, van: null })).kind).toBe('wait');
  });
});

describe('the edge of what the worker has seen', () => {
  // '#' can't be walked on; '?' can, but hasn't been seen; '.' has.
  const edgeOf = (
    map: string[],
    col: number,
    row: number,
    wanted?: (c: number, r: number) => boolean,
  ) =>
    nearestFrontier(
      map[0]!.length,
      map.length,
      { col, row },
      (c, r) => map[r]![c] !== '#',
      (c, r) => map[r]![c] === '.',
      wanted,
    );

  it('is the nearest seen tile with unseen ground beside it', () => {
    const map = ['#########', '#......??', '#.#####??', '#.......?', '#########'];
    expect(edgeOf(map, 1, 1)).toEqual({ col: 6, row: 1 });
    // From the bottom corridor the other edge is nearer.
    expect(edgeOf(map, 5, 3)).toEqual({ col: 7, row: 3 });
  });

  it('goes by steps walked, not the straight line', () => {
    // The unseen corner is two tiles away through the wall, and a long walk round.
    const map = [
      '########',
      '#.#?...#',
      '#.####.#',
      '#......#',
      '#.######',
      '#??#####',
      '########',
    ];
    expect(edgeOf(map, 1, 1)).toEqual({ col: 1, row: 4 });
  });

  it("isn't found through ground that hasn't been seen, or past a wall", () => {
    const map = ['#######', '#..#??#', '#..#??#', '#######'];
    expect(edgeOf(map, 1, 1)).toBeNull();
  });

  it('can be told what is worth seeing', () => {
    const map = ['#########', '#?......?', '#########'];
    expect(edgeOf(map, 3, 1)).toEqual({ col: 2, row: 1 });
    expect(edgeOf(map, 3, 1, (c) => c > 4)).toEqual({ col: 7, row: 1 });
    expect(edgeOf(map, 3, 1, () => false)).toBeNull();
  });

  it('has nothing to say from off the map', () => {
    expect(edgeOf(['..?'], 7, 0)).toBeNull();
  });
});

describe('marks along a route', () => {
  const route = [at(0, 0), at(4, 0), at(4, 3)];

  it('measures the route', () => {
    expect(routeLength(route)).toBe(7 * TILE_SIZE);
    expect(routeLength([])).toBe(0);
    expect(routeLength([at(1, 1)])).toBe(0);
  });

  it('spaces them evenly, round the corner', () => {
    const marks = marksAlong(route, TILE_SIZE, TILE_SIZE * 2, 10);
    expect(marks.map((m) => [m.x / TILE_SIZE, m.y / TILE_SIZE])).toEqual([
      [1, 0],
      [3, 0],
      [4, 1],
      [4, 3],
    ]);
    // Heading east, then south (y grows down the map).
    expect(marks[0]!.heading).toBeCloseTo(0);
    expect(marks[2]!.heading).toBeCloseTo(Math.PI / 2);
    expect(marks.map((m) => m.along / TILE_SIZE)).toEqual([1, 3, 5, 7]);
  });

  it('stops at the count asked for, and at the end of the route', () => {
    expect(marksAlong(route, 0, TILE_SIZE, 3)).toHaveLength(3);
    expect(marksAlong(route, 0, TILE_SIZE, 100)).toHaveLength(8);
    expect(marksAlong(route, TILE_SIZE * 8, TILE_SIZE, 5)).toEqual([]);
  });

  it('knows how far along the route someone has got', () => {
    expect(progressAlong(route, at(0, 0))).toBe(0);
    expect(progressAlong(route, at(3, 0))).toBeCloseTo(3 * TILE_SIZE);
    // Off to one side of it: the nearest point on the route counts.
    expect(progressAlong(route, at(2, 1))).toBeCloseTo(2 * TILE_SIZE);
    // Round the corner, and past the end.
    expect(progressAlong(route, at(4, 2))).toBeCloseTo(6 * TILE_SIZE);
    expect(progressAlong(route, at(4, 9))).toBeCloseTo(7 * TILE_SIZE);
    expect(progressAlong([], at(1, 1))).toBe(0);
    expect(progressAlong([at(1, 1)], at(5, 5))).toBe(0);
  });

  it('has nothing to mark on a route with no length', () => {
    expect(marksAlong([], 0, 10, 5)).toEqual([]);
    expect(marksAlong([at(1, 1)], 0, 10, 5)).toEqual([]);
    expect(marksAlong([at(1, 1), at(1, 1)], 0, 10, 5)).toEqual([]);
    expect(marksAlong(route, 0, 0, 5)).toEqual([]);
  });
});
