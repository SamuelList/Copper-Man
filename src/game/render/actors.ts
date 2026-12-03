import type { Vec2 } from '@core/model/types';
import * as THREE from 'three';
import { headingToRotation, toWorld } from './coords';
import { Gait, gaze, type Act } from './gait';
import type { CharacterModel } from './models';
import { textSprite } from './markers';
import { onOverlay } from './layers';
import { asOverlay } from './materials';

export interface ActorPose {
  pos: Vec2;
  facing: number;
  running?: boolean;
  crouching?: boolean;
  /** What their hands and body are busy with. */
  act?: Act | null;
  /** Something that has their attention (map pixels): the head turns to it if it can. */
  lookAt?: Vec2 | null;
}

/** World-space point where a foot just landed. */
export interface Footfall {
  x: number;
  z: number;
  run: number;
}

/** Ignore position jumps bigger than this (teleports) when measuring speed. */
const TELEPORT_TILES = 1.5;
/** How fast the body comes round to a new heading; the head gets there first. */
const TURN_RATE = 10;
/** How far up the floor a mop's head sits, and how far out to the side of the hand it's pushed. */
const MOP_HEAD = 0.035;
const MOP_OUTWARD = 0.08;

let actors = 0;

/**
 * Animated character: follows the simulation position, turns smoothly, and drives the rig
 * with the procedural gait (walk/run blend, crouch, what the hands are doing, leaning into
 * turns, a head that looks at things).
 */
export class ActorView {
  readonly model: CharacterModel;
  private readonly gait: Gait;
  private readonly hand = new THREE.Vector3();
  private readonly along = new THREE.Vector3();
  private yaw = 0;
  private speed = 0;
  private last: { x: number; z: number } | null = null;
  private initialized = false;

  constructor(model: CharacterModel, scene: THREE.Scene) {
    this.model = model;
    // Nobody keeps time with anybody else.
    this.gait = new Gait({ ...model.style, seed: (actors++ * 0.618) % 1 });
    scene.add(model.root);
  }

  get root() {
    return this.model.root;
  }

  /** Update from the simulation; returns any footfalls this frame (for dust puffs). */
  sync(pose: ActorPose, dt: number): Footfall[] {
    const { root, rig, thigh, shin, scale } = this.model;
    const x = toWorld(pose.pos.x);
    const z = toWorld(pose.pos.y);
    root.position.set(x, 0, z);

    // Measure real ground speed (tiles/s) so the legs match what the body actually does.
    if (this.last && dt > 0) {
      const moved = Math.hypot(x - this.last.x, z - this.last.z);
      const instant = moved > TELEPORT_TILES ? 0 : moved / dt;
      this.speed += (instant - this.speed) * (1 - Math.exp(-dt * 14));
    }
    this.last = { x, z };

    const targetYaw = headingToRotation(pose.facing);
    if (!this.initialized) {
      this.yaw = targetYaw;
      this.initialized = true;
    }
    let d = targetYaw - this.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    const turn = d * Math.min(1, dt * TURN_RATE);
    this.yaw += turn;
    root.rotation.y = this.yaw;

    // The head looks at what has their attention; failing that, where the body is turning to.
    const heading = -this.yaw;
    const at = pose.lookAt
      ? gaze(heading, pose.lookAt.x - pose.pos.x, pose.lookAt.y - pose.pos.y)
      : null;
    const look =
      at ?? (Math.abs(d - turn) > 0.05 ? Math.max(-0.6, Math.min(0.6, (d - turn) * 0.8)) : null);

    const {
      pose: p,
      strikes,
      run,
    } = this.gait.update({
      speed: this.speed,
      running: !!pose.running,
      crouching: !!pose.crouching,
      act: pose.act ?? null,
      turnRate: dt > 0 ? turn / dt : 0,
      look,
      dt,
    });

    const leg = thigh + shin;
    rig.pelvis.position.y = leg * p.pelvis;
    rig.pelvis.position.z = leg * p.sway;
    rig.pelvis.rotation.x = p.roll;
    rig.pelvis.rotation.y = p.hips;
    rig.torso.rotation.set(p.side, p.twist, -p.lean);
    rig.torso.scale.y = 1 + p.breathe;
    rig.head.rotation.set(p.headTilt, p.headYaw, p.head);
    rig.hipL.rotation.z = p.hipL;
    rig.hipR.rotation.z = p.hipR;
    rig.kneeL.rotation.z = p.kneeL;
    rig.kneeR.rotation.z = p.kneeR;
    rig.ankleL.rotation.z = p.ankleL;
    rig.ankleR.rotation.z = p.ankleR;
    // Arms hang slightly out from the body (local +Z is their right); a reaching hand turns in.
    rig.shoulderL.rotation.set(0.08 + p.armOutL, -p.armInL, p.shoulderL);
    rig.shoulderR.rotation.set(-0.08 - p.armOutR, p.armInR, p.shoulderR);
    rig.elbowL.rotation.z = p.elbowL;
    rig.elbowR.rotation.z = p.elbowR;

    const { sack, mop, spinner } = this.model;
    if (sack) {
      sack.position.y = 0.2 + p.sack * 0.012;
      sack.rotation.z = p.sack * 0.1;
    }
    if (spinner) spinner.rotation.y += dt * (1.5 + this.speed * 9);
    if (mop) this.layMop(mop);

    const footfalls: Footfall[] = [];
    if (strikes.length) {
      const c = Math.cos(this.yaw);
      const sn = Math.sin(this.yaw);
      for (const foot of strikes) {
        // Local foot position (forward, side) rotated into the world.
        const fx = 0.18 * scale;
        const fz = (foot === 0 ? -0.085 : 0.085) * scale;
        footfalls.push({ x: x + fx * c + fz * sn, z: z - fx * sn + fz * c, run });
      }
    }
    return footfalls;
  }

  /**
   * Lay the mop from the right hand down to the floor ahead of it: wherever the arm goes, the
   * head stays on the floor and the shaft stays in the hand.
   */
  private layMop(mop: NonNullable<CharacterModel['mop']>) {
    const { rig } = this.model;
    const body = mop.shaft.parent!;
    rig.elbowR.updateWorldMatrix(true, false);
    const hand = body.worldToLocal(this.hand.set(0, -0.15, 0).applyMatrix4(rig.elbowR.matrixWorld));
    const drop = Math.max(0, hand.y - MOP_HEAD);
    // (Held too high to reach the floor, it hangs straight down.)
    const ahead = Math.sqrt(Math.max(0, mop.length * mop.length - drop * drop));
    mop.head.position.set(hand.x + ahead, MOP_HEAD, hand.z + MOP_OUTWARD);
    mop.shaft.position.copy(mop.head.position);
    this.along.copy(hand).sub(mop.head.position).normalize();
    mop.shaft.quaternion.setFromUnitVectors(UP, this.along);
  }
}

const UP = new THREE.Vector3(0, 1, 0);

/** "!" / "?" above an NPC's head. */
export type IconKind = '' | '!' | '?' | 'z';

export class StatusIcon {
  private readonly alert = textSprite('!', '#ff5252');
  private readonly curious = textSprite('?', '#ffeb3b');
  private readonly sleep = textSprite('z', '#b39ddb', 0.4, '#311b92');
  readonly group = new THREE.Group();

  constructor(scene: THREE.Scene) {
    this.group.add(this.alert, this.curious, this.sleep);
    scene.add(this.group);
  }

  sync(pos: Vec2, icon: IconKind, height: number, time: number, visible: boolean) {
    this.alert.visible = visible && icon === '!';
    this.curious.visible = visible && icon === '?';
    this.sleep.visible = visible && icon === 'z';
    const bob = icon === 'z' ? Math.sin(time * 2) * 0.1 : Math.sin(time * 6) * 0.05;
    this.group.position.set(toWorld(pos.x), height + bob, toWorld(pos.y));
  }
}

/**
 * Where an NPC was last seen. Fades out over a few seconds once they leave your sight, so the
 * fog of war hides them without leaving you clueless.
 */
export class LastSeenGhost {
  readonly mesh: THREE.Mesh;
  private age = Infinity;

  constructor(scene: THREE.Scene, color: number, height: number) {
    this.mesh = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.2, height - 0.4, 3, 10),
      asOverlay(
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          depthTest: false,
        }),
      ),
    );
    this.mesh.position.y = height / 2;
    this.mesh.visible = false;
    this.mesh.renderOrder = 18;
    onOverlay(this.mesh);
    scene.add(this.mesh);
  }

  /**
   * From above it shows through walls (it marks a spot on the map). Seen from inside the
   * building, a wall in the way hides it like anything else.
   */
  throughWalls(on: boolean) {
    (this.mesh.material as THREE.MeshBasicMaterial).depthTest = !on;
  }

  /** Call every frame with the NPC's current visibility. */
  sync(pos: Vec2, visible: boolean, dt: number) {
    const mat = this.mesh.material as THREE.MeshBasicMaterial;
    if (visible) {
      this.age = 0;
      this.mesh.position.x = toWorld(pos.x);
      this.mesh.position.z = toWorld(pos.y);
      this.mesh.visible = false;
      return;
    }
    this.age += dt;
    const fade = 1 - this.age / 3.5;
    this.mesh.visible = fade > 0;
    mat.opacity = Math.max(0, fade) * 0.35;
  }
}
