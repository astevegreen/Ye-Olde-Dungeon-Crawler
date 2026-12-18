import { describe, it, expect } from 'vitest';
import { cotwManifest, COTW_CHOICES } from '../index';
import {
  HREFNA_ALTAR_CHOICE_ID,
  HREFNA_CHOICE_ID,
  HREFNA_FIRST_SPELL_CHOICE_ID,
  HREFNA_ID,
  HREFNA_POSITION,
  HREFNA_REACTION_CHOICES,
  HREFNA_VOID_DEBT_CHOICE_ID,
  hrefnaChoiceId,
} from '../hrefna';
import { FIRST_ALTAR_RITE_FLAG, FIRST_STONE_READ_FLAG, FIRST_STONE_READ_TRACKED_FLAG, FIRST_VOID_DEBT_FLAG, recordFirstTeaching } from '../firstSpell';
import { COTW_GRIMOIRES } from '../grimoires';
import { COTW_MAGIC } from '../magic';
import { ProfileManager, MemoryStorage } from '../../../engine/storage/profile-manager';
import { serializeGame, deserializeGame } from '../../../engine/storage/serializer';
import { GameEngine } from '../../../engine/engine';
import { GameMap } from '../../../engine/grid/map';
import { TILES } from '../../../engine/grid/tile';
import { Player } from '../../../engine/entities/player';
import { Monster } from '../../../engine/entities/monster';
import { NPC } from '../../../engine/entities/npc';
import { WaitAction } from '../../../engine/actions/wait';
import { MovementAction } from '../../../engine/actions/movement';
import { CastSpellAction } from '../../../engine/actions/spell-actions';
import { PerformAltarRiteAction } from '../../../engine/magic/altars';
import { ReadLearningStoneAction } from '../../../engine/magic/learningStones';
import { Item } from '../../../engine/items/item';
import { COTW_LEARNING_STONES } from '../learningStones';
import { createWorldState, setFlag } from '../../../engine/state/worldState';
import type { Action } from '../../../engine/actions/action';
import type { Entity } from '../../../engine/entities/entity';
import type { GameContentManifest } from '../../../engine/types/manifest';

function smallEngine(manifest: GameContentManifest = cotwManifest) {
  const map = new GameMap(15, 9, TILES.FLOOR);
  const hero = new Player({
    id: 'hero', name: 'Hero', position: { x: 2, y: 4 }, stats: { hp: 50, maxHp: 50, attack: 5, defense: 2 },
    mana: 30, maxMana: 30, spellsKnown: ['magic_arrow'], grimoireSystem: COTW_GRIMOIRES,
  });
  map.addEntity(hero);
  const engine = new GameEngine({ map, player: hero, seed: 7, manifest });
  const dummy = new Monster({ id: 'dummy', name: 'Dummy', position: { x: 7, y: 4 }, stats: { hp: 500, maxHp: 500, attack: 0, defense: 0 } });
  engine.addEntity(dummy);
  return { engine, hero, dummy };
}

/** An action that puts the hero into debt, done by whoever `actor` is. */
function debtAction(actor: Entity, hero: Player): Action {
  return { actor, perform: () => (hero.accrueVoidDebt(4), { success: true, cost: 100 }) };
}

describe('the first Void Debt flag', () => {
  it('is set the first time the hero casts short, and not by a cast the well can pay', () => {
    const { engine, hero, dummy } = smallEngine();
    hero.energy = 100;
    engine.handlePlayerAction(new CastSpellAction(hero, 'magic_arrow', dummy.x, dummy.y));
    expect(hero.voidDebt).toBe(0);
    expect(engine.getWorldFlag(FIRST_VOID_DEBT_FLAG)).toBe(false);

    hero.mana = 1;
    hero.energy = 100;
    const result = engine.handlePlayerAction(new CastSpellAction(hero, 'magic_arrow', dummy.x, dummy.y));
    expect(result.events?.some((e) => e.type === 'void_debt_accrued')).toBe(true);
    expect(engine.getWorldFlag(FIRST_VOID_DEBT_FLAG)).toBe(true);
  });

  it('is never set by a monster’s action, and is by the hero’s', () => {
    const { engine, hero, dummy } = smallEngine();
    engine.actionPipeline.executeWithHooks(debtAction(dummy, hero), engine);
    expect(hero.voidDebt).toBe(4);
    expect(engine.getWorldFlag(FIRST_VOID_DEBT_FLAG)).toBe(false);

    engine.actionPipeline.executeWithHooks(debtAction(hero, hero), engine);
    expect(engine.getWorldFlag(FIRST_VOID_DEBT_FLAG)).toBe(true);
  });
});

describe('the first altar rite flag', () => {
  const ALTAR = { x: 6, y: 2 };

  it('is set by the hero’s first completed rite', () => {
    const { engine, hero } = smallEngine();
    engine.currentFloor = 7;
    hero.assignGrimoireStat('mani', 'x', 'power');
    const result = engine.handlePlayerAction(
      new PerformAltarRiteAction(hero, 'galdr_altar_hel', ALTAR.x, ALTAR.y, { restat: { grimoireId: 'mani', stats: { x: 'swift' } } })
    );
    expect(result.success).toBe(true);
    expect(engine.getWorldFlag(FIRST_ALTAR_RITE_FLAG)).toBe(true);
  });

  it('is not set by a silent altar', () => {
    const silent = { id: 'galdr_altar_silent', name: 'Silent Stone', rite: 'gamble', free: true, performedMessage: '', spentMessage: '{altar} is silent.' };
    const manifest = { ...cotwManifest, magic: { ...COTW_MAGIC, altars: [...(COTW_MAGIC.altars ?? []), silent] } } as GameContentManifest;
    const { engine, hero } = smallEngine(manifest);
    const result = engine.handlePlayerAction(new PerformAltarRiteAction(hero, 'galdr_altar_silent', ALTAR.x, ALTAR.y, {}));
    expect(result).toMatchObject({ success: false, message: 'This altar is silent.' });
    expect(engine.getWorldFlag(FIRST_ALTAR_RITE_FLAG)).toBe(false);
  });
});

describe('what Hrefna says, by what the hero has learned', () => {
  it('with no recorded order (an older save), keeps her opening lines until a teaching, then answers altar, then debt, then first spell', () => {
    const state = createWorldState();
    expect(hrefnaChoiceId(state)).toBe(HREFNA_CHOICE_ID);
    setFlag(state, FIRST_STONE_READ_FLAG, true);
    expect(hrefnaChoiceId(state)).toBe(HREFNA_FIRST_SPELL_CHOICE_ID);
    setFlag(state, FIRST_VOID_DEBT_FLAG, true);
    expect(hrefnaChoiceId(state)).toBe(HREFNA_VOID_DEBT_CHOICE_ID);
    setFlag(state, FIRST_ALTAR_RITE_FLAG, true);
    expect(hrefnaChoiceId(state)).toBe(HREFNA_ALTAR_CHOICE_ID);

    const altarOnly = createWorldState();
    setFlag(altarOnly, FIRST_ALTAR_RITE_FLAG, true);
    expect(hrefnaChoiceId(altarOnly)).toBe(HREFNA_ALTAR_CHOICE_ID);
    const debtOnly = createWorldState();
    setFlag(debtOnly, FIRST_VOID_DEBT_FLAG, true);
    expect(hrefnaChoiceId(debtOnly)).toBe(HREFNA_VOID_DEBT_CHOICE_ID);
  });

  it('re-seats her in her place with the new words on the next action in town, once, and a save keeps them', () => {
    const engine = new ProfileManager(new MemoryStorage(), cotwManifest).createCharacter('Seer', { seed: 3, prologue: true }).engine;
    engine.diagnostics.endPrologue?.();
    engine.handlePlayerAction(new WaitAction(engine.player));
    const hrefnas = () => engine.map.getAllEntities().filter((e) => e.id === HREFNA_ID) as NPC[];
    expect(hrefnas().map((h) => h.choiceId)).toEqual([HREFNA_CHOICE_ID]);

    const steps: [string, string][] = [
      [FIRST_STONE_READ_FLAG, HREFNA_FIRST_SPELL_CHOICE_ID],
      [FIRST_VOID_DEBT_FLAG, HREFNA_VOID_DEBT_CHOICE_ID],
      [FIRST_ALTAR_RITE_FLAG, HREFNA_ALTAR_CHOICE_ID],
    ];
    for (const [flag, choiceId] of steps) {
      engine.setWorldFlag(flag, true);
      engine.handlePlayerAction(new WaitAction(engine.player));
      expect(hrefnas()).toHaveLength(1);
      expect(hrefnas()[0]).toMatchObject({ ...HREFNA_POSITION, choiceId });
    }
    expect(engine.messages.filter((m) => m.includes('Hrefna the völva sits by the plaza fountain'))).toHaveLength(1);

    const { engine: loaded } = deserializeGame(JSON.parse(JSON.stringify(serializeGame(engine))), cotwManifest);
    const loadedHrefnas = () => loaded.map.getAllEntities().filter((e) => e.id === HREFNA_ID) as NPC[];
    // Read before any action: an action would re-seat her from the flags and hide a lost choiceId.
    expect(loadedHrefnas()).toHaveLength(1);
    expect(loadedHrefnas()[0]).toMatchObject({ ...HREFNA_POSITION, choiceId: HREFNA_ALTAR_CHOICE_ID });
    loaded.handlePlayerAction(new WaitAction(loaded.player));
    expect(loadedHrefnas()).toHaveLength(1);
    expect(loadedHrefnas()[0]).toMatchObject({ ...HREFNA_POSITION, choiceId: HREFNA_ALTAR_CHOICE_ID });
  }, 30_000);

  it('answers a first Void Debt taken in town on that same action', () => {
    const engine = new ProfileManager(new MemoryStorage(), cotwManifest).createCharacter('Seer', { seed: 3, prologue: true }).engine;
    engine.diagnostics.endPrologue?.();
    engine.handlePlayerAction(new WaitAction(engine.player));
    engine.handlePlayerAction(debtAction(engine.player, engine.player));
    expect((engine.map.getEntityById(HREFNA_ID) as NPC).choiceId).toBe(HREFNA_VOID_DEBT_CHOICE_ID);
  }, 30_000);

  it('opens her reaction when the hero walks into her, and the nod only says a line', () => {
    const engine = new ProfileManager(new MemoryStorage(), cotwManifest).createCharacter('Seer', { seed: 3, prologue: true }).engine;
    engine.diagnostics.endPrologue?.();
    engine.setWorldFlag(FIRST_STONE_READ_FLAG, true);
    engine.handlePlayerAction(new WaitAction(engine.player));
    const beside = { x: HREFNA_POSITION.x - 1, y: HREFNA_POSITION.y };
    expect(engine.map.moveEntity(engine.player, beside.x, beside.y)).toBe(true);
    let opened: string | undefined;
    engine.onChoiceInteract = (offered, onSelect) => {
      opened = offered.id;
      onSelect('nod');
    };
    engine.handlePlayerAction(new MovementAction(engine.player, 1, 0));
    expect(opened).toBe(HREFNA_FIRST_SPELL_CHOICE_ID);
    expect(engine.messages.at(-1)).toBe('Hrefna smiles, and turns back to the water.');
  }, 30_000);
});

describe('Hrefna answers the teaching the hero learned most recently', () => {
  const REPLY: Record<string, string> = {
    [FIRST_ALTAR_RITE_FLAG]: HREFNA_ALTAR_CHOICE_ID,
    [FIRST_VOID_DEBT_FLAG]: HREFNA_VOID_DEBT_CHOICE_ID,
    [FIRST_STONE_READ_FLAG]: HREFNA_FIRST_SPELL_CHOICE_ID,
  };
  const FLAGS = [FIRST_ALTAR_RITE_FLAG, FIRST_VOID_DEBT_FLAG, FIRST_STONE_READ_FLAG];
  const ORDERS = FLAGS.flatMap((a) => FLAGS.filter((b) => b !== a).map((b) => [a, b, FLAGS.find((f) => f !== a && f !== b)!]));

  it.each(ORDERS)('learned %s, then %s, then %s: she answers the last', (first, second, third) => {
    const { engine } = smallEngine();
    for (const flag of [first, second, third]) {
      recordFirstTeaching(engine, flag);
      expect(hrefnaChoiceId(engine.worldState)).toBe(REPLY[flag]);
    }
  });

  it('counts only the first time: a teaching recorded again keeps its place', () => {
    const { engine } = smallEngine();
    recordFirstTeaching(engine, FIRST_STONE_READ_FLAG);
    recordFirstTeaching(engine, FIRST_ALTAR_RITE_FLAG);
    recordFirstTeaching(engine, FIRST_STONE_READ_FLAG);
    expect(hrefnaChoiceId(engine.worldState)).toBe(HREFNA_ALTAR_CHOICE_ID);
  });

  it('an old save with flags and no recorded order keeps the fixed order: altar, then debt, then first spell', () => {
    const flagged = (flags: string[]) => {
      const state = createWorldState();
      for (const f of flags) setFlag(state, f, true);
      return hrefnaChoiceId(state);
    };
    expect(flagged(FLAGS)).toBe(HREFNA_ALTAR_CHOICE_ID);
    expect(flagged([FIRST_VOID_DEBT_FLAG, FIRST_STONE_READ_FLAG])).toBe(HREFNA_VOID_DEBT_CHOICE_ID);
    expect(flagged([FIRST_STONE_READ_FLAG])).toBe(HREFNA_FIRST_SPELL_CHOICE_ID);
  });

  it('a teaching learned after the upgrade beats the unrecorded ones before it', () => {
    const { engine } = smallEngine();
    setFlag(engine.worldState, FIRST_ALTAR_RITE_FLAG, true);
    setFlag(engine.worldState, FIRST_STONE_READ_FLAG, true);
    expect(hrefnaChoiceId(engine.worldState)).toBe(HREFNA_ALTAR_CHOICE_ID);
    recordFirstTeaching(engine, FIRST_VOID_DEBT_FLAG);
    expect(hrefnaChoiceId(engine.worldState)).toBe(HREFNA_VOID_DEBT_CHOICE_ID);
  });

  it('the real hooks record the order: debt after an altar rite is what she answers, and the reverse', () => {
    const rite = (engine: GameEngine, hero: Player) =>
      engine.handlePlayerAction(new PerformAltarRiteAction(hero, 'galdr_altar_hel', 6, 2, { restat: { grimoireId: 'mani', stats: { x: 'swift' } } }));
    for (const [firstIsAltar, expected] of [[true, HREFNA_VOID_DEBT_CHOICE_ID], [false, HREFNA_ALTAR_CHOICE_ID]] as const) {
      const { engine, hero } = smallEngine();
      engine.currentFloor = 7;
      hero.assignGrimoireStat('mani', 'x', 'power');
      if (firstIsAltar) rite(engine, hero);
      else engine.actionPipeline.executeWithHooks(debtAction(hero, hero), engine);
      if (firstIsAltar) engine.actionPipeline.executeWithHooks(debtAction(hero, hero), engine);
      else rite(engine, hero);
      expect(engine.getWorldFlag(FIRST_ALTAR_RITE_FLAG)).toBe(true);
      expect(engine.getWorldFlag(FIRST_VOID_DEBT_FLAG)).toBe(true);
      expect(hrefnaChoiceId(engine.worldState)).toBe(expected);
    }
  });

  /** A hero on floor 4 holding its shard, standing on the stone at (3, 2) with the card open. */
  const atTheStone = () => {
    const { engine, hero } = smallEngine();
    const stoneTile = cotwManifest.tiles!.find((t) => t.type === COTW_LEARNING_STONES.tileId)!;
    engine.currentFloor = 4;
    engine.map.setTile(3, 2, stoneTile);
    engine.map.moveEntity(hero, 2, 2);
    hero.addItem(new Item({ id: 'shard-4', definitionId: COTW_LEARNING_STONES.shardItemId, name: 'Shard', category: 'quest', weight: 1, bulk: 1 }));
    hero.energy = 100;
    engine.handlePlayerAction(new MovementAction(hero, 1, 0));
    expect(hero.x).toBe(3);
    return { engine, hero };
  };

  it('the real stone hook records its place: a stone read after an altar rite is what she answers', () => {
    const { engine, hero } = atTheStone();
    hero.energy = 100;
    hero.assignGrimoireStat('mani', 'x', 'power');
    engine.actionPipeline.executeWithHooks(
      new PerformAltarRiteAction(hero, 'galdr_altar_hel', 6, 2, { restat: { grimoireId: 'mani', stats: { x: 'swift' } } }),
      engine
    );
    expect(hrefnaChoiceId(engine.worldState)).toBe(HREFNA_ALTAR_CHOICE_ID);
    expect(engine.handlePlayerAction(new ReadLearningStoneAction(hero, 'firebolt')).success).toBe(true);
    expect(hrefnaChoiceId(engine.worldState)).toBe(HREFNA_FIRST_SPELL_CHOICE_ID);
  });

  it('the catch-up hook sets an unrecorded stone flag that ranks below a dated teaching', () => {
    const { engine, hero } = smallEngine();
    delete engine.worldState.flags[FIRST_STONE_READ_TRACKED_FLAG];
    hero.learningStones.stones.push({ floor: 4, spent: true });
    recordFirstTeaching(engine, FIRST_VOID_DEBT_FLAG);
    engine.handlePlayerAction(new WaitAction(hero));
    expect(engine.getWorldFlag(FIRST_STONE_READ_FLAG)).toBe(true);
    expect(hrefnaChoiceId(engine.worldState)).toBe(HREFNA_VOID_DEBT_CHOICE_ID);
  });

  it('one action that sets two flags: the altar, set after the debt, wins as it did', () => {
    const { engine, hero } = smallEngine();
    // Named as the real action so the altar hook matches it; it also draws the hero into debt.
    class PerformAltarRiteAction implements Action {
      constructor(public actor: Entity) {}
      perform() {
        hero.accrueVoidDebt(4);
        return { success: true, cost: 100 };
      }
    }
    engine.actionPipeline.executeWithHooks(new PerformAltarRiteAction(hero), engine);
    expect(engine.getWorldFlag(FIRST_ALTAR_RITE_FLAG)).toBe(true);
    expect(engine.getWorldFlag(FIRST_VOID_DEBT_FLAG)).toBe(true);
    expect(hrefnaChoiceId(engine.worldState)).toBe(HREFNA_ALTAR_CHOICE_ID);
  });

  it('she is re-seated with the newest words (not the fixed order), in town, and a save keeps them', () => {
    const engine = new ProfileManager(new MemoryStorage(), cotwManifest).createCharacter('Seer', { seed: 3, prologue: true }).engine;
    engine.diagnostics.endPrologue?.();
    engine.handlePlayerAction(new WaitAction(engine.player));
    const hrefnas = (e: GameEngine) => e.map.getAllEntities().filter((x) => x.id === HREFNA_ID) as NPC[];

    recordFirstTeaching(engine, FIRST_ALTAR_RITE_FLAG);
    recordFirstTeaching(engine, FIRST_STONE_READ_FLAG);
    engine.handlePlayerAction(new WaitAction(engine.player));
    expect(hrefnas(engine)).toHaveLength(1);
    expect(hrefnas(engine)[0].choiceId).toBe(HREFNA_FIRST_SPELL_CHOICE_ID);

    const { engine: loaded } = deserializeGame(JSON.parse(JSON.stringify(serializeGame(engine))), cotwManifest);
    expect(hrefnas(loaded)[0].choiceId).toBe(HREFNA_FIRST_SPELL_CHOICE_ID);
    expect(hrefnaChoiceId(loaded.worldState)).toBe(HREFNA_FIRST_SPELL_CHOICE_ID);
    // A teaching after the load goes after the two before it.
    recordFirstTeaching(loaded, FIRST_VOID_DEBT_FLAG);
    loaded.handlePlayerAction(new WaitAction(loaded.player));
    expect(hrefnas(loaded)[0].choiceId).toBe(HREFNA_VOID_DEBT_CHOICE_ID);
  }, 30_000);
});

describe('her reactions', () => {
  it.each(HREFNA_REACTION_CHOICES.map((c) => [c.id]))('%s: registered, one nod that only logs, cancelable, three short lines at most', (id) => {
    const choice = COTW_CHOICES[id];
    expect(choice).toBeDefined();
    expect(cotwManifest.choices?.[id]).toBe(choice);
    expect(choice.cancelable).toBe(true);
    expect(choice.options).toHaveLength(1);
    expect(choice.options[0].id).toBe('nod');
    expect(choice.options[0].consequences?.map((c) => c.type)).toEqual(['logMessage']);
    const lines = choice.description.split('\n\n');
    expect(lines.length).toBeLessThanOrEqual(3);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(100);
  });
});
