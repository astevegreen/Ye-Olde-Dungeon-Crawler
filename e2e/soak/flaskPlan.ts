/** What the soak bot knows when it weighs drinking a healing flask. */
export interface DrinkCheck {
  hp: number;
  maxHp: number;
  /** Two or more foes beside the hero, or a telegraphed blow on its tile: a burst can outrun one flask. */
  underBurst: boolean;
}

/**
 * Whether the bot drinks a flask now. Hurt to 45% (or 12 HP) or below, always; under a burst it drinks
 * from 65%, before the killing blow rather than after it (Y37: soak deaths were mostly out_of_potions
 * with flasks unused in the pack at the last blow).
 *
 * The bot rebuilds this in the page from its source text (playerBot.ts), so it imports nothing.
 */
export function shouldDrink(c: DrinkCheck): boolean {
  return c.hp <= Math.max(c.maxHp * (c.underBurst ? 0.65 : 0.45), 12);
}

/** What the bot knows when it finishes a floor and weighs a trip back to town. */
export interface TripCheck {
  floor: number;
  /** 'none' when no trip is under way. */
  trip: 'none' | 'up' | 'down';
  tripsMade: number;
  /** Healing items in the pack. */
  flasks: number;
  /** Coins in hand and in the bank. */
  funds: number;
  /** The floor of the original shopping trip (SOAK_SHOP_FLOOR, default 4). */
  shopFloor: number;
}

/**
 * Whether the bot, done with a floor, goes back to town: on the shopping floor with 800 coins, or from
 * floor 2 with at most one flask left and 100 coins for more. At most four trips in a run.
 */
export function shouldTrip(c: TripCheck): boolean {
  if (c.trip !== 'none' || c.tripsMade >= 4) return false;
  return (c.floor === c.shopFloor && c.funds >= 800) || (c.floor >= 2 && c.flasks <= 1 && c.funds >= 100);
}

/** Whether Olaf, who sells flasks, is a stop: loose coins to bank, 1500 to spend, or under four flasks and 30 coins. */
export function olafStop(c: { looseCoins: number; funds: number; flasks: number }): boolean {
  return c.looseCoins > 0 || c.funds >= 1500 || (c.flasks < 4 && c.funds >= 30);
}
