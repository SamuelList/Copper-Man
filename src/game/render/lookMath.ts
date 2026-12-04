/**
 * Math for the first-person view. Pure (no Three.js) so it can be unit-tested.
 *
 * Headings are map angles like the simulation's `facing`: radians, 0 = east, growing clockwise
 * as seen on the map (y points down), so turning right adds to the heading.
 */

export interface Look {
  /** Heading, radians, wrapped to (-PI, PI]. */
  yaw: number;
  /** Radians above (+) or below (-) level. */
  pitch: number;
}

/** How far up or down you can look. */
export const MAX_PITCH = (80 * Math.PI) / 180;

/**
 * Where your eyes rest when nothing has them: below level, the way people walk, so the floor
 * ahead and the trail on it take up more of the view than the ceiling does. A view taller than
 * it is wide (`aspect` is its width over its height) shows far more above and below for the same
 * view across, so on a phone held upright they rest lower still.
 */
export function restPitch(aspect: number): number {
  const upright = Math.max(0, Math.min(1, (1.4 - aspect) / 0.8));
  return (-(13 + 6 * upright) * Math.PI) / 180;
}

/** Height of the worker's eyes, tiles. */
export const EYE_HEIGHT = 0.92;

const wrap = (a: number) => {
  const r = (a + Math.PI) % (Math.PI * 2);
  return (r < 0 ? r + Math.PI * 2 : r) - Math.PI;
};

/** Turn by `dx` radians to the right and `dy` radians up. */
export function applyLook(look: Look, dx: number, dy: number): Look {
  return {
    yaw: wrap(look.yaw + dx),
    pitch: Math.max(-MAX_PITCH, Math.min(MAX_PITCH, look.pitch + dy)),
  };
}

/**
 * Ground-plane directions for movement input: "up" on the stick or W walks the way you face,
 * "right" strafes to your right.
 */
export function lookBasis(yaw: number) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { screenUp: { x: c, y: s }, screenRight: { x: -s, y: c } };
}

/**
 * Which way something lies from where you're looking: 0 straight ahead, positive to your
 * right, PI (or -PI) directly behind. Positions are map coordinates.
 */
export function bearingTo(
  eye: { x: number; y: number },
  yaw: number,
  target: { x: number; y: number },
) {
  return wrap(Math.atan2(target.y - eye.y, target.x - eye.x) - yaw);
}

/** Looking at something closer than this (tiles), the head doesn't tip any further. */
const NEAREST_LOOK = 0.55;
/** How far down the eyes will follow something at their feet. */
const DEEPEST_LOOK = (38 * Math.PI) / 180;

/**
 * The look that faces a point `height` tiles off the floor. Positions are on the map, in
 * tiles. Standing right on top of the point keeps the heading given as `yaw`.
 */
export function lookToward(
  eye: { x: number; y: number },
  target: { x: number; y: number },
  height: number,
  yaw = 0,
): Look {
  const dx = target.x - eye.x;
  const dy = target.y - eye.y;
  const away = Math.hypot(dx, dy);
  const pitch = Math.atan2(height - EYE_HEIGHT, Math.max(away, NEAREST_LOOK));
  return {
    yaw: away > 1e-4 ? Math.atan2(dy, dx) : yaw,
    pitch: Math.max(-DEEPEST_LOOK, Math.min(MAX_PITCH, pitch)),
  };
}

/** Part of the way from one look to another (`amount` 0..1), turning the short way round. */
export function easeLook(from: Look, to: Look, amount: number): Look {
  const k = Math.max(0, Math.min(1, amount));
  return {
    yaw: wrap(from.yaw + wrap(to.yaw - from.yaw) * k),
    pitch: from.pitch + (to.pitch - from.pitch) * k,
  };
}

const HORIZONTAL_FOV = (96 * Math.PI) / 180;
/** The least and most the view takes in from top to bottom, degrees. */
const MIN_VERTICAL_FOV = 58;
const MAX_VERTICAL_FOV = 96;

/**
 * Vertical field of view, degrees, for a screen shape: a comfortable width on a monitor,
 * without the fisheye on an ultra-wide phone. A phone held upright gets as much from top to
 * bottom as a monitor gets from side to side, which still leaves it about 60 degrees across:
 * enough to see both walls of a corridor, where less felt like looking down a tube.
 */
export function verticalFov(aspect: number) {
  const fov = (2 * Math.atan(Math.tan(HORIZONTAL_FOV / 2) / aspect) * 180) / Math.PI;
  return Math.max(MIN_VERTICAL_FOV, Math.min(MAX_VERTICAL_FOV, fov));
}

/** How much the view takes in from side to side, degrees, given what it takes in top to bottom. */
export function horizontalFov(aspect: number, vertical: number) {
  return (2 * Math.atan(Math.tan((vertical * Math.PI) / 360) * aspect) * 180) / Math.PI;
}

export interface HeadBob {
  /** Sideways sway, tiles (+ is to the right). */
  x: number;
  /** Up and down, tiles. */
  y: number;
  /** Lean into the sway, radians. */
  roll: number;
}

/**
 * Where the head is in its stride. `phase` is the gait cycle (two steps per turn, as in
 * gait.ts); the head dips once per step and sways once per cycle. `amount` runs 0 (standing) to
 * 1 (walking) to 2 (sprinting).
 */
export function headBob(phase: number, amount: number): HeadBob {
  const lift = 0.013 * amount;
  return {
    x: Math.cos(phase) * lift * 0.6,
    y: -Math.abs(Math.sin(phase)) * lift * 1.6 + lift * 0.8,
    roll: Math.cos(phase) * 0.004 * amount,
  };
}
