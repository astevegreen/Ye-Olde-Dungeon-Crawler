import { describe, expect, it } from 'vitest';
import { olafStop, shouldDrink, shouldTrip, type TripCheck } from '../../e2e/soak/flaskPlan';

/** Soak Y37: the player bot restocks flasks in town and drinks before a burst. */
describe('shouldDrink', () => {
  it('drinks at 45% or below, or at 12 HP, in a quiet fight', () => {
    expect(shouldDrink({ hp: 45, maxHp: 100, underBurst: false })).toBe(true);
    expect(shouldDrink({ hp: 46, maxHp: 100, underBurst: false })).toBe(false);
    expect(shouldDrink({ hp: 12, maxHp: 20, underBurst: false })).toBe(true);
  });

  it('drinks from 65% under a burst, before the killing blow', () => {
    expect(shouldDrink({ hp: 65, maxHp: 100, underBurst: true })).toBe(true);
    expect(shouldDrink({ hp: 66, maxHp: 100, underBurst: true })).toBe(false);
    expect(shouldDrink({ hp: 60, maxHp: 100, underBurst: false })).toBe(false);
  });
});

const trip = (over: Partial<TripCheck>): TripCheck => ({ floor: 3, trip: 'none', tripsMade: 0, flasks: 0, funds: 150, shopFloor: 4, ...over });

describe('shouldTrip', () => {
  it('goes home from floor 2 on with one flask or none and 100 coins', () => {
    expect(shouldTrip(trip({}))).toBe(true);
    expect(shouldTrip(trip({ flasks: 1 }))).toBe(true);
    expect(shouldTrip(trip({ floor: 2 }))).toBe(true);
  });

  it('stays with two flasks, little coin, or on floor 1', () => {
    expect(shouldTrip(trip({ flasks: 2 }))).toBe(false);
    expect(shouldTrip(trip({ funds: 99 }))).toBe(false);
    expect(shouldTrip(trip({ floor: 1 }))).toBe(false);
  });

  it('stops after four trips, and never starts one during a trip', () => {
    expect(shouldTrip(trip({ tripsMade: 3 }))).toBe(true);
    expect(shouldTrip(trip({ tripsMade: 4 }))).toBe(false);
    expect(shouldTrip(trip({ trip: 'up' }))).toBe(false);
    expect(shouldTrip(trip({ trip: 'down' }))).toBe(false);
  });

  it('keeps the shopping-floor trip: 800 coins on floor 4, even with flasks in hand', () => {
    expect(shouldTrip(trip({ floor: 4, flasks: 6, funds: 800 }))).toBe(true);
    expect(shouldTrip(trip({ floor: 4, flasks: 6, funds: 799 }))).toBe(false);
  });
});

describe('olafStop', () => {
  it('stops for flasks when carrying under four and holding 30 coins', () => {
    expect(olafStop({ looseCoins: 0, funds: 30, flasks: 3 })).toBe(true);
    expect(olafStop({ looseCoins: 0, funds: 29, flasks: 3 })).toBe(false);
    expect(olafStop({ looseCoins: 0, funds: 30, flasks: 4 })).toBe(false);
  });

  it('keeps his old stops: loose coins to bank, or 1500 to spend', () => {
    expect(olafStop({ looseCoins: 5, funds: 0, flasks: 9 })).toBe(true);
    expect(olafStop({ looseCoins: 0, funds: 1500, flasks: 9 })).toBe(true);
  });
});

/** The bot rebuilds each rule in the page from its source text, so none may reach outside itself. */
describe('rebuilt from source text, as the bot runs them', () => {
  const rebuild = <T>(fn: T): T => new Function(`return (${String(fn)})`)() as T;

  it('shouldDrink, shouldTrip and olafStop give the same answers', () => {
    expect(rebuild(shouldDrink)({ hp: 65, maxHp: 100, underBurst: true })).toBe(true);
    expect(rebuild(shouldDrink)({ hp: 66, maxHp: 100, underBurst: true })).toBe(false);
    expect(rebuild(shouldTrip)(trip({ flasks: 1 }))).toBe(true);
    expect(rebuild(shouldTrip)(trip({ tripsMade: 4 }))).toBe(false);
    expect(rebuild(olafStop)({ looseCoins: 0, funds: 30, flasks: 3 })).toBe(true);
    expect(rebuild(olafStop)({ looseCoins: 0, funds: 30, flasks: 4 })).toBe(false);
  });
});
