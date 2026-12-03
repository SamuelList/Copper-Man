import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';

/** Which camera a shift is seen through: the fixed top-down diorama, or the worker's own eyes. */
export type ViewMode = 'iso' | 'fps';

export const VIEW_NAMES: Record<ViewMode, string> = {
  iso: 'Top-down',
  fps: 'First person',
};

/** How fast looking around turns you in first person, by thumb or by mouse. */
export type LookSpeed = 'slow' | 'normal' | 'fast';

export const LOOK_SPEEDS: Record<LookSpeed, { name: string; scale: number }> = {
  slow: { name: 'Slow', scale: 0.65 },
  normal: { name: 'Normal', scale: 1 },
  fast: { name: 'Fast', scale: 1.5 },
};

/**
 * How hard the school is on you. Easygoing is for seeing the place without the pressure:
 * everyone notices more slowly and the shift is longer (BALANCE.easygoing).
 */
export type Pace = 'standard' | 'easygoing';

export const PACE_NAMES: Record<Pace, string> = {
  standard: 'Standard',
  easygoing: 'Easygoing',
};

/** Which thumb gets the buttons on a touch screen; the other gets the stick. */
export type Handed = 'right' | 'left';

export const HANDED_NAMES: Record<Handed, string> = {
  right: 'Right',
  left: 'Left',
};

export interface SettingsData {
  view: ViewMode;
  lookSpeed: LookSpeed;
  /** Say what to do next, mark the way there and what's worth stripping. */
  guide: boolean;
  /** First person: turn to face what you start working on. */
  aimAssist: boolean;
  /** Takes effect from the next shift. */
  pace: Pace;
  handed: Handed;
}

interface SettingsStore extends SettingsData {
  setView(view: ViewMode): void;
  toggleView(): void;
  setLookSpeed(lookSpeed: LookSpeed): void;
  /** Change any of the rest. */
  change(settings: Partial<SettingsData>): void;
}

export const SETTINGS_KEY = 'copper-man/settings';
export const SETTINGS_VERSION = 3;

const defaults = (): SettingsData => ({
  view: 'iso',
  lookSpeed: 'normal',
  guide: true,
  aimAssist: true,
  pace: 'standard',
  handed: 'right',
});

/**
 * Anything unrecognised in an old or hand-edited save falls back to the default (which is
 * also how a save from before a setting existed picks it up).
 */
export function migrateSettings(persisted: unknown): SettingsData {
  const data = (persisted && typeof persisted === 'object' ? persisted : {}) as Partial<
    Record<keyof SettingsData, unknown>
  >;
  const fresh = defaults();
  return {
    view: data.view === 'fps' ? 'fps' : 'iso',
    lookSpeed:
      Object.keys(LOOK_SPEEDS).find((speed): speed is LookSpeed => speed === data.lookSpeed) ??
      'normal',
    guide: typeof data.guide === 'boolean' ? data.guide : fresh.guide,
    aimAssist: typeof data.aimAssist === 'boolean' ? data.aimAssist : fresh.aimAssist,
    pace: data.pace === 'easygoing' ? 'easygoing' : 'standard',
    handed: data.handed === 'left' ? 'left' : 'right',
  };
}

const noopStorage: StateStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

/** Storage that falls back to memory-only when localStorage is unavailable (private mode, tests). */
function safeLocalStorage(): StateStorage {
  try {
    const ls = globalThis.localStorage;
    const probe = '__copper_probe__';
    ls.setItem(probe, probe);
    ls.removeItem(probe);
    return ls;
  } catch {
    return noopStorage;
  }
}

/**
 * How the player likes to play, kept apart from the career save: it survives a new career, and
 * a change of camera never needs a save migration.
 */
export const createSettingsStore = (storage: () => StateStorage = safeLocalStorage) =>
  create<SettingsStore>()(
    persist(
      (set) => ({
        ...defaults(),
        setView: (view) => set({ view }),
        toggleView: () => set((s) => ({ view: s.view === 'iso' ? 'fps' : 'iso' })),
        setLookSpeed: (lookSpeed) => set({ lookSpeed }),
        change: (settings) => set(settings),
      }),
      {
        name: SETTINGS_KEY,
        version: SETTINGS_VERSION,
        storage: createJSONStorage(storage),
        migrate: migrateSettings,
        partialize: ({ view, lookSpeed, guide, aimAssist, pace, handed }) => ({
          view,
          lookSpeed,
          guide,
          aimAssist,
          pace,
          handed,
        }),
      },
    ),
  );

export const useSettings = createSettingsStore();
