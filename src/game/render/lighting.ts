import { lightAt, roomAt, tileAt } from '@core/level/asciiLevel';
import type { LevelDef, RoomDef, RoomKind } from '@core/level/types';

/**
 * Where the school's light comes from, worked out from the level. Pure layout (no Three.js):
 * `LightBaker` turns it into the light map every material samples, and the ceiling hangs a
 * fitting at each lamp.
 *
 * The rules stay in core: a room's `light` level decides how visible you are. This only decides
 * how that level is drawn, as pools under lamps instead of one flat brightness, so a room's
 * average still matches what the HUD's light gem says.
 */

/** Linear RGB. */
export type RGB = readonly [number, number, number];

export interface LightSource {
  /** Position in tiles (map x, map y). */
  x: number;
  y: number;
  /** Light added right at the source. */
  color: RGB;
  /** How far its pool reaches, in tiles. */
  radius: number;
  /** Shine only into a cone (light spilling through a doorway): heading and full angle. */
  cone?: { facing: number; fov: number };
}

export interface Lamp extends LightSource {
  roomId: string;
  /** What hangs from the ceiling: a recessed fluorescent panel or a bare bulb. */
  fitting: 'panel' | 'bulb';
}

interface LampStyle {
  tint: RGB;
  /** Distance between lamps, tiles. */
  spacing: number;
  /** A pool's radius as a multiple of the spacing: below 1 leaves a rhythm of light and dark. */
  spread: number;
  fitting: Lamp['fitting'] | 'none';
  /** Share of the room's light that arrives as pools under the lamps (the rest is even fill). */
  pooled: number;
}

const STYLE: Record<RoomKind, LampStyle> = {
  exterior: { tint: [1, 1, 1], spacing: 0, spread: 0, fitting: 'none', pooled: 0 },
  hallway: { tint: [1, 0.96, 0.88], spacing: 3.2, spread: 0.74, fitting: 'panel', pooled: 0.6 },
  classroom: { tint: [1, 0.95, 0.86], spacing: 3.3, spread: 0.9, fitting: 'panel', pooled: 0.5 },
  restroom: { tint: [0.9, 0.97, 1], spacing: 3.2, spread: 0.9, fitting: 'panel', pooled: 0.5 },
  closet: { tint: [1, 0.78, 0.52], spacing: 6, spread: 0.6, fitting: 'bulb', pooled: 0.6 },
  lounge: { tint: [1, 0.82, 0.62], spacing: 3.8, spread: 0.7, fitting: 'bulb', pooled: 0.65 },
  boiler: { tint: [1, 0.5, 0.2], spacing: 0, spread: 0, fitting: 'none', pooled: 0 },
  office: { tint: [1, 0.92, 0.8], spacing: 3.3, spread: 0.85, fitting: 'panel', pooled: 0.5 },
  library: { tint: [1, 0.86, 0.68], spacing: 3.4, spread: 0.72, fitting: 'bulb', pooled: 0.6 },
  lab: { tint: [0.9, 1, 0.96], spacing: 3.3, spread: 0.9, fitting: 'panel', pooled: 0.5 },
  gym: { tint: [1, 0.98, 0.93], spacing: 4.6, spread: 0.85, fitting: 'panel', pooled: 0.5 },
  cafeteria: { tint: [1, 0.95, 0.86], spacing: 3.8, spread: 0.85, fitting: 'panel', pooled: 0.5 },
  kitchen: { tint: [0.93, 0.98, 1], spacing: 3.3, spread: 0.9, fitting: 'panel', pooled: 0.5 },
  mechanical: { tint: [0.5, 0.8, 1], spacing: 5, spread: 0.6, fitting: 'bulb', pooled: 0.55 },
};

/** Even fill is a little cooler than the lamps, so pools read warm against their shadows. */
const FILL_TINT: RGB = [0.86, 0.93, 1];
/** Brightest any spot of a room may be, as a multiple of the room's level… */
const MAX_PEAK = 1.4;
/** …though in a dim room a lamp may still make a pool this bright. */
const BRIGHT_SPOT = 0.95;
/** Overall brightness of the baked light. */
const LEVEL = 0.88;

/** Fixtures and furniture that give off light of their own. */
const GLOWING: Record<string, { color: RGB; radius: number }> = {
  boiler: { color: [0.62, 0.24, 0.07], radius: 2.8 },
  lamp: { color: [0.5, 0.36, 0.18], radius: 2.3 },
  'server-rack': { color: [0.05, 0.2, 0.17], radius: 1.8 },
  'trophy-case': { color: [0.24, 0.2, 0.11], radius: 1.8 },
};

const scale = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];

/**
 * How bright a core light level (0 dark .. 1 lit) is drawn. Even pitch dark keeps a little, so
 * you can still find your way around the boiler room.
 */
export const shownLevel = (light: number) => LEVEL * (0.16 + 0.84 * light);

const brightness = (c: RGB) => (c[0] + c[1] + c[2]) / 3;

/** A pool's brightness at `d` tiles from its source. */
export const poolFalloff = (d: number, radius: number) => {
  const t = Math.max(0, 1 - (d / radius) ** 2);
  return t * t;
};

interface RoomLight {
  fill: RGB;
  lamps: Lamp[];
}

const planned = new WeakMap<LevelDef, Map<string, RoomLight>>();

/**
 * How one room is lit: an even fill plus pools under a grid of lamps, balanced so that between
 * them the floor averages exactly the level core gives the room.
 */
function roomLight(level: LevelDef, room: RoomDef): RoomLight {
  let rooms = planned.get(level);
  if (!rooms) planned.set(level, (rooms = new Map()));
  const known = rooms.get(room.id);
  if (known) return known;

  const style = STYLE[room.kind];
  const { col, row, w, h } = room.rect;
  const shown = shownLevel(lightAt(level, col, row));
  let plan: RoomLight;
  if (room.kind === 'exterior') plan = { fill: scale([1, 1, 1], shown), lamps: [] };
  else if (style.fitting === 'none') {
    // No lamps of its own (the boiler room): mostly fill; what glows there adds the rest.
    plan = { fill: scale(FILL_TINT, (shown * 0.8) / brightness(FILL_TINT)), lamps: [] };
  } else {
    const nx = Math.max(1, Math.round(w / style.spacing));
    const ny = Math.max(1, Math.round(h / style.spacing));
    const sx = w / nx;
    const sy = h / ny;
    const radius = Math.max(2, Math.min(4.2, style.spread * Math.max(sx, sy)));
    const spots: { x: number; y: number }[] = [];
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) spots.push({ x: col + (i + 0.5) * sx, y: row + (j + 0.5) * sy });

    // Measure the pattern the pools make over the floor: its average and its brightest spot.
    let sum = 0;
    let max = 0;
    let n = 0;
    for (let y = row + 0.25; y < row + h; y += 0.5) {
      for (let x = col + 0.25; x < col + w; x += 0.5) {
        let here = 0;
        for (const s of spots) here += poolFalloff(Math.hypot(x - s.x, y - s.y), radius);
        sum += here;
        max = Math.max(max, here);
        n++;
      }
    }
    const mean = sum / n;
    // Give the pools their share of the room's light, short of burning out under a lamp; the
    // fill makes up whatever they can't.
    const limit = Math.max(MAX_PEAK * shown, BRIGHT_SPOT);
    const pool = Math.min(
      (shown * style.pooled) / mean,
      (limit - shown) / Math.max(1e-6, max - mean),
    );
    plan = {
      fill: scale(FILL_TINT, (shown - pool * mean) / brightness(FILL_TINT)),
      lamps: spots.map((s) => ({
        ...s,
        color: scale(style.tint, pool / brightness(style.tint)),
        radius,
        roomId: room.id,
        fitting: style.fitting as Lamp['fitting'],
      })),
    };
  }
  rooms.set(room.id, plan);
  return plan;
}

/** The even part of a room's light. */
export const roomFill = (level: LevelDef, room: RoomDef): RGB => roomLight(level, room).fill;

/** Fill for any tile: its room's, or for a doorway between rooms the average of its sides. */
export function tileFill(level: LevelDef, col: number, row: number): RGB {
  const room = roomAt(level, col, row);
  if (room) return roomFill(level, room);
  const sum = [0, 0, 0];
  let n = 0;
  for (const [dc, dr] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const) {
    const neighbour = roomAt(level, col + dc, row + dr);
    if (!neighbour || tileAt(level, col + dc, row + dr) === 'wall') continue;
    const fill = roomFill(level, neighbour);
    for (let i = 0; i < 3; i++) sum[i]! += fill[i]!;
    n++;
  }
  if (n === 0) return scale(FILL_TINT, shownLevel(lightAt(level, col, row)) * 0.6);
  return [sum[0]! / n, sum[1]! / n, sum[2]! / n];
}

/** Ceiling lamps: an even grid in every lit room, brighter where core says the room is. */
export const lampLayout = (level: LevelDef): Lamp[] =>
  level.rooms.flatMap((room) => roomLight(level, room).lamps);

/** A rectangle of ceiling or floor, in tiles. */
export interface PlanRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The ceiling's grid: two panels to a tile. */
const CEILING_GRID = 0.5;
/** A fluorescent panel fills two of the ceiling's squares. */
const PANEL = { long: 1, short: 0.5 };
/** Half the width of a bare bulb, as far as its reflection goes. */
const BULB = 0.09;

/**
 * The lit face of a lamp's fitting. A panel takes the place of two ceiling panels, so it sits in
 * the ceiling's grid (up to a quarter of a tile from where its pool is centred): across a
 * hallway, where a row of them reads as rungs of light, and down the length of any other room.
 */
export function fittingRect(lamp: Lamp, room: RoomDef): PlanRect {
  if (lamp.fitting === 'bulb')
    return { x0: lamp.x - BULB, y0: lamp.y - BULB, x1: lamp.x + BULB, y1: lamp.y + BULB };
  const lengthways = room.rect.w >= room.rect.h;
  const alongX = room.kind === 'hallway' ? !lengthways : lengthways;
  const w = alongX ? PANEL.long : PANEL.short;
  const h = alongX ? PANEL.short : PANEL.long;
  const snap = (v: number) => Math.round(v / CEILING_GRID) * CEILING_GRID;
  const x0 = snap(lamp.x - w / 2);
  const y0 = snap(lamp.y - h / 2);
  return { x0, y0, x1: x0 + w, y1: y0 + h };
}

/** The brightest a fitting is drawn, as a multiple of white (see `fittingGlow`). */
export const FITTING_PEAK = 8;

/**
 * How brightly a fitting itself shines: brighter than white, so it blooms, and brighter still
 * in a brighter room. Bare bulbs are small and fierce.
 */
export function fittingGlow(lamp: Lamp, light: number): RGB {
  const peak = Math.max(...lamp.color, 1e-6);
  const level = Math.min(FITTING_PEAK, (2.2 + light * 4.4) * (lamp.fitting === 'bulb' ? 1.25 : 1));
  return scale(lamp.color, level / peak);
}

/** A picture laid over the floor plan, a whole number of texels to the tile. */
export interface PlanImage {
  width: number;
  height: number;
  /** Bytes per texel. */
  channels: number;
  /** Row 0 at the north edge of the map. */
  data: Uint8Array;
}

/**
 * The ceiling as a polished floor sees it: black, with every fitting drawn where it hangs, as
 * bright as its glow is a share of `FITTING_PEAK`. The floor looks its own reflection up in
 * this, which is how a phone that can't afford to draw the room twice still gets its lights in
 * the lino.
 */
export function ceilingGlow(level: LevelDef, lamps: readonly Lamp[], res: number): PlanImage {
  const width = level.cols * res;
  const height = level.rows * res;
  const data = new Uint8Array(width * height);
  const rooms = new Map(level.rooms.map((r) => [r.id, r]));
  for (const lamp of lamps) {
    const room = rooms.get(lamp.roomId);
    if (!room) continue;
    const rect = fittingRect(lamp, room);
    const glow = Math.max(...fittingGlow(lamp, lightAt(level, room.rect.col, room.rect.row)));
    const px0 = Math.max(0, Math.floor(rect.x0 * res));
    const px1 = Math.min(width, Math.ceil(rect.x1 * res));
    const py0 = Math.max(0, Math.floor(rect.y0 * res));
    const py1 = Math.min(height, Math.ceil(rect.y1 * res));
    for (let py = py0; py < py1; py++) {
      // How much of this texel the fitting covers, so its edges stay put whatever the size.
      const coverY = Math.min(py + 1, rect.y1 * res) - Math.max(py, rect.y0 * res);
      for (let px = px0; px < px1; px++) {
        const coverX = Math.min(px + 1, rect.x1 * res) - Math.max(px, rect.x0 * res);
        const cover = Math.max(0, coverX) * Math.max(0, coverY);
        const i = py * width + px;
        data[i] = Math.min(255, Math.round(data[i]! + (glow / FITTING_PEAK) * cover * 255));
      }
    }
  }
  return { width, height, channels: 1, data };
}

/**
 * For every tile, the room it's in as that room's rectangle (west, north, east and south edges,
 * a byte each; all zero for a tile in no room). A reflection only shows a lamp it has a clear
 * line to, and inside one room, or from one into the next where they meet with no wall between,
 * the line is always clear.
 */
export function roomRects(level: LevelDef): PlanImage {
  const data = new Uint8Array(level.cols * level.rows * 4);
  for (let row = 0; row < level.rows; row++) {
    for (let col = 0; col < level.cols; col++) {
      if (tileAt(level, col, row) === 'wall') continue;
      const rect = roomAt(level, col, row)?.rect;
      if (!rect) continue;
      data.set(
        [rect.col, rect.row, rect.col + rect.w, rect.row + rect.h].map((v) => Math.min(255, v)),
        (row * level.cols + col) * 4,
      );
    }
  }
  return { width: level.cols, height: level.rows, channels: 4, data };
}

/** Light from things that glow: boiler fires, desk lamps, server racks, the trophy case. */
export function glowSources(level: LevelDef): LightSource[] {
  const out: LightSource[] = [];
  for (const item of [...level.props, ...level.fixtures]) {
    const glow = GLOWING[item.defId];
    if (glow) out.push({ x: item.tile.col + 0.5, y: item.tile.row + 0.5, ...glow });
  }
  return out;
}

/**
 * Light spilling through open doorways from the brighter side into the darker one. `isOpen`
 * says whether a door tile can be seen through right now (a locked door lets nothing by).
 */
export function doorSpill(
  level: LevelDef,
  isOpen: (col: number, row: number) => boolean,
): LightSource[] {
  const out: LightSource[] = [];
  const side = (col: number, row: number) => {
    if (tileAt(level, col, row) === 'wall') return null;
    const room = roomAt(level, col, row);
    return room ? { room, shown: shownLevel(lightAt(level, col, row)) } : null;
  };
  for (const door of level.doors) {
    const { col, row } = door.tile;
    if (!isOpen(col, row)) continue;
    for (const [dc, dr] of [
      [1, 0],
      [0, 1],
    ] as const) {
      const a = side(col - dc, row - dr);
      const b = side(col + dc, row + dr);
      if (!a || !b) continue;
      const difference = Math.abs(a.shown - b.shown);
      if (difference < 0.08) continue;
      // From the bright side's edge of the doorway, fanning into the dark side.
      const toDark = a.shown > b.shown ? 1 : -1;
      const bright = a.shown > b.shown ? a : b;
      out.push({
        x: col + 0.5 - dc * toDark * 0.45,
        y: row + 0.5 - dr * toDark * 0.45,
        color: scale(STYLE[bright.room.kind].tint, difference * 0.85),
        radius: 4.2,
        cone: { facing: Math.atan2(dr * toDark, dc * toDark), fov: (150 * Math.PI) / 180 },
      });
    }
  }
  return out;
}
