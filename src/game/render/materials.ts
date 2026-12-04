import * as THREE from 'three';
import { GRAIN_SLOPE, grainField } from './wear';

/**
 * Map-space lighting shared by every lit material: baked room light (lightMap) and the
 * player's fog of war (fogMap) are both textures laid over the floor plan, sampled by world
 * XZ in the fragment shader. One patch, so walls, props and characters all darken together.
 */
export interface WorldShading {
  uFogMap: { value: THREE.Texture | null };
  /**
   * Coloured light per point of the floor plan, baked by `LightBaker`. Alpha is how open to
   * the sky that point is (1 outdoors, 0 under the roof).
   */
  uLightMap: { value: THREE.Texture | null };
  /** The light map stores light divided by this, leaving headroom for pools under lamps. */
  uLightScale: { value: number };
  uMapSize: { value: THREE.Vector2 };
  /** 1 in the top-down view; 0 in first person, where what you see is simply what's there. */
  uFogOn: { value: number };
  /**
   * 1 in first person, where the school has its roof on and keeps most of the sun out of the
   * rooms; 0 for the top-down diorama, which is lit through its open top.
   */
  uRoofed: { value: number };
  /** Painted concrete-block relief for walls (see `wallDetailTexture`). */
  uWallDetail: { value: THREE.Texture | null };
  /**
   * The air indoors, seen from inside: its colour where the room is fully lit (it takes on the
   * light of wherever it hangs, so a dark room down the hall stays dark), and in w how thick it
   * is. A long hallway dissolves into its own light. Zero thickness is clear air.
   */
  uHazeIndoors: { value: THREE.Vector4 };
  /** The air out of doors: the colour of the horizon, and how thick it is. */
  uHazeOutdoors: { value: THREE.Vector4 };
  /**
   * Surface grain that plain materials share (see `grainTexture`): what paint, enamel and
   * leather look like from close to, where a flat colour looks like plastic.
   */
  uGrain: { value: THREE.Texture | null };
  /** How much of that grain is drawn: 0 for none (a quality level that gave it up), up to 1. */
  uGrainOn: { value: number };
}

export function createWorldShading(cols: number, rows: number): WorldShading {
  return {
    uFogMap: { value: null },
    uLightMap: { value: null },
    uLightScale: { value: 1 },
    uMapSize: { value: new THREE.Vector2(cols, rows) },
    uFogOn: { value: 1 },
    uRoofed: { value: 0 },
    uWallDetail: { value: null },
    uHazeIndoors: { value: new THREE.Vector4(1, 1, 1, 0) },
    uHazeOutdoors: { value: new THREE.Vector4(1, 1, 1, 0) },
    uGrain: { value: null },
    uGrainOn: { value: 0 },
  };
}

/** How a material takes part in the world shading, beyond the defaults. */
export interface SurfaceOptions {
  /**
   * How far (tiles) a vertical face reaches into the room it faces to find its light and
   * visibility. Walls reach past their own tile so each side picks up its own room.
   */
  reach?: number;
  /** Painted concrete blocks on vertical faces. */
  blocks?: boolean;
  /**
   * The wall is a painted lower band this tall (tiles): a darker line caps it off, and a dark
   * base strip runs along the floor.
   */
  band?: number;
  /**
   * Tile-sized blocks drawn as instances (the walls). Each instance says in `aJoined` which of
   * its sides are pressed against a neighbour that covers them (1: +x, 2: -x, 4: +z, 8: -z,
   * added up), and those faces aren't drawn.
   */
  joined?: boolean;
  /**
   * The finish comes with each vertex instead of the material: `aSurface` holds roughness,
   * metalness and whether the face is flat-shaded (0 or 1). Things with different finishes
   * can then share one material, and so one draw call (see `batching.ts`).
   */
  mixed?: boolean;
  /**
   * Share of the room's light the surface gives back whichever way it faces: light bounced off
   * the floor, which is all a ceiling ever gets.
   */
  bounce?: number;
  /** Fine grain over the surface (see `Grain`). */
  grain?: Grain;
  /** Extra uniforms and GLSL for a bespoke surface (the floor). */
  patch?: SurfacePatch;
}

/**
 * Fine grain laid over a surface in space, so it needs no texture coordinates: the shared
 * grain texture, flat on whichever way the surface mostly faces.
 */
export interface Grain {
  /** Repeats of the grain to a tile. */
  scale: number;
  /**
   * Lay it in the mesh's own space rather than the world's: for something that's carried about
   * (the worker's hands), whose grain has to go with it.
   */
  held?: boolean;
  /** How far it darkens and lightens the colour, 0..1. */
  tone: number;
  /** How far it roughens and polishes the finish. */
  rough: number;
  /** How tall its texture stands, in tiles: this is what breaks up a highlight. */
  relief: number;
  /**
   * For something held: how bright a glint it catches off the lamp overhead, which baked light
   * has no way to show. Bare metal takes it; anything rough barely does.
   */
  glint?: number;
  /**
   * For something held: how deep the dirt worked into it goes, 0..1. Dirt lies in broader
   * patches than the grain does, so this is a second, wider look at the same texture.
   */
  grime?: number;
}

/** Everyday scenery: lockers, desks, pipes. A repeat is half a tile. */
const SCENERY_GRAIN: Grain = { scale: 2, tone: 0.5, rough: 0.5, relief: 0.0022 };
/** Painted block walls: stains a stride across, and no relief (the blocks have their own). */
const WALL_GRAIN: Grain = { scale: 0.45, tone: 0.36, rough: 0.3, relief: 0 };
/** Gloves, sleeves and tools, seen from a hand's length: a repeat is about a palm. */
const HELD_GRAIN: Grain = {
  scale: 34,
  held: true,
  tone: 0.8,
  rough: 0.6,
  relief: 0.00013,
  glint: 2.6,
  grime: 0.62,
};

export interface SurfacePatch {
  /** Distinguishes the compiled program from other patches. */
  key: string;
  uniforms: Record<string, THREE.IUniform>;
  /** Fragment shader declarations (uniforms, functions). */
  declarations: string;
  /**
   * Runs once normals are known and before lighting: may change `diffuseColor`,
   * `roughnessFactor` and the view-space `normal`. World position and normal are in
   * `vCopperPos` and `vCopperNormal`.
   */
  surface: string;
  /**
   * Runs after the room's light has been applied: may add to `outgoingLight` things that
   * arrive already lit (reflections).
   */
  light?: string;
}

const VERTEX_DECL = /* glsl */ `
varying vec3 vCopperPos;
varying vec3 vCopperNormal;
#ifdef COPPER_JOINED
  attribute float aJoined;
#endif
#ifdef COPPER_MIXED
  attribute vec4 aSurface;
  varying vec3 vCopperSurface;
#endif
#ifdef COPPER_GRAIN_HELD
  varying vec3 vCopperGrainAt;
  varying vec3 vCopperGrainUp;
#endif
`;

const VERTEX_BODY = /* glsl */ `
#include <project_vertex>
vec4 copperWorld = vec4( transformed, 1.0 );
vec3 copperNormal = objectNormal;
#ifdef USE_INSTANCING
  copperWorld = instanceMatrix * copperWorld;
  copperNormal = mat3( instanceMatrix ) * copperNormal;
#endif
copperWorld = modelMatrix * copperWorld;
vCopperPos = copperWorld.xyz;
vCopperNormal = normalize( mat3( modelMatrix ) * copperNormal );
#ifdef COPPER_MIXED
  vCopperSurface = aSurface.xyz;
#endif
#ifdef COPPER_GRAIN_HELD
  vCopperGrainAt = transformed;
  vCopperGrainUp = objectNormal;
#endif
#ifdef COPPER_JOINED
  // A side pressed against a neighbour can't be seen, but drawn it glints through the joint
  // wherever a pixel lands exactly on the seam. Collapse it off screen instead.
  float copperSide = normal.x > 0.5 ? 1.0 : normal.x < -0.5 ? 2.0 : normal.z > 0.5 ? 4.0 : normal.z < -0.5 ? 8.0 : 0.0;
  if ( copperSide > 0.0 && mod( floor( aJoined / copperSide ), 2.0 ) > 0.5 ) {
    gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
  }
#endif
`;

const FRAGMENT_DECL = /* glsl */ `
uniform sampler2D uFogMap;
uniform sampler2D uLightMap;
uniform float uLightScale;
uniform vec2 uMapSize;
uniform float uFogOn;
uniform float uRoofed;
uniform vec4 uHazeIndoors;
uniform vec4 uHazeOutdoors;
varying vec3 vCopperPos;
varying vec3 vCopperNormal;
#ifdef COPPER_BLOCKS
  uniform sampler2D uWallDetail;
#endif
#ifdef COPPER_MIXED
  varying vec3 vCopperSurface;
#endif
#ifdef COPPER_GRAIN
  uniform sampler2D uGrain;
  uniform float uGrainOn;
  #ifdef COPPER_GRAIN_HELD
    varying vec3 vCopperGrainAt;
    varying vec3 vCopperGrainUp;
  #endif
#endif
`;

/** Surface detail: runs after `normal_fragment_maps`, before the lighting is accumulated. */
const SURFACE_BODY = /* glsl */ `
#include <normal_fragment_maps>
// How far fine relief has tipped the surface toward the ceiling (see below).
float copperTilt = 0.0;
#ifdef COPPER_MIXED
  // Each vertex brings its own finish (the material's own roughness and metalness are 1).
  roughnessFactor *= vCopperSurface.x;
  metalnessFactor *= vCopperSurface.y;
  // Faceted pieces take the true normal of the triangle, as three's flat shading does. (Both
  // of them: the unperturbed one is what highlights are widened by where a surface curves, and
  // a flat face doesn't.)
  if ( vCopperSurface.z > 0.5 ) {
    normal = normalize( cross( dFdx( vViewPosition ), dFdy( vViewPosition ) ) );
    nonPerturbedNormal = normal;
  }
#endif
#ifdef COPPER_GRAIN
  #ifdef COPPER_GRAIN_HELD
    vec3 copperGrainAt = vCopperGrainAt * COPPER_GRAIN;
    vec3 copperGrainUp = abs( vCopperGrainUp );
  #else
    vec3 copperGrainAt = vCopperPos * COPPER_GRAIN;
    vec3 copperGrainUp = abs( vCopperNormal );
  #endif
  // (Slopes across the screen are taken out here: inside a branch they aren't defined.)
  vec3 copperGrainDx = dFdx( copperGrainAt );
  vec3 copperGrainDy = dFdy( copperGrainAt );
  vec3 copperFaceDx = - dFdx( vViewPosition );
  vec3 copperFaceDy = - dFdy( vViewPosition );
  if ( uGrainOn > 0.0 ) {
    // Laid flat on whichever way the surface mostly faces.
    vec2 copperGrainUv = copperGrainAt.xy;
    vec2 copperGrainUx = copperGrainDx.xy;
    vec2 copperGrainUy = copperGrainDy.xy;
    if ( copperGrainUp.y > max( copperGrainUp.x, copperGrainUp.z ) ) {
      copperGrainUv = copperGrainAt.xz;
      copperGrainUx = copperGrainDx.xz;
      copperGrainUy = copperGrainDy.xz;
    } else if ( copperGrainUp.x > copperGrainUp.z ) {
      copperGrainUv = copperGrainAt.zy;
      copperGrainUx = copperGrainDx.zy;
      copperGrainUy = copperGrainDy.zy;
    }
    vec4 copperGrain = textureGrad( uGrain, copperGrainUv, copperGrainUx, copperGrainUy );
    diffuseColor.rgb *= 1.0 + ( copperGrain.r * 2.0 - 1.0 ) * ( COPPER_GRAIN_TONE * uGrainOn );
    #ifdef COPPER_GRIME
      // Handled things are dirtiest in patches a knuckle or two across.
      float copperGrime = textureGrad( uGrain, copperGrainUv * 0.29 + 0.37, copperGrainUx * 0.29, copperGrainUy * 0.29 ).r;
      diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( 0.46, 0.4, 0.31 ), smoothstep( 0.53, 0.41, copperGrime ) * ( COPPER_GRIME * uGrainOn ) );
    #endif
    roughnessFactor = clamp( roughnessFactor + ( copperGrain.g - 0.5 ) * ( COPPER_GRAIN_ROUGH * uGrainOn ), 0.05, 1.0 );
    // Its fine texture tips the surface. How much the height changes from one pixel to the
    // next, turned into a lean of the normal (after Mikkelsen, which wants no tangents).
    vec2 copperGrainSlope = ( copperGrain.ba - 0.5 ) * ( COPPER_GRAIN_RELIEF * uGrainOn );
    vec2 copperGrainRise = vec2( dot( copperGrainSlope, copperGrainUx ), dot( copperGrainSlope, copperGrainUy ) );
    vec3 copperGrainR1 = cross( copperFaceDy, normal );
    vec3 copperGrainR2 = cross( normal, copperFaceDx );
    float copperGrainDet = dot( copperFaceDx, copperGrainR1 ) * faceDirection;
    vec3 copperSmooth = normal;
    normal = normalize( abs( copperGrainDet ) * normal - sign( copperGrainDet ) * ( copperGrainRise.x * copperGrainR1 + copperGrainRise.y * copperGrainR2 ) );
    copperTilt = ( vec4( normal - copperSmooth, 0.0 ) * viewMatrix ).y;
  }
#endif
#ifdef COPPER_BLOCKS
  // Painted concrete blocks, laid out in world space so they hold still while a wall sinks.
  if ( abs( vCopperNormal.y ) < 0.5 ) {
    vec3 copperAlong = abs( vCopperNormal.x ) > 0.5 ? vec3( 0.0, 0.0, 1.0 ) : vec3( 1.0, 0.0, 0.0 );
    vec2 copperWallUv = vec2( dot( vCopperPos, copperAlong ), vCopperPos.y ) * vec2( 2.0, 1.875 );
    vec4 copperBlock = texture2D( uWallDetail, copperWallUv );
    // No two blocks took the paint quite alike (a repeat is two blocks by four courses, every
    // other course shifted half a block).
    float copperCourse = floor( copperWallUv.y * 4.0 );
    vec2 copperCell = vec2( floor( copperWallUv.x * 2.0 + mod( copperCourse, 2.0 ) * 0.5 ), copperCourse );
    float copperTone = fract( sin( dot( copperCell, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
    diffuseColor.rgb *= copperBlock.r * ( 0.95 + copperTone * 0.1 );
    // Scuffs and mop water: a wall is grubbier toward the floor.
    diffuseColor.rgb *= 1.0 - 0.16 * smoothstep( 0.34, 0.0, vCopperPos.y );
    roughnessFactor = clamp( roughnessFactor + ( copperBlock.a - 0.5 ) * 0.5, 0.05, 1.0 );
    #ifdef COPPER_BAND
      float copperCap = smoothstep( COPPER_BAND - 0.034, COPPER_BAND - 0.026, vCopperPos.y );
      diffuseColor.rgb *= 1.0 - 0.42 * copperCap;
      float copperBase = 1.0 - smoothstep( 0.058, 0.066, vCopperPos.y );
      diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.045, 0.05, 0.055 ), copperBase * 0.88 );
      roughnessFactor = mix( roughnessFactor, 0.42, copperBase );
      copperBlock.gb = mix( copperBlock.gb, vec2( 0.5 ), copperBase );
    #endif
    vec2 copperSlope = ( copperBlock.gb * 2.0 - 1.0 ) * 1.25;
    normal = normalize( normal + ( viewMatrix * vec4( copperAlong * copperSlope.x + vec3( 0.0, copperSlope.y, 0.0 ), 0.0 ) ).xyz );
  }
#endif
COPPER_SURFACE
`;

const FRAGMENT_BODY = /* glsl */ `
// Nudge samples off vertical faces into the room they face, so each side of a wall picks up
// its own room's light and visibility.
vec2 copperSample = vCopperPos.xz + vCopperNormal.xz * COPPER_REACH;
vec2 copperUv = copperSample / uMapSize;
// Beyond the map edge (the grass verge) is plain daylight, never fogged.
float copperInside = step( 0.0, copperUv.x ) * step( copperUv.x, 1.0 ) * step( 0.0, copperUv.y ) * step( copperUv.y, 1.0 );
vec4 copperBaked = texture2D( uLightMap, copperUv );
vec3 copperLight = mix( vec3( 1.0 ), copperBaked.rgb * uLightScale, copperInside );
// Under a roof nearly all of the sun (and its shadows) stays outside, and the light comes
// from the ceiling instead: most on whatever faces up, least on what faces down, and a little
// less of it reaches the foot of a wall or a locker than its top.
float copperRoof = uRoofed * copperInside * ( 1.0 - copperBaked.a );
outgoingLight -= ( reflectedLight.directDiffuse + reflectedLight.directSpecular ) * copperRoof * 0.88;
outgoingLight += diffuseColor.rgb * copperRoof * ( 0.105 + 0.085 * ( vCopperNormal.y + copperTilt ) );
copperLight *= 1.0 - copperRoof * ( 1.0 - abs( vCopperNormal.y ) ) * 0.2 * ( 1.0 - smoothstep( 0.0, 1.1, vCopperPos.y ) );
#ifdef COPPER_GRAIN_HELD
  // What's in the hand also catches the lamps themselves, which baked light can't show: a
  // glint from the fitting overhead and just behind, bright on bare steel, nothing on leather.
  vec3 copperLamp = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz + vec3( 0.2, 0.0, 0.9 ) );
  outgoingLight += BRDF_GGX( copperLamp, geometryViewDir, normal, material ) * ( saturate( dot( normal, copperLamp ) ) * copperRoof * COPPER_GLINT );
#endif
// Room light dims what a surface reflects, never what it gives off: screens, fire and lamps
// keep glowing in the dark.
outgoingLight = ( outgoingLight - totalEmissiveRadiance ) * copperLight + totalEmissiveRadiance;
#ifdef COPPER_BOUNCE
  outgoingLight += diffuseColor.rgb * copperLight * COPPER_BOUNCE;
#endif
COPPER_LIGHT
float copperOpen = mix( 1.0, copperBaked.a, copperInside );
// Seen from under a roof, daylight is brighter than any lamp.
outgoingLight *= 1.0 + uRoofed * copperOpen * 0.45;
// Haze: the further off, the more of the air's own light and the less of the thing itself.
vec4 copperAir = mix( vec4( uHazeIndoors.rgb * copperLight, uHazeIndoors.a ), uHazeOutdoors, copperOpen );
float copperFar = copperAir.a * length( vViewPosition );
outgoingLight = mix( outgoingLight, copperAir.rgb, 1.0 - exp( - copperFar * copperFar ) );
#include <opaque_fragment>
// Fog: 0 never seen, 0.5 remembered, 1 in sight right now.
float copperFog = mix( 1.0, texture2D( uFogMap, vec2( copperUv.x, 1.0 - copperUv.y ) ).r, uFogOn * copperInside );
float copperSeen = smoothstep( 0.55, 0.95, copperFog );
float copperKnown = smoothstep( 0.05, 0.4, copperFog );
// Out of sight: darker and washed out, like a half-remembered room. Never seen: black.
vec3 copperGrey = vec3( dot( gl_FragColor.rgb, vec3( 0.299, 0.587, 0.114 ) ) );
gl_FragColor.rgb = mix( copperGrey, gl_FragColor.rgb, mix( 0.35, 1.0, copperSeen ) );
gl_FragColor.rgb *= mix( 0.13, 1.0, copperSeen ) * copperKnown;
`;

const glslFloat = (v: number) => (Number.isInteger(v) ? `${v}.0` : `${v}`);

/** Apply map-space light + fog of war to a lit (Standard/Lambert/Phong) material. */
export function shadeWithWorld<T extends THREE.Material>(
  material: T,
  shading: WorldShading,
  options: SurfaceOptions = {},
): T {
  const reach = options.reach ?? 0.25;
  const grain = options.grain;
  const defines = [
    `#define COPPER_REACH ${glslFloat(reach)}`,
    options.blocks ? '#define COPPER_BLOCKS' : '',
    options.band ? `#define COPPER_BAND ${glslFloat(options.band)}` : '',
    options.bounce ? `#define COPPER_BOUNCE ${glslFloat(options.bounce)}` : '',
    options.mixed ? '#define COPPER_MIXED' : '',
    ...(grain
      ? [
          `#define COPPER_GRAIN ${glslFloat(grain.scale)}`,
          grain.held
            ? `#define COPPER_GRAIN_HELD\n#define COPPER_GLINT ${glslFloat(grain.glint ?? 0)}`
            : '',
          grain.grime ? `#define COPPER_GRIME ${glslFloat(grain.grime)}` : '',
          `#define COPPER_GRAIN_TONE ${glslFloat(grain.tone)}`,
          `#define COPPER_GRAIN_ROUGH ${glslFloat(grain.rough)}`,
          // (The texture holds slopes as a share of `GRAIN_SLOPE`, either way from the middle.)
          `#define COPPER_GRAIN_RELIEF ${glslFloat(grain.relief * 2 * GRAIN_SLOPE)}`,
        ]
      : []),
  ].join('\n');
  const patch = options.patch;
  // (The world shading brings its own haze, which knows indoors from out.)
  (material as THREE.Material & { fog?: boolean }).fog = false;
  const vertexDefines =
    (options.joined ? '#define COPPER_JOINED\n' : '') +
    (options.mixed ? '#define COPPER_MIXED\n' : '') +
    (grain?.held ? '#define COPPER_GRAIN_HELD\n' : '');
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shading, patch?.uniforms);
    shader.vertexShader =
      vertexDefines +
      VERTEX_DECL +
      shader.vertexShader.replace('#include <project_vertex>', VERTEX_BODY);
    shader.fragmentShader =
      `${defines}\n${FRAGMENT_DECL}\n${patch?.declarations ?? ''}\n` +
      shader.fragmentShader
        .replace(
          '#include <normal_fragment_maps>',
          SURFACE_BODY.replace('COPPER_SURFACE', patch?.surface ?? ''),
        )
        .replace(
          '#include <opaque_fragment>',
          FRAGMENT_BODY.replace('COPPER_LIGHT', patch?.light ?? ''),
        );
  };
  const flags = `${options.blocks ? 1 : 0}${options.joined ? 1 : 0}${options.mixed ? 1 : 0}`;
  const grained = grain
    ? `${grain.scale}/${grain.held ? 1 : 0}/${grain.tone}/${grain.rough}/${grain.relief}/${grain.glint ?? 0}/${grain.grime ?? 0}`
    : '';
  const key = `copper:${reach}:${flags}:${options.band ?? 0}:${options.bounce ?? 0}:${grained}:${patch?.key ?? ''}`;
  material.customProgramCacheKey = () => key;
  return material;
}

/** The surface grain as a texture (see `WorldShading.uGrain`); the caller disposes of it. */
export function grainTexture(anisotropy: number): THREE.DataTexture {
  const size = 256;
  const texture = new THREE.DataTexture(grainField(size), size, size, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Markers drawn over the world (speech bubbles, vision cones, floor rings) clear the alpha
 * they cover; the post-processing reads alpha as "ambient occlusion applies here", so screen
 * shading never smudges them.
 */
export function asOverlay<T extends THREE.Material>(material: T): T {
  if (material.blending !== THREE.NormalBlending) return material;
  material.blending = THREE.CustomBlending;
  material.blendSrc = THREE.SrcAlphaFactor;
  material.blendDst = THREE.OneMinusSrcAlphaFactor;
  material.blendSrcAlpha = THREE.ZeroFactor;
  material.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
  return material;
}

export interface MaterialOptions {
  roughness?: number;
  metalness?: number;
  /** Glow colour. Rendered brighter than white, so it blooms. */
  emissive?: number;
  /** Faceted low-poly look (default). Turn off for smooth curved surfaces like porcelain. */
  flat?: boolean;
  /** Below 1 makes the material see-through (glass). */
  opacity?: number;
  /** A texture painted onto the surface (labels, chalkboards, posters). */
  map?: THREE.Texture;
}

/** How much brighter than its colour a glowing material is drawn (it blooms above 1). */
export const GLOW = 2.4;

/**
 * Cache of low-poly materials keyed by their options, all wired to the world shading. Sharing
 * materials keeps draw state small, lets the world batch geometry per material, and lets the
 * whole scene dispose in one pass.
 */
export class MaterialKit {
  private cache = new Map<string, THREE.MeshStandardMaterial>();

  constructor(readonly shading: WorldShading) {}

  get(color: number, opts: MaterialOptions = {}) {
    const key = [
      color,
      opts.roughness ?? 0.85,
      opts.metalness ?? 0,
      opts.emissive ?? 0,
      opts.flat ?? true,
      opts.opacity ?? 1,
      opts.map?.uuid ?? '',
    ].join(':');
    let m = this.cache.get(key);
    if (!m) {
      const opacity = opts.opacity ?? 1;
      m = shadeWithWorld(
        new THREE.MeshStandardMaterial({
          color,
          roughness: opts.roughness ?? 0.85,
          metalness: opts.metalness ?? 0,
          emissive: opts.emissive ?? 0x000000,
          emissiveIntensity: GLOW,
          flatShading: opts.flat ?? true,
          transparent: opacity < 1,
          opacity,
          depthWrite: opacity >= 1,
          map: opts.map ?? null,
        }),
        this.shading,
      );
      m.userData.kit = { opacity, emissive: opts.emissive ?? 0, map: !!opts.map };
      this.cache.set(key, m);
    }
    return m;
  }

  /**
   * Painted block wall. Each face takes its light from the room it looks into, and carries the
   * block relief (which stays put in world space as walls sink out of the way). `joined` is for
   * instanced wall blocks that say which of their sides are covered (see `SurfaceOptions`),
   * and `band` for the painted lower band (its height, for the line that caps it).
   */
  wall(color: number, roughness: number, joined = false, band?: number) {
    const key = `wall:${color}:${roughness}:${joined}:${band ?? 0}`;
    let m = this.cache.get(key);
    if (!m) {
      m = shadeWithWorld(
        new THREE.MeshStandardMaterial({ color, roughness, flatShading: true }),
        this.shading,
        { reach: 0.55, blocks: true, joined, band, grain: WALL_GRAIN },
      );
      this.cache.set(key, m);
    }
    return m;
  }

  /**
   * A white material that takes its colour and its finish from each vertex (`color` and
   * `aSurface`). The static batcher folds every plain kit material into this one, so a room's
   * worth of desks, lockers and pipes draws in a single call however they are painted. It
   * carries the surface grain too; `held` is the one for what the worker carries.
   */
  mixed(held = false) {
    const key = held ? 'mixed:held' : 'mixed';
    let m = this.cache.get(key);
    if (!m) {
      m = shadeWithWorld(
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          vertexColors: true,
          roughness: 1,
          metalness: 1,
        }),
        this.shading,
        { mixed: true, grain: held ? HELD_GRAIN : SCENERY_GRAIN },
      );
      this.cache.set(key, m);
    }
    return m;
  }

  /** A private copy (for per-object opacity or tint changes). */
  unique(color: number, opts: { roughness?: number; metalness?: number } = {}) {
    return shadeWithWorld(
      new THREE.MeshStandardMaterial({
        color,
        roughness: opts.roughness ?? 0.85,
        metalness: opts.metalness ?? 0,
        flatShading: true,
      }),
      this.shading,
    );
  }

  dispose() {
    this.cache.forEach((m) => m.dispose());
    this.cache.clear();
  }
}
