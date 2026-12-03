import { TILE_SIZE } from '@core/content/balance';
import type { Vec2 } from '@core/model/types';
import { marksAlong, progressAlong, routeLength } from '@core/systems/guidance';
import * as THREE from 'three';
import { toWorld } from './coords';
import { onOverlay } from './layers';
import { asOverlay } from './materials';

/** How many chevrons the trail has, and how far apart they are (pixels). */
const MARKS = 12;
const SPACING = TILE_SIZE * 0.6;
/** The last one stops this short of the goal. */
const SHORT_OF_GOAL = TILE_SIZE * 0.55;
/** How fast they run toward the goal, pixels per second. */
const FLOW = TILE_SIZE * 0.55;
/** How far above the floor they're drawn, tiles. */
const LIFT = 0.035;
/** A warm, pale copper, and how solid the dark edge painted under it is. */
const COLOR = [1.08, 0.8, 0.44] as const;
const EDGE_ALPHA = 0.72;

/** How the trail is drawn for a view. */
export interface TrailStyle {
  /** How far ahead of your feet the first chevron is, tiles. */
  near: number;
  /** Their size, and how much longer than wide they're drawn. */
  scale: number;
  stretch: number;
}

/**
 * From above they're small on the screen, so they're drawn big. From eye height the nearest
 * ones fill the bottom of the view and all of them are squashed flat, so they start further
 * off, smaller, and longer.
 */
export const TRAIL_STYLES = {
  iso: { near: 0.7, scale: 1.3, stretch: 1 },
  fps: { near: 1.25, scale: 0.78, stretch: 1.6 },
} as const satisfies Record<string, TrailStyle>;

/**
 * One chevron, pointing along +x, as two bands meeting at the tip (tiles). The second ring of
 * points is the same shape a little bigger: a dark edge, so it shows on a pale floor too.
 */
const SHAPE: readonly (readonly [number, number])[] = [
  [0.13, 0],
  [-0.03, 0.15],
  [-0.12, 0.15],
  [0.04, 0],
  [-0.03, -0.15],
  [-0.12, -0.15],
];
const EDGE: readonly (readonly [number, number])[] = [
  [0.175, 0],
  [-0.01, 0.185],
  [-0.165, 0.185],
  [-0.005, 0],
  [-0.01, -0.185],
  [-0.165, -0.185],
];
/** The two bands, as triangles over those six points. */
const TRIANGLES = [0, 1, 2, 0, 2, 3, 0, 3, 5, 0, 5, 4];
const POINTS_PER_MARK = SHAPE.length + EDGE.length;

const smooth = (t: number) => {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
};

/**
 * The way to go, drawn on the floor: a run of chevrons from your feet toward whatever the guide
 * suggests, flowing the way you should walk. One mesh, rewritten each frame (it's a few dozen
 * triangles), so it costs a single draw call however long the walk.
 */
export class GuideTrail {
  readonly mesh: THREE.Mesh;
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;

  constructor() {
    this.positions = new Float32Array(MARKS * POINTS_PER_MARK * 3);
    this.colors = new Float32Array(MARKS * POINTS_PER_MARK * 4);
    const index: number[] = [];
    for (let m = 0; m < MARKS; m++) {
      const base = m * POINTS_PER_MARK;
      // The edge first, so the chevron itself is drawn over it.
      for (const i of TRIANGLES) index.push(base + SHAPE.length + i);
      for (const i of TRIANGLES) index.push(base + i);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 4));
    geometry.setIndex(index);
    this.mesh = new THREE.Mesh(
      geometry,
      asOverlay(
        new THREE.MeshBasicMaterial({
          vertexColors: true,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      ),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.visible = false;
    onOverlay(this.mesh);
  }

  /** Draw the next stretch of `route` (map pixels, as the session gives it) ahead of `from`. */
  update(route: readonly Vec2[] | null, from: Vec2, time: number, style: TrailStyle) {
    const length = route ? routeLength(route) : 0;
    const walked = route ? progressAlong(route, from) : 0;
    const end = length - SHORT_OF_GOAL;
    const first = walked + style.near * TILE_SIZE;
    if (!route || end <= first) {
      this.mesh.visible = false;
      return;
    }
    // They slide forward one spacing and start over: the same picture, so it never jumps.
    const slide = (time * FLOW) % SPACING;
    const marks = marksAlong(route, first + slide, SPACING, MARKS);
    const reach = MARKS * SPACING;
    let drawn = 0;
    for (const mark of marks) {
      if (mark.along > end) break;
      const ahead = mark.along - first;
      // In from nothing at your feet, out to nothing at the far end and before the goal.
      const alpha =
        smooth(ahead / (SPACING * 1.6)) *
        (1 - smooth((ahead - (reach - SPACING * 3)) / (SPACING * 3))) *
        smooth((end - mark.along) / (SPACING * 0.8) + 0.35);
      const cos = Math.cos(mark.heading);
      const sin = Math.sin(mark.heading);
      const x = toWorld(mark.x);
      const z = toWorld(mark.y);
      let v = drawn * POINTS_PER_MARK;
      for (const [points, edge] of [
        [SHAPE, false],
        [EDGE, true],
      ] as const) {
        for (const [along, across] of points) {
          const lx = along * style.scale * style.stretch;
          const lz = across * style.scale;
          this.positions[v * 3] = x + lx * cos - lz * sin;
          this.positions[v * 3 + 1] = edge ? LIFT : LIFT + 0.004;
          this.positions[v * 3 + 2] = z + lx * sin + lz * cos;
          this.colors[v * 4] = edge ? 0 : COLOR[0];
          this.colors[v * 4 + 1] = edge ? 0 : COLOR[1];
          this.colors[v * 4 + 2] = edge ? 0 : COLOR[2];
          this.colors[v * 4 + 3] = edge ? alpha * EDGE_ALPHA : alpha;
          v++;
        }
      }
      drawn++;
    }
    this.mesh.visible = drawn > 0;
    if (!drawn) return;
    const geometry = this.mesh.geometry;
    geometry.setDrawRange(0, drawn * TRIANGLES.length * 2);
    geometry.attributes.position!.needsUpdate = true;
    geometry.attributes.color!.needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/**
 * A marker over the place the guide is sending you: a small arrowhead that bobs above it. Walls
 * hide it, as they'd hide the thing itself.
 */
export class GoalBeacon {
  readonly sprite: THREE.Sprite;
  private readonly texture: THREE.CanvasTexture;

  constructor() {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(32, 54);
    ctx.lineTo(10, 14);
    ctx.lineTo(32, 24);
    ctx.lineTo(54, 14);
    ctx.closePath();
    ctx.lineWidth = 9;
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.stroke();
    ctx.fillStyle = '#ffd08a';
    ctx.fill();
    this.texture = new THREE.CanvasTexture(c);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.sprite = new THREE.Sprite(
      asOverlay(new THREE.SpriteMaterial({ map: this.texture, transparent: true })),
    );
    this.sprite.renderOrder = 19;
    this.sprite.visible = false;
    onOverlay(this.sprite);
  }

  /** Hover over a spot (world units); `size` is its width in tiles. */
  show(x: number, y: number, z: number, size: number, time: number) {
    this.sprite.visible = true;
    this.sprite.position.set(x, y + Math.sin(time * 3.2) * 0.05, z);
    this.sprite.scale.setScalar(size);
  }

  hide() {
    this.sprite.visible = false;
  }

  dispose() {
    this.texture.dispose();
    this.sprite.material.dispose();
  }
}

/** The most glints drawn at once. */
const GLINTS = 40;
/** How big a glint is on screen, CSS pixels. */
const GLINT_SIZE = 20;

/**
 * A glint of copper on each thing that's worth stripping right now, so they can be told from
 * the furniture at a glance. One draw call for the lot.
 */
export class ScrapGlints {
  readonly points: THREE.Points;
  private readonly positions = new Float32Array(GLINTS * 3);
  private readonly colors = new Float32Array(GLINTS * 3);
  private readonly texture: THREE.CanvasTexture;
  private count = 0;

  constructor() {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    // A four-pointed star: a soft core and two thin crossed rays.
    const core = ctx.createRadialGradient(32, 32, 0, 32, 32, 14);
    core.addColorStop(0, 'rgba(255,255,255,1)');
    core.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = core;
    ctx.fillRect(0, 0, 64, 64);
    for (const [w, h] of [
      [30, 2.2],
      [2.2, 30],
    ] as const) {
      const ray = ctx.createRadialGradient(32, 32, 0, 32, 32, 30);
      ray.addColorStop(0, 'rgba(255,255,255,0.95)');
      ray.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = ray;
      ctx.beginPath();
      ctx.ellipse(32, 32, w, h, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    this.texture = new THREE.CanvasTexture(c);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));
    geometry.setDrawRange(0, 0);
    this.points = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({
        map: this.texture,
        vertexColors: true,
        size: GLINT_SIZE,
        sizeAttenuation: false,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
      }),
    );
    this.points.frustumCulled = false;
    this.points.renderOrder = 18;
    onOverlay(this.points);
  }

  /** Points are sized in device pixels: keep them the same size on screen at any sharpness. */
  fit(pixelRatio: number) {
    (this.points.material as THREE.PointsMaterial).size = GLINT_SIZE * pixelRatio;
  }

  /** Where the glints are (world units). Only as many as there's room for are kept. */
  place(spots: readonly { x: number; y: number; z: number }[]) {
    this.count = Math.min(GLINTS, spots.length);
    for (let i = 0; i < this.count; i++) {
      const spot = spots[i]!;
      this.positions[i * 3] = spot.x;
      this.positions[i * 3 + 1] = spot.y;
      this.positions[i * 3 + 2] = spot.z;
    }
    this.points.geometry.setDrawRange(0, this.count);
    this.points.geometry.attributes.position!.needsUpdate = true;
  }

  /** Each one catches the light in its own time. */
  update(time: number) {
    if (this.count === 0) return;
    for (let i = 0; i < this.count; i++) {
      // Keyed to where it is, so a glint keeps its rhythm as others come and go.
      const phase = this.positions[i * 3]! * 2.4 + this.positions[i * 3 + 2]! * 3.7;
      const flash = Math.max(0, Math.sin(time * 2.1 + phase)) ** 8;
      const glow = 0.12 + flash * 1.15;
      this.colors[i * 3] = glow * 1.0;
      this.colors[i * 3 + 1] = glow * 0.72;
      this.colors[i * 3 + 2] = glow * 0.36;
    }
    this.points.geometry.attributes.color!.needsUpdate = true;
  }

  dispose() {
    this.texture.dispose();
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}
