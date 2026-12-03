import type { TileRect } from '@core/level/types';
import { GROUND, type FloorPlan, type PlanRoom } from '@core/systems/floorPlan';

/** The least a tile may be across (CSS px) for a map to be worth showing whole. */
export const MIN_TILE = 5.5;
/** The most: a corner of the car park, early on, needn't fill the screen. */
export const MAX_TILE = 18;
/** When it can't be shown whole, you scroll about it, and a tile is at most this big. */
export const ZOOMED_TILE = 11;
/** Text on the map is never smaller than this (CSS px). */
const LABEL_PX = 11;

const COLOR = {
  wall: '#5b6576',
  room: '#262d39',
  hall: '#323b4a',
  outdoors: '#1f3024',
  // The room you're standing in is a shade lighter.
  roomHere: '#374152',
  hallHere: '#434e61',
  outdoorsHere: '#2b4332',
  door: '#aeb8c6',
  locked: '#ffb74d',
  security: '#ef5350',
  scrap: '#f0a04b',
  spent: '#6f7887',
  van: '#43a551',
  coworker: '#b39ddb',
  route: '#f0a04b',
  sell: '#66bb6a',
  label: 'rgb(238 240 243 / 0.74)',
  labelHere: '#ffffff',
  ink: '#0c0d10',
} as const;

/**
 * The part of the plan there's anything on, with a little room around it (tiles): what the map
 * shows. Early in a career that's a corner of the school, drawn large; it grows as you explore.
 */
export function seenBounds(plan: FloorPlan, margin = 2): TileRect {
  let c0 = Infinity;
  let r0 = Infinity;
  let c1 = -Infinity;
  let r1 = -Infinity;
  for (let row = 0; row < plan.rows; row++) {
    for (let col = 0; col < plan.cols; col++) {
      if (plan.ground[row * plan.cols + col] === GROUND.unseen) continue;
      c0 = Math.min(c0, col);
      r0 = Math.min(r0, row);
      c1 = Math.max(c1, col);
      r1 = Math.max(r1, row);
    }
  }
  if (c1 < c0) return { col: 0, row: 0, w: plan.cols, h: plan.rows };
  const col = Math.max(0, c0 - margin);
  const row = Math.max(0, r0 - margin);
  return {
    col,
    row,
    w: Math.min(plan.cols, c1 + 1 + margin) - col,
    h: Math.min(plan.rows, r1 + 1 + margin) - row,
  };
}

/**
 * How big to draw a tile (CSS px) for a map of `cols` by `rows` in a window of this size: all
 * of it if that leaves it readable, and otherwise big enough to read, filling the window's
 * longer side, with the rest a scroll away.
 */
export function tileSize(cols: number, rows: number, width: number, height: number): number {
  const whole = Math.min(width / cols, height / rows);
  if (whole >= MIN_TILE) return Math.min(MAX_TILE, whole);
  const filling = Math.max(width / cols, height / rows);
  return Math.min(ZOOMED_TILE, Math.max(MIN_TILE, filling));
}

const within = (r: TileRect, col: number, row: number) =>
  col >= r.col && row >= r.row && col < r.col + r.w && row < r.row + r.h;

/** The room drawn at a point of the plan (in tiles), if the worker has seen that spot. */
export function roomAtPoint(plan: FloorPlan, x: number, y: number): PlanRoom | null {
  const col = Math.floor(x);
  const row = Math.floor(y);
  if (col < 0 || row < 0 || col >= plan.cols || row >= plan.rows) return null;
  if (plan.ground[row * plan.cols + col] === GROUND.unseen) return null;
  return plan.rooms.find((room) => within(room.rect, col, row)) ?? null;
}

/** A name as one line, and (if it has a space to break at) as two of about the same length. */
export function wrapName(name: string): string[][] {
  const words = name.split(' ');
  if (words.length < 2) return [[name]];
  const first = (count: number) => words.slice(0, count).join(' ').length;
  let best = 1;
  for (let i = 2; i < words.length; i++) {
    if (Math.abs(first(i) - name.length / 2) < Math.abs(first(best) - name.length / 2)) best = i;
  }
  return [[name], [words.slice(0, best).join(' '), words.slice(best).join(' ')]];
}

export interface Label {
  lines: string[];
  /** Turned to read up the page (for a room taller than it's wide). */
  upright: boolean;
  /** How much room it takes on the page, turned or not. */
  width: number;
  height: number;
}

/**
 * How a room's name fits in a box `width` by `height`: on one line, on two, or turned on its
 * side, whichever comes first. Null if it doesn't fit at all (it's left off: tapping the room
 * still names it).
 */
export function fitLabel(
  name: string,
  width: number,
  height: number,
  lineHeight: number,
  measure: (text: string) => number,
): Label | null {
  const ways = wrapName(name);
  for (const upright of [false, true]) {
    const [across, down] = upright ? [height, width] : [width, height];
    for (const lines of ways) {
      const long = Math.max(...lines.map(measure));
      const deep = lines.length * lineHeight;
      if (long > across || deep > down) continue;
      return upright
        ? { lines, upright, width: deep, height: long }
        : { lines, upright, width: long, height: deep };
    }
  }
  return null;
}

/** A box on the page: its middle and its size. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const overlaps = (a: Box, b: Box) =>
  Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.y - b.y) * 2 < a.h + b.h;

/** Places to try along a room's length, the middle first. */
const ALONG = [0.5, 0.28, 0.72, 0.1, 0.9] as const;

/**
 * Where in a room (`inside`) to put a label of this size so that it covers none of `keepClear`
 * (the worker's marker, the van): the middle if it can, or else further along the room. If
 * nowhere is clear it goes in the middle after all.
 */
export function placeLabel(
  inside: Box,
  width: number,
  height: number,
  keepClear: readonly Box[],
): { x: number; y: number } {
  const wide = inside.w - width >= inside.h - height;
  for (const f of ALONG) {
    const x = wide ? inside.x + (f - 0.5) * (inside.w - width) : inside.x;
    const y = wide ? inside.y : inside.y + (f - 0.5) * (inside.h - height);
    const box = { x, y, w: width, h: height };
    if (!keepClear.some((other) => overlaps(box, other))) return { x, y };
  }
  return { x: inside.x, y: inside.y };
}

export interface PlanLook {
  /** Device pixels per CSS pixel. */
  dpr: number;
  /** The page's font family. */
  font: string;
  /** Draw the guide's suggestion and the way to it. */
  guide: boolean;
}

type Ctx = CanvasRenderingContext2D;

/**
 * Draw the part of the plan inside `crop` onto a canvas, at `t` device pixels per tile (a whole
 * number, so tiles meet without seams). The canvas is `crop.w * t` by `crop.h * t`.
 */
export function drawPlan(ctx: Ctx, plan: FloorPlan, crop: TileRect, t: number, look: PlanLook) {
  const { cols } = plan;
  const { dpr } = look;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, crop.w * t, crop.h * t);
  // From here on, everything is placed as on the whole plan.
  ctx.translate(-crop.col * t, -crop.row * t);
  const here = plan.rooms.find((r) => r.here)?.rect;

  for (let row = crop.row; row < crop.row + crop.h; row++) {
    for (let col = crop.col; col < crop.col + crop.w; col++) {
      const ground = plan.ground[row * cols + col];
      if (ground === GROUND.unseen) continue;
      const lit = ground !== GROUND.wall && !!here && within(here, col, row);
      ctx.fillStyle =
        ground === GROUND.wall
          ? COLOR.wall
          : ground === GROUND.hall
            ? lit
              ? COLOR.hallHere
              : COLOR.hall
            : ground === GROUND.outdoors
              ? lit
                ? COLOR.outdoorsHere
                : COLOR.outdoors
              : lit
                ? COLOR.roomHere
                : COLOR.room;
      ctx.fillRect(col * t, row * t, t, t);
    }
  }

  /** What a room's name shouldn't be written across. */
  const keepClear: Box[] = [];

  if (plan.van) {
    const inset = t * 0.12;
    const box = [
      plan.van.col * t + inset,
      plan.van.row * t + inset,
      plan.van.w * t - inset * 2,
      plan.van.h * t - inset * 2,
    ] as const;
    ctx.fillStyle = COLOR.van;
    ctx.beginPath();
    // (Rounded where the browser can: older phones draw it square.)
    if (ctx.roundRect) ctx.roundRect(...box, t * 0.35);
    else ctx.rect(...box);
    ctx.fill();
    keepClear.push({
      x: (plan.van.col + plan.van.w / 2) * t,
      y: (plan.van.row + plan.van.h / 2) * t,
      w: plan.van.w * t,
      h: plan.van.h * t,
    });
  }

  for (const door of plan.doors) {
    // A closed leaf fills the doorway; one that's open is a sliver of it.
    const thick = door.locked ? 0.44 : 0.2;
    ctx.fillStyle = !door.locked ? COLOR.door : door.security ? COLOR.security : COLOR.locked;
    const x = door.col * t;
    const y = door.row * t;
    const off = ((1 - thick) / 2) * t;
    if (door.across) ctx.fillRect(x, y + off, t, thick * t);
    else ctx.fillRect(x + off, y, thick * t, t);
  }

  const line = Math.max(1, Math.round(dpr));
  const dot = Math.max(1.6 * dpr, t * 0.27);
  for (const f of plan.fixtures) {
    ctx.beginPath();
    if (f.state === 'ready') {
      ctx.arc(f.x * t, f.y * t, dot, 0, Math.PI * 2);
      ctx.fillStyle = COLOR.scrap;
      ctx.fill();
    } else {
      ctx.arc(f.x * t, f.y * t, dot - line / 2, 0, Math.PI * 2);
      ctx.lineWidth = line;
      ctx.strokeStyle = f.state === 'spent' ? COLOR.spent : COLOR.scrap;
      ctx.stroke();
    }
  }

  if (plan.coworker) {
    ctx.beginPath();
    ctx.arc(plan.coworker.x * t, plan.coworker.y * t, dot * 1.25, 0, Math.PI * 2);
    ctx.fillStyle = COLOR.coworker;
    ctx.fill();
  }

  if (look.guide && plan.goal) {
    const ring = Math.max(4 * dpr, t * 0.8);
    ctx.strokeStyle = plan.goal.kind === 'sell' ? COLOR.sell : COLOR.route;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (plan.route.length > 1) {
      ctx.lineWidth = Math.max(1.5 * dpr, t * 0.2);
      ctx.setLineDash([t * 0.45, t * 0.55]);
      ctx.beginPath();
      plan.route.forEach((p, i) =>
        i ? ctx.lineTo(p.x * t, p.y * t) : ctx.moveTo(p.x * t, p.y * t),
      );
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.lineWidth = Math.max(1.5 * dpr, t * 0.16);
    ctx.beginPath();
    ctx.arc(plan.goal.x * t, plan.goal.y * t, ring, 0, Math.PI * 2);
    ctx.stroke();
    keepClear.push({ x: plan.goal.x * t, y: plan.goal.y * t, w: ring * 2.4, h: ring * 2.4 });
  }

  const r = Math.max(5.5 * dpr, t * 0.9);
  keepClear.push({ x: plan.player.x * t, y: plan.player.y * t, w: r * 2.6, h: r * 2.6 });
  drawLabels(ctx, plan, t, look, keepClear);

  // The worker: an arrowhead pointing the way they face, on top of everything.
  ctx.save();
  ctx.translate(plan.player.x * t, plan.player.y * t);
  ctx.rotate(plan.player.facing);
  ctx.beginPath();
  ctx.moveTo(r, 0);
  ctx.lineTo(-r * 0.72, -r * 0.66);
  ctx.lineTo(-r * 0.32, 0);
  ctx.lineTo(-r * 0.72, r * 0.66);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.lineWidth = 2 * dpr;
  ctx.strokeStyle = COLOR.ink;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();
}

/** Names on the rooms they fit in, in the part that's been seen and clear of the markers. */
function drawLabels(
  ctx: Ctx,
  plan: FloorPlan,
  t: number,
  look: PlanLook,
  keepClear: readonly Box[],
) {
  const { dpr } = look;
  const size = Math.round(Math.min(15, Math.max(LABEL_PX, (t / dpr) * 1.05)) * dpr);
  const lineHeight = Math.round(size * 1.15);
  const pad = 3 * dpr;
  ctx.font = `600 ${size}px ${look.font}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3 * dpr;
  ctx.strokeStyle = 'rgb(12 13 16 / 0.8)';
  for (const room of plan.rooms) {
    const { seen } = room;
    const inside = {
      x: (seen.col + seen.w / 2) * t,
      y: (seen.row + seen.h / 2) * t,
      w: seen.w * t - pad * 2,
      h: seen.h * t - pad * 2,
    };
    const label = fitLabel(
      room.name,
      inside.w,
      inside.h,
      lineHeight,
      (text) => ctx.measureText(text).width,
    );
    if (!label) continue;
    const at = placeLabel(inside, label.width, label.height, keepClear);
    ctx.save();
    ctx.translate(at.x, at.y);
    if (label.upright) ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = room.here ? COLOR.labelHere : COLOR.label;
    label.lines.forEach((text, i) => {
      const y = (i - (label.lines.length - 1) / 2) * lineHeight;
      ctx.strokeText(text, 0, y);
      ctx.fillText(text, 0, y);
    });
    ctx.restore();
  }
}
