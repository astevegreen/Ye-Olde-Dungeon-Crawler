import { EncumbranceLevel, PotionItem, ScrollItem, WandItem, getEncumbranceLevel, type GameEngine, type Item, type Position } from '../engine';

/**
 * Auto-pickup by kind of item (tracker 2.5, Q2 "C"): the hero picks up what they step onto
 * when its kind is ticked in the settings. Coins are always picked up. `main.ts` dispatches
 * each pick-up (`AutoPickup`) through the command bus on entering a tile, as it does for coins.
 */
export type AutoPickupGroup = 'potions' | 'scrolls' | 'wands' | 'jewelry' | 'weapons' | 'armor';

type AutoPickupGroups = Readonly<Record<AutoPickupGroup, boolean>>;

export const AUTO_PICKUP_GROUPS: ReadonlyArray<{ id: AutoPickupGroup; label: string }> = [
  { id: 'potions', label: 'Potions' },
  { id: 'scrolls', label: 'Scrolls' },
  { id: 'wands', label: 'Wands' },
  { id: 'jewelry', label: 'Rings and amulets' },
  { id: 'weapons', label: 'Weapons' },
  { id: 'armor', label: 'Armor' },
];

/** Light and always worth carrying: the consumables. Gear is the hero's choice. */
export const DEFAULT_AUTO_PICKUP: Readonly<Record<AutoPickupGroup, boolean>> = {
  potions: true,
  scrolls: true,
  wands: true,
  jewelry: false,
  weapons: false,
  armor: false,
};

const ARMOR_CATEGORIES = new Set(['armor', 'shield', 'helmet', 'boots', 'gauntlets', 'bracers', 'cloak']);

/** The settings group an item falls in; null for what auto-pickup never takes (quest items, containers). */
export function autoPickupGroupOf(item: Item): AutoPickupGroup | null {
  if (item instanceof PotionItem) return 'potions';
  if (item instanceof ScrollItem) return 'scrolls';
  if (item instanceof WandItem) return 'wands';
  if (item.category === 'ring' || item.category === 'amulet') return 'jewelry';
  if (item.category === 'weapon') return 'weapons';
  if (ARMOR_CATEGORIES.has(item.category)) return 'armor';
  return null;
}

/** Whether the belt or the pack has room for an item. */
export function heroHasRoomFor(engine: GameEngine, item: Item): boolean {
  const inventory = engine.player.inventory;
  return Boolean(inventory.belt?.canContain(item).allowed) || inventory.primaryPack.canContain(item).allowed;
}

const BURDEN = [EncumbranceLevel.Unencumbered, EncumbranceLevel.Burdened, EncumbranceLevel.Overburdened, EncumbranceLevel.Immobilized];

/** Whether an item's weight would slow the hero more than their pack does now (Burdened and up). */
function wouldSlowHero(engine: GameEngine, item: Item): boolean {
  const { inventory, carryStrength } = engine.player;
  const carried = inventory.totalWeight();
  const burden = (grams: number) => BURDEN.indexOf(getEncumbranceLevel(grams, carryStrength));
  return burden(carried + item.totalWeight()) > burden(carried);
}

/** Whether the settings have auto-pickup take an item, were it light enough. */
function autoPickupWants(engine: GameEngine, groups: AutoPickupGroups, item: Item): boolean {
  const group = autoPickupGroupOf(item);
  return group !== null && groups[group] && !item.junk && heroHasRoomFor(engine, item);
}

/**
 * Whether auto-pickup takes an item the hero steps onto: coins always; any other whose group is
 * on, unless it is marked junk, neither the belt nor the pack has room for it, or its weight
 * would slow the hero: that is the hero's own choice to make.
 */
export function autoPickupTakes(engine: GameEngine, groups: AutoPickupGroups, item: Item): boolean {
  return item.category === 'currency' || (autoPickupWants(engine, groups, item) && !wouldSlowHero(engine, item));
}

/**
 * Picks up on entering a tile, and only then, so what the hero drops stays dropped; stepping back
 * on it later leaves it there too.
 */
export class AutoPickup {
  /** The hero's tile at the last look, and what lay on it. */
  private stoodAt: (Position & { floor: number }) | null = null;
  private lying = new Set<string>();
  private carried = 0;
  /** Items the hero put down since the run was launched or loaded, by id. */
  private readonly dropped = new Set<string>();
  /** Items left for their weight, each told once. */
  private readonly toldHeavy = new Set<string>();

  constructor(
    private readonly groups: () => AutoPickupGroups,
    private readonly take: (engine: GameEngine, item: Item) => void
  ) {}

  /** A run is on screen: the hero stands where they are, with nothing to pick up there. */
  public reset(engine: GameEngine): void {
    this.dropped.clear();
    this.toldHeavy.clear();
    this.settle(engine);
  }

  /** After every action: notes what was dropped, and on a tile just entered picks up what the settings say. */
  public look(engine: GameEngine): void {
    const { player, map, currentFloor } = engine;
    const last = this.stoodAt;
    // New where the hero last stood, with a lighter pack: their own drop, not a gift the pack had no
    // room for. Looked for there first, since a drop by mouse in the inventory is no action of its own.
    if (last && player.inventory.totalWeight() < this.carried) {
      const there = last.floor === currentFloor ? map : engine.getFloorMap(last.floor);
      for (const item of there?.getItemsAt(last.x, last.y) ?? []) if (!this.lying.has(item.id)) this.dropped.add(item.id);
    }
    if (last?.floor !== currentFloor || last.x !== player.x || last.y !== player.y) this.enter(engine);
    this.settle(engine);
  }

  private enter(engine: GameEngine): void {
    // One at a time: each one taken adds to the weight the next is judged by.
    for (const item of [...engine.map.getItemsAt(engine.player.x, engine.player.y)]) {
      if (this.dropped.has(item.id)) continue;
      if (autoPickupTakes(engine, this.groups(), item)) this.take(engine, item);
      else if (autoPickupWants(engine, this.groups(), item) && !this.toldHeavy.has(item.id)) {
        this.toldHeavy.add(item.id);
        engine.log(`You leave the ${item.displayName}: its weight would slow you down.`);
      }
    }
  }

  private settle(engine: GameEngine): void {
    const { player, map, currentFloor } = engine;
    this.stoodAt = { x: player.x, y: player.y, floor: currentFloor };
    this.carried = player.inventory.totalWeight();
    this.lying = new Set(map.getItemsAt(player.x, player.y).map((item) => item.id));
  }
}
