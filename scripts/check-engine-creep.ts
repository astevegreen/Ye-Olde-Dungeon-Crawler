import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { GameContentManifest } from '../src/engine';
import { BUILTIN_STATUS_HANDLERS } from '../src/engine/status/statusHandlers';

/**
 * Engine-creep check (ARCHITECTURE.md §3 No Engine Creep, §7.2).
 *
 * The import checks prove the engine never *imports* a content pack; they can't see a
 * pack's identifiers pasted into engine code as string literals, which is how
 * campaign logic creeps into src/engine/ without breaking any import rule. This loads
 * every pack under src/content/, collects the identifiers the pack *declares*
 * (monsters, items, spells, pacts, companions, the skills its trainer teaches, vaults,
 * choices, NPCs, quest references, and the story flags its choices and events set), and fails on any of
 * them appearing in engine production source (the forms seen: `packReferences`).
 *
 * Shared vocabulary a manifest merely restates from engine enums (equipment slots,
 * elements, status types) is not collected. Declared identifiers the engine
 * legitimately names are listed with a reason in scripts/engine-creep-allowlist.json;
 * a stale entry fails the check.
 */

const ROOT = process.cwd();
const CONTENT_DIR = path.join(ROOT, 'src', 'content');
const ENGINE_DIR = path.join(ROOT, 'src', 'engine');
const ALLOWLIST_PATH = path.join(ROOT, 'scripts', 'engine-creep-allowlist.json');
const FLAG_KEY = /flag$/i;

interface AllowlistEntry {
  id: string;
  reason: string;
}

async function loadManifests(): Promise<GameContentManifest[]> {
  const manifests: GameContentManifest[] = [];
  for (const pack of fs.readdirSync(CONTENT_DIR, { withFileTypes: true })) {
    const entry = path.join(CONTENT_DIR, pack.name, 'index.ts');
    if (!pack.isDirectory() || !fs.existsSync(entry)) continue;
    const mod: Record<string, unknown> = await import(pathToFileURL(entry).href);
    for (const value of Object.values(mod)) {
      const m = value as Partial<GameContentManifest> | null;
      const isManifest = !!m && typeof m === 'object' && typeof m.id === 'string' && Array.isArray(m.monsters);
      // A pack may export its manifest under more than one name.
      if (isManifest && !manifests.some((x) => x.id === m.id)) manifests.push(m as GameContentManifest);
    }
  }
  return manifests;
}

/** Collects every string under a key ending in "flag" (setFlag, startFlag, resolvedFlag, …). */
function collectFlags(value: unknown, into: Map<string, string>, pack: string, key = ''): void {
  if (typeof value === 'string') {
    if (FLAG_KEY.test(key)) into.set(value, pack);
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [k, v] of Object.entries(value)) collectFlags(v, into, pack, Array.isArray(value) ? key : k);
}

function declaredIdentifiers(manifests: GameContentManifest[]): Map<string, string> {
  const ids = new Map<string, string>();
  for (const m of manifests) {
    const add = (id: unknown) => {
      if (typeof id === 'string' && id.length > 0) ids.set(id, m.id);
    };
    const addAll = (list: unknown) => {
      const entries = Array.isArray(list) ? list : Object.values(list ?? {});
      for (const e of entries) add((e as { id?: unknown })?.id);
    };
    addAll(m.monsters);
    addAll(m.items);
    addAll(m.spells);
    addAll(m.pacts);
    addAll(m.companions);
    addAll(m.vaults);
    addAll(m.timedEvents);
    addAll(m.storyChoiceTriggers);
    addAll(m.attributeMilestones);
    addAll(m.renownMilestones);
    // The engine's own statuses: a pack naming one (its display name, a message) declares nothing new.
    const BUILTIN_STATUS_TYPES = new Set(Object.keys(BUILTIN_STATUS_HANDLERS));
    for (const eff of m.statusEffects ?? []) {
      if (eff?.id && !BUILTIN_STATUS_TYPES.has(eff.id)) add(eff.id);
    }
    for (const choiceId of Object.keys(m.choices ?? {})) add(choiceId);
    addAll(m.town?.services?.trainerSkills);
    for (const npc of m.town?.npcs ?? []) {
      add(npc.id);
      add(npc.name);
    }
    add(m.quest?.id);
    add(m.quest?.bossMonsterId);
    add(m.quest?.relicItemId);
    add(m.quest?.victoryNpcId);
    for (const v of m.scriptedVaultPlacements ?? []) add(v.vaultId);
    collectFlags({ choices: m.choices, timedEvents: m.timedEvents, storyChoiceTriggers: m.storyChoiceTriggers, bossFleeResolutions: m.bossFleeResolutions, quest: m.quest }, ids, m.id);
  }
  return ids;
}

function sourceFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return /^__(tests|fixtures)__$/.test(e.name) ? [] : sourceFiles(p);
    return e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') && !e.name.endsWith('.d.ts') ? [p] : [];
  });
}

const manifests = await loadManifests();
const ids = declaredIdentifiers(manifests);
const packNamespaces = manifests.map((m) => `${m.id}:`);
const allowlist: AllowlistEntry[] = fs.existsSync(ALLOWLIST_PATH)
  ? (JSON.parse(fs.readFileSync(ALLOWLIST_PATH, 'utf-8')).entries ?? [])
  : [];
const allowed = new Set(allowlist.map((a) => a.id));
const usedAllowlist = new Set<string>();
const engineViolations: { file: string; line: number; id: string; pack: string; text: string }[] = [];
const presentationViolations: { file: string; line: number; id: string; pack: string; text: string }[] = [];

/**
 * `--engine-file <path>` / `--presentation-file <path>` (repeatable) add a file outside
 * the tree to the scan as engine or presentation source: the gate's own regression test
 * plants its violations in a temp directory rather than under src/, where other tests walk.
 */
function extraFiles(flag: string): string[] {
  const out: string[] = [];
  process.argv.forEach((arg, i) => {
    if (arg === flag && process.argv[i + 1]) out.push(path.resolve(process.argv[i + 1]));
  });
  return out;
}

/**
 * The pack identifiers one source line names (R-tool-6 widened the forms seen):
 *  - a quoted literal equal to a declared ID, or (presentation) starting with a pack namespace;
 *  - the same for each text segment of a template literal (`cotw:${id}`, `${n}:draugr_call`);
 *  - an underscored ID compounded into a longer string (`'spell~draugr_call'`): an ID without an
 *    underscore inside prose ("cast clairvoyance") is a word, not a reference, so it isn't seen;
 *  - an ID used as an unquoted object key, label or parameter name (`{ draugr_call: 3 }`).
 */
function packReferences(text: string, presentation: boolean): PackReference[] {
  return [...literalPieces(text).flatMap((piece) => pieceReferences(piece, presentation)), ...keyReferences(text)];
}

type PackReference = { id: string; pack: string };

/** Each quoted literal's text, and each text segment of a template literal with a `${}` in it. */
function literalPieces(text: string): string[] {
  const pieces: string[] = [];
  for (const match of text.matchAll(/(['"`])((?:(?!\1)[^\\$])+)\1/g)) pieces.push(match[2]);
  for (const match of text.matchAll(/`([^`]*\$\{[^`]*)`/g)) pieces.push(...match[1].split(/\$\{[^}]*\}/));
  return pieces;
}

/** The pack a literal piece names whole (or, in presentation, by namespace), else its underscored words. */
function pieceReferences(piece: string, presentation: boolean): PackReference[] {
  // `||`, not `??`: an empty pack name counts as none, as it always has.
  const pack = ids.get(piece) || (presentation ? namespacePack(piece) : undefined);
  if (pack) return [{ id: piece, pack }];
  const hits: PackReference[] = [];
  for (const word of piece.match(/[A-Za-z0-9_]+/g) ?? []) {
    const wordPack = word.includes('_') ? ids.get(word) : undefined;
    if (wordPack) hits.push({ id: word, pack: wordPack });
  }
  return hits;
}

function namespacePack(piece: string): string | undefined {
  return packNamespaces.find((prefix) => piece.startsWith(prefix))?.slice(0, -1);
}

/** Pack IDs used as unquoted object keys, labels or parameter names, with string literals blanked out. */
function keyReferences(text: string): PackReference[] {
  const hits: PackReference[] = [];
  const code = text.replace(/(['"`])(?:(?!\1)[^\\]|\\.)*\1/g, (s) => ' '.repeat(s.length));
  for (const match of code.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*\??:(?!:)/g)) {
    const pack = ids.get(match[1]);
    if (pack) hits.push({ id: match[1], pack });
  }
  return hits;
}

const engineFiles = [...sourceFiles(ENGINE_DIR), ...extraFiles('--engine-file')];
for (const file of engineFiles) {
  const rel = path.relative(ROOT, file).split(path.sep).join('/');
  fs.readFileSync(file, 'utf-8')
    .split('\n')
    .forEach((text, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(text)) return; // prose may name a pack identifier
      for (const { id, pack } of packReferences(text, false)) {
        if (allowed.has(id)) {
          usedAllowlist.add(id);
          continue;
        }
        engineViolations.push({ file: rel, line: i + 1, id, pack, text: text.trim() });
      }
    });
}

const PRESENTATION_DIRS = [
  path.join(ROOT, 'src', 'ui'),
  path.join(ROOT, 'src', 'rendering'),
  path.join(ROOT, 'src', 'main'),
];
const presentationFiles = [...PRESENTATION_DIRS.flatMap(sourceFiles), ...extraFiles('--presentation-file')];
for (const file of presentationFiles) {
  const rel = path.relative(ROOT, file).split(path.sep).join('/');
  fs.readFileSync(file, 'utf-8')
    .split('\n')
    .forEach((text, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(text)) return; // prose may name a pack identifier
      for (const { id, pack } of packReferences(text, true)) {
        if (allowed.has(id)) {
          usedAllowlist.add(id);
          continue;
        }
        presentationViolations.push({ file: rel, line: i + 1, id, pack, text: text.trim() });
      }
    });
}

const stale = allowlist.filter((a) => !usedAllowlist.has(a.id) || !ids.has(a.id));

console.log(`\n======================================================`);
console.log(`ENGINE CREEP & PACK-NEUTRAL PRESENTATION AUDIT`);
console.log(`Content packs loaded: ${manifests.map((m) => m.id).join(', ')}`);
console.log(`Pack-declared identifiers: ${ids.size}`);
console.log(`Engine source files inspected: ${engineFiles.length}`);
console.log(`Presentation source files inspected: ${presentationFiles.length}`);
console.log(`Allowlisted references: ${usedAllowlist.size}`);
console.log(`======================================================\n`);

// A run that inspects nothing (the wrong cwd, a moved directory) is a failure, not a pass.
if (engineFiles.length === 0 || presentationFiles.length === 0 || ids.size === 0) {
  console.error('❌ Inspected no engine or presentation source, or loaded no pack identifiers: run from the repository root.');
  process.exit(1);
}

const hasViolations = engineViolations.length > 0 || presentationViolations.length > 0;
if (hasViolations || stale.length > 0) {
  if (engineViolations.length > 0) {
    console.error(`❌ Found ${engineViolations.length} content-pack identifier(s) in engine source (No Engine Creep, ARCHITECTURE.md §3):\n`);
    for (const v of engineViolations) {
      console.error(`  ${v.file}:${v.line}  '${v.id}' (declared by ${v.pack})`);
      console.error(`    ${v.text}\n`);
    }
    console.error('  Move the logic into the pack behind a generic engine capability, or allowlist it with a reason.\n');
  }
  if (presentationViolations.length > 0) {
    console.error(`❌ Found ${presentationViolations.length} content-pack identifier(s) in presentation source (Pack-Neutral Presentation, ARCHITECTURE.md §3):\n`);
    for (const v of presentationViolations) {
      console.error(`  ${v.file}:${v.line}  '${v.id}' (declared by ${v.pack})`);
      console.error(`    ${v.text}\n`);
    }
    console.error('  Move pack wording/styling into manifest fields, or allowlist it with a reason.\n');
  }
  if (stale.length > 0) {
    console.error(`❌ ${stale.length} stale allowlist entr${stale.length === 1 ? 'y' : 'ies'} (no longer matched; remove them):\n`);
    for (const a of stale) console.error(`  ${a.id}`);
    console.error('');
  }
  process.exit(1);
}

console.log(`✓ No Engine Creep: 0 content-pack identifiers in engine source.`);
console.log(`✓ Pack-Neutral Presentation: 0 content-pack identifiers or namespaced literals in presentation source.`);
process.exit(0);
