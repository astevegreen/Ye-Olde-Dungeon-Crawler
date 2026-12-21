import { describe, it, expect } from 'vitest';
import { Monster, MovementAction, NPC, ProfileManager, MemoryStorage, WaitAction, type GameEngine } from '../../../engine';
import { getObjectiveLine } from '../../../ui/console/consoleModel';
import { cotwManifest } from '../index';
import { COTW_FIRST_TIME_HINTS } from '../hints';
import { COTW_ITEM_FAMILIES } from '../itemFamilies';
import { GATEWARD_HEARD_FLAG } from '../prologue';

// What the pack tells the player, and when (AI playtest rounds 6-10).
function newRun(prologue = true): GameEngine {
  return new ProfileManager(new MemoryStorage(), cotwManifest).createCharacter('Hild', { manifest: cotwManifest, prologue }).engine;
}
const wait = (engine: GameEngine) => engine.handlePlayerAction(new WaitAction(engine.player));
const said = (engine: GameEngine, part: string) => engine.messages.filter((m) => m.includes(part)).length;

/** Frees Sigrun: her thrall removed, the hero stepped into her from the west. */
function freeSigrun(engine: GameEngine): void {
  const sigrun = engine.map.getEntityById('prologue-sigrun') as NPC;
  for (const e of engine.map.getAllEntities()) {
    if (e instanceof Monster && Math.max(Math.abs(e.x - sigrun.x), Math.abs(e.y - sigrun.y)) <= 1) engine.removeEntity(e);
  }
  engine.map.moveEntity(engine.player, sigrun.x - 1, sigrun.y);
  engine.handlePlayerAction(new MovementAction(engine.player, 1, 0));
}

const runDry = (engine: GameEngine) => {
  engine.player.consumeMana(engine.player.mana);
  wait(engine);
  return engine.messages.find((m) => m.startsWith('Your Seiðr runs low'));
};

describe('cotw words', () => {
  it('says what Megin is once, after the first that is won', () => {
    const engine = newRun();
    wait(engine);
    expect(said(engine, 'Megin is')).toBe(0);
    engine.player.gainXp(5);
    wait(engine);
    wait(engine);
    expect(said(engine, 'Megin is')).toBe(1);
  });

  it("points the low-Seiðr hero at Sigrun's draught only while it is there to drink", () => {
    const carried = newRun();
    freeSigrun(carried);
    const sigrunsSpot = { x: 12, y: 13 };
    const gift = carried.map.getItemsAt(sigrunsSpot.x, sigrunsSpot.y).find((i) => i.definitionId === 'mana_potion')!;
    expect(runDry(carried)).toContain('or fetch the Seiðr draught Sigrun dropped.');

    const holding = newRun();
    freeSigrun(holding);
    carried.map.removeItemAt(sigrunsSpot.x, sigrunsSpot.y, gift.id);
    holding.player.inventory.storeItem(gift);
    expect(runDry(holding)).toContain('or drink the Seiðr draught Sigrun left you.');

    const drunk = newRun();
    freeSigrun(drunk);
    for (const item of [...drunk.map.getItemsAt(sigrunsSpot.x, sigrunsSpot.y)]) drunk.map.removeItemAt(sigrunsSpot.x, sigrunsSpot.y, item.id);
    expect(runDry(drunk)).toMatch(/Fight on with your weapon\.$/);
  });

  it('says where the coven stands on the first cry of the night', () => {
    const engine = newRun();
    wait(engine);
    expect(engine.messages.find((m) => m.startsWith('Screams carry'))).toContain('The coven chants at the plaza fountain, to the north.');
  });

  it('points the first errand at the nearest shop, then at the stairs once one is visited', () => {
    const engine = newRun(false);
    engine.setWorldFlag('cotw_prologue_ended', true);
    engine.setWorldFlag(GATEWARD_HEARD_FLAG, true);
    const olaf = engine.map.getEntityById('npc-olaf')!;
    engine.map.moveEntity(engine.player, olaf.x, olaf.y + 2);
    expect(getObjectiveLine(engine)?.bearing).toBe('shop 2 steps N');

    engine.map.moveEntity(engine.player, olaf.x, olaf.y + 1);
    engine.handlePlayerAction(new MovementAction(engine.player, 0, -1));
    expect(getObjectiveLine(engine)?.text).toContain('take the stairs down');
    expect(getObjectiveLine(engine)?.bearing ?? '').not.toContain('shop');
  });

  it('describes no family by a kind of gear, since each rolls on any slot', () => {
    for (const tier of COTW_ITEM_FAMILIES.families.flatMap((f) => f.tiers)) expect(tier.description).not.toMatch(/steel|blade|edge/i);
  });

  it('keeps the opening tips short', () => {
    for (const id of ['killRite', 'renown', 'grimoire']) expect(COTW_FIRST_TIME_HINTS[id]!.text.split(/\s+/).length).toBeLessThanOrEqual(40);
  });
});
