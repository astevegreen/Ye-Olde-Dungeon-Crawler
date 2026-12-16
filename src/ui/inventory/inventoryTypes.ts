import type { Container, Item } from '../../engine';

/** A keyboard panel. The inspector is the fourth stop of Tab but holds no items. */
export type ItemPanel = 'paperdoll' | 'backpack' | 'ground';
/** Where an item shown in the inventory lives. */
export type ItemSource = 'paperdoll' | 'backpack' | 'ground' | 'container' | 'companion';

export interface ContainerNavEntry {
  container: Container;
  source: 'backpack' | 'ground' | 'paperdoll';
  title: string;
}

export interface MenuOption {
  label: string;
  run(): void;
}

export interface ContextMenuState {
  item: Item;
  source: ItemSource;
  options: MenuOption[];
  /** Viewport position the menu opens at. */
  x: number;
  y: number;
}

export interface SplitState {
  item: Item;
  maxQuantity: number;
  amount: number;
  /** 'drop' asks how many of the stack to drop (all of it allowed); 'split' how many to take off. */
  mode?: 'split' | 'drop';
  /** A drop that must leave one behind: only part of a stack outside the pack can be dropped. */
  leaveOne?: boolean;
}

export interface DragState {
  item: Item;
  source: ItemSource;
  slotId?: string;
}
