// Pure date & sum helpers for Coronagraph's day history.

export const MIN = 60;

/** Local midnight of the day containing `sec`, `daysBack` days earlier. */
export function midnight(sec: number, daysBack = 0): number {
  const d = new Date(sec * 1000);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - daysBack);
  return Math.floor(d.getTime() / 1000);
}

export const sum = (a: ArrayLike<number>) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i];
  return s;
};
