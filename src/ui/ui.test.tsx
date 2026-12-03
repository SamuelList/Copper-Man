/** @vitest-environment jsdom */
import { BALANCE } from '@core/content/balance';
import type { ShiftSnapshot, ShiftSummary } from '@core/session/types';
import { useAppStore } from '@state/appStore';
import { initialCareer, useCareerStore } from '@state/careerStore';
import { guideArrow } from '@state/guidance';
import { useInputMode } from '@state/inputMode';
import { useSettings } from '@state/settingsStore';
import { useShiftStore } from '@state/shiftStore';
import { virtualInput } from '@state/virtualInput';
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { SettingsList } from './components/Settings';
import { LookSpeedSwitch, ViewSwitch } from './components/ViewSwitch';
import { Hud } from './hud/Hud';
import { CharacterSelectScreen } from './screens/CharacterSelectScreen';
import { ShiftSummaryScreen } from './screens/ShiftSummaryScreen';
import { tipFor } from './screens/summaryTip';
import { ShopScreen } from './screens/ShopScreen';

beforeEach(() => {
  useCareerStore.setState(initialCareer());
  useAppStore.setState({ screen: 'title', shiftNonce: 0 });
  useShiftStore.getState().reset();
  useInputMode.setState({ mode: 'keyboard', mouseLook: false });
  useSettings.setState({
    view: 'iso',
    lookSpeed: 'normal',
    guide: true,
    aimAssist: true,
    pace: 'standard',
    handed: 'right',
  });
  virtualInput.reset();
  guideArrow.angle = null;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** A finger going down on, or coming off, a button at a given moment (ms). */
const finger = (
  type: 'pointerDown' | 'pointerUp' | 'pointerCancel',
  on: HTMLElement,
  at: number,
) => {
  const event = createEvent[type](on, { pointerId: 4 });
  Object.defineProperty(event, 'timeStamp', { value: at });
  fireEvent(on, event);
  // (The browser reports the capture gone after every lift.)
  if (type !== 'pointerDown') fireEvent.lostPointerCapture(on, { pointerId: 4 });
};

/** Let the page draw a frame or two (what follows the game frame by frame catches up). */
const frames = async (count = 2) => {
  for (let i = 0; i < count; i++) {
    await act(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
  }
};

describe('CharacterSelectScreen', () => {
  it('lists the crew and hires the chosen worker', () => {
    render(<CharacterSelectScreen />);
    expect(screen.getAllByRole('radio')).toHaveLength(3);
    fireEvent.click(screen.getByRole('radio', { name: /Tomothy/ }));
    fireEvent.click(screen.getByRole('button', { name: /Hire Tomothy/ }));
    expect(useCareerStore.getState()).toMatchObject({
      active: true,
      characterId: 'tomothy',
      day: 1,
    });
    expect(useAppStore.getState()).toMatchObject({ screen: 'shift', shiftNonce: 1 });
  });

  it('hires on two quick taps of the same card, and only then', () => {
    const clock = vi.spyOn(performance, 'now');
    render(<CharacterSelectScreen />);
    const dalton = screen.getByRole('radio', { name: /Dalton/ });
    const dunkin = screen.getByRole('radio', { name: /Dunkin/ });
    const screenNow = () => useAppStore.getState().screen;

    // A tap or click (a click made with the keyboard has a count of 0).
    const tap = (card: HTMLElement) => fireEvent.click(card, { detail: 1 });

    // A double tap that began on the screen before (its first tap opened this one) picks a
    // worker; it doesn't hire them.
    clock.mockReturnValue(1000);
    fireEvent.click(dalton, { detail: 2 });
    fireEvent.doubleClick(dalton);
    expect(screenNow()).toBe('title');
    // Nor do taps on two different cards, however quick...
    clock.mockReturnValue(1100);
    tap(dunkin);
    expect(screenNow()).toBe('title');
    expect(dunkin).toHaveAttribute('aria-checked', 'true');
    // ...or two taps on one card with a pause between them...
    clock.mockReturnValue(2000);
    tap(dunkin);
    expect(screenNow()).toBe('title');
    // ...or Enter held down on a card, which repeats faster than any thumb.
    for (const at of [3000, 3030, 3060, 3090]) {
      clock.mockReturnValue(at);
      fireEvent.click(dalton, { detail: 0 });
    }
    expect(screenNow()).toBe('title');
    expect(dalton).toHaveAttribute('aria-checked', 'true');
    // Two taps in a row do.
    clock.mockReturnValue(4000);
    tap(dunkin);
    clock.mockReturnValue(4200);
    tap(dunkin);
    expect(screenNow()).toBe('shift');
    expect(useCareerStore.getState().characterId).toBe('dunkin');
    clock.mockRestore();
  });
});

describe('CharacterSelectScreen with a career in progress', () => {
  const career = () => {
    useCareerStore.getState().startCareer('dalton');
    useCareerStore.setState({ day: 4, level: 2, cash: 120 });
  };

  it('asks before a new hire replaces it', () => {
    career();
    render(<CharacterSelectScreen />);
    fireEvent.click(screen.getByRole('radio', { name: /Tomothy/ }));
    fireEvent.click(screen.getByRole('button', { name: /Hire Tomothy/ }));
    const question = screen.getByRole('alertdialog');
    expect(question).toHaveTextContent('Start over with Tomothy?');
    expect(question).toHaveTextContent('day 4, level 2, $120');
    expect(useCareerStore.getState()).toMatchObject({ characterId: 'dalton', day: 4 });
    expect(useAppStore.getState().screen).toBe('title');

    fireEvent.click(within(question).getByRole('button', { name: 'Keep my career' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(useCareerStore.getState()).toMatchObject({ characterId: 'dalton', day: 4, cash: 120 });

    fireEvent.click(screen.getByRole('button', { name: /Hire Tomothy/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    expect(useCareerStore.getState()).toMatchObject({ characterId: 'tomothy', day: 1, cash: 0 });
    expect(useAppStore.getState().screen).toBe('shift');
  });

  it('asks after a double tap too, and drops the question if you pick someone else', () => {
    const clock = vi.spyOn(performance, 'now');
    career();
    render(<CharacterSelectScreen />);
    const dunkin = screen.getByRole('radio', { name: /Dunkin/ });
    clock.mockReturnValue(1000);
    fireEvent.click(dunkin, { detail: 1 });
    clock.mockReturnValue(1200);
    fireEvent.click(dunkin, { detail: 1 });
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Start over with Dunkin?');
    expect(useAppStore.getState().screen).toBe('title');
    clock.mockReturnValue(5000);
    fireEvent.click(screen.getByRole('radio', { name: /Tomothy/ }), { detail: 1 });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Hire Tomothy/ })).toBeInTheDocument();
  });

  it("doesn't ask once you've been fired: there's nothing left to lose", () => {
    career();
    useCareerStore.setState({ fired: true });
    render(<CharacterSelectScreen />);
    fireEvent.click(screen.getByRole('button', { name: /Hire Dalton/ }));
    expect(useAppStore.getState().screen).toBe('shift');
  });
});

describe('ShopScreen', () => {
  it('buys an affordable upgrade and locks the next tier until then', () => {
    useCareerStore.setState({ ...initialCareer(), active: true, characterId: 'dunkin', cash: 100 });
    render(<ShopScreen />);
    expect(screen.getByRole('button', { name: 'Buy Backpack' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Buy Cardboard Box' }));
    expect(useCareerStore.getState().cash).toBe(50);
    expect(useCareerStore.getState().ownedUpgrades).toContain('cardboard-box');
    expect(screen.getByTestId('cash')).toHaveTextContent('$50');
    expect(screen.getByRole('button', { name: 'Buy Cardboard Box' })).toHaveTextContent('Owned');
  });
});

describe('ShopScreen tabs', () => {
  it('opens on skills when there are points to spend, then buys gadgets', () => {
    useCareerStore.setState({
      ...initialCareer(),
      active: true,
      characterId: 'dalton',
      cash: 100,
      level: 2,
      skillPoints: 1,
    });
    render(<ShopScreen />);
    expect(screen.getByRole('tab', { name: /Skills/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: /^Night Owl/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /^Soft Steps/ }));
    expect(useCareerStore.getState()).toMatchObject({ skills: ['soft-steps'], skillPoints: 0 });

    fireEvent.click(screen.getByRole('tab', { name: 'Gadgets' }));
    fireEvent.click(screen.getByRole('button', { name: 'Buy Energy Drink' }));
    expect(useCareerStore.getState()).toMatchObject({ cash: 80, inventory: { 'energy-drink': 1 } });
  });

  it('shows all eight gear categories', () => {
    useCareerStore.setState({ ...initialCareer(), active: true, characterId: 'dalton' });
    render(<ShopScreen />);
    for (const name of ['Boots', 'Gloves', 'Disguise', 'Radio', 'Scrapyard Deal']) {
      expect(screen.getByRole('heading', { name })).toBeInTheDocument();
    }
  });
});

describe('ShiftSummaryScreen', () => {
  it('lists XP and celebrates a level up', () => {
    useCareerStore.setState({
      ...initialCareer(),
      active: true,
      characterId: 'dalton',
      level: 2,
      xp: 20,
      skillPoints: 1,
      lastLevelsGained: 1,
      lastSummary: {
        levelId: 'school',
        day: 1,
        endedBy: 'time',
        fired: false,
        warnings: 0,
        earned: 60,
        unitsSold: 2,
        soldByMetal: { copper: 1, brass: 1, aluminum: 0, steel: 0 },
        unitsCollected: 2,
        unitsLost: 0,
        timesCaught: 0,
        coworkerFound: false,
        maxEscalation: 0,
        xp: [
          { label: 'Scrapping', amount: 16 },
          { label: 'Finished the shift', amount: 25 },
        ],
        xpTotal: 41,
        inventory: {},
        explored: '',
        exploredFraction: 0.23,
        roomsDiscovered: ['Gymnasium', 'Kitchen'],
      },
    });
    render(<ShiftSummaryScreen />);
    expect(screen.getByTestId('xp-total')).toHaveTextContent('+41 XP');
    expect(screen.getByTestId('explored')).toHaveTextContent('23%');
    expect(screen.getByText('Gymnasium, Kitchen')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Level up! Level 2');
    expect(screen.getByRole('button', { name: /Spend skill points/ })).toBeInTheDocument();
    // A day with nothing to learn from says nothing more (0.23 explored is the one thing).
    expect(screen.getByRole('note')).toHaveTextContent(/Most of the school is still unexplored/);
  });

  it('picks the costliest lesson of the day for its tip', () => {
    const base = {
      fired: false,
      unitsLost: 0,
      timesCaught: 0,
      unitsCollected: 2,
      exploredFraction: 0.6,
    } as ShiftSummary;
    expect(tipFor(base, true)).toBeNull();
    expect(tipFor({ ...base, exploredFraction: 0.1 }, true)).toMatch(/Tap Map/);
    expect(tipFor({ ...base, exploredFraction: 0.1 }, false)).toMatch(/Press M/);
    expect(tipFor({ ...base, unitsCollected: 0 }, true)).toMatch(/hold ✋/);
    expect(tipFor({ ...base, unitsCollected: 0 }, false)).toMatch(/hold E/);
    expect(tipFor({ ...base, timesCaught: 2, unitsCollected: 0 }, false)).toMatch(/caught you/);
    // Lost scrap outranks the rest: it's money that was already earned.
    expect(tipFor({ ...base, unitsLost: 0.75, timesCaught: 2 }, false)).toMatch(
      /0\.75 of scrap still in your bag was lost/,
    );
    expect(tipFor({ ...base, fired: true, unitsLost: 1 }, false)).toBeNull();
  });
});

describe('Hud', () => {
  const snapshot: ShiftSnapshot = {
    status: 'running',
    day: 2,
    timeLeft: 125.4,
    duration: 300,
    warnings: 1,
    maxWarnings: BALANCE.warnings.max,
    earned: 65,
    bag: { capacity: 2, contents: { copper: 0.25, brass: 0, aluminum: 0, steel: 0 } },
    roomName: 'Boiler Room',
    prompt: { kind: 'fixture', label: 'Wall Heater', verb: 'Scrap', enabled: true, progress: 0.5 },
    stamina: 2,
    staminaMax: 2.5,
    ability: null,
    bossMode: 'patrol',
    detection: 0,
    escalation: 0,
    suspicious: true,
    grace: 0,
    light: 0.25,
    xp: 40,
    inventory: { 'energy-drink': 2 },
    boost: 0,
    goal: { kind: 'scrap', text: 'Scrap the Wall Heater', steps: 3 },
  };

  it('renders the shift snapshot (board example: bag 2, holding 0.25, left 1.75)', () => {
    render(<Hud />);
    act(() => useShiftStore.getState().setSnapshot(snapshot));
    expect(screen.getByTestId('shift-timer')).toHaveTextContent('2:06');
    expect(screen.getByTestId('shift-earned')).toHaveTextContent('$65');
    expect(screen.getByTestId('bag')).toHaveTextContent('Holding 0.25 / 2.00');
    expect(screen.getByTestId('bag')).toHaveTextContent('Left 1.75');
    expect(screen.getByTestId('interact-prompt')).toHaveTextContent('Scrap — Wall Heater');
    expect(screen.getByLabelText('2 of 3 hearts left')).toBeInTheDocument();
    expect(screen.getByTestId('visibility')).toHaveTextContent('Dark');
    expect(screen.getByText('Looking suspicious')).toBeInTheDocument();
  });

  it('swaps keyboard hints for thumb controls on a touch screen', () => {
    useInputMode.setState({ mode: 'touch' });
    render(<Hud />);
    act(() => useShiftStore.getState().setSnapshot(snapshot));
    expect(screen.getByTestId('touch-controls')).toBeInTheDocument();
    expect(screen.getByTestId('interact-prompt')).toHaveTextContent('Scrap — Wall Heater');
    expect(screen.getByTestId('interact-prompt')).not.toHaveTextContent('Hold E');

    // The compact top bar: clock, bag, light gem, detection, cash, hearts.
    expect(screen.getByTestId('shift-timer')).toHaveTextContent('2:06');
    expect(screen.getByTestId('bag')).toHaveAccessibleName('Scrap bag: 0.25 of 2.00');
    expect(screen.getByTestId('visibility')).toHaveAccessibleName('Dark: hard to spot');
    expect(screen.getByRole('meter', { name: 'Detection' })).toHaveAttribute(
      'aria-valuetext',
      'Suspicious',
    );
    expect(screen.getByTestId('shift-earned')).toHaveTextContent('$65');
    expect(screen.getByLabelText('2 of 3 hearts left')).toBeInTheDocument();
    expect(screen.queryByText('Scrap bag')).not.toBeInTheDocument();

    fireEvent.pointerDown(screen.getByRole('button', { name: /Use Energy Drink/ }));
    expect(virtualInput.drain()).toEqual([{ type: 'use', id: 'energy-drink' }]);

    // Sprint is a button you hold (not the edge of the stick).
    const sprint = screen.getByRole('button', { name: 'Sprint' });
    finger('pointerDown', sprint, 1000);
    expect(virtualInput.sprint).toBe(true);
    finger('pointerUp', sprint, 1900);
    expect(virtualInput.sprint).toBe(false);
    expect(virtualInput.down('sprint')).toBe(false);

    const interact = screen.getByTestId('touch-interact');
    expect(interact).toHaveAccessibleName(/^Scrap: hold/);
    finger('pointerDown', interact, 2000);
    expect(virtualInput.interact).toBe(true);
    finger('pointerUp', interact, 3000);
    expect(virtualInput.interact).toBe(false);
    expect(virtualInput.down('interact')).toBe(false);
  });

  it('keeps a tapped button down, so that thumb is free to look around', () => {
    useInputMode.setState({ mode: 'touch' });
    render(<Hud />);
    act(() => useShiftStore.getState().setSnapshot(snapshot));
    const sprint = screen.getByRole('button', { name: 'Sprint' });
    let now = 1000;
    const tap = (button: HTMLElement) => {
      finger('pointerDown', button, (now += 1000));
      finger('pointerUp', button, (now += 90));
    };

    // A tap: the thumb is off it, and it's still on.
    tap(sprint);
    expect(virtualInput.sprint).toBe(false);
    expect(virtualInput.down('sprint')).toBe(true);
    expect(sprint).toHaveAttribute('data-kept', 'true');
    expect(sprint).toHaveAttribute('aria-pressed', 'true');
    // Another tap turns it off.
    tap(sprint);
    expect(virtualInput.down('sprint')).toBe(false);
    expect(sprint).toHaveAttribute('data-kept', 'false');

    // A hold on a button that's staying down ends it when the thumb lifts.
    tap(sprint);
    finger('pointerDown', sprint, (now += 1000));
    expect(virtualInput.down('sprint')).toBe(true);
    finger('pointerUp', sprint, (now += 800));
    expect(virtualInput.down('sprint')).toBe(false);

    // The game lets go of it too (the job's done, you've stopped), and the button shows it.
    const interact = screen.getByTestId('touch-interact');
    tap(interact);
    expect(virtualInput.down('interact')).toBe(true);
    expect(interact).toHaveAttribute('data-kept', 'true');
    act(() => virtualInput.keep('interact', false));
    expect(interact).toHaveAttribute('data-kept', 'false');

    // A press that's cut short (a call comes in) is not a tap.
    finger('pointerDown', sprint, (now += 1000));
    finger('pointerCancel', sprint, (now += 50));
    expect(virtualInput.sprint).toBe(false);
    expect(virtualInput.down('sprint')).toBe(false);
  });

  it('puts the buttons under the left thumb for the left-handed', () => {
    useInputMode.setState({ mode: 'touch' });
    render(<Hud />);
    act(() => useShiftStore.getState().setSnapshot(snapshot));
    expect(screen.getByTestId('touch-controls')).toHaveAttribute('data-handed', 'right');
    act(() => useSettings.getState().change({ handed: 'left' }));
    expect(screen.getByTestId('touch-controls')).toHaveAttribute('data-handed', 'left');
  });

  it('says what to do next and points the way, unless the guide is off', async () => {
    render(<Hud />);
    act(() => useShiftStore.getState().setSnapshot(snapshot));
    const chip = screen.getByTestId('goal');
    expect(chip).toHaveTextContent('Scrap the Wall Heater');
    expect(chip).toHaveTextContent('3 steps');
    expect(chip).toHaveAttribute('data-kind', 'scrap');
    // Nowhere to point yet: a dot. Then the game says which way, and the arrow turns to it.
    const arrow = chip.firstElementChild as HTMLElement;
    expect(arrow).toHaveAttribute('data-pointing', 'false');
    guideArrow.angle = Math.PI / 2;
    await frames();
    expect(arrow).toHaveAttribute('data-pointing', 'true');
    expect(arrow.style.transform).toBe('rotate(1.571rad)');
    // Across the back it swings the short way: on past half a turn, not back through zero.
    guideArrow.angle = Math.PI - 0.1;
    await frames();
    guideArrow.angle = -Math.PI + 0.1;
    await frames();
    expect(arrow.style.transform).toBe('rotate(3.242rad)');

    // One step, no steps, and somewhere that isn't a place.
    act(() =>
      useShiftStore.getState().setSnapshot({
        ...snapshot,
        goal: { kind: 'hide', text: 'Get out of sight!', steps: null },
      }),
    );
    expect(screen.getByTestId('goal')).toHaveTextContent(/^Get out of sight!$/);
    expect(screen.getByTestId('goal')).toHaveAttribute('data-kind', 'hide');
    act(() =>
      useShiftStore
        .getState()
        .setSnapshot({ ...snapshot, goal: { kind: 'sell', text: 'Sell at the van', steps: 1 } }),
    );
    expect(screen.getByTestId('goal')).toHaveTextContent('1 step');
    expect(screen.getByTestId('goal')).not.toHaveTextContent('1 steps');

    act(() => useSettings.getState().change({ guide: false }));
    expect(screen.queryByTestId('goal')).not.toBeInTheDocument();
  });

  it('puts the guide and the way to the map in a row under the phone bar', () => {
    useInputMode.setState({ mode: 'touch' });
    render(<Hud />);
    act(() => useShiftStore.getState().setSnapshot(snapshot));
    const bar = screen.getByTestId('touch-bar');
    expect(bar).toContainElement(screen.getByTestId('goal'));
    expect(bar).toContainElement(screen.getByTestId('map-button'));
    expect(screen.getByTestId('map-button')).toHaveTextContent(/^Map$/);
    // Where you are stays beside the clock.
    expect(within(bar).getByTestId('room')).toHaveTextContent('Boiler Room');
    act(() => useSettings.getState().change({ guide: false }));
    expect(screen.queryByTestId('goal')).not.toBeInTheDocument();
    expect(screen.getByTestId('map-button')).toBeInTheDocument();
    // The shift is over: nothing left to suggest.
    act(() => useSettings.getState().change({ guide: true }));
    act(() => useShiftStore.getState().setSnapshot({ ...snapshot, status: 'ended' }));
    expect(screen.queryByTestId('goal')).not.toBeInTheDocument();
  });

  it('switches to first person and back from the HUD', () => {
    render(<Hud />);
    act(() => useShiftStore.getState().setSnapshot(snapshot));
    expect(screen.queryByTestId('crosshair')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Switch to first person view' }));
    expect(useSettings.getState().view).toBe('fps');
    // A dot to aim with (lit: the wall heater is in reach) and how to look around.
    expect(screen.getByTestId('crosshair')).toHaveAttribute('data-state', 'ready');
    expect(screen.getByTestId('look-hint')).toHaveTextContent('Click to look around');
    expect(screen.getByText('look')).toBeInTheDocument();
    // Once the mouse is captured the hint gets out of the way.
    act(() => useInputMode.getState().setMouseLook(true));
    expect(screen.queryByTestId('look-hint')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Switch to top-down view' }));
    expect(useSettings.getState().view).toBe('iso');
    expect(screen.queryByTestId('crosshair')).not.toBeInTheDocument();
  });

  it('in first person on a touch screen, dragging the right side looks around', () => {
    useInputMode.setState({ mode: 'touch' });
    render(<Hud />);
    act(() => useShiftStore.getState().setSnapshot(snapshot));
    expect(screen.queryByTestId('look-zone')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Switch to first person view' }));
    const zone = screen.getByTestId('look-zone');
    // Nothing on screen shows that half can be dragged, so it says so until it has been.
    expect(zone).toHaveTextContent('Drag here to look around');
    fireEvent.pointerDown(zone, { pointerId: 7, clientX: 600, clientY: 200 });
    expect(zone).toBeEmptyDOMElement();
    fireEvent.pointerMove(zone, { pointerId: 7, clientX: 630, clientY: 190 });
    fireEvent.pointerMove(zone, { pointerId: 7, clientX: 640, clientY: 195 });
    // Another finger (on the stick, say) doesn't turn your head.
    fireEvent.pointerMove(zone, { pointerId: 8, clientX: 100, clientY: 100 });
    expect(virtualInput.takeLook()).toEqual({ x: 40, y: -5 });
    fireEvent.pointerUp(zone, { pointerId: 7 });
    fireEvent.pointerMove(zone, { pointerId: 7, clientX: 700, clientY: 195 });
    expect(virtualInput.takeLook()).toEqual({ x: 0, y: 0 });
  });

  it('lets go of every control when the game goes into the background', () => {
    useInputMode.setState({ mode: 'touch' });
    render(<Hud />);
    act(() => useShiftStore.getState().setSnapshot(snapshot));
    const sprint = screen.getByRole('button', { name: 'Sprint' });
    const stick = screen.getByTestId('joystick');
    fireEvent.pointerDown(sprint, { pointerId: 1 });
    fireEvent.pointerDown(stick, { pointerId: 2, clientX: 50, clientY: 300 });
    fireEvent.pointerMove(stick, { pointerId: 2, clientX: 90, clientY: 300 });
    expect(virtualInput.sprint).toBe(true);
    expect(virtualInput.stickX).toBeGreaterThan(0.5);
    expect(sprint).toHaveAttribute('data-held', 'true');

    // Another app comes to the front. The thumbs lift, and nothing ever says so.
    const setHidden = (hidden: boolean) => {
      Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    setHidden(true);
    expect(virtualInput.sprint).toBe(false);
    expect(virtualInput.stickX).toBe(0);
    expect(sprint).toHaveAttribute('data-held', 'false');

    // Back again: the stick answers a new thumb rather than waiting on the old one.
    setHidden(false);
    expect(virtualInput.stickX).toBe(0);
    fireEvent.pointerDown(stick, { pointerId: 3, clientX: 50, clientY: 300 });
    fireEvent.pointerMove(stick, { pointerId: 3, clientX: 50, clientY: 260 });
    expect(virtualInput.stickY).toBeGreaterThan(0.5);
    fireEvent.pointerUp(stick, { pointerId: 3 });
    Reflect.deleteProperty(document, 'hidden');
  });

  it('shows toasts and the end-of-shift banner', () => {
    render(<Hud />);
    act(() => {
      useShiftStore.getState().setSnapshot(snapshot);
      useShiftStore.getState().pushToast('Sold 1.00 scrap for $40', 'good');
    });
    expect(screen.getByRole('status')).toHaveTextContent('Sold 1.00 scrap');
    act(() =>
      useShiftStore.getState().setResult({
        levelId: 'school',
        day: 2,
        endedBy: 'fired',
        fired: true,
        warnings: 3,
        earned: 0,
        unitsSold: 0,
        soldByMetal: { copper: 0, brass: 0, aluminum: 0, steel: 0 },
        unitsCollected: 0,
        unitsLost: 0,
        timesCaught: 1,
        coworkerFound: false,
        maxEscalation: 0,
        xp: [],
        xpTotal: 0,
        inventory: {},
        explored: '',
        exploredFraction: 0,
        roomsDiscovered: [],
      }),
    );
    expect(screen.getByTestId('end-banner')).toHaveTextContent("YOU'RE FIRED!");
  });
});

describe('LookSpeedSwitch', () => {
  it('picks how fast looking around turns you', () => {
    render(<LookSpeedSwitch />);
    expect(screen.getByRole('radio', { name: 'Normal' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: 'Fast' }));
    expect(useSettings.getState().lookSpeed).toBe('fast');
    expect(screen.getByRole('radio', { name: 'Fast' })).toBeChecked();
    expect(screen.getByRole('radiogroup', { name: 'Look speed' })).toBeInTheDocument();
  });
});

describe('SettingsList', () => {
  const option = (group: string, name: string) =>
    within(screen.getByRole('radiogroup', { name: group })).getByRole('radio', { name });
  const choose = (group: string, name: string) => fireEvent.click(option(group, name));

  it('turns the guide off and picks an easygoing pace', () => {
    render(<SettingsList touch={false} />);
    choose('Guide', 'Off');
    expect(useSettings.getState().guide).toBe(false);
    choose('Guide', 'On');
    expect(useSettings.getState().guide).toBe(true);
    choose('Pace', 'Easygoing');
    expect(useSettings.getState().pace).toBe('easygoing');
    // Nothing here for a view you aren't using or a screen you aren't touching.
    expect(screen.queryByRole('radiogroup', { name: 'Aim assist' })).not.toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Look speed' })).not.toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Buttons' })).not.toBeInTheDocument();
  });

  it('has the first-person options in first person, and the hand on a touch screen', () => {
    useSettings.setState({ view: 'fps' });
    render(<SettingsList touch />);
    choose('Aim assist', 'Off');
    expect(useSettings.getState().aimAssist).toBe(false);
    choose('Look speed', 'Slow');
    expect(useSettings.getState().lookSpeed).toBe('slow');
    choose('Buttons', 'Left');
    expect(useSettings.getState().handed).toBe('left');
    expect(option('Buttons', 'Left')).toBeChecked();
    expect(option('Buttons', 'Right')).not.toBeChecked();
  });
});

describe('ViewSwitch', () => {
  it('picks the camera and shows which one is in use', () => {
    render(<ViewSwitch />);
    const topDown = screen.getByRole('radio', { name: 'Top-down' });
    const firstPerson = screen.getByRole('radio', { name: 'First person' });
    expect(topDown).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(firstPerson);
    expect(useSettings.getState().view).toBe('fps');
    expect(firstPerson).toHaveAttribute('aria-checked', 'true');
    expect(topDown).toHaveAttribute('aria-checked', 'false');
  });
});
