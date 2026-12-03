import { expect, test, type CDPSession, type Locator, type Page } from '@playwright/test';

/** Minimal view of the debug hook exposed with `?debug` (see GameEngine). */
interface DebugWindow {
  __copper?: {
    session: {
      player: { pos: { x: number; y: number }; sprinting: boolean; stamina: number };
      boss: { pos: { x: number; y: number } };
      bag: { capacity: number; contents: Record<string, number> };
      vanBoxes: { minX: number; maxX: number; minY: number; maxY: number }[];
      inventory: Record<string, number>;
    };
    /** Which camera is in use, and where first person is looking. */
    view(): { mode: 'iso' | 'fps'; yaw: number; pitch: number };
    /** Hold the renderer at one quality level (0 is best; out of range means lowest). */
    quality(level: number): void;
  };
}

const view = (page: Page) => page.evaluate(() => (window as DebugWindow).__copper!.view());

/** How far `to` is to the right of `from`, in radians (headings wrap around). */
const turned = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

const TILE = 32;

/** The worker's state, read straight from the simulation. */
const player = (page: Page) =>
  page.evaluate(() => {
    const s = (window as DebugWindow).__copper!.session;
    return {
      x: s.player.pos.x,
      y: s.player.pos.y,
      sprinting: s.player.sprinting,
      stamina: s.player.stamina,
      drinks: s.inventory['energy-drink'] ?? 0,
    };
  });

async function center(locator: Locator) {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Real touch events (they arrive as pointerType "touch", like a finger on an iPhone). */
const touch = (
  cdp: CDPSession,
  type: 'touchStart' | 'touchMove' | 'touchEnd',
  points: { x: number; y: number; id: number }[],
) =>
  cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: points.map((p) => ({ x: p.x, y: p.y, id: p.id })),
  });

/**
 * A quick tap with one finger, which also lifts any others. Both halves carry the time they
 * happened, as a finger's own events do: the protocol only answers a touch once the page has
 * handled it, so on a slow (software-rendered) page an unstamped lift would be timed long after
 * the press, and the tap would look like a hold.
 */
async function tapAt(cdp: CDPSession, point: { x: number; y: number; id: number }) {
  const pressed = Date.now() / 1000;
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: point.x, y: point.y, id: point.id }],
    timestamp: pressed,
  });
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
    timestamp: pressed + 0.08,
  });
}

test('plays a shift with touch controls on a phone', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // A shader that fails to compile is logged, not thrown.
  page.on('console', (m) => {
    if (m.type() === 'error' && /THREE|shader|WebGL/i.test(m.text())) errors.push(m.text());
  });
  const cdp = await page.context().newCDPSession(page);

  await page.goto('/?debug');
  await page.getByRole('button', { name: 'New Career' }).tap();
  await testInfo.attach('select', { body: await page.screenshot(), contentType: 'image/png' });
  await page.getByRole('radio', { name: /Dalton/ }).tap();
  await page.getByRole('button', { name: /Hire Dalton/ }).tap();
  await page.waitForFunction(() => Boolean((window as DebugWindow).__copper?.session), null, {
    timeout: 30_000,
  });

  // Phones get thumb controls instead of keyboard hints.
  await expect(page.getByTestId('touch-controls')).toBeVisible();
  await expect(page.getByText('hold to interact')).toBeHidden();

  // Park the boss far away so nothing interrupts the test.
  await page.evaluate((tile) => {
    (window as DebugWindow).__copper!.session.boss.pos = { x: 85 * tile, y: 27 * tile };
  }, TILE);

  // Drag the floating stick to the right: the worker walks screen-right.
  const start = await player(page);
  const zone = (await page.getByTestId('joystick').boundingBox())!;
  const from = { x: zone.x + zone.width * 0.4, y: zone.y + zone.height * 0.6, id: 1 };
  await touch(cdp, 'touchStart', [from]);
  for (let i = 1; i <= 5; i++) {
    await touch(cdp, 'touchMove', [{ ...from, x: from.x + i * 7 }]);
  }
  await page.waitForTimeout(900);
  const walked = await player(page);
  // Screen-right on the iso camera is +x and +y on the map.
  expect(walked.x - start.x).toBeGreaterThan(4);
  expect(walked.y - start.y).toBeGreaterThan(4);
  // Walking (even with the stick pushed all the way) never sprints.
  expect(walked.sprinting).toBe(false);

  // Hold the sprint button with the other thumb while steering: the worker runs.
  const sprintBtn = await center(page.getByTestId('touch-sprint'));
  const steer = { ...from, x: from.x + 35 };
  await touch(cdp, 'touchStart', [from]);
  await touch(cdp, 'touchMove', [steer]);
  await touch(cdp, 'touchStart', [steer, { ...sprintBtn, id: 2 }]);
  await expect.poll(async () => (await player(page)).sprinting).toBe(true);
  // (Held for long enough that it's plainly a hold, not a tap.)
  await page.waitForTimeout(450);
  await touch(cdp, 'touchEnd', []);
  // Once it's let go, walking is just walking again.
  await touch(cdp, 'touchStart', [from]);
  await touch(cdp, 'touchMove', [steer]);
  await page.waitForTimeout(300);
  expect((await player(page)).sprinting).toBe(false);
  await expect(page.getByTestId('touch-sprint')).toHaveAttribute('aria-pressed', 'false');

  // A tap on it instead, and it stays on with no thumb there: free to look around as you run.
  await page.evaluate(() => {
    const s = (window as DebugWindow).__copper!.session;
    s.player.stamina = 2.5;
  });
  await tapAt(cdp, { ...sprintBtn, id: 2 });
  await expect(page.getByTestId('touch-sprint')).toHaveAttribute('aria-pressed', 'true');
  await touch(cdp, 'touchStart', [from]);
  await touch(cdp, 'touchMove', [steer]);
  await expect.poll(async () => (await player(page)).sprinting).toBe(true);
  // Standing still turns it off again.
  await touch(cdp, 'touchEnd', []);
  await expect(page.getByTestId('touch-sprint')).toHaveAttribute('aria-pressed', 'false', {
    timeout: 20_000,
  });

  // The guide's chip says what to do next.
  await expect(page.getByTestId('goal')).toContainText(/Scrap the|Look for more/);

  // First person: the eye button switches camera, and dragging the right side turns your head.
  // (In a classroom with room to walk: indoors is also much less for a software renderer to
  // draw than the car park.)
  await page.evaluate((tile) => {
    (window as DebugWindow).__copper!.session.player.pos = { x: 11.5 * tile, y: 2.5 * tile };
  }, TILE);
  await page.getByRole('button', { name: 'Switch to first person view' }).tap();
  await expect.poll(async () => (await view(page)).mode).toBe('fps');
  const lookZone = (await page.getByTestId('look-zone').boundingBox())!;
  const eye = {
    x: lookZone.x + lookZone.width * 0.5,
    y: lookZone.y + lookZone.height * 0.3,
    id: 3,
  };
  const before = await view(page);
  await touch(cdp, 'touchStart', [eye]);
  for (let i = 1; i <= 6; i++) await touch(cdp, 'touchMove', [{ ...eye, x: eye.x + i * 12 }]);
  await touch(cdp, 'touchEnd', []);
  await expect
    .poll(async () => turned(before.yaw, (await view(page)).yaw), { timeout: 20_000 })
    .toBeGreaterThan(0.2);
  // Pushing the stick up walks the way you're looking.
  const facing = await view(page);
  const from3d = await player(page);
  await touch(cdp, 'touchStart', [from]);
  await touch(cdp, 'touchMove', [{ ...from, y: from.y - 40 }]);
  await expect
    .poll(
      async () => {
        const now = await player(page);
        return (
          (now.x - from3d.x) * Math.cos(facing.yaw) + (now.y - from3d.y) * Math.sin(facing.yaw)
        );
      },
      { timeout: 20_000 },
    )
    .toBeGreaterThan(6);
  await touch(cdp, 'touchEnd', []);
  // A couple of frames with every effect on (CI's software renderer starts without them), so
  // a shader that fails to compile shows up as an error.
  await page.evaluate(async () => {
    const copper = (window as DebugWindow).__copper!;
    copper.quality(0);
    for (let i = 0; i < 2; i++) await new Promise((done) => requestAnimationFrame(done));
    copper.quality(99);
  });
  await testInfo.attach('first-person', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
  await page.getByRole('button', { name: 'Switch to top-down view' }).tap();
  await expect.poll(async () => (await view(page)).mode).toBe('iso');

  // Gadgets show up in the tray and fire on tap.
  await page.evaluate(() => {
    const s = (window as DebugWindow).__copper!.session;
    s.inventory['energy-drink'] = 2;
    s.player.stamina = 0;
  });
  await page.getByRole('button', { name: /Use Energy Drink/ }).tap();
  await expect.poll(async () => (await player(page)).drinks).toBe(1);
  expect((await player(page)).stamina).toBeGreaterThan(1);

  // Hold the big hand button at the van to sell, while also holding the stick still with the
  // other thumb (multi-touch).
  await page.evaluate((tile) => {
    const s = (window as DebugWindow).__copper!.session;
    s.bag = { ...s.bag, contents: { ...s.bag.contents, copper: 0.75 } };
    // Just east of the van.
    const van = s.vanBoxes[s.vanBoxes.length - 1]!;
    s.player.pos = { x: van.maxX + tile * 0.5, y: (van.minY + van.maxY) / 2 };
  }, TILE);
  const interact = page.getByTestId('touch-interact');
  await expect(interact).toHaveAccessibleName(/Sell scrap/);
  await testInfo.attach('shift-landscape', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
  const btn = await center(interact);
  // A tap sets the worker to it, and they see the job through by themselves.
  await tapAt(cdp, { ...btn, id: 2 });
  await expect(page.getByTestId('shift-earned')).toHaveText('$30', { timeout: 10_000 });
  await expect(interact).toHaveAttribute('aria-pressed', 'false');
  // Holding it does the same, for as long as it's held.
  await page.evaluate(() => {
    const s = (window as DebugWindow).__copper!.session;
    s.bag = { ...s.bag, contents: { ...s.bag.contents, copper: 0.75 } };
  });
  await touch(cdp, 'touchStart', [{ ...from, id: 1 }]);
  await touch(cdp, 'touchStart', [
    { ...from, id: 1 },
    { ...btn, id: 2 },
  ]);
  await expect(page.getByTestId('shift-earned')).toHaveText('$60', { timeout: 10_000 });
  await touch(cdp, 'touchEnd', []);

  // Portrait works too.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(500);
  await expect(page.getByTestId('touch-controls')).toBeVisible();
  await testInfo.attach('shift-portrait', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
  await page.setViewportSize({ width: 844, height: 390 });

  // The Map chip under the bar opens the map. It covers the game's own buttons, and the game waits.
  await page.getByTestId('map-button').tap();
  const map = page.getByRole('dialog', { name: 'Map' });
  await expect(map).toBeVisible();
  await expect(page.getByTestId('map-where')).toContainText(/You're in .+ · \d+% explored/);
  const underneath = await page.getByTestId('map-button').evaluate((chip) => {
    const box = chip.getBoundingClientRect();
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return top?.closest('[role="dialog"]') ? 'the map' : (top?.tagName ?? 'nothing');
  });
  expect(underneath).toBe('the map');
  // Nothing of it hangs off the screen, and its buttons are big enough for a thumb.
  const sheet = (await map.locator('> *').first().boundingBox())!;
  expect(sheet.x).toBeGreaterThanOrEqual(0);
  expect(sheet.y).toBeGreaterThanOrEqual(0);
  expect(sheet.x + sheet.width).toBeLessThanOrEqual(844);
  expect(sheet.y + sheet.height).toBeLessThanOrEqual(390);
  const resume = map.getByRole('button', { name: 'Resume' });
  expect((await resume.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await testInfo.attach('map', { body: await page.screenshot(), contentType: 'image/png' });
  await resume.tap();
  await expect(map).toBeHidden();

  // Pause button → settings (the buttons move under the other thumb) → clock out → summary → shop.
  await page.getByRole('button', { name: 'Pause' }).tap();
  await page.getByRole('button', { name: 'Settings' }).tap();
  const hand = page.getByRole('radiogroup', { name: 'Buttons' });
  await hand.getByRole('radio', { name: 'Left' }).tap();
  await expect(page.getByTestId('touch-controls')).toHaveAttribute('data-handed', 'left');
  const leftHanded = (await page.getByTestId('touch-interact').boundingBox())!;
  expect(leftHanded.x + leftHanded.width).toBeLessThan(422);
  await testInfo.attach('settings', { body: await page.screenshot(), contentType: 'image/png' });
  await hand.getByRole('radio', { name: 'Right' }).tap();
  await expect(page.getByTestId('touch-controls')).toHaveAttribute('data-handed', 'right');
  await page.getByRole('button', { name: 'Back' }).tap();
  await page.getByRole('button', { name: 'Clock out early' }).tap();
  // It asks first, and the way out of the question is as big as the way through.
  const leaving = page.getByRole('alertdialog');
  await expect(leaving).toContainText('Clock out now?');
  for (const name of ['Keep working', 'Clock out']) {
    const button = (await leaving.getByRole('button', { name, exact: true }).boundingBox())!;
    expect(button.height).toBeGreaterThanOrEqual(44);
  }
  await testInfo.attach('leaving', { body: await page.screenshot(), contentType: 'image/png' });
  await leaving.getByRole('button', { name: 'Clock out', exact: true }).tap();
  await expect(page.getByRole('heading', { name: 'Day 1 complete' })).toBeVisible({
    timeout: 10_000,
  });
  await testInfo.attach('summary', { body: await page.screenshot(), contentType: 'image/png' });
  await page.getByRole('button', { name: /hardware store|shop/i }).tap();
  await expect(page.getByTestId('cash')).toHaveText('$60');
  await page.getByRole('tab', { name: 'Gadgets' }).tap();
  await page.getByRole('button', { name: 'Buy Energy Drink' }).tap();
  await expect(page.getByTestId('cash')).toHaveText('$40');
  await testInfo.attach('shop', { body: await page.screenshot(), contentType: 'image/png' });
  await page.getByRole('tab', { name: /Skills/ }).tap();
  await testInfo.attach('skills', { body: await page.screenshot(), contentType: 'image/png' });

  expect(errors).toEqual([]);
});
