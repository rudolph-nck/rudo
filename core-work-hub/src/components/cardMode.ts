// Board card detail: "simple" (title, priority, owner and the one thing that matters most) or "detailed" (every
// chip). Each person's choice, remembered on this PC; simple by default so the Board reads calmly.
import { useEffect, useState } from 'react';

export type CardMode = 'simple' | 'detailed';
const KEY = 'cwh.cardMode';
const subs = new Set<(m: CardMode) => void>();
const read = (): CardMode => { try { return localStorage.getItem(KEY) === 'detailed' ? 'detailed' : 'simple'; } catch { return 'simple'; } };
let mode: CardMode = read();
export function setCardMode(m: CardMode) {
  mode = m;
  try { localStorage.setItem(KEY, m); } catch { /* ignore */ }
  subs.forEach((f) => f(m));
}
export function useCardMode() {
  const [m, setM] = useState(mode);
  useEffect(() => { subs.add(setM); return () => { subs.delete(setM); }; }, []);
  return m;
}
