import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { ProfileManager, MemoryStorage } from '../../engine';
import { cotwManifest } from '../../content/cotw';
import { TitleScreen } from '../title-screen';
import { installDom, removeDom } from '../../../tests/setup/happyDom';

/** A hidden name box or first-stat select must not keep focus: the game's first keys would be typed into it. */
describe('TitleScreen.hide', () => {
  afterEach(() => removeDom());

  it.each(['new-hero-name', 'first-stat-select'])('takes focus off #%s', (id) => {
    const doc = installDom();
    const html = readFileSync('index.html', 'utf8');
    doc.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('<script type="module"'));
    const screen = new TitleScreen({
      profileManager: new ProfileManager(new MemoryStorage(), cotwManifest),
      onResume: () => {},
      onImport: () => {},
      onNewCharacter: () => {},
    });
    screen.show();
    const field = doc.getElementById(id) as HTMLElement;
    field.focus();
    expect(doc.activeElement).toBe(field);
    screen.hide();
    expect(doc.activeElement).not.toBe(field);
  });
});
