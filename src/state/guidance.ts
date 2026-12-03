/**
 * Which way the guide is pointing, for the arrow on the HUD. The game writes it every frame
 * and the arrow reads it as it draws; plain mutable state rather than a store, like the
 * virtual input: it changes all the time and nothing needs to re-render because of it.
 */
export const guideArrow = {
  /**
   * Radians clockwise from "straight up the screen" to the way to go (in first person, up is
   * the way you're looking). Null when there's nowhere to point.
   */
  angle: null as number | null,
};
