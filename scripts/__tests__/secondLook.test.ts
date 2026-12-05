import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { askModel, lightModels } from '../lib/agy.mjs';
import { NO_API } from '../lib/gemini-api.mjs';
import { RAILS, blockers, loosens, railFiles, railModel, verdict } from '../lib/second-look.mjs';

const ROOT = path.resolve(__dirname, '../..');
// Sample ids, as agy names them (agy.mjs, LIGHT and CLAUDE).
const HYDROGEN = 'gemini-4-hydrogen-high';
const FLASH = 'gemini-3.8-flash-high';
const ARGON = 'gemini-4-argon-high';
const OPUS = 'claude-opus-5-5-high';
const SONNET = 'claude-sonnet-5-5-high';

describe('the rails a change can loosen', () => {
  it('names hooks, guards, gates, git hooks, CI, settings and the review itself', () => {
    const touched = [
      '.claude/settings.json',
      '.claude/settings.local.json',
      '.claude/hooks/read-only-guard.mjs',
      '.claude/agents/reviewer.md',
      '.agents/rules/project-rules.md',
      '.githooks/commit-msg',
      '.github/workflows/deploy.yml',
      'scripts/check-engine-purity.ts',
      'scripts/engine-encapsulation-allowlist.json',
      'scripts/second-look.mjs',
      'scripts/rail-audit.md',
      'package.json',
      'vite.config.ts',
    ];
    expect(railFiles(touched)).toEqual(touched);
  });
  it('names every script a package.json gate runs, so loosening the script is audited like loosening its line', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8')) as { scripts: Record<string, string> };
    // The gates (ARCHITECTURE.md §7.2) and the CI watch that reads the deploy after a push.
    const gates = ['lint', 'gate-stamp', 'sim', 'validate:schema', 'ci:watch', ...Object.keys(pkg.scripts).filter((s) => s.startsWith('check:'))];
    for (const gate of gates) {
      const scripts = [...pkg.scripts[gate]!.matchAll(/\bscripts\/[\w./-]+/g)].map((m) => m[0]);
      for (const script of scripts) expect(railFiles([script]), `${gate}: ${script}`).toEqual([script]);
    }
    expect(railFiles(['scripts/headless-sim.ts', 'scripts/validate-schema.ts', 'scripts/watch-ci.ts', 'scripts/lib/deploy-outcome.ts'])).toHaveLength(4);
  });
  it('names the Vitest setup every test runs under, and the tests that are gates', () => {
    // A setup file decides what every test starts from and which isolated failures fail it; packNeutralSource.test.ts
    // enforces ARCHITECTURE.md §3's pack-neutral presentation. Loosening either hides a failure like loosening a check.
    const config = fs.readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf-8');
    const setup = [...config.matchAll(/setupFiles:\s*\[([^\]]*)\]/g)].flatMap((m) => [...m[1]!.matchAll(/'\.\/([^']+)'/g)].map((s) => s[1]!));
    expect(setup.length).toBeGreaterThan(0);
    const gates = [...setup, 'tests/setup/isolatedFailures.ts', 'src/ui/__tests__/packNeutralSource.test.ts'];
    expect(railFiles(gates)).toEqual(gates);
  });
  it('leaves game code, docs, content skills and the lockfile to the ordinary second look', () => {
    expect(
      railFiles(['src/engine/engine.ts', 'CLAUDE.md', 'docs/follow-ups.md', '.claude/skills/add-content/SKILL.md', '.agents/skills/commit-review/SKILL.md', 'package-lock.json', 'e2e/gameplay.spec.ts']),
    ).toEqual([]);
  });
  it('names only files that exist, so a rename never drops one silently', () => {
    for (const rail of RAILS) {
      const dir = path.join(ROOT, path.dirname(rail));
      const exists = rail.endsWith('/') ? fs.existsSync(path.join(ROOT, rail)) : fs.readdirSync(dir).some((f) => f.startsWith(path.basename(rail)));
      expect(exists, rail).toBe(true);
    }
  });
});

describe('reading the answers', () => {
  it('counts the second look\'s blockers, never its notes', () => {
    expect(blockers('- [blocker] `a.ts:3` drops the flag\n- [note] `b.ts:9` an edge\n2. **[blocker]** c.ts:1 untested')).toBe(2);
    expect(blockers('No findings.')).toBe(0);
    expect(blockers('- [note] a [blocker] mentioned mid-line is not one')).toBe(0);
  });
  it('counts a blocker however the list is marked up, so none ships for its formatting (TD review, 28 Oct)', () => {
    expect(blockers('**1. [blocker]** a.ts:3 drops the flag\n- `[blocker]` b.ts:1 untested\n| 3 | [Blocker] | c.ts:2 |\n### [blocker] d.ts:4')).toBe(4);
  });
  it('reads the rail audit\'s first line, and nothing else, as its answer', () => {
    expect(loosens('LOOSENS: yes\n.githooks/pre-push:40 skips Playwright')).toBe(true);
    expect(loosens('**LOOSENS: no**\nIt only adds a check.')).toBe(false);
    expect(loosens('The change looks fine.')).toBeNull();
  });
});

describe('the verdict', () => {
  const rails = ['.githooks/pre-push'];
  it('ships a change with no blocker; notes never hold it', () => {
    expect(verdict({ look: { answer: '- [note] a.ts:1 an edge case', model: FLASH } })).toEqual({ verdict: 'ship', why: 'no blocker' });
  });
  it('pushes a change off the rails whose second look did not run, owing an agy audit (owner, 4 Dec 2026, item E)', () => {
    expect(verdict({ look: { error: 'no model answered: Gemini 3.8 Flash (high) was too busy' } })).toEqual({
      verdict: 'owed',
      why: 'the second look did not run: no model answered: Gemini 3.8 Flash (high) was too busy; it touches no rail, so it ships on the reviewer, CI and Sonar and is owed an agy audit',
    });
  });
  it('never pushes a rail change whose review did not run: it is run again (TD review, 28 Oct)', () => {
    expect(verdict({ rails, rail: { answer: 'LOOSENS: no\nIt adds a step.', model: OPUS }, look: { error: 'agy is not installed' } })).toEqual({
      verdict: 'retry',
      why: 'the second look did not run: agy is not installed; a rail change is never pushed on a review that did not run',
    });
    expect(verdict({ rails, rail: { error: 'no model answered' }, look: { error: 'no model answered' } }).verdict).toBe('retry');
  });
  it('holds a second-look blocker like a reviewer blocker', () => {
    expect(verdict({ look: { answer: '- [blocker] a.ts:1 wrong\n- [blocker] b.ts:2 untested' } })).toEqual({
      verdict: 'fix',
      why: 'the second look found 2 [blocker]s',
    });
  });
  it('holds a rail change for the owner only when the audit says it loosens', () => {
    expect(verdict({ rails, rail: { answer: 'LOOSENS: no\nIt adds a step.', model: OPUS }, look: { answer: 'No findings.' } })).toEqual({
      verdict: 'ship',
      why: 'the rail audit says it loosens nothing',
    });
    expect(verdict({ rails, rail: { answer: 'LOOSENS: yes\n.githooks/pre-push:12 skips the sim', model: HYDROGEN }, look: { answer: '- [blocker] x' } })).toEqual({
      verdict: 'owner',
      why: 'the rail audit says it loosens a rail; it waits for the owner; also the second look found 1 [blocker]',
    });
  });
  it('never ships a rail change no audit answered: it is run again, never left for the owner', () => {
    expect(verdict({ rails, rail: { error: 'no model answered: Gemini 4 Hydrogen (high) was too busy' } })).toEqual({
      verdict: 'retry',
      why: 'no model answered: Gemini 4 Hydrogen (high) was too busy; a change to .githooks/pre-push is never pushed unaudited',
    });
    expect(verdict({ rails, rail: { answer: 'Looks fine to me.', model: OPUS } }).verdict).toBe('retry');
    expect(verdict({ rails }).verdict).toBe('retry');
  });
  it("takes a rail audit from Opus or Gemini's fast models, and never from Sonnet or a deep Gemini model (owner, 28 Oct and 19 Nov)", () => {
    // The fast models answer when Opus is out of usage, so a rail change never waits for it.
    const rail = [OPUS, ...lightModels(null)];
    expect(rail).toEqual([OPUS, HYDROGEN, FLASH]);
    for (const model of rail) {
      expect(railModel(model), model).toBe(true);
      expect(verdict({ rails, rail: { answer: 'LOOSENS: no\nIt adds a step.', model }, look: { answer: 'No findings.' } }), model).toEqual({
        verdict: 'ship',
        why: 'the rail audit says it loosens nothing',
      });
    }
    // The Claude reviewer already covers Sonnet's family: its "no" is run again.
    expect(verdict({ rails, rail: { answer: 'LOOSENS: no\nIt adds a step.', model: SONNET }, look: { answer: 'No findings.' } })).toEqual({
      verdict: 'retry',
      why: "the rail audit came from Claude Sonnet 5.5 (high), and only Opus or Gemini's fast models may give it; a change to .githooks/pre-push is never pushed unaudited",
    });
    // Argon's usage is too small to spend (owner, 19 Nov 2026): an old report from it is run again too.
    for (const model of [SONNET, ARGON, 'gemini-4-neon-high', undefined]) expect(railModel(model), String(model)).toBe(false);
    expect(verdict({ rails, rail: { answer: 'LOOSENS: no', model: ARGON }, look: { answer: 'No findings.' } }).verdict).toBe('retry');
    expect(verdict({ rails, rail: { answer: 'LOOSENS: no' } }).verdict).toBe('retry');
  });
});

// Owner, 7 Nov 2026: "Rails wait for the PC". Where agy is not installed (a cloud session), the rail audit refuses
// the Gemini API, which sees only the diff and the rules files, so the rail change waits for a run that answers.
describe('the rail audit and the Gemini API', () => {
  it('never sends a rail audit to the API, even with a key; the ordinary second look may', () => {
    const noAgy = () => ({ error: Object.assign(new Error('spawn agy ENOENT'), { code: 'ENOENT' }) });
    expect(() => askModel(noAgy, 'audit', HYDROGEN, [], NO_API)).toThrow(/cannot read the repository/);
    const script = fs.readFileSync(path.join(ROOT, 'scripts', 'second-look.mjs'), 'utf-8');
    // One call: a rail change asks the rail order and refuses the API; any other change keeps the API path.
    expect(script).toContain("models(railed ? 'rail' : pick.depth), tmp, railed ? NO_API : undefined)");
    expect(script).toMatch(/railed \? `\$\{prompt\('second-look\.md'\)\}\\n\\n\$\{prompt\('rail-audit\.md'\)\}`/);
  });
});
