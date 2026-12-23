import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { EncumbranceLevel, GameEngine, GameMap, Item, NPC, Player, TILES, getEncumbranceLevel, getMaxCarryWeight } from '../../engine';
import { cotwManifest } from '../../content/cotw';
import { resolveThemeTokens } from '../../rendering/theme';
import { lookCardHtml } from '../../rendering/inspect-overlay';
import { TileInspector } from '../../engine';
import { CharacterTab } from '../characterMenu/characterTab';
import { ControlsPrimer } from '../controlsPrimer';
import { ContextHelp } from '../help/contextHelp';
import { InventoryTab } from '../inventory/inventoryTab';
import { servicePanelFor } from '../shop/shopPanels';
import type { GameState } from '../characterMenu/gameState';
import { fillFirstStatRow } from '../firstStatRow';
import { formatGroundStatus } from '../sidebar/sidebarModel';
import { carryLimitsText, coinRates, formatPlayerLoad } from '../units';
import { installDom, removeDom } from '../../../tests/setup/happyDom';

// What the screens say (AI playtest rounds 7-10).

describe('the controls note and auto-explore', () => {
  beforeEach(() => {
    installDom();
  });
  afterEach(() => removeDom());

  const render = (keyFor: (action: string) => string | undefined): string => {
    new ControlsPrimer({ keyFor, spellNames: () => [], manaName: () => 'Mana', onOpenControls: () => {}, onHideForGood: () => {}, onClose: () => {} }).open();
    return document.getElementById('controls-primer')!.innerHTML;
  };

  it('names auto-explore with the key the player bound to it', () => {
    expect(render((a) => (a === 'explore' ? 'F9' : undefined))).toContain('<span class="ui-key">F9</span> explores');
  });

  it('says nothing of it when no key is bound', () => {
    expect(render(() => undefined)).not.toContain('explores');
  });
});

describe('the first spell stat', () => {
  afterEach(() => removeDom());

  it('says what the chosen stat does, in the pack’s words, and follows the choice', () => {
    const doc = installDom();
    doc.body.innerHTML = '<div id="row" hidden><select id="select"></select></div>';
    const row = doc.getElementById('row') as HTMLElement;
    const select = doc.getElementById('select') as HTMLSelectElement;
    const config = cotwManifest.magic!.grimoires!;
    fillFirstStatRow(row, select, config);
    fillFirstStatRow(row, select, config); // a refill adds no second line
    const lines = row.querySelectorAll('.first-stat-help');
    expect(lines).toHaveLength(1);
    for (const stat of config.stats) {
      select.value = stat.id;
      select.dispatchEvent(new (doc.defaultView as unknown as typeof globalThis).Event('change'));
      expect(lines[0].textContent).toBe(stat.firstSpellHelp);
      // Steps and grimoires mean nothing yet at hero creation.
      expect(lines[0].textContent).not.toMatch(/step|grimoire/);
    }
  });

  it('says what the points do on the creation screen', () => {
    expect(readFileSync('index.html', 'utf8')).toContain('Points raise the attributes below; levels give more.');
  });
});

describe('the carry limit', () => {
  const heroCarrying = (grams: number, strength: number): Player => {
    const hero = new Player({ id: 'hero', name: 'Hero', position: { x: 0, y: 0 } });
    hero.strength = strength;
    // Whatever a new hero already carries comes off the rock.
    const rest = grams - hero.inventory.totalWeight();
    expect(rest).toBeGreaterThanOrEqual(0);
    hero.inventory.paperdoll.equip(new Item({ id: 'rock', name: 'Rock', category: 'helmet', slot: 'head', weight: rest, bulk: 1 }), 'head');
    return hero;
  };
  const kg = (text: string): number => Math.round(Number(text) * 1000);

  // Every Strength a hero can have, a gram either side of each line.
  it('shows a load over a shown limit exactly when the engine slows the hero for it', () => {
    for (let strength = 3; strength <= 40; strength++) {
      const max = getMaxCarryWeight(strength);
      const [slows, heavier] = carryLimitsText(max).match(/[\d.]+/g)!.slice(0, 2).map(kg);
      for (const [limit, level] of [[slows, EncumbranceLevel.Unencumbered], [heavier, EncumbranceLevel.Burdened]] as const) {
        for (const grams of [limit - 1, limit, limit + 1]) {
          const hero = heroCarrying(grams, strength);
          const shown = kg(formatPlayerLoad(hero).split(' ')[0]);
          expect(shown).toBe(grams);
          expect(getEncumbranceLevel(grams, strength) === level, `${grams} g at ${strength}`).toBe(grams <= limit);
        }
      }
    }
  });
});

describe('money', () => {
  it('relates CP to each coin in the purse', () => {
    expect(coinRates()).toBe('1 gold coin = 100 CP, 1 silver coin = 10 CP, 1 copper coin = 1 CP');
  });
});

describe('a shop’s door under Look and underfoot', () => {
  const town = (x: number, y: number, tile: typeof TILES.DOOR_CLOSED): GameEngine => {
    const engine = new GameEngine({
      map: new GameMap(60, 40),
      player: new Player({ id: 'hero', name: 'Hero', position: { x, y } }),
      manifest: cotwManifest,
    });
    engine.currentFloor = 0;
    engine.map.setTile(x, y, tile);
    engine.updateFov();
    return engine;
  };
  const shop = cotwManifest.town!.buildings.find((b) => b.buildingType === 'shop')!;

  it('names the shop on the Look card, as the hover label does', () => {
    const engine = town(shop.door.x, shop.door.y, TILES.DOOR_CLOSED);
    const html = lookCardHtml(engine, TileInspector.inspectTile(engine, shop.door.x, shop.door.y));
    expect(html).toContain(`<b>${shop.name}</b>`);
    expect(html).not.toContain(TILES.DOOR_CLOSED.name);
  });

  it('names the shop on the ground-status line, once', () => {
    const status = formatGroundStatus(town(shop.door.x, shop.door.y, TILES.DOOR_CLOSED), shop.door.x, shop.door.y);
    expect(status.promptText).toBe(`${shop.name} — Bump or press [C] to open`);
    expect(status.standingText).toBe('');
  });

  it('names the shop at its open door too', () => {
    const status = formatGroundStatus(town(shop.door.x, shop.door.y, TILES.DOOR_OPEN), shop.door.x, shop.door.y);
    expect(status.promptText).toBe(`${shop.name} — Press [C] to close`);
  });

  it('leaves any other door as it was', () => {
    const engine = town(2, 2, TILES.DOOR_CLOSED);
    expect(formatGroundStatus(engine, 2, 2).promptText).toBe('Closed Door — Bump or press [C] to open');
    expect(lookCardHtml(engine, TileInspector.inspectTile(engine, 2, 2))).toContain(TILES.DOOR_CLOSED.name);
  });
});

describe('the message log', () => {
  type Rgb = [number, number, number];
  const hex = (h: string): Rgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
  const mix = (a: Rgb, share: number, b: Rgb): Rgb => a.map((v, i) => v * share + b[i] * (1 - share)) as Rgb;
  const luminance = (c: Rgb): number => {
    const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: Rgb, b: Rgb): number => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);

  const css = readFileSync('src/ui/styles/layout.css', 'utf8');
  const rule = (selector: string): string => css.match(new RegExp(`\\n${selector.replaceAll('.', '\\.')} \\{([^}]*)\\}`))![1];
  const theme = resolveThemeTokens(cotwManifest.theme) as unknown as Record<string, string>;
  const token = (name: string): Rgb => hex(theme[name.replace(/-(\w)/g, (_, c: string) => c.toUpperCase())]);

  it('keeps every older line at 4.5:1 or better, toned or not', () => {
    const background = token('surface0');
    const older = token(rule('.log-line-muted').match(/var\(--ui-([\w-]+)\)/)![1]);
    expect(contrast(older, background)).toBeGreaterThanOrEqual(4.5);
    const toned = rule('.log-line-muted.log-line-toned');
    expect(toned).not.toContain('opacity');
    const share = Number(toned.match(/var\(--log-tone\) (\d+)%/)![1]) / 100;
    for (const [selector, name] of [['highlight', 'gold'], ['danger', 'health'], ['heal', 'good'], ['arcane', 'info']]) {
      expect(rule(`.log-line-${selector}`)).toContain(`--log-tone: var(--ui-${name})`);
      expect(contrast(mix(token(name), share, older), background), selector).toBeGreaterThanOrEqual(4.5);
    }
    // The two mixed tones: a blow that lands, and a critical one.
    for (const tone of [mix(token('accent'), 0.55, token('text')), mix(token('accent'), 0.8, token('bad'))]) {
      expect(contrast(mix(tone, share, older), background)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('where the screens say it', () => {
  afterEach(() => removeDom());

  it('puts the coin rates on the shop and inventory help cards', () => {
    for (const card of ['shop', 'inventory'] as const) {
      expect(new ContextHelp().getHelpContent(card, cotwManifest).bullets.map((b) => b.label)).toContain(coinRates());
    }
  });

  it('puts the carry lines, to the gram, on the Character tab', () => {
    installDom().body.innerHTML = '<div id="app"></div>';
    const engine = new GameEngine({ map: new GameMap(10, 10), player: new Player({ position: { x: 5, y: 5 } }), manifest: cotwManifest });
    engine.player.strength = 11;
    const tab = new CharacterTab();
    const container = document.createElement('div');
    tab.mount(container);
    tab.onActivate({
      engine,
      worldState: engine.worldState,
      player: engine.player,
      map: engine.map,
      currentFloor: engine.currentFloor,
      turnCount: engine.turnCount,
      manifest: engine.manifest,
      pacts: engine.pacts,
    });
    const limit = getMaxCarryWeight(engine.player.carryStrength);
    expect(container.textContent).toContain(carryLimitsText(limit));
  });
});

describe('the coin rates beside the coins', () => {
  afterEach(() => removeDom());

  const hero = (): GameEngine =>
    new GameEngine({ map: new GameMap(10, 10), player: new Player({ position: { x: 5, y: 5 } }), manifest: cotwManifest });

  it('sit under Money on the Inventory tab', () => {
    const el = installDom().createElement('div');
    const engine = hero();
    const tab = new InventoryTab();
    tab.mount(el);
    tab.onActivate({ engine, worldState: engine.worldState, player: engine.player, map: engine.map } as unknown as GameState);
    expect(el.querySelector('.inv-coin-rates')?.textContent).toBe(coinRates());
  });

  it('sit on the banker’s coin list', () => {
    const banker = cotwManifest.town!.npcs!.find((n) => n.role === 'banker')!;
    expect(servicePanelFor(hero(), new NPC(banker))!.facts).toContain(`${coinRates()}.`);
  });
});
