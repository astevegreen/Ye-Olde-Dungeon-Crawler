import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { installDom, removeDom } from '../../../tests/setup/happyDom';
import { CommandPalette } from '../help/commandPalette';
import { GameEngine, GameMap, Player } from '../../engine';

/**
 * W2: after a palette command (or a refused one) the palette hid but its text box kept focus
 * until the browser's next focus fix-up. A key pressed in that window, such as Escape closing
 * the map behind it, had a text field as its target, so the input handler took it as typing
 * and dropped it.
 */
describe('the command palette gives focus up when it closes', () => {
  beforeEach(() => {
    installDom();
  });
  afterEach(() => removeDom());

  it('leaves no text box focused, so the next key is a game key', async () => {
    const engine = new GameEngine({ map: new GameMap(10, 10), player: new Player({ position: { x: 5, y: 5 } }) });
    const palette = new CommandPalette();

    palette.open(engine);
    await new Promise((done) => setTimeout(done, 40));
    expect(document.activeElement?.id).toBe('cmd-palette-input');

    palette.close();
    expect(document.activeElement?.tagName).not.toBe('INPUT');
  });
});
