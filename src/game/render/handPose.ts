/**
 * Where the worker's hands are in first person, and what they're doing. Pure math (no
 * Three.js) so it can be unit-tested; `hands.ts` turns the result into the arms you see.
 *
 * Positions are given on the screen rather than in the world, so the hands sit in the same
 * place whatever shape the screen is: 0 is the centre, 1 the right or top edge, -1 the left or
 * bottom. Distances that should look the same in both directions are in "screen units", where
 * 1 is half the screen's height.
 */

/** A point on the screen: 0 the centre, ±1 an edge (x to the right, y up). */
export interface ScreenSpot {
  x: number;
  y: number;
}

/** One arm, as `hands.ts` needs it. */
export interface ArmPose extends ScreenSpot {
  /** How much further out than at rest the hand is, as a fraction of its resting distance. */
  reach: number;
  /** The forearm: tipped up, and turned toward the middle of the view. Radians. */
  pitch: number;
  yaw: number;
  /** The wrist, turned about the forearm (positive rolls the top of the hand to the right). */
  twist: number;
}

/** A job the hands can be doing (the kinds of thing you interact with). */
export type HandJob = 'fixture' | 'door' | 'van' | 'coworker';

/** Something the hands do once, then go back to what they were doing. */
export type HandAct = 'drink' | 'throw' | 'snip' | 'caught' | 'grab';

/** How long each act lasts, seconds. */
export const ACT_SECONDS: Record<HandAct, number> = {
  drink: 1.1,
  throw: 0.6,
  snip: 0.7,
  caught: 1.9,
  grab: 0.4,
};

export interface HandsInput {
  /** Width over height of the view. */
  aspect: number;
  /** The stride: where it is in its cycle, and how hard (0 standing, 1 walking, 2 sprinting). */
  phase: number;
  amount: number;
  /** How much the hands are on each job, 0..1 (eased by the caller as jobs start and stop). */
  jobs: Record<HandJob, number>;
  /** How far along the current job is, 0..1. */
  progress: number;
  /** 0..1: a sack of scrap is in the left hand. */
  carry: number;
  /** A one-off in progress, and how far through it is (0..1). */
  act: { id: HandAct; t: number } | null;
  time: number;
}

export interface HandsPose {
  right: ArmPose;
  left: ArmPose;
  /** 0 (open) to 1 (shut): the bolt cutters' jaws. */
  jaws: number;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * Which way each forearm points at rest: up from below the view (`pitch`) and in toward the
 * middle of it (`yaw`), radians.
 */
export const ARM_REST = {
  right: { pitch: 0.6, yaw: 0.3 },
  left: { pitch: 0.55, yaw: 0.42 },
} as const;
/**
 * The free hand rests a little further out than the one with the wrench in it: reaching for
 * the work, where the other holds its tool close.
 */
const FREE_REACH = 0.17;
/**
 * As far out as a hand ever goes. Any further and it could be through the wall you're standing
 * against (see `SCALE` in hands.ts).
 */
const REACH_LIMIT = 0.44;
const smooth = (t: number) => {
  const u = clamp01(t);
  return u * u * (3 - 2 * u);
};

/**
 * Where the gloves rest for a screen shape. A wide screen keeps them low, either side of the
 * view. A phone held upright has its thumb controls along the bottom, so there they ride
 * higher and nearer the middle, in the clear above the stick and the buttons.
 */
export function handRest(aspect: number): { right: ScreenSpot; left: ScreenSpot } {
  // 0 on a wide screen, 1 on an upright one.
  const tall = smooth((1.3 - aspect) / 0.55);
  return {
    right: { x: lerp(0.52, 0.56, tall), y: lerp(-0.77, -0.6, tall) },
    left: { x: lerp(-0.476, -0.62, tall), y: lerp(-0.848, -0.7, tall) },
  };
}

/**
 * One pull of a wrench per unit of `t`, 0..1: a quick heave, then a slower swing back to take
 * another bite.
 */
export function ratchet(t: number) {
  const u = t - Math.floor(t);
  return u < 0.3 ? smooth(u / 0.3) : 1 - smooth((u - 0.3) / 0.7);
}

/** Up, hold, and back down again over an act: 0 at both ends, 1 through the middle. */
const hold = (t: number, up: number, down: number) =>
  smooth(t / up) * (1 - smooth((t - down) / (1 - down)));

/**
 * The whole pose for this frame: at rest, swinging with the stride, on a job, or in the middle
 * of a one-off.
 */
export function handsPose(input: HandsInput): HandsPose {
  const { aspect, time, jobs } = input;
  const rest = handRest(aspect);
  /** Sideways screen units as a fraction of the half-width. */
  const across = (units: number) => units / aspect;

  const busy = clamp01(jobs.fixture + jobs.door + jobs.van + jobs.coworker);
  const acting = input.act ? hold(input.act.t, 0.15, 0.8) : 0;
  // Hands that are doing something don't swing.
  const stride = input.amount * (1 - busy) * (1 - acting);
  const s = Math.sin(input.phase);
  const c = Math.cos(input.phase);
  // They dip as each foot lands, drift from side to side once a stride, and pump when you run.
  const dip = -Math.abs(s) * 0.022 * stride;
  const drift = c * 0.012 * stride;
  const pump = s * (0.05 + 0.03 * Math.min(1, Math.max(0, input.amount - 1))) * stride;
  const breath = Math.sin(time * 1.6) * 0.006;
  const fidget = Math.sin(time * 0.63) * 0.004;

  const right: ArmPose = {
    x: rest.right.x + across(drift + fidget),
    y: rest.right.y + dip + breath,
    reach: 0,
    pitch: ARM_REST.right.pitch + pump,
    yaw: ARM_REST.right.yaw,
    twist: 0,
  };
  const left: ArmPose = {
    x: rest.left.x + across(drift - fidget),
    y: rest.left.y + dip - breath,
    reach: FREE_REACH,
    pitch: ARM_REST.left.pitch - pump,
    yaw: ARM_REST.left.yaw,
    twist: 0,
  };
  let jaws = 0;

  // A sack of scrap: held up where you (and anyone else) can see it, swinging as you walk.
  if (input.carry > 0) {
    left.y = lerp(left.y, Math.max(rest.left.y, -0.74) + dip, input.carry);
    left.pitch += 0.12 * input.carry;
    left.twist += s * 0.1 * stride * input.carry;
  }

  // Scrapping: the wrench comes up and cranks; the free hand steadies the work.
  const f = jobs.fixture;
  if (f > 0) {
    const pull = ratchet(time * 1.5);
    right.x -= across(0.12) * f;
    right.y += (0.2 + 0.04 * pull) * f;
    right.reach += 0.08 * f;
    right.pitch += (0.08 + 0.1 * pull) * f;
    right.yaw += 0.12 * f;
    right.twist += (0.5 - 1.05 * pull) * f;
    left.x += across(0.14) * f;
    left.y += (0.24 - 0.02 * pull) * f;
    left.reach += 0.1 * f;
    left.pitch += 0.22 * f;
    left.yaw += 0.2 * f;
    left.twist += Math.sin(time * 17) * 0.04 * f;
  }

  // A lock: the key goes out at arm's length, is worried about in it, and turns at the end.
  const d = jobs.door;
  if (d > 0) {
    const worry = Math.sin(time * 13) * 0.5 + Math.sin(time * 7.3) * 0.5;
    const gives = smooth((input.progress - 0.82) / 0.18);
    right.x -= across(0.16) * d;
    right.y += 0.3 * d;
    right.reach += 0.14 * d;
    right.pitch -= 0.04 * d;
    right.yaw += 0.1 * d;
    right.twist += (worry * 0.14 - gives * 1.25) * d;
    left.x += across(0.06) * d;
    left.y += 0.1 * d;
    left.pitch += 0.12 * d;
  }

  // The van: heave the sack up and in, a load at a time.
  const v = jobs.van;
  if (v > 0) {
    const heave = smooth(0.5 - 0.5 * Math.cos(time * 5.5));
    for (const arm of [right, left]) {
      arm.y += (0.16 + 0.1 * heave) * v;
      arm.reach += (0.05 + 0.1 * heave) * v;
      arm.pitch += (0.14 + 0.16 * heave) * v;
    }
    right.x -= across(0.08) * v;
    left.x += across(0.12) * v;
  }

  // A sleeping coworker: reach out and pat them on the shoulder.
  const w = jobs.coworker;
  if (w > 0) {
    const pat = Math.abs(Math.sin(time * 6));
    left.x += across(0.2) * w;
    left.y += (0.32 - 0.06 * pat) * w;
    left.reach += (0.12 + 0.05 * pat) * w;
    left.pitch += (0.1 - 0.2 * pat) * w;
    left.yaw += 0.14 * w;
  }

  const act = input.act;
  if (act) {
    const t = clamp01(act.t);
    switch (act.id) {
      case 'drink': {
        // Up to your mouth, tipped back, and down again.
        const up = hold(t, 0.28, 0.72);
        left.x = lerp(left.x, -0.2, up);
        left.y = lerp(left.y, -0.4, up);
        left.reach -= 0.3 * up;
        left.pitch += 0.75 * up;
        left.yaw += 0.25 * up;
        left.twist -= 0.25 * up;
        break;
      }
      case 'throw': {
        // Wind up low, then fling it out ahead.
        const wind = hold(t, 0.3, 0.4);
        const fling = smooth((t - 0.35) / 0.2) * (1 - smooth((t - 0.65) / 0.35));
        left.x += across(0.16 * fling - 0.04 * wind);
        left.y += 0.4 * fling - 0.07 * wind;
        left.reach += 0.26 * fling - 0.16 * wind;
        left.pitch += 0.55 * fling - 0.3 * wind;
        break;
      }
      case 'snip': {
        // Out to the lock, a hard squeeze, and back.
        const out = hold(t, 0.3, 0.75);
        right.x -= across(0.16) * out;
        right.y += 0.28 * out;
        right.reach += 0.16 * out;
        right.pitch -= 0.06 * out;
        jaws = smooth((t - 0.35) / 0.12);
        break;
      }
      case 'caught': {
        // Hands where he can see them.
        const up = hold(t, 0.12, 0.8);
        const shake = Math.sin(time * 31) * 0.008 * up;
        right.x = lerp(right.x, Math.min(0.64, rest.right.x + 0.12), up);
        left.x = lerp(left.x, Math.max(-0.64, rest.left.x - 0.08), up);
        right.y = lerp(right.y, rest.right.y + 0.42, up) + shake;
        left.y = lerp(left.y, rest.right.y + 0.4, up) - shake;
        for (const arm of [right, left]) {
          arm.pitch += 0.9 * up;
          arm.yaw *= 1 - 0.8 * up;
          arm.reach -= 0.08 * up;
        }
        break;
      }
      case 'grab': {
        // The pull that brings a piece away.
        const yank = Math.sin(Math.PI * t);
        right.reach -= 0.16 * yank;
        right.y -= 0.07 * yank;
        right.twist -= 0.3 * yank;
        left.reach -= 0.1 * yank;
        left.y -= 0.04 * yank;
        break;
      }
    }
  }

  for (const arm of [right, left]) arm.reach = Math.min(arm.reach, REACH_LIMIT);
  return { right, left, jaws };
}
