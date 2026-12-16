import { describe, it, expect, vi } from 'vitest';
import { CommandPalette } from '../help/commandPalette';
import { GameEngine, GameMap, Player } from '../../engine';

/**
 * W2: after a palette command (or a refused one) the palette hid but its text box kept focus
 * until the browser's next focus fix-up. A key pressed in that window, such as Escape closing
 * the map behind it, had a text field as its target, so the input handler took it as typing
 * and dropped it. Unit tests have no DOM, so the text box is a stand-in.
 */
describe('the command palette gives focus up when it closes', () => {
  it('blurs its text box on close, so the next key is a game key', () => {
    const engine = new GameEngine({ map: new GameMap(10, 10), player: new Player({ position: { x: 5, y: 5 } }) });
    const palette = new CommandPalette();
    const box = { blur: vi.fn() };
    (palette as unknown as { inputEl: typeof box }).inputEl = box;

    palette.open(engine);
    palette.close();

    expect(box.blur).toHaveBeenCalledTimes(1);
  });
});
