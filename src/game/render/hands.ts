import * as THREE from 'three';
import { bake } from './batching';
import { ACT_SECONDS, handsPose, type ArmPose, type HandAct, type HandJob } from './handPose';
import { onOverlay } from './layers';
import type { MaterialKit } from './materials';
import { metals } from './models/common';
import { cyl, ico, part, rbox, sphere, torus } from './models/parts';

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
const SCALE = 0.7;

const ease = (from: number, to: number, rate: number, dt: number) =>
  from + (to - from) * (1 - Math.exp(-rate * dt));

/**
 * The worker's own hands, as seen in first person: sleeves in their shirt colour, work gloves,
 * a pipe wrench in the right and, once there's scrap in the bag, the sack in the left. They
 * swing with the stride, lag a little behind a quick turn, come up to whatever you're working
 * on, and act out the one-offs: a swig of energy drink, a throw, a snip, hands up when caught.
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
    const sleeve = kit.get(shirt, { roughness: 0.9 });
    const cuff = kit.get(new THREE.Color(shirt).multiplyScalar(0.6).getHex(), { roughness: 0.9 });
    const leather = kit.get(0xb8894f, { roughness: 0.8 });
    const palm = kit.get(0x9a6f3c, { roughness: 0.85 });
    const knit = kit.get(0x6b6f76, { roughness: 1 });
    const { steel, steelDark, brass, chrome } = metals(kit);

    const arm = (side: 1 | -1): Arm => {
      const pivot = new THREE.Group();
      const forearm = new THREE.Group();
      part(rbox(0.027, 0.025, 0.126, 0.009), sleeve, 0, 0, -0.063, forearm);
      part(rbox(0.031, 0.029, 0.016, 0.006), cuff, 0, 0, -0.124, forearm);
      pivot.add(bake(forearm, kit));

      const hand = new THREE.Group();
      hand.position.set(0, 0, -FOREARM);
      pivot.add(hand);
      // A work glove: knitted wrist, leather back, fingers curled round whatever it's holding.
      const glove = new THREE.Group();
      part(rbox(0.026, 0.022, 0.014, 0.005), knit, 0, 0, 0.012, glove);
      part(rbox(0.033, 0.026, 0.032, 0.009), leather, 0, 0, -0.012, glove);
      for (let finger = 0; finger < 4; finger++) {
        const x = (finger - 1.5) * 0.008;
        // The knuckle, then the tip tucked back under it.
        part(rbox(0.0074, 0.013, 0.013, 0.003), leather, x, 0.001, -0.032, glove);
        part(rbox(0.0072, 0.009, 0.015, 0.003), palm, x, -0.011, -0.026, glove);
      }
      const thumb = part(rbox(0.01, 0.011, 0.026, 0.004), leather, -side * 0.019, 0.004, -0.018);
      thumb.rotation.y = -side * 0.3;
      glove.add(thumb);
      hand.add(bake(glove, kit));
      this.root.add(pivot);
      return { pivot, hand };
    };
    this.right = arm(1);
    this.left = arm(-1);

    /** Something held in a fist: its handle runs through the grip, tipped to point ahead. */
    const held = (build: (into: THREE.Group) => void, into: THREE.Group, tip = -1.05) => {
      const model = new THREE.Group();
      build(model);
      const baked = bake(model, kit);
      baked.position.set(0, 0.002, -0.02);
      baked.rotation.x = tip;
      into.add(baked);
      return baked;
    };

    // A pipe wrench: rubber grip in the fist, a steel jaw hooked over the top.
    const grip = kit.get(0xc62828, { roughness: 0.6 });
    this.wrench = held((w) => {
      part(cyl(0.0072, 0.0072, 0.05, 8), grip, 0, 0.004, 0, w);
      part(cyl(0.0052, 0.0056, 0.044, 8), steel, 0, 0.05, 0, w);
      part(rbox(0.012, 0.034, 0.012, 0.002), steel, 0.003, 0.086, 0, w);
      part(rbox(0.028, 0.01, 0.012, 0.002), steel, 0.012, 0.102, 0, w);
      part(rbox(0.02, 0.009, 0.012, 0.002), steelDark, 0.013, 0.077, 0, w);
      part(cyl(0.008, 0.008, 0.009, 8), steelDark, 0.003, 0.064, 0, w);
    }, this.right.hand);

    // A key, pinched out in front.
    this.key = held(
      (k) => {
        const bow = part(torus(0.0085, 0.0026, 6, 12), brass, 0, 0.012, 0, k);
        bow.rotation.y = Math.PI / 2;
        part(rbox(0.0034, 0.034, 0.0052, 0.001), brass, 0, 0.036, 0, k);
        part(rbox(0.0034, 0.006, 0.006, 0.001), brass, 0, 0.044, -0.005, k);
        part(rbox(0.0034, 0.005, 0.0045, 0.001), brass, 0, 0.034, -0.0045, k);
      },
      this.right.hand,
      -1.45,
    );

    // Bolt cutters: long red handles, short jaws that close on the snip.
    const HINGE = 0.036;
    const blade = (side: 1 | -1) => {
      // Modelled around the hinge, where the jaws start, so it can turn about it.
      const half = new THREE.Group();
      part(cyl(0.005, 0.005, 0.07, 8), grip, side * 0.012, -HINGE, 0, half);
      part(rbox(0.008, 0.03, 0.008, 0.002), steelDark, side * 0.006, 0.048 - HINGE, 0, half);
      part(rbox(0.007, 0.024, 0.01, 0.002), chrome, side * 0.0035, 0.072 - HINGE, 0, half);
      const baked = bake(half, kit);
      baked.position.y = HINGE;
      return baked;
    };
    this.blades = [blade(1), blade(-1)];
    const cutterBody = new THREE.Group();
    cutterBody.add(...this.blades);
    cutterBody.position.set(0, 0.002, -0.02);
    cutterBody.rotation.x = -1.2;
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
    this.sack.add(bake(bag, kit));
    this.sack.position.set(0, -0.008, -0.02);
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
      this.left.hand,
      -0.5,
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
      this.left.hand,
      -0.6,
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
    this.place(this.right, pose.right, 1);
    this.place(this.left, pose.left, -1);

    // What's in the right hand: the cutters for a snip, a key at a lock, otherwise the wrench.
    const snipping = act?.id === 'snip';
    this.cutters.visible = snipping;
    this.key.visible = !snipping && this.jobs.door > 0.5;
    this.wrench.visible = !snipping && !this.key.visible;
    const open = (1 - pose.jaws) * 0.22;
    this.blades[0].rotation.z = -open;
    this.blades[1].rotation.z = open;

    // And the left: a can or a cushion for a moment, the sack while there's scrap in it.
    this.can.visible = act?.id === 'drink';
    this.cushion.visible = act?.id === 'throw' && act.t < 0.5;
    const sack = this.carry > 0.02 && !this.can.visible && !this.cushion.visible;
    this.sack.visible = sack;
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
  private place(arm: Arm, pose: ArmPose, side: 1 | -1) {
    const depth = DEPTH * (1 + pose.reach);
    const half = depth * this.tan;
    arm.pivot.rotation.set(pose.pitch, side * pose.yaw, 0);
    this.reach.set(0, 0, -FOREARM).applyEuler(arm.pivot.rotation);
    arm.pivot.position.set(pose.x * half * this.aspect, pose.y * half, -depth).sub(this.reach);
    arm.hand.rotation.z = pose.twist;
  }
}
