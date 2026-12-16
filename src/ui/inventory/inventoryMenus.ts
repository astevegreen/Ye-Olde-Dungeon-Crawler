import { Container, type EquipmentSlot, type GameEngine, type Item, PotionItem, ScrollItem, WandItem } from '../../engine';
import type { ItemInspector } from './itemInspector';
import type { ContainerNavEntry, MenuOption } from './inventoryTypes';

type Command = Parameters<GameEngine['commandBus']['dispatch']>[0];

/** What the context-menu builders need from the controller; its state is read when asked, so a menu always sees the present. */
export interface MenuHost {
  engine(): GameEngine | undefined;
  readonly inspector: ItemInspector;
  activeContainer(): Container | null;
  column3Source(): 'companion' | 'container' | 'ground';
  slotsFor(item: Item): string[];
  dispatch(cmd: Command): unknown;
  zapWand(wand: WandItem): void;
  takeFromColumn3(item: Item): void;
  pushContainer(container: Container, source: ContainerNavEntry['source']): void;
  openSplitDialog(item: Item): void;
  openDropDialog(item: Item): void;
}

/** A worn item's menu. The worn pack never comes off, so it offers neither Unequip nor Drop. */
export function slotOptions(host: MenuHost, item: Item, slotId: string): MenuOption[] {
  const { inspector } = host;
  const inspect: MenuOption = { label: 'Inspect', run: () => { inspector.setFocus('paperdoll'); inspector.select(item, 'paperdoll', slotId); } };
  if (item === host.engine()?.player.inventory.primaryPack) return [inspect];
  return [
    { label: 'Unequip', run: () => { host.dispatch({ type: 'unequip_item', payload: { slot: slotId as EquipmentSlot } }); inspector.clearSelection(); } },
    inspect,
    { label: 'Drop', run: () => { host.dispatch({ type: 'drop_item', payload: { item, source: 'paperdoll', slot: slotId as EquipmentSlot } }); inspector.clearSelection(); } },
  ];
}

/** The one verb a carried item has: open, drink, read, zap or equip; none when it cannot be used. */
function useOption(host: MenuHost, item: Item, done: () => void): MenuOption | null {
  const act = (label: string, cmd: Command): MenuOption => ({ label, run: () => { host.dispatch(cmd); done(); } });
  if (item instanceof Container) return { label: 'Open', run: () => host.pushContainer(item, 'backpack') };
  if (item instanceof PotionItem) return act('Drink', { type: 'drink_potion', payload: { itemId: item.id } });
  if (item instanceof ScrollItem) return act('Read', { type: 'read_scroll', payload: { itemId: item.id } });
  if (item instanceof WandItem) return { label: 'Zap', run: () => { host.zapWand(item); done(); } };
  if (host.slotsFor(item).length > 0) return { label: 'Equip', run: () => { host.dispatch(host.inspector.equipCommand(item, host.engine())); done(); } };
  return null;
}

export function packOptions(host: MenuHost, item: Item): MenuOption[] {
  const options: MenuOption[] = [];
  const done = () => host.inspector.clearSelection();
  const use = useOption(host, item, done);
  if (use) options.push(use);
  if (item.quantity > 1) options.push({ label: 'Split stack…', run: () => host.openSplitDialog(item) });
  if (host.engine()?.companion) {
    options.push({ label: 'Give to companion', run: () => { host.dispatch({ type: 'transfer_to_companion', payload: { itemId: item.id } }); done(); } });
  }
  const container = host.activeContainer();
  if (container) {
    options.push({ label: 'Put in container', run: () => { host.dispatch({ type: 'store_container', payload: { container, item } }); done(); } });
  }
  options.push({ label: item.junk ? 'Not junk' : 'Mark as junk', run: () => { host.dispatch({ type: 'mark_junk', payload: { itemId: item.id } }); done(); } });
  options.push({
    label: 'Drop',
    run: () => {
      if (item.quantity > 1) {
        host.openDropDialog(item);
        return;
      }
      host.dispatch({ type: 'drop_item', payload: { item, source: 'pack' } });
      done();
    },
  });
  options.push({ label: 'Inspect', run: () => { host.inspector.setFocus('backpack'); host.inspector.select(item, 'backpack', undefined, container); } });
  return options;
}

export function column3Options(host: MenuHost, item: Item): MenuOption[] {
  const source = host.column3Source();
  const options: MenuOption[] = [];
  if (source === 'companion') {
    options.push({ label: 'Take back', run: () => host.takeFromColumn3(item) });
  } else {
    if (item instanceof Container) options.push({ label: 'Open', run: () => host.pushContainer(item, 'ground') });
    options.push({
      label: source === 'container' ? 'Take' : 'Pick up',
      run: () => {
        const open = host.activeContainer();
        if (source === 'container' && open) host.dispatch({ type: 'loot_container', payload: { container: open, item } });
        else host.dispatch({ type: 'pickup_item', payload: { itemId: item.id } });
        host.inspector.clearSelection();
      },
    });
  }
  options.push({
    label: 'Inspect',
    run: () => {
      host.inspector.setFocus('ground');
      host.inspector.select(item, source, undefined, host.activeContainer());
    },
  });
  return options;
}
