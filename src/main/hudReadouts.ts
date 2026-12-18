import { getActiveTitle, getRenownTotal, type GameEngine } from '../engine';
import type { ResolvedBranding } from '../ui/branding';
import { statPointsBadge } from '../ui/statPointsBadge';
import { keyLabel } from '../ui/keyLabel';
import { classifyLogLine, runText, type LogRun } from '../ui/logClassifier';

/**
 * The hero's square above the map: name, depth, level with experience, renown,
 * and a badge when attribute points wait to be spent. Stats and conditions live
 * in the sidebar; there is no turn counter.
 */
export function renderHeaderInfo(engine: GameEngine, heroName: string, brand: ResolvedBranding): void {
  const p = engine.player;
  const title = getActiveTitle(engine);
  const renown = getRenownTotal(engine);
  const xpText = p.isAtLevelCap ? `${brand.xpName} at its height` : `${p.xp}/${p.xpToNextLevel} ${brand.xpName}`;
  const where = engine.currentFloor === 0 ? brand.townName : `Floor ${engine.currentFloor}`;

  const setText = (id: string, text: string) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  setText('header-name', heroName);
  setText('header-floor', where);
  setText('header-level', `Lvl ${p.level}`);
  setText('header-renown', title ? title : `Renown ${renown}`);
  const fill = document.getElementById('header-xp-fill');
  if (fill) fill.style.width = p.isAtLevelCap ? '100%' : `${Math.min(100, Math.round((p.xp / Math.max(1, p.xpToNextLevel)) * 100))}%`;

  const portrait = document.getElementById('hud-portrait');
  if (portrait) {
    portrait.title = [
      title ? `${heroName}, ${title}` : heroName,
      engine.currentFloor === 0 ? `Town: ${brand.townName}` : `Floor ${engine.currentFloor}`,
      p.isAtLevelCap ? `Level ${p.level} — ${xpText}` : `Level ${p.level} — ${xpText} to level ${p.level + 1}`,
      `Renown ${renown}`,
    ].join('\n');
  }

  renderAllocButton(p.unspentStatPoints ?? 0);
}

/** The header's "+N pts" button: shown, worded and labelled while points wait. */
function renderAllocButton(unspent: number): void {
  const alloc = document.getElementById('btn-alloc-points');
  if (!alloc) return;
  const badge = statPointsBadge(unspent);
  alloc.hidden = !badge;
  alloc.textContent = badge?.text ?? '';
  if (badge) alloc.setAttribute('aria-label', badge.label);
  else alloc.removeAttribute('aria-label');
}

const percentOf = (value: number, max: number): number =>
  max > 0 ? Math.max(0, Math.min(100, Math.round((value / max) * 100))) : 0;

/** The health and mana orbs in the bottom console: their text and fill. */
export function renderVitalOrbs(engine: GameEngine): void {
  const p = engine.player;
  const healthTextEl = document.getElementById('health-orb-text');
  const healthFillEl = document.getElementById('health-orb-fill');
  const manaTextEl = document.getElementById('mana-orb-text');
  const manaFillEl = document.getElementById('mana-orb-fill');
  if (healthTextEl) healthTextEl.textContent = `${p.hp}/${p.maxHp}`;
  if (healthFillEl) healthFillEl.style.height = `${percentOf(p.hp, p.maxHp)}%`;
  if (manaTextEl) manaTextEl.textContent = `${p.mana}/${p.maxMana}`;
  if (manaFillEl) manaFillEl.style.height = `${percentOf(p.mana, p.maxMana)}%`;
}

/**
 * The message log under the map: the last six lines as shown (a line repeated in a row, or
 * by one action, is one line with its count), and the key that opens the full history.
 */
export function renderMessageLog(
  engine: GameEngine,
  runs: () => readonly LogRun[],
  historyKey: () => string,
  criticalLines: ReadonlySet<string>
): void {
  const streamEl = document.getElementById('log-messages-stream');
  if (!streamEl) return;

  const historyKeyLabel = historyKey();

  const historyKeyEl = document.getElementById('log-history-key');
  if (historyKeyEl && historyKeyEl.textContent !== historyKeyLabel) {
    historyKeyEl.textContent = historyKeyLabel;
    historyKeyEl.style.display = historyKeyLabel ? '' : 'none';
  }

  const shown = runs().slice(-6);
  if (shown.length === 0) {
    streamEl.innerHTML = '<div class="log-line log-line-muted">Explore the dungeon.</div>';
    return;
  }

  streamEl.innerHTML = '';
  const total = shown.length;
  for (let i = 0; i < total; i++) {
    const { message: msg, count } = shown[i];
    const lineEl = document.createElement('div');
    lineEl.className = 'log-line';
    if (i === total - 1) {
      lineEl.classList.add('log-line-newest');
    } else if (i === total - 2) {
      lineEl.classList.add('log-line-recent');
    } else {
      lineEl.classList.add('log-line-muted');
    }
    const line = classifyLogLine(msg, engine.player.name, criticalLines);
    if (line.tone !== 'plain') lineEl.classList.add(`log-line-${line.tone}`, 'log-line-toned');
    lineEl.textContent = runText(line.text, count);
    streamEl.appendChild(lineEl);
  }
  streamEl.scrollTop = streamEl.scrollHeight;
}

/** The first key bound to an action as a HUD chip reads it ("▲", "⇧1"); empty when none is bound. */
export function firstKeyLabel(codes: readonly string[]): string {
  return codes[0] ? keyLabel(codes[0]) : '';
}
