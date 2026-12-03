import type { StateStorage } from 'zustand/middleware';
import { createSettingsStore, migrateSettings, SETTINGS_KEY } from './settingsStore';

function memoryStorage(): StateStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

describe('settingsStore', () => {
  it('starts top-down and switches between the two views', () => {
    const store = createSettingsStore(memoryStorage);
    expect(store.getState().view).toBe('iso');
    store.getState().toggleView();
    expect(store.getState().view).toBe('fps');
    store.getState().toggleView();
    expect(store.getState().view).toBe('iso');
    store.getState().setView('fps');
    expect(store.getState().view).toBe('fps');
  });

  it('remembers the view between sessions', () => {
    const storage = memoryStorage();
    createSettingsStore(() => storage)
      .getState()
      .setView('fps');
    expect(JSON.parse(storage.data.get(SETTINGS_KEY)!).state).toEqual({
      view: 'fps',
      lookSpeed: 'normal',
      guide: true,
      aimAssist: true,
      pace: 'standard',
      handed: 'right',
    });
    expect(createSettingsStore(() => storage).getState().view).toBe('fps');
  });

  it('remembers how fast you like to look around', () => {
    const storage = memoryStorage();
    const store = createSettingsStore(() => storage);
    expect(store.getState().lookSpeed).toBe('normal');
    store.getState().setLookSpeed('fast');
    expect(createSettingsStore(() => storage).getState().lookSpeed).toBe('fast');
  });

  it('carries a save from before look speed existed', () => {
    const storage = memoryStorage();
    storage.setItem(SETTINGS_KEY, JSON.stringify({ state: { view: 'fps' }, version: 1 }));
    expect(createSettingsStore(() => storage).getState()).toMatchObject({
      view: 'fps',
      lookSpeed: 'normal',
    });
  });

  it('carries a save from before the assists existed, with them on', () => {
    const storage = memoryStorage();
    storage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ state: { view: 'fps', lookSpeed: 'fast' }, version: 2 }),
    );
    expect(createSettingsStore(() => storage).getState()).toMatchObject({
      view: 'fps',
      lookSpeed: 'fast',
      guide: true,
      aimAssist: true,
      pace: 'standard',
      handed: 'right',
    });
  });

  it('remembers the assists, the pace and which hand you play with', () => {
    const storage = memoryStorage();
    const store = createSettingsStore(() => storage);
    store.getState().change({ guide: false, pace: 'easygoing' });
    store.getState().change({ handed: 'left', aimAssist: false });
    expect(createSettingsStore(() => storage).getState()).toMatchObject({
      guide: false,
      aimAssist: false,
      pace: 'easygoing',
      handed: 'left',
      // Untouched by any of that.
      view: 'iso',
      lookSpeed: 'normal',
    });
  });

  it('falls back to the defaults for anything it does not recognise', () => {
    const fresh = {
      view: 'iso',
      lookSpeed: 'normal',
      guide: true,
      aimAssist: true,
      pace: 'standard',
      handed: 'right',
    };
    expect(migrateSettings(null)).toEqual(fresh);
    expect(
      migrateSettings({
        view: 'sideways',
        lookSpeed: 'ludicrous',
        guide: 'yes',
        aimAssist: 1,
        pace: 'brutal',
        handed: 'both',
      }),
    ).toEqual(fresh);
    expect(
      migrateSettings({
        view: 'fps',
        lookSpeed: 'slow',
        guide: false,
        aimAssist: false,
        pace: 'easygoing',
        handed: 'left',
      }),
    ).toEqual({
      view: 'fps',
      lookSpeed: 'slow',
      guide: false,
      aimAssist: false,
      pace: 'easygoing',
      handed: 'left',
    });
    // Not fooled by a name every object has.
    expect(migrateSettings({ lookSpeed: 'toString' }).lookSpeed).toBe('normal');
  });
});
