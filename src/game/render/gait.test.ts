import { ACTS, cycleLength, FOOT, Gait, gaze, type GaitInput, type Pose } from './gait';

const DT = 1 / 60;
const base: GaitInput = {
  speed: 0,
  running: false,
  crouching: false,
  act: null,
  turnRate: 0,
  look: null,
  dt: DT,
};

function run(gait: Gait, input: Partial<GaitInput>, seconds: number) {
  let last = gait.update({ ...base, ...input });
  const strikes: number[] = [...last.strikes];
  for (let t = DT; t < seconds; t += DT) {
    last = gait.update({ ...base, ...input });
    strikes.push(...last.strikes);
  }
  return { last, strikes };
}

/** Every pose over `seconds`, each run through `read` (the gait hands back one pose object). */
function watch<T>(
  gait: Gait,
  input: Partial<GaitInput>,
  seconds: number,
  read: (pose: Pose) => T,
): T[] {
  const seen: T[] = [];
  for (let t = 0; t < seconds; t += DT) seen.push(read(gait.update({ ...base, ...input }).pose));
  return seen;
}

const span = (values: number[]) => Math.max(...values) - Math.min(...values);

/** Where a leg's foot is: how far its ankle and its lowest point are off the floor, and its tilt. */
function foot(pose: Pose, side: 'L' | 'R') {
  const hip = pose[`hip${side}`];
  const knee = pose[`knee${side}`];
  const ankle = pose.pelvis - (0.5 * Math.cos(hip) + 0.5 * Math.cos(hip + knee));
  const pitch = hip + knee + pose[`ankle${side}`];
  const reach = pitch >= 0 ? FOOT.heel * Math.sin(pitch) : FOOT.toe * Math.sin(-pitch);
  return { ankle, pitch, lowest: ankle - reach };
}

describe('gait', () => {
  it('stands at rest upright, its weight on a straight leg, feet flat', () => {
    const { last } = run(new Gait(), {}, 1);
    expect(last.pose.pelvis).toBeCloseTo(1, 2);
    expect(Math.abs(last.pose.lean)).toBeLessThan(0.01);
    expect(Math.min(Math.abs(last.pose.kneeL), Math.abs(last.pose.kneeR))).toBeLessThan(0.01);
    for (const side of ['L', 'R'] as const) {
      expect(foot(last.pose, side).lowest).toBeGreaterThan(-1e-6);
      expect(foot(last.pose, side).lowest).toBeLessThan(0.01);
    }
  });

  it('shifts its weight from one leg to the other while it stands about', () => {
    const leans = watch(new Gait(), {}, 20, (pose) => pose.sway);
    expect(Math.max(...leans)).toBeGreaterThan(0.03);
    expect(Math.min(...leans)).toBeLessThan(-0.03);
  });

  it('alternates feet, landing two steps per stride of distance travelled', () => {
    const speed = 4;
    const seconds = 3;
    const { strikes } = run(new Gait(), { speed }, seconds);
    const expectedSteps = (2 * speed * seconds) / cycleLength(speed);
    expect(strikes.length).toBeGreaterThan(expectedSteps - 2);
    expect(strikes.length).toBeLessThan(expectedSteps + 2);
    for (let i = 1; i < strikes.length; i++) expect(strikes[i]).not.toBe(strikes[i - 1]);
  });

  it('takes longer strides the faster it goes, at a quicker step', () => {
    const speeds = [1, 2, 3, 4.5, 6.5];
    for (let i = 1; i < speeds.length; i++) {
      const [slow, fast] = [speeds[i - 1]!, speeds[i]!];
      expect(cycleLength(fast)).toBeGreaterThan(cycleLength(slow));
      expect(fast / cycleLength(fast)).toBeGreaterThan(slow / cycleLength(slow));
    }
    // Even flat out, nobody's legs are a blur: under four steps a second.
    expect((2 * 6.5) / cycleLength(6.5)).toBeLessThan(4);
  });

  it('swings legs opposite each other and arms opposite the legs', () => {
    const gait = new Gait();
    run(gait, { speed: 2 }, 1);
    let checked = 0;
    for (let i = 0; i < 120; i++) {
      const { pose } = gait.update({ ...base, speed: 2 });
      if (Math.abs(pose.hipL) < 0.35) continue;
      checked++;
      expect(Math.sign(pose.hipL)).toBe(-Math.sign(pose.hipR));
      expect(Math.sign(pose.shoulderL)).toBe(-Math.sign(pose.hipL));
      expect(Math.sign(pose.shoulderR)).toBe(Math.sign(pose.hipL));
    }
    expect(checked).toBeGreaterThan(10);
  });

  it('runs with a bigger stride and a forward lean', () => {
    const maxHip = (g: Gait, input: Partial<GaitInput>) =>
      Math.max(...watch(g, input, 1, (pose) => Math.abs(pose.hipL)));
    const walker = new Gait();
    const runner = new Gait();
    const walk = run(walker, { speed: 2 }, 2);
    const sprint = run(runner, { speed: 6, running: true }, 2);
    expect(sprint.last.run).toBeGreaterThan(0.95);
    expect(sprint.last.pose.lean).toBeGreaterThan(walk.last.pose.lean + 0.15);
    expect(maxHip(runner, { speed: 6, running: true })).toBeGreaterThan(
      maxHip(walker, { speed: 2 }) + 0.2,
    );
  });

  it('breaks into a jog at speed without being told to run', () => {
    const stroll = run(new Gait(), { speed: 2 }, 2).last;
    const strollLean = stroll.pose.lean;
    const hurry = run(new Gait(), { speed: 4.6 }, 2).last;
    // It isn't a sprint (no dust kicked up), but the body is plainly running.
    expect(hurry.run).toBeLessThan(0.05);
    expect(hurry.pose.lean).toBeGreaterThan(strollLean + 0.08);
    expect(hurry.pose.elbowL).toBeGreaterThan(stroll.pose.elbowL + 0.3);
  });

  it('never puts a foot through the floor', () => {
    const cases: Partial<GaitInput>[] = [
      { speed: 0.6 },
      { speed: 2 },
      { speed: 3.6 },
      { speed: 6, running: true },
      { speed: 1, crouching: true },
      { speed: 0.9, act: 'mop' },
    ];
    for (const input of cases) {
      const gait = new Gait();
      const lowest = watch(gait, input, 3, (pose) =>
        Math.min(foot(pose, 'L').lowest, foot(pose, 'R').lowest, foot(pose, 'L').ankle),
      );
      expect(Math.min(...lowest)).toBeGreaterThan(-1e-6);
    }
  });

  it('keeps a foot on the floor at a walk, and leaves it between strides at a run', () => {
    const offFloor = (pose: Pose) => Math.min(foot(pose, 'L').lowest, foot(pose, 'R').lowest);
    const walker = new Gait();
    run(walker, { speed: 2 }, 1);
    expect(Math.max(...watch(walker, { speed: 2 }, 2, offFloor))).toBeLessThan(0.01);

    const runner = new Gait();
    run(runner, { speed: 6, running: true }, 1.5);
    const air = watch(runner, { speed: 6, running: true }, 2, offFloor);
    // Both feet in the air for part of every stride, one down for the rest of it.
    expect(Math.max(...air)).toBeGreaterThan(0.05);
    expect(Math.min(...air)).toBeLessThan(0.005);
    const flying = air.filter((gap) => gap > 0.02).length / air.length;
    expect(flying).toBeGreaterThan(0.15);
    expect(flying).toBeLessThan(0.7);
  });

  it('lands on the heel and pushes off from the toe', () => {
    const gait = new Gait();
    run(gait, { speed: 2 }, 1);
    const steps = watch(gait, { speed: 2 }, 2, (pose) => ({ ...foot(pose, 'L') }));
    const down = steps.filter((step) => step.lowest < 0.004);
    // On the floor toe-up, flat, and heel-up at different times in the step.
    expect(Math.max(...down.map((step) => step.pitch))).toBeGreaterThan(0.12);
    expect(Math.min(...down.map((step) => step.pitch))).toBeLessThan(-0.35);
    expect(down.some((step) => Math.abs(step.pitch) < 0.02)).toBe(true);
  });

  it('bobs as it walks, by a good deal less than stiff legs would', () => {
    const gait = new Gait();
    run(gait, { speed: 2 }, 1);
    const bob = span(watch(gait, { speed: 2 }, 2, (pose) => pose.pelvis));
    expect(bob).toBeGreaterThan(0.03);
    // Legs swinging half a radian each way with locked knees and ankles: 1 - cos(0.5).
    expect(bob).toBeLessThan(0.1);
  });

  it('rolls the hips over the standing leg and keeps the shoulders level', () => {
    const gait = new Gait();
    run(gait, { speed: 2 }, 1);
    const hips = watch(gait, { speed: 2 }, 2, (pose) => ({
      sway: pose.sway,
      tilt: pose.roll + pose.side,
      roll: pose.roll,
    }));
    expect(span(hips.map((h) => h.sway))).toBeGreaterThan(0.04);
    expect(span(hips.map((h) => h.roll))).toBeGreaterThan(0.05);
    // The torso leans back the other way.
    expect(span(hips.map((h) => h.tilt))).toBeLessThan(span(hips.map((h) => h.roll)) * 0.5);
  });

  it('crouches low with bent knees, keeping its feet flat on the floor', () => {
    const { last } = run(new Gait(), { crouching: true }, 1);
    expect(last.pose.pelvis).toBeLessThan(0.85);
    expect(last.pose.kneeL).toBeLessThan(-1);
    expect(last.pose.lean).toBeGreaterThan(0.3);
    expect(Math.abs(foot(last.pose, 'L').pitch)).toBeLessThan(0.02);
    expect(foot(last.pose, 'L').lowest).toBeCloseTo(0, 3);
  });

  it('eases into motion instead of snapping', () => {
    const gait = new Gait();
    const first = gait.update({ ...base, speed: 6, running: true });
    expect(first.run).toBeLessThan(0.2);
  });

  it('leans into a start and back against a stop', () => {
    const gait = new Gait();
    run(gait, { speed: 2 }, 2);
    const cruising = gait.update({ ...base, speed: 2 }).pose.lean;
    // Speeding up...
    let speed = 2;
    let most = -Infinity;
    for (let i = 0; i < 20; i++) {
      speed += 0.1;
      most = Math.max(most, gait.update({ ...base, speed }).pose.lean);
    }
    expect(most).toBeGreaterThan(cruising + 0.04);
    // ...and pulling up.
    let least = Infinity;
    for (let i = 0; i < 20; i++) {
      speed = Math.max(0.8, speed - 0.16);
      least = Math.min(least, gait.update({ ...base, speed }).pose.lean);
    }
    expect(least).toBeLessThan(cruising);
  });

  it('is out of breath for a while after a sprint', () => {
    const heaving = (gait: Gait) => span(watch(gait, {}, 2.5, (pose) => pose.breathe));
    const rested = new Gait();
    run(rested, {}, 1);
    const winded = new Gait();
    run(winded, { speed: 6, running: true }, 5);
    run(winded, {}, 0.5);
    const bent = winded.update({ ...base }).pose.lean;
    expect(heaving(winded)).toBeGreaterThan(heaving(rested) * 2);
    expect(bent).toBeGreaterThan(0.04);
    // And then gets it back.
    run(winded, {}, 25);
    expect(heaving(winded)).toBeLessThan(heaving(rested) * 1.3);
  });
});

describe('what the hands are busy with', () => {
  it('brings both hands forward to work on a fixture, hauling on it', () => {
    const gait = new Gait();
    const { last } = run(gait, { act: 'wrench' }, 1);
    expect(last.pose.shoulderL).toBeGreaterThan(0.6);
    expect(last.pose.shoulderR).toBeGreaterThan(0.6);
    expect(span(watch(gait, { act: 'wrench' }, 1, (pose) => pose.shoulderR))).toBeGreaterThan(0.25);
  });

  it('gives every act a pose of its own that holds together', () => {
    const settled = new Map<string, string>();
    for (const act of ACTS) {
      const gait = new Gait();
      const poses = watch(gait, { act }, 3, (pose) => ({ ...pose }));
      for (const pose of poses) {
        for (const value of Object.values(pose)) expect(Number.isFinite(value)).toBe(true);
        expect(pose.pelvis).toBeGreaterThan(0.5);
        expect(pose.pelvis).toBeLessThanOrEqual(1.001);
        expect(Math.min(foot(pose, 'L').lowest, foot(pose, 'R').lowest)).toBeGreaterThan(-1e-6);
      }
      const end = poses[poses.length - 1]!;
      settled.set(
        act,
        [end.shoulderL, end.shoulderR, end.elbowL, end.elbowR, end.head, end.pelvis]
          .map((v) => v.toFixed(1))
          .join(),
      );
    }
    expect(new Set(settled.values()).size).toBe(ACTS.length);
  });

  it('points with a straight arm, the other fist on a hip', () => {
    const { pose } = run(new Gait(), { act: 'point' }, 1).last;
    expect(pose.shoulderR).toBeGreaterThan(1.25);
    expect(pose.elbowR).toBeLessThan(0.3);
    expect(pose.elbowL).toBeGreaterThan(1);
    expect(pose.armOutL).toBeGreaterThan(0.2);
  });

  it('takes one hand to the radio and leaves the other be', () => {
    const idle = run(new Gait(), {}, 1).last.pose.shoulderR;
    const { pose } = run(new Gait(), { act: 'radio' }, 1).last;
    expect(pose.elbowL).toBeGreaterThan(1.8);
    expect(pose.shoulderR).toBeCloseTo(idle, 1);
  });

  it('nods off on its feet: head down, slowly sinking, then jerking back up', () => {
    const gait = new Gait();
    run(gait, { act: 'doze' }, 1);
    const head = watch(gait, { act: 'doze' }, 6, (pose) => pose.head);
    expect(Math.max(...head)).toBeLessThan(-0.25);
    expect(span(head)).toBeGreaterThan(0.1);
    // The drop is slow and the recovery quick.
    const steps = head.slice(1).map((value, i) => value - head[i]!);
    expect(Math.max(...steps)).toBeGreaterThan(-Math.min(...steps) * 3);
  });

  it('gets down beside someone to shake them awake', () => {
    const { pose } = run(new Gait(), { act: 'rouse' }, 1).last;
    expect(pose.pelvis).toBeLessThan(0.9);
    expect(pose.shoulderR).toBeGreaterThan(0.5);
  });

  it('mops in long strokes, both hands on the handle', () => {
    const gait = new Gait({ holds: 'mop' });
    run(gait, { act: 'mop' }, 1);
    const strokes = watch(gait, { act: 'mop' }, 3, (pose) => ({ ...pose }));
    expect(span(strokes.map((pose) => pose.shoulderR))).toBeGreaterThan(0.4);
    expect(Math.min(...strokes.map((pose) => pose.armInL))).toBeGreaterThan(0.5);
  });

  it('fades from one act to the next rather than jumping', () => {
    const gait = new Gait();
    run(gait, { act: 'point' }, 1);
    const before = gait.update({ ...base, act: 'point' }).pose.shoulderR;
    const after = gait.update({ ...base, act: null }).pose.shoulderR;
    expect(Math.abs(after - before)).toBeLessThan(0.3);
    expect(run(gait, {}, 1).last.pose.shoulderR).toBeLessThan(0.2);
  });
});

describe('carrying themselves', () => {
  it('holds a phone up in one hand and keeps looking at it as they walk', () => {
    const texter = new Gait({ holds: 'phone' });
    run(texter, { speed: 1.4 }, 1);
    const walk = watch(texter, { speed: 1.4 }, 2, (pose) => ({ ...pose }));
    expect(Math.min(...walk.map((pose) => pose.elbowR))).toBeGreaterThan(1.5);
    expect(span(walk.map((pose) => pose.shoulderR))).toBeLessThan(0.05);
    // The other arm swings as usual.
    expect(span(walk.map((pose) => pose.shoulderL))).toBeGreaterThan(0.3);
    const plain = run(new Gait(), { speed: 1.4 }, 2).last.pose.head;
    expect(walk[walk.length - 1]!.head).toBeLessThan(plain - 0.15);
    // Until something catches their eye.
    expect(run(texter, { speed: 1.4, look: 0.5 }, 1).last.pose.head).toBeGreaterThan(
      walk[walk.length - 1]!.head + 0.15,
    );
  });

  it('swings the arms as much as the style says', () => {
    const swing = (style: number) => {
      const gait = new Gait({ swing: style });
      run(gait, { speed: 2 }, 1);
      return span(watch(gait, { speed: 2 }, 2, (pose) => pose.shoulderL));
    };
    expect(swing(1.3)).toBeGreaterThan(swing(1) * 1.2);
    expect(swing(0.6)).toBeLessThan(swing(1) * 0.7);
  });

  it('stoops if that is how they stand', () => {
    expect(run(new Gait({ stoop: 0.14 }), {}, 1).last.pose.lean).toBeCloseTo(0.14, 2);
  });

  it("doesn't keep time with anybody else", () => {
    const a = new Gait({ seed: 0.1 });
    const b = new Gait({ seed: 0.6 });
    const breaths = (gait: Gait) => watch(gait, {}, 3, (pose) => pose.breathe);
    const [first, second] = [breaths(a), breaths(b)];
    expect(first.some((value, i) => Math.abs(value - second[i]!) > 0.005)).toBe(true);
  });

  it('bounces what is carried on the back, within bounds', () => {
    const gait = new Gait();
    const sack = watch(gait, { speed: 6, running: true }, 3, (pose) => pose.sack);
    expect(Math.max(...sack)).toBeLessThanOrEqual(1);
    expect(Math.min(...sack)).toBeGreaterThanOrEqual(-1);
    expect(span(sack)).toBeGreaterThan(1);
  });
});

describe('where the head turns', () => {
  it('turns to what has its attention', () => {
    const { pose } = run(new Gait(), { look: 0.8 }, 1.5).last;
    expect(pose.headYaw).toBeGreaterThan(0.55);
    expect(pose.headYaw).toBeLessThan(0.85);
    // The shoulders come round a little with it.
    expect(pose.twist).toBeGreaterThan(0.1);
  });

  it('lets the eyes wander when nothing does, and not far', () => {
    const yaw = watch(new Gait(), {}, 30, (pose) => pose.headYaw);
    expect(span(yaw)).toBeGreaterThan(0.2);
    expect(Math.max(...yaw.map(Math.abs))).toBeLessThan(0.4);
  });

  it('looks into a turn while walking', () => {
    const { pose } = run(new Gait(), { speed: 2, turnRate: 3 }, 1).last;
    const straight = run(new Gait(), { speed: 2 }, 1).last.pose;
    expect(pose.headYaw - straight.headYaw).toBeGreaterThan(0.1);
  });

  it('works out how far to turn to look at something', () => {
    // Facing east (heading 0) on a map whose y runs down.
    expect(gaze(0, 5, 0)).toBeCloseTo(0);
    // Something to the south-east is to the right: a turn the other way from the rig's left.
    expect(gaze(0, 5, 5)).toBeCloseTo(-Math.PI / 4);
    expect(gaze(0, 5, -5)).toBeCloseTo(Math.PI / 4);
    // Facing south, east is to the left.
    expect(gaze(Math.PI / 2, 3, 5)).toBeCloseTo(Math.atan2(3, 5));
    // No neck turns right round: beside them it stops short, behind them they don't try.
    expect(gaze(0, 0, 5)).toBeCloseTo(-1.15);
    expect(gaze(0, -5, 1)).toBeNull();
    expect(gaze(0, 0, 0)).toBeNull();
    // Headings wrap.
    expect(gaze(Math.PI - 0.1, -5, -0.5)).toBeCloseTo(gaze(-Math.PI - 0.1, -5, -0.5)!);
  });
});
