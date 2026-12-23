import { describe, it, expect } from 'vitest';
import {
  ExecuteChoiceAction,
  Monster,
  MovementAction,
  OpenDoorAction,
  NPC,
  ProfileManager,
  MemoryStorage,
  WaitAction,
  getCounter,
  getFaction,
  getTimedEventCountdowns,
  isPrologueRunning,
  setFlag,
  type GameEngine,
} from '../../../engine';
import { ClimbStairsAction } from '../../../engine/actions/stairs';
import { BashDoorAction } from '../../../engine/actions/door';
import { DeathResolver } from '../../../engine/combat/deathResolver';
import { setCounter } from '../../../engine/state/worldState';
import { cotwManifest } from '../index';
import { COTW_PROLOGUE, GATEWARD_CHOICE, GATEWARD_HEARD_FLAG, PROLOGUE_OBJECTIVES, PROLOGUE_VILLAGERS } from '../prologue';
import { TOWN_BUILDINGS, TOWN_STAIRS_DOWN } from '../townLayout';
import { SpellPipeline } from '../../../engine/magic/spellPipeline';

/**
 * The night raid a new cotw hero begins with: staged by `manifest.prologue` on the town,
 * run by `prologue.ts`'s hooks.
 */
function newRun(attributes?: { strength: number; dexterity: number; constitution: number; intelligence: number }): GameEngine {
  return new ProfileManager(new MemoryStorage(), cotwManifest).createCharacter('Hild', { manifest: cotwManifest, prologue: true, attributes }).engine;
}

/** A hero born at the first attribute milestone (Strength 20, tracker 3.3), so its choice is due at once. */
const AT_A_MILESTONE = { strength: 20, dexterity: 15, constitution: 15, intelligence: 15 };

const villager = (engine: GameEngine, id: string) => engine.map.getEntityById(id) as NPC;
const step = (engine: GameEngine, dx: number, dy: number) => engine.handlePlayerAction(new MovementAction(engine.player, dx, dy));
const wait = (engine: GameEngine) => engine.handlePlayerAction(new WaitAction(engine.player));

/** Stands the hero just west of `npc`, out of the way of its captor. */
function standBeside(engine: GameEngine, npc: NPC): void {
  engine.map.moveEntity(engine.player, npc.x - 1, npc.y);
}

/** Kills whatever monster stands next to `npc` (its captor). */
function killCaptor(engine: GameEngine, npc: NPC): void {
  for (const e of engine.map.getAllEntities()) {
    if (e instanceof Monster && Math.max(Math.abs(e.x - npc.x), Math.abs(e.y - npc.y)) <= 1) engine.removeEntity(e);
  }
}

describe('cotw prologue: the night raid', () => {
  it('places every monster and villager it declares, on a dark town', () => {
    const engine = newRun();
    expect(engine.map.lit).toBe(false);
    expect({ x: engine.player.x, y: engine.player.y }).toEqual(COTW_PROLOGUE.playerSpawn);
    const placed = engine.map.getAllEntities().filter((e) => e instanceof Monster && e.id.startsWith('prologue-monster-'));
    expect(placed).toHaveLength(COTW_PROLOGUE.monsters!.length);
    for (const v of PROLOGUE_VILLAGERS) expect({ x: villager(engine, v.id).x, y: villager(engine, v.id).y }).toEqual(v.position);
  });

  it('says once, when Seiðr falls below the cheapest spell, how it comes back while the rite bars rest', () => {
    const engine = newRun();
    const told = () => engine.messages.filter((m) => m.startsWith('Your Seiðr runs low')).length;
    engine.player.consumeMana(engine.player.mana - 3); // Magic Arrow's 3 left: not low yet
    wait(engine);
    expect(told()).toBe(0);
    engine.player.consumeMana(1);
    wait(engine);
    expect(told()).toBe(1);
    expect(engine.messages.some((m) => m.endsWith('Sigrun, held by Olaf’s store, carries a Seiðr draught.'))).toBe(true);
    wait(engine);
    wait(engine);
    expect(told()).toBe(1);
  });

  it('points a hero who freed Sigrun to the draught she left, and says nothing to one with no costly spell', () => {
    const engine = newRun();
    const sigrun = villager(engine, 'prologue-sigrun');
    killCaptor(engine, sigrun);
    standBeside(engine, sigrun);
    step(engine, 1, 0);
    engine.player.consumeMana(engine.player.mana);
    wait(engine);
    expect(engine.messages.some((m) => m.endsWith('or fetch the Seiðr draught Sigrun dropped.'))).toBe(true);

    const spellless = newRun();
    spellless.player.spellsKnown = [];
    spellless.player.consumeMana(spellless.player.mana);
    wait(spellless);
    expect(spellless.messages.some((m) => m.startsWith('Your Seiðr runs low'))).toBe(false);
  });

  it('says nothing of Seiðr once the raid is over', () => {
    const engine = newRun();
    engine.diagnostics.endPrologue?.();
    engine.player.consumeMana(engine.player.mana);
    wait(engine);
    expect(engine.messages.some((m) => m.startsWith('Your Seiðr runs low'))).toBe(false);
  });

  it('logs each raid refusal once, since the key and console callers drop the result', () => {
    const engine = newRun();
    const logged = (text: string) => engine.messages.filter((m) => m.includes(text)).length;

    engine.map.moveEntity(engine.player, 12, 12);
    step(engine, 0, -1);
    engine.handlePlayerAction(new OpenDoorAction(engine.player, 12, 11));
    engine.handlePlayerAction(new BashDoorAction(engine.player, 12, 11));
    expect(logged('The door is barred from within until this night is over.')).toBe(3);

    const bjorn = villager(engine, 'npc-guard');
    standBeside(engine, bjorn);
    const talk = step(engine, 1, 0);
    expect(talk).toMatchObject({ success: false, cost: 0 });
    expect(logged('Bjorn leans on his spear')).toBe(1);

    const eir = villager(engine, 'prologue-eir');
    standBeside(engine, eir);
    step(engine, 1, 0);
    expect(logged('Strike it down first!')).toBe(1);

    engine.map.moveEntity(engine.player, TOWN_STAIRS_DOWN.x, TOWN_STAIRS_DOWN.y);
    engine.handlePlayerAction(new ClimbStairsAction(engine.player));
    expect(logged('holds the cellar mouth shut')).toBe(1);
  });

  it('will not free a villager while their thrall stands over them', () => {
    const engine = newRun();
    const eir = villager(engine, 'prologue-eir');
    standBeside(engine, eir);
    const result = step(engine, 1, 0);
    expect(result.message).toMatch(/Strike it down first/);
    expect(villager(engine, 'prologue-eir')).toBeTruthy();
  });

  it('frees a villager once the thrall is down: standing rises, and a gift lies where they stood', () => {
    const engine = newRun();
    const eir = villager(engine, 'prologue-eir');
    const { x, y } = eir;
    killCaptor(engine, eir);
    standBeside(engine, eir);
    const before = getFaction(engine.worldState, 'townsfolk');

    step(engine, 1, 0);

    expect(engine.map.getEntityById('prologue-eir')).toBeFalsy();
    expect(engine.getWorldFlag('prologue-eir_saved')).toBe(true);
    expect(getFaction(engine.worldState, 'townsfolk')).toBe(before + 4);
    expect(engine.map.getItemsAt(x, y).some((i) => i.id === 'prologue-eir-gift')).toBe(true);
  });

  it('Sigrun, freed, presses a Seiðr draught on the hero: the raid’s first look at Seiðr (sprint M4)', () => {
    const engine = newRun();
    const sigrun = villager(engine, 'prologue-sigrun');
    const { x, y } = sigrun;
    killCaptor(engine, sigrun);
    standBeside(engine, sigrun);

    step(engine, 1, 0);

    const gift = engine.map.getItemsAt(x, y).find((i) => i.id === 'prologue-sigrun-gift');
    expect(gift?.definitionId).toBe('mana_potion');
    expect(gift?.name).toBe('Minor Seiðr Potion');
    expect(engine.messages.some((m) => m.includes('“Your well runs dry fast. Drink, and aim true.”'))).toBe(true);
  });

  it('frees a villager the moment the thrall holding them dies, with no step into them (GitHub #11)', () => {
    const engine = newRun();
    const eir = villager(engine, 'prologue-eir');
    const { x, y } = eir;
    const captor = engine.map
      .getAllEntities()
      .find((e): e is Monster => e instanceof Monster && Math.max(Math.abs(e.x - x), Math.abs(e.y - y)) <= 1)!;
    const before = getFaction(engine.worldState, 'townsfolk');

    wait(engine);
    expect(engine.getWorldFlag('prologue-eir_saved')).toBeFalsy(); // her thrall lives

    DeathResolver.resolveDeath(engine, engine.player, captor);
    wait(engine);

    expect(engine.getWorldFlag('prologue-eir_saved')).toBe(true);
    expect(engine.map.getEntityById('prologue-eir')).toBeFalsy();
    expect(getFaction(engine.worldState, 'townsfolk')).toBe(before + 4);
    expect(engine.map.getItemsAt(x, y).some((i) => i.id === 'prologue-eir-gift')).toBe(true);
    expect(engine.messages.some((m) => m.includes('The thrall that held Eir is down.'))).toBe(true);
    for (const id of ['prologue-sigrun', 'prologue-brandr']) expect(engine.getWorldFlag(`${id}_saved`)).toBeFalsy();
  });

  it('the held villagers cry out with their bearings, so a hero in the dark can find them (GitHub #11)', () => {
    const engine = newRun();
    // Nothing that would strike the hero down mid-test: the villagers' own thralls stay.
    for (const e of engine.map.getAllEntities()) {
      if (e instanceof Monster && e.definitionId !== 'prologue_coven_thrall') engine.removeEntity(e);
    }

    wait(engine);
    const first = engine.messages.find((m) => m.startsWith('Screams carry through the dark'));
    expect(first).toContain('Eir by the temple steps, to the north-east');
    expect(first).toContain('Sigrun by Olaf’s store, to the north-west');
    expect(first).toContain('Brandr by the armory, to the north-east');

    for (let i = 0; i < 11; i++) wait(engine);
    // Eir is the nearest to where the hero came home.
    expect(engine.messages.some((m) => m.startsWith('To the north-east, by the temple steps, Eir cries out: “The thrall has me by the hair!'))).toBe(true);
  });

  it('bars the houses and seals the cellar while the raid lasts', () => {
    const engine = newRun();
    // Olaf's door (12, 11), from the lane below it.
    engine.map.moveEntity(engine.player, 12, 12);
    expect(step(engine, 0, -1).message).toMatch(/barred/);
    expect(engine.player.y).toBe(12);
    expect(engine.handlePlayerAction(new OpenDoorAction(engine.player, 12, 11)).message).toMatch(/barred/);
    expect(engine.map.getTile(12, 11)?.isClosedDoor).toBe(true);

    engine.map.moveEntity(engine.player, TOWN_STAIRS_DOWN.x, TOWN_STAIRS_DOWN.y);
    engine.handlePlayerAction(new ClimbStairsAction(engine.player));
    expect(engine.currentFloor).toBe(0);
  });

  it('ends at once when every villager is free and the coven slain, the matriarch taking the shard', () => {
    const engine = newRun();
    for (const e of engine.map.getAllEntities()) {
      if (!(e instanceof Monster)) continue;
      if (e.definitionId === 'prologue_coven_warlock') DeathResolver.resolveDeath(engine, engine.player, e);
      else engine.removeEntity(e);
    }
    for (const v of PROLOGUE_VILLAGERS) {
      standBeside(engine, villager(engine, v.id));
      step(engine, 1, 0);
    }
    expect(isPrologueRunning(engine.worldState, COTW_PROLOGUE)).toBe(false);
    expect(engine.messages.some((m) => m.includes('a third troll-wife, older and taller'))).toBe(true);
    for (const v of PROLOGUE_VILLAGERS) expect(engine.getWorldFlag(`${v.id}_saved`)).toBe(true);
  });

  it('stops the countdown once both troll-wives fall, and leaves the thralls’ captives to be freed (rounds 12-13)', () => {
    const engine = newRun();
    wait(engine);
    expect(getTimedEventCountdowns(engine)).toHaveLength(1);
    const coven = engine.map.getAllEntities().filter((e): e is Monster => e instanceof Monster && e.definitionId === 'prologue_coven_warlock');
    expect(coven).toHaveLength(2);
    const captors = PROLOGUE_VILLAGERS.map((v) => villager(engine, v.id));
    const holds = (e: Monster) => captors.some((v) => Math.max(Math.abs(e.x - v.x), Math.abs(e.y - v.y)) <= 1);
    for (const e of engine.map.getAllEntities()) if (e instanceof Monster && !coven.includes(e) && !holds(e)) engine.removeEntity(e);

    DeathResolver.resolveDeath(engine, engine.player, coven[0]);
    wait(engine);
    expect(getTimedEventCountdowns(engine)).toHaveLength(1);

    DeathResolver.resolveDeath(engine, engine.player, coven[1]);
    for (let i = 0; i < 90; i++) wait(engine);
    expect(engine.messages.filter((m) => m.includes('the rite is broken'))).toHaveLength(1);
    expect(getTimedEventCountdowns(engine)).toHaveLength(0);
    expect(isPrologueRunning(engine.worldState, COTW_PROLOGUE)).toBe(true);
    for (const v of PROLOGUE_VILLAGERS) expect(engine.getWorldFlag(`${v.id}_taken`)).toBe(false);

    for (const v of PROLOGUE_VILLAGERS) {
      killCaptor(engine, villager(engine, v.id));
      standBeside(engine, villager(engine, v.id));
      step(engine, 1, 0);
    }
    expect(isPrologueRunning(engine.worldState, COTW_PROLOGUE)).toBe(false);
    for (const v of PROLOGUE_VILLAGERS) expect(engine.getWorldFlag(`${v.id}_saved`)).toBe(true);
  });

  it('holds attribute milestones until the raid is over, so none breaks into it', () => {
    const engine = newRun(AT_A_MILESTONE);
    const offered: string[] = [];
    engine.onChoiceInteract = (choice) => offered.push(choice.id);
    step(engine, 0, -1);
    expect(offered).toEqual([]);

    engine.diagnostics.endPrologue();
    step(engine, 0, -1);
    expect(offered).toEqual([]); // Hallvard speaks first

    engine.handlePlayerAction(new ExecuteChoiceAction(engine.player, GATEWARD_CHOICE, 'close_his_eyes'));
    step(engine, 0, 1);
    expect(offered).toHaveLength(1);
  });

  it('opens the held milestones below ground for a hero who walks past Hallvard', () => {
    const engine = newRun(AT_A_MILESTONE);
    const offered: string[] = [];
    engine.onChoiceInteract = (choice) => offered.push(choice.id);
    engine.diagnostics.endPrologue();
    engine.map.moveEntity(engine.player, TOWN_STAIRS_DOWN.x, TOWN_STAIRS_DOWN.y);
    engine.handlePlayerAction(new ClimbStairsAction(engine.player));
    expect(engine.currentFloor).toBe(1);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (offered.length) break;
      step(engine, dx, dy);
    }
    expect(offered).toHaveLength(1);
  });

  it('stops the countdown when the raid is ended from the F2 triage menu', () => {
    const engine = newRun();
    wait(engine);
    expect(getTimedEventCountdowns(engine)).toHaveLength(1);
    engine.diagnostics.endPrologue();
    wait(engine);
    expect(getTimedEventCountdowns(engine)).toHaveLength(0);
  });

  it('gives the townsfolk out in the lanes a line for the raid instead of their trade', () => {
    const engine = newRun();
    const bjorn = engine.map.getEntityById('npc-guard') as NPC;
    standBeside(engine, bjorn);
    expect(step(engine, 1, 0).message).toMatch(/Bjorn leans on his spear/);
  });

  it('says in its objective what the countdown costs: the held go down with the coven (AI playtests 2-4)', () => {
    const raid = PROLOGUE_OBJECTIVES.find((o) => o.id === 'cotw_objective_prologue_raid');
    expect(raid?.text).toMatch(/still held when the rite ends are dragged below/);
    expect(raid?.text).toMatch(/Killing both troll-wives at the fountain stops the rite/);
  });

  it('ends when the countdown runs out: the held are taken, dawn comes, Hallvard waits', () => {
    const engine = newRun();
    const sigrun = villager(engine, 'prologue-sigrun');
    killCaptor(engine, sigrun);
    standBeside(engine, sigrun);
    step(engine, 1, 0);
    // Out of every monster's way but the thralls still holding Eir and Brandr (their deaths
    // would free them), then let the rite finish.
    const holding = (e: Monster) =>
      ['prologue-eir', 'prologue-brandr'].some((id) => {
        const v = villager(engine, id);
        return Math.max(Math.abs(e.x - v.x), Math.abs(e.y - v.y)) <= 1;
      });
    for (const e of engine.map.getAllEntities()) if (e instanceof Monster && !holding(e)) engine.removeEntity(e);
    for (let i = 0; i < 100 && isPrologueRunning(engine.worldState, COTW_PROLOGUE); i++) wait(engine);

    expect(engine.messages).toContain('At the fountain the rite is done.');
    expect(isPrologueRunning(engine.worldState, COTW_PROLOGUE)).toBe(false);
    expect(engine.getWorldFlag('prologue-sigrun_saved')).toBe(true);
    expect(engine.getWorldFlag('prologue-eir_taken')).toBe(true);
    expect(engine.getWorldFlag('prologue-brandr_taken')).toBe(true);
    // Each one taken gets a line of their own (AI playtests 2-4: the stakes, said).
    expect(engine.messages.some((m) => m.includes('They drag Eir, the temple’s acolyte, down into the dark.'))).toBe(true);
    expect(engine.messages.some((m) => m.includes('They drag Sigrun'))).toBe(false);
    expect(engine.map.lit).toBe(true);
    expect(engine.map.getEntityById('prologue-hallvard')).toBeInstanceOf(NPC);
  });

  describe('once the coven has fled, the next action frees no one (the one-action lag)', () => {
    /** As the timer's expiry leaves it: the fled flag set, the raid not yet ended. */
    const covenFlees = (engine: GameEngine) => setFlag(engine.worldState, 'cotw_prologue_coven_fled', true);
    const SAVED = 'cotw_prologue_villagers_saved';

    it('a bump into a villager whose thrall is dead ends the raid instead of freeing them', () => {
      const engine = newRun();
      const eir = villager(engine, 'prologue-eir');
      killCaptor(engine, eir);
      standBeside(engine, eir);
      covenFlees(engine);
      expect(isPrologueRunning(engine.worldState, COTW_PROLOGUE)).toBe(true);

      const before = { x: engine.player.x, y: engine.player.y };
      const result = step(engine, 1, 0);

      // The move that ends the night stops there: the hero does not step onto the emptied tile.
      expect({ x: engine.player.x, y: engine.player.y }).toEqual(before);
      expect(result.cost).toBe(0);
      expect(result.message ?? '').not.toMatch(/You free/);
      expect(engine.messages.some((m) => m.includes('You free'))).toBe(false);
      expect(getCounter(engine.worldState, SAVED)).toBe(0);
      expect(engine.getWorldFlag('prologue-eir_saved')).toBeFalsy();
      expect(engine.getWorldFlag('prologue-eir_taken')).toBe(true);
      expect(isPrologueRunning(engine.worldState, COTW_PROLOGUE)).toBe(false);
    });

    it('a thrall killed by the hero’s action does not free the villager it held', () => {
      const engine = newRun();
      const eir = villager(engine, 'prologue-eir');
      const captor = engine.map
        .getAllEntities()
        .find((e): e is Monster => e instanceof Monster && Math.max(Math.abs(e.x - eir.x), Math.abs(e.y - eir.y)) <= 1)!;
      covenFlees(engine);

      // The hero's blow lands, deterministically: the last thrall at Eir's side dies in this action.
      engine.handlePlayerAction({
        entity: engine.player,
        perform: (e: GameEngine) => {
          DeathResolver.resolveDeath(e, e.player, captor);
          return { success: true, cost: 100 };
        },
      });

      expect(captor.isAlive()).toBe(false);
      expect(engine.getWorldFlag('prologue-eir_saved')).toBeFalsy();
      expect(engine.getWorldFlag('prologue-eir_taken')).toBe(true);
      expect(getCounter(engine.worldState, SAVED)).toBe(0);
      expect(engine.messages.some((m) => m.includes('The thrall that held Eir is down.'))).toBe(false);
      expect(isPrologueRunning(engine.worldState, COTW_PROLOGUE)).toBe(false);
    });
  });

  it('strikes the hero down instead of killing them, and they wake mended', () => {
    const engine = newRun();
    engine.player.takeDamage(engine.player.hp + 100);
    expect(engine.player.isAlive()).toBe(true);
    wait(engine);

    expect(isPrologueRunning(engine.worldState, COTW_PROLOGUE)).toBe(false);
    expect(engine.getWorldFlag('cotw_prologue_struck_down')).toBe(true);
    for (const v of PROLOGUE_VILLAGERS) expect(engine.getWorldFlag(`${v.id}_taken`)).toBe(true);
    expect(engine.player.hp).toBe(engine.player.maxHp);
  });

  it('a blow held at the HP floor as the coven flees still counts as struck down', () => {
    const engine = newRun();
    setFlag(engine.worldState, 'cotw_prologue_coven_fled', true);
    engine.player.takeDamage(engine.player.hp + 100); // held at the HP floor
    wait(engine);

    expect(isPrologueRunning(engine.worldState, COTW_PROLOGUE)).toBe(false);
    expect(engine.getWorldFlag('cotw_prologue_struck_down')).toBe(true);
    expect(engine.messages.some((m) => m.includes('A blow takes you off your feet.'))).toBe(true);
    expect(engine.messages.some((m) => m.includes('The chant breaks off.'))).toBe(false);
  });

  it.each([
    { saved: PROLOGUE_VILLAGERS.length, struck: false, line: 'Every villager the thralls held is safe in the longhouse.' },
    { saved: 1, struck: false, line: `1 of the ${PROLOGUE_VILLAGERS.length} the thralls held are safe in the longhouse.` },
    { saved: 0, struck: false, line: 'None of the villagers the thralls held came home.' },
    { saved: 0, struck: true, line: 'You wake where you fell' },
  ])('dawn tallies $saved saved (struck down: $struck)', ({ saved, struck, line }) => {
    const engine = newRun();
    setFlag(engine.worldState, 'cotw_prologue_coven_fled', true);
    setCounter(engine.worldState, 'cotw_prologue_villagers_saved', saved);
    if (struck) engine.player.takeDamage(engine.player.hp + 100);
    wait(engine);

    expect(isPrologueRunning(engine.worldState, COTW_PROLOGUE)).toBe(false);
    expect(engine.messages.some((m) => m.includes(line))).toBe(true);
    if (!struck) expect(engine.messages.some((m) => m.includes('The chant breaks off.'))).toBe(true);
  });

  it('a hero held at the HP floor outside the pipeline ends the night on the next bump, freeing no one', () => {
    const engine = newRun();
    const eir = villager(engine, 'prologue-eir');
    for (const e of engine.map.getAllEntities()) {
      if (e instanceof Monster && Math.max(Math.abs(e.x - eir.x), Math.abs(e.y - eir.y)) <= 1) engine.removeEntity(e);
    }
    engine.map.moveEntity(engine.player, eir.x - 1, eir.y);
    // Damage that lands outside any action (a status tick): no post hook sees it.
    engine.player.takeDamage(engine.player.hp + 100);
    expect(engine.player.wasHeldAtHpFloor).toBe(true);
    const before = { x: engine.player.x, y: engine.player.y };

    const result = step(engine, 1, 0);

    expect(engine.getWorldFlag('prologue-eir_saved')).toBeFalsy();
    expect(engine.messages.some((m) => m.includes('You free'))).toBe(false);
    expect(engine.messages.some((m) => m.includes('A blow takes you off your feet.'))).toBe(true);
    expect(isPrologueRunning(engine.worldState, COTW_PROLOGUE)).toBe(false);
    expect({ x: engine.player.x, y: engine.player.y }).toEqual(before);
    expect(result.cost).toBe(0);
  });

  it("Hallvard dies once his last words are heard, and the cellar opens", () => {
    const engine = newRun();
    engine.player.takeDamage(engine.player.hp + 100);
    wait(engine);
    expect(engine.map.getEntityById('prologue-hallvard')).toBeTruthy();

    engine.handlePlayerAction(new ExecuteChoiceAction(engine.player, GATEWARD_CHOICE, 'close_his_eyes'));
    expect(engine.getWorldFlag(GATEWARD_HEARD_FLAG)).toBe(true);
    expect(engine.map.getEntityById('prologue-hallvard')).toBeFalsy();

    engine.map.moveEntity(engine.player, TOWN_STAIRS_DOWN.x, TOWN_STAIRS_DOWN.y);
    engine.handlePlayerAction(new ClimbStairsAction(engine.player));
    expect(engine.currentFloor).toBe(1);
  });

  it('keeps the warlocks at the fountain when they lose sight of the hero (owner, 10 Dec)', () => {
    const engine = newRun();
    const warlocks = engine.map.getAllEntities().filter((e): e is Monster => e instanceof Monster && e.definitionId === 'prologue_coven_warlock');
    expect(warlocks).toHaveLength(2);
    const posts = warlocks.map((w) => ({ x: w.x, y: w.y }));
    // Each last saw the hero a few tiles off; the hero is out of their senses at the far stairs.
    engine.map.moveEntity(engine.player, TOWN_STAIRS_DOWN.x, TOWN_STAIRS_DOWN.y);
    for (const w of warlocks) w.pursuit = { x: w.x - 4, y: w.y, searchTurns: 10 };
    for (let i = 0; i < 5; i++) wait(engine);
    expect(warlocks.map((w) => ({ x: w.x, y: w.y }))).toEqual(posts);
  });
});

describe('cotw prologue: blinking during the raid', () => {
  const inside = (x: number, y: number) => TOWN_BUILDINGS.some(({ bounds: b }) => x > b.x1 && x < b.x2 && y > b.y1 && y < b.y2);

  it('a Phase Door never sets the hero down inside a house whose door is barred', () => {
    const engine = newRun();
    const spots = new Set<string>();
    // Beside the temple and Astrid's, both within a Phase Door's 6 tiles.
    for (let i = 0; i < 200; i++) {
      engine.map.moveEntity(engine.player, 22, 30);
      expect(SpellPipeline.teleportEntity(engine, engine.player, 6)).toBe(true);
      spots.add(`${engine.player.x},${engine.player.y}`);
      expect(inside(engine.player.x, engine.player.y), `landed at ${engine.player.x},${engine.player.y}`).toBe(false);
    }
    expect(spots.size).toBeGreaterThan(10);
  });

  it('once the raid is over, a house is a landing again', () => {
    const engine = newRun();
    setFlag(engine.worldState, COTW_PROLOGUE.endFlag, true);
    let landedInside = false;
    for (let i = 0; i < 200 && !landedInside; i++) {
      engine.map.moveEntity(engine.player, 22, 30);
      SpellPipeline.teleportEntity(engine, engine.player, 6);
      landedInside = inside(engine.player.x, engine.player.y);
    }
    expect(landedInside).toBe(true);
  });
});
