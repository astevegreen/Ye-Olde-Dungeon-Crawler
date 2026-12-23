import { describe, it, expect } from 'vitest';
import { Container, GameEngine, GameMap, Item, Player, type ItemModifier } from '../../../engine';
import { ItemInspector } from '../itemInspector';
import { itemDetailHtml } from '../itemDetail';

const inspector = new ItemInspector();
const hero = () => new Player({ id: 'hero', name: 'Hero', position: { x: 1, y: 1 }, stats: { hp: 10, maxHp: 10, attack: 1, defense: 1 } });
const armour = (id: string, over: Partial<ConstructorParameters<typeof Item>[0]> = {}) =>
  new Item({ id, name: 'Jerkin', category: 'armor', slot: 'torso', weight: 100, bulk: 10, identified: true, stats: { defenseBonus: 3 }, ...over });
const family = (name: string, over: Partial<ItemModifier>): ItemModifier => ({ id: name, name, alignment: 'positive', category: 'blessed', description: `${name}: does something.`, ...over });

function against(item: Item, worn: Item) {
  const player = hero();
  player.inventory.paperdoll.equip(worn);
  return inspector.getEquipmentComparison(item, player);
}

describe('comparing an item with what is worn', () => {
  it("counts a modifier's stats on either side (the blessed boots' +2 attack, rounds 7-8)", () => {
    const blessed = armour('new', { modifiers: [family('Blessed', { statDeltas: { attackBonus: 2 } })] });
    expect(against(blessed, armour('old'))).toMatchObject({ attackDelta: 2, defenseDelta: 0, gains: ['Blessed'], loses: [] });
    expect(against(armour('plain'), blessed)).toMatchObject({ attackDelta: -2, gains: [], loses: ['Blessed: does something.'] });
  });

  it('names an effect that changes no stat, and an affix (round 9: "no difference")', () => {
    const woven = armour('new', { modifiers: [family('Enchanted', { spellDamageMultiplier: 1.2 })], elementalAffix: { name: 'of Frost', element: 'frost', bonusDamage: 3 } });
    expect(against(woven, armour('old'))).toMatchObject({ attackDelta: 0, defenseDelta: 0, gains: ['Enchanted', 'of Frost (+3 frost)'] });
    expect(against(woven, armour('old', { modifiers: [family('Enchanted', {})] }))?.gains).toEqual(['of Frost (+3 frost)']);
  });

  it('writes the effects out in the detail panel', () => {
    const player = hero();
    player.inventory.paperdoll.equip(armour('old', { modifiers: [family('Blessed', {})] }));
    const engine = new GameEngine({ player, map: new GameMap(5, 5) });
    const html = itemDetailHtml(engine, armour('new', { modifiers: [family('Enchanted', {})] }), inspector, { source: 'ground', iconHtml: '', compare: true, showValue: false });
    expect(html).toContain('Same stats.');
    expect(html).toContain('Adds: Enchanted');
    expect(html).toContain('Gives up: Blessed: does something.');
  });

  it('says nothing while either item is unidentified', () => {
    const hidden = { identified: false, enchantmentLevel: 2, stats: { defenseBonus: 5 } };
    expect(against(armour('new', hidden), armour('old'))).toBeNull();
    expect(against(armour('new'), armour('old', hidden))).toBeNull();
  });
});

describe('the slots a container goes on', () => {
  const box = (over: Partial<ConstructorParameters<typeof Container>[0]>) =>
    new Container({ id: 'box', name: 'Box', category: 'container', containerType: 'chest', weight: 1, bulk: 1, maxWeightCapacity: 10, maxBulkCapacity: 10, identified: true, ...over });
  const goesOn = (item: Item) => inspector.getItemBreakdown(item, 'ground', undefined, hero().inventory.paperdoll).slotCompatibility;

  it('is none for a chest, and its own for a belt or a purse (rounds 9-10)', () => {
    expect(goesOn(box({}))).toEqual([]);
    expect(goesOn(box({ containerType: 'belt', slot: 'waist' }))).toHaveLength(1);
    expect(goesOn(box({ containerType: 'purse', slot: 'purse' }))).toHaveLength(1);
  });

  it('compares what two belts hold (rounds 12-13: "same stats")', () => {
    const belt = (id: string, over: Partial<ConstructorParameters<typeof Container>[0]>) => box({ id, containerType: 'belt', slot: 'waist', ...over });
    const player = hero();
    player.inventory.paperdoll.equip(belt('old', { maxSlots: 2, acceptedCategories: ['potion'] }));
    const better = belt('new', { maxSlots: 5, maxWeightCapacity: 4010, maxBulkCapacity: 1510, acceptedCategories: ['potion', 'currency'] });
    expect(inspector.getEquipmentComparison(better, player)).toMatchObject({ slotsDelta: 3, holdsWeightDelta: 4000, holdsBulkDelta: 1500, gains: ['room for currency'], loses: [] });

    const engine = new GameEngine({ player, map: new GameMap(5, 5) });
    const html = itemDetailHtml(engine, better, inspector, { source: 'ground', iconHtml: '', compare: true, showValue: false });
    expect(html).not.toContain('Same stats.');
    for (const part of ['Slots', '+3', 'Holds', '+4', 'Room', '+1500 cm³']) expect(html).toContain(part);
  });

  it('compares a chest with nothing worn', () => {
    expect(inspector.getEquipmentComparison(box({}), hero())).toBeNull();
  });
});
