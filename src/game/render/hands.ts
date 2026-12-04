import * as THREE from 'three';
import { bake } from './batching';
import {
  ACT_SECONDS,
  ARM_REST,
  handsPose,
  type ArmPose,
  type HandAct,
  type HandJob,
} from './handPose';
import { onOverlay } from './layers';
import type { MaterialKit } from './materials';
import { metals } from './models/common';
import { box, capsule, cyl, ico, part, rbox, slab, sphere, torus, turn } from './models/parts';
import { crease as shadeFolds, soil, type Creasing, type Wear } from './wear';

export interface HandsState {
  /** Stride from the first-person camera: where it is in its cycle, and how hard (0..2). */
  phase: number;
  amount: number;
  /** What the hands are busy with (scrapping, a lock, the van, a coworker), if anything. */
  job: HandJob | null;
  /** How far along that is, 0..1. */
  progress: number;
  /** There's scrap in the bag. */
  carrying: boolean;
  /** How fast the view is turning, radians per second (right and up are positive). */
  turnX: number;
  turnY: number;
  /** Sideways part of your movement, -1 (left) to 1 (right). */
  strafe: number;
  /** How far up (+) or down (-) you're looking, radians: what hangs from a hand hangs down. */
  pitch: number;
  time: number;
  dt: number;
}

interface Arm {
  /** The elbow; the forearm reaches forward (-z) from it. */
  pivot: THREE.Group;
  /** The wrist, at the end of the forearm. */
  hand: THREE.Group;
  /** The glove hanging loose and open, and how the wrist is set when it is… */
  open: THREE.Object3D;
  loose: THREE.Quaternion;
  /** …and closed round something. */
  fist: THREE.Object3D;
  tight: THREE.Quaternion;
}

const JOBS: readonly HandJob[] = ['fixture', 'door', 'van', 'coworker'];
/** Elbow to wrist. */
const FOREARM = 0.15;
/** How far in front of the eyes a resting hand is (before the whole rig is scaled). */
const DEPTH = 0.17;
/**
 * The rig is modelled at a comfortable size, then shrunk toward the eyes. That changes nothing
 * on screen (everything stays along the same line of sight) but keeps it all closer than the
 * worker can get to a wall, so a hand never pokes through one.
 */
const SCALE = 0.62;
/**
 * Where a handle runs through a closed fist, from the wrist: this far to the palm's side, and
 * this far ahead.
 */
const GRIP = { across: 0.0155, ahead: 0.0415 };
/**
 * A heavy handle doesn't sit square across the palm: it runs from the first knuckle back to
 * the heel of the hand. This is how far its top tips ahead of the fist that holds it.
 */
const WRENCH_LEAN = -0.32;

type Triple = readonly [number, number, number];
/** A point on the back of a glove: across it, and ahead toward the fingers. */
type Pair = readonly [number, number];

/**
 * How a hand is held at rest, as its owner sees it (x to the right, y up, z toward you),
 * written for the right hand; the left is its mirror image. A fist stands a handle up in
 * front of the shoulder, tipped a little away and outward, knuckles ahead. An open hand
 * reaches ahead from a low wrist, its back up, toward you and turned a little outward, so
 * that the thumb hangs below the first finger.
 */
const HOLD = {
  fist: { up: [0.234, 0.96, 0.175], ahead: [-0.28, 0.2, -1] },
  open: { up: [0.306, 0.685, 0.661], ahead: [-0.443, 0.717, -0.538] },
} as const satisfies Record<string, { up: Triple; ahead: Triple }>;

/** The turn that stands `up` upright and points -z as near `ahead` as that allows. */
function facing(up: Triple, ahead: Triple, side: 1 | -1): THREE.Quaternion {
  const y = new THREE.Vector3(up[0] * side, up[1], up[2]).normalize();
  const z = new THREE.Vector3(-ahead[0] * side, -ahead[1], -ahead[2]);
  const x = new THREE.Vector3().crossVectors(y, z).normalize();
  z.crossVectors(x, y);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}

const ease = (from: number, to: number, rate: number, dt: number) =>
  from + (to - from) * (1 - Math.exp(-rate * dt));

/**
 * The shape of a hand. Fingers are three joints each, index first, in radians (curled toward
 * the palm is negative). The thumb is given joint by joint from inside the palm to its tip, as
 * (toward the thumb's own side, up, ahead) with the hand palm down, because a thumb goes
 * where it likes.
 */
interface Grasp {
  fingers: readonly Triple[];
  /** Fanned apart (positive) or pressed together. */
  spread: number;
  thumb: readonly [Triple, Triple, Triple, Triple];
  /** Closed: the heel of the hand comes up to meet the fingertips. */
  closed?: boolean;
}

/**
 * Loose, the way a hand is when it has nothing to do: the first finger leads, crooked at each
 * joint, the rest curl in under it, and the thumb lies alongside.
 */
const OPEN: Grasp = {
  fingers: [
    [-0.7, -0.45, -0.8],
    [-0.95, -0.75, -0.6],
    [-1.05, -0.8, -0.6],
    [-1.1, -0.85, -0.6],
  ],
  spread: 0.02,
  thumb: [
    [0.017, -0.005, -0.011],
    [0.029, -0.01, -0.025],
    [0.0355, -0.0145, -0.038],
    [0.038, -0.019, -0.049],
  ],
};

/** Wrapped round a handle, thumb over the fingertips. */
const FIST: Grasp = {
  fingers: [
    [-1.3, -0.92, -0.9],
    [-1.35, -0.9, -0.9],
    [-1.38, -0.9, -0.9],
    [-1.42, -0.95, -0.9],
  ],
  spread: 0,
  thumb: [
    [0.016, -0.004, -0.01],
    [0.0235, -0.0125, -0.0225],
    [0.021, -0.0285, -0.027],
    [0.0105, -0.035, -0.0335],
  ],
  closed: true,
};

/** Each finger from the knuckle: how long its three bones are, and how thick the glove is on it. */
const FINGERS = [
  { lengths: [0.0172, 0.0108, 0.0082], radius: 0.006, set: -0.05 },
  { lengths: [0.0186, 0.0116, 0.0086], radius: 0.0062, set: -0.0518 },
  { lengths: [0.0172, 0.011, 0.0082], radius: 0.0059, set: -0.0502 },
  { lengths: [0.0134, 0.0088, 0.0072], radius: 0.0053, set: -0.0462 },
] as const;
const THUMB = [0.0092, 0.0076, 0.0068] as const;

/** Leather that's been worked in, and painted iron that's been knocked about. */
const GRIME: Wear = { scale: 52, amount: 0.86, tint: [0.36, 0.3, 0.2], seed: 5 };
const RUST: Wear = { scale: 85, amount: 0.62, tint: [0.58, 0.42, 0.33], seed: 9 };
/** How the gloves and tools are shaded in their own folds: a finger's width of reach. */
const FOLDS: Creasing = { reach: 0.018, depth: 0.9, gain: 7, tint: [0.26, 0.2, 0.15] };
/** A tool only gathers dirt in its own nooks: round a nut, in the throat of a jaw. */
const NOOKS: Creasing = { reach: 0.006, depth: 0.7, gain: 5, tint: [0.3, 0.26, 0.23] };

const UP = new THREE.Vector3(0, 1, 0);

/**
 * The worker's own hands, as seen in first person: jacket sleeves in their colour with a knitted
 * cuff, leather work gloves, a pipe wrench held upright in the right and, once there's scrap in
 * the bag, the sack in the left. They swing with the stride, lag a little behind a quick turn,
 * come up to whatever you're working on, and act out the one-offs: a swig of energy drink, a
 * throw, a snip, hands up when caught.
 *
 * Where they sit comes from `handPose.ts`, which places them on the screen rather than in the
 * world: the same spot on a wide monitor and on a phone held upright, clear of the thumb
 * controls. Lit by the room like anything else.
 */
export class Hands {
  readonly root = new THREE.Group();
  private readonly right: Arm;
  private readonly left: Arm;
  private readonly wrench: THREE.Object3D;
  private readonly key: THREE.Object3D;
  private readonly cutters = new THREE.Group();
  private readonly blades: [THREE.Object3D, THREE.Object3D];
  private readonly sack = new THREE.Group();
  private readonly can: THREE.Object3D;
  private readonly cushion: THREE.Object3D;
  private readonly jobs: Record<HandJob, number> = { fixture: 0, door: 0, van: 0, coworker: 0 };
  private carry = 0;
  /** How closed the left hand is round something, 0..1. */
  private clasp = 0;
  private act: { id: HandAct; age: number } | null = null;
  private swayX = 0;
  private swayY = 0;
  private tilt = 0;
  private aspect = 16 / 9;
  /** Tangent of half the view's resting vertical field of view. */
  private tan = Math.tan((32 * Math.PI) / 180);
  private readonly reach = new THREE.Vector3();
  private readonly hang = new THREE.Quaternion();

  constructor(kit: MaterialKit, shirt: number) {
    // A work jacket: darker and duller than the shirt it's worn over.
    const cloth = new THREE.Color(shirt);
    const dull = (by: number) =>
      cloth.clone().lerp(new THREE.Color(0x74735f), 0.62).multiplyScalar(by).getHex();
    const sleeve = kit.get(dull(0.52), { roughness: 0.96, flat: false });
    const crease = kit.get(dull(0.38), { roughness: 0.96, flat: false });
    // The cuff is the glove's own: dark knit, with a line of blue where it's sewn to the hide.
    const rib = kit.get(0x3b4350, { roughness: 1, flat: false });
    const ribDeep = kit.get(0x262c36, { roughness: 1, flat: false });
    const trim = kit.get(0x4f78c4, { roughness: 0.9, flat: false });
    // Split cowhide gone the colour of the work.
    const leather = kit.get(0xd9b25c, { roughness: 0.78, flat: false });
    const seam = kit.get(0x94743a, { roughness: 0.9, flat: false });
    const { steelDark, brass, chrome } = metals(kit);

    /** A tube along the arm (the first radius is the end toward the hand). */
    const tube = (toHand: number, toElbow: number, length: number, m: THREE.Material, z: number) =>
      turn(part(cyl(toHand, toElbow, length, 16), m, 0, 0, z), -Math.PI / 2);

    /** Padded bones end to end through `points`, their round ends making the knuckles. */
    const strand = (into: THREE.Object3D, points: THREE.Vector3[], radii: readonly number[]) => {
      for (let i = 0; i < points.length - 1; i++) {
        const from = points[i]!;
        const to = points[i + 1]!;
        // Lengths are rounded so that fingers share shapes.
        const length = Math.round(from.distanceTo(to) * 2500) / 2500;
        const bone = part(capsule(radii[i]!, length), leather, 0, 0, 0, into);
        bone.position.copy(from).add(to).multiplyScalar(0.5);
        bone.quaternion.setFromUnitVectors(UP, to.clone().sub(from).normalize());
      }
    };

    /** How high the back of a glove stands over a point of it: the dome, over the palm's block. */
    const backAt = (across: number, ahead: number) => {
      const dome = 1 - (across / 0.0225) ** 2 - ((ahead + 0.0275) / 0.02475) ** 2;
      return Math.max(0.007, 0.002 + 0.0074 * Math.sqrt(Math.max(0, dome)));
    };
    /** A line of stitching over the back of a glove, through points given as (across, ahead). */
    const stitch = (into: THREE.Object3D, points: readonly Pair[]) => {
      const at = ([across, ahead]: Pair) =>
        new THREE.Vector3(across, backAt(across, ahead) + 0.0002, ahead);
      for (let i = 0; i < points.length - 1; i++) {
        const from = at(points[i]!);
        const to = at(points[i + 1]!);
        const length = Math.round(from.distanceTo(to) * 4000) / 4000;
        const welt = part(cyl(0.00045, 0.00045, length, 5), seam, 0, 0, 0, into);
        welt.position.copy(from).add(to).multiplyScalar(0.5);
        welt.quaternion.setFromUnitVectors(UP, to.sub(from).normalize());
      }
    };
    /** A curve from one point to another, bowed toward a third, as `steps` straight runs. */
    const bow = (from: Pair, by: Pair, to: Pair, steps: number) =>
      Array.from({ length: steps + 1 }, (_, i): Pair => {
        const t = i / steps;
        const a = (1 - t) * (1 - t);
        const b = 2 * t * (1 - t);
        return [a * from[0] + b * by[0] + t * t * to[0], a * from[1] + b * by[1] + t * t * to[1]];
      });

    /**
     * A work glove, modelled palm down with its fingers pointing ahead (-z) and the wrist at
     * the origin; `side` is 1 for a right hand, whose thumb is on its left.
     */
    const glove = (side: 1 | -1, grasp: Grasp) => {
      const g = new THREE.Group();
      const thumbward = -side;
      // Stitched twice from the crook of the thumb across the back to the far side of the
      // wrist, and gathered across the wrist.
      for (const out of [0, 0.0013]) {
        stitch(
          g,
          bow(
            [thumbward * 0.0165, -0.035 + out],
            [thumbward * 0.001, -0.031 + out],
            [-thumbward * 0.0155, -0.0085 + out],
            7,
          ),
        );
      }
      stitch(g, [
        [-0.0145, -0.0058],
        [0.0145, -0.0058],
      ]);
      // The palm, the back of the hand domed over it, and the heel on the little finger's side.
      part(rbox(0.045, 0.015, 0.05, 0.007), leather, 0, -0.0005, -0.026, g);
      part(sphere(0.0225, 26, 16), leather, 0, 0.002, -0.0275, g).scale.set(1, 0.33, 1.1);
      part(sphere(0.0105, 12, 8), leather, -thumbward * 0.0138, -0.0035, -0.021, g).scale.set(
        0.9,
        0.8,
        1.7,
      );
      // The wrist, round so that it sits in the cuff however the hand is turned.
      part(sphere(0.0206, 14, 10), leather, 0, 0, 0.001, g);
      FINGERS.forEach((finger, i) => {
        // The hide between one finger and the next, so there's no seeing through at the roots.
        if (i > 0) {
          part(
            sphere(0.0047, 8, 6),
            leather,
            thumbward * (0.0224 - i * 0.0112),
            -0.0012,
            (finger.set + FINGERS[i - 1]!.set) / 2 - 0.0012,
            g,
          );
        }
        const fan = -thumbward * (1.5 - i) * grasp.spread;
        const at = new THREE.Vector3(thumbward * (0.0168 - i * 0.0112), -0.001, finger.set);
        const points = [at.clone()];
        let bend = 0;
        finger.lengths.forEach((length, joint) => {
          bend += grasp.fingers[i]![joint]!;
          const along = new THREE.Vector3(0, Math.sin(bend), -Math.cos(bend)).applyAxisAngle(
            UP,
            fan,
          );
          points.push(at.addScaledVector(along, length).clone());
        });
        strand(g, points, [finger.radius, finger.radius * 0.95, finger.radius * 0.9]);
      });
      strand(
        g,
        grasp.thumb.map(([out, up, ahead]) => new THREE.Vector3(thumbward * out, up, ahead)),
        THUMB,
      );
      if (grasp.closed) {
        const heel = part(capsule(0.0105, 0.02), leather, -thumbward * 0.002, -0.0135, -0.0225, g);
        heel.rotation.z = Math.PI / 2;
      } else {
        // An open hand shows the web of hide between the thumb and the first finger.
        part(sphere(0.0098, 12, 8), leather, thumbward * 0.0218, -0.0062, -0.0305, g).scale.set(
          1.05,
          0.62,
          1.5,
        );
      }
      return g;
    };

    /** What the worker holds takes its grain with it (see `MaterialKit.mixed`). */
    const mixed = kit.mixed(true);
    /**
     * Work dirt into something just baked, before it's ever drawn, and shade it in its own
     * folds: between the fingers, where they curl against the palm.
     */
    const weather = <T extends THREE.Object3D>(baked: T, wear: Wear, folds = FOLDS): T => {
      baked.traverse((o) => {
        const geometry = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
        const { position, normal, color } = geometry?.attributes ?? {};
        if (!geometry || !position || !color) return;
        const colors = color.array as Float32Array;
        if (normal && geometry.index) {
          shadeFolds(position.array, normal.array, geometry.index.array, colors, folds);
        }
        soil(position.array, colors, wear);
      });
      return baked;
    };

    const arm = (side: 1 | -1): Arm => {
      const pivot = new THREE.Group();
      const forearm = new THREE.Group();
      forearm.add(
        tube(0.0222, 0.031, 0.122, sleeve, -0.061),
        // Where the sleeve bunches up against its cuff.
        tube(0.0246, 0.0252, 0.012, sleeve, -0.106),
        tube(0.0232, 0.0238, 0.007, crease, -0.1155),
      );
      // The cuff: ribbed knit drawn in at the wrist, and the blue line at its edge.
      for (let i = 0; i < 12; i++) {
        const wide = i % 2 === 0;
        forearm.add(
          tube(
            wide ? 0.0224 : 0.0216,
            wide ? 0.0228 : 0.022,
            0.0023,
            wide ? rib : ribDeep,
            -0.1209 - i * 0.00215,
          ),
        );
      }
      forearm.add(tube(0.0216, 0.0221, 0.0022, trim, -0.1474));
      pivot.add(bake(forearm, kit, mixed));

      const hand = new THREE.Group();
      hand.position.set(0, 0, -FOREARM);
      pivot.add(hand);
      // Both shapes of the hand are made now; `update` shows whichever it's in.
      const open = weather(bake(glove(side, OPEN), kit, mixed), GRIME);
      // A fist is turned thumb uppermost, round a handle that stands upright.
      const closed = glove(side, FIST);
      closed.rotation.z = (-side * Math.PI) / 2;
      const fist = weather(bake(closed, kit, mixed), { ...GRIME, seed: 6 });
      hand.add(open, fist);
      this.root.add(pivot);

      // The wrist is set so that a resting arm holds its hand the way `HOLD` describes.
      const rest = ARM_REST[side === 1 ? 'right' : 'left'];
      const lie = new THREE.Quaternion()
        .setFromEuler(new THREE.Euler(rest.pitch, side * rest.yaw, 0))
        .invert();
      const loose = lie.clone().multiply(facing(HOLD.open.up, HOLD.open.ahead, side));
      const tight = lie.clone().multiply(facing(HOLD.fist.up, HOLD.fist.ahead, side));
      return { pivot, hand, open, fist, loose, tight };
    };
    this.right = arm(1);
    this.left = arm(-1);

    /**
     * Something held in a fist. Built standing up (+y) with the fist's grip at its origin;
     * `lean` tips its top away from you (about -1.5 lays it flat, pointing ahead).
     */
    const held = (
      build: (into: THREE.Group) => void,
      arm: Arm,
      side: 1 | -1,
      lean = 0,
      size = 1,
    ) => {
      const model = new THREE.Group();
      build(model);
      model.scale.setScalar(size);
      const baked = bake(model, kit, mixed);
      baked.position.set(-side * GRIP.across, 0, -GRIP.ahead);
      baked.rotation.x = lean;
      arm.hand.add(baked);
      return baked;
    };

    // A Stillson pipe wrench, the foot-and-a-half kind. From the bottom: a handle dipped in
    // red, the bare bar above it, the heel jaw that is the top of the bar, and round that the
    // housing, with the hook jaw riding through it on a knurled nut. Its jaws open to the left.
    const dip = kit.get(0xa82a20, { roughness: 0.5, metalness: 0.05, flat: false });
    const dipDark = kit.get(0x6e1712, { roughness: 0.6, metalness: 0.05, flat: false });
    const bar = kit.get(0x62605c, { roughness: 0.6, metalness: 0.4 });
    const barEdge = kit.get(0xa29f99, { roughness: 0.42, metalness: 0.5, flat: false });
    const iron = kit.get(0x75726c, { roughness: 0.46, metalness: 0.45, flat: false });
    const ironDark = kit.get(0x55524e, { roughness: 0.6, metalness: 0.35 });
    // (What's left of its paint has gone the colour of the rust under it.)
    const cast = kit.get(0x7b5449, { roughness: 0.58, metalness: 0.3, flat: false });
    const bright = kit.get(0xc9c5bd, { roughness: 0.32, metalness: 0.55, flat: false });
    // (Faceted, which is as near as a nut this size comes to knurling.)
    const knurl = kit.get(0xb4b0a7, { roughness: 0.38, metalness: 0.55 });
    /** A row of teeth across a jaw, centred on (x, y) and climbing by `rise` from first to last. */
    const teeth = (into: THREE.Group, x: number, y: number, count: number, rise = 0) => {
      for (let i = 0; i < count; i++) {
        const along = i - (count - 1) / 2;
        const tooth = part(
          box(0.0024, 0.0024, 0.0102),
          bright,
          x + along * 0.0027,
          y + (along / Math.max(1, count - 1)) * rise,
          0,
          into,
        );
        tooth.rotation.z = Math.PI / 4;
      }
    };
    /** The hook jaw from the side: a shank, turned over at the top into a nose that points down. */
    const HOOK = [
      [0.0241, 0.068],
      [0.0241, 0.1275],
      [0.0222, 0.1345],
      [0.0175, 0.1388],
      [0.003, 0.1398],
      [-0.0075, 0.1372],
      [-0.0128, 0.1318],
      [-0.0142, 0.1245],
      [-0.0136, 0.1183],
      [0.009, 0.1203],
      [0.0129, 0.1165],
      [0.0129, 0.068],
    ] as const;
    /** The heel jaw: the top of the bar, reaching out under the hook. */
    const HEEL = [
      [0.0066, 0.083],
      [0.0066, 0.1068],
      [-0.0118, 0.1052],
      [-0.0138, 0.1012],
      [-0.0125, 0.0975],
      [-0.0066, 0.0955],
      [-0.0066, 0.083],
    ] as const;
    this.wrench = weather(
      held(
        (w) => {
          part(rbox(0.0128, 0.084, 0.0112, 0.0035), dip, 0, -0.016, 0, w);
          part(rbox(0.0138, 0.0036, 0.0122, 0.0012), dipDark, 0, 0.0256, 0, w);
          // The bar: a web between two flanges.
          part(box(0.0092, 0.062, 0.0046), bar, 0, 0.055, 0, w);
          for (const edge of [-1, 1]) {
            part(rbox(0.0032, 0.062, 0.0088, 0.001), barEdge, edge * 0.005, 0.055, 0, w);
          }
          // The heel jaw, teeth up.
          part(slab('heel', HEEL, 0.0108, 0.0012), iron, 0, 0, 0, w);
          teeth(w, -0.003, 0.1062, 6, 0.0012);
          // The housing: cast iron that was painted once, and the pin it rocks on.
          part(rbox(0.035, 0.016, 0.0156, 0.0034), cast, 0.009, 0.088, 0, w);
          turn(part(cyl(0.0018, 0.0018, 0.0164, 8), bright, -0.0035, 0.0868, 0, w), Math.PI / 2);
          // The hook jaw: up through the housing and over, teeth down.
          part(slab('hook', HOOK, 0.0104, 0.0014), iron, 0, 0, 0, w);
          part(rbox(0.021, 0.0034, 0.0106, 0.0008), ironDark, -0.0022, 0.1206, 0, w).rotation.z =
            0.088;
          teeth(w, -0.0022, 0.1188, 7, 0.0015);
          // The nut that sets the gap, knurled, and the rest of the shank hanging below it.
          part(cyl(0.0092, 0.0092, 0.0108, 16), knurl, 0.0185, 0.0735, 0, w);
          for (const ring of [-1, 1]) {
            part(cyl(0.0095, 0.0095, 0.0011, 16), ironDark, 0.0185, 0.0735 + ring * 0.0044, 0, w);
          }
          part(rbox(0.0088, 0.03, 0.0094, 0.0018), iron, 0.0185, 0.0545, 0, w);
          for (let i = 0; i < 7; i++) {
            part(box(0.0018, 0.0019, 0.0094), ironDark, 0.023, 0.0432 + i * 0.0038, 0, w);
          }
        },
        this.right,
        1,
        WRENCH_LEAN,
      ),
      RUST,
      NOOKS,
    );

    // A key, held out in front between thumb and knuckle.
    this.key = held(
      (k) => {
        const bow = part(torus(0.0085, 0.0026, 6, 12), brass, 0, 0.012, 0, k);
        bow.rotation.y = Math.PI / 2;
        part(rbox(0.0034, 0.034, 0.0052, 0.001), brass, 0, 0.036, 0, k);
        part(rbox(0.0034, 0.006, 0.006, 0.001), brass, 0, 0.044, -0.005, k);
        part(rbox(0.0034, 0.005, 0.0045, 0.001), brass, 0, 0.034, -0.0045, k);
      },
      this.right,
      1,
      -1.25,
      1.3,
    );
    this.key.position.y += 0.022;
    this.key.position.z -= 0.004;

    // Bolt cutters: long red handles, short jaws that close on the snip.
    const grip = kit.get(0xc62828, { roughness: 0.6 });
    const HINGE = 0.036;
    const blade = (side: 1 | -1) => {
      // Modelled around the hinge, where the jaws start, so it can turn about it.
      const half = new THREE.Group();
      part(cyl(0.005, 0.005, 0.07, 8), grip, side * 0.012, -HINGE, 0, half);
      part(rbox(0.008, 0.03, 0.008, 0.002), steelDark, side * 0.006, 0.048 - HINGE, 0, half);
      part(rbox(0.007, 0.024, 0.01, 0.002), chrome, side * 0.0035, 0.072 - HINGE, 0, half);
      const baked = bake(half, kit, mixed);
      baked.position.y = HINGE;
      return baked;
    };
    this.blades = [blade(1), blade(-1)];
    const cutterBody = new THREE.Group();
    cutterBody.add(...this.blades);
    cutterBody.position.set(-GRIP.across, 0.004, -GRIP.ahead);
    cutterBody.rotation.x = -1.0;
    cutterBody.scale.setScalar(1.3);
    this.cutters.add(cutterBody);
    this.right.hand.add(this.cutters);

    // The scrap sack, held by its neck.
    const burlap = kit.get(0x9c8455, { roughness: 1 });
    const twine = kit.get(0x5d4a2e, { roughness: 1 });
    const bag = new THREE.Group();
    const body = part(ico(0.04, 1), burlap, 0, -0.052, 0, bag);
    body.scale.set(1, 1.15, 0.9);
    part(cyl(0.009, 0.02, 0.022, 8), burlap, 0, -0.012, 0, bag);
    part(cyl(0.0105, 0.0105, 0.005, 8), twine, 0, -0.006, 0, bag);
    bag.scale.setScalar(1.25);
    this.sack.add(bake(bag, kit, mixed));
    this.sack.position.set(GRIP.across, -0.024, -GRIP.ahead);
    this.left.hand.add(this.sack);

    // An energy drink.
    this.can = held(
      (c) => {
        part(
          cyl(0.012, 0.012, 0.044, 12),
          kit.get(0x26c6da, { roughness: 0.35, metalness: 0.5 }),
          0,
          0.012,
          0,
          c,
        );
        part(cyl(0.0105, 0.012, 0.004, 12), chrome, 0, 0.036, 0, c);
        part(cyl(0.012, 0.0105, 0.004, 12), chrome, 0, -0.012, 0, c);
      },
      this.left,
      -1,
      -0.1,
      1.15,
    );

    // A whoopee cushion.
    this.cushion = held(
      (c) => {
        const bladder = part(
          sphere(0.03, 12, 8),
          kit.get(0xec407a, { roughness: 0.55 }),
          0,
          0.04,
          0,
          c,
        );
        bladder.scale.set(1, 1, 0.4);
        part(cyl(0.005, 0.008, 0.018, 8), kit.get(0xc2185b, { roughness: 0.55 }), 0, 0.076, 0, c);
      },
      this.left,
      -1,
      -0.3,
      1.15,
    );

    this.root.scale.setScalar(SCALE);
    this.root.traverse((o) => {
      o.castShadow = false;
      // Never culled: they move with the camera.
      o.frustumCulled = false;
    });
    onOverlay(this.root);
  }

  /** Tell the hands what shape the view is (and its resting field of view, degrees up and down). */
  fit(aspect: number, fov: number) {
    this.aspect = aspect;
    this.tan = Math.tan((fov * Math.PI) / 360);
  }

  /** Act something out once, over whatever the hands were doing. */
  play(id: HandAct) {
    this.act = { id, age: 0 };
  }

  update(state: HandsState) {
    const { dt, time } = state;
    for (const job of JOBS) {
      this.jobs[job] = ease(this.jobs[job], state.job === job ? 1 : 0, 9, dt);
    }
    this.carry = ease(this.carry, state.carrying ? 1 : 0, 6, dt);
    if (this.act) {
      this.act.age += dt;
      if (this.act.age >= ACT_SECONDS[this.act.id]) this.act = null;
    }
    const act = this.act ? { id: this.act.id, t: this.act.age / ACT_SECONDS[this.act.id] } : null;

    // Trail a quick turn of the head, lean against a sidestep, then settle.
    const lag = (turn: number) => Math.max(-0.07, Math.min(0.07, -turn * 0.012));
    this.swayX = ease(this.swayX, lag(state.turnX), 9, dt);
    this.swayY = ease(this.swayY, lag(state.turnY), 9, dt);
    this.tilt = ease(this.tilt, -state.strafe * 0.05 * Math.min(1, state.amount), 7, dt);
    this.root.rotation.set(-this.swayY, this.swayX, this.tilt);

    const pose = handsPose({
      aspect: this.aspect,
      phase: state.phase,
      amount: state.amount,
      jobs: this.jobs,
      progress: state.progress,
      carry: this.carry,
      act,
      time,
    });
    // And the left: a can or a cushion for a moment, the sack while there's scrap in it.
    this.can.visible = act?.id === 'drink';
    this.cushion.visible = act?.id === 'throw' && act.t < 0.5;
    const sack = this.carry > 0.02 && !this.can.visible && !this.cushion.visible;
    this.sack.visible = sack;
    // The right hand always has something in it; the left closes round what it's given.
    const holding = sack || this.can.visible || this.cushion.visible;
    this.clasp = ease(this.clasp, holding ? 1 : 0, 14, dt);
    this.left.fist.visible = this.clasp > 0.5;
    this.left.open.visible = !this.left.fist.visible;
    this.right.open.visible = false;

    this.place(this.right, pose.right, 1, 1);
    this.place(this.left, pose.left, -1, this.clasp);

    // What's in the right hand: the cutters for a snip, a key at a lock, otherwise the wrench.
    const snipping = act?.id === 'snip';
    this.cutters.visible = snipping;
    this.key.visible = !snipping && this.jobs.door > 0.5;
    this.wrench.visible = !snipping && !this.key.visible;
    const open = (1 - pose.jaws) * 0.22;
    this.blades[0].rotation.z = -open;
    this.blades[1].rotation.z = open;

    if (sack) {
      // It hangs straight down whatever the arm is doing, and swings with the stride.
      this.hang.copy(this.left.pivot.quaternion).multiply(this.left.hand.quaternion).invert();
      this.sack.quaternion.copy(this.hang);
      this.sack.rotateX(-Math.max(-0.9, Math.min(0.9, state.pitch)));
      this.sack.rotateZ(Math.sin(state.phase) * 0.14 * Math.min(1.4, state.amount));
      this.sack.rotateX(Math.cos(state.phase * 2) * 0.05 * Math.min(1.4, state.amount));
      this.sack.scale.setScalar(this.carry);
    }
  }

  /** Put a glove where its pose says; the elbow trails behind and below it, off the screen. */
  private place(arm: Arm, pose: ArmPose, side: 1 | -1, closed: number) {
    const depth = DEPTH * (1 + pose.reach);
    const half = depth * this.tan;
    arm.pivot.rotation.set(pose.pitch, side * pose.yaw, 0);
    this.reach.set(0, 0, -FOREARM).applyEuler(arm.pivot.rotation);
    arm.pivot.position.set(pose.x * half * this.aspect, pose.y * half, -depth).sub(this.reach);
    // The wrist is set for what the hand is doing, then the hand turns about its own length.
    arm.hand.quaternion.slerpQuaternions(arm.loose, arm.tight, closed);
    arm.hand.rotateZ(pose.twist);
  }
}
