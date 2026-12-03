import { expect, test, type Page } from '@playwright/test';

/** Minimal view of the debug hook exposed with `?debug` (see GameEngine). */
interface DebugWindow {
  __copper?: {
    session: {
      elapsed: number;
      player: {
        pos: { x: number; y: number };
        abilityActive: number;
        sprinting: boolean;
        stamina: number;
      };
      boss: { pos: { x: number; y: number }; mode: string };
      bag: { capacity: number; contents: Record<string, number> };
      vanBoxes: { minX: number; maxX: number; minY: number; maxY: number }[];
      doors: { id: string; locked: boolean }[];
    };
    /** The renderer's side of things (only what the tests look at). */
    engine: { world: { doors: { id: string; swing: { at: number } }[] } };
    /** Which camera is in use, and where first person is looking. */
    view(): { mode: 'iso' | 'fps'; yaw: number; pitch: number };
    /** Hold the renderer at one quality level (0 is best; out of range means lowest). */
    quality(level: number): void;
  };
}

const TILE = 32;

/** The camera, where it's looking, and where the worker is and faces. */
const look = (page: Page) =>
  page.evaluate(() => {
    const c = (window as DebugWindow).__copper!;
    const p = c.session.player as unknown as { pos: { x: number; y: number }; facing: number };
    return { ...c.view(), x: p.pos.x, y: p.pos.y, facing: p.facing };
  });

/**
 * A software rasteriser (CI) starts the game at its lowest quality, which skips most of the
 * renderer. Draw a couple of frames with everything on, so every shader is compiled and any
 * that fails shows up as an error, then go back to something it can run.
 */
const drawAtFullQuality = (page: Page) =>
  page.evaluate(async () => {
    const copper = (window as DebugWindow).__copper!;
    copper.quality(0);
    for (let i = 0; i < 2; i++) await new Promise((done) => requestAnimationFrame(done));
    copper.quality(99);
  });

/** How far `to` is to the right of `from`, in radians (headings wrap around). */
const turned = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

async function waitForSession(page: Page) {
  await page.waitForFunction(() => Boolean((window as DebugWindow).__copper?.session), null, {
    timeout: 60_000,
  });
}

test('a full day: hire, sneak, sprint, sell, clock out, shop, next day', async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // A shader that fails to compile is logged, not thrown.
  page.on('console', (m) => {
    if (m.type() === 'error' && /THREE|shader|WebGL/i.test(m.text())) errors.push(m.text());
  });

  await page.goto('/?debug');
  await expect(page.getByRole('heading', { name: /PROJECT/ })).toBeVisible();
  // Top-down is the default camera.
  await expect(page.getByRole('radio', { name: 'Top-down' })).toBeChecked();
  await page.getByRole('button', { name: 'New Career' }).click();
  await page.getByRole('radio', { name: /Dalton/ }).click();
  await page.getByRole('button', { name: /Hire Dalton/ }).click();

  // The world is built a moment after the screen appears; a software renderer takes a while.
  await expect(page.locator('canvas')).toBeVisible({ timeout: 60_000 });
  await waitForSession(page);
  await expect(page.getByTestId('hud')).toBeVisible();
  await drawAtFullQuality(page);

  // Clock is running.
  await expect
    .poll(() => page.evaluate(() => (window as DebugWindow).__copper!.session.elapsed), {
      timeout: 10_000,
    })
    .toBeGreaterThan(1);

  // Keyboard moves the worker.
  const startX = await page.evaluate(() => (window as DebugWindow).__copper!.session.player.pos.x);
  await page.keyboard.down('d');
  await page.waitForTimeout(600);
  await page.keyboard.up('d');
  const movedX = await page.evaluate(() => (window as DebugWindow).__copper!.session.player.pos.x);
  expect(movedX).toBeGreaterThan(startX);

  // Q triggers Dalton's "Act Like a Student".
  await page.keyboard.press('q');
  await expect
    .poll(() => page.evaluate(() => (window as DebugWindow).__copper!.session.player.abilityActive))
    .toBeGreaterThan(0);

  // Shift sprints (and burns stamina); the light meter shows how lit you are.
  await page.keyboard.down('Shift');
  await page.keyboard.down('a');
  await expect
    .poll(() => page.evaluate(() => (window as DebugWindow).__copper!.session.player.sprinting))
    .toBe(true);
  await page.keyboard.up('a');
  await page.keyboard.up('Shift');
  expect(
    await page.evaluate(() => (window as DebugWindow).__copper!.session.player.stamina),
  ).toBeLessThan(2.5);
  await expect(page.getByTestId('visibility')).toContainText(/Bright|Dim|Dark/);

  // The guide says what to do next (something it can see from the van: nothing's been found yet).
  await expect(page.getByTestId('goal')).toContainText(/Scrap the|Look for more/);

  // Pause and resume with Esc / the overlay. The settings are in there: the guide goes off.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible();
  await page.getByRole('button', { name: 'Settings' }).click();
  const guide = page.getByRole('radiogroup', { name: 'Guide' });
  await guide.getByRole('radio', { name: 'Off' }).click();
  await expect(page.getByTestId('goal')).toBeHidden();
  await guide.getByRole('radio', { name: 'On' }).click();
  await expect(page.getByTestId('goal')).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'Resume' }).click();
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeHidden();

  // The map (M): the school as far as it's been seen, over a game that waits.
  const map = page.getByRole('dialog', { name: 'Map' });
  const elapsed = () => page.evaluate(() => (window as DebugWindow).__copper!.session.elapsed);
  await page.keyboard.press('m');
  await expect(map).toBeVisible();
  await expect(page.getByTestId('map-where')).toContainText(/You're in .+ · \d+% explored/);
  const inked = await page.getByTestId('map').evaluate((el) => {
    const canvas = el as HTMLCanvasElement;
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    let drawn = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i]! > 0) drawn++;
    return drawn / (data.length / 4);
  });
  expect(inked).toBeGreaterThan(0.1);
  const stoppedAt = await elapsed();
  await testInfo.attach('map', { body: await page.screenshot(), contentType: 'image/png' });
  expect(await elapsed()).toBe(stoppedAt);
  await page.keyboard.press('m');
  await expect(map).toBeHidden();
  await expect.poll(elapsed).toBeGreaterThan(stoppedAt);
  // The room's name under the clock opens it too, and its Menu button leads to the pause menu.
  await page.getByTestId('map-button').click();
  await expect(map).toBeVisible();
  await map.getByRole('button', { name: 'Menu' }).click();
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeHidden();

  // The browser takes the graphics context away (a phone does, from a page left in the
  // background). The same shift carries on in a new canvas, paused where it stopped.
  const lostAt = await page.evaluate(() => {
    const copper = (window as DebugWindow).__copper!;
    (window as { shiftBefore?: unknown }).shiftBefore = copper.session;
    // A door opened earlier in the shift has to still be there, open, afterwards.
    const door = copper.session.doors.find((d) => d.locked)!;
    door.locked = false;
    const canvas = document.querySelector('canvas')!;
    canvas.dataset.lost = 'yes';
    canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext();
    return { elapsed: copper.session.elapsed, x: copper.session.player.pos.x, door: door.id };
  });
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible();
  // (Building a world takes a software renderer a few seconds, as it did at the start.)
  await expect(page.locator('canvas:not([data-lost])')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('canvas[data-lost]')).toHaveCount(0);
  await waitForSession(page);
  const carriedOn = await page.evaluate((doorId) => {
    const copper = (window as DebugWindow).__copper!;
    return {
      sameShift: copper.session === (window as { shiftBefore?: unknown }).shiftBefore,
      x: copper.session.player.pos.x,
      doorOpen: copper.engine.world.doors.find((d) => d.id === doorId)?.swing.at,
    };
  }, lostAt.door);
  expect(carriedOn).toEqual({ sameShift: true, x: lostAt.x, doorOpen: 1 });
  await page.getByRole('button', { name: 'Resume' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as DebugWindow).__copper!.session.elapsed), {
      timeout: 20_000,
    })
    .toBeGreaterThan(lostAt.elapsed + 0.5);
  await expect(page.getByTestId('hud')).toBeVisible();

  // First person: V switches camera, the arrow keys turn your head, and W walks where you look.
  // (In a classroom with room to walk: indoors is also much less for a software renderer to
  // draw than the car park.)
  await page.evaluate((tile) => {
    (window as DebugWindow).__copper!.session.player.pos = { x: 11.5 * tile, y: 2.5 * tile };
  }, TILE);
  await page.keyboard.press('v');
  await expect.poll(async () => (await look(page)).mode).toBe('fps');
  await expect(page.getByTestId('crosshair')).toBeVisible();
  const before = await look(page);
  await page.keyboard.down('ArrowRight');
  await expect
    .poll(async () => turned(before.yaw, (await look(page)).yaw), { timeout: 20_000 })
    .toBeGreaterThan(0.3);
  await page.keyboard.up('ArrowRight');
  const facing = await look(page);
  await page.keyboard.down('w');
  await expect
    .poll(
      async () => {
        const now = await look(page);
        return (
          (now.x - facing.x) * Math.cos(facing.yaw) + (now.y - facing.y) * Math.sin(facing.yaw)
        );
      },
      { timeout: 20_000 },
    )
    .toBeGreaterThan(8);
  await page.keyboard.up('w');
  // The worker faces wherever you look.
  const walked = await look(page);
  expect(turned(walked.yaw, walked.facing)).toBeCloseTo(0, 5);
  await drawAtFullQuality(page);
  await testInfo.attach('first-person', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
  // The HUD's button switches back.
  await page.getByRole('button', { name: 'Switch to top-down view' }).click();
  await expect.poll(async () => (await look(page)).mode).toBe('iso');
  await expect(page.getByTestId('crosshair')).toBeHidden();

  // Sell a bag of copper at the van (boss parked far away so the test is deterministic).
  await page.evaluate((tile) => {
    const s = (window as DebugWindow).__copper!.session;
    s.boss.pos = { x: 85 * tile, y: 27 * tile };
    s.bag = { ...s.bag, contents: { ...s.bag.contents, copper: 1.5 } };
    // Just east of the van.
    const van = s.vanBoxes[s.vanBoxes.length - 1]!;
    s.player.pos = { x: van.maxX + tile * 0.5, y: (van.minY + van.maxY) / 2 };
  }, TILE);
  await expect(page.getByTestId('interact-prompt')).toContainText('Sell scrap');
  await page.keyboard.down('e');
  await expect(page.getByTestId('shift-earned')).toHaveText('$60', { timeout: 10_000 });
  await page.keyboard.up('e');
  await testInfo.attach('shift', { body: await page.screenshot(), contentType: 'image/png' });

  // Clock out early → banner → summary.
  // The banner only shows for a moment, so start watching for it before clicking.
  await page.keyboard.press('Escape');
  const banner = page.waitForSelector('[data-testid="end-banner"]:has-text("CLOCKED OUT")');
  await page.getByRole('button', { name: 'Clock out early' }).click();
  // It asks first: nothing's in the bag (it was just sold), so there's nothing to warn about.
  const leaving = page.getByRole('alertdialog');
  await expect(leaving).toContainText('Clock out now? The shift ends here.');
  await leaving.getByRole('button', { name: 'Keep working' }).click();
  await expect(leaving).toBeHidden();
  await page.getByRole('button', { name: 'Clock out early' }).click();
  await leaving.getByRole('button', { name: 'Clock out' }).click();
  await banner;
  await expect(page.getByRole('heading', { name: 'Day 1 complete' })).toBeVisible({
    timeout: 10_000,
  });

  // Shop: spend the $60.
  await page.getByRole('button', { name: /hardware store|shop/i }).click();
  await expect(page.getByTestId('cash')).toHaveText('$60');
  // (The store opens on Skills when a level-up left points to spend.)
  await page.getByRole('tab', { name: 'Gear' }).click();
  await page.getByRole('button', { name: 'Buy Cowboy Boots' }).click();
  await expect(page.getByTestId('cash')).toHaveText('$0');

  // Day 2 starts with a fresh game.
  await page.getByRole('button', { name: 'Clock in for Day 2' }).click();
  await waitForSession(page);
  await expect(page.getByText('Day 2 · Shift')).toBeVisible();

  // The pause menu has the camera too.
  await page.keyboard.press('Escape');
  await page.getByRole('radio', { name: 'First person' }).click();
  await page.getByRole('button', { name: 'Resume' }).click();
  await expect.poll(async () => (await look(page)).mode).toBe('fps');

  // Progress survives a reload, and so does the camera you chose.
  await page.reload();
  await expect(page.getByRole('button', { name: /Continue — Day 2/ })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'First person' })).toBeChecked();

  expect(errors).toEqual([]);
});
