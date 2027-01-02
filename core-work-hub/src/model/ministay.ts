// The small player that stays (the "miniStay" switch): what is remembered on the computer, and the one line that
// says what the pause is for and how long it has been. Pure, so it's unit-tested.

export const miniAutoKey = (user: string) => `cwh.mini.auto.${user}`;
/** "Pop out when I start" is off unless this computer saved it on. */
export const parseMiniAuto = (raw: unknown): boolean => raw === '1';

/** "Phone call · 6 min": whole minutes since the pause began, never negative, counted by the minute. */
export function sinceLine(label: string, at: number, now: number): string {
  const m = Number.isFinite(at) && Number.isFinite(now) ? Math.max(0, Math.floor((now - at) / 60000)) : 0;
  return `${label} · ${m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`}`;
}

/** A sheet asked for from the small window on another hub page: handed to My work, if it opens within a few seconds. */
export interface PendingSheet { sheet: 'done' | 'stuck' | 'urgent'; at: number }
export const PENDING_FOR_MS = 5000;
export const pendingSheet = (p: PendingSheet | null | undefined, now: number) => (p && now - p.at >= 0 && now - p.at <= PENDING_FOR_MS ? p.sheet : undefined);
