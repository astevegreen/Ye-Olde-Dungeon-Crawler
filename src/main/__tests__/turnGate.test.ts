import { describe, it, expect, vi } from 'vitest';
import { canPlayerAct, claimTurn, closeRunOverlays, createHudLookHandler, createPipelineErrorReporter, gateTurnCommand, openLookMode, playEffectBatch } from '../turnGate';
import { COMMAND_CATALOG, type CommandMetadata } from '../commandCatalog';
import type { ActionResult, VisualEffectDescriptor } from '../../engine';

describe('canPlayerAct: the gate HUD buttons and the mouse share with the keys', () => {
  const input = (over: Partial<{ enabled: boolean; isInputLocked: boolean; modals: number }> = {}) => ({
    enabled: over.enabled ?? true,
    isInputLocked: over.isInputLocked ?? false,
    modalStack: { size: over.modals ?? 0 },
  });
  const engine = (isPaused = false) => ({ isPaused });

  it('lets the hero act when nothing holds the game', () => {
    expect(canPlayerAct(engine(), input())).toBe(true);
  });

  it.each([
    ['no run is loaded', null, input()],
    ['there is no input handler', engine(), null],
    ['input is disabled', engine(), input({ enabled: false })],
    ['an effect holds input', engine(), input({ isInputLocked: true })],
    ['a dialog is open', engine(), input({ modals: 1 })],
    ['the world is paused', engine(true), input()],
  ])('refuses while %s', (_label, e, i) => {
    expect(canPlayerAct(e, i)).toBe(false);
  });

  it('refuses while Look mode or the map viewer is open, both outside the dialog stack', () => {
    expect(canPlayerAct(engine(), input(), true)).toBe(false);
    expect(canPlayerAct(engine(), input(), false)).toBe(true);
  });
});

describe('gateTurnCommand: palette commands that spend a turn pass the one gate', () => {
  it('refuses while the gate says no (paused world, Look or the map open)', () => {
    const execute = vi.fn();
    gateTurnCommand(true, execute, () => false)({});
    expect(execute).not.toHaveBeenCalled();
  });

  it('runs when the hero may act', () => {
    const execute = vi.fn();
    gateTurnCommand(true, execute, () => true)({});
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('leaves commands that spend no turn alone, gate or not', () => {
    const execute = vi.fn();
    expect(gateTurnCommand(false, execute, () => false)).toBe(execute);
  });

  it('the catalog marks exactly these commands as turn-spending', () => {
    const turns = (COMMAND_CATALOG as readonly CommandMetadata[]).filter((c) => c.spendsTurn).map((c) => c.id).sort();
    expect(turns).toEqual(
      ['cast-quick-spell-1', 'channel_rune_of_return', 'explore', 'quick-loot', 'rest', 'search', 'stairs', 'travel-stairs', 'use_companion_skill', 'wait'].sort()
    );
  });
});

describe('closeRunOverlays: a new run does not start in Look mode', () => {
  it('closes each overlay it is given and skips an absent one', () => {
    const look = { close: vi.fn() };
    const map = { close: vi.fn() };
    closeRunOverlays([look, undefined, map]);
    expect(look.close).toHaveBeenCalledTimes(1);
    expect(map.close).toHaveBeenCalledTimes(1);
  });
});

describe('openLookMode: Look from the HUD or the palette is the one thing open', () => {
  it('closes aiming and the map viewer, then opens Look', () => {
    const calls: string[] = [];
    openLookMode(
      {
        targetingOverlay: { close: () => calls.push('targeting') },
        mapOverlay: { close: () => calls.push('map') },
        inspectOverlay: { open: (e: string) => calls.push(`look:${e}`) },
      },
      'engine'
    );
    expect(calls).toEqual(['targeting', 'map', 'look:engine']);
  });

  it('ends a rest and a click-travel under way', () => {
    const calls: string[] = [];
    openLookMode(
      { targetingOverlay: { close: () => {} }, mapOverlay: { close: () => {} }, inspectOverlay: { open: () => {} } },
      'engine',
      { autoRestRunner: { cancel: () => calls.push('rest') }, navigationController: { cancel: () => calls.push('travel') } }
    );
    expect(calls).toEqual(['rest', 'travel']);
  });
});

describe('the HUD Look button: a click ends a rest or click-travel, then opens Look', () => {
  const rig = (live: boolean) => {
    const calls: string[] = [];
    const button = new EventTarget();
    const renderer = {
      targetingOverlay: { close: () => calls.push('targeting') },
      mapOverlay: { close: () => calls.push('map') },
      inspectOverlay: { open: () => calls.push('look') },
      navigationController: { cancel: () => calls.push('travel') },
      render: () => calls.push('render'),
    };
    button.addEventListener(
      'click',
      createHudLookHandler({
        engine: () => (live ? 'engine' : null),
        renderer: () => (live ? renderer : null),
        autoRestRunner: () => ({ cancel: () => calls.push('rest') }),
      })
    );
    return { button, calls };
  };

  it('cancels the rest and the travel before Look opens', () => {
    const { button, calls } = rig(true);
    button.dispatchEvent(new Event('click'));
    expect(calls).toEqual(['rest', 'travel', 'targeting', 'map', 'look', 'render']);
  });

  it('does nothing with no run on screen', () => {
    const { button, calls } = rig(false);
    button.dispatchEvent(new Event('click'));
    expect(calls).toEqual([]);
  });
});

describe('createPipelineErrorReporter: an isolated failure is shown, once', () => {
  const failed = (message?: string): ActionResult => ({ success: false, cost: 0, pipelineError: true, message });

  it('shows a failed result once, however often the HUD refreshes', () => {
    const show = vi.fn();
    const report = createPipelineErrorReporter(show);
    const result = failed('The spell fizzled in the pipeline.');

    report(result);
    report(result);

    expect(show).toHaveBeenCalledTimes(1);
    expect(show).toHaveBeenCalledWith('The spell fizzled in the pipeline.');
  });

  it('shows the next failure too, with a stock line when it has no message', () => {
    const show = vi.fn();
    const report = createPipelineErrorReporter(show);
    report(failed('first'));
    report(failed());

    expect(show).toHaveBeenLastCalledWith('An unexpected error occurred; the action could not be completed.');
    expect(show).toHaveBeenCalledTimes(2);
  });

  it('ignores a result without a pipeline error, and no result', () => {
    const show = vi.fn();
    const report = createPipelineErrorReporter(show);
    report({ success: false, cost: 0, message: 'You cannot go that way.' });
    report(null);
    report(undefined);
    expect(show).not.toHaveBeenCalled();
  });
});

describe('playEffectBatch: only tactical effects hold input (ARCHITECTURE.md §4)', () => {
  const tactical = { type: 'projectile' } as unknown as VisualEffectDescriptor;
  const ambient = { type: 'projectile', priority: 'ambient' } as unknown as VisualEffectDescriptor;

  it('holds input while a batch with a tactical effect plays, and lets go after', async () => {
    const release = vi.fn();
    const hold = vi.fn(() => release);
    let heldDuringPlay = false;
    await playEffectBatch([ambient, tactical], async () => {
      heldDuringPlay = hold.mock.calls.length === 1 && release.mock.calls.length === 0;
    }, hold);

    expect(heldDuringPlay).toBe(true);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('lets go even when playback throws', async () => {
    const release = vi.fn();
    await expect(playEffectBatch([tactical], async () => { throw new Error('fx fell over'); }, () => release)).rejects.toThrow('fx fell over');
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('plays an ambient-only batch without holding input', async () => {
    const hold = vi.fn(() => () => {});
    const play = vi.fn(async () => {});
    await playEffectBatch([ambient], play, hold);
    expect(play).toHaveBeenCalledWith([ambient]);
    expect(hold).not.toHaveBeenCalled();
  });

  it('does nothing for an empty batch', async () => {
    const play = vi.fn(async () => {});
    await playEffectBatch([], play, () => () => {});
    expect(play).not.toHaveBeenCalled();
  });
});

describe('claimTurn: a HUD button takes the turn as a key does', () => {
  const motion = (resting: boolean) => ({
    autoRestRunner: { active: resting, cancel: vi.fn() },
    navigationController: { cancel: vi.fn() },
    autoExplorer: { stop: vi.fn() },
  });

  it('ends a rest and does no more', () => {
    const m = motion(true);
    expect(claimTurn(m)).toBe(false);
    expect(m.autoRestRunner.cancel).toHaveBeenCalled();
  });

  it('ends a walk and auto-explore, then acts', () => {
    const m = motion(false);
    expect(claimTurn(m)).toBe(true);
    expect(m.navigationController.cancel).toHaveBeenCalled();
    expect(m.autoExplorer.stop).toHaveBeenCalled();
    expect(claimTurn(null)).toBe(true);
  });
});
