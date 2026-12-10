/** One backpack group as the overburden recovery weighs it. */
export interface ShedGroup {
  /** The group's lead item id (stable across turns). */
  id: string;
  name: string;
  weight: number;
}

/**
 * The backpack group to drop next when the hero is Immobilized: the heaviest one not yet tried
 * this episode, ties by name. Returns its index, or -1 when every group was tried. A stack asks
 * for a quantity first (the drop dialog, Enter drops the whole stack), and a drop the game did
 * not carry out is not tried again (`skip`), so one stubborn item can't hold the bot in the menu.
 */
export function shedPick(groups: ShedGroup[], skip: string[]): number {
  let best = -1;
  for (let i = 0; i < groups.length; i++) {
    if (skip.includes(groups[i].id)) continue;
    if (best < 0 || groups[i].weight > groups[best].weight || (groups[i].weight === groups[best].weight && groups[i].name.localeCompare(groups[best].name) < 0)) best = i;
  }
  return best;
}

/** A D press the bot sent and has not yet seen the effect of. */
export interface ShedPending {
  id: string;
  /** The pack's weight when D was pressed. */
  weight: number;
  /** Enter presses spent on the drop dialog. */
  confirms: number;
}

/**
 * What a sent D came to, judged on the next look: the drop dialog is open (confirm it with Enter,
 * the whole stack is the default), the pack got lighter (dropped), or it did not (refused: try
 * the next item). A dialog that survives three Enters counts as refused.
 */
export function shedOutcome(p: ShedPending, now: { weight: number; dialogOpen: boolean }): 'confirm' | 'dropped' | 'refused' {
  if (now.dialogOpen) return p.confirms < 3 ? 'confirm' : 'refused';
  return now.weight < p.weight ? 'dropped' : 'refused';
}
