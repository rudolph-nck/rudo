// The player's clock, as the player uses it: the page's clock (src/clock/useClock.ts, kept on this computer only)
// plus the two things the Done / Stuck sheets ask of it.
import { useMemo } from 'react';
import { useClock, type Clock } from '../../clock/useClock';
import type { PlayerClock } from '../../model/player';

export type LiveClock = Clock & PlayerClock;

export function usePlayerClock(): LiveClock {
  const c = useClock();
  return useMemo(() => ({
    ...c,
    /** The sheet's stepper starts here: today's unconfirmed minutes, rounded to 5, nothing under 5. */
    minutesFor: (id: string) => c.minutes(id),
    /** The person confirmed (or zeroed) the minutes: forget them here. The sheet has logged what they confirmed. */
    settle: (id: string) => c.confirm(id),
    today: () => c.day,
  }), [c]);
}
