/** @vitest-environment jsdom */
import type { RoomDef } from '@core/level/types';
import { ShiftSession } from '@core/session/ShiftSession';
import { encodeExplored } from '@core/systems/exploration';
import { testLevel } from '@core/test/helpers';
import { useInputMode } from '@state/inputMode';
import { useSettings } from '@state/settingsStore';
import { useShiftStore } from '@state/shiftStore';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Hud } from './hud/Hud';
import { MapPanel } from './map/MapPanel';
import { PauseOverlay } from './screens/PauseOverlay';

/** A yard with the van, a hall with a fountain, and a classroom behind a locked door. */
const MAP = [
  '=====#########',
  '=VV==#.F....Z#',
  '=VVP=D......1#',
  '=====#..2....#',
  '=====###L#####',
  '=====#......T#',
  '=====#########',
];
const ROOMS: RoomDef[] = [
  { id: 'yard', name: 'Yard', kind: 'exterior', rect: { col: 0, row: 0, w: 5, h: 7 } },
  { id: 'hall', name: 'Hall', kind: 'hallway', rect: { col: 6, row: 1, w: 7, h: 3 } },
  { id: 'class', name: 'Classroom', kind: 'classroom', rect: { col: 6, row: 5, w: 7, h: 1 } },
];

/** A shift with the whole of that school seen, wired to the store as the game would. */
function shift({ seen = true } = {}) {
  const session = new ShiftSession({
    level: testLevel(MAP, '12', ROOMS),
    characterId: 'dalton',
    ownedUpgrades: [],
    day: 1,
    warnings: 0,
    seed: 7,
    explored: seen
      ? encodeExplored(new Uint8Array(MAP.length * MAP[0]!.length).fill(1))
      : undefined,
  });
  const controller = { clockOut: vi.fn(), floorPlan: () => session.floorPlan() };
  act(() => {
    useShiftStore.getState().setController(controller);
    useShiftStore.getState().setSnapshot(session.getSnapshot());
  });
  return { session, controller };
}

/** A canvas context that only writes down what it's asked to do. */
function recorder() {
  const calls: { op: string; args: unknown[] }[] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(target, key: string) {
      if (key in target) return target[key];
      if (key === 'measureText') return (text: string) => ({ width: text.length });
      return (...args: unknown[]) => void calls.push({ op: key, args });
    },
    set(target, key: string, value) {
      target[key] = value;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

const paused = () => {
  const { paused, map } = useShiftStore.getState();
  return { paused, map };
};

beforeEach(() => {
  useShiftStore.getState().reset();
  useInputMode.setState({ mode: 'keyboard', mouseLook: false });
  useSettings.setState({ view: 'iso', guide: true, handed: 'right' });
  // (jsdom has no canvas to draw on: the map makes do without, as on a browser that refuses.)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('PauseOverlay', () => {
  it('asks before clocking out, and says what it would cost', () => {
    const { session, controller } = shift();
    session.bag.contents.copper = 0.75;
    act(() => {
      useShiftStore.getState().setSnapshot(session.getSnapshot());
      useShiftStore.getState().setPaused(true);
    });
    render(<PauseOverlay />);
    fireEvent.click(screen.getByRole('button', { name: 'Clock out early' }));
    const question = screen.getByRole('alertdialog');
    expect(question).toHaveTextContent('0.75 of scrap in your bag goes unsold');
    expect(controller.clockOut).not.toHaveBeenCalled();
    // The way out has the keyboard: a stray Enter keeps you working.
    expect(within(question).getByRole('button', { name: 'Keep working' })).toHaveFocus();

    fireEvent.click(within(question).getByRole('button', { name: 'Keep working' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(controller.clockOut).not.toHaveBeenCalled();
    expect(paused().paused).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Clock out early' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clock out' }));
    expect(controller.clockOut).toHaveBeenCalledTimes(1);
    expect(paused().paused).toBe(false);
  });

  it("doesn't warn about scrap there isn't", () => {
    shift();
    act(() => useShiftStore.getState().setPaused(true));
    render(<PauseOverlay />);
    fireEvent.click(screen.getByRole('button', { name: 'Clock out early' }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent(/^Clock out now\? The shift ends/);
    expect(screen.getByRole('alertdialog')).not.toHaveTextContent('bag');
  });

  it('turns to the map and back, and resumes from either', () => {
    shift();
    act(() => useShiftStore.getState().setPaused(true));
    render(<PauseOverlay />);
    expect(screen.getByRole('dialog', { name: 'Paused' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Map' }));
    expect(screen.getByRole('dialog', { name: 'Map' })).toBeInTheDocument();
    expect(paused()).toEqual({ paused: true, map: true });
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getByRole('dialog', { name: 'Paused' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Map' }));
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(paused()).toEqual({ paused: false, map: false });
  });

  it('says how to reach the map, by key or by thumb', () => {
    shift();
    const { unmount } = render(<PauseOverlay />);
    expect(screen.getByText('M', { selector: 'kbd' })).toBeInTheDocument();
    unmount();
    useInputMode.setState({ mode: 'touch' });
    render(<PauseOverlay />);
    expect(screen.getByText(/and Map to see where you've been/)).toBeInTheDocument();
  });
});

describe('MapPanel', () => {
  const open = () => render(<MapPanel onMenu={vi.fn()} onResume={vi.fn()} />);
  const legend = () =>
    within(screen.getByRole('list', { name: 'Legend' }))
      .getAllByRole('listitem')
      .map((li) => li.textContent);

  it('says where you are and how much of the school you have seen', () => {
    shift();
    open();
    expect(screen.getByTestId('map-where')).toHaveTextContent("You're in Yard · 100% explored");
    expect(screen.getByRole('img', { name: /Yard, Hall, Classroom/ })).toBeInTheDocument();
  });

  it('explains only the marks that are on the map', () => {
    const { session } = shift();
    open();
    expect(legend()).toEqual(['You', 'Your van', 'Scrap', 'Locked', 'Coworker', 'The guide’s way']);
    cleanup();
    // A fountain stripped, the coworker woken, the guide switched off.
    session.fixtures[0]!.rechargeLeft = 20;
    session.coworker.found = true;
    act(() => useSettings.getState().change({ guide: false }));
    open();
    expect(legend()).toEqual(['You', 'Your van', 'Scrap', 'Stripped', 'Locked']);
  });

  it('shows only the part you have seen, with no rooms you have not', () => {
    const { session } = shift({ seen: false });
    session.tick(0.5, { moveX: 0, moveY: 0, sprint: false, interact: false, ability: false });
    open();
    const name = screen.getByRole('img').getAttribute('aria-label')!;
    expect(name).toContain('Yard');
    expect(name).not.toContain('Classroom');
    expect(screen.getByTestId('map-where')).not.toHaveTextContent('100%');
  });

  it('names a room when it is tapped', () => {
    shift();
    open();
    const map = screen.getByTestId('map');
    // (With nothing to measure, jsdom's map is drawn at 5px a tile.)
    const tap = (col: number, row: number) =>
      fireEvent.click(map, { clientX: (col + 0.5) * 5, clientY: (row + 0.5) * 5 });
    tap(8, 5);
    expect(screen.getByTestId('map-where')).toHaveTextContent('Classroom · 100% explored');
    tap(9, 2);
    expect(screen.getByTestId('map-where')).toHaveTextContent('Hall · 100% explored');
    // A wall belongs to no room: back to where you are.
    tap(5, 0);
    expect(screen.getByTestId('map-where')).toHaveTextContent("You're in Yard");
  });

  it('draws the plan at a whole number of pixels per tile', () => {
    shift();
    const { ctx, calls } = recorder();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
    open();
    const map = screen.getByTestId<HTMLCanvasElement>('map');
    expect([map.width, map.height]).toEqual([14 * 5, 7 * 5]);
    expect(calls.filter((c) => c.op === 'fillRect').length).toBeGreaterThanOrEqual(14 * 7);
    expect(calls.some((c) => c.op === 'setLineDash')).toBe(true);
  });

  it('hands back to the game or the menu', () => {
    shift();
    const onMenu = vi.fn();
    const onResume = vi.fn();
    render(<MapPanel onMenu={onMenu} onResume={onResume} />);
    expect(screen.getByRole('button', { name: 'Resume' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(onMenu).toHaveBeenCalledTimes(1);
    expect(onResume).toHaveBeenCalledTimes(1);
  });

  it('has something to say when there is no shift to map', () => {
    const onResume = vi.fn();
    render(<MapPanel onMenu={vi.fn()} onResume={onResume} />);
    expect(screen.getByText(/no map to show/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(onResume).toHaveBeenCalled();
  });
});

describe('the way to the map from the HUD', () => {
  it('is the room you are in on a desk, and a Map chip on a phone', () => {
    shift();
    const { unmount } = render(<Hud />);
    const place = screen.getByRole('button', { name: "Map (you're in Yard)" });
    expect(place).toHaveTextContent('Yard');
    expect(place).toHaveAttribute('title', 'Map (M)');
    fireEvent.click(place);
    expect(paused()).toEqual({ paused: true, map: true });
    unmount();

    act(() => useShiftStore.getState().setPaused(false));
    useInputMode.setState({ mode: 'touch' });
    render(<Hud />);
    const chip = screen.getByRole('button', { name: "Map (you're in Yard)" });
    expect(chip).toHaveTextContent(/^Map$/);
    fireEvent.click(chip);
    expect(paused()).toEqual({ paused: true, map: true });
  });

  it('is put away once the shift is over', () => {
    const { session } = shift();
    render(<Hud />);
    session.clockOut();
    act(() => useShiftStore.getState().setSnapshot(session.getSnapshot()));
    expect(screen.getByTestId('map-button')).toBeDisabled();
  });
});
