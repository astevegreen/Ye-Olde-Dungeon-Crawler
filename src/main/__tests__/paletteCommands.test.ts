import { describe, it, expect, vi } from 'vitest';
import { COMMAND_CATALOG, type CommandId } from '../commandCatalog';
import { paletteCommands } from '../paletteCommands';

const executors = (): Record<CommandId, (e: string) => void> =>
  Object.fromEntries(COMMAND_CATALOG.map((c) => [c.id, vi.fn()])) as unknown as Record<CommandId, (e: string) => void>;

describe('paletteCommands: the catalog as the palette registers it', () => {
  it('has one entry for each catalog command, with the pack\'s mana name filled in', () => {
    const cmds = paletteCommands({ branding: { manaName: 'Spirit' } } as never, executors(), () => [], () => true);
    expect(cmds.map((c) => c.id)).toEqual(COMMAND_CATALOG.map((c) => c.id));
    expect(cmds.every((c) => !c.title.includes('{mana}'))).toBe(true);
  });

  it('reads a chip from the keys bound now, then the hard-wired key', () => {
    let wait = ['KeyZ'];
    const bound: Record<string, string[]> = { stairs: ['Shift+KeyS'] };
    const cmds = paletteCommands(undefined, executors(), (action) => (action === 'wait' ? wait : (bound[action] ?? [])), () => true);
    const chip = (id: string) => cmds.find((c) => c.id === id)!.shortcut();
    expect(chip('wait')).toBe('Z');
    wait = ['ArrowUp'];
    expect(chip('wait')).toBe('▲');
    expect(chip('stairs')).toBe('Shift+S / >');
    expect(chip('help')).toBe('F1 / /');
    expect(chip('sort-pack')).toBe('');
  });

  it('runs a turn-spending command only when the gate allows, and others always', () => {
    const ex = executors();
    let allowed = false;
    const cmds = paletteCommands(undefined, ex, () => [], () => allowed);
    cmds.find((c) => c.id === 'wait')!.execute('eng');
    cmds.find((c) => c.id === 'inventory')!.execute('eng');
    expect(ex.wait).not.toHaveBeenCalled();
    expect(ex.inventory).toHaveBeenCalledWith('eng');
    allowed = true;
    cmds.find((c) => c.id === 'wait')!.execute('eng');
    expect(ex.wait).toHaveBeenCalledWith('eng');
  });
});
