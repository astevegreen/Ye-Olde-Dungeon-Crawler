import { describe, it, expect } from 'vitest';
import { GameEngine, GameMap, Player } from '../../engine';
import { ContextHelp } from '../help/contextHelp';
import { cotwManifest } from '../../content/cotw';
import { fixtureManifest } from '../../../tests/fixtures/fixture-pack';

describe('F1 cards for altars, the Story and the Rune of Return', () => {
  const engine = new GameEngine({ map: new GameMap(10, 10), player: new Player({ position: { x: 5, y: 5 } }) });

  it('takes the screen the composition root names before guessing from the floor', () => {
    const help = new ContextHelp();
    expect(help.detectContext(engine)).toBe('exploration');
    let screen: 'altar' | 'story' | 'rune' | null = 'story';
    help.setScreenContext(() => screen);
    expect(help.detectContext(engine)).toBe('story');
    screen = 'rune';
    expect(help.detectContext(engine)).toBe('rune');
    screen = null;
    expect(help.detectContext(engine)).toBe('exploration');
  });

  it("names the pack's rune-smith on the Rune of Return card", () => {
    const keys = new ContextHelp().getHelpContent('rune', cotwManifest).bullets.map((b) => b.key);
    expect(keys).toContain('Thrain the Rune-Smith');
  });

  it('lists the companion keys only for a pack with companions', () => {
    const help = new ContextHelp();
    const rows = (m?: typeof cotwManifest) => help.getHelpContent('exploration', m).bullets.map((b) => b.key);
    expect(rows(cotwManifest)).toContain('Shift+C / Shift+R');
    expect(rows({ ...cotwManifest, companions: [] })).not.toContain('Shift+C / Shift+R');
  });

  // AI playtest round 2: two testers found the text too small, and none found the setting.
  it('points the dungeon card to the Interface size setting for larger text', () => {
    const esc = new ContextHelp().getHelpContent('exploration', cotwManifest).bullets.find((b) => b.key.startsWith('Esc'));
    expect(esc?.label).toContain('Interface size');
  });

  // AI playtest round 6: three of four testers asked for auto-explore, which the help never named.
  it('names auto-explore on the dungeon card', () => {
    // On the map's row: one more row runs the card into the messages at 1366x768 (e2e/gameplay.spec.ts).
    const row = new ContextHelp().getHelpContent('exploration', cotwManifest).bullets.find((b) => b.key.includes('Shift+O'));
    expect(row?.label).toMatch(/auto-explore/i);
  });

  it('has an altar card and a Story card', () => {
    const help = new ContextHelp();
    expect(help.getHelpContent('altar', cotwManifest).title).toBe('Altars');
    expect(help.getHelpContent('story', cotwManifest).title).toBe('Story');
  });

  it("has a Spellbook card that explains the grimoire in the pack's own words", () => {
    const card = new ContextHelp().getHelpContent('spellbook', cotwManifest);
    expect(card.title).toBe('Spellbook & Grimoire');
    expect(card.bullets.map((b) => b.label).join(' ')).toContain('placing it again moves it');
    expect(card.tip).toContain('casts only from its slot');
    // Without grimoires, the card says nothing about them.
    expect(new ContextHelp().getHelpContent('spellbook', { ...cotwManifest, magic: {} }).tip).not.toContain('slot');
  });

  it("adds the pack's line on how Seiðr returns and where spells come from to the Spellbook and aiming cards", () => {
    const help = new ContextHelp();
    for (const context of ['spellbook', 'targeting'] as const) {
      const card = help.getHelpContent(context, cotwManifest);
      expect(card.note).toBe(cotwManifest.helpNotes![context]);
      expect(card.note).toMatch(/rest/);
      expect(card.note).toContain('Temple of Thor');
      expect(card.note).toContain('Seiðr potions');
      expect(card.note).toContain('runestones');
      expect(card.note).toContain('rite');
      expect(card.note).toContain('Astrid');
    }
    // Other cards carry no pack line.
    expect(help.getHelpContent('bestiary', cotwManifest).note).toBeUndefined();
  });

  it("leaves the fixture pack's cards as they were: it writes no help lines", () => {
    const help = new ContextHelp();
    expect(fixtureManifest.helpNotes).toBeUndefined();
    for (const context of ['spellbook', 'targeting', 'exploration'] as const) {
      const card = help.getHelpContent(context, fixtureManifest);
      expect(card.note).toBeUndefined();
      expect(card).toEqual(help.getHelpContent(context, { ...fixtureManifest, helpNotes: {} }));
    }
  });

  it('has a card for the Bestiary, Character and Pacts tabs, each from its own keys', () => {
    const help = new ContextHelp();
    const bestiary = help.getHelpContent('bestiary', cotwManifest);
    expect(bestiary.title).toBe('Bestiary');
    expect(bestiary.bullets.map((b) => b.key)).toContain('Left / Right');
    const character = help.getHelpContent('character', cotwManifest);
    expect(character.bullets.map((b) => b.key)).toEqual(expect.arrayContaining(['S / D / C / I', 'Enter']));
    const pacts = help.getHelpContent('pacts', cotwManifest);
    // cotw's pacts are sealed with the keeper in town, named from the pack.
    expect(pacts.bullets.map((b) => b.key)).toContain('Sage Mimir');
    expect(help.getHelpContent('pacts', { ...cotwManifest, pactKeeperNpcId: undefined }).bullets.map((b) => b.key)).toContain('Enter');
  });

  it("shows the opening's card during the prologue, not the town's shops, which it bars", () => {
    const card = new ContextHelp().getHelpContent('opening', cotwManifest);
    expect(card.title).toBe(cotwManifest.town!.name);
    const keys = card.bullets.map((b) => b.key).join(' ');
    for (const npc of cotwManifest.town!.npcs ?? []) expect(keys).not.toContain(npc.name);
    expect(keys).toContain('Arrows / Numpad');

    // Chosen while the prologue runs, after the map, look, aim and inventory cards.
    const e = new GameEngine({ map: new GameMap(10, 10), player: new Player({ position: { x: 5, y: 5 } }), floor: 0, manifest: cotwManifest });
    e.setWorldFlag(cotwManifest.prologue!.startFlag, true);
    const help = new ContextHelp();
    expect(help.detectContext(e)).toBe('opening');
    expect(help.detectContext(e, { isOpen: true })).toBe('inventory');
  });
});

describe('the town card (D1-5)', () => {
  const town = (m: typeof cotwManifest) => new ContextHelp().getHelpContent('town', m);
  const row = (name: string) => town(cotwManifest).bullets.find((b) => b.key === name);

  it.each([
    ['Olaf the Chandler', "Olaf's General Store"],
    ['Gunther the Smith', "Gunther's Armory"],
    ['Astrid the Alchemist', "Astrid's Alchemy"],
  ])('names the shop %s keeps by its own name', (npc, shop) => {
    expect(row(npc)?.label).toContain(shop);
  });

  it.each(['Father Torvald', 'Sage Mimir', 'Banker Haakon', 'Bjorn the Town Guard', 'Ranvild the Hound-Warden', 'Thrain the Rune-Smith'])(
    'lists %s, who offers a service',
    (npc) => {
      expect(row(npc)).toBeDefined();
    },
  );

  it('names the smith\'s gear upgrades and the rune-smith\'s awakening', () => {
    expect(row('Gunther the Smith')?.label).toContain('upgrade gear');
    expect(row('Thrain the Rune-Smith')?.label).toBe('Awaken and refill the Rune of Return');
  });

  it('leaves off a villager with nothing to offer, and reads a merchant without a shop config', () => {
    const npcs = [
      { id: 'v', name: 'Idle Villager', role: 'villager' as const, position: { x: 1, y: 1 }, greeting: 'Hi' },
      { id: 'm', name: 'Plain Trader', role: 'merchant' as const, position: { x: 2, y: 2 }, greeting: 'Hi' },
    ];
    const card = town({ ...cotwManifest, town: { ...cotwManifest.town!, npcs } });
    const keys = card.bullets.map((b) => b.key);
    expect(keys).not.toContain('Idle Villager');
    expect(card.bullets.find((b) => b.key === 'Plain Trader')?.label).toBe('Buy and sell goods');
  });

  it('says what the banker does and keeps the bank out of the tip as a vague promise', () => {
    expect(row('Banker Haakon')?.label).toMatch(/trade small coins for bigger ones, free; store items/i);
    const card = town(cotwManifest);
    expect(card.bullets.map((b) => b.label)).not.toContain('Buy and sell goods');
    expect(card.tip).not.toMatch(/bank your coins/i);
    expect(card.tip).toMatch(/trades small coins for bigger ones, free/i);
  });

  it('does not mention a bank in a town without a banker', () => {
    const town0 = { ...cotwManifest.town!, npcs: cotwManifest.town!.npcs.filter((n) => n.role !== 'banker') };
    expect(town({ ...cotwManifest, town: town0 }).tip).not.toMatch(/bank/i);
  });

  it('grows the card by at most four rows over the five it listed before', () => {
    expect(town(cotwManifest).bullets.length).toBeLessThanOrEqual(7 + 4);
  });
});


