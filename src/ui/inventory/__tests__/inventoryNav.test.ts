import { describe, it, expect } from 'vitest';
import { arrowStep, splitAmountAfterKey, stepFocusIndex } from '../inventoryNav';

describe('arrowStep', () => {
  it('maps the arrows to a cell or a row step and ignores other keys', () => {
    expect(arrowStep('ArrowLeft')).toBe(-1);
    expect(arrowStep('ArrowRight')).toBe(1);
    expect(arrowStep('ArrowUp')).toBe(-2);
    expect(arrowStep('ArrowDown')).toBe(2);
    expect(arrowStep('KeyE')).toBeUndefined();
  });
});

describe('stepFocusIndex', () => {
  it('moves one cell sideways and clamps to the panel', () => {
    expect(stepFocusIndex(2, 1, 7, 3)).toBe(3);
    expect(stepFocusIndex(0, -1, 7, 3)).toBe(0);
    expect(stepFocusIndex(6, 1, 7, 3)).toBe(6);
  });

  it('moves one row up or down', () => {
    expect(stepFocusIndex(1, 2, 7, 3)).toBe(4);
    expect(stepFocusIndex(4, -2, 7, 3)).toBe(1);
  });

  it('lands on the last cell when the row below is shorter, and stays put on the last row', () => {
    expect(stepFocusIndex(4, 2, 7, 3)).toBe(6);
    expect(stepFocusIndex(6, 2, 7, 3)).toBe(6);
  });

  it('stays put when stepping up from the top row', () => {
    expect(stepFocusIndex(1, -2, 7, 3)).toBe(1);
  });

  it('steps by one in a single-column list', () => {
    expect(stepFocusIndex(0, 2, 4, 1)).toBe(1);
    expect(stepFocusIndex(3, 2, 4, 1)).toBe(3);
  });
});

describe('splitAmountAfterKey', () => {
  it('steps by one and by ten within 1..max', () => {
    expect(splitAmountAfterKey('ArrowRight', 3, 9)).toBe(4);
    expect(splitAmountAfterKey('ArrowUp', 3, 9)).toBe(4);
    expect(splitAmountAfterKey('ArrowLeft', 3, 9)).toBe(2);
    expect(splitAmountAfterKey('ArrowDown', 3, 9)).toBe(2);
    expect(splitAmountAfterKey('PageUp', 3, 30)).toBe(13);
    expect(splitAmountAfterKey('PageDown', 15, 30)).toBe(5);
  });

  it('clamps at both ends', () => {
    expect(splitAmountAfterKey('ArrowLeft', 1, 9)).toBe(1);
    expect(splitAmountAfterKey('PageDown', 4, 9)).toBe(1);
    expect(splitAmountAfterKey('ArrowRight', 9, 9)).toBe(9);
    expect(splitAmountAfterKey('PageUp', 5, 9)).toBe(9);
  });

  it('leaves the amount alone for any other key', () => {
    expect(splitAmountAfterKey('KeyX', 4, 9)).toBe(4);
  });
});
