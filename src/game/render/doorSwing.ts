/**
 * How a door moves on its hinges once it's unlocked: shoved open, it swings, knocks against
 * its stop, rebounds a little and settles there. Pure math, so it can be unit-tested.
 */
export interface Swing {
  /** 0 shut .. 1 back against its stop. */
  at: number;
  /** Per second. */
  speed: number;
}

/** How far round a leaf goes from shut to its stop, radians. */
export const SWING_ANGLE = Math.PI * 0.55;

/** How hard the door is pushed toward where it's going, and what slows it. */
const PUSH = 60;
const DRAG = 6.5;
/** The push carries on a little past the stop, which is what holds the door against it. */
const PAST = 0.08;
/** How much of its speed the door keeps when it bounces off the stop or the frame. */
const BOUNCE = 0.45;
/** Slower than this against a stop, it just rests there. */
const REST = 0.06;
/** The swing is worked out in steps no longer than this, so a slow frame can't fling it. */
const STEP = 1 / 120;

/** Move a door on by `dt` seconds toward open or shut. */
export function swing(door: Swing, open: boolean, dt: number): void {
  const aim = open ? 1 + PAST : -PAST;
  for (let left = Math.min(dt, 0.25); left > 1e-9; left -= STEP) {
    const h = Math.min(left, STEP);
    door.speed += ((aim - door.at) * PUSH - door.speed * DRAG) * h;
    door.at += door.speed * h;
    if (door.at > 1 || door.at < 0) {
      door.at = door.at > 1 ? 1 : 0;
      door.speed = Math.abs(door.speed) > REST ? -door.speed * BOUNCE : 0;
    }
  }
}

/**
 * Which way a door should open so that it swings away from whoever is opening it: 1 toward
 * the door's own +Z, -1 the other way. `turned` is how the door is turned about the vertical;
 * the rest are world positions on the floor.
 */
export function swingsAwayFrom(
  turned: number,
  doorX: number,
  doorZ: number,
  x: number,
  z: number,
): 1 | -1 {
  const onFront = (x - doorX) * Math.sin(turned) + (z - doorZ) * Math.cos(turned);
  return onFront > 0 ? -1 : 1;
}
