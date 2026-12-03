/**
 * Procedural body animation. Pure math (no Three.js) so it can be unit-tested.
 *
 * The walk cycle is driven by distance travelled rather than time, so the legs keep pace with
 * the ground. The hips ride on whichever leg is taking the weight (or, at a run, on the arc of
 * the stride between footfalls), and each foot then rolls from heel to toe against the floor:
 * nothing is ever drawn below it. Standing about, catching breath, something held, and what
 * the hands are busy with (an `Act`) layer on top.
 *
 * Angles are radians. Unless a field says otherwise they turn about the character's local Z
 * axis, and positive swings a limb forward. Lengths are in leg units (thigh + shin = 1).
 */

/** Something a character does with their hands or body. */
export type Act =
  /** Stripping a fixture. */
  | 'wrench'
  /** Working a lock. */
  | 'key'
  /** Lifting scrap into the van. */
  | 'heave'
  /** Shaking someone awake on the floor. */
  | 'rouse'
  | 'mop'
  /** Calling it in. */
  | 'radio'
  /** Caught you. */
  | 'point'
  /** Asleep on their feet. */
  | 'doze'
  /** Looking about for something. */
  | 'scan'
  /** Talking with their hands. */
  | 'lecture';

export const ACTS: readonly Act[] = [
  'wrench',
  'key',
  'heave',
  'rouse',
  'mop',
  'radio',
  'point',
  'doze',
  'scan',
  'lecture',
];

/** How one character carries themselves, next to another. */
export interface GaitStyle {
  /** How big they swing their arms (1 is an ordinary walk). */
  swing: number;
  /** How much spring there is in the step. */
  bounce: number;
  /** How much the hips roll from side to side. */
  sway: number;
  /** A standing stoop. */
  stoop: number;
  /** Something kept in the right hand: a phone up in front, a mop pushed ahead. */
  holds: 'phone' | 'mop' | null;
  /** Shifts their idle rhythm (0..1), so a room of people doesn't breathe in step. */
  seed: number;
}

export const PLAIN_GAIT: GaitStyle = {
  swing: 1,
  bounce: 1,
  sway: 1,
  stoop: 0,
  holds: null,
  seed: 0,
};

export interface GaitInput {
  /** Ground speed in tiles per second (measured from actual movement). */
  speed: number;
  /** Sprinting on purpose (anyone moving fast enough breaks into a jog regardless). */
  running: boolean;
  crouching: boolean;
  /** What their hands and body are busy with, if anything. */
  act: Act | null;
  /** Yaw change in radians per second (for leaning into turns). */
  turnRate: number;
  /**
   * How far round the head should turn to look at something (see `gaze`), or null when there
   * is nothing in particular to look at.
   */
  look: number | null;
  dt: number;
}

export interface Pose {
  /** Pelvis height above the floor. */
  pelvis: number;
  /** Pelvis shifted sideways over the standing leg (positive is to their right). */
  sway: number;
  /** Torso leaning forward. */
  lean: number;
  /** The hips banked about the direction of travel (positive drops the right side). */
  roll: number;
  /** The torso bent back the other way over the hips, which keeps the shoulders level. */
  side: number;
  /** The hips turned about the spine (positive brings the right hip forward). */
  hips: number;
  /** The shoulders turned over the hips (positive brings the right shoulder forward). */
  twist: number;
  hipL: number;
  hipR: number;
  kneeL: number;
  kneeR: number;
  /** Each foot against its shin: positive lifts the toe. */
  ankleL: number;
  ankleR: number;
  shoulderL: number;
  shoulderR: number;
  elbowL: number;
  elbowR: number;
  /** Each arm lifted out sideways from the body. */
  armOutL: number;
  armOutR: number;
  /** Each arm turned in across the body, to bring a reaching hand to the middle. */
  armInL: number;
  armInR: number;
  /** The head nodded back (positive) or down. */
  head: number;
  /** The head turned (positive is to their left). */
  headYaw: number;
  /** The head tipped toward a shoulder (positive is the right one). */
  headTilt: number;
  /** Chest breathing scale offset. */
  breathe: number;
  /** What's carried on the back, bouncing a beat behind the step: -1..1. */
  sack: number;
}

export interface GaitUpdate {
  /** The same object every time: read it before the next update. */
  pose: Pose;
  /** Feet that hit the ground this frame: 0 = left, 1 = right. */
  strikes: number[];
  /** How much of a sprint the current motion is, 0..1 (for dust etc.). */
  run: number;
}

const TAU = Math.PI * 2;
const approach = (from: number, to: number, rate: number, dt: number) =>
  from + (to - from) * (1 - Math.exp(-rate * dt));
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (lo: number, hi: number, v: number) => {
  const t = clamp((v - lo) / (hi - lo), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * Nobody walks at the speeds this game moves people about: past `JOG_FROM` tiles a second the
 * walk turns part of the way into a run (this share of it at `JOG_FULL`), sprinting or not.
 */
const JOG_FROM = 2.4;
const JOG_FULL = 4.6;
const JOG_SHARE = 0.55;

/**
 * Tiles covered per full cycle (two steps). Longer strides at speed, like a real gait, and
 * longer again once the stride has air in it.
 */
export const cycleLength = (speed: number) =>
  1.3 + speed * 0.25 + Math.max(0, speed - JOG_FROM) * 0.22;

/** The foot, from the point under the shin to its toe and to its heel. */
export const FOOT = { toe: 0.3, heel: 0.125 } as const;

interface Params {
  /** How far the thigh swings each way, and how much further forward than back. */
  hip: number;
  reach: number;
  /** Knee bend to clear the floor on the way through, and to take the weight on landing. */
  knee: number;
  load: number;
  /** How much of the stance the knee spends giving (a walk straightens up, a run doesn't). */
  loadFor: number;
  /** Toe lifted to land on the heel; foot left hanging from the shin behind. */
  strike: number;
  plantar: number;
  arm: number;
  elbow: number;
  elbowSwing: number;
  armOut: number;
  lean: number;
  twist: number;
  hips: number;
  sway: number;
  list: number;
  /** How far the hips may sink between steps, and how far a stride throws them up. */
  dip: number;
  lift: number;
}

const WALK: Params = {
  hip: 0.5,
  reach: 0.05,
  knee: 0.9,
  load: 0.14,
  loadFor: 0.5,
  strike: 0.32,
  plantar: 0.35,
  arm: 0.44,
  elbow: 0.2,
  elbowSwing: 0.3,
  armOut: 0,
  lean: 0.05,
  twist: 0.1,
  hips: 0.07,
  sway: 0.035,
  list: 0.04,
  dip: 0.075,
  lift: 0,
};
const RUN: Params = {
  hip: 0.85,
  reach: 0.12,
  knee: 1.55,
  load: 0.52,
  loadFor: 0.9,
  strike: 0.1,
  plantar: 0.5,
  arm: 0.95,
  elbow: 1.45,
  elbowSwing: 0.4,
  armOut: 0.1,
  lean: 0.3,
  twist: 0.2,
  hips: 0.12,
  sway: 0.02,
  list: 0.03,
  dip: 0.05,
  lift: 0.07,
};
const PARAMS = Object.keys(WALK) as (keyof Params)[];

/** The arms swing a little behind the legs. */
const ARM_LAG = 0.25;
/** The knee starts to bend this much of a cycle (radians) before the foot leaves the floor. */
const KNEE_EARLY = 0.35;
/** How round the bottom of each step is. */
const SOFT = 36;
/** Standing at ease, the leg that isn't taking the weight relaxes: hip forward, knee bent. */
const EASY_HIP = 0.26;
const EASY_KNEE = 0.5;

/** Height of a hip above its ankle for given joint angles (thigh = shin = 0.5). */
const legHeight = (hip: number, knee: number) => 0.5 * Math.cos(hip) + 0.5 * Math.cos(hip + knee);

/** The largest of three, with the corners where they cross rounded off. */
function softMax(a: number, b: number, c: number): number {
  const m = Math.max(a, b, c);
  return (
    m +
    Math.log(Math.exp(SOFT * (a - m)) + Math.exp(SOFT * (b - m)) + Math.exp(SOFT * (c - m))) / SOFT
  );
}

/**
 * A foot's tilt against the floor (positive lifts the toe): the tilt it would like, as far as
 * the floor lets it have it. `gap` is how far its ankle is off the floor.
 */
function footPitch(want: number, gap: number): number {
  const toeDown = Math.asin(clamp(gap / FOOT.toe, 0, 1));
  const toeUp = Math.asin(clamp(gap / FOOT.heel, 0, 1));
  return clamp(want, -toeDown, toeUp);
}

/** Furthest a head turns on its neck, and how far round something can be before they give up. */
const NECK = 1.15;
const OVER_THE_SHOULDER = 2.1;

/**
 * How far someone facing `heading` (a map angle) turns their head to look at something `dx`,
 * `dy` away on the map: radians, positive to their left. Null when it's behind them.
 */
export function gaze(heading: number, dx: number, dy: number): number | null {
  if (dx * dx + dy * dy < 1e-6) return null;
  // (The map's y runs down, so a growing map angle is a turn to the right.)
  const off = Math.atan2(dy, dx) - heading;
  const right = Math.atan2(Math.sin(off), Math.cos(off));
  if (Math.abs(right) > OVER_THE_SHOULDER) return null;
  return clamp(-right, -NECK, NECK);
}

/** What an act asks of the body. */
interface ActPose {
  /** How much of each arm it takes over (0 leaves it swinging). */
  takesL: number;
  takesR: number;
  shoulderL: number;
  shoulderR: number;
  elbowL: number;
  elbowR: number;
  inL: number;
  inR: number;
  outL: number;
  outR: number;
  /** Added to both legs, and to how far down they crouch. */
  hip: number;
  knee: number;
  crouch: number;
  lean: number;
  twist: number;
  roll: number;
  nod: number;
  tilt: number;
  yaw: number;
  breathe: number;
}

const blank = (): ActPose => ({
  takesL: 0,
  takesR: 0,
  shoulderL: 0,
  shoulderR: 0,
  elbowL: 0,
  elbowR: 0,
  inL: 0,
  inR: 0,
  outL: 0,
  outR: 0,
  hip: 0,
  knee: 0,
  crouch: 0,
  lean: 0,
  twist: 0,
  roll: 0,
  nod: 0,
  tilt: 0,
  yaw: 0,
  breathe: 0,
});
const ACT_FIELDS = Object.keys(blank()) as (keyof ActPose)[];
const ARM_L = ['shoulderL', 'elbowL', 'inL', 'outL'] as const;
const ARM_R = ['shoulderR', 'elbowR', 'inR', 'outR'] as const;

/** An arm's own swing, given over to what acts ask of it by as much as they take (`takes`). */
const given = (own: number, asked: number, takes: number) =>
  takes > 1e-3 ? mix(own, asked / takes, Math.min(1, takes)) : own;

/** The pose an act has got to `t` seconds in, written into `a`. */
function actPose(act: Act, t: number, a: ActPose) {
  for (const key of ACT_FIELDS) a[key] = 0;
  a.takesL = 1;
  a.takesR = 1;
  switch (act) {
    case 'wrench': {
      // Both hands on it, hauling on a wrench: a quick pull, a slower reset.
      const turn = t * TAU * 1.5;
      const pull = (Math.sin(turn) + 0.25 * Math.sin(2 * turn + 0.8)) / 1.1;
      a.hip = 0.22;
      a.knee = -0.36;
      a.lean = 0.27 + 0.05 * pull;
      a.shoulderR = 1 + 0.22 * pull;
      a.elbowR = 0.7 - 0.3 * pull;
      a.shoulderL = 0.95 - 0.06 * pull;
      a.elbowL = 0.55 + 0.1 * pull;
      a.inL = 0.3;
      a.inR = 0.3;
      a.twist = 0.1 * pull;
      a.nod = -0.12;
      break;
    }
    case 'key': {
      // Bent to the lock, one hand on the door, jiggling the key in fits and starts.
      const fits = Math.max(0, Math.sin(t * TAU * 0.7)) ** 2;
      const jiggle = Math.sin(t * TAU * 5) * fits;
      a.hip = 0.08;
      a.knee = -0.12;
      a.lean = 0.15;
      a.shoulderR = 0.85 + 0.03 * jiggle;
      a.elbowR = 0.85 + 0.12 * jiggle;
      a.inR = 0.25;
      a.shoulderL = 0.95;
      a.elbowL = 0.35;
      a.nod = -0.2;
      a.tilt = 0.08;
      break;
    }
    case 'heave': {
      // Down for the load, up and over into the van.
      const lift = 0.5 - 0.5 * Math.cos(t * TAU * 0.8);
      a.hip = 0.4 - 0.28 * lift;
      a.knee = -(0.5 - 0.35 * lift);
      a.lean = 0.5 - 0.38 * lift;
      a.shoulderL = a.shoulderR = 0.55 + 0.85 * lift;
      a.elbowL = a.elbowR = 0.95 - 0.55 * lift;
      a.inL = a.inR = 0.3;
      a.nod = -0.1 + 0.1 * lift;
      break;
    }
    case 'rouse': {
      // Down on their haunches, a hand on his shoulder.
      const shake = Math.sin(t * TAU * 2.6);
      a.crouch = 0.75;
      a.lean = 0.12;
      a.shoulderR = 0.75 + 0.1 * shake;
      a.elbowR = 0.35 + 0.2 * shake;
      a.shoulderL = 0.35;
      a.elbowL = 1;
      a.nod = -0.25;
      break;
    }
    case 'mop': {
      // Long strokes, away and back, the body turning with them; the other hand on the top
      // of the handle.
      const push = Math.sin(t * TAU * 0.75);
      a.hip = 0.14;
      a.knee = -0.22;
      a.lean = 0.2 + 0.07 * push;
      a.shoulderR = 0.62 + 0.3 * push;
      a.elbowR = 0.85 - 0.25 * push;
      a.inR = 0.55;
      a.shoulderL = 0.55 + 0.2 * push;
      a.elbowL = 1.7 - 0.25 * push;
      a.inL = 0.9;
      a.twist = 0.16 * push;
      a.nod = -0.18;
      break;
    }
    case 'radio': {
      // The handset up at his mouth, head cocked to it.
      a.takesR = 0;
      a.shoulderL = 0.7;
      a.elbowL = 2.25;
      a.inL = 0.45;
      a.tilt = -0.15;
      a.nod = -0.08 + 0.03 * Math.sin(t * TAU * 1.9);
      break;
    }
    case 'point': {
      // An arm straight out at you, jabbing, the other fist on a hip.
      const jab = Math.sin(t * TAU * 2.2) * Math.max(0, Math.sin(t * TAU * 0.55));
      a.shoulderR = 1.42 + 0.08 * jab;
      a.elbowR = 0.1;
      a.shoulderL = -0.5;
      a.elbowL = 1.4;
      a.outL = 0.3;
      a.inL = 1;
      a.lean = 0.1 + 0.03 * jab;
      a.nod = 0.05;
      break;
    }
    case 'doze': {
      // Slumped; the head sinks, and sinks, and jerks back up.
      const nodding = (t * 0.22) % 1;
      const sunk = nodding < 0.9 ? (nodding / 0.9) ** 2 : 1 - smoothstep(0.9, 1, nodding);
      a.hip = 0.1;
      a.knee = -0.14;
      a.lean = 0.2;
      a.shoulderL = a.shoulderR = 0.1;
      a.elbowL = a.elbowR = 0.15;
      a.nod = -0.5 - 0.14 * sunk;
      a.roll = 0.03 * Math.sin(t * 0.5);
      a.breathe = 0.03 * Math.sin(t * 1.1);
      break;
    }
    case 'scan': {
      // Peering one way, then the other.
      const sweep = Math.sin(t * TAU * 0.32);
      a.takesL = 0.4;
      a.takesR = 0.4;
      a.elbowL = a.elbowR = 0.3;
      a.lean = 0.07;
      a.yaw = 0.75 * sweep;
      a.twist = 0.14 * Math.sin(t * TAU * 0.32 - 0.5);
      break;
    }
    case 'lecture': {
      // One hand making the point, the other joining in now and then.
      const beat = Math.sin(t * TAU * 0.9);
      const aside = Math.max(0, Math.sin(t * TAU * 0.23));
      a.shoulderR = 0.8 + 0.22 * beat;
      a.elbowR = 1.25 + 0.3 * Math.sin(t * TAU * 0.9 + 1.1);
      a.inR = 0.15;
      a.outR = 0.1;
      a.takesL = aside;
      a.shoulderL = 0.6;
      a.elbowL = 1.3 + 0.2 * beat;
      a.outL = 0.1;
      a.yaw = 0.3 * Math.sin(t * TAU * 0.17);
      a.nod = 0.04 * beat;
      break;
    }
  }
}

interface Leg {
  hip: number;
  knee: number;
  /** Hip above ankle. */
  height: number;
  /** The tilt the foot would like against the floor. */
  want: number;
}

export class Gait {
  private readonly style: GaitStyle;
  private phase = 0;
  private time = 0;
  private move = 0;
  private run = 0;
  /** How much of a run the stride is, on purpose or just by going fast. */
  private pace = 0;
  private crouch = 0;
  private roll = 0;
  /** Leaning into a start, and back against a stop. */
  private surge = 0;
  private lastSpeed = 0;
  /** Out of breath after a sprint, and where the breath has got to. */
  private puffed = 0;
  private breath = 0;
  private look = 0;
  /** Whether there's something to look at (so the eyes stop wandering). */
  private heed = 0;
  private readonly acts = Object.fromEntries(ACTS.map((act) => [act, 0])) as Record<Act, number>;
  private readonly since = Object.fromEntries(ACTS.map((act) => [act, 0])) as Record<Act, number>;
  private readonly params = { ...WALK };
  private readonly doing = blank();
  private readonly asked = blank();
  private readonly legL: Leg = { hip: 0, knee: 0, height: 1, want: 0 };
  private readonly legR: Leg = { hip: 0, knee: 0, height: 1, want: 0 };
  private readonly pose: Pose = {
    pelvis: 1,
    sway: 0,
    lean: 0,
    roll: 0,
    side: 0,
    hips: 0,
    twist: 0,
    hipL: 0,
    hipR: 0,
    kneeL: 0,
    kneeR: 0,
    ankleL: 0,
    ankleR: 0,
    shoulderL: 0,
    shoulderR: 0,
    elbowL: 0,
    elbowR: 0,
    armOutL: 0,
    armOutR: 0,
    armInL: 0,
    armInR: 0,
    head: 0,
    headYaw: 0,
    headTilt: 0,
    breathe: 0,
    sack: 0,
  };

  constructor(style: Partial<GaitStyle> = {}) {
    this.style = { ...PLAIN_GAIT, ...style };
    // People don't all start on the same foot, or the same breath.
    this.time = this.style.seed * 40;
    this.breath = this.style.seed * TAU;
  }

  update(input: GaitInput): GaitUpdate {
    const { dt } = input;
    const { style } = this;
    this.time += dt;
    const speed = Math.max(0, input.speed);
    const sprinting = input.running && speed > 0.5;

    // Advance by distance, so the legs keep pace with the ground.
    const prev = this.phase;
    this.phase += (TAU * speed * dt) / cycleLength(speed);
    const strikes: number[] = [];
    // A walker's foot lands as its leg reaches full forward swing (left at π/2, right at
    // 3π/2); a runner's comes down later, nearer under the body.
    const late = this.pace * 0.9;
    for (const [foot, at] of [
      [0, Math.PI / 2 + late],
      [1, (3 * Math.PI) / 2 + late],
    ] as const) {
      const k = Math.floor((this.phase - at) / TAU) - Math.floor((prev - at) / TAU);
      if (k > 0 && speed > 0.2) strikes.push(foot);
    }

    this.move = approach(this.move, clamp(speed / 1.2, 0, 1), 10, dt);
    this.run = approach(this.run, sprinting ? 1 : 0, 6, dt);
    const jog = smoothstep(JOG_FROM, JOG_FULL, speed) * JOG_SHARE;
    this.pace = approach(this.pace, sprinting ? 1 : jog, 6, dt);
    this.crouch = approach(this.crouch, input.crouching ? 1 : 0, 12, dt);
    this.roll = approach(this.roll, clamp(-input.turnRate * 0.05 * this.move, -0.22, 0.22), 8, dt);
    if (dt > 0) {
      const gaining = clamp(((speed - this.lastSpeed) / dt) * 0.022, -0.14, 0.18);
      this.surge = approach(this.surge, gaining, 7, dt);
    }
    this.lastSpeed = speed;
    this.puffed = approach(this.puffed, sprinting ? 1 : 0, sprinting ? 0.5 : 0.28, dt);
    this.breath += dt * (2.2 + 3.4 * this.puffed);
    this.heed = approach(this.heed, input.look === null ? 0 : 1, 6, dt);
    this.look = approach(this.look, input.look ?? 0, 7, dt);

    // What the hands and body are busy with: each act fades in and out, and starts its motion
    // from the top.
    const doing = this.doing;
    for (const key of ACT_FIELDS) doing[key] = 0;
    let busy = 0;
    for (const act of ACTS) {
      const on = input.act === act;
      if (on && this.acts[act] < 0.02) this.since[act] = 0;
      const w = (this.acts[act] = approach(this.acts[act], on ? 1 : 0, 9, dt));
      this.since[act] += dt;
      if (w < 0.001) continue;
      busy += w;
      const asked = this.asked;
      actPose(act, this.since[act], asked);
      // An arm's pose counts for as much of the arm as the act takes over.
      for (const key of ARM_L) asked[key] *= asked.takesL;
      for (const key of ARM_R) asked[key] *= asked.takesR;
      for (const key of ACT_FIELDS) doing[key] += asked[key] * w;
    }
    busy = Math.min(1, busy);

    const p = this.params;
    for (const key of PARAMS) p[key] = mix(WALK[key], RUN[key], this.pace);
    const crouch = Math.min(1, this.crouch + doing.crouch);
    // Crouch-walking takes shorter steps.
    const stride = this.move * (1 - crouch * 0.45);
    const idle = (1 - this.move) * (1 - busy);
    const s = Math.sin(this.phase);
    const c = Math.cos(this.phase);

    // Standing about, the weight settles on one leg and then, after a while, the other.
    const settle = Math.tanh(2.4 * Math.sin(this.time * 0.43 + style.seed * TAU)) * idle;
    const easeL = Math.max(0, settle) * (1 - crouch);
    const easeR = Math.max(0, -settle) * (1 - crouch);

    const bendHip = crouch * 0.95 + doing.hip;
    const bendKnee = -crouch * 1.6 + doing.knee;
    const L = this.leg(
      this.legL,
      this.phase,
      stride,
      bendHip + easeL * EASY_HIP,
      bendKnee - easeL * EASY_KNEE,
    );
    const R = this.leg(
      this.legR,
      this.phase + Math.PI,
      stride,
      bendHip + easeR * EASY_HIP,
      bendKnee - easeR * EASY_KNEE,
    );

    // The hips ride on the leg that has the weight. Between steps they sink only so far (the
    // feet make up the rest, heel and toe), and a running stride throws them up off both.
    const stand = legHeight(bendHip, bendKnee);
    const spring = mix(style.bounce, 1, this.pace);
    const arc =
      stand - stride * (p.dip * spring + p.lift * style.bounce * Math.cos(2 * this.phase));
    const hard = Math.max(L.height, R.height, arc);
    const soft = softMax(L.height, R.height, arc);
    const pelvis = mix(hard, soft, smoothstep(0, 0.4, stride));

    // Arms swing opposite the legs, a touch behind them; hands come forward to work.
    const sa = Math.sin(this.phase - ARM_LAG);
    const armSwing = p.arm * style.swing * stride;
    const idleSway = idle * 0.04 * Math.sin(this.time * 1.3);
    let shoulderL = -armSwing * sa + idleSway + crouch * 0.35;
    let shoulderR = armSwing * sa - idleSway + crouch * 0.35;
    let elbowL =
      0.08 + p.elbow * this.move + p.elbowSwing * stride * Math.max(0, -sa) + crouch * 0.3;
    let elbowR =
      0.08 + p.elbow * this.move + p.elbowSwing * stride * Math.max(0, sa) + crouch * 0.3;
    let armOutL = p.armOut * this.move;
    let armOutR = armOutL;
    let armInL = 0;
    let armInR = 0;
    let nod = doing.nod;
    if (style.holds === 'phone') {
      // Up in front of their face, and their face down in it, unless something's going on.
      shoulderR = 0.45;
      elbowR = 1.75;
      armInR = 0.7;
      armOutR = 0;
      nod -= 0.26 * (1 - Math.max(this.heed, busy));
    } else if (style.holds === 'mop') {
      // Pushed along ahead of him.
      shoulderR = 0.5 + shoulderR * 0.25;
      elbowR = 0.85;
      armInR = 0.15;
    }
    shoulderL = given(shoulderL, doing.shoulderL, doing.takesL);
    shoulderR = given(shoulderR, doing.shoulderR, doing.takesR);
    elbowL = given(elbowL, doing.elbowL, doing.takesL);
    elbowR = given(elbowR, doing.elbowR, doing.takesR);
    armOutL = given(armOutL, doing.outL, doing.takesL);
    armOutR = given(armOutR, doing.outR, doing.takesR);
    armInL = given(armInL, doing.inL, doing.takesL);
    armInR = given(armInR, doing.inR, doing.takesR);

    // Out of breath, they stand bent over it for a while.
    const winded = this.puffed * (1 - this.move);
    const lean =
      style.stoop * (1 - crouch) +
      p.lean * this.move +
      this.surge * this.move +
      crouch * 0.4 +
      doing.lean +
      winded * 0.09;
    const list = -p.list * style.sway * stride * c - settle * 0.045;
    const twist = p.twist * stride * s + doing.twist + this.look * 0.2 * this.heed;
    const hips = -p.hips * stride * s;
    // The eyes wander when there's nothing to keep them; the head leads into a turn, and
    // stays put over shoulders that are swinging.
    const wander =
      idle *
      (1 - this.heed) *
      (0.22 * Math.sin(this.time * 0.37 + style.seed * 7) +
        0.1 * Math.sin(this.time * 0.91 + style.seed * 3));
    const lead = clamp(input.turnRate * 0.05, -0.3, 0.3) * this.move;
    const headYaw =
      this.look * 0.8 * this.heed +
      doing.yaw * (1 - this.heed) * (1 - this.move * 0.6) +
      wander +
      lead -
      p.twist * stride * s * 0.7;

    const pose = this.pose;
    pose.pelvis = pelvis;
    pose.sway = p.sway * style.sway * stride * c + settle * 0.075;
    pose.lean = lean;
    pose.roll = this.roll + list + doing.roll;
    pose.side = -list * 1.3;
    pose.hips = hips;
    pose.twist = twist - hips;
    pose.hipL = L.hip;
    pose.hipR = R.hip;
    pose.kneeL = L.knee;
    pose.kneeR = R.knee;
    pose.ankleL = footPitch(L.want, pelvis - L.height) - (L.hip + L.knee);
    pose.ankleR = footPitch(R.want, pelvis - R.height) - (R.hip + R.knee);
    pose.shoulderL = shoulderL;
    pose.shoulderR = shoulderR;
    pose.elbowL = elbowL;
    pose.elbowR = elbowR;
    pose.armOutL = armOutL;
    pose.armOutR = armOutR;
    pose.armInL = armInL;
    pose.armInR = armInR;
    // Keep the eyes level-ish over a leaning body.
    pose.head = lean * 0.6 + nod;
    pose.headYaw = headYaw;
    pose.headTilt = doing.tilt;
    pose.breathe =
      (0.012 + 0.03 * this.puffed) * (1 - this.move * 0.7) * Math.sin(this.breath) + doing.breathe;
    pose.sack = clamp(
      -Math.cos(2 * this.phase - 0.9) * stride * (0.5 + 0.5 * this.pace) - this.surge * 3,
      -1,
      1,
    );
    return { pose, strikes, run: this.run };
  }

  /** One leg at `theta` of its cycle: forward swing is at its fullest at π/2, where it lands. */
  private leg(leg: Leg, theta: number, stride: number, bendHip: number, bendKnee: number): Leg {
    const p = this.params;
    const s = Math.sin(theta);
    // How far through its time on the floor (0..1) or in the air (1..2) the leg is.
    const turns = (theta - Math.PI / 2) / TAU;
    const through = (turns - Math.floor(turns)) * 2;
    const clearing = Math.max(0, Math.cos(theta + KNEE_EARLY)) ** 1.2;
    const giving = through < p.loadFor ? Math.sin((Math.PI * through) / p.loadFor) ** 2 : 0;
    leg.hip = (p.hip * s + p.reach) * stride + bendHip;
    leg.knee = -(0.06 + p.knee * clearing + p.load * giving) * stride + bendKnee;
    leg.height = legHeight(leg.hip, leg.knee);
    // Toe up to land on the heel; otherwise the foot hangs from the shin, toe down, and it's
    // the floor that flattens it (see `footPitch`).
    const landing = smoothstep(-0.3, 0.7, s);
    leg.want = mix(leg.hip + leg.knee - p.plantar, p.strike * stride, landing);
    return leg;
  }
}
