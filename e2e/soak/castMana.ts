/** What the magic tap saw around one hero cast. Pure data, so the rule is unit-tested without a browser. */
export interface CastObservation {
  /** Energy the action spent; a cast that spent the turn has cost > 0. */
  cost: number;
  success: boolean;
  /** The spell's listed mana price. */
  manaCost: number;
  /** Flat worn or perk discounts to that price (`manaCostDiscount`), summed. */
  discount: number;
  school?: string;
  manaBefore: number;
  manaAfter: number;
  debtBefore: number;
  debtAfter: number;
}

/**
 * True when a cast spent its turn and paid nothing it should have: no mana, and no Void Debt.
 * Not reported: blood magic (pays in HP), a free cast (price 0, or discounts that reach it), a cast that
 * raised mana (a drain), a cast paid in Void Debt (debt rose), and an overcast, one made short of
 * mana (the shortfall is debt, or only rolled as debt under Void-Kissed, which leaves mana at 0).
 */
export function castPaidNothing(o: CastObservation): boolean {
  if (o.cost <= 0 || !o.success || o.school === 'BloodMagic') return false;
  if (o.manaCost <= 0 || o.discount >= o.manaCost) return false;
  if (o.manaAfter !== o.manaBefore) return false;
  if (o.debtAfter > o.debtBefore) return false;
  if (o.manaBefore < o.manaCost - o.discount) return false;
  return true;
}
