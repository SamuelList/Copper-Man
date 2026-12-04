import { BALANCE } from '@core/content/balance';
import { PROPS } from '@core/content/props';
import { roomAt, tileAt } from '@core/level/asciiLevel';
import { mountSide } from '@core/level/footprint';
import type { LevelDef, RoomDef } from '@core/level/types';
import type { Footprint } from '@core/model/types';
import type { ShiftSession } from '@core/session/ShiftSession';
import * as THREE from 'three';
import { bake, batchStatic } from './batching';
import { mountRotation, toWorld } from './coords';
import type { Swing } from './doorSwing';
import { createFloorMaterial, wallDetailTexture } from './floorTexture';
import { buildInterior } from './interior';
import type { IsoCamera } from './isoCamera';
import { LightBaker } from './lightBaker';
import type { TileVisibility } from './occlusion';
import { GLOW, grainTexture, type MaterialKit } from './materials';
import {
  buildBush,
  buildCoworker,
  buildLampPost,
  buildLockedDoor,
  buildTree,
  buildVan,
  chalkboardSlice,
  DECOR,
  fireMaterial,
  FIXTURE_MODELS,
  PROP_MODELS,
} from './models';
import { buildOutdoors, HORIZON } from './outdoors';
import { PALETTE } from './palette';
import { fitShadowBox, shadowMapSize, type ShadowBox } from './shadowFit';

export const WALL_HEIGHT = 1.6;
const WALL_CUT_HEIGHT = 0.22;
/** Painted lower band on every wall (school wainscot): four of the wall's twelve courses. */
const DADO_HEIGHT = WALL_HEIGHT / 3;
/** Half-width of the see-through strip around the player (tiles). */
const CUT_HALF_WIDTH = 0.4;
/**
 * How far in front of the player a wall can still cover their feet: a wall's "shadow" toward the
 * camera at the true isometric angle (tan 35.26° = 1/√2), plus a little slack.
 */
const CUT_REACH = WALL_HEIGHT * Math.SQRT2 + 0.3;
/**
 * Half-size of the area around the view that gets real-time shadows (tiles), where nothing
 * better is known about what's on screen (first person).
 */
const SHADOW_EXTENT = 14;
const SHADOW_MAP = 2048;
const SHADOW_SQUARE: ShadowBox = {
  left: -SHADOW_EXTENT,
  right: SHADOW_EXTENT,
  bottom: -SHADOW_EXTENT,
  top: SHADOW_EXTENT,
};
/** Room left around what the view shows, for the soft edge of a shadow and the texel snap. */
const SHADOW_MARGIN = 0.75;
/** Direction the sun shines from (relative to what it lights). */
const SUN_OFFSET = new THREE.Vector3(-18, 34, -22);
/**
 * Even light, as a multiple of the environment's intensity, that makes a frame drawn without
 * the environment as bright as one drawn with it (measured in both views, in lit and dark
 * rooms and outdoors).
 */
const ENVIRONMENT_LIGHT = 4.5;
/** The even light from all around: open sky over the diorama, and the dark ground under it. */
const SKY_LIGHT = { above: 0xe3ecff, below: 0x40362c, intensity: 0.95 };
/**
 * The same light with the roof on: warm lamps and a pale ceiling above, and what a polished
 * floor gives back from below.
 */
const ROOM_LIGHT = { above: 0xfff3df, below: 0x6f6657, intensity: 1.2 };
/**
 * The air indoors, in first person: its colour in a fully lit room (a pale grey, so the far
 * end of a long hall fades into light rather than dark) and how thick it is, about a third
 * gone at 20 tiles.
 */
const ROOM_HAZE = { color: [0.86, 0.86, 0.83], density: 0.03 } as const;
/** The air out of doors: thinner, and the colour of the horizon. */
const OUTDOOR_HAZE = 0.011;

/**
 * Instanced walls that lower themselves when they would hide the player, with a painted
 * wainscot band and any decor hung on them sinking along.
 */
export class WallCutaway {
  readonly mesh: THREE.InstancedMesh;
  readonly dado: THREE.InstancedMesh;
  private readonly cols: Int16Array;
  private readonly rows: Int16Array;
  private readonly heights: Float32Array;
  /** Per wall, the walls to its +x, -x, +z and -z (-1 for none). */
  private readonly neighbours: Int32Array;
  /** Per wall, which of those sides are covered by a neighbour at least as tall (bit flags). */
  private readonly joined: THREE.InstancedBufferAttribute;
  private readonly byTile = new Map<string, number>();
  private readonly decor = new Map<number, THREE.Object3D[]>();
  private readonly matrix = new THREE.Matrix4();
  private readonly pos = new THREE.Vector3();
  private readonly quat = new THREE.Quaternion();
  private readonly scale = new THREE.Vector3();

  constructor(tiles: { col: number; row: number }[], kit: MaterialKit) {
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    geometry.translate(0, 0.5, 0);
    const side = kit.wall(PALETTE.wallSide, 0.78, true);
    const top = kit.get(PALETTE.wallTop, { roughness: 0.9 });
    // BoxGeometry groups: +x, -x, +y (top), -y, +z, -z
    this.mesh = new THREE.InstancedMesh(
      geometry,
      [side, side, top, side, side, side],
      tiles.length,
    );
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    const dadoGeometry = new THREE.BoxGeometry(1.012, 1, 1.012);
    dadoGeometry.translate(0, 0.5, 0);
    this.dado = new THREE.InstancedMesh(
      dadoGeometry,
      kit.wall(PALETTE.wallDado, 0.42, true, DADO_HEIGHT),
      tiles.length,
    );
    this.dado.receiveShadow = true;
    this.cols = Int16Array.from(tiles.map((t) => t.col));
    this.rows = Int16Array.from(tiles.map((t) => t.row));
    this.heights = new Float32Array(tiles.length).fill(WALL_HEIGHT);
    tiles.forEach((t, i) => this.byTile.set(`${t.col},${t.row}`, i));
    const at = (col: number, row: number) => this.byTile.get(`${col},${row}`) ?? -1;
    this.neighbours = Int32Array.from(
      tiles.flatMap((t) => [
        at(t.col + 1, t.row),
        at(t.col - 1, t.row),
        at(t.col, t.row + 1),
        at(t.col, t.row - 1),
      ]),
    );
    this.joined = new THREE.InstancedBufferAttribute(new Float32Array(tiles.length), 1);
    geometry.setAttribute('aJoined', this.joined);
    dadoGeometry.setAttribute('aJoined', this.joined);
    for (let i = 0; i < tiles.length; i++) this.write(i);
    this.join();
    this.mesh.instanceMatrix.needsUpdate = true;
    this.dado.instanceMatrix.needsUpdate = true;
  }

  /**
   * Work out which sides of each wall are hidden against a neighbour. A wall that has sunk
   * leaves the taller one beside it with a face showing, so this follows the heights.
   */
  private join() {
    const flags = this.joined.array;
    for (let i = 0; i < flags.length; i++) {
      const h = this.heights[i]! - 0.001;
      let covered = 0;
      for (let side = 0; side < 4; side++) {
        const n = this.neighbours[i * 4 + side]!;
        if (n >= 0 && this.heights[n]! >= h) covered |= 1 << side;
      }
      flags[i] = covered;
    }
    this.joined.needsUpdate = true;
  }

  /** Hang something on a wall tile so it sinks with the wall. */
  attach(col: number, row: number, obj: THREE.Object3D) {
    const i = this.byTile.get(`${col},${row}`);
    if (i === undefined) return;
    const list = this.decor.get(i) ?? [];
    list.push(obj);
    this.decor.set(i, list);
  }

  private write(i: number) {
    const h = this.heights[i]!;
    this.pos.set(this.cols[i]! + 0.5, 0, this.rows[i]! + 0.5);
    this.scale.set(1, h, 1);
    this.matrix.compose(this.pos, this.quat, this.scale);
    this.mesh.setMatrixAt(i, this.matrix);
    this.scale.set(1, DADO_HEIGHT * (h / WALL_HEIGHT), 1);
    this.matrix.compose(this.pos, this.quat, this.scale);
    this.dado.setMatrixAt(i, this.matrix);
    const hung = this.decor.get(i);
    if (hung) for (const o of hung) o.scale.y = h / WALL_HEIGHT;
  }

  /**
   * Lower only the walls that would hide the player: the ones in front of them (below them on
   * screen) whose silhouette actually covers them. Walls beside or behind stay up.
   *
   * The camera is orthographic, so the hidden region is a straight strip running from the player
   * toward the camera, about as wide as the player and as long as a wall's shadow on the floor.
   * `toCamera` is the ground-plane direction toward the camera; `across` is screen-right.
   * Pass `cutaway` false (first person: you're inside, nothing needs moving) to raise them all.
   */
  update(
    px: number,
    pz: number,
    toCamera: THREE.Vector2,
    across: THREE.Vector2,
    dt: number,
    cutaway = true,
  ) {
    const k = Math.min(1, dt * 10);
    // A unit tile reaches this far either side of its center along a diagonal axis.
    const halfTile = 0.5 * (Math.abs(across.x) + Math.abs(across.y));
    let changed = false;
    for (let i = 0; i < this.heights.length; i++) {
      const dx = this.cols[i]! + 0.5 - px;
      const dz = this.rows[i]! + 0.5 - pz;
      const depth = dx * toCamera.x + dz * toCamera.y;
      const lateral = Math.abs(dx * across.x + dz * across.y);
      const cut =
        cutaway && depth > 0 && depth - halfTile < CUT_REACH && lateral < halfTile + CUT_HALF_WIDTH;
      const target = cut ? WALL_CUT_HEIGHT : WALL_HEIGHT;
      const h = this.heights[i]!;
      if (Math.abs(h - target) < 0.001) continue;
      this.heights[i] = Math.abs(h - target) < 0.01 ? target : h + (target - h) * k;
      this.write(i);
      changed = true;
    }
    if (changed) {
      this.join();
      this.mesh.instanceMatrix.needsUpdate = true;
      this.dado.instanceMatrix.needsUpdate = true;
    }
  }
}

/** A rectangle of tiles, both corners included. */
interface TileSpan {
  col0: number;
  row0: number;
  col1: number;
  row1: number;
}

/** Something to hide when none of the tiles in its rectangle can be seen. */
interface Cullable extends TileSpan {
  object: THREE.Object3D;
}

export interface DoorView {
  id: string;
  root: THREE.Group;
  leaf: THREE.Group;
  /** Where the leaf is on its hinges, and how fast it's moving. */
  swing: Swing;
  /** Which way it opens: 1 toward its own +Z, -1 the other way (away from whoever opens it). */
  side: 1 | -1;
}

export interface World {
  walls: WallCutaway;
  doors: DoorView[];
  /** The baked light map (re-bake it when a door opens). */
  lights: LightBaker;
  /** The floor and what lies under it: hidden while its own reflection is drawn. */
  underfoot: THREE.Object3D[];
  /** Show a reflection in the floor (see FloorMirror); null turns it off. */
  reflect(texture: THREE.Texture | null, matrix: THREE.Matrix4, strength: number): void;
  /** Per-frame ambience: shadows follow the view, the boiler fire flickers, clouds drift. */
  update(focusX: number, focusZ: number, time: number): void;
  /**
   * Dress the world for a view. First person adds what you'd see from inside (ceilings, lamps,
   * sky, the land beyond the verge) and drops the fog of war, since what's on screen is simply
   * what's in sight; top-down is the open-roofed diorama.
   */
  setFirstPerson(on: boolean): void;
  /**
   * First person: draw only the scenery the eye could see (rooms it can see into, the outdoors
   * if any of it is in view). Pass null to draw everything again.
   */
  cull(seen: TileVisibility | null): void;
  /**
   * How sharp real-time shadows are, as the size of a square map over the standard area; 0
   * turns them off.
   */
  setShadows(size: number): void;
  /** Fine surface grain on scenery and on what the worker holds, or flat colour without it. */
  setGrain(on: boolean): void;
  /**
   * Shadows are only worked out for the patch of the world a view shows, from the ground to
   * the top of the walls (the crown of a tree outside simply goes without): pass the top-down
   * camera, which knows its own, or null for the standard area around the focus.
   */
  showShadows(view: Pick<IsoCamera, 'footprint'> | null): void;
  /** Free what the world owns beyond the scene's own meshes and materials. */
  dispose(): void;
}

/** Stable 0..1 per tile, so the same desk always gets the same book. */
const variantAt = (col: number, row: number) => {
  const h = Math.sin(col * 127.1 + row * 311.7) * 43758.5453;
  return h - Math.floor(h);
};

/** Build the static diorama for a level: floor, walls, furniture, fixtures, van, lights. */
export function buildWorld(
  scene: THREE.Scene,
  session: ShiftSession,
  kit: MaterialKit,
  renderer: THREE.WebGLRenderer,
): World {
  const { level } = session;
  const cols = level.cols;
  const rows = level.rows;
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  // Light first: every material below samples it.
  const lights = new LightBaker(renderer, session);
  kit.shading.uLightMap.value = lights.texture;
  kit.shading.uLightScale.value = lights.scale;
  const wallDetail = wallDetailTexture(anisotropy);
  kit.shading.uWallDetail.value = wallDetail;
  const grain = grainTexture(anisotropy);
  kit.shading.uGrain.value = grain;
  kit.shading.uGrainOn.value = 1;

  // Tabletop slab + grass verge.
  const margin = 3;
  const slab = new THREE.Mesh(
    new THREE.BoxGeometry(cols + margin * 2, 0.6, rows + margin * 2),
    new THREE.MeshStandardMaterial({ color: PALETTE.slab, roughness: 1 }),
  );
  // Top at -0.03: a little under the grass so the two never z-fight.
  slab.position.set(cols / 2, -0.33, rows / 2);
  slab.receiveShadow = true;
  scene.add(slab);
  const verge = new THREE.Mesh(
    new THREE.BoxGeometry(cols + margin * 2 - 0.2, 0.02, rows + margin * 2 - 0.2),
    kit.get(PALETTE.grass, { roughness: 1 }),
  );
  verge.position.set(cols / 2, -0.02, rows / 2);
  verge.receiveShadow = true;
  scene.add(verge);

  // Floor plan. Phones get smaller floor layers: they're short on texture memory.
  const coarsePointer = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const floorSurface = createFloorMaterial(
    level,
    kit.shading,
    coarsePointer ? 256 : 512,
    anisotropy,
    lights.lamps,
    WALL_HEIGHT,
    renderer.capabilities.getMaxAnisotropy(),
  );
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(cols, rows), floorSurface.material);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(cols / 2, 0, rows / 2);
  floor.receiveShadow = true;
  scene.add(floor);

  // Walls.
  const wallTiles: { col: number; row: number }[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (tileAt(level, col, row) === 'wall') wallTiles.push({ col, row });
    }
  }
  const walls = new WallCutaway(wallTiles, kit);
  scene.add(walls.mesh, walls.dado);

  // Everything that never moves is built, then merged into a few big meshes (batching.ts).
  const statics: THREE.Object3D[] = [];
  const place = (obj: THREE.Object3D, fp: Footprint, col: number, row: number) => {
    obj.position.set(col + 0.5, 0, row + 0.5);
    // Orientation comes from the same core rule that places the hitbox, so they always match.
    if (fp.anchor === 'wall') {
      const side = mountSide(level, col, row);
      if (side) obj.rotation.y = mountRotation(side);
      // No wall to hang on: core centres the hitbox on the tile, so centre the model too.
      else obj.position.z += 0.5 - fp.d / 2;
    }
    statics.push(obj);
  };
  for (const f of session.fixtures) {
    const build = FIXTURE_MODELS[f.def.id];
    if (build)
      place(build(kit, variantAt(f.tile.col, f.tile.row)), f.def.footprint, f.tile.col, f.tile.row);
  }
  for (const p of level.props) {
    const build = PROP_MODELS[p.defId];
    if (build) {
      const obj = build(kit, variantAt(p.tile.col, p.tile.row));
      place(obj, PROPS.get(p.defId).footprint, p.tile.col, p.tile.row);
    }
  }

  // Van across its tiles, facing the school.
  if (level.vanTiles.length) {
    const vc = level.vanTiles.map((t) => t.col);
    const vr = level.vanTiles.map((t) => t.row);
    const len = Math.max(...vc) - Math.min(...vc) + 1;
    const wid = Math.max(...vr) - Math.min(...vr) + 1;
    const van = buildVan(kit, len, wid);
    van.position.set(Math.min(...vc) + len / 2, 0, Math.min(...vr) + wid / 2);
    statics.push(van);
  }

  const coworker = buildCoworker(kit);
  coworker.position.set(toWorld(session.coworker.pos.x), 0, toWorld(session.coworker.pos.y));
  coworker.rotation.y = 0.4;
  statics.push(coworker);

  dressGrounds(level, kit, statics);
  // One batch per room (long hallways and the grounds in 12-tile stretches), so first person
  // can skip whole rooms it can't see into.
  const stretchOf = (x: number, z: number) => {
    const room = roomAt(level, Math.floor(x), Math.floor(z));
    if (!room || room.kind === 'exterior') return `${Math.floor(x / 12)},${Math.floor(z / 12)}`;
    const { col, row } = room.rect;
    return `${room.id}:${Math.floor((x - col) / 12)},${Math.floor((z - row) / 12)}`;
  };
  const batches = batchStatic(statics, kit, stretchOf);
  scene.add(batches);
  /** Scenery that can be skipped when its tiles are out of sight. */
  const cullable: Cullable[] = [];
  for (const mesh of batches.children as THREE.Mesh[]) {
    const { min, max } = mesh.geometry.boundingBox!;
    cullable.push({
      object: mesh,
      col0: min.x - 0.5,
      row0: min.z - 0.5,
      col1: max.x + 0.5,
      row1: max.z + 0.5,
    });
  }

  // Locked doors span the gap between their two wall neighbours (they swing, so no batching).
  // Every door the level locks gets one, whether or not it still is: an engine that takes over
  // a shift in progress finds some already opened, and they stand open rather than vanish.
  const lockable = new Set(level.doors.filter((d) => d.locked).map((d) => d.id));
  const doors: DoorView[] = session.doors
    .filter((d) => lockable.has(d.id))
    .map((d) => {
      const { root, leaf } = buildLockedDoor(kit, d.security);
      root.position.set(d.tile.col + 0.5, 0, d.tile.row + 0.5);
      const wallsLeftRight =
        tileAt(level, d.tile.col - 1, d.tile.row) === 'wall' &&
        tileAt(level, d.tile.col + 1, d.tile.row) === 'wall';
      root.rotation.y = wallsLeftRight ? 0 : Math.PI / 2;
      scene.add(root);
      const { col, row } = d.tile;
      cullable.push({ object: root, col0: col - 1, row0: row - 1, col1: col + 1, row1: row + 1 });
      return { id: d.id, root, leaf, swing: { at: d.locked ? 0 : 1, speed: 0 }, side: 1 };
    });

  const decor = hangDecor(level, walls, kit, scene);
  for (const { object, col, row } of decor.hung) {
    // Seen from the tile it faces.
    cullable.push({ object, col0: col, row0: row, col1: col, row1: row });
  }
  // What only someone standing in the room would see (the walls whose backs the diorama shows,
  // and the small things: switches, sockets, grilles) is drawn in first person alone, a batch
  // to each stretch of a room.
  const indoors = new THREE.Group();
  indoors.name = 'indoor-decor';
  indoors.visible = false;
  const stretches = new Map<string, { pieces: THREE.Object3D[]; tiles: TileSpan }>();
  for (const { object, col, row } of decor.inside) {
    const key = stretchOf(col + 0.5, row + 0.5);
    const stretch = stretches.get(key) ?? {
      pieces: [],
      tiles: { col0: col, row0: row, col1: col, row1: row },
    };
    stretches.set(key, stretch);
    stretch.pieces.push(object);
    const t = stretch.tiles;
    t.col0 = Math.min(t.col0, col);
    t.row0 = Math.min(t.row0, row);
    t.col1 = Math.max(t.col1, col);
    t.row1 = Math.max(t.row1, row);
  }
  for (const { pieces, tiles } of stretches.values()) {
    const batch = batchStatic(pieces, kit, Infinity);
    indoors.add(batch);
    cullable.push({ object: batch, ...tiles });
  }
  scene.add(indoors);
  const exteriors = level.rooms.filter((r) => r.kind === 'exterior').map((r) => r.rect);

  // Only seen from inside (see setFirstPerson).
  const interior = buildInterior(level, kit, lights.lamps, WALL_HEIGHT, anisotropy);
  const outdoors = buildOutdoors(level, kit, SUN_OFFSET);
  interior.visible = false;
  outdoors.group.visible = false;
  scene.add(interior, outdoors.group);
  // Distance haze, for first person only; at zero density it costs nothing to keep around.
  const haze = new THREE.FogExp2(HORIZON.getHex(), 0);
  scene.fog = haze;

  // Lighting: soft sky fill + a warm key light whose shadows follow the view.
  const sky = new THREE.HemisphereLight(SKY_LIGHT.above, SKY_LIGHT.below, SKY_LIGHT.intensity);
  scene.add(sky);
  // The studio environment lights the scene as well as reflecting in it. A device that goes
  // without it (see QualityGovernor) gets the same light from here, minus the reflections.
  const standIn = new THREE.AmbientLight(0xffffff, 0);
  scene.add(standIn);
  const sun = new THREE.DirectionalLight(0xfff0dc, 2.2);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { near: 1, far: 100 });
  /** How sharp the shadows are: the size of a square map over the standard area. */
  let shadowSize = SHADOW_MAP;
  /** The part of the sun's view that gets shadows: only what the camera can show. */
  const fitShadows = (box: ShadowBox) => {
    Object.assign(sun.shadow.camera, box);
    sun.shadow.camera.updateProjectionMatrix();
    const { x, y } = shadowMapSize(box, shadowSize, SHADOW_EXTENT);
    if (x === sun.shadow.mapSize.x && y === sun.shadow.mapSize.y) return;
    // A map of the wrong size gives its memory back straight away.
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
    sun.shadow.mapSize.set(x, y);
  };
  fitShadows(SHADOW_SQUARE);
  // The soft filter reads a few texels to every side; this much bias keeps a lit floor clear
  // of its own shadow across that spread.
  sun.shadow.bias = -0.0007;
  sun.shadow.normalBias = 0.025;
  sun.shadow.radius = 2.6;
  scene.add(sun, sun.target);

  // Boiler fire glow.
  const boilers = level.props.filter((p) => p.defId === 'boiler');
  let glow: THREE.PointLight | null = null;
  if (boilers.length) {
    const cx = boilers.reduce((s, b) => s + b.tile.col + 0.5, 0) / boilers.length;
    const cz = boilers.reduce((s, b) => s + b.tile.row + 0.5, 0) / boilers.length;
    glow = new THREE.PointLight(PALETTE.boilerGlow, 4, 7, 1.6);
    glow.position.set(cx, 1.0, cz + 0.8);
    scene.add(glow);
  }
  const fire = fireMaterial(kit);

  return {
    walls,
    doors,
    lights,
    underfoot: [slab, verge, floor, outdoors.ground],
    reflect: (texture, matrix, strength) => floorSurface.reflect(texture, matrix, strength),
    update(focusX, focusZ, time) {
      // Snap the shadow area to its texel grid so shadows don't shimmer as the view moves.
      const texel = (SHADOW_EXTENT * 2) / shadowSize;
      const x = Math.round(focusX / texel) * texel;
      const z = Math.round(focusZ / texel) * texel;
      sun.target.position.set(x, 0, z);
      sun.position.set(x + SUN_OFFSET.x, SUN_OFFSET.y, z + SUN_OFFSET.z);
      const flicker =
        0.75 +
        Math.sin(time * 9.1) * 0.12 +
        Math.sin(time * 23.7) * 0.08 +
        Math.sin(time * 3.3) * 0.1;
      fire.emissiveIntensity = GLOW * (0.7 + flicker * 0.6);
      if (glow) glow.intensity = 3.2 + flicker * 2;
      standIn.intensity = scene.environment ? 0 : ENVIRONMENT_LIGHT * scene.environmentIntensity;
      outdoors.update(time);
    },
    setFirstPerson(on) {
      interior.visible = on;
      indoors.visible = on;
      outdoors.group.visible = on;
      haze.density = on ? OUTDOOR_HAZE : 0;
      kit.shading.uHazeIndoors.value.set(...ROOM_HAZE.color, on ? ROOM_HAZE.density : 0);
      kit.shading.uHazeOutdoors.value.set(HORIZON.r, HORIZON.g, HORIZON.b, on ? OUTDOOR_HAZE : 0);
      const light = on ? ROOM_LIGHT : SKY_LIGHT;
      sky.color.setHex(light.above);
      sky.groundColor.setHex(light.below);
      sky.intensity = light.intensity;
      kit.shading.uFogOn.value = on ? 0 : 1;
      kit.shading.uRoofed.value = on ? 1 : 0;
      // Indoors the lamps should do the lighting, not an even glow from all around.
      scene.environmentIntensity = on ? 0.2 : 0.5;
    },
    cull(seen) {
      // Sky, far ground and distant trees: only if some of the outdoors is in view.
      const outside =
        !seen || exteriors.some((r) => seen.anyIn(r.col, r.row, r.col + r.w - 1, r.row + r.h - 1));
      outdoors.group.visible = interior.visible && outside;
      for (const c of cullable) {
        // Anything reaching past the edge of the map is out on the verge.
        const onVerge = c.col0 < 0 || c.row0 < 0 || c.col1 >= cols || c.row1 >= rows;
        c.object.visible =
          !seen || seen.anyIn(c.col0, c.row0, c.col1, c.row1) || (onVerge && outside);
      }
    },
    setGrain(on) {
      kit.shading.uGrainOn.value = on ? 1 : 0;
    },
    setShadows(size) {
      sun.castShadow = size > 0;
      if (size > 0) {
        shadowSize = size;
        const { left, right, bottom, top } = sun.shadow.camera;
        fitShadows({ left, right, bottom, top });
      } else {
        // No longer wanted: the map gives its memory back straight away.
        sun.shadow.map?.dispose();
        sun.shadow.map = null;
      }
    },
    showShadows(view) {
      fitShadows(
        view
          ? fitShadowBox(view.footprint([0, WALL_HEIGHT]), SUN_OFFSET, SHADOW_MARGIN)
          : SHADOW_SQUARE,
      );
    },
    dispose() {
      // The light owns its shadow map, which nothing else frees.
      sun.dispose();
      lights.dispose();
      floorSurface.dispose();
      wallDetail.dispose();
      grain.dispose();
      outdoors.dispose();
    },
  };
}

/** Trees, shrubs and lamp posts on the verge around the school. */
function dressGrounds(level: LevelDef, kit: MaterialKit, out: THREE.Object3D[]) {
  const { cols, rows } = level;
  const trees: [number, number, number][] = [
    [-1.4, 3, 1.1],
    [-1.6, 11, 0.9],
    [-1.3, 22, 1.2],
    [-1.5, 30, 1],
    [cols + 1.4, 4, 1],
    [cols + 1.6, 13, 1.15],
    [cols + 1.3, 22, 1],
    [cols + 1.5, 29, 0.95],
    [12, rows + 1.5, 1],
    [24, rows + 1.6, 1.15],
    [38, rows + 1.4, 1.1],
    [50, rows + 1.6, 0.9],
    [16, -1.5, 1],
    [34, -1.6, 1.1],
    [52, -1.4, 0.95],
  ];
  trees.forEach(([x, z, s], i) => {
    const tree = buildTree(kit, s, (i * 0.37) % 1);
    tree.position.set(x, 0, z);
    out.push(tree);
  });
  for (let i = 0; i < 18; i++) {
    const side = i % 3;
    const t = (i * 0.618) % 1;
    const bush = buildBush(kit, 0.7 + ((i * 7) % 5) * 0.12);
    if (side === 0) bush.position.set(-2.2 + t * 0.6, 0, 1 + t * (rows - 2));
    else if (side === 1) bush.position.set(9 + t * (cols - 10), 0, rows + 0.7 + t * 0.5);
    else bush.position.set(cols + 0.7 + t * 0.5, 0, 1 + t * (rows - 2));
    out.push(bush);
  }
  // Lamp posts along the parking lot.
  const parking = level.rooms.find((r) => r.kind === 'exterior');
  if (parking) {
    for (const row of [parking.rect.row + 3, parking.rect.row + 12, parking.rect.row + 24]) {
      const post = buildLampPost(kit);
      post.position.set(parking.rect.col + 0.4, 0, row);
      out.push(post);
    }
  }
}

const walkable = (level: LevelDef, col: number, row: number) => {
  const t = tileAt(level, col, row);
  return t === 'floor' || t === 'fixture' || t === 'prop';
};

const inBounds = (level: LevelDef, col: number, row: number) =>
  col >= 0 && row >= 0 && col < level.cols && row < level.rows;

/** Fixtures that stand or hang at chest height against their wall, where decor would clip. */
const WALL_FILLING_FIXTURES = new Set([
  'air-line',
  'toilet',
  'mop-sink',
  'drinking-fountain',
  'urinal',
  'hand-dryer',
  'electrical-panel',
  'trophy-case',
  'server-rack',
  'cooler-coils',
  'chiller',
]);

/** A side of a wall tile, named for the way it looks. */
type Face = 'south' | 'west' | 'north' | 'east';

/**
 * Where something hung on one face of a wall tile goes (the models face +z with their backs at
 * z = 0), and the tile it then looks into.
 */
const FACES: Record<Face, { x: number; z: number; turn: number; dc: number; dr: number }> = {
  south: { x: 0.5, z: 1, turn: 0, dc: 0, dr: 1 },
  north: { x: 0.5, z: 0, turn: Math.PI, dc: 0, dr: -1 },
  west: { x: 0, z: 0.5, turn: -Math.PI / 2, dc: -1, dr: 0 },
  east: { x: 1, z: 0.5, turn: Math.PI / 2, dc: 1, dr: 0 },
};

/** The face of a room's wall along each of its edges: the one that looks back into the room. */
const INWARD: Record<Face, Face> = { north: 'south', south: 'north', east: 'west', west: 'east' };

/** A piece of decor and the tile it's seen from. */
interface Hung {
  object: THREE.Object3D;
  col: number;
  row: number;
}

/**
 * Hang decor on the walls: windows outside, chalkboards and clocks in classrooms, notices and
 * posters in halls, a mirror over every sink.
 *
 * The diorama only ever shows a wall's south and west faces, so what hangs on those is `hung`:
 * drawn in both views, and sinking with its wall when the wall is cut away. The other two
 * faces, and the small things nobody could make out from above (switches, sockets, grilles,
 * alarms), are `inside`: placed but not yet in the scene, for the first-person view to batch.
 */
function hangDecor(
  level: LevelDef,
  walls: WallCutaway,
  kit: MaterialKit,
  scene: THREE.Scene,
): { hung: Hung[]; inside: Hung[] } {
  const hung: Hung[] = [];
  const inside: Hung[] = [];
  /** Tiles with something against the wall that decor would clip into. */
  const occupied = new Set<string>();
  for (const f of level.fixtures)
    if (WALL_FILLING_FIXTURES.has(f.defId)) occupied.add(`${f.tile.col},${f.tile.row}`);
  for (const p of level.props)
    if (PROPS.get(p.defId).height === 'tall') occupied.add(`${p.tile.col},${p.tile.row}`);
  /** Faces that already have something on them. */
  const taken = new Set<string>();
  const isTaken = (col: number, row: number, face: Face) => taken.has(`${col},${row},${face}`);

  /**
   * Hang on a face of wall tile (col, row), `shift` tiles to the right of its middle as you
   * look at it. `indoors` keeps it for first person even on a face the diorama shows; `low`
   * is down by the skirting, where it shares the wall with whatever else is on it.
   */
  const hang = (
    obj: THREE.Object3D,
    col: number,
    row: number,
    face: Face,
    { shift = 0, indoors = false, low = false } = {},
  ) => {
    const { x, z, turn, dc, dr } = FACES[face];
    // Flat against the wall, so its shadow would be invisible: skip the shadow pass.
    obj.traverse((o) => (o.castShadow = false));
    if (!low) taken.add(`${col},${row},${face}`);
    const piece = indoors || face === 'north' || face === 'east' ? obj : bake(obj, kit);
    piece.position.set(col + x + Math.cos(turn) * shift, 0, row + z - Math.sin(turn) * shift);
    piece.rotation.y = turn;
    const seenFrom = { object: piece, col: col + dc, row: row + dr };
    if (piece === obj) {
      inside.push(seenFrom);
      return;
    }
    walls.attach(col, row, piece);
    scene.add(piece);
    hung.push(seenFrom);
  };

  const outside = (col: number, row: number) =>
    !inBounds(level, col, row) || roomAt(level, col, row)?.kind === 'exterior';
  /** Is this wall tile part of a straight run (not a corner or a door jamb)? */
  const runsAlong = (col: number, row: number, dc: number, dr: number) =>
    tileAt(level, col - dc, row - dr) === 'wall' && tileAt(level, col + dc, row + dr) === 'wall';

  // Windows on the outside of the building.
  for (let row = 0; row < level.rows; row++) {
    for (let col = 0; col < level.cols; col++) {
      if (tileAt(level, col, row) !== 'wall' || (col + row) % 2) continue;
      const southOut = outside(col, row + 1) && !outside(col, row - 1);
      const westOut = outside(col - 1, row) && !outside(col + 1, row);
      if (southOut && runsAlong(col, row, 1, 0)) hang(DECOR.window!(kit, 0), col, row, 'south');
      else if (westOut && runsAlong(col, row, 0, 1)) hang(DECOR.window!(kit, 0), col, row, 'west');
    }
  }

  // A mirror over every sink, on the wall the sink is plumbed into.
  for (const f of level.fixtures) {
    if (f.defId !== 'sink') continue;
    const side = mountSide(level, f.tile.col, f.tile.row);
    if (!side) continue;
    const face = INWARD[side];
    const { dc, dr } = FACES[face];
    hang(DECOR.mirror!(kit, 0), f.tile.col - dc, f.tile.row - dr, face);
  }

  for (const room of level.rooms) {
    if (room.kind === 'exterior') continue;
    /** Free faces along one of the room's walls, in order. */
    const along = (edge: Face) =>
      facesAlong(level, room, edge).filter(([c, r]) => {
        const face = INWARD[edge];
        const { dc, dr } = FACES[face];
        return !occupied.has(`${c + dc},${r + dr}`) && !isTaken(c, r, face);
      });
    /** Every `step`th of those faces from the `first`, taking turns through `kinds`. */
    const dress = (edge: Face, first: number, step: number, kinds: readonly string[]) => {
      let n = 0;
      along(edge).forEach(([c, r], i) => {
        if (i < first || (i - first) % step) return;
        hang(DECOR[kinds[n++ % kinds.length]!]!(kit, variantAt(c, r)), c, r, INWARD[edge]);
      });
    };
    const north = along('north');
    const east = along('east');
    const v = (c: number, r: number) => variantAt(c, r);

    switch (room.kind) {
      case 'classroom': {
        const mid = room.rect.col + Math.floor(room.rect.w / 2);
        const span = [mid - 1, mid, mid + 1];
        const board = span.every((c) => north.some(([nc]) => nc === c));
        if (board) {
          span.forEach((c, i) =>
            hang(chalkboardSlice(kit, i, span.length), c, room.rect.row - 1, 'south'),
          );
          hang(DECOR.clock!(kit, 0), mid, room.rect.row - 1, 'south');
        }
        east.forEach(([c, r], i) => i % 4 === 1 && hang(DECOR.poster!(kit, v(c, r)), c, r, 'west'));
        // The back of the room: coats, and the class's work pinned up.
        dress('south', 1, 3, ['hooks', 'bulletin', 'poster']);
        dress('west', 1, 3, ['poster', 'bulletin']);
        break;
      }
      case 'hallway': {
        const cycle = ['bulletin', 'poster', 'poster', 'clock'] as const;
        north.forEach(([c, r], i) => {
          if (i === 0) hang(DECOR.exit!(kit, 0), c, r, 'south');
          else if (i % 3 === 0)
            hang(DECOR[cycle[(i / 3) % cycle.length]!]!(kit, v(c, r)), c, r, 'south');
        });
        east.forEach(([c, r], i) => {
          if (i % 4 === 2) hang(DECOR[cycle[((i / 4) % 3) | 0]!]!(kit, v(c, r)), c, r, 'west');
        });
        dress('south', 2, 3, ['poster', 'bulletin', 'poster', 'clock']);
        dress('west', 1, 4, ['bulletin', 'poster']);
        break;
      }
      case 'lounge':
        north.forEach(([c, r], i) => {
          if (i % 3 === 1) hang(DECOR[i % 2 ? 'poster' : 'bulletin']!(kit, v(c, r)), c, r, 'south');
        });
        dress('south', 1, 3, ['poster', 'bulletin']);
        dress('west', 1, 4, ['clock', 'poster']);
        break;
      case 'boiler':
      case 'mechanical':
        north.forEach(([c, r], i) => i % 4 === 1 && hang(DECOR.warning!(kit, 0), c, r, 'south'));
        dress('south', 2, 4, ['warning']);
        dress('west', 1, 4, ['warning']);
        break;
      case 'office':
        north.forEach(([c, r], i) => {
          if (i === 3) hang(DECOR.portrait!(kit, 0), c, r, 'south');
          else if (i === 6) hang(DECOR.clock!(kit, 0), c, r, 'south');
        });
        dress('south', 1, 3, ['bulletin', 'poster']);
        dress('west', 1, 3, ['poster']);
        break;
      case 'library':
        north.forEach(([c, r], i) => i % 3 === 1 && hang(DECOR.poster!(kit, 0), c, r, 'south'));
        east.forEach(([c, r], i) => i % 3 === 1 && hang(DECOR.clock!(kit, 0), c, r, 'west'));
        dress('south', 1, 3, ['poster', 'bulletin']);
        dress('west', 1, 3, ['poster']);
        break;
      case 'lab':
        north.forEach(([c, r], i) => {
          if (i === 4) hang(DECOR.periodic!(kit, 0), c, r, 'south');
          else if (i % 5 === 1) hang(DECOR.poster!(kit, v(c, r)), c, r, 'south');
        });
        dress('south', 1, 4, ['poster', 'warning', 'bulletin']);
        dress('west', 1, 3, ['poster']);
        break;
      case 'gym':
        north.forEach(
          ([c, r], i) => i % 3 === 0 && hang(DECOR.banner!(kit, v(c, r)), c, r, 'south'),
        );
        east.forEach(([c, r], i) => i % 5 === 2 && hang(DECOR.clock!(kit, 0), c, r, 'west'));
        dress('south', 1, 3, ['banner']);
        dress('west', 2, 4, ['banner', 'poster']);
        break;
      case 'cafeteria':
        north.forEach(([c, r], i) => {
          if (i === 7) hang(DECOR.menu!(kit, 0), c, r, 'south');
          else if (i % 4 === 1) hang(DECOR.poster!(kit, v(c, r)), c, r, 'south');
        });
        dress('south', 1, 4, ['poster', 'bulletin']);
        dress('west', 1, 4, ['poster', 'clock']);
        break;
      case 'kitchen':
        dress('south', 1, 4, ['warning', 'menu']);
        dress('west', 1, 4, ['clock']);
        break;
    }
  }

  // The rest is for first person only.
  const only = { indoors: true };
  const plainFloor = (col: number, row: number) => tileAt(level, col, row) === 'floor';
  const indoorRoom = (col: number, row: number) => {
    const room = roomAt(level, col, row);
    return room && room.kind !== 'exterior' ? room : null;
  };

  // A light switch by every door, on the latch side as you come in.
  for (const door of level.doors) {
    const { col, row } = door.tile;
    const acrossWall = runsAlong(col, row, 1, 0);
    const sides: [number, number, Face][] = acrossWall
      ? [
          [col + 1, row, 'south'],
          [col - 1, row, 'north'],
        ]
      : [
          [col, row - 1, 'east'],
          [col, row + 1, 'west'],
        ];
    for (const [c, r, face] of sides) {
      const { dc, dr } = FACES[face];
      if (tileAt(level, c, r) !== 'wall' || !plainFloor(c + dc, r + dr)) continue;
      if (!indoorRoom(c + dc, r + dr) || isTaken(c, r, face)) continue;
      // Toward the door frame: on each of these faces the door is to the left of the wall tile.
      hang(DECOR.switch!(kit, 0), c, r, face, { ...only, shift: -0.34 });
    }
  }

  // Daylight in the rooms that have an outside wall (and the light to show for it).
  const edges: Face[] = ['north', 'east', 'south', 'west'];
  for (const room of level.rooms) {
    const light = room.light ?? BALANCE.light.byRoomKind[room.kind];
    if (room.kind === 'exterior' || room.kind === 'restroom' || room.kind === 'closet') continue;
    if (light < 0.6) continue;
    for (const edge of edges) {
      const face = INWARD[edge];
      const { dc, dr } = FACES[face];
      for (const [c, r] of facesAlong(level, room, edge)) {
        if ((c + r) % 2 || !outside(c - dc, r - dr) || !runsAlong(c, r, dr, dc)) continue;
        if (occupied.has(`${c + dc},${r + dr}`) || isTaken(c, r, face)) continue;
        hang(DECOR.daylight!(kit, 0), c, r, face, only);
      }
    }
  }

  // Grilles, sockets, alarms and extinguishers, spaced around each room.
  for (const room of level.rooms) {
    if (room.kind === 'exterior') continue;
    let n = Math.floor(variantAt(room.rect.col, room.rect.row) * 5);
    const busy = room.kind === 'hallway' || room.kind === 'cafeteria' || room.kind === 'gym';
    const risky = room.kind === 'lab' || room.kind === 'kitchen' || room.kind === 'boiler';
    let extinguisher = risky || room.kind === 'mechanical';
    for (const edge of edges) {
      const face = INWARD[edge];
      const { dc, dr } = FACES[face];
      for (const [c, r] of facesAlong(level, room, edge)) {
        n++;
        if (occupied.has(`${c + dc},${r + dr}`)) continue;
        const open = plainFloor(c + dc, r + dr);
        if (n % 5 === 2 && open)
          hang(DECOR.outlet!(kit, 0), c, r, face, { ...only, low: true, shift: 0.3 });
        if (isTaken(c, r, face)) continue;
        if (extinguisher && open && n % 3 === 0) {
          hang(DECOR.extinguisher!(kit, 0), c, r, face, only);
          extinguisher = false;
        } else if (busy && open && n % 14 === 6) hang(DECOR.alarm!(kit, 0), c, r, face, only);
        else if (busy && open && n % 14 === 12) hang(DECOR.extinguisher!(kit, 0), c, r, face, only);
        else if (n % 7 === 4) hang(DECOR.vent!(kit, 0), c, r, face, only);
      }
    }
  }
  return { hung, inside };
}

/** Wall tiles along one edge of a room whose inward face has floor in front of it. */
function facesAlong(level: LevelDef, room: RoomDef, edge: Face): [number, number][] {
  const { col, row, w, h } = room.rect;
  const out: [number, number][] = [];
  const across = edge === 'north' || edge === 'south';
  // The wall line, and the line of floor just inside it.
  const wall =
    edge === 'north' ? row - 1 : edge === 'south' ? row + h : edge === 'west' ? col - 1 : col + w;
  const floor =
    edge === 'north' ? row : edge === 'south' ? row + h - 1 : edge === 'west' ? col : col + w - 1;
  const from = across ? col : row;
  const count = across ? w : h;
  for (let i = from; i < from + count; i++) {
    const [wc, wr] = across ? [i, wall] : [wall, i];
    const [fc, fr] = across ? [i, floor] : [floor, i];
    if (tileAt(level, wc, wr) === 'wall' && walkable(level, fc, fr)) out.push([wc, wr]);
  }
  return out;
}
