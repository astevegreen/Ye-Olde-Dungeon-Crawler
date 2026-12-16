/** The unspent-stat-points badge, worded once for the Character tab and the header button. */
export interface StatPointsBadge {
  /** Visible text: "+1 pt", "+3 pts". */
  text: string;
  /** Spoken form: "1 stat point to spend", "3 stat points to spend". */
  label: string;
}

/** Null when no points wait, so callers hide the badge. */
export function statPointsBadge(points: number): StatPointsBadge | null {
  if (points <= 0) return null;
  const one = points === 1;
  return {
    text: `+${points} ${one ? 'pt' : 'pts'}`,
    label: `${points} stat ${one ? 'point' : 'points'} to spend`,
  };
}
