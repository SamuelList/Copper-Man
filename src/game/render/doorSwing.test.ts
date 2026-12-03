import { swing, swingsAwayFrom, type Swing } from './doorSwing';

/** Where a door is at each frame while it's pushed open (or shut) for `seconds`. */
function play(door: Swing, open: boolean, seconds: number, dt = 1 / 60): number[] {
  const seen: number[] = [];
  for (let t = 0; t < seconds; t += dt) {
    swing(door, open, dt);
    seen.push(door.at);
  }
  return seen;
}

describe('a door on its hinges', () => {
  it('swings open in a fraction of a second and stays there', () => {
    const door = { at: 0, speed: 0 };
    const seen = play(door, true, 3);
    const nearly = seen.findIndex((at) => at > 0.95) / 60;
    expect(nearly).toBeGreaterThan(0.12);
    expect(nearly).toBeLessThan(0.5);
    expect(door.at).toBe(1);
    expect(door.speed).toBe(0);
  });

  it('knocks against its stop and comes back off it before settling', () => {
    const seen = play({ at: 0, speed: 0 }, true, 3);
    // It's on its way back by the frame after it hits.
    const hit = seen.findIndex((at, i) => i > 0 && at < seen[i - 1]!);
    expect(seen[hit - 1]).toBeGreaterThan(0.9);
    const rebound = Math.min(...seen.slice(hit));
    expect(rebound).toBeLessThan(0.96);
    // A knock, not a second swing.
    expect(rebound).toBeGreaterThan(0.8);
    // Whatever knocks follow are smaller, and it's still inside a second.
    expect(Math.min(...seen.slice(hit + 20))).toBeGreaterThan(rebound + 0.04);
    expect(Math.min(...seen.slice(60))).toBe(1);
  });

  it('never goes past its stop or through its frame', () => {
    const door = { at: 0, speed: 0 };
    for (const at of [...play(door, true, 1.5), ...play(door, false, 1.5)]) {
      expect(at).toBeGreaterThanOrEqual(0);
      expect(at).toBeLessThanOrEqual(1);
    }
    expect(door.at).toBe(0);
  });

  it('gathers speed rather than starting at full tilt', () => {
    const seen = play({ at: 0, speed: 0 }, true, 0.2);
    expect(seen[1]! - seen[0]!).toBeLessThan(seen[7]! - seen[6]!);
  });

  it('moves the same whether frames are fast or slow', () => {
    const smooth = { at: 0, speed: 0 };
    const choppy = { at: 0, speed: 0 };
    play(smooth, true, 0.3, 1 / 120);
    play(choppy, true, 0.3, 1 / 20);
    expect(choppy.at).toBeCloseTo(smooth.at, 1);
    // A frame that takes seconds (the page was in the background) doesn't fling it anywhere.
    const stalled = { at: 0, speed: 0 };
    swing(stalled, true, 5);
    expect(stalled.at).toBeGreaterThan(0);
    expect(stalled.at).toBeLessThanOrEqual(1);
  });

  it('stays shut while it is locked, and open once it has been opened', () => {
    const shut = { at: 0, speed: 0 };
    play(shut, false, 1);
    expect(shut).toEqual({ at: 0, speed: 0 });
    const open = { at: 1, speed: 0 };
    play(open, true, 1);
    expect(open).toEqual({ at: 1, speed: 0 });
  });
});

describe('which way a door opens', () => {
  it('swings away from whoever is opening it', () => {
    // A door across a north-south passage (not turned): its +Z side is the south.
    expect(swingsAwayFrom(0, 10.5, 4.5, 10.5, 5.4)).toBe(-1);
    expect(swingsAwayFrom(0, 10.5, 4.5, 10.5, 3.6)).toBe(1);
    // Standing off to one side makes no difference.
    expect(swingsAwayFrom(0, 10.5, 4.5, 11.2, 5.1)).toBe(-1);
  });

  it('allows for a door turned to cross an east-west passage', () => {
    // Turned a quarter, its +Z side faces east.
    expect(swingsAwayFrom(Math.PI / 2, 10.5, 4.5, 11.4, 4.5)).toBe(-1);
    expect(swingsAwayFrom(Math.PI / 2, 10.5, 4.5, 9.6, 4.5)).toBe(1);
  });
});
