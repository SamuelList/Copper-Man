import { NPCS } from '@core/content/npcs';
import type { ShiftSummary } from '@core/session/types';
import { units } from '../format';

/** A school this little seen has most of its scrap still to find. */
const BARELY_EXPLORED = 0.25;

/**
 * The one thing most worth doing differently tomorrow, if the day points at one: the costliest
 * mistake first.
 */
export function tipFor(s: ShiftSummary, touch: boolean): string | null {
  if (s.fired) return null;
  if (s.unitsLost > 0) {
    return `The ${units(s.unitsLost)} of scrap still in your bag was lost. Sell at the van before the whistle (or before you clock out).`;
  }
  if (s.timesCaught > 0) {
    return `${NPCS.boss.name} caught you. Keep out of his line of sight and stick to dark rooms: the gem beside the clock shows how lit you are.`;
  }
  if (s.unitsCollected === 0) {
    return `Nothing scrapped today. Walk up to anything that glints and hold ${touch ? '✋' : 'E'} until it comes apart.`;
  }
  if (s.exploredFraction < BARELY_EXPLORED) {
    return `Most of the school is still unexplored, and so is most of its scrap. ${touch ? 'Tap Map' : 'Press M'} during a shift to see what you've found.`;
  }
  return null;
}
