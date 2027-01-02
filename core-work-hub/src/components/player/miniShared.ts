// The small player that stays (the "miniStay" switch): the small window belongs to the whole hub instead of to the
// My work page, so it stays open on every page. The player uses this one when the switch is on, and its own (which
// closes when My work is left) when it is off.
import { createContext, useCallback, useContext, useEffect, useState, type MutableRefObject } from 'react';
import { miniAutoKey, parseMiniAuto, type PendingSheet } from '../../model/ministay';
import type { Mini } from './Mini';

export interface SharedMini {
  mini: Mini;
  /** The My work page's player is on screen and draws the small window itself. Returns the way to say it has gone. */
  attach: () => () => void;
  /** Done / Stuck pressed in the small window while another page was showing: My work opens the sheet. */
  pending: MutableRefObject<PendingSheet | null>;
}
export const MiniStayCtx = createContext<SharedMini | null>(null);
/** Null with the switch off. */
export const useSharedMini = () => useContext(MiniStayCtx);

function load(me: string): boolean {
  try { return parseMiniAuto(localStorage.getItem(miniAutoKey(me))); } catch { return false; }
}
/** "Pop out when I start": this person's setting on this computer. */
export function useMiniAuto(me: string): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => load(me));
  useEffect(() => { setOn(load(me)); }, [me]);
  const set = useCallback((v: boolean) => {
    setOn(v);
    try { localStorage.setItem(miniAutoKey(me), v ? '1' : '0'); } catch { /* storage is closed to us: it lasts for this visit */ }
  }, [me]);
  return [on, set];
}
