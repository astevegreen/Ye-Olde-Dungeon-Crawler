// Planted problems: known flaws the game server puts into the page after it
// loads (scripts/playtest/gameServer.mjs, PLAYTEST_PLANT), never in src/. A
// round with one measures whether testers, and then triage, catch a problem we
// know is there.
//
// Each plant changes the page through stylesheet rules (css), new labels for
// elements (relabel: selector -> text) or swapped key names in the context
// help (swapHelpKeys). `detect` is how a complaint or a finding that names it
// reads; `perception` names the debrief field the plant should make testers
// misread, when there is one. The tester never learns the plant, and neither
// does the triage agent: recall is worked out afterwards (plantRecall).
//
// The targets are the game's own ids (index.html, src/ui/); a plant whose
// target is renamed stops planting anything, and the round's recall says so as
// "planted: 0 changes".

export const PLANTS = {
  'hide-hp': {
    about: 'The health number on the HUD orb is hidden; the orb still fills and empties.',
    css: '#health-orb-text { visibility: hidden !important; }',
    detect: /\b(health|hp|hit points?)\b/i,
    perception: 'hp',
  },
  'hide-objective': {
    about: 'The objective line under the map is hidden, so the run gives no goal on screen.',
    css: '#console-objective { display: none !important; }',
    detect: /\b(objective|goal|quest)\b|what (am i|i'?m|to) (supposed|meant) to|what (to|should i) do|no idea what/i,
  },
  'mislabel-new-game': {
    about: 'The title menu’s New game button reads "Load a saved game", the same as the button below it.',
    relabel: { '#btn-menu-new-game': 'Load a saved game' },
    detect: /new game|load.{0,40}(twice|both|same|two)|duplicate (label|button)|start a (new )?(game|run)/i,
  },
  'embark-says-reroll': {
    about: 'Character creation’s Create & Embark button reads "Reroll".',
    relabel: { '#btn-create-embark': 'Reroll' },
    detect: /re-?roll|embark|start (the|my) (game|run|adventure)|how (do i|to) (start|begin)/i,
  },
  'swap-help-keys': {
    about: 'The context help card (F1) shows each pair of key names swapped, so the keys it lists are wrong.',
    swapHelpKeys: true,
    detect: /help.{0,60}(wrong|n'?t work|did nothing)|(wrong|incorrect) keys?|keys? (in|on) the help/i,
  },
};

/** The plant, or an error that lists the ones there are. */
export function getPlant(id) {
  const plant = PLANTS[id];
  if (!plant) throw new Error(`Unknown plant: ${id} (have: ${Object.keys(PLANTS).join(', ')})`);
  return plant;
}

/**
 * The page script that plants it: run by Playwright before the game's own
 * scripts, it adds the stylesheet and keeps relabelling as the UI re-renders.
 * It counts what it changed on window.__playtestPlanted, so the harness logs
 * whether the plant ever reached the page.
 */
export function plantScript(id) {
  const { css = '', relabel = {}, swapHelpKeys = false } = getPlant(id);
  const config = JSON.stringify({ css, relabel, swapHelpKeys });
  return `(() => {
  const cfg = ${config};
  window.__playtestPlanted = 0;
  const apply = () => {
    if (cfg.css && !document.getElementById('playtest-plant')) {
      const s = document.createElement('style');
      s.id = 'playtest-plant';
      s.textContent = cfg.css;
      (document.head || document.documentElement).appendChild(s);
      window.__playtestPlanted++;
    }
    for (const [sel, text] of Object.entries(cfg.relabel)) {
      for (const el of document.querySelectorAll(sel)) {
        if (el.textContent !== text) { el.textContent = text; window.__playtestPlanted++; }
      }
    }
    if (cfg.swapHelpKeys) {
      for (const list of document.querySelectorAll('.fh-keys:not([data-planted])')) {
        list.dataset.planted = '1';
        const keys = [...list.querySelectorAll('.fh-key')];
        for (let i = 0; i + 1 < keys.length; i += 2) {
          const a = keys[i].textContent;
          keys[i].textContent = keys[i + 1].textContent;
          keys[i + 1].textContent = a;
          window.__playtestPlanted++;
        }
      }
    }
  };
  const start = () => {
    apply();
    new MutationObserver(apply).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();`;
}

/**
 * Did the round catch the plant? From the triage dossier (every complaint) and
 * its findings: the runs whose own words name it, the findings that name it,
 * and how often the perception check's field went wrong.
 */
export function plantRecall(id, dossier, findings, { planted = null } = {}) {
  const plant = getPlant(id);
  const raisedBy = dossier.testers.filter((t) => t.complaints.some((c) => plant.detect.test(c.text))).map((t) => t.folder);
  // A finding names the plant in its title: its evidence and explanation quote
  // the testers at length, and mention health or keys in passing.
  const inFindings = findings.filter((f) => plant.detect.test(String(f.title ?? ''))).map((f) => f.id);
  let misread = null;
  if (plant.perception) {
    const fields = dossier.testers.map((t) => t.perception?.fields?.[plant.perception]).filter((v) => v && v.match !== null);
    misread = { field: plant.perception, wrong: fields.filter((v) => !v.match).length, answered: fields.length };
  }
  return {
    id,
    about: plant.about,
    planted,
    raised: { runs: raisedBy.length, of: dossier.runs, testers: raisedBy },
    inFindings,
    found: inFindings.length > 0,
    misread,
  };
}
