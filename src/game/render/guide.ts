import { TILE_SIZE } from '@core/content/balance';
import type { Vec2 } from '@core/model/types';
import { marksAlong, progressAlong, routeLength } from '@core/systems/guidance';
import * as THREE from 'three';
import { toWorld } from './coords';
import { onOverlay } from './layers';
import { asOverlay } from './materials';
import { CHEVRON, CHEVRON_FILL, headingAt, inflate, ribbon, soften } from './trailMath';

/** The last chevron stops this short of the goal (pixels), and the arrow at the end this short. */
const SHORT_OF_GOAL = TILE_SIZE * 0.55;
const ARROW_SHORT = TILE_SIZE * 0.42;
/** How fast they run toward the goal, pixels per second. */
const FLOW = TILE_SIZE * 0.55;
/** How far above the floor they're drawn, tiles. */
const LIFT = 0.035;
/** The most chevrons any view draws. */
const MAX_MARKS = 12;

/** A colour and how solid it is: red, green, blue (above 1 glows), alpha. */
type Paint = readonly [number, number, number, number];

/** How the trail is drawn for a view. */
export interface TrailStyle {
  /** How far ahead of your feet the first chevron is, tiles. */
  near: number;
  /** Their size, and how much longer than wide they're drawn. */
  scale: number;
  stretch: number;
  /** How far apart they are, tiles, and how many of them at most. */
  spacing: number;
  marks: number;
  /** The chevron itself, the thin line round it, and the edge outside that. */
  fill: Paint;
  line: Paint;
  rim: Paint;
  /** How strongly the edge spills out past itself, 0 to 1 of its own alpha. */
  halo: number;
  /** The arrow that finishes the trail where it reaches what it leads to. */
  arrow: Paint;
}

/**
 * From above they're small on the screen: copper, with a dark edge so they show on a pale
 * floor. From eye height they're squashed flat by the angle you see them at, so they're drawn
 * bigger, much longer than wide (as arrows painted on a road are) and further apart, pale
 * with a lit edge that carries down a long hall.
 */
export const TRAIL_STYLES = {
  iso: {
    near: 0.7,
    scale: 0.75,
    stretch: 1,
    spacing: 0.6,
    marks: 12,
    fill: [1.08, 0.8, 0.44, 1],
    line: [0, 0, 0, 0.72],
    rim: [0, 0, 0, 0.72],
    halo: 0.5,
    arrow: [1.08, 0.8, 0.44, 0.95],
  },
  fps: {
    near: 1.55,
    scale: 0.78,
    stretch: 1.6,
    spacing: 0.85,
    marks: 9,
    fill: [1.02, 0.95, 0.8, 0.82],
    line: [0.1, 0.12, 0.14, 0.55],
    rim: [0.95, 1.5, 1.7, 0.95],
    halo: 0.42,
    arrow: [1.15, 1.45, 1.55, 0.85],
  },
} as const satisfies Record<string, TrailStyle>;

/**
 * A chevron is its outline four times over, each a little bigger than the last: the shape
 * itself, a thin line round it, the edge, and where the edge's glow has faded to nothing.
 */
const RINGS = [CHEVRON, inflate(CHEVRON, 0.012), inflate(CHEVRON, 0.04), inflate(CHEVRON, 0.1)];
const CORNERS = CHEVRON.length;
/** What a point of a chevron is painted with. */
type Coat = 'fill' | 'line' | 'rim' | 'halo' | 'clear';
/** Every point of one chevron: which ring it's on, which corner of it, and its paint. */
const POINTS: { ring: number; corner: number; coat: Coat }[] = [];
/** And the triangles over them: the glow, the edge, the line, then the chevron on top. */
const TRIANGLES: number[] = [];
{
  const band = (outer: number, inner: number, outside: Coat, inside: Coat) => {
    const base = POINTS.length;
    for (let i = 0; i < CORNERS; i++) POINTS.push({ ring: outer, corner: i, coat: outside });
    for (let i = 0; i < CORNERS; i++) POINTS.push({ ring: inner, corner: i, coat: inside });
    for (let i = 0; i < CORNERS; i++) {
      const j = (i + 1) % CORNERS;
      TRIANGLES.push(base + i, base + j, base + CORNERS + j);
      TRIANGLES.push(base + i, base + CORNERS + j, base + CORNERS + i);
    }
  };
  band(3, 2, 'clear', 'halo');
  band(2, 1, 'rim', 'rim');
  band(1, 0, 'line', 'line');
  const base = POINTS.length;
  for (let i = 0; i < CORNERS; i++) POINTS.push({ ring: 0, corner: i, coat: 'fill' });
  for (const i of CHEVRON_FILL) TRIANGLES.push(base + i);
}

/** The arrow at the end: how long it is (pixels), and what it's made of (tiles). */
const ARROW = {
  length: TILE_SIZE * 1.6,
  steps: 16,
  half: 0.022,
  glow: 0.07,
  head: 0.34,
  barb: 0.17,
};
/** Across the ribbon: nothing, the line's two edges, nothing. And three points of arrowhead. */
const ARROW_POINTS = ARROW.steps * 4 + 3;
const ARROW_INDICES = (ARROW.steps - 1) * 18 + 3;

const smooth = (t: number) => {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
};

/**
 * The way to go, drawn on the floor: a run of chevrons from your feet toward whatever the guide
 * suggests, flowing the way you should walk, and where the walk ends, an arrow that bends round
 * the last corner to point at the thing itself. One mesh, rewritten each frame (it's a few
 * hundred triangles), so it costs a single draw call however long the walk.
 */
export class GuideTrail {
  readonly mesh: THREE.Mesh;
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  /** Where the chevrons start in the buffers: the arrow comes first. */
  private readonly marksAt = ARROW_POINTS;

  constructor() {
    const points = ARROW_POINTS + MAX_MARKS * POINTS.length;
    this.positions = new Float32Array(points * 3);
    this.colors = new Float32Array(points * 4);
    const index: number[] = [];
    for (let i = 0; i < ARROW.steps - 1; i++) {
      for (let lane = 0; lane < 3; lane++) {
        const a = i * 4 + lane;
        index.push(a, a + 1, a + 5, a, a + 5, a + 4);
      }
    }
    const head = ARROW.steps * 4;
    index.push(head, head + 1, head + 2);
    for (let m = 0; m < MAX_MARKS; m++) {
      const base = this.marksAt + m * POINTS.length;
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
          // It's a sign, not a thing in the hall: the haze of a long corridor doesn't dim it.
          fog: false,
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
    const spacing = style.spacing * TILE_SIZE;
    const first = walked + style.near * TILE_SIZE;
    const reach = style.marks * spacing;
    if (!route || length - ARROW_SHORT <= walked + TILE_SIZE * 0.5) {
      this.mesh.visible = false;
      return;
    }
    // The arrow covers the end of the walk, once that's within reach of the chevrons.
    const arrowEnd = length - ARROW_SHORT;
    const arrowStart = Math.max(walked + TILE_SIZE * 0.4, arrowEnd - ARROW.length);
    const arrow =
      smooth((first + reach - arrowStart) / (TILE_SIZE * 2)) *
      smooth((arrowEnd - arrowStart) / (TILE_SIZE * 0.7) - 0.4);
    const shown = arrow > 0.01 && this.drawArrow(route, arrowStart, arrowEnd, arrow, style);

    // The chevrons stop for the arrow, or short of the goal.
    const end = shown ? arrowStart - spacing * 0.3 : length - SHORT_OF_GOAL;
    // They slide forward one spacing and start over: the same picture, so it never jumps.
    const slide = (time * FLOW) % spacing;
    const marks = end > first ? marksAlong(route, first + slide, spacing, style.marks) : [];
    let drawn = 0;
    for (const mark of marks) {
      if (mark.along > end) break;
      const ahead = mark.along - first;
      // In from nothing at your feet, out to nothing at the far end and before the goal.
      const alpha =
        smooth(ahead / (spacing * 0.45) + 0.1) *
        (1 - smooth((ahead - (reach - spacing * 2.5)) / (spacing * 2.5))) *
        smooth((end - mark.along) / (spacing * 0.6) + 0.35);
      const cos = Math.cos(mark.heading);
      const sin = Math.sin(mark.heading);
      const x = toWorld(mark.x);
      const z = toWorld(mark.y);
      let v = this.marksAt + drawn * POINTS.length;
      for (const point of POINTS) {
        const [along, across] = RINGS[point.ring]![point.corner]!;
        const lx = along * style.scale * style.stretch;
        const lz = across * style.scale;
        this.positions[v * 3] = x + lx * cos - lz * sin;
        this.positions[v * 3 + 1] = LIFT;
        this.positions[v * 3 + 2] = z + lx * sin + lz * cos;
        const paint =
          point.coat === 'fill' ? style.fill : point.coat === 'line' ? style.line : style.rim;
        const solid = point.coat === 'clear' ? 0 : point.coat === 'halo' ? style.halo : 1;
        this.colors[v * 4] = paint[0];
        this.colors[v * 4 + 1] = paint[1];
        this.colors[v * 4 + 2] = paint[2];
        this.colors[v * 4 + 3] = paint[3] * solid * alpha;
        v++;
      }
      drawn++;
    }
    this.mesh.visible = shown || drawn > 0;
    if (!this.mesh.visible) return;
    const geometry = this.mesh.geometry;
    // The arrow's triangles come first: start past them when there's no arrow.
    geometry.setDrawRange(
      shown ? 0 : ARROW_INDICES,
      (shown ? ARROW_INDICES : 0) + drawn * TRIANGLES.length,
    );
    geometry.attributes.position!.needsUpdate = true;
    geometry.attributes.color!.needsUpdate = true;
  }

  /** The last of the route as a thin line with an arrowhead, its corners rounded. */
  private drawArrow(
    route: readonly Vec2[],
    start: number,
    end: number,
    alpha: number,
    style: TrailStyle,
  ): boolean {
    const step = (end - start) / (ARROW.steps - 1);
    const sampled = marksAlong(route, start, step * 0.9999, ARROW.steps);
    if (sampled.length < ARROW.steps) return false;
    const path = soften(
      sampled.map((m) => [toWorld(m.x), toWorld(m.y)] as const),
      10,
    );
    const line = ribbon(path, ARROW.half * style.scale);
    const glow = ribbon(path, ARROW.glow * style.scale);
    const [r, g, b, a] = style.arrow;
    const put = (v: number, at: readonly [number, number], solid: number) => {
      this.positions[v * 3] = at[0];
      this.positions[v * 3 + 1] = LIFT;
      this.positions[v * 3 + 2] = at[1];
      this.colors[v * 4] = r;
      this.colors[v * 4 + 1] = g;
      this.colors[v * 4 + 2] = b;
      this.colors[v * 4 + 3] = a * solid * alpha;
    };
    for (let i = 0; i < ARROW.steps; i++) {
      // It grows out of nothing at its tail.
      const body = smooth(i / (ARROW.steps * 0.45));
      put(i * 4, glow.left[i]!, 0);
      put(i * 4 + 1, line.left[i]!, body);
      put(i * 4 + 2, line.right[i]!, body);
      put(i * 4 + 3, glow.right[i]!, 0);
    }
    const last = ARROW.steps - 1;
    const tip = path[last]!;
    const [dx, dy] = headingAt(path, last);
    const head = ARROW.head * style.scale;
    const barb = ARROW.barb * style.scale;
    const v = ARROW.steps * 4;
    put(v, [tip[0] + dx * head * 0.62, tip[1] + dy * head * 0.62], 1);
    put(v + 1, [tip[0] - dx * head * 0.38 - dy * barb, tip[1] - dy * head * 0.38 + dx * barb], 1);
    put(v + 2, [tip[0] - dx * head * 0.38 + dy * barb, tip[1] - dy * head * 0.38 - dx * barb], 1);
    return true;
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
