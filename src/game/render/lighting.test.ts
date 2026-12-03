import { lightAt } from '@core/level/asciiLevel';
import { SCHOOL_LEVEL } from '@core/level/levels/school';
import type { RoomDef } from '@core/level/types';
import { testLevel } from '@core/test/helpers';
import {
  ceilingGlow,
  doorSpill,
  FITTING_PEAK,
  fittingGlow,
  fittingRect,
  glowSources,
  lampLayout,
  poolFalloff,
  roomFill,
  roomRects,
  shownLevel,
  tileFill,
} from './lighting';

// A lit hallway and a dark closet (with a boiler and a desk lamp), joined by an open doorway
// and a locked door.
const MAP = ['###########', '#V....#..B#', '#VP...D...#', '#Z..12L..l#', '###########'];
const ROOMS: RoomDef[] = [
  { id: 'hall', name: 'Hall', kind: 'hallway', rect: { col: 1, row: 1, w: 5, h: 3 } },
  { id: 'closet', name: 'Closet', kind: 'closet', rect: { col: 7, row: 1, w: 3, h: 3 } },
];
const level = testLevel(MAP, '12', ROOMS);
const brightness = (c: readonly number[]) => (c[0]! + c[1]! + c[2]!) / 3;

describe('lighting layout', () => {
  it('draws core light levels brighter as they rise, and never pitch black', () => {
    expect(shownLevel(0)).toBeGreaterThan(0.1);
    expect(shownLevel(0.5)).toBeGreaterThan(shownLevel(0.25));
    expect(shownLevel(1)).toBeGreaterThan(shownLevel(0.5));
  });

  it('hangs lamps inside every lit room, brighter where the room is', () => {
    const lamps = lampLayout(level);
    for (const room of ROOMS) {
      const { col, row, w, h } = room.rect;
      const mine = lamps.filter((l) => l.roomId === room.id);
      expect(mine.length).toBeGreaterThan(0);
      for (const l of mine) {
        expect(l.x).toBeGreaterThan(col);
        expect(l.x).toBeLessThan(col + w);
        expect(l.y).toBeGreaterThan(row);
        expect(l.y).toBeLessThan(row + h);
      }
    }
    const hall = lamps.find((l) => l.roomId === 'hall')!;
    const closet = lamps.find((l) => l.roomId === 'closet')!;
    expect(brightness(hall.color)).toBeGreaterThan(brightness(closet.color));
    expect(hall.fitting).toBe('panel');
    expect(closet.fitting).toBe('bulb');
  });

  it("keeps a room's average at the level core gives it", () => {
    // Fill plus every pool, averaged over the floor of each of the school's rooms.
    const lamps = lampLayout(SCHOOL_LEVEL);
    for (const room of SCHOOL_LEVEL.rooms) {
      const mine = lamps.filter((l) => l.roomId === room.id);
      if (mine.length === 0) continue;
      const { col, row, w, h } = room.rect;
      const fill = brightness(roomFill(SCHOOL_LEVEL, room));
      let sum = 0;
      let peak = 0;
      let n = 0;
      for (let y = row + 0.25; y < row + h; y += 0.5) {
        for (let x = col + 0.25; x < col + w; x += 0.5) {
          let here = fill;
          for (const l of mine) {
            here += brightness(l.color) * poolFalloff(Math.hypot(x - l.x, y - l.y), l.radius);
          }
          sum += here;
          peak = Math.max(peak, here);
          n++;
        }
      }
      const shown = shownLevel(lightAt(SCHOOL_LEVEL, col, row));
      expect(sum / n / shown, room.id).toBeCloseTo(1, 2);
      // Nothing burns out: no spot is far brighter than its room, bar a lamp's pool in a dim one.
      expect(peak, room.id).toBeLessThan(Math.max(1.4 * shown, 0.95) + 0.01);
      // And lamps do make pools: the brightest spot stands clear of the average.
      expect(peak / shown, room.id).toBeGreaterThan(1.1);
    }
  });

  it('has no ceiling lamps outdoors or in the boiler room', () => {
    const lamps = lampLayout(SCHOOL_LEVEL);
    const unlit = SCHOOL_LEVEL.rooms.filter((r) => r.kind === 'exterior' || r.kind === 'boiler');
    expect(unlit.length).toBeGreaterThan(0);
    for (const room of unlit) expect(lamps.some((l) => l.roomId === room.id)).toBe(false);
  });

  it('lets boilers and desk lamps glow', () => {
    const glow = glowSources(level);
    expect(glow).toHaveLength(2);
    expect(glow.map((g) => [g.x, g.y])).toEqual([
      [9.5, 1.5],
      [9.5, 3.5],
    ]);
    // Firelight is orange.
    expect(glow[0]!.color[0]).toBeGreaterThan(glow[0]!.color[2] * 3);
  });

  it('spills light through an open doorway into the darker room, and not through a locked door', () => {
    const open = (col: number, row: number) => !(col === 6 && row === 3);
    const spill = doorSpill(level, open);
    expect(spill).toHaveLength(1);
    const s = spill[0]!;
    // Standing at the hallway's edge of the doorway, shining east into the closet.
    expect(s.y).toBeCloseTo(2.5);
    expect(s.x).toBeGreaterThan(6);
    expect(s.x).toBeLessThan(6.5);
    expect(Math.cos(s.cone!.facing)).toBeCloseTo(1);
    // Unlock the other door and it spills too.
    expect(doorSpill(level, () => true)).toHaveLength(2);
    // Two rooms equally bright have nothing to spill.
    const same = testLevel(MAP, '12', [ROOMS[0]!, { ...ROOMS[1]!, kind: 'hallway' }]);
    expect(doorSpill(same, () => true)).toHaveLength(0);
  });

  it('fills a doorway between rooms with the average of its sides', () => {
    const hall = brightness(roomFill(level, ROOMS[0]!));
    const closet = brightness(roomFill(level, ROOMS[1]!));
    expect(brightness(tileFill(level, 6, 2))).toBeCloseTo((hall + closet) / 2);
    expect(brightness(tileFill(level, 3, 2))).toBeCloseTo(hall);
  });

  it('sets panels into the ceiling grid: across a hallway, down the length of other rooms', () => {
    const lamps = lampLayout(SCHOOL_LEVEL);
    const rooms = new Map(SCHOOL_LEVEL.rooms.map((r) => [r.id, r]));
    const onGrid = (v: number) => expect(v * 2).toBeCloseTo(Math.round(v * 2), 6);
    let panels = 0;
    for (const lamp of lamps) {
      const room = rooms.get(lamp.roomId)!;
      const rect = fittingRect(lamp, room);
      const w = rect.x1 - rect.x0;
      const h = rect.y1 - rect.y0;
      // Wherever it's drawn, it's over its own pool of light.
      expect(Math.abs((rect.x0 + rect.x1) / 2 - lamp.x)).toBeLessThanOrEqual(0.25 + 1e-9);
      expect(Math.abs((rect.y0 + rect.y1) / 2 - lamp.y)).toBeLessThanOrEqual(0.25 + 1e-9);
      if (lamp.fitting === 'bulb') {
        expect(w).toBeLessThan(0.25);
        expect(w).toBeCloseTo(h);
        continue;
      }
      panels++;
      for (const edge of [rect.x0, rect.y0, rect.x1, rect.y1]) onGrid(edge);
      expect([w, h].sort()).toEqual([0.5, 1]);
      const roomRunsEastWest = room.rect.w >= room.rect.h;
      const panelRunsEastWest = w > h;
      expect(panelRunsEastWest, room.id).toBe(
        room.kind === 'hallway' ? !roomRunsEastWest : roomRunsEastWest,
      );
      // All of it over the room's own floor.
      expect(rect.x0).toBeGreaterThanOrEqual(room.rect.col);
      expect(rect.y0).toBeGreaterThanOrEqual(room.rect.row);
      expect(rect.x1).toBeLessThanOrEqual(room.rect.col + room.rect.w);
      expect(rect.y1).toBeLessThanOrEqual(room.rect.row + room.rect.h);
    }
    expect(panels).toBeGreaterThan(50);
  });

  it('makes fittings glow brighter than white, in the colour of their light', () => {
    const [hall, closet] = ['hall', 'closet'].map((id) =>
      lampLayout(level).find((l) => l.roomId === id)!,
    );
    const lit = fittingGlow(hall!, 1);
    expect(Math.max(...lit)).toBeGreaterThan(4);
    expect(Math.max(...lit)).toBeLessThanOrEqual(FITTING_PEAK);
    expect(Math.max(...fittingGlow(hall!, 0.2))).toBeLessThan(Math.max(...lit));
    // Same tint as the lamp's pool.
    expect(lit[2] / lit[0]).toBeCloseTo(hall!.color[2] / hall!.color[0]);
    // A bare bulb is fiercer than a panel in the same light, and never past the peak.
    expect(Math.max(...fittingGlow(closet!, 0.5))).toBeGreaterThan(
      Math.max(...fittingGlow(hall!, 0.5)),
    );
    expect(Math.max(...fittingGlow(closet!, 1))).toBeLessThanOrEqual(FITTING_PEAK);
  });

  it('draws the ceiling a polished floor reflects: lamps where they hang, black elsewhere', () => {
    const res = 8;
    const lamps = lampLayout(level);
    const image = ceilingGlow(level, lamps, res);
    expect([image.width, image.height, image.channels]).toEqual([11 * res, 5 * res, 1]);
    const at = (x: number, y: number) =>
      image.data[Math.floor(y * res) * image.width + Math.floor(x * res)]!;
    const rooms = new Map(ROOMS.map((r) => [r.id, r]));
    let expected = 0;
    for (const lamp of lamps) {
      const room = rooms.get(lamp.roomId)!;
      const rect = fittingRect(lamp, room);
      const glow = Math.max(...fittingGlow(lamp, lightAt(level, room.rect.col, room.rect.row)));
      expect(at((rect.x0 + rect.x1) / 2, (rect.y0 + rect.y1) / 2)).toBeGreaterThan(20);
      expected += (rect.x1 - rect.x0) * (rect.y1 - rect.y0) * (glow / FITTING_PEAK);
    }
    // Nothing shines in the walls, and a corner of the hall well away from its lamps is dark.
    expect(at(0.5, 0.5)).toBe(0);
    expect(at(6.5, 1.5)).toBe(0);
    expect(at(1.1, 1.1)).toBe(0);
    // All of the light is there, however the fittings fall across the texels.
    const total = image.data.reduce((sum, v) => sum + v, 0) / 255 / (res * res);
    expect(total).toBeCloseTo(expected, 1);
  });

  it('gives every tile the rectangle of its room, and walls and doorways none', () => {
    const image = roomRects(level);
    expect([image.width, image.height, image.channels]).toEqual([11, 5, 4]);
    const at = (col: number, row: number) => [
      ...image.data.slice((row * 11 + col) * 4).slice(0, 4),
    ];
    expect(at(3, 2)).toEqual([1, 1, 6, 4]);
    expect(at(8, 3)).toEqual([7, 1, 10, 4]);
    expect(at(0, 0)).toEqual([0, 0, 0, 0]);
    // The doorway between them belongs to neither room.
    expect(at(6, 2)).toEqual([0, 0, 0, 0]);
  });
});
