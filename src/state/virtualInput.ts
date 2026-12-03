/** One-shot actions from on-screen buttons. */
export type VirtualAction = { type: 'ability' } | { type: 'use'; id: string };

/** The buttons that can be held. */
export type HeldButton = 'sprint' | 'interact';

const kept: Record<HeldButton, boolean> = { sprint: false, interact: false };
const watchers = new Set<() => void>();

/**
 * On-screen controls (the touch joystick and HUD buttons) write here, and the game's input
 * controller merges it with the keyboard every frame. Plain mutable state rather than a store:
 * it changes on every pointer move and nothing needs to re-render because of it.
 */
export const virtualInput = {
  /** Joystick in screen space, -1..1 on each axis (+y is up the screen). */
  stickX: 0,
  stickY: 0,
  /** Sprint button held. */
  sprint: false,
  /** Interact button held. */
  interact: false,
  /**
   * A button that was tapped rather than held stays down by itself, so the thumb is free to
   * look around: sprinting until you stop, working until the job is done. The game lets go of
   * it (see GameEngine); the button on screen watches it to show that it's on.
   */
  kept(button: HeldButton) {
    return kept[button];
  },

  keep(button: HeldButton, on: boolean) {
    if (kept[button] === on) return;
    kept[button] = on;
    for (const tell of watchers) tell();
  },

  /** Is the button down, by a thumb on it or by being kept? */
  down(button: HeldButton) {
    return this[button] || kept[button];
  },

  /** Be told when a kept button changes (returns the way to stop being told). */
  watch(tell: () => void) {
    watchers.add(tell);
    return () => {
      watchers.delete(tell);
    };
  },

  /** Look drag since the game last read it, in CSS pixels (first person). */
  lookX: 0,
  lookY: 0,
  queue: [] as VirtualAction[],

  press(action: VirtualAction) {
    this.queue.push(action);
  },

  /** A finger dragged across the look area. */
  look(dx: number, dy: number) {
    this.lookX += dx;
    this.lookY += dy;
  },

  /** Take the look drag built up since the last call. */
  takeLook(): { x: number; y: number } {
    const look = { x: this.lookX, y: this.lookY };
    this.lookX = 0;
    this.lookY = 0;
    return look;
  },

  /** Take every queued action (once). */
  drain(): VirtualAction[] {
    const actions = this.queue;
    this.queue = [];
    return actions;
  },

  reset() {
    this.stickX = 0;
    this.stickY = 0;
    this.sprint = false;
    this.interact = false;
    this.keep('sprint', false);
    this.keep('interact', false);
    this.lookX = 0;
    this.lookY = 0;
    this.queue = [];
  },
};
