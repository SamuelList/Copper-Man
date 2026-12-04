import {
  applyLook,
  bearingTo,
  easeLook,
  EYE_HEIGHT,
  headBob,
  horizontalFov,
  lookBasis,
  lookToward,
  MAX_PITCH,
  restPitch,
  verticalFov,
} from './lookMath';

describe('first-person look math', () => {
  it('turns right with positive x and wraps around', () => {
    expect(applyLook({ yaw: 0, pitch: 0 }, 0.5, 0).yaw).toBeCloseTo(0.5);
    const wrapped = applyLook({ yaw: Math.PI - 0.1, pitch: 0 }, 0.3, 0).yaw;
    expect(wrapped).toBeCloseTo(-Math.PI + 0.2);
    expect(applyLook({ yaw: -Math.PI + 0.1, pitch: 0 }, -0.3, 0).yaw).toBeCloseTo(Math.PI - 0.2);
  });

  it("can't look past straight up or down", () => {
    expect(applyLook({ yaw: 0, pitch: 0 }, 0, 10).pitch).toBe(MAX_PITCH);
    expect(applyLook({ yaw: 0, pitch: 0 }, 0, -10).pitch).toBe(-MAX_PITCH);
  });

  it('walks the way you face and strafes to your right', () => {
    // Facing east: forward is +x, right is south (+y on the map).
    const east = lookBasis(0);
    expect(east.screenUp.x).toBeCloseTo(1);
    expect(east.screenRight.y).toBeCloseTo(1);
    // Facing south: forward is +y, right is west.
    const south = lookBasis(Math.PI / 2);
    expect(south.screenUp.y).toBeCloseTo(1);
    expect(south.screenRight.x).toBeCloseTo(-1);
  });

  it('tells which side something is on', () => {
    const eye = { x: 100, y: 100 };
    // Looking east: south (down the map) is to your right, north to your left.
    expect(bearingTo(eye, 0, { x: 200, y: 100 })).toBeCloseTo(0);
    expect(bearingTo(eye, 0, { x: 100, y: 200 })).toBeCloseTo(Math.PI / 2);
    expect(bearingTo(eye, 0, { x: 100, y: 0 })).toBeCloseTo(-Math.PI / 2);
    expect(Math.abs(bearingTo(eye, 0, { x: 0, y: 100 }))).toBeCloseTo(Math.PI);
    // Turn to face it and it's dead ahead again.
    expect(bearingTo(eye, Math.PI / 2, { x: 100, y: 200 })).toBeCloseTo(0);
    expect(bearingTo(eye, Math.PI * 0.9, { x: 0, y: 100 })).toBeCloseTo(Math.PI * 0.1);
  });

  it('rests looking down a little: the floor a few steps ahead, not your feet', () => {
    for (const aspect of [21 / 9, 16 / 9, 4 / 3, 1, 9 / 16, 9 / 19.5]) {
      const rest = restPitch(aspect);
      expect(rest).toBeLessThan(0);
      // Dead centre of the view meets the floor a few tiles off, never at your toes.
      const meets = EYE_HEIGHT / Math.tan(-rest);
      expect(meets).toBeGreaterThan(2.5);
      expect(meets).toBeLessThan(6);
      // And from there you can still tip the view a long way either way.
      expect(applyLook({ yaw: 0, pitch: rest }, 0, -1).pitch).toBeCloseTo(rest - 1);
      expect(applyLook({ yaw: 0, pitch: rest }, 0, 1).pitch).toBeCloseTo(rest + 1);
    }
  });

  it('rests lower the taller the view, and the same on any wide screen', () => {
    expect(restPitch(16 / 9)).toBeCloseTo(restPitch(21 / 9));
    expect(restPitch(16 / 9)).toBeCloseTo(restPitch(3 / 2));
    expect(restPitch(1)).toBeLessThan(restPitch(16 / 9));
    expect(restPitch(9 / 16)).toBeLessThan(restPitch(1));
    expect(restPitch(9 / 16)).toBeCloseTo(restPitch(9 / 19.5));
  });

  it('faces what you start working on', () => {
    const eye = { x: 4, y: 4 };
    // Something to the south, at eye level: turn to it, look level.
    const level = lookToward(eye, { x: 4, y: 6 }, EYE_HEIGHT);
    expect(level.yaw).toBeCloseTo(Math.PI / 2);
    expect(level.pitch).toBeCloseTo(0);
    expect(bearingTo(eye, level.yaw, { x: 4, y: 6 })).toBeCloseTo(0);
    // Lower down, it's a look down; higher up, a look up.
    expect(lookToward(eye, { x: 6, y: 4 }, 0.4).pitch).toBeLessThan(-0.2);
    expect(lookToward(eye, { x: 6, y: 4 }, 1.4).pitch).toBeGreaterThan(0.2);
    // The further off it is, the less the head tips.
    expect(Math.abs(lookToward(eye, { x: 9, y: 4 }, 0.4).pitch)).toBeLessThan(
      Math.abs(lookToward(eye, { x: 5, y: 4 }, 0.4).pitch),
    );
  });

  it("doesn't stare at its own feet, or spin on the spot, when right on top of something", () => {
    const eye = { x: 4, y: 4 };
    const onTop = lookToward(eye, { x: 4, y: 4 }, 0, 1.2);
    expect(onTop.yaw).toBe(1.2);
    expect(onTop.pitch).toBeGreaterThan(-0.7);
    expect(lookToward(eye, { x: 4.05, y: 4 }, 0).pitch).toBe(onTop.pitch);
  });

  it('eases toward a look the short way round', () => {
    const from = { yaw: Math.PI - 0.2, pitch: 0.3 };
    const to = { yaw: -Math.PI + 0.2, pitch: -0.1 };
    const half = easeLook(from, to, 0.5);
    // Across the back (through PI), not the long way round through zero.
    expect(Math.abs(half.yaw)).toBeCloseTo(Math.PI);
    expect(half.pitch).toBeCloseTo(0.1);
    expect(easeLook(from, to, 0)).toEqual(from);
    expect(easeLook(from, to, 1).yaw).toBeCloseTo(to.yaw);
    expect(easeLook(from, to, 7).pitch).toBeCloseTo(to.pitch);
    // Over a few frames it settles on the target.
    let look = from;
    for (let i = 0; i < 60; i++) look = easeLook(look, to, 0.12);
    expect(look.yaw).toBeCloseTo(to.yaw, 2);
    expect(look.pitch).toBeCloseTo(to.pitch, 2);
  });

  it('keeps the field of view sensible on any screen', () => {
    expect(verticalFov(16 / 9)).toBeGreaterThan(60);
    expect(verticalFov(16 / 9)).toBeLessThan(70);
    expect(verticalFov(2.4)).toBe(58); // ultra-wide phone
    expect(verticalFov(0.5)).toBe(96); // portrait
  });

  it("doesn't leave a phone held upright looking down a tube", () => {
    // An iPhone's screen, upright, between its status bar and home indicator.
    const aspect = 390 / 751;
    expect(horizontalFov(aspect, verticalFov(aspect))).toBeGreaterThan(58);
    // And a monitor still sees what it always did.
    expect(horizontalFov(16 / 9, verticalFov(16 / 9))).toBeCloseTo(96);
  });

  it('bobs the head only while moving, once per step', () => {
    expect(headBob(1.3, 0)).toEqual({ x: 0, y: 0, roll: 0 });
    // Lowest as each foot lands (a quarter and three quarters through the cycle).
    const high = headBob(0, 1).y;
    expect(headBob(Math.PI / 2, 1).y).toBeLessThan(high);
    expect(headBob((3 * Math.PI) / 2, 1).y).toBeCloseTo(headBob(Math.PI / 2, 1).y);
    // Sprinting bobs more.
    expect(Math.abs(headBob(Math.PI / 2, 2).y)).toBeGreaterThan(
      Math.abs(headBob(Math.PI / 2, 1).y),
    );
  });
});
