import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { ProfileManager, MemoryStorage, createSavePackage } from '../../engine';
import { cotwManifest } from '../../content/cotw';
import { TitleScreen } from '../title-screen';
import { saveEnvelope } from './saveEnvelope';
import { installDom, removeDom } from '../../../tests/setup/happyDom';

/**
 * A save file chosen on the title screen is imported once, and a save from another game asks
 * once: the screen used to hand the file to the game's import callback as well, which
 * validated, asked and imported it a second time.
 */

function bodyOfIndexHtml(): string {
  const html = readFileSync('index.html', 'utf8');
  const start = html.indexOf('<body>') + '<body>'.length;
  return html.slice(start, html.indexOf('<script type="module"'));
}

describe('importing a save file on the title screen', () => {
  let doc: Document;
  let importHero: ReturnType<typeof vi.spyOn>;
  let screen: TitleScreen;

  const status = (): string => doc.getElementById('title-status')?.textContent?.trim() ?? '';

  /** Chooses a file in the Browse input and waits for it to be read. */
  async function chooseFile(content: string): Promise<void> {
    const win = doc.defaultView as unknown as { File: typeof File; FileReader: typeof FileReader };
    vi.stubGlobal('FileReader', win.FileReader);
    const input = doc.getElementById('import-file-input') as HTMLInputElement;
    const file = new win.File([content], 'hero.cotw');
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(doc.getElementById('manifest-mismatch-modal') !== null || importHero.mock.calls.length > 0).toBe(true));
  }

  beforeEach(() => {
    doc = installDom();
    doc.body.innerHTML = bodyOfIndexHtml();
    const profileManager = new ProfileManager(new MemoryStorage(), cotwManifest);
    importHero = vi.spyOn(profileManager, 'importHero').mockReturnValue({ id: 'h1', name: 'Sven' } as never);
    screen = new TitleScreen({ profileManager, onResume: () => {}, onNewCharacter: () => {} });
    screen.show();
  });
  afterEach(() => {
    removeDom();
  });

  it('imports a save from this game once', async () => {
    await chooseFile(createSavePackage(saveEnvelope(cotwManifest.id)));
    expect(importHero).toHaveBeenCalledTimes(1);
    expect(status()).toBe('Restored character Sven successfully!');
  });

  it('asks once about a save from another game, and imports it once', async () => {
    await chooseFile(createSavePackage(saveEnvelope('other')));
    expect(importHero).not.toHaveBeenCalled();
    (doc.getElementById('btn-mismatch-import') as HTMLElement).click();
    expect(importHero).toHaveBeenCalledTimes(1);
    expect(doc.getElementById('manifest-mismatch-modal')?.style.display).toBe('none');
    expect(status()).toBe('Restored character Sven successfully!');
  });
});
