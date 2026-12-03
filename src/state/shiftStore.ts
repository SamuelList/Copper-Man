import type { ShiftSnapshot, ShiftSummary } from '@core/session/types';
import type { FloorPlan } from '@core/systems/floorPlan';
import { create } from 'zustand';

export type ToastTone = 'info' | 'good' | 'warn' | 'bad';

export interface Toast {
  id: number;
  text: string;
  tone: ToastTone;
}

/** Commands the UI can send to whatever is running the shift (implemented by the game layer). */
export interface ShiftController {
  clockOut(): void;
  /** The school as the worker knows it right now, for the map. */
  floorPlan(): FloorPlan;
}

interface ShiftStore {
  snapshot: ShiftSnapshot | null;
  /** Set when the shift ends (before the summary screen takes over). */
  result: ShiftSummary | null;
  paused: boolean;
  /** Paused to look at the map rather than the pause menu. Only ever true while paused. */
  map: boolean;
  toasts: Toast[];
  controller: ShiftController | null;

  setSnapshot(snapshot: ShiftSnapshot): void;
  setResult(result: ShiftSummary): void;
  setPaused(paused: boolean): void;
  togglePause(): void;
  /** Open the map (which pauses), or put it away and carry on. */
  toggleMap(): void;
  /** While paused: turn between the map and the pause menu. */
  showMap(map: boolean): void;
  pushToast(text: string, tone?: ToastTone): void;
  dismissToast(id: number): void;
  setController(controller: ShiftController | null): void;
  reset(): void;
}

const MAX_TOASTS = 5;
const CARRY_ON = { paused: false, map: false };
let nextToastId = 1;

/** Transient HUD mirror of the running shift. Written by the game bridge, read by React. */
export const useShiftStore = create<ShiftStore>()((set) => ({
  snapshot: null,
  result: null,
  paused: false,
  map: false,
  toasts: [],
  controller: null,

  setSnapshot: (snapshot) => set({ snapshot }),
  setResult: (result) => set({ result, paused: false, map: false }),
  // (Pausing again, as when the page is hidden, leaves an open map open.)
  setPaused: (paused) => set(paused ? { paused } : { paused, map: false }),
  togglePause: () => set((s) => ({ paused: !s.paused, map: false })),
  toggleMap: () => set((s) => (s.paused && s.map ? CARRY_ON : { paused: true, map: true })),
  showMap: (map) => set((s) => ({ map: map && s.paused })),
  pushToast: (text, tone = 'info') =>
    set((s) => ({ toasts: [...s.toasts, { id: nextToastId++, text, tone }].slice(-MAX_TOASTS) })),
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  setController: (controller) => set({ controller }),
  reset: () => set({ snapshot: null, result: null, ...CARRY_ON, toasts: [], controller: null }),
}));
