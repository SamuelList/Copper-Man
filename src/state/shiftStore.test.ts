import { useShiftStore } from './shiftStore';

const state = () => {
  const { paused, map } = useShiftStore.getState();
  return { paused, map };
};

beforeEach(() => useShiftStore.getState().reset());

describe('shiftStore: pausing and the map', () => {
  it('opens the map paused, and puts it away to carry on', () => {
    const s = useShiftStore.getState();
    s.toggleMap();
    expect(state()).toEqual({ paused: true, map: true });
    s.toggleMap();
    expect(state()).toEqual({ paused: false, map: false });
  });

  it('turns between the pause menu and the map without resuming', () => {
    const s = useShiftStore.getState();
    s.togglePause();
    expect(state()).toEqual({ paused: true, map: false });
    // The map key, from the menu: straight to the map.
    s.toggleMap();
    expect(state()).toEqual({ paused: true, map: true });
    s.showMap(false);
    expect(state()).toEqual({ paused: true, map: false });
    s.showMap(true);
    expect(state()).toEqual({ paused: true, map: true });
  });

  it('never shows the map over a running game', () => {
    const s = useShiftStore.getState();
    s.showMap(true);
    expect(state()).toEqual({ paused: false, map: false });
    s.toggleMap();
    // Esc, or the Resume button: back to the game, and the map is put away.
    s.togglePause();
    expect(state()).toEqual({ paused: false, map: false });
    s.toggleMap();
    s.setPaused(false);
    expect(state()).toEqual({ paused: false, map: false });
  });

  it('keeps the map open when the game is paused again under it', () => {
    const s = useShiftStore.getState();
    s.toggleMap();
    // The page was hidden, say: the engine pauses whatever is on screen.
    s.setPaused(true);
    expect(state()).toEqual({ paused: true, map: true });
  });
});
