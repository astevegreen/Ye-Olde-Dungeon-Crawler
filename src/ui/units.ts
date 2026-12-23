import { BURDENED_AT, COIN_NAMES, COIN_VALUES, OVERBURDENED_AT, formatCurrency, getMaxCarryWeight, type CoinDenomination, type Player } from '../engine';

/**
 * Weight as players read it. The engine counts grams; every screen shows kilograms,
 * because a bare "g" beside coins reads as gold.
 */
export function formatKg(grams: number): string {
  const kg = grams / 1000;
  // Under a kilogram two decimals keep light items distinguishable (0.12 kg).
  const text = kg < 1 ? kg.toFixed(2) : kg.toFixed(1);
  return String(Number(text));
}

/** "0.12 kg", "8.7 kg". */
export function formatWeight(grams: number): string {
  return `${formatKg(grams)} kg`;
}

/**
 * A weight to the gram, for a load and the lines it crosses: rounded, a load a few grams past the
 * line read as under it while the hero was Burdened (AI playtest round 10).
 */
function formatKgExact(grams: number): string {
  return String(Number((grams / 1000).toFixed(3)));
}

/** "8.745 / 27.5 kg": a load against its limit, both to the gram. */
export function formatLoad(grams: number, limitGrams: number): string {
  return `${formatKgExact(grams)} / ${formatKgExact(limitGrams)} kg`;
}

/** The lines a load crosses, for a hero whose most carry is `limitGrams`. */
export function carryLimitsText(limitGrams: number): string {
  return `Load slows you over ${formatKgExact(limitGrams * BURDENED_AT)} kg, much more over ${formatKgExact(limitGrams * OVERBURDENED_AT)}, and pins you over ${formatKgExact(limitGrams)}.`;
}

/** The load past which the hero is Burdened (or, by `share`, worse), as "13.75 kg". */
export function loadLineText(player: Player, share: number = BURDENED_AT): string {
  return `${formatKgExact(getMaxCarryWeight(player.carryStrength) * share)} kg`;
}

/** What the CP of every price is, coin by coin: the purse counts coins, the prices copper. */
export function coinRates(): string {
  const metals: CoinDenomination[] = ['gold', 'silver', 'copper'];
  return metals.map((d) => `1 ${COIN_NAMES[d].singular.toLowerCase()} = ${formatCurrency(COIN_VALUES[d])}`).join(', ');
}

/**
 * The hero's Load as the character menu and the shop read it: everything carried, worn
 * and packed, over the limit that pins them (`carryStrength`), not the backpack's own.
 */
export function formatPlayerLoad(player: Player): string {
  return formatLoad(player.inventory.totalWeight(), getMaxCarryWeight(player.carryStrength));
}
