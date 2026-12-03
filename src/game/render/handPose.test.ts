import {
  ACT_SECONDS,
  handRest,
  handsPose,
  ratchet,
  type HandAct,
  type HandJob,
  type HandsInput,
} from './handPose';

const idle = (over: Partial<HandsInput> = {}): HandsInput => ({
  aspect: 16 / 9,
  phase: 0,
  amount: 0,
  jobs: { fixture: 0, door: 0, van: 0, coworker: 0 },
  progress: 0,
  carry: 0,
  act: null,
  time: 0,
  ...over,
});

const on = (job: HandJob) => ({ fixture: 0, door: 0, van: 0, coworker: 0, [job]: 1 });

/** An iPhone's screen held upright, and on its side. */
const UPRIGHT = 390 / 751;
const SIDEWAYS = 844 / 390;
const SHAPES = [UPRIGHT, 0.75, 1, 4 / 3, 16 / 9, SIDEWAYS];

describe('where the hands rest', () => {
  it('keeps them low and either side of the view on a wide screen', () => {
    const { right, left } = handRest(16 / 9);
    expect(right.x).toBeGreaterThan(0.25);
    expect(left.x).toBeLessThan(-0.25);
    expect(right.y).toBeLessThan(-0.75);
    expect(left.y).toBeLessThan(right.y);
  });

  it('lifts them clear of the thumb controls on a phone held upright', () => {
    const { right, left } = handRest(UPRIGHT);
    // The stick and the buttons take up the bottom eighth or so of that screen.
    expect(right.y).toBeGreaterThan(-0.66);
    expect(left.y).toBeGreaterThan(-0.76);
    // And they're still on it, not hanging off the sides.
    expect(right.x).toBeLessThan(0.7);
    expect(left.x).toBeGreaterThan(-0.75);
  });

  it('moves smoothly from one to the other as the screen changes shape', () => {
    let last = handRest(2.4).right.y;
    for (let aspect = 2.3; aspect >= 0.4; aspect -= 0.1) {
      const y = handRest(aspect).right.y;
      expect(y).toBeGreaterThanOrEqual(last);
      expect(y - last).toBeLessThan(0.08);
      last = y;
    }
  });
});

describe('what the hands do', () => {
  it('rests where it should, give or take a breath', () => {
    for (const aspect of SHAPES) {
      const rest = handRest(aspect);
      const pose = handsPose(idle({ aspect, time: 3.7 }));
      expect(pose.right.x).toBeCloseTo(rest.right.x, 1);
      expect(pose.right.y).toBeCloseTo(rest.right.y, 1);
      expect(pose.left.x).toBeCloseTo(rest.left.x, 1);
      expect(pose.left.y).toBeCloseTo(rest.left.y, 1);
      expect(pose.right.reach).toBe(0);
    }
  });

  it('swings the arms against each other as you walk, and harder when you run', () => {
    const swing = (amount: number, phase: number) => {
      const pose = handsPose(idle({ amount, phase }));
      return pose.right.pitch - handsPose(idle()).right.pitch;
    };
    expect(swing(1, Math.PI / 2)).toBeGreaterThan(0);
    expect(swing(1, (3 * Math.PI) / 2)).toBeLessThan(0);
    expect(swing(2, Math.PI / 2)).toBeGreaterThan(swing(1, Math.PI / 2));
    const stepping = handsPose(idle({ amount: 1, phase: Math.PI / 2 }));
    const still = handsPose(idle());
    expect(stepping.right.pitch - still.right.pitch).toBeCloseTo(
      -(stepping.left.pitch - still.left.pitch),
    );
    // Hands dip as a foot lands.
    expect(stepping.right.y).toBeLessThan(still.right.y);
  });

  it('brings the wrench up to work and cranks it', () => {
    const rest = handsPose(idle());
    const twists = new Set<number>();
    for (let time = 0; time < 1; time += 0.1) {
      const pose = handsPose(idle({ jobs: on('fixture'), time }));
      expect(pose.right.y).toBeGreaterThan(rest.right.y + 0.15);
      expect(pose.left.y).toBeGreaterThan(rest.left.y + 0.15);
      // Toward the middle, where the work is.
      expect(pose.right.x).toBeLessThan(rest.right.x);
      expect(pose.left.x).toBeGreaterThan(rest.left.x);
      twists.add(Math.round(pose.right.twist * 100));
    }
    expect(twists.size).toBeGreaterThan(4);
  });

  it("doesn't swing hands that are busy", () => {
    const a = handsPose(idle({ jobs: on('door'), amount: 2, phase: 1 }));
    const b = handsPose(idle({ jobs: on('door'), amount: 0, phase: 0 }));
    expect(a.right.pitch).toBeCloseTo(b.right.pitch);
    expect(a.right.y).toBeCloseTo(b.right.y);
  });

  it('turns the key as the lock gives', () => {
    const early = handsPose(idle({ jobs: on('door'), progress: 0.3 }));
    const late = handsPose(idle({ jobs: on('door'), progress: 1 }));
    expect(Math.abs(late.right.twist - early.right.twist)).toBeGreaterThan(1);
  });

  it('holds the sack up where it can be seen', () => {
    const empty = handsPose(idle());
    const loaded = handsPose(idle({ carry: 1 }));
    expect(loaded.left.y).toBeGreaterThan(empty.left.y + 0.1);
    // On a phone held upright the hand is already in view.
    const upright = handsPose(idle({ aspect: UPRIGHT, carry: 1 }));
    expect(upright.left.y).toBeCloseTo(handRest(UPRIGHT).left.y, 1);
  });

  it('puts both hands up when caught, and brings them down again', () => {
    const rest = handsPose(idle());
    const up = handsPose(idle({ act: { id: 'caught', t: 0.5 } }));
    expect(up.right.y).toBeGreaterThan(rest.right.y + 0.3);
    expect(up.left.y).toBeGreaterThan(rest.left.y + 0.3);
    const done = handsPose(idle({ act: { id: 'caught', t: 1 } }));
    expect(done.right.y).toBeCloseTo(rest.right.y);
    expect(done.left.y).toBeCloseTo(rest.left.y);
  });

  it('shuts the cutters partway through a snip', () => {
    expect(handsPose(idle({ act: { id: 'snip', t: 0.1 } })).jaws).toBe(0);
    expect(handsPose(idle({ act: { id: 'snip', t: 0.6 } })).jaws).toBe(1);
    expect(handsPose(idle()).jaws).toBe(0);
  });

  it('starts and ends every act where the hands already were', () => {
    const rest = handsPose(idle({ time: 1 }));
    for (const id of Object.keys(ACT_SECONDS) as HandAct[]) {
      for (const t of [0, 1]) {
        const pose = handsPose(idle({ time: 1, act: { id, t } }));
        for (const side of ['right', 'left'] as const) {
          expect(pose[side].x).toBeCloseTo(rest[side].x);
          expect(pose[side].y).toBeCloseTo(rest[side].y);
          expect(pose[side].reach).toBeCloseTo(rest[side].reach);
          expect(pose[side].pitch).toBeCloseTo(rest[side].pitch);
        }
      }
    }
  });

  it('never leaves the screen or reaches too far, whatever is going on', () => {
    const jobs: (HandJob | null)[] = [null, 'fixture', 'door', 'van', 'coworker'];
    const acts: (HandAct | null)[] = [null, ...(Object.keys(ACT_SECONDS) as HandAct[])];
    for (const aspect of SHAPES) {
      for (const job of jobs) {
        for (const id of acts) {
          for (let step = 0; step <= 10; step++) {
            const pose = handsPose(
              idle({
                aspect,
                amount: 2,
                phase: step * 0.7,
                time: step * 0.37,
                carry: step % 2,
                progress: step / 10,
                jobs: job ? on(job) : idle().jobs,
                act: id ? { id, t: step / 10 } : null,
              }),
            );
            for (const arm of [pose.right, pose.left]) {
              expect(Math.abs(arm.x)).toBeLessThan(0.95);
              expect(arm.y).toBeLessThan(0.45);
              expect(arm.y).toBeGreaterThan(-1.2);
              // Closer than a wall can be: see SCALE in hands.ts.
              expect(arm.reach).toBeLessThan(0.45);
              expect(arm.reach).toBeGreaterThan(-0.5);
            }
            // Left stays left of right.
            expect(pose.left.x).toBeLessThan(pose.right.x);
          }
        }
      }
    }
  });
});

describe('the pull of a wrench', () => {
  it('heaves quickly and swings back slowly, over and over', () => {
    expect(ratchet(0)).toBe(0);
    expect(ratchet(0.3)).toBeCloseTo(1);
    expect(ratchet(0.999)).toBeCloseTo(0, 2);
    expect(ratchet(2.3)).toBeCloseTo(ratchet(0.3));
    for (let t = 0; t < 2; t += 0.05) {
      expect(ratchet(t)).toBeGreaterThanOrEqual(0);
      expect(ratchet(t)).toBeLessThanOrEqual(1);
    }
  });
});
