import { TILE_SIZE } from '@core/content/balance';
import { CHARACTERS } from '@core/content/characters';
import type { Vec2 } from '@core/model/types';
import { ShiftSession } from '@core/session/ShiftSession';
import type { ShiftConfig, ShiftSummary } from '@core/session/types';
import { bagTotal } from '@core/systems/bag';
import { marksAlong, progressAlong, type GoalKind } from '@core/systems/guidance';
import { displayRate } from '@state/displayRate';
import { guideArrow } from '@state/guidance';
import { bossLine, custodianLine } from '@state/messages';
import { useSettings, type ViewMode } from '@state/settingsStore';
import { useShiftStore } from '@state/shiftStore';
import { virtualInput } from '@state/virtualInput';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { connectSession, type SessionBridge } from './bridge';
import { InputController } from './input/InputController';
import { LookController } from './input/LookController';
import {
  ActorView,
  LastSeenGhost,
  StatusIcon,
  type ActorPose,
  type Footfall,
  type IconKind,
} from './render/actors';
import { toWorld } from './render/coords';
import { swing, SWING_ANGLE, swingsAwayFrom } from './render/doorSwing';
import { FirstPersonCamera } from './render/firstPersonCamera';
import type { Act } from './render/gait';
import { FloorMirror } from './render/floorMirror';
import { FogOfWar } from './render/fogOfWar';
import { GoalBeacon, GuideTrail, ScrapGlints, TRAIL_STYLES } from './render/guide';
import { Hands } from './render/hands';
import { IsoCamera } from './render/isoCamera';
import { bearingTo, lookToward } from './render/lookMath';
import { eyeAdaptation, LOOKS, type ViewLook } from './render/looks';
import {
  Dial,
  DustPuffs,
  floorRing,
  PopFx,
  Sparks,
  SpeechBubble,
  TargetBrackets,
  textSprite,
} from './render/markers';
import { createWorldShading, MaterialKit } from './render/materials';
import {
  buildBoss,
  buildCustodian,
  buildStudent,
  buildTeacher,
  buildWorker,
  disposeModelCache,
  disposeTextureCache,
} from './render/models';
import { TileVisibility } from './render/occlusion';
import { PALETTE, STUDENT_SHIRTS } from './render/palette';
import { PostFX } from './render/post/PostFX';
import {
  isSoftwareRenderer,
  PHONE_QUALITY,
  QUALITY,
  QualityGovernor,
  type Settled,
} from './render/quality';
import { ThreatRing, type Threat } from './render/threats';
import { WetFloors } from './render/wetFloors';
import { VisionCone } from './render/visionCones';
import { buildWorld, type World } from './render/world';

export interface EngineParams {
  config: ShiftConfig;
  onEnd(summary: ShiftSummary): void;
  /** A shift already under way, for an engine that takes over from another (see GameView). */
  session?: ShiftSession;
  /**
   * The browser took the graphics context away (phones do, from pages left in the background),
   * so this engine has drawn its last frame. The shift itself is untouched.
   */
  onContextLost?(): void;
  /** The first frame is on screen: whatever was covering the wait can go. */
  onFirstFrame?(): void;
}

/** Where the last shift's quality ended up (this page load), for the next one to start near. */
let lastQuality: Settled | null = null;

/** Fixed simulation step: deterministic and frame-rate independent. */
const STEP = 1 / 60;
/**
 * Paused, the world stands still, so it's redrawn only this often: enough to follow a turned
 * phone or a change of camera from the pause menu, and it lets a phone cool down.
 */
const PAUSED_FRAME_MS = 250;
/** Cap catch-up work after a stall (spiral-of-death guard). */
const MAX_STEPS_PER_FRAME = 8;
/** Pause before handing the summary to React so the end-of-shift banner can be read. */
const END_DELAY_MS = 1800;
/** How fast the arrow keys turn your head in first person, radians per second. */
const TURN_RATE = 2.6;
/** In first person the sun's shadows are centred this far ahead of you, tiles. */
const SHADOW_LEAD = 8;
/** How far first person looks for things to draw, pixels. */
const VIEW_RANGE = TILE_SIZE * 90;
/**
 * First person: someone this close (pixels) isn't drawn. They'd be walking through you, and
 * the inside of a head is not a pretty sight.
 */
const FACE_TO_FACE = TILE_SIZE * 0.27;
/** First person: how far ahead of your eyes a pop-up about yourself appears, tiles. */
const POP_AHEAD = 0.9;
/** First person: where on each kind of thing the target frame sits (height, size; tiles). */
const TARGET_FRAME = {
  fixture: { y: 0.55, size: 0.62 },
  door: { y: 0.8, size: 0.8 },
  van: { y: 0.7, size: 1 },
  coworker: { y: 0.4, size: 0.62 },
} as const;
/**
 * From this far off (tiles) that frame is drawn its full size. Nearer, it stops growing on the
 * screen: round a desk at your elbow it would be wider than the view.
 */
const FRAME_FULL_AT = 1.5;
/** What the worker's body does at each kind of job. */
const JOB_ACTS: Record<keyof typeof TARGET_FRAME, Act> = {
  fixture: 'wrench',
  door: 'key',
  van: 'heave',
  coworker: 'rouse',
};
/** Someone who has caught sight of you points you out for this long before giving chase, seconds. */
const POINT_SECONDS = 1.1;
/** How sure of having seen you someone is before they turn their head to look. */
const NOTICING = 0.05;
/**
 * Aim assist: starting work on something turns you to face it, over about this long (seconds)
 * and this briskly (per second). Turning the view yourself calls it off.
 */
const AIM_SECONDS = 0.7;
const AIM_RATE = 9;
/** A turn smaller than this in a frame (radians) is a resting hand, not a look around. */
const AIM_FREE = 0.0015;
/** The guide's arrow points at the route this far ahead of you, pixels. */
const ARROW_AHEAD = TILE_SIZE * 1.4;
/** How high the guide's marker floats over each kind of goal, tiles (none: no marker). */
const BEACON_HEIGHT: Partial<Record<GoalKind, number>> = {
  scrap: 1.3,
  sell: 1.55,
  coworker: 1.1,
  door: 1.75,
};
/** Within this of the goal (pixels) the marker goes: you're there, and the prompt takes over. */
const BEACON_CLEAR = TILE_SIZE * 1.3;
/** Things worth stripping glint within this of you (pixels), looked at afresh this often (s). */
const GLINT_RANGE = TILE_SIZE * 12;
const GLINT_SECONDS = 0.25;
/** A tapped work button waits this long for the job to start before giving up, seconds. */
const KEPT_WORK_WAIT = 0.6;
/**
 * A tapped sprint button waits this long for you to set off, and lets go once you've then stood
 * still this long, seconds.
 */
const KEPT_SPRINT_WAIT = 3;
const KEPT_SPRINT_REST = 0.3;

interface NpcViews {
  actor: ActorView;
  icon: StatusIcon;
  ghost: LastSeenGhost;
  cone: VisionCone;
  heard: THREE.Mesh;
  bubble: SpeechBubble;
}

/** `?debug` exposes the live session on `window.__copper` for e2e tests and tinkering. */
/** A touch screen small enough to hold in one hand (a tablet has a computer's graphics). */
const isPhone = () =>
  (window.matchMedia?.('(pointer: coarse)').matches ?? false) &&
  Math.min(window.screen.width, window.screen.height) < 600;

const debugHooksEnabled = () =>
  import.meta.env.DEV || new URLSearchParams(window.location.search).has('debug');

/**
 * Owns the renderer, scene and loop for one shift. A thin adapter: it feeds input and time into
 * the ShiftSession and draws whatever the session says, through either camera: the fixed
 * top-down diorama or the worker's own eyes. No game rules live here.
 */
export class GameEngine {
  readonly session: ShiftSession;
  private readonly renderer: THREE.WebGLRenderer;
  /** Post-processing chain; null where the device can't render to floating-point targets. */
  private readonly post: PostFX | null;
  /** The grade in use: each view has its own. */
  private look: ViewLook = { ...LOOKS.iso };
  /** Draws what the floor reflects. */
  private readonly mirror = new FloorMirror();
  private readonly scene = new THREE.Scene();
  private readonly iso = new IsoCamera();
  private readonly eyes = new FirstPersonCamera();
  /** First person: your own hands, and who's noticing you from where. */
  private readonly hands: Hands;
  private readonly threats = new ThreatRing();
  /** How fast the view is turning this frame, radians per second. */
  private turning = { x: 0, y: 0 };
  private readonly mouse: LookController;
  /** Tiles the eyes could see, for skipping scenery behind walls in first person. */
  private readonly seen: TileVisibility;
  private mode: ViewMode = 'iso';
  private readonly unwatchSettings: () => void;
  /** The mouse was ours when the game paused: take it back on resume. */
  private recapture = false;
  /** Where the worker was one simulation step ago (the eyes glide between steps). */
  private stepFrom: Vec2;
  /** 0..1: eased "you are being chased", for the red pulse at the edge of the screen. */
  private danger = 0;
  /** Exposure multiplier, easing toward what the light where you stand calls for. */
  private adapted = 1;
  private readonly kit: MaterialKit;
  private readonly world: World;
  private readonly fog: FogOfWar;
  private readonly input = new InputController();
  private readonly bridge: SessionBridge;
  private readonly player: ActorView;
  private readonly boss: NpcViews;
  private readonly students: NpcViews[];
  private readonly teachers: NpcViews[];
  private readonly custodian: NpcViews | null;
  private readonly wetFloors: WetFloors;
  /** Seconds until the custodian next mutters something while he mops. */
  private chatter = 12;
  /** How long Mr. Gravy has been after you this time, seconds. */
  private chasedFor = 0;
  /** Cycles through each speaker's lines so they don't repeat the same one. */
  private remarks = 0;
  private readonly focusRing = floorRing(0.5, 0.6, PALETTE.focus);
  private readonly focusFrame = new TargetBrackets();
  /** People you can hear but not see this frame (first person shows them on the ring). */
  private readonly heardFrom: Vec2[] = [];
  /** The guide: the way to go, a marker where it leads, and a glint on what's worth stripping. */
  private readonly trail = new GuideTrail();
  private readonly beacon = new GoalBeacon();
  private readonly glints = new ScrapGlints();
  /** Seconds until the glints are next looked over. */
  private glintsDue = 0;
  /**
   * Aim assist: the job it's turning you toward (none: it's looking back up afterwards), how
   * long it has left to do it, how high you were looking before, and whether you've since
   * taken the view yourself.
   */
  private aiming: { id: string | null; left: number; rest: number; yours: boolean } | null = null;
  /**
   * Buttons tapped to stay down. Work: how long it has waited to start, and whether it has.
   * Sprint: how long it has waited for you to set off, whether you have, and how long you've
   * stood still since.
   */
  private kept = { workWaited: 0, working: false, sprintWaited: 0, ran: false, still: 0 };
  private readonly progress = new Dial('#ffb74d');
  private readonly recharge = new Map<string, Dial>();
  private readonly zzz = textSprite('z Z z', '#d1c4e9', 0.45, '#311b92');
  private readonly sparks = new Sparks();
  private readonly dust = new DustPuffs();
  private readonly pops = new PopFx();
  private readonly envMap: THREE.Texture;
  private readonly resizeObserver: ResizeObserver;
  private frame = 0;
  private last = performance.now();
  private readonly quality: QualityGovernor;
  private accumulator = 0;
  private pendingAbility = false;
  private pendingUse: string | null = null;
  private endTimer: number | undefined;
  private destroyed = false;
  /** The graphics context is gone: nothing more can be drawn through this renderer. */
  private lost = false;
  /** When the last frame was drawn (ms, the loop's clock). */
  private drawnAt = -Infinity;
  /** The host changed size since the canvas was last fitted to it. */
  private resizePending = false;
  /** What the canvas was last fitted to (CSS pixels and pixel ratio). */
  private fitted = { w: 0, h: 0, ratio: 0 };
  private readonly contextLost: (() => void) | undefined;
  private firstFrame: (() => void) | undefined;
  /** The display rate last passed to the governor (it's only told when the measurement changes). */
  private fedHz = 60;

  constructor(
    private readonly host: HTMLElement,
    params: EngineParams,
  ) {
    this.session = params.session ?? new ShiftSession(params.config);
    this.contextLost = params.onContextLost;
    this.firstFrame = params.onFirstFrame;
    const { level } = this.session;
    this.stepFrom = { ...this.session.player.pos };

    this.renderer = new THREE.WebGLRenderer({
      // The scene is drawn into the post chain's own targets and smoothed there (FXAA); a
      // multisampled canvas would only hold a full-screen copy, at four times the memory.
      antialias: false,
      powerPreference: 'high-performance',
    });
    this.quality = new QualityGovernor(window.devicePixelRatio, {
      ladder: isPhone() ? PHONE_QUALITY : QUALITY,
      software: isSoftwareRenderer(this.renderer.getContext()),
      // A new shift starts a level better than the last one ended. An engine taking over a
      // shift in progress stays where that shift was (the governor's step up, undone).
      last:
        params.session && lastQuality
          ? { ...lastQuality, level: lastQuality.level + 1 }
          : lastQuality,
      // (And it goes on believing what that shift had worked out about the screen.)
      displayHz: params.session && lastQuality ? lastQuality.pace : displayRate.hz,
    });
    this.fedHz = displayRate.hz;
    this.renderer.setPixelRatio(this.quality.current.ratio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.domElement.style.display = 'block';
    host.appendChild(this.renderer.domElement);
    this.post = PostFX.supported(this.renderer) ? new PostFX(this.renderer) : null;
    this.scene.background = new THREE.Color(PALETTE.background);
    // Soft studio reflections so metal, chrome and glass read as shiny.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const studio = new RoomEnvironment();
    this.envMap = pmrem.fromScene(studio, 0.04).texture;
    studio.dispose();
    pmrem.dispose();
    this.scene.environment = this.envMap;

    const shading = createWorldShading(level.cols, level.rows);
    this.kit = new MaterialKit(shading);
    this.world = buildWorld(this.scene, this.session, this.kit, this.renderer);
    this.fog = new FogOfWar(level.cols, level.rows, this.session.explored);
    shading.uFogMap.value = this.fog.texture;
    this.mirror.hide(...this.world.underfoot);
    this.seen = new TileVisibility(this.session.grid);
    // An unlocked door lets the light through, and you can see past it.
    this.session.events.on('door:unlocked', () => {
      this.world.lights.bake();
      this.seen.invalidate();
      this.fog.invalidate();
    });

    const character = CHARACTERS.get(this.session.character.id);
    this.player = new ActorView(buildWorker(this.kit, character.color), this.scene);
    this.boss = this.npcViews(
      new ActorView(buildBoss(this.kit), this.scene),
      PALETTE.ghostBoss,
      1.25,
    );
    this.students = this.session.students.map((st, i) =>
      this.npcViews(
        new ActorView(
          buildStudent(this.kit, STUDENT_SHIRTS[i % STUDENT_SHIRTS.length]!, st.personality.look),
          this.scene,
        ),
        PALETTE.ghostStudent,
        0.85,
      ),
    );
    this.custodian = this.session.custodian
      ? this.npcViews(
          new ActorView(buildCustodian(this.kit), this.scene),
          PALETTE.ghostCustodian,
          1.3,
        )
      : null;
    this.wetFloors = new WetFloors(this.kit);
    this.scene.add(this.wetFloors.group);
    this.teachers = this.session.teachers.map((t) =>
      this.npcViews(
        new ActorView(buildTeacher(this.kit, t.def), this.scene),
        PALETTE.ghostTeacher,
        1.2,
      ),
    );

    this.scene.add(
      this.focusRing,
      this.focusFrame.sprite,
      this.progress.sprite,
      this.zzz,
      this.sparks.points,
      this.dust.group,
      this.pops.group,
      this.trail.mesh,
      this.beacon.sprite,
      this.glints.points,
    );
    this.listenForGadgets();
    this.listenForSpeech();

    this.bridge = connectSession(this.session, (summary) => {
      this.endTimer = window.setTimeout(() => params.onEnd(summary), END_DELAY_MS);
    });

    // What's held in front of the eyes rides on their camera.
    this.hands = new Hands(this.kit, character.color);
    this.eyes.camera.add(this.hands.root, this.threats.group);
    this.scene.add(this.eyes.camera);
    // World matrices are brought up to date by hand, once a frame (see draw). Left to itself
    // three redoes every one of them for each pass that draws the scene (the mirror, then the
    // view), the merged scenery that never moves included.
    this.scene.matrixAutoUpdate = false;
    this.scene.matrixWorldAutoUpdate = false;
    this.mouse = new LookController(this.renderer.domElement, () => {
      // Esc freed the mouse; the browser kept the key press to itself, so pause here.
      this.recapture = true;
      if (this.session.status === 'running') useShiftStore.getState().setPaused(true);
    });
    this.setView(useSettings.getState().view);
    this.unwatchSettings = useSettings.subscribe((settings) => {
      if (settings.view !== this.mode) this.setView(settings.view);
    });

    // Only noted here and applied in the loop: resizing a canvas blanks it, so it has to happen
    // just before a frame is drawn (never after one), and a burst of these, as a phone turns,
    // should cost one reallocation of every render target rather than one each.
    this.resizeObserver = new ResizeObserver(() => {
      this.resizePending = true;
    });
    this.resizeObserver.observe(host);
    this.applyQuality();
    // Anything that takes the player's eyes off the game pauses it. A phone going to the home
    // screen, another app or the lock screen hides the page without ever blurring the window.
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('pagehide', this.onBlur);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);

    if (debugHooksEnabled()) {
      (window as unknown as { __copper?: unknown }).__copper = {
        session: this.session,
        engine: this,
        view: () => ({ mode: this.mode, yaw: this.eyes.yaw, pitch: this.eyes.pitch }),
        /** Hold the renderer at one quality level (0 is best) instead of adapting. */
        quality: (level: number) => {
          this.quality.pin(level);
          this.applyQuality();
        },
      };
    }

    this.iso.follow(
      toWorld(this.session.player.pos.x),
      toWorld(this.session.player.pos.y),
      0,
      true,
    );
    // The world took a while to build; the first frame's time starts now, not back then.
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.loop);
  }

  private npcViews(actor: ActorView, ghostColor: number, height: number): NpcViews {
    const cone = new VisionCone();
    this.scene.add(cone.group);
    const heard = floorRing(0.35, 0.45, ghostColor, true);
    const bubble = new SpeechBubble();
    this.scene.add(heard, bubble.sprite);
    return {
      actor,
      icon: new StatusIcon(this.scene),
      ghost: new LastSeenGhost(this.scene, ghostColor, height),
      cone,
      heard,
      bubble,
    };
  }

  /** Speech bubbles: Mr. Gravy thinking out loud, teachers on the radio, students tattling. */
  private listenForSpeech() {
    const events = this.session.events;
    const n = () => this.remarks++;
    events.on('boss:remark', ({ remark, detail }) => {
      this.boss.bubble.say(
        bossLine(remark, detail, n()),
        remark === 'spotted' ? '#c62828' : undefined,
      );
    });
    events.on('teacher:report', ({ teacherId }) => {
      const i = this.session.teachers.findIndex((t) => t.id === teacherId);
      const lines = ['Mr. Gravy! Come quick!', 'I see you!', 'Stay right there!'];
      this.teachers[i]?.bubble.say(lines[n() % lines.length]!, '#6a1b9a');
    });
    events.on('student:alert', ({ studentId }) => {
      const i = this.session.students.findIndex((st) => st.id === studentId);
      const lines = ['MR. GRAVYYY!', "I'm telling!", 'Ooooh, busted!'];
      this.students[i]?.bubble.say(lines[n() % lines.length]!, '#c62828');
    });
    events.on('custodian:inspecting', () => {
      this.custodian?.bubble.say(custodianLine('inspecting', n()), '#33691e');
    });
    events.on('custodian:shrug', () => {
      this.custodian?.bubble.say(custodianLine('shrug', n()), '#33691e');
    });
    events.on('custodian:report', ({ about }) => {
      const line = custodianLine(about === 'player' ? 'reportPlayer' : 'reportFixture', n());
      this.custodian?.bubble.say(line, '#c62828');
    });
    events.on('player:squeak', ({ pos }) => {
      this.pops.pop('SQUEAK!', '#b3e5fc', 0x81d4fa, ...this.aheadOf(pos));
    });
    events.on('student:laughed', ({ studentId }) => {
      const i = this.session.students.findIndex((st) => st.id === studentId);
      this.students[i]?.bubble.say('HA HA HA!', '#ef6c00');
    });
  }

  /** Comic feedback for gadgets: a "PFFT!" where the cushion lands, a "GLUG!", a "SNIP!". */
  private listenForGadgets() {
    const events = this.session.events;
    events.on('noise:made', ({ pos }) => {
      this.pops.pop('PFFT!', '#c5e1a5', 0x9ccc65, toWorld(pos.x), toWorld(pos.y));
    });
    // How a pull went, over the fixture.
    events.on('scrap:collected', ({ fixtureId, quality }) => {
      const f = this.session.fixtures.find((x) => x.id === fixtureId);
      if (!f || quality === 'clean') return;
      const x = toWorld(f.pos.x);
      const z = toWorld(f.pos.y);
      if (quality === 'botched') this.pops.pop('BOTCHED', '#ef9a9a', 0xef5350, x, z);
      else if (quality === 'bonus') {
        this.pops.pop('BONUS!', '#ffe082', 0xffca28, x, z);
        this.sparks.emit(x, 0.7, z, 18);
      } else this.pops.pop('ROUGH', '#cfd8dc', 0x90a4ae, x, z);
    });
    events.on('gadget:used', ({ id, pos }) => {
      const [x, z] = this.aheadOf(pos);
      if (id === 'energy-drink') {
        this.pops.pop('GLUG!', '#80deea', 0x4dd0e1, x, z);
        this.hands.play('drink');
      }
      if (id === 'whoopee-cushion') this.hands.play('throw');
      if (id === 'bolt-cutters') {
        this.pops.pop('SNIP!', '#ffcc80', 0xffb74d, x, z);
        this.sparks.emit(x, 0.6, z, 14);
        this.hands.play('snip');
      }
    });
    // In first person your own hands tell the story: the pull that frees a piece, and up they
    // go when you're caught.
    events.on('scrap:collected', () => this.hands.play('grab'));
    events.on('player:caught', () => this.hands.play('caught'));
    events.on('player:talkedOut', () => this.hands.play('caught'));
  }

  /**
   * Where a pop-up about the worker themselves goes: over their head from above, and a step
   * ahead of their eyes in first person (where they stand is behind the camera).
   */
  private aheadOf(pos: Vec2): [number, number] {
    const x = toWorld(pos.x);
    const z = toWorld(pos.y);
    if (this.mode !== 'fps') return [x, z];
    const forward = this.eyes.basis.screenUp;
    return [x + forward.x * POP_AHEAD, z + forward.y * POP_AHEAD];
  }

  /** Switch between the top-down diorama and the worker's own eyes. */
  private setView(mode: ViewMode) {
    this.mode = mode;
    const firstPerson = mode === 'fps';
    this.look = { ...LOOKS[mode] };
    this.world.setFirstPerson(firstPerson);
    this.glints.setFirstPerson(firstPerson);
    // A marker that shows through walls belongs on a map, not in front of your eyes.
    for (const v of [this.boss, this.custodian, ...this.students, ...this.teachers]) {
      v?.ghost.throughWalls(!firstPerson);
    }
    this.seen.invalidate();
    if (!firstPerson) this.world.cull(null);
    this.mouse.setEnabled(firstPerson);
    if (firstPerson) this.eyes.face(this.session.player.facing);
    this.hands.root.visible = firstPerson;
    this.threats.group.visible = firstPerson;
    // You don't see your own body from behind your own eyes, but it still casts its shadow.
    this.showBody(!firstPerson);
    this.fitShadows();
    // Show the new view at once, even from the pause menu.
    this.drawnAt = -Infinity;
  }

  /**
   * Shadows only where they can be seen: from above that's the patch of ground on screen (a
   * long strip on a phone held upright), which is far less than the area around the worker.
   */
  private fitShadows() {
    this.world.showShadows(this.mode === 'fps' ? null : this.iso);
  }

  /** Draw the worker's body, or leave only its shadow. */
  private showBody(visible: boolean) {
    this.player.root.traverse((o) => {
      const material = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (!material) return;
      material.colorWrite = visible;
      material.depthWrite = visible;
    });
  }

  /** In first person, could someone standing there be seen? (Any tile they overlap is in view.) */
  private inSight(pos: Vec2): boolean {
    const x = toWorld(pos.x);
    const z = toWorld(pos.y);
    return this.seen.anyIn(x - 0.3, z - 0.3, x + 0.3, z + 0.3);
  }

  /** The pause menu and the end of the shift need the mouse back; take it again afterwards. */
  private shareMouse(needed: boolean) {
    if (needed) {
      if (this.mouse.locked) {
        this.recapture = true;
        this.mouse.release();
      }
    } else if (this.recapture) {
      this.recapture = false;
      this.mouse.capture();
    }
  }

  /**
   * Aim assist, first person: when you start work on something, turn to face it, so your hands
   * are on the job and not on thin air (you can reach what's beside or behind you), and look
   * up again when it's done. It only sees you round at the start: look away, to keep watch,
   * and the view is yours.
   */
  private assistAim(turned: number, dt: number) {
    const active = useSettings.getState().aimAssist ? this.session.interaction : null;
    let aim = this.aiming;
    const ease = 1 - Math.exp(-dt * AIM_RATE);
    if (active) {
      const { target } = active;
      if (!aim || aim.id !== target.id) {
        // (Straight on to another job, "level" is still where you looked before the first.)
        const rest = aim && !aim.yours ? aim.rest : this.eyes.pitch;
        aim = this.aiming = { id: target.id, left: AIM_SECONDS, rest, yours: false };
      }
      if (turned > AIM_FREE) aim.yours = true;
      if (aim.yours || aim.left <= 0) return;
      aim.left -= dt;
      const eye = this.session.player.pos;
      const to = lookToward(
        { x: toWorld(eye.x), y: toWorld(eye.y) },
        { x: toWorld(target.pos.x), y: toWorld(target.pos.y) },
        TARGET_FRAME[target.kind].y,
        this.eyes.yaw,
      );
      this.eyes.ease(to, ease);
      return;
    }
    if (!aim) return;
    if (aim.id !== null) {
      // The job is over. Where you were looking is yours to keep if you chose it.
      if (aim.yours) {
        this.aiming = null;
        return;
      }
      aim.id = null;
      aim.left = AIM_SECONDS;
    }
    if (turned > AIM_FREE || aim.left <= 0) {
      this.aiming = null;
      return;
    }
    aim.left -= dt;
    this.eyes.ease({ yaw: this.eyes.yaw, pitch: aim.rest }, ease);
  }

  /**
   * A touch button that was tapped, not held, stays down by itself (see virtualInput): work
   * until the job is done or interrupted, sprint until you stop or run out of breath. This is
   * where it's let go again. `dt` is the simulated time since the last look.
   */
  private letGoOfKept(dt: number) {
    const s = this.session;
    const kept = this.kept;
    const over = s.status !== 'running';
    if (virtualInput.kept('interact')) {
      if (s.interaction) kept.working = true;
      else kept.workWaited += dt;
      // The job finished or was broken off, or there was never one to start.
      if (over || (!s.interaction && (kept.working || kept.workWaited > KEPT_WORK_WAIT))) {
        virtualInput.keep('interact', false);
      }
    }
    if (!virtualInput.kept('interact')) {
      kept.working = false;
      kept.workWaited = 0;
    }
    if (virtualInput.kept('sprint')) {
      const p = s.player;
      if (p.moving) {
        kept.ran = true;
        kept.still = 0;
      } else if (kept.ran) kept.still += dt;
      else kept.sprintWaited += dt;
      const spent = p.stamina <= 0 && p.boost <= 0;
      const stopped = kept.still > KEPT_SPRINT_REST || kept.sprintWaited > KEPT_SPRINT_WAIT;
      if (over || spent || stopped) virtualInput.keep('sprint', false);
    }
    if (!virtualInput.kept('sprint')) {
      kept.ran = false;
      kept.still = 0;
      kept.sprintWaited = 0;
    }
  }

  /**
   * Which way the guide's route goes from here, as the HUD's arrow shows it: radians clockwise
   * from straight up the screen (in first person, from straight ahead).
   */
  private arrowAlong(route: readonly Vec2[], firstPerson: boolean): number | null {
    if (route.length < 2) return null;
    const p = this.session.player.pos;
    const ahead =
      marksAlong(route, progressAlong(route, p) + ARROW_AHEAD, 1, 1)[0] ?? route[route.length - 1]!;
    const dx = ahead.x - p.x;
    const dy = ahead.y - p.y;
    // Standing on it: there's no way to point.
    if (Math.hypot(dx, dy) < TILE_SIZE * 0.25) return null;
    if (firstPerson) return bearingTo(p, this.eyes.yaw, ahead);
    // From above: where that is on the screen (the camera's axes on the ground are fixed).
    const { screenUp, screenRight } = this.iso;
    return Math.atan2(dx * screenRight.x + dy * screenRight.y, dx * screenUp.x + dy * screenUp.y);
  }

  /** The guide, drawn into the world: see `ShiftSession.guidance` for what it suggests. */
  private drawGuide(dt: number, time: number, firstPerson: boolean) {
    const s = this.session;
    const p = s.player.pos;
    const on = useSettings.getState().guide && s.status === 'running';
    const guidance = on ? s.guidance() : null;
    this.trail.update(guidance?.route ?? null, p, time, TRAIL_STYLES[this.mode]);
    guideArrow.angle = guidance ? this.arrowAlong(guidance.route, firstPerson) : null;

    const goal = guidance?.goal;
    const height = goal ? BEACON_HEIGHT[goal.kind] : undefined;
    if (
      goal?.target &&
      height !== undefined &&
      Math.hypot(goal.target.x - p.x, goal.target.y - p.y) > BEACON_CLEAR
    ) {
      const size = firstPerson ? 0.2 : 0.36;
      this.beacon.show(toWorld(goal.target.x), height, toWorld(goal.target.y), size, time);
    } else this.beacon.hide();

    this.glintsDue -= dt;
    if (this.glintsDue <= 0) {
      this.glintsDue = GLINT_SECONDS;
      const spots: { x: number; y: number; z: number }[] = [];
      if (on) {
        for (const f of s.fixtures) {
          if (Math.hypot(f.pos.x - p.x, f.pos.y - p.y) > GLINT_RANGE || !s.canScrap(f)) continue;
          // From above, whatever you've come across; through your own eyes, what's in view.
          const known = firstPerson ? this.inSight(f.pos) : s.explored.has(f.tile.col, f.tile.row);
          if (known) {
            spots.push({ x: toWorld(f.pos.x), y: TARGET_FRAME.fixture.y, z: toWorld(f.pos.y) });
          }
        }
      }
      this.glints.place(spots);
    }
    this.glints.update(time);
  }

  /** Dynamic quality: render less when the device can't keep up (see QualityGovernor). */
  private applyQuality() {
    const q = this.quality.current;
    this.renderer.setPixelRatio(q.ratio);
    this.scene.environment = q.reflections ? this.envMap : null;
    this.world.setShadows(q.shadows);
    this.world.setGrain(q.grain);
    if (q.effects !== 0) this.post?.setLevel(q.effects);
    this.resize();
  }

  private onBlur = () => {
    if (this.session.status === 'running') useShiftStore.getState().setPaused(true);
  };

  private onVisibility = () => {
    if (document.hidden) this.onBlur();
  };

  private onContextLost = () => {
    this.lost = true;
    this.onBlur();
    this.contextLost?.();
  };

  private resize() {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    const ratio = this.renderer.getPixelRatio();
    if (w === this.fitted.w && h === this.fitted.h && ratio === this.fitted.ratio) return;
    this.fitted = { w, h, ratio };
    this.renderer.setSize(w, h);
    this.iso.resize(w, h);
    this.eyes.resize(w, h);
    this.hands.fit(this.eyes.frame.aspect, this.eyes.frame.fov);
    this.glints.fit(ratio);
    this.fitShadows();
    const buffer = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.post?.setSize(buffer.x, buffer.y);
    this.mirror.setSize(buffer.x, buffer.y);
    // A resized canvas is blank until it's drawn again, paused or not.
    this.drawnAt = -Infinity;
  }

  private loop = (now: number) => {
    if (this.destroyed) return;
    this.frame = requestAnimationFrame(this.loop);
    const raw = (now - this.last) / 1000;
    const dt = Math.min(0.25, raw);
    this.last = now;

    const store = useShiftStore.getState();
    const running = this.session.status === 'running';
    // An engine that can no longer draw must not play on unseen: it stays paused, whatever
    // is pressed, until another takes over.
    const pausePressed = this.input.pausePressed();
    if (pausePressed && running && !this.lost) store.togglePause();
    if (this.input.mapPressed() && running && !this.lost) store.toggleMap();
    if (this.input.viewPressed() && running) useSettings.getState().toggleView();
    const paused = useShiftStore.getState().paused || this.lost;
    const firstPerson = this.mode === 'fps';
    this.shareMouse(paused || !running);
    // Always drained, so a drag made while paused doesn't spin you round on resume.
    const turned = this.mouse.take();
    this.turning = { x: 0, y: 0 };
    if (!paused) {
      if (firstPerson && running) {
        const dx = turned.x + this.input.turn() * TURN_RATE * dt;
        this.eyes.turn(dx, turned.y);
        if (dt > 0) this.turning = { x: dx / dt, y: turned.y / dt };
        this.assistAim(Math.abs(dx) + Math.abs(turned.y), dt);
      }
      const input = this.input.read(firstPerson ? this.eyes.basis : this.iso, firstPerson);
      // Where you look is where you face, throw and reach.
      if (firstPerson) input.aim = this.eyes.yaw;
      // One-shot actions wait for the next simulation step (a fast display can draw a frame
      // without stepping), then fire exactly once.
      this.pendingAbility ||= input.ability;
      this.pendingUse = input.use ?? this.pendingUse;
      this.accumulator = Math.min(this.accumulator + dt, STEP * MAX_STEPS_PER_FRAME);
      let stepped = 0;
      while (this.accumulator >= STEP) {
        this.stepFrom = { ...this.session.player.pos };
        this.session.tick(STEP, { ...input, ability: this.pendingAbility, use: this.pendingUse });
        this.pendingAbility = false;
        this.pendingUse = null;
        this.accumulator -= STEP;
        stepped += STEP;
      }
      // (Only once the simulation has had the chance to act on what's being pressed.)
      if (stepped > 0) this.letGoOfKept(stepped);
    }

    if (this.resizePending) {
      this.resizePending = false;
      this.resize();
    }
    const idle = paused && running;
    // Paused frames cost next to nothing, so they show what rate the screen is really being
    // refreshed at (it changes: Low Power Mode, a phone running hot).
    if (idle) displayRate.sample(raw * 1000);
    // Passed on only when it has been measured afresh: the governor also corrects its own idea
    // of the rate from what it sees in play, and repeating an old measurement would undo that.
    if (displayRate.hz !== this.fedHz) {
      this.fedHz = displayRate.hz;
      if (this.quality.setDisplayRate(this.fedHz)) this.applyQuality();
    }
    // Only frames that were drawn for play say how well the device is keeping up.
    if (!idle && !this.lost && this.quality.sample(raw) !== null) this.applyQuality();
    const sinceDrawn = now - this.drawnAt;
    if (!this.lost && (!idle || sinceDrawn >= PAUSED_FRAME_MS)) {
      this.draw(idle ? Math.min(0.25, sinceDrawn / 1000) : dt, now / 1000);
      this.drawnAt = now;
      this.firstFrame?.();
      this.firstFrame = undefined;
    }
    this.bridge.publish(now);
  };

  private draw(dt: number, time: number) {
    const s = this.session;
    const p = s.player;
    const px = toWorld(p.pos.x);
    const pz = toWorld(p.pos.y);
    const firstPerson = this.mode === 'fps';

    // Player.
    this.kickUpDust(
      this.player.sync(
        {
          pos: p.pos,
          facing: p.facing,
          running: p.sprinting,
          act: s.interaction ? JOB_ACTS[s.interaction.target.kind] : null,
          // An eye on whatever is within reach.
          lookAt: s.currentTarget?.pos ?? null,
        },
        dt,
      ),
    );
    const carrying = bagTotal(s.bag) > 0;
    if (this.player.model.sack) this.player.model.sack.visible = carrying;
    const blink = p.grace > 0 ? (Math.floor(time * 8) % 2 === 0 ? 0.35 : 0.9) : 1;
    const opacity = p.abilityActive > 0 ? 0.45 : blink;
    this.player.root.traverse((o) => {
      const mat = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (mat && 'opacity' in mat) {
        mat.transparent = opacity < 1;
        mat.opacity = opacity;
      }
    });

    // NPCs: hidden by the fog of war unless in your line of sight.
    this.heardFrom.length = 0;
    const boss = s.boss;
    const bossIcon: IconKind =
      boss.mode === 'chase' ? '!' : boss.mode === 'patrol' || boss.mode === 'inspect' ? '' : '?';
    this.chasedFor = boss.mode === 'chase' ? this.chasedFor + dt : 0;
    const bossAct: Act | null =
      boss.mode === 'chase'
        ? this.chasedFor < POINT_SECONDS
          ? 'point'
          : null
        : boss.mode === 'suspicious' || boss.mode === 'search' || boss.mode === 'inspect'
          ? 'scan'
          : null;
    // Whoever has noticed you looks at you.
    const watching = (sure: number, alarmed: boolean) =>
      alarmed || sure > NOTICING ? p.pos : null;
    this.syncNpc(
      this.boss,
      {
        pos: boss.pos,
        facing: boss.facing,
        running: boss.mode === 'chase',
        act: bossAct,
        lookAt: watching(boss.detection, boss.mode === 'chase'),
      },
      s.bossCone(),
      VisionCone.bossColor(boss.mode),
      bossIcon,
      1.55,
      dt,
      time,
    );
    s.students.forEach((st, i) => {
      const asleep = st.mode === 'asleep';
      const icon: IconKind =
        st.mode === 'alarmed' ? '!' : asleep ? 'z' : st.detection > 0.05 ? '?' : '';
      const color = st.mode === 'alarmed' ? PALETTE.coneChase : PALETTE.coneStudent;
      this.syncNpc(
        this.students[i]!,
        {
          pos: st.pos,
          facing: st.facing,
          act: st.mode === 'alarmed' ? 'point' : asleep ? 'doze' : null,
          lookAt: asleep ? null : watching(st.detection, st.mode === 'alarmed'),
        },
        s.studentCone(st),
        color,
        icon,
        1.1,
        dt,
        time,
      );
    });
    s.teachers.forEach((t, i) => {
      const icon: IconKind =
        t.mode === 'confront' ? '!' : t.mode === 'suspicious' || t.detection > 0.05 ? '?' : '';
      const color = t.mode === 'confront' ? PALETTE.coneChase : PALETTE.coneTeacher;
      this.syncNpc(
        this.teachers[i]!,
        {
          pos: t.pos,
          facing: t.facing,
          act:
            t.mode === 'confront'
              ? 'point'
              : t.mode === 'suspicious'
                ? 'scan'
                : t.mode === 'teach'
                  ? 'lecture'
                  : null,
          lookAt: watching(t.detection, t.mode === 'confront'),
        },
        s.teacherCone(t),
        color,
        icon,
        1.5,
        dt,
        time,
      );
    });

    const c = s.custodian;
    if (c && this.custodian) {
      const icon: IconKind =
        c.mode === 'radio' ? '!' : c.mode === 'suspicious' || c.mode === 'inspect' ? '?' : '';
      this.syncNpc(
        this.custodian,
        {
          pos: c.pos,
          facing: c.facing,
          crouching: c.mode === 'inspect',
          act:
            c.mode === 'mop'
              ? 'mop'
              : c.mode === 'radio'
                ? 'radio'
                : c.mode === 'suspicious'
                  ? 'scan'
                  : null,
          lookAt: watching(c.detection, false),
        },
        s.custodianCone(c),
        c.mode === 'radio' ? PALETTE.coneChase : PALETTE.coneCustodian,
        icon,
        1.45,
        dt,
        time,
      );
      // He hums and grumbles to himself while he works.
      this.chatter -= dt;
      if (this.chatter <= 0) {
        this.chatter = 18 + Math.random() * 14;
        if (c.mode === 'mop')
          this.custodian.bubble.say(custodianLine('mopping', this.remarks++), '#33691e');
      }
    }
    this.wetFloors.update(s);

    // Interactions.
    const target = s.currentTarget;
    // (The ring would be a white arc right under your feet in first person.)
    this.focusRing.visible = !!target && !firstPerson;
    if (target) {
      const tx = toWorld(target.pos.x);
      const tz = toWorld(target.pos.y);
      const color = target.enabled ? PALETTE.focus : PALETTE.focusDisabled;
      this.focusRing.position.set(tx, 0.04, tz);
      const mat = this.focusRing.material as THREE.MeshBasicMaterial;
      mat.color.setHex(color);
      mat.opacity = target.enabled ? 0.55 + Math.sin(time * 6) * 0.25 : 0.35;
      // From behind your own eyes the ring is under the thing, out of view: frame the thing.
      const frame = TARGET_FRAME[target.kind];
      if (firstPerson && !s.interaction) {
        const away = Math.hypot(tx - toWorld(s.player.pos.x), tz - toWorld(s.player.pos.y));
        const size = frame.size * Math.min(1, away / FRAME_FULL_AT);
        this.focusFrame.show(tx, frame.y, tz, size, color, target.enabled, time);
      } else this.focusFrame.hide();
    } else this.focusFrame.hide();
    const active = s.interaction;
    this.progress.sprite.visible = !!active;
    if (active) {
      this.progress.set(active.elapsed / active.target.duration);
      // Over the worker's head; from behind their eyes, over what they're working on.
      if (firstPerson) {
        this.progress.sprite.position.set(
          toWorld(active.target.pos.x),
          1.05,
          toWorld(active.target.pos.y),
        );
      } else this.progress.sprite.position.set(px, 1.55, pz);
      if (active.target.kind === 'fixture' && Math.random() < dt * 30) {
        this.sparks.emit(toWorld(active.target.pos.x), 0.5, toWorld(active.target.pos.y), 2);
      }
    }
    this.sparks.update(dt);
    this.dust.update(dt);
    this.pops.update(dt);
    // Energy drink: a fizzy trail while it lasts.
    if (p.boost > 0 && p.moving && Math.random() < dt * 20) this.dust.emit(px, pz, 0.3, 0x80deea);

    for (const f of s.fixtures) {
      let dial = this.recharge.get(f.id);
      if (f.rechargeLeft > 0) {
        if (!dial) {
          dial = new Dial('#90a4ae', 0.34, 'pie');
          dial.sprite.position.set(toWorld(f.pos.x), 1.05, toWorld(f.pos.y));
          this.recharge.set(f.id, dial);
          this.scene.add(dial.sprite);
        }
        // (Not through a wall, in first person.)
        dial.sprite.visible = !firstPerson || this.inSight(f.pos);
        dial.set(1 - f.rechargeLeft / f.rechargeTotal);
      } else if (dial) {
        dial.sprite.visible = false;
      }
    }

    for (const door of this.world.doors) {
      const state = s.doors.find((d) => d.id === door.id);
      const open = !!state && !state.locked;
      // It opens away from whoever unlocked it (decided as it starts to move).
      if (open && door.swing.at === 0 && door.swing.speed === 0) {
        const { x, z } = door.root.position;
        door.side = swingsAwayFrom(door.root.rotation.y, x, z, px, pz);
      }
      swing(door.swing, open, dt);
      door.leaf.rotation.y = -door.swing.at * SWING_ANGLE * door.side;
    }

    const cw = s.coworker;
    this.zzz.visible = !cw.found && (!firstPerson || this.inSight(cw.pos));
    this.zzz.position.set(
      toWorld(cw.pos.x) + 0.2,
      0.75 + Math.sin(time * 1.5) * 0.08,
      toWorld(cw.pos.y),
    );

    // Camera, cutaway, shadows, fog.
    this.iso.follow(px, pz, dt, firstPerson);
    this.drawGuide(dt, time, firstPerson);
    if (firstPerson) {
      // Glide between simulation steps (unless the worker was just escorted somewhere else).
      const alpha = Math.min(1, this.accumulator / STEP);
      const jumped = Math.hypot(p.pos.x - this.stepFrom.x, p.pos.y - this.stepFrom.y) > TILE_SIZE;
      const from = jumped ? p.pos : this.stepFrom;
      const forward = this.eyes.basis.screenUp;
      const right = this.eyes.basis.screenRight;
      const walkSpeed = Math.max(1, Math.hypot(p.vel.x, p.vel.y));
      const strafe = p.moving ? (p.vel.x * right.x + p.vel.y * right.y) / walkSpeed : 0;
      this.eyes.update(
        toWorld(from.x + (p.pos.x - from.x) * alpha),
        toWorld(from.y + (p.pos.y - from.y) * alpha),
        dt,
        { sprinting: p.sprinting, strafe },
      );
      this.hands.update({
        ...this.eyes.gait,
        job: active?.target.kind ?? null,
        progress: active ? active.elapsed / active.target.duration : 0,
        carrying,
        turnX: this.turning.x,
        turnY: this.turning.y,
        strafe,
        pitch: this.eyes.pitch,
        time,
        dt,
      });
      const noticing: Threat[] = [
        { pos: boss.pos, level: boss.detection, alarmed: boss.mode === 'chase' },
        ...s.students.map((st) => ({
          pos: st.pos,
          level: st.detection,
          alarmed: st.mode === 'alarmed',
        })),
        ...s.teachers.map((t) => ({
          pos: t.pos,
          level: t.detection,
          alarmed: t.mode === 'confront',
        })),
      ];
      if (c) noticing.push({ pos: c.pos, level: c.detection, alarmed: c.mode === 'radio' });
      // And whoever you can hear moving about behind a wall.
      for (const pos of this.heardFrom)
        noticing.push({ pos, level: 0, alarmed: false, heard: true });
      this.threats.update(p.pos, this.eyes.yaw, s.status === 'running' ? noticing : [], time);
      // Shadows where you're looking, not behind you.
      this.world.update(px + forward.x * SHADOW_LEAD, pz + forward.y * SHADOW_LEAD, time);
      if (this.seen.update(p.pos, VIEW_RANGE)) this.world.cull(this.seen);
    } else {
      // Shadows cover what the camera shows, which is centred on where it's looking.
      this.world.update(this.iso.focus.x, this.iso.focus.z, time);
      this.fog.update(s);
    }
    this.world.walls.update(px, pz, this.iso.toCamera, this.iso.screenRight, dt, !firstPerson);

    const chased = s.status === 'running' && boss.mode === 'chase' ? 1 : 0;
    this.danger += (chased - this.danger) * Math.min(1, dt * 4);
    // Eyes take a moment to adjust to a darker or brighter room.
    const adaptTo = eyeAdaptation(s.playerLight, this.look.adaptation);
    this.adapted += (adaptTo - this.adapted) * Math.min(1, dt * 1.6);
    const camera = firstPerson ? this.eyes.camera : this.iso.camera;
    const { effects, mirror } = this.quality.current;
    // Everything is where it will be drawn: one pass over the scene's matrices for all passes.
    this.scene.updateMatrixWorld();
    if (this.post && mirror) {
      // The floor's reflection, drawn first. It's the one place you see yourself in first person.
      if (firstPerson) this.showBody(true);
      this.mirror.render(this.renderer, this.scene, camera);
      if (firstPerson) this.showBody(false);
      this.world.reflect(this.mirror.texture, this.mirror.matrix, this.look.mirror);
      // That pass drew this frame's shadows already.
      this.renderer.shadowMap.autoUpdate = false;
    } else this.world.reflect(null, this.mirror.matrix, 0);
    if (this.post && effects > 0) {
      const pulse = this.danger * (0.2 + 0.1 * Math.sin(time * 7));
      const exposure = this.look.exposure * this.adapted;
      this.post.render(this.scene, camera, this.look, time, pulse, exposure);
    } else {
      this.renderer.toneMappingExposure = this.look.exposure * this.adapted;
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.scene, camera);
    }
    this.renderer.shadowMap.autoUpdate = true;
  }

  /** Running feet kick up dust (only where you can see it). */
  private kickUpDust(footfalls: Footfall[]) {
    for (const f of footfalls) {
      if (f.run < 0.4) continue;
      if (!this.session.isVisibleToPlayer({ x: f.x * TILE_SIZE, y: f.z * TILE_SIZE })) continue;
      this.dust.emit(f.x, f.z, f.run);
    }
  }

  private syncNpc(
    v: NpcViews,
    pose: ActorPose,
    cone: Parameters<VisionCone['update']>[2],
    coneColor: number,
    icon: IconKind,
    iconHeight: number,
    dt: number,
    time: number,
  ) {
    const s = this.session;
    const firstPerson = this.mode === 'fps';
    // Top-down, the fog of war hides whoever is out of sight. In first person walls do that
    // already; the check only saves drawing people who are behind one.
    const visible = firstPerson ? this.inSight(pose.pos) : s.isVisibleToPlayer(pose.pos);
    const footfalls = v.actor.sync(pose, dt);
    if (visible) this.kickUpDust(footfalls);
    const apart = Math.hypot(pose.pos.x - s.player.pos.x, pose.pos.y - s.player.pos.y);
    v.actor.root.visible = visible && !(firstPerson && apart < FACE_TO_FACE);
    v.cone.group.visible = visible && cone.range > 0;
    if (visible && cone.range > 0) v.cone.update(s.grid, s.grid.sightCorners, cone, coneColor, 1);
    const audible = s.canHear(pose.pos);
    if (firstPerson) {
      // Nothing is drawn through a wall here: what's said out of sight still reaches you as a
      // message, and the bubble sits just over the head of whoever you can see saying it.
      v.bubble.update(
        toWorld(pose.pos.x),
        iconHeight + 0.12,
        toWorld(pose.pos.y),
        dt,
        visible,
        0.5,
      );
      v.icon.sync(pose.pos, icon, iconHeight - 0.12, time, visible);
    } else {
      // You hear what they say if you can see them or they're close enough to hear.
      v.bubble.update(
        toWorld(pose.pos.x),
        iconHeight + 0.45,
        toWorld(pose.pos.y),
        dt,
        visible || audible,
      );
      v.icon.sync(pose.pos, icon, iconHeight, time, visible || icon === '!');
    }
    v.ghost.sync(pose.pos, visible, dt);

    // Footsteps you can hear through walls: a ring on the floor from above, a tick on the
    // ring round the crosshair in first person.
    const heard = !visible && audible;
    if (heard && firstPerson) this.heardFrom.push(pose.pos);
    v.heard.visible = heard && !firstPerson;
    if (v.heard.visible) {
      const pulse = (time * 1.4) % 1;
      v.heard.position.set(toWorld(pose.pos.x), 0.05, toWorld(pose.pos.y));
      v.heard.scale.setScalar(0.6 + pulse * 1.4);
      (v.heard.material as THREE.MeshBasicMaterial).opacity = (1 - pulse) * 0.6;
    }
  }

  destroy() {
    this.destroyed = true;
    lastQuality = this.quality.settled ?? lastQuality;
    cancelAnimationFrame(this.frame);
    window.clearTimeout(this.endTimer);
    this.resizeObserver.disconnect();
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('pagehide', this.onBlur);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    this.unwatchSettings();
    this.mouse.dispose();
    this.input.dispose();
    this.bridge.dispose();
    this.session.events.clear();
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose();
      const mats = Array.isArray(mesh.material)
        ? mesh.material
        : mesh.material
          ? [mesh.material]
          : [];
      for (const m of mats) {
        (m as THREE.MeshBasicMaterial).map?.dispose();
        m.dispose();
      }
    });
    disposeModelCache();
    disposeTextureCache();
    this.envMap.dispose();
    this.kit.dispose();
    this.fog.dispose();
    this.post?.dispose();
    this.mirror.dispose();
    this.threats.dispose();
    this.focusFrame.dispose();
    guideArrow.angle = null;
    this.world.dispose();
    // Hand the context and its memory back now rather than whenever the canvas is garbage
    // collected: every shift makes a new one, and a phone allows only a few at a time. (Disposed
    // first, so three isn't listening for a loss it would try to recover from; shrunk, because
    // that is what releases the drawing buffer at once.)
    const canvas = this.renderer.domElement;
    this.renderer.dispose();
    canvas.width = 1;
    canvas.height = 1;
    if (!this.renderer.getContext().isContextLost()) this.renderer.forceContextLoss();
    canvas.remove();
    const w = window as unknown as { __copper?: { engine?: unknown } };
    if (w.__copper?.engine === this) delete w.__copper;
  }
}
