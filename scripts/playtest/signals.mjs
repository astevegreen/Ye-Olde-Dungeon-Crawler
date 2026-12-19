// What a tester's run shows without their words: read from actions.jsonl, where
// the game server logged the real game state ("truth") beside every action.
//  - arc: the step at which each milestone of a whole run was first reached.
//  - stalls: runs of inputs that changed nothing in the game or on screen.
//  - noEffect: which inputs changed nothing, most repeated first.
//  - screens: how many steps the tester spent on each screen or dialog.
//  - perception: what the tester said, in the debrief, about where they stopped,
//    against the logged state there.
// Pure functions over plain data, so tests and the round report share them.

export const MIN_STALL = 3; // inputs in a row that changed nothing before it counts as a stall

const INPUTS = new Set(['press', 'type_text', 'click', 'hover', 'scroll', 'drag']);

/**
 * The parts of the state that any visible effect of an input changes. The page
 * text is left out in the game, where the message log scrolls on every bump:
 * walking into the same wall twice changed nothing but the log. The newest
 * message stands in for it, so only a different message counts.
 */
export function stateKey(t) {
  if (!t || t.error) return null;
  const inGame = t.inGame && t.screen === 'game';
  return JSON.stringify([
    t.inGame, t.floor, t.turn, t.hp, t.level, t.xp, t.x, t.y, t.gold, t.items, t.kills,
    t.status, t.screen, inGame ? null : t.uiHash, (t.lastMessages ?? []).at(-1) ?? null,
  ]);
}

/** A short label for an input, so repeats of the same one group together. */
export function inputLabel(a) {
  const on = a.truth?.screen ? ` on ${a.truth.screen}` : '';
  switch (a.tool) {
    case 'press':
      return `press ${(a.args?.keys ?? []).join(' ')}${on}`;
    case 'type_text':
      return `type "${String(a.args?.text ?? '').slice(0, 20)}"${on}`;
    case 'scroll':
      return `scroll ${a.args?.deltaY > 0 ? 'down' : 'up'}${on}`;
    default:
      return `${a.tool}${on}`;
  }
}

const MILESTONES = [
  ['inGame', (t) => t.inGame === true],
  ['firstTurn', (t) => t.turn > 0],
  ['firstDamage', (t, p) => p.inGame && t.hp < p.hp],
  ['firstKill', (t, p) => p.inGame && (t.kills ?? 0) > (p.kills ?? 0)],
  ['firstLevelUp', (t, p) => p.inGame && t.level > p.level],
  ['firstItem', (t, p) => p.inGame && (t.items ?? 0) > (p.items ?? 0)],
  ['firstGoldSpent', (t, p) => p.inGame && (t.gold ?? 0) < (p.gold ?? 0)],
  ['firstDescent', (t) => t.floor > 0],
  ['backInTown', (t, _p, seen) => seen.firstDescent !== undefined && t.floor === 0],
];

function arcOf(steps) {
  const arc = {};
  let prev = {};
  let deepest = 0;
  for (const { step, truth: t } of steps) {
    for (const [name, test] of MILESTONES) {
      if (arc[name] === undefined && test(t, prev, arc)) arc[name] = step;
    }
    if (t.inGame) deepest = Math.max(deepest, t.deepestFloor ?? t.floor ?? 0);
    prev = t;
  }
  arc.deepestFloor = deepest;
  const last = steps.at(-1)?.truth;
  arc.finalLevel = last?.inGame ? last.level : null;
  arc.finalTurn = last?.inGame ? last.turn : null;
  return arc;
}

/** Walk the inputs: which changed nothing, the stalls they made, and the steps per screen. */
function scanInputs(steps) {
  const stalls = [];
  const noEffect = new Map();
  const screens = {};
  let run = null;
  let prevKey = null;
  const closeRun = () => {
    if (run && run.inputs.length >= MIN_STALL) stalls.push(run);
    run = null;
  };
  for (const a of steps) {
    const key = stateKey(a.truth);
    const screen = a.truth.screen ?? (a.truth.inGame ? 'game' : 'menu');
    screens[screen] = (screens[screen] ?? 0) + 1;
    const unchanged = prevKey !== null && key === prevKey;
    prevKey = key;
    if (!INPUTS.has(a.tool)) continue;
    if (!unchanged) {
      closeRun();
      continue;
    }
    const label = inputLabel(a);
    noEffect.set(label, (noEffect.get(label) ?? 0) + 1);
    run ??= { from: a.step, to: a.step, screen, inputs: [] };
    run.to = a.step;
    run.inputs.push(label);
  }
  closeRun();
  return { stalls, noEffect, screens };
}

/** Signals from one tester's logged actions (actions.jsonl, parsed), plus how the run ended. */
export function computeSignals(actions, { ended = null } = {}) {
  const steps = actions.filter((a) => a.truth && !a.truth.error && a.tool !== 'quit');
  const arc = arcOf(steps);
  const lastTruth = steps.at(-1)?.truth ?? null;
  arc.ended = lastTruth?.status === 'dead' || lastTruth?.causeOfDeath ? 'died' : (ended ?? null);
  const { stalls, noEffect, screens } = scanInputs(steps);
  const inputs = steps.filter((a) => INPUTS.has(a.tool)).length;
  const wasted = [...noEffect.values()].reduce((sum, n) => sum + n, 0);
  return {
    arc,
    inputs,
    noEffectInputs: wasted,
    noEffectShare: inputs ? Math.round((wasted / inputs) * 100) / 100 : 0,
    stalls: stalls.map((r) => ({ from: r.from, to: r.to, length: r.inputs.length, screen: r.screen, inputs: [...new Set(r.inputs)] })),
    noEffect: [...noEffect.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([input, count]) => ({ input, count })),
    screens,
  };
}

const num = (v) => (typeof v === 'number' ? v : Number.parseInt(String(v ?? ''), 10));

/**
 * The tester's beliefs about where they stopped (the debrief's "where_i_stopped")
 * against the logged state there: one entry per field they answered.
 */
export function comparePerception(perceived, truth) {
  if (!perceived || typeof perceived !== 'object' || !truth?.inGame) return null;
  const out = {};
  const check = (field, actual, close = 0) => {
    const said = perceived[field];
    if (said === undefined || said === null || said === '' || /^(unknown|not sure|\?)$/i.test(String(said))) {
      out[field] = { said: null, actual, match: null };
      return;
    }
    const n = num(said);
    out[field] = { said, actual, match: Number.isNaN(n) ? null : Math.abs(n - actual) <= close };
  };
  check('floor', truth.floor);
  check('hp', truth.hp, Math.max(1, Math.round(truth.maxHp * 0.1)));
  check('level', truth.level);
  if (typeof truth.gold === 'number') check('gold', truth.gold, Math.max(5, Math.round(truth.gold * 0.1)));
  const answered = Object.values(out).filter((v) => v.match !== null);
  return {
    fields: out,
    answered: answered.length,
    correct: answered.filter((v) => v.match).length,
    goal: perceived.trying_to ?? null,
  };
}

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

const stallCount = (s) => (typeof s.stalls === 'number' ? s.stalls : (s.stalls?.length ?? 0));

/**
 * Across a round's testers (each one's signals, or its summary, which carries
 * the arc, noEffectShare and a stall count): how many reached each milestone,
 * and the median step at which they did.
 */
export function roundArc(signalsList) {
  const list = signalsList.filter(Boolean);
  const names = [...MILESTONES.map(([n]) => n)];
  const reached = {};
  for (const n of names) {
    const steps = list.map((s) => s.arc?.[n]).filter((v) => typeof v === 'number');
    reached[n] = { testers: steps.length, of: list.length, medianStep: median(steps) };
  }
  return {
    reached,
    deepestFloor: { median: median(list.map((s) => s.arc?.deepestFloor ?? 0)), max: Math.max(0, ...list.map((s) => s.arc?.deepestFloor ?? 0)) },
    noEffectShare: { median: median(list.map((s) => s.noEffectShare)) },
    stalls: list.reduce((n, s) => n + stallCount(s), 0),
  };
}
