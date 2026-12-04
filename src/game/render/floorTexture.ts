import { FIXTURES } from '@core/content/fixtures';
import { PROPS } from '@core/content/props';
import { roomAt, tileAt, lightAt } from '@core/level/asciiLevel';
import { footprintBox, mountSide } from '@core/level/footprint';
import type { LevelDef, RoomKind } from '@core/level/types';
import * as THREE from 'three';
import { ceilingGlow, FITTING_PEAK, roomRects, type Lamp, type PlanImage } from './lighting';
import { shadeWithWorld, type WorldShading } from './materials';
import { css, FLOORS } from './palette';

/**
 * The floor. Each kind of room has its own material (linoleum, planks, ceramic tile, carpet,
 * concrete…), painted once into a layer of a texture array that repeats every two tiles, so
 * it stays sharp from a few centimetres away in first person as well as from the diorama
 * camera. A one-texel-per-tile map says which layer each tile uses; a relief layer gives every
 * material its own gloss and grooves; and a low-resolution paint map carries what doesn't
 * repeat: contact shadows along the walls, parking stripes, court lines and room names.
 */

export type FloorKind = RoomKind | 'doorway';

/** Layer order of the texture arrays. */
export const FLOOR_KINDS: readonly FloorKind[] = [
  'exterior',
  'hallway',
  'classroom',
  'restroom',
  'closet',
  'lounge',
  'boiler',
  'office',
  'library',
  'lab',
  'gym',
  'cafeteria',
  'kitchen',
  'mechanical',
  'doorway',
];

/** Pattern units per tile (patterns are drawn in these units). */
const PX = 32;
/** Tiles each layer covers before repeating. */
const LAYER_TILES = 2;
/** Paint map pixels per tile. */
const PAINT_RES = 24;
/** Texels per tile of the picture of the ceiling's lamps that polished floors reflect. */
const GLOW_RES = 16;
/**
 * How strongly a floor mirrors the lamps over it (at a glancing angle, fully polished). Well
 * over 1: a real lamp is far brighter than anything the screen can show it as, and its
 * reflection is the one place that shows.
 */
const LAMP_REFLECTION = 3.2;
/**
 * The share of that light a scuffed wax throws wide of the reflection instead: the soft glare
 * around each streak, which is there at any angle.
 */
const LAMP_HAZE = 0.07;

type Ctx = CanvasRenderingContext2D;

interface Surface {
  /** Base roughness: low is glossy (waxed linoleum, varnish), high is matt (carpet). */
  roughness: number;
  /** How deep the grooves read. */
  bump: number;
  /** Fine grain: speckle in the colour and pitting in the relief. */
  grain: number;
  /** Planks: each board gets its own tint. */
  planks?: boolean;
}

const SURFACES: Record<FloorKind, Surface> = {
  exterior: { roughness: 0.94, bump: 1.2, grain: 0.5 },
  hallway: { roughness: 0.15, bump: 0.7, grain: 0.06 },
  classroom: { roughness: 0.46, bump: 0.9, grain: 0.1, planks: true },
  restroom: { roughness: 0.2, bump: 1.3, grain: 0.03 },
  closet: { roughness: 0.75, bump: 0.9, grain: 0.3 },
  lounge: { roughness: 0.96, bump: 0.6, grain: 0.28 },
  boiler: { roughness: 0.82, bump: 1, grain: 0.22 },
  office: { roughness: 0.96, bump: 0.6, grain: 0.26 },
  library: { roughness: 0.96, bump: 0.6, grain: 0.26 },
  lab: { roughness: 0.3, bump: 1, grain: 0.04 },
  gym: { roughness: 0.2, bump: 0.7, grain: 0.07, planks: true },
  cafeteria: { roughness: 0.32, bump: 1, grain: 0.04 },
  kitchen: { roughness: 0.4, bump: 1.2, grain: 0.08 },
  mechanical: { roughness: 0.8, bump: 1, grain: 0.32 },
  doorway: { roughness: 0.45, bump: 1.2, grain: 0.06 },
};

/** Colour of one tile of a room kind. */
function tilePattern(ctx: Ctx, kind: FloorKind, x: number, y: number, col: number, row: number) {
  const [base, accent] = FLOORS[kind];
  ctx.fillStyle = css(base);
  ctx.fillRect(x, y, PX, PX);
  ctx.fillStyle = css(accent);
  switch (kind) {
    case 'hallway': {
      // Big checker linoleum, with years of dirt in the joints.
      if ((col + row) % 2 === 0) ctx.fillRect(x, y, PX, PX);
      ctx.fillStyle = 'rgba(52,46,38,0.5)';
      ctx.fillRect(x, y, PX, 0.5);
      ctx.fillRect(x, y, 0.5, PX);
      break;
    }
    case 'classroom': {
      for (let i = 0; i < 4; i++) ctx.fillRect(x, y + i * 8, PX, 1);
      ctx.fillRect(x + ((col * 7 + row * 3) % 4) * 8, y, 1, 8);
      ctx.fillRect(x + ((col * 5 + row) % 4) * 8, y + 16, 1, 8);
      break;
    }
    case 'restroom': {
      for (let i = 0; i < 4; i++) {
        ctx.fillRect(x + i * 8, y, 1, PX);
        ctx.fillRect(x, y + i * 8, PX, 1);
      }
      break;
    }
    case 'lounge': {
      for (let i = 0; i < 4; i++)
        for (let j = 0; j < 4; j++) ctx.fillRect(x + 3 + i * 8, y + 3 + j * 8, 2, 2);
      break;
    }
    case 'boiler': {
      ctx.fillRect(x, y, PX, 1);
      ctx.fillRect(x, y, 1, PX);
      for (let i = 0; i < 6; i++)
        ctx.fillRect(x + ((i * 11 + col * 3) % PX), y + ((i * 7 + row * 5) % PX), 2, 2);
      break;
    }
    case 'office':
    case 'library': {
      // Carpet: fine flecks.
      for (let i = 0; i < 10; i++)
        ctx.fillRect(x + ((i * 13 + col * 5) % PX), y + ((i * 19 + row * 7) % PX), 1, 1);
      break;
    }
    case 'lab':
    case 'cafeteria': {
      // Checkerboard of small tiles.
      for (let i = 0; i < 4; i++)
        for (let j = 0; j < 4; j++) if ((i + j) % 2 === 0) ctx.fillRect(x + i * 8, y + j * 8, 8, 8);
      break;
    }
    case 'gym': {
      // Maple boards (the court lines are in the paint map).
      for (let i = 0; i < 4; i++) ctx.fillRect(x, y + i * 8, PX, 1);
      break;
    }
    case 'kitchen': {
      for (let i = 0; i < 2; i++) {
        ctx.fillRect(x + i * 16, y, 1, PX);
        ctx.fillRect(x, y + i * 16, PX, 1);
      }
      break;
    }
    case 'doorway': {
      ctx.fillRect(x, y + 2, PX, 3);
      ctx.fillRect(x, y + PX - 5, PX, 3);
      break;
    }
  }
}

/** Relief of one tile: mid grey is level, darker is a groove, lighter stands proud. */
function tileRelief(ctx: Ctx, kind: FloorKind, x: number, y: number, col: number, row: number) {
  ctx.fillStyle = '#808080';
  ctx.fillRect(x, y, PX, PX);
  ctx.fillStyle = '#2c2c2c';
  switch (kind) {
    case 'hallway':
    case 'boiler': {
      // Seams between big squares.
      ctx.fillRect(x, y, PX, 0.6);
      ctx.fillRect(x, y, 0.6, PX);
      break;
    }
    case 'classroom': {
      for (let i = 0; i < 4; i++) ctx.fillRect(x, y + i * 8, PX, 0.7);
      ctx.fillRect(x + ((col * 7 + row * 3) % 4) * 8, y, 0.7, 8);
      ctx.fillRect(x + ((col * 5 + row) % 4) * 8, y + 16, 0.7, 8);
      break;
    }
    case 'gym': {
      for (let i = 0; i < 4; i++) ctx.fillRect(x, y + i * 8, PX, 0.5);
      break;
    }
    case 'restroom':
    case 'lab':
    case 'cafeteria': {
      // Grout between small tiles.
      for (let i = 0; i < 4; i++) {
        ctx.fillRect(x + i * 8, y, 0.9, PX);
        ctx.fillRect(x, y + i * 8, PX, 0.9);
      }
      break;
    }
    case 'kitchen': {
      for (let i = 0; i < 2; i++) {
        ctx.fillRect(x + i * 16, y, 1.1, PX);
        ctx.fillRect(x, y + i * 16, PX, 1.1);
      }
      break;
    }
    case 'doorway': {
      // Metal threshold strips stand proud of the floor.
      ctx.fillStyle = '#d0d0d0';
      ctx.fillRect(x, y + 2, PX, 3);
      ctx.fillRect(x, y + PX - 5, PX, 3);
      break;
    }
    default:
      break;
  }
}

/** Repeatable noise, 0..1, from integer coordinates. */
function hash(x: number, y: number, seed: number) {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth noise, 0..1, that repeats every `period` cells (so textures tile). */
function valueNoise(x: number, y: number, period: number, seed: number) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const corner = (cx: number, cy: number) => hash(cx % period, cy % period, seed);
  const top = corner(x0, y0) * (1 - sx) + corner(x0 + 1, y0) * sx;
  const bottom = corner(x0, y0 + 1) * (1 - sx) + corner(x0 + 1, y0 + 1) * sx;
  return top * (1 - sy) + bottom * sy;
}

function paintLayer(size: number, draw: (ctx: Ctx, col: number, row: number) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.scale(size / (LAYER_TILES * PX), size / (LAYER_TILES * PX));
  for (let row = 0; row < LAYER_TILES; row++)
    for (let col = 0; col < LAYER_TILES; col++) draw(ctx, col, row);
  return ctx.getImageData(0, 0, size, size).data;
}

export interface FloorLayers {
  /** Colour per floor kind. */
  albedo: THREE.DataArrayTexture;
  /** r: roughness, gb: surface slope (normal map), a: unused. */
  detail: THREE.DataArrayTexture;
}

/**
 * Paint every floor kind into its layer. `size` is pixels per layer (a layer spans two tiles):
 * 512 on desktops, 256 where memory is tight.
 */
export function createFloorLayers(size: number, anisotropy: number): FloorLayers {
  const count = FLOOR_KINDS.length;
  const { albedo, detail } = paintedLayers(size);
  const array = (data: Uint8Array, colorSpace: THREE.ColorSpace) => {
    const texture = new THREE.DataArrayTexture(data, size, size, count);
    texture.format = THREE.RGBAFormat;
    texture.colorSpace = colorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = anisotropy;
    texture.needsUpdate = true;
    return texture;
  };
  return {
    albedo: array(albedo, THREE.SRGBColorSpace),
    detail: array(detail, THREE.NoColorSpace),
  };
}

/** The painted pixels, per layer size. They never change, so every shift after the first reuses them. */
const painted = new Map<number, { albedo: Uint8Array; detail: Uint8Array }>();

function paintedLayers(size: number) {
  let layers = painted.get(size);
  if (!layers) painted.set(size, (layers = paintFloorLayers(size)));
  return layers;
}

function paintFloorLayers(size: number) {
  const count = FLOOR_KINDS.length;
  const albedo = new Uint8Array(size * size * 4 * count);
  const detail = new Uint8Array(size * size * 4 * count);
  const height = new Float32Array(size * size);
  const perTile = size / LAYER_TILES;

  FLOOR_KINDS.forEach((kind, layer) => {
    const surface = SURFACES[kind];
    const colour = paintLayer(size, (ctx, col, row) =>
      tilePattern(ctx, kind, col * PX, row * PX, col, row),
    );
    const relief = paintLayer(size, (ctx, col, row) =>
      tileRelief(ctx, kind, col * PX, row * PX, col, row),
    );
    const offset = layer * size * size * 4;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        // Grain: per-pixel speckle, plus a soft mottle so big areas aren't uniform.
        const fine = hash(x, y, layer) - 0.5;
        const mottle = valueNoise((x / size) * 12, (y / size) * 12, 12, layer + 31) - 0.5;
        let tint = 1 + fine * surface.grain * 0.35 + mottle * surface.grain * 0.3;
        if (surface.planks) {
          // Each board (a quarter of a tile wide) has its own shade.
          const board = Math.floor((y / perTile) * 4);
          tint *= 0.93 + hash(board, 0, layer + 7) * 0.14;
        }
        for (let c = 0; c < 3; c++) {
          albedo[offset + i * 4 + c] = Math.max(
            0,
            Math.min(255, Math.round(colour[i * 4 + c]! * tint)),
          );
        }
        albedo[offset + i * 4 + 3] = 255;
        height[i] = relief[i * 4]! / 255 + fine * surface.grain * 0.5;
      }
    }

    // Slopes of the relief (wrapping, so layers tile seamlessly) become the normal map.
    const wrap = (v: number) => (v + size) % size;
    const at = (x: number, y: number) => height[wrap(y) * size + wrap(x)]!;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        const dx = (at(x + 1, y) - at(x - 1, y)) * surface.bump;
        const dy = (at(x, y + 1) - at(x, y - 1)) * surface.bump;
        const h = height[i]!;
        // Grooves hold dirt (rougher); raised metal strips are polished.
        const rough = surface.roughness + (0.5 - h) * 0.7 + (hash(x, y, layer + 3) - 0.5) * 0.08;
        detail[offset + i * 4] = Math.round(Math.max(0.04, Math.min(1, rough)) * 255);
        detail[offset + i * 4 + 1] = Math.round(Math.max(0, Math.min(1, 0.5 - dx)) * 255);
        detail[offset + i * 4 + 2] = Math.round(Math.max(0, Math.min(1, 0.5 - dy)) * 255);
        detail[offset + i * 4 + 3] = 255;
      }
    }
  });
  return { albedo, detail };
}

/** One texel per tile: which floor layer it uses. */
export function createKindMap(level: LevelDef): THREE.DataTexture {
  const data = new Uint8Array(level.cols * level.rows);
  for (let row = 0; row < level.rows; row++) {
    for (let col = 0; col < level.cols; col++) {
      const tile = tileAt(level, col, row);
      const kind: FloorKind =
        tile === 'door' || tile === 'lockedDoor'
          ? 'doorway'
          : (roomAt(level, col, row)?.kind ?? 'hallway');
      data[row * level.cols + col] = FLOOR_KINDS.indexOf(kind);
    }
  }
  const texture = new THREE.DataTexture(data, level.cols, level.rows, THREE.RedFormat);
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

/**
 * What's painted on the floor and doesn't repeat, as three masks: red is the soft shadow where
 * floor meets wall, green is light paint (parking stripes, court lines, room names on dark
 * floors) and blue is dark stencilling (room names on light floors).
 */
export function createFloorPaint(level: LevelDef): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = level.cols * PAINT_RES;
  canvas.height = level.rows * PAINT_RES;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(PAINT_RES / PX, PAINT_RES / PX);
  ctx.globalCompositeOperation = 'lighter';

  wallShadows(ctx, level);
  standingShadows(ctx, level);

  // Parking stripes either side of the van.
  ctx.fillStyle = '#00ff00';
  if (level.vanTiles.length) {
    const cols = level.vanTiles.map((t) => t.col);
    const rows = level.vanTiles.map((t) => t.row);
    const c0 = Math.min(...cols) - 1;
    const c1 = Math.max(...cols) + 2;
    for (const r of [Math.min(...rows) - 1, Math.max(...rows) + 2])
      ctx.fillRect(c0 * PX, r * PX - 2, (c1 - c0) * PX, 4);
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const room of level.rooms) {
    const { col, row, w, h } = room.rect;
    if (room.kind === 'gym') {
      // Court lines across the boards.
      ctx.fillStyle = 'rgb(0,235,0)';
      for (let r = row; r < row + h; r++)
        if (r % 9 === 4) ctx.fillRect(col * PX, r * PX + 14, w * PX, 3);
    }
    // Room names, painted faintly like floor stencils.
    if (room.kind === 'hallway' || room.kind === 'exterior') continue;
    ctx.font = `bold ${Math.min(30, ((w * PX) / room.name.length) * 1.3)}px system-ui, sans-serif`;
    ctx.fillStyle = lightAt(level, col, row) < 0.5 ? 'rgb(0,34,0)' : 'rgb(0,0,36)';
    ctx.fillText(room.name.toUpperCase(), (col + w / 2) * PX, (row + h / 2) * PX);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 4;
  return texture;
}

/**
 * Where the floor meets a wall: a soft contact shadow (ambient occlusion, painted once),
 * darkest at the wall and gone a third of a tile out, and under it the wider, fainter band of
 * dirt the mop never quite reaches.
 */
function wallShadows(ctx: Ctx, level: LevelDef) {
  const isWall = (c: number, r: number) => tileAt(level, c, r) === 'wall';
  const shade = (x0: number, y0: number, x1: number, y1: number, depth: number) => {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, `rgb(${depth},0,0)`);
    g.addColorStop(1, 'rgb(0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(
      Math.min(x0, x1),
      Math.min(y0, y1),
      Math.abs(x1 - x0) || PX,
      Math.abs(y1 - y0) || PX,
    );
  };
  for (const { reach, depth } of [
    { reach: PX * 0.36, depth: 92 },
    { reach: PX * 0.95, depth: 30 },
  ]) {
    for (let row = 0; row < level.rows; row++) {
      for (let col = 0; col < level.cols; col++) {
        if (isWall(col, row)) continue;
        const x = col * PX;
        const y = row * PX;
        if (isWall(col, row - 1)) shade(x, y, x, y + reach, depth);
        if (isWall(col, row + 1)) shade(x, y + PX, x, y + PX - reach, depth);
        if (isWall(col - 1, row)) shade(x, y, x + reach, y, depth);
        if (isWall(col + 1, row)) shade(x + PX, y, x + PX - reach, y, depth);
      }
    }
  }
}

/**
 * The same for whatever stands on the floor: lockers, heaters, desks and bins each sit in a
 * soft shadow of their own, widest and faintest at its edge. Drawn from the footprint, which
 * is where core says the thing is.
 */
function standingShadows(ctx: Ctx, level: LevelDef) {
  const standing = [
    ...level.props.map((p) => ({ tile: p.tile, footprint: PROPS.get(p.defId).footprint })),
    ...level.fixtures.map((f) => ({ tile: f.tile, footprint: FIXTURES.get(f.defId).footprint })),
  ];
  // Rings laid over one another: each adds a little, so the middle is darkest.
  const rings = [
    { reach: 0.04, shade: 30 },
    { reach: 0.09, shade: 22 },
    { reach: 0.15, shade: 15 },
    { reach: 0.22, shade: 9 },
    { reach: 0.36, shade: 8 },
  ];
  for (const { tile, footprint } of standing) {
    // Out in the sun, things cast their own shadows.
    if (roomAt(level, tile.col, tile.row)?.kind === 'exterior') continue;
    const side = mountSide(level, tile.col, tile.row);
    const box = footprintBox(footprint, tile.col, tile.row, side, PX);
    for (const { reach, shade } of rings) {
      const r = reach * PX;
      ctx.fillStyle = `rgb(${shade},0,0)`;
      const x = box.minX - r;
      const y = box.minY - r;
      const w = box.maxX - box.minX + r * 2;
      const h = box.maxY - box.minY + r * 2;
      ctx.beginPath();
      // (Older iPhones have no roundRect: square corners will do there.)
      if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
      else ctx.rect(x, y, w, h);
      ctx.fill();
    }
  }
}

const FLOOR_DECLARATIONS = /* glsl */ `
uniform sampler2D uKindMap;
uniform sampler2D uFloorPaint;
uniform mediump sampler2DArray uFloorAlbedo;
uniform mediump sampler2DArray uFloorDetail;
uniform sampler2D uMirror;
uniform mat4 uMirrorMatrix;
uniform float uMirrorStrength;
uniform sampler2D uCeilingGlow;
uniform sampler2D uRoomRects;
uniform float uSheen;
uniform sampler2D uGrain;
uniform float uGrainOn;
vec2 copperFloorSlope;

float copperHash( vec2 p ) {
  return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
}
// Smooth blotches, 0..1, a unit across.
float copperBlotch( vec2 p ) {
  vec2 cell = floor( p );
  vec2 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix(
    mix( copperHash( cell ), copperHash( cell + vec2( 1.0, 0.0 ) ), f.x ),
    mix( copperHash( cell + vec2( 0.0, 1.0 ) ), copperHash( cell + vec2( 1.0, 1.0 ) ), f.x ),
    f.y );
}
// Specks of grit, 0..1: one to a unit square at most, each where it happened to land, and in
// only as many of the squares as its share says.
float copperSpeck( vec2 p, float share ) {
  vec2 cell = floor( p );
  vec2 spot = 0.3 + 0.4 * vec2( copperHash( cell + 3.7 ), copperHash( cell + 9.1 ) );
  float size = 0.07 + 0.2 * copperHash( cell + 5.9 );
  return step( 1.0 - share, copperHash( cell + 17.3 ) ) * ( 1.0 - smoothstep( size * 0.5, size, length( fract( p ) - spot ) ) );
}
// The room a tile is in, as its rectangle on the plan (see roomRects).
vec4 copperRoom( vec2 at ) {
  return floor( texture2D( uRoomRects, ( floor( at ) + 0.5 ) / uMapSize ) * 255.0 + 0.5 );
}
float copperWithin( vec2 p, vec4 room ) {
  vec2 inside = step( room.xy, p ) * step( p, room.zw );
  return inside.x * inside.y * step( 0.5, room.z );
}
// The same, for something out of focus: fading over the wall rather than stopping at it.
float copperAbout( vec2 p, vec4 room ) {
  vec2 inside = min( p - room.xy, room.zw - p );
  return smoothstep( -0.7, 0.7, min( inside.x, inside.y ) ) * step( 0.5, room.z );
}
`;

const FLOOR_SURFACE = /* glsl */ `
{
  vec2 copperTile = vCopperPos.xz;
  float copperKind = floor( texture2D( uKindMap, copperTile / uMapSize ).r * 255.0 + 0.5 );
  vec3 copperLayer = vec3( copperTile / ${LAYER_TILES}.0, copperKind );
  vec4 copperDetail = texture( uFloorDetail, copperLayer );
  diffuseColor.rgb = texture( uFloorAlbedo, copperLayer ).rgb;
  roughnessFactor = copperDetail.r;
  // No polished floor is evenly polished: feet dull it in some places, the mop leaves it
  // wetter-looking in others, and the dull patches are the grubby ones. (Laid out in the
  // world, so the pattern never repeats with the tiles.)
  float copperPolish = 1.0 - smoothstep( 0.3, 0.6, roughnessFactor );
  float copperWear = copperBlotch( copperTile * 0.83 + 3.1 ) * 0.5 + copperBlotch( copperTile * 2.9 ) * 0.32 + copperBlotch( copperTile * vec2( 3.1, 11.0 ) ) * 0.18;
  roughnessFactor = clamp( roughnessFactor + ( copperWear - 0.42 ) * 0.4 * copperPolish, 0.045, 1.0 );
  // The same grain everything else wears, laid over the floor a few tiles to the repeat and
  // askew to them: mottled where it's been walked on, with the odd scuff.
  float copperMottle = ( texture2D( uGrain, mat2( 0.26, 0.17, -0.17, 0.26 ) * copperTile + 0.17 ).r - 0.5 ) * uGrainOn;
  // The grubbiest of it has an edge, where dirty water dried, and the mottle frays that edge.
  // (Seen from inside the room, that is, where the floor is most of the view. From above the
  // same floor is a few pixels a tile.)
  float copperSeen = 0.35 + 0.65 * uRoofed;
  float copperDried = smoothstep( 0.525, 0.6, copperWear - copperMottle * 0.8 ) * copperSeen;
  diffuseColor.rgb *= 1.0 - ( 0.3 * smoothstep( 0.4, 0.9, copperWear ) + 0.14 * copperDried ) * copperPolish;
  diffuseColor.rgb *= 1.0 + copperMottle * copperPolish * copperSeen;
  // And up close there's grit trodden into the wax: specks, gathered where it's grubbiest. They
  // are smaller than a pixel a few steps off, so they fade out before they can shimmer.
  float copperNearby = 1.0 - smoothstep( 0.006, 0.024, fwidth( copperTile.x ) + fwidth( copperTile.y ) );
  if ( copperNearby > 0.0 ) {
    float copperShare = clamp( copperWear * 2.0 - 0.55, 0.08, 0.85 );
    float copperGrit = max( copperSpeck( copperTile * 19.0 + 4.1, copperShare ), copperSpeck( copperTile * 43.0, copperShare ) * 0.8 );
    diffuseColor.rgb *= 1.0 - 0.42 * copperGrit * ( 0.35 + 0.65 * copperWear ) * copperPolish * copperNearby;
  }
  vec3 copperPaint = texture2D( uFloorPaint, vec2( copperTile.x / uMapSize.x, 1.0 - copperTile.y / uMapSize.y ) ).rgb;
  // A room's name stencilled on its floor is there to be read from above; from inside the room
  // it's a few stray marks seen edge on. What's left is the heavy paint: court lines in the gym
  // and the parking bay outside.
  float copperLined = max( step( abs( copperKind - ${FLOOR_KINDS.indexOf('gym')}.0 ), 0.5 ), step( copperKind, 0.5 ) );
  copperPaint.g = mix( copperPaint.g, max( copperPaint.g - 0.14, 0.0 ) * 1.16 * copperLined, uRoofed );
  copperPaint.b *= 1.0 - uRoofed;
  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.8, 0.76, 0.64 ), copperPaint.g );
  diffuseColor.rgb *= ( 1.0 - copperPaint.r ) * ( 1.0 - copperPaint.b );
  roughnessFactor = mix( roughnessFactor, 0.6, copperPaint.g );
  copperFloorSlope = copperDetail.gb * 2.0 - 1.0;
  normal = normalize( normal + ( viewMatrix * vec4( copperFloorSlope.x, 0.0, copperFloorSlope.y, 0.0 ) ).xyz * 1.3 );
}
`;

/**
 * What a polished floor reflects. Glossier floors reflect more and more sharply, grooves bend
 * the picture, and like any waxed floor it's strongest at a glancing angle.
 *
 * The room itself comes from the mirrored camera (see FloorMirror), where a device can afford
 * to draw it; elsewhere the floor makes do with the plain sheen of a lit ceiling. The ceiling's
 * lamps are worked out here instead, the same on every device: the line from the eye bounces
 * off the floor up to the ceiling, where `uCeilingGlow` says what hangs. A floor that isn't a
 * perfect mirror scatters that line up and down far more than side to side, which is what
 * draws each lamp out into a streak toward you: three looks along the scatter, each one
 * stretched (by the sampler's own anisotropic filter) to cover its share of it. Wax that has
 * been walked on also throws a share of the light much wider (`LAMP_HAZE`): a fourth look, far
 * out of focus, which is the soft glare a streak sits in.
 */
const FLOOR_REFLECTION = /* glsl */ `
{
  float copperGloss = 1.0 - roughnessFactor;
  copperGloss *= copperGloss;
  if ( copperGloss > 0.01 ) {
    float copperGlance = 1.0 - saturate( dot( geometryViewDir, normal ) );
    float copperFresnel = 0.06 + 0.94 * pow( copperGlance, 5.0 );
    if ( uMirrorStrength > 0.0 ) {
      vec4 copperMirrorAt = uMirrorMatrix * vec4( vCopperPos, 1.0 );
      vec2 copperMirrorUv = copperMirrorAt.xy / copperMirrorAt.w + copperFloorSlope * 0.012;
      float copperBlur = roughnessFactor * 6.0;
      // Smeared up and down the screen, as a waxed floor smears whatever stands on it.
      vec2 copperSmudge = vec2( 0.0, roughnessFactor * 0.16 * copperGlance );
      vec3 copperReflected = textureLod( uMirror, copperMirrorUv, copperBlur ).rgb * 0.5
        + textureLod( uMirror, copperMirrorUv + copperSmudge, copperBlur + 1.0 ).rgb * 0.25
        + textureLod( uMirror, copperMirrorUv - copperSmudge, copperBlur + 1.0 ).rgb * 0.25;
      outgoingLight += min( copperReflected, vec3( 6.0 ) ) * copperFresnel * copperGloss * uMirrorStrength;
    }
    // Only under a roof is there a ceiling to see.
    if ( copperRoof > 0.0 ) {
      vec3 copperTilt = normalize( vec3( copperFloorSlope.x * 0.3, 1.0, copperFloorSlope.y * 0.3 ) );
      vec3 copperBack = reflect( normalize( vCopperPos - cameraPosition ), copperTilt );
      vec2 copperHere = vCopperPos.xz;
      float copperScatter = 0.008 + roughnessFactor * roughnessFactor * 1.1;
      vec4 copperRoomHere = copperRoom( copperHere );
      vec2 copperGo = copperBack.xz * ( CEILING_HEIGHT / max( copperBack.y, 0.03 ) );
      vec4 copperRoomThere = copperRoom( copperHere + copperGo );
      // Where the line leaves this room: straight into the next (two halls crossing), or is
      // there a wall in the way?
      vec2 copperSafe = vec2( abs( copperGo.x ) < 1e-4 ? 1e-4 : copperGo.x, abs( copperGo.y ) < 1e-4 ? 1e-4 : copperGo.y );
      vec2 copperWhen = ( mix( copperRoomHere.xy, copperRoomHere.zw, step( 0.0, copperSafe ) ) - copperHere ) / copperSafe;
      vec2 copperOut = copperHere + copperGo * ( min( copperWhen.x, copperWhen.y ) + 0.02 / max( length( copperGo ), 0.02 ) );
      float copperJoined = copperWithin( copperOut, copperRoomThere ) * step( 0.5, copperRoomHere.z );
      vec2 copperAcross = normalize( vec2( - copperBack.z, copperBack.x ) + 1e-5 );
      float copperLamps = 0.0;
      for ( int i = 0; i < 3; i ++ ) {
        float copperLean = ( float( i ) - 1.0 ) * copperScatter * 0.667;
        float copperNear = CEILING_HEIGHT / max( copperBack.y + copperLean + copperScatter * 0.333, 0.03 );
        float copperFar = CEILING_HEIGHT / max( copperBack.y + copperLean - copperScatter * 0.333, 0.03 );
        float copperMid = ( copperNear + copperFar ) * 0.5;
        vec2 copperAt = copperHere + copperBack.xz * copperMid;
        float copperWide = max( 0.05, roughnessFactor * roughnessFactor * copperMid * 0.9 );
        float copperClear = max( copperWithin( copperAt, copperRoomHere ), copperWithin( copperAt, copperRoomThere ) * copperJoined );
        copperLamps += textureGrad( uCeilingGlow, copperAt / uMapSize,
          copperBack.xz * ( copperFar - copperNear ) / uMapSize, copperAcross * copperWide / uMapSize ).r
          * copperClear * ( i == 1 ? 0.5 : 0.25 );
      }
      // Wax that feet have scuffed throws some of each lamp's light wide of its reflection: a
      // soft glare around the streak, there at any angle. One more look, well out of focus.
      float copperHazeNear = CEILING_HEIGHT / ( copperBack.y + 0.24 );
      float copperHazeFar = CEILING_HEIGHT / max( copperBack.y - 0.12, 0.06 );
      float copperHazeMid = ( copperHazeNear + copperHazeFar ) * 0.5;
      vec2 copperHazeAt = copperHere + copperBack.xz * copperHazeMid;
      float copperHaze = textureGrad( uCeilingGlow, copperHazeAt / uMapSize,
        copperBack.xz * ( copperHazeFar - copperHazeNear ) / uMapSize, copperAcross * max( 0.6, copperHazeMid * 0.22 ) / uMapSize ).r
        * min( 1.0, copperAbout( copperHazeAt, copperRoomHere ) + copperAbout( copperHazeAt, copperRoomThere ) * copperJoined )
        * ( 0.3 + 0.7 * copperGlance * copperGlance ) * ( 1.0 - roughnessFactor );
      // The lamps are the colour of the light they give the room.
      vec3 copperWarmth = copperLight / max( max( copperLight.r, copperLight.g ), max( copperLight.b, 1e-3 ) );
      outgoingLight += copperWarmth * min( copperLamps * copperFresnel * copperGloss * LAMP_REFLECTION + copperHaze * LAMP_HAZE, 7.0 ) * copperRoof;
      // Without the mirror, at least the pale ceiling shows in the wax.
      outgoingLight += vec3( 0.4, 0.39, 0.36 ) * copperLight * copperFresnel * copperGloss * copperRoof * uSheen;
    }
  }
}
`;

export interface FloorMaterial {
  material: THREE.MeshPhysicalMaterial;
  /**
   * Show a reflection (see FloorMirror): its picture, the matrix that finds a point in it, and
   * how strong. Zero strength turns it off.
   */
  reflect(texture: THREE.Texture | null, matrix: THREE.Matrix4, strength: number): void;
  dispose(): void;
}

/** A layout over the floor plan (see lighting.ts) as a texture the floor can look things up in. */
function planTexture(image: PlanImage, smooth: boolean, anisotropy: number) {
  const texture = new THREE.DataTexture(
    image.data,
    image.width,
    image.height,
    image.channels === 1 ? THREE.RedFormat : THREE.RGBAFormat,
  );
  texture.unpackAlignment = 1;
  if (smooth) {
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = anisotropy;
  }
  texture.needsUpdate = true;
  return texture;
}

/**
 * The floor's material: world shading plus the layered surface above. `lamps` and
 * `ceilingHeight` are for the lights a polished floor mirrors; `maxAnisotropy` is the most the
 * device's samplers can stretch, which is what draws those reflections out into streaks.
 */
export function createFloorMaterial(
  level: LevelDef,
  shading: WorldShading,
  layerSize: number,
  anisotropy: number,
  lamps: readonly Lamp[],
  ceilingHeight: number,
  maxAnisotropy: number,
): FloorMaterial {
  const layers = createFloorLayers(layerSize, anisotropy);
  const kindMap = createKindMap(level);
  const paint = createFloorPaint(level);
  const glow = planTexture(ceilingGlow(level, lamps, GLOW_RES), true, maxAnisotropy);
  const rects = planTexture(roomRects(level), false, 1);
  const mirror = {
    uMirror: { value: null as THREE.Texture | null },
    uMirrorMatrix: { value: new THREE.Matrix4() },
    uMirrorStrength: { value: 0 },
    uSheen: { value: 1 },
  };
  const number = (v: number) => (Number.isInteger(v) ? `${v}.0` : `${v}`);
  const constants =
    `#define CEILING_HEIGHT ${number(ceilingHeight)}\n` +
    `#define LAMP_REFLECTION ${number(LAMP_REFLECTION * FITTING_PEAK)}\n` +
    `#define LAMP_HAZE ${number(LAMP_REFLECTION * FITTING_PEAK * LAMP_HAZE)}\n`;
  // Physical, for `specularIntensity`: a waxed floor seen at a glancing angle would otherwise
  // mirror the whole (very bright) studio environment and wash out.
  const material = shadeWithWorld(
    new THREE.MeshPhysicalMaterial({ roughness: 0.8, specularIntensity: 0.55 }),
    shading,
    {
      patch: {
        key: 'floor',
        uniforms: {
          uKindMap: { value: kindMap },
          uFloorPaint: { value: paint },
          uFloorAlbedo: { value: layers.albedo },
          uFloorDetail: { value: layers.detail },
          uCeilingGlow: { value: glow },
          uRoomRects: { value: rects },
          ...mirror,
        },
        declarations: constants + FLOOR_DECLARATIONS,
        surface: FLOOR_SURFACE,
        light: FLOOR_REFLECTION,
      },
    },
  );
  return {
    material,
    reflect(texture, matrix, strength) {
      mirror.uMirror.value = texture;
      mirror.uMirrorMatrix.value.copy(matrix);
      mirror.uMirrorStrength.value = texture ? strength : 0;
      const mirrored = !!texture && strength > 0;
      mirror.uSheen.value = mirrored ? 0 : 1;
      // With a true reflection, or a roof whose lamps the floor draws for itself, the studio
      // environment has less to add.
      material.specularIntensity = mirrored ? 0.3 : shading.uRoofed.value > 0 ? 0.22 : 0.55;
    },
    dispose() {
      layers.albedo.dispose();
      layers.detail.dispose();
      kindMap.dispose();
      paint.dispose();
      glow.dispose();
      rects.dispose();
      material.dispose();
    },
  };
}

/**
 * Painted concrete blocks for the walls, generated rather than drawn: r is the darkening in
 * the mortar lines, gb the slope of the relief, a the roughness (0.5 = the material's own).
 * One repeat is two blocks by four courses, laid in running bond.
 */
export function wallDetailTexture(anisotropy: number): THREE.DataTexture {
  const size = 256;
  const blockW = size / 2;
  const courseH = size / 4;
  const mortar = 4;
  const height = new Float32Array(size * size);
  const edge = (d: number) => Math.min(1, Math.max(0, d / mortar));
  for (let y = 0; y < size; y++) {
    const course = Math.floor(y / courseH);
    const fy = y % courseH;
    for (let x = 0; x < size; x++) {
      const fx = (x + (course % 2) * (blockW / 2)) % blockW;
      // 1 on the face of a block, easing to 0 in the mortar joints around it.
      const face = Math.min(
        edge(Math.min(fx, blockW - 1 - fx)),
        edge(Math.min(fy, courseH - 1 - fy)),
      );
      const pores = (hash(x, y, 91) - 0.5) * 0.16 + (hash(x >> 2, y >> 2, 92) - 0.5) * 0.1;
      height[y * size + x] = face * face * (3 - 2 * face) * 0.5 + pores * face;
    }
  }
  const data = new Uint8Array(size * size * 4);
  const wrap = (v: number) => (v + size) % size;
  const at = (x: number, y: number) => height[wrap(y) * size + wrap(x)]!;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const h = at(x, y);
      // The joints sit in their own shadow; the pores only ever darken the paint.
      data[i] = Math.round(Math.min(1, 0.6 + h * 0.8) * 255);
      data[i + 1] = Math.round(Math.max(0, Math.min(1, 0.5 - (at(x + 1, y) - at(x - 1, y)))) * 255);
      data[i + 2] = Math.round(Math.max(0, Math.min(1, 0.5 - (at(x, y + 1) - at(x, y - 1)))) * 255);
      data[i + 3] = Math.round(Math.max(0, Math.min(1, 0.75 - h * 0.5)) * 255);
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}
