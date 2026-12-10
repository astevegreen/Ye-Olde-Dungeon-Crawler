import { describe, expect, it } from 'vitest';
import { shedOutcome, shedPick, type ShedGroup, type ShedPending } from './shedPlan';

/**
 * Soak T4a: overburden recovery (D3 saw ~1340 actions on floor 6 pressing I, Tab, arrows, D, Escape).
 * D on a stack only opens the quantity dialog (inventoryController.ts), and the next Escape
 * cancelled it, so the same heaviest stack was chosen again; and the drop was counted when D was
 * sent.
 *
 * NOTE: vitest excludes e2e/**; this file belongs in scripts/__tests__/soakShedPlan.test.ts
 * (import '../../e2e/soak/shedPlan') beside the other soak plan tests.
 */

const g = (id: string, weight: number, name = id): ShedGroup => ({ id, name, weight });

describe('shedPick', () => {
  it.each([
    ['the heaviest', [g('a', 2), g('b', 9), g('c', 4)], [], 1],
    ['the next heaviest once one was tried', [g('a', 2), g('b', 9), g('c', 4)], ['b'], 2],
    ['the first by name on a tie', [g('x', 5, 'Zed'), g('y', 5, 'Axe')], [], 1],
    ['nothing once every group was tried', [g('a', 2), g('b', 9)], ['a', 'b'], -1],
    ['nothing from an empty pack', [], [], -1],
  ])('picks %s', (_n, groups, skip, want) => {
    expect(shedPick(groups, skip)).toBe(want);
  });
});

describe('shedOutcome', () => {
  const sent = (confirms = 0): ShedPending => ({ id: 'a', weight: 40, confirms });
  it.each([
    ['confirms an open quantity dialog', sent(0), { weight: 40, dialogOpen: true }, 'confirm'],
    ['gives up on a dialog that three Enters did not close', sent(3), { weight: 40, dialogOpen: true }, 'refused'],
    ['counts a drop when the pack got lighter', sent(), { weight: 31, dialogOpen: false }, 'dropped'],
    ['calls a drop that moved nothing refused', sent(), { weight: 40, dialogOpen: false }, 'refused'],
  ])('%s', (_n, pending, now, want) => {
    expect(shedOutcome(pending, now)).toBe(want);
  });
});

type Stack = { id: string; qty: number; unit: number };

/**
 * The recovery loop against a model of the game's D key: a stack opens a dialog (Enter drops it
 * whole), a single item drops at once. `refuses` names items the game won't drop.
 */
function recover(items: Stack[], refuses: string[] = []) {
  const pack = items.map((i) => ({ ...i }));
  const weight = () => pack.reduce((s, i) => s + i.qty * i.unit, 0);
  const skip: string[] = [];
  let pending: ShedPending | null = null;
  let dialog: Stack | null = null;
  let dropped = 0;

  /** Enter on the dialog drops the stack; false when no dialog is open. */
  const judge = (): boolean => {
    const v = shedOutcome(pending!, { weight: weight(), dialogOpen: Boolean(dialog) });
    if (v === 'confirm') {
      pending!.confirms++;
      pack.splice(pack.indexOf(dialog!), 1);
      dialog = null;
      return true;
    }
    if (v === 'refused') skip.push(pending!.id);
    else dropped++;
    pending = null;
    return false;
  };
  /** D on the picked group. */
  const press = (item: Stack) => {
    pending = { id: item.id, weight: weight(), confirms: 0 };
    if (refuses.includes(item.id)) return;
    if (item.qty > 1) dialog = item;
    else pack.splice(pack.indexOf(item), 1);
  };

  for (let n = 0; n < 20 && weight() > 60; n++) {
    if (pending && judge()) continue;
    const at = shedPick(pack.map((i) => g(i.id, i.qty * i.unit)), skip);
    if (at < 0) break;
    press(pack[at]);
  }
  return { weight: weight(), dropped, skip };
}

describe('the recovery loop', () => {
  it('sheds a heavy stack through its dialog and ends under the line', () => {
    const r = recover([{ id: 'ore', qty: 12, unit: 5 }, { id: 'axe', qty: 1, unit: 30 }, { id: 'rock', qty: 1, unit: 40 }]);
    expect(r.weight).toBeLessThanOrEqual(60);
    expect(r.dropped).toBeGreaterThanOrEqual(1);
  });

  it('moves on to the next heaviest when the game refuses a drop', () => {
    const r = recover([{ id: 'cursed', qty: 1, unit: 80 }, { id: 'axe', qty: 1, unit: 30 }, { id: 'rope', qty: 1, unit: 10 }], ['cursed']);
    expect(r.skip).toEqual(['cursed']);
    expect(r.dropped).toBe(2);
  });
});
