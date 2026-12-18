import * as fs from 'node:fs';
import * as path from 'node:path';
// TypeScript 7 ships no JS compiler API (only `typescript/unstable/*`), so this gate keeps the
// type checker of TypeScript 5 under an npm alias; `tsc` itself is TypeScript 7.
import ts from 'typescript-5';
import { readOverlays } from './lib/gate-overlays';

/**
 * Engine encapsulation check (companion to check-engine-purity.ts).
 *
 * check-engine-purity verifies *import* boundaries. This verifies that code
 * outside src/engine/ which legitimately holds engine objects does not mutate
 * their internals directly, bypassing engine methods and the action pipeline.
 * It uses the TypeScript type checker, so a write is matched by the property's
 * declaring class, not by the variable name used to reach it.
 *
 * Rules (non-test files only):
 *  1. PROPERTY_WRITE   - assignment / compound assignment / ++ / -- / delete on a
 *                        class member declared under src/engine/.           [presentation + content]
 *  2. INDEXED_WRITE    - element write into such a member (player.quickSpells[i] = x). [presentation + content]
 *  3. ANY_CAST_WRITE   - property write through a cast of an engine object, `(engineObject as any).prop`
 *                        or `as unknown as T`, inline or through a local alias the cast initialises
 *                        (`const o = npc as unknown as T; o.greeting = x`; also by bracket and
 *                        Object.assign).                                         [presentation + content]
 *  4. OBJECT_ASSIGN    - Object.assign(engineObject, ...).                      [presentation + content]
 *  5. SUBSYSTEM_MUTATION - mutator-named method call on an internal engine subsystem
 *                        (GameMap, Container, InventoryManager, ...). Player/Entity/GameEngine
 *                        methods are the public API and are not flagged.        [presentation only]
 *  6. COLLECTION_MUTATION - Array/Map/Set mutator call on an engine class member
 *                        (player.spellsKnown.push(x)).                          [presentation only]
 *  7. NESTED_WRITE     - property or index write into a plain object or interface-typed value
 *                        reached through an engine class member, dotted or by bracket
 *                        (engine.lastActionResult.pipelineError = x,
 *                        engine.recentGameEvents[0].turn = x).                [presentation + content]
 *
 * Content (src/content/) is exempt from rules 5-6: content hooks receive the engine
 * through an injected context and are expected to act through subsystem methods.
 *
 * Presentation scope covers src/ui/, src/rendering/, src/main.ts, and any file under
 * src/main/ (ARCHITECTURE.md §7.2) — a composition root split into src/main/ helpers
 * does not become invisible to this check.
 *
 * Known limitation: writes through a local alias of a member's *value*
 * (`const qs = player.quickSpells; qs[0] = x`) are not traced.
 */

const ROOT = process.cwd();
const ENGINE_DIR = path.resolve(ROOT, 'src', 'engine') + path.sep;
const ALLOWLIST_PATH = path.resolve(ROOT, 'scripts', 'engine-encapsulation-allowlist.json');

const INTERNAL_SUBSYSTEM_CLASSES = new Set([
  'GameMap',
  'Container',
  'InventoryManager',
  'Paperdoll',
  'StatusManager',
  'EnergyScheduler',
  'SurfaceGrid',
  'FovManager',
  'FloorManager',
  'PactManager',
  'CompendiumManager',
  'GameStateManager',
  'ActionPipeline',
]);
// Deny by default (R-tool-5): presentation may call a subsystem method only if its name reads
// as a query. A mutator list missed `consolidateCoins`, `markOpened`, `activatePact`,
// `triggerDeath`, `simulateCatchUp` and others.
const SUBSYSTEM_QUERY_NAME =
  /^(get|is|has|can|find|to|serialize|count|total|contained|peek|list|describe|compute|calculate|resolve|evaluate|contains|includes|inBounds|posKey|size|top|entries|keys|values|preview|check|matches|would|lookup|query|valueOf|explored|visible|any|all|nearest|distance|neighbou?rs?)/;
const COLLECTION_MUTATORS = new Set([
  'push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin',
  'set', 'delete', 'clear', 'add',
]);

type Scope = 'presentation' | 'content';

interface Violation {
  file: string;
  line: number;
  rule: string;
  member: string;
  text: string;
}

interface AllowlistEntry {
  file: string;
  member: string;
  reason: string;
}

const toRel = (p: string) => path.relative(ROOT, p).split(path.sep).join('/');

function scopeOf(fileName: string): Scope | null {
  const rel = toRel(fileName);
  if (/\/__(tests|fixtures)__\//.test(rel)) return null;
  if (rel.startsWith('src/ui/') || rel.startsWith('src/rendering/') || rel.startsWith('src/main/') || rel === 'src/main.ts') return 'presentation';
  if (rel.startsWith('src/content/')) return 'content';
  return null;
}

function isEngineSource(fileName: string): boolean {
  const resolved = path.resolve(fileName);
  return resolved.startsWith(ENGINE_DIR) && !/[\\/]__(tests|fixtures)__[\\/]/.test(resolved);
}

const configPath = ts.findConfigFile(ROOT, ts.sys.fileExists, 'tsconfig.json');
if (!configPath) {
  console.error('❌ tsconfig.json not found');
  process.exit(1);
}
const configFile = ts.readConfigFile(configPath, ts.sys.readFile);
const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, ROOT);

// `--overlay <tree-path>=<file>`: a regression test's planted file, compiled as though it sat
// at <tree-path> (scripts/lib/gate-overlays.ts), so its relative imports resolve into the real
// engine and scopeOf() classifies it like any file there. With none, the program is unchanged.
const overlays = readOverlays(ROOT);

function overlayHost(options: ts.CompilerOptions): ts.CompilerHost {
  const host = ts.createCompilerHost(options);
  const { fileExists, readFile, getSourceFile } = host;
  const planted = (fileName: string) => overlays.get(path.resolve(fileName));
  host.fileExists = (fileName) => planted(fileName) !== undefined || fileExists.call(host, fileName);
  host.readFile = (fileName) => {
    const file = planted(fileName);
    return file ? fs.readFileSync(file, 'utf-8') : readFile.call(host, fileName);
  };
  host.getSourceFile = (fileName, languageVersionOrOptions, onError, shouldCreateNewSourceFile) => {
    const file = planted(fileName);
    return file
      ? ts.createSourceFile(fileName, fs.readFileSync(file, 'utf-8'), languageVersionOrOptions)
      : getSourceFile.call(host, fileName, languageVersionOrOptions, onError, shouldCreateNewSourceFile);
  };
  return host;
}

const program = ts.createProgram({
  rootNames: [...parsed.fileNames, ...[...overlays.keys()].map((p) => p.split(path.sep).join('/'))],
  options: parsed.options,
  host: overlays.size > 0 ? overlayHost(parsed.options) : undefined,
});
const checker = program.getTypeChecker();

function unwrap(expr: ts.Expression): ts.Expression {
  let e = expr;
  while (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e)) e = e.expression;
  return e;
}

function unwrapCasts(expr: ts.Expression): ts.Expression {
  let e = unwrap(expr);
  while (ts.isAsExpression(e) || ts.isTypeAssertionExpression(e) || ts.isSatisfiesExpression(e)) {
    e = unwrap(e.expression);
  }
  return e;
}

function isClassLike(node: ts.Node): node is ts.ClassDeclaration | ts.ClassExpression {
  return ts.isClassDeclaration(node) || ts.isClassExpression(node);
}

/** Returns `ClassName.member` if the symbol is a class member declared in engine source. */
function engineClassMember(symbol: ts.Symbol | undefined, requireMethod = false): { className: string; member: string } | null {
  if (!symbol) return null;
  const resolved = (symbol.flags & ts.SymbolFlags.Alias) === 0 ? symbol : checker.getAliasedSymbol(symbol);
  for (const decl of resolved.declarations ?? []) {
    if (!isEngineSource(decl.getSourceFile().fileName)) continue;
    const owner = memberOwner(decl, requireMethod);
    if (owner && isClassLike(owner)) {
      return { className: owner.name?.text ?? '<anonymous>', member: resolved.name };
    }
  }
  return null;
}

const PARAMETER_PROPERTY_MODIFIERS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.PublicKeyword,
  ts.SyntaxKind.PrivateKeyword,
  ts.SyntaxKind.ProtectedKeyword,
  ts.SyntaxKind.ReadonlyKeyword,
]);

/**
 * The node a member declaration belongs to: a method's, a field's or an accessor's parent, or a
 * constructor parameter property's class. Only a method when `requireMethod`.
 */
function memberOwner(decl: ts.Declaration, requireMethod: boolean): ts.Node | undefined {
  if (ts.isMethodDeclaration(decl)) return decl.parent;
  if (requireMethod) return undefined;
  if (ts.isPropertyDeclaration(decl) || ts.isGetAccessorDeclaration(decl) || ts.isSetAccessorDeclaration(decl)) {
    return decl.parent;
  }
  if (ts.isParameter(decl) && ts.isConstructorDeclaration(decl.parent)) {
    const isParamProperty = (ts.getModifiers(decl) ?? []).some((m) => PARAMETER_PROPERTY_MODIFIERS.has(m.kind));
    if (isParamProperty) return decl.parent.parent;
  }
  return undefined;
}

/** Returns the engine class name if the expression's static type is an engine class instance. */
function engineClassOfType(expr: ts.Expression): string | null {
  const type = checker.getTypeAtLocation(expr);
  const sym = type.getSymbol() ?? type.aliasSymbol;
  for (const decl of sym?.declarations ?? []) {
    if (isClassLike(decl) && isEngineSource(decl.getSourceFile().fileName)) {
      return decl.name?.text ?? '<anonymous>';
    }
  }
  return null;
}

const violations: Violation[] = [];

function report(sf: ts.SourceFile, node: ts.Node, rule: string, member: string): void {
  const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
  violations.push({
    file: toRel(sf.fileName),
    line: line + 1,
    rule,
    member,
    text: node.getText(sf).replace(/\s+/g, ' ').slice(0, 140),
  });
}

function checkWriteTarget(sf: ts.SourceFile, target: ts.Expression, statement: ts.Node): void {
  const t = unwrap(target);
  if (ts.isPropertyAccessExpression(t)) checkPropertyWrite(sf, t, statement);
  else if (ts.isElementAccessExpression(t)) checkElementWrite(sf, t, statement);
}

function checkPropertyWrite(sf: ts.SourceFile, t: ts.PropertyAccessExpression, statement: ts.Node): void {
  const hit = engineClassMember(checker.getSymbolAtLocation(t.name));
  if (hit) {
    report(sf, statement, 'PROPERTY_WRITE', `${hit.className}.${hit.member}`);
    return;
  }
  const receiver = unwrap(t.expression);
  const uncast = unwrapCasts(receiver);
  if (uncast !== receiver) {
    const cls = engineClassOfType(uncast);
    if (cls) report(sf, statement, 'ANY_CAST_WRITE', `${cls}.${t.name.text}`);
    return;
  }
  // The same cast through a local alias (`const o = npc as unknown as { greeting: string };
  // o.greeting = …`): the alias's own type names no engine class (R-cotw-19).
  const aliased = castAliasOf(receiver);
  const aliasClass = aliased && engineClassOfType(aliased);
  if (aliasClass) {
    report(sf, statement, 'ANY_CAST_WRITE', `${aliasClass}.${t.name.text}`);
    return;
  }
  // A plain object or interface-typed value reached through an engine member is engine
  // state too (`engine.lastActionResult.pipelineError = …`), though its own field
  // isn't declared on a class.
  const owner = ownerInChain(receiver);
  if (owner) report(sf, statement, 'NESTED_WRITE', `${owner.className}.${owner.member}`);
}

function checkElementWrite(sf: ts.SourceFile, t: ts.ElementAccessExpression, statement: ts.Node): void {
  const receiver = unwrap(t.expression);
  if (ts.isPropertyAccessExpression(receiver)) {
    const hit = engineClassMember(checker.getSymbolAtLocation(receiver.name));
    if (hit) {
      report(sf, statement, 'INDEXED_WRITE', `${hit.className}.${hit.member}`);
      return;
    }
  }
  // `player['hp'] = 0`, `(engine as any)['x'] = v`: a named field written by bracket.
  const named = bracketMember(t);
  if (named) {
    report(sf, statement, 'INDEXED_WRITE', `${named.className}.${named.member}`);
    return;
  }
  // An index write into a plain array or record reached through an engine member
  // (`engine.lastActionResult.events[0] = …`).
  const owner = ownerInChain(receiver);
  if (owner) report(sf, statement, 'NESTED_WRITE', `${owner.className}.${owner.member}`);
}

/**
 * The first engine class member a chain of property and element accesses passes through
 * (`engine.recentGameEvents[0].data` passes through `GameEngine.recentGameEvents`): the
 * walk used to stop at the first element access (R-tool-5).
 */
function ownerInChain(expr: ts.Expression): { className: string; member: string } | null {
  for (let r = unwrap(expr); ts.isPropertyAccessExpression(r) || ts.isElementAccessExpression(r); r = unwrap(r.expression)) {
    const owner = ts.isPropertyAccessExpression(r) ? engineClassMember(checker.getSymbolAtLocation(r.name)) : bracketMember(r);
    if (owner) return owner;
  }
  return null;
}

/**
 * What a local alias was cast from: `const o = npc as unknown as T` (or `as any`, `<T>npc`)
 * gives `npc`. Null for anything else, an alias with no cast included.
 */
function castAliasOf(expr: ts.Expression): ts.Expression | null {
  const id = unwrap(expr);
  if (!ts.isIdentifier(id)) return null;
  const decl = checker.getSymbolAtLocation(id)?.valueDeclaration;
  if (!decl || !ts.isVariableDeclaration(decl) || !decl.initializer) return null;
  const init = unwrap(decl.initializer);
  const uncast = unwrapCasts(init);
  return uncast !== init ? uncast : null;
}

/** The engine class member a `receiver['name']` access names, through casts and cast aliases. */
function bracketMember(access: ts.ElementAccessExpression): { className: string; member: string } | null {
  const key = access.argumentExpression;
  if (!ts.isStringLiteralLike(key)) return null;
  const receiver = castAliasOf(access.expression) ?? unwrapCasts(access.expression);
  const prop = checker.getTypeAtLocation(receiver).getProperty(key.text);
  const hit = engineClassMember(prop);
  if (hit) return hit;
  const cls = engineClassOfType(receiver);
  return cls ? { className: cls, member: key.text } : null;
}

/** The expression an assignment, `++`/`--` or `delete` writes to; null for any other node. */
function writeTarget(node: ts.Node): ts.Expression | null {
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
    node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
  ) {
    return node.left;
  }
  if (
    (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
    (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)
  ) {
    return node.operand;
  }
  if (ts.isDeleteExpression(node)) return node.expression;
  return null;
}

const WRITES_THROUGH = new Map<string, readonly string[]>([
  ['Object', ['assign', 'defineProperty', 'defineProperties']],
  ['Reflect', ['set', 'defineProperty', 'deleteProperty']],
]);

/** `Object.assign(x, …)`, `Reflect.set(x, …)` and the like: calls that write into their first argument. */
function writesThrough(callee: ts.PropertyAccessExpression): boolean {
  if (!ts.isIdentifier(callee.expression)) return false;
  return WRITES_THROUGH.get(callee.expression.text)?.includes(callee.name.text) ?? false;
}

function checkCall(sf: ts.SourceFile, scope: Scope, node: ts.CallExpression): void {
  const callee = unwrap(node.expression);
  if (ts.isElementAccessExpression(callee)) {
    if (scope === 'presentation') checkBracketCall(sf, node, callee);
  } else if (ts.isPropertyAccessExpression(callee)) {
    if (writesThrough(callee) && node.arguments[0]) {
      const cls = engineClassOfType(castAliasOf(node.arguments[0]) ?? unwrapCasts(node.arguments[0]));
      if (cls) report(sf, node, 'OBJECT_ASSIGN', `${cls}.*`);
    } else if (scope === 'presentation') {
      checkPresentationMethodCall(sf, node, callee);
    }
  }
}

/** `engine.map['setTile'](...)`: a subsystem method called by bracket. */
function checkBracketCall(sf: ts.SourceFile, node: ts.CallExpression, callee: ts.ElementAccessExpression): void {
  const named = bracketMember(callee);
  if (named && INTERNAL_SUBSYSTEM_CLASSES.has(named.className) && !SUBSYSTEM_QUERY_NAME.test(named.member)) {
    report(sf, node, 'SUBSYSTEM_MUTATION', `${named.className}.${named.member}`);
  }
}

function checkPresentationMethodCall(sf: ts.SourceFile, node: ts.CallExpression, callee: ts.PropertyAccessExpression): void {
  const methodName = callee.name.text;
  const method = engineClassMember(checker.getSymbolAtLocation(callee.name), true);
  if (method && INTERNAL_SUBSYSTEM_CLASSES.has(method.className) && !SUBSYSTEM_QUERY_NAME.test(methodName)) {
    report(sf, node, 'SUBSYSTEM_MUTATION', `${method.className}.${method.member}`);
  } else if (COLLECTION_MUTATORS.has(methodName)) {
    const receiver = unwrap(callee.expression);
    if (ts.isPropertyAccessExpression(receiver)) {
      const hit = engineClassMember(checker.getSymbolAtLocation(receiver.name));
      if (hit) report(sf, node, 'COLLECTION_MUTATION', `${hit.className}.${hit.member}`);
    }
  }
}

function visit(sf: ts.SourceFile, scope: Scope, node: ts.Node): void {
  const target = writeTarget(node);
  if (target) checkWriteTarget(sf, target, node);
  else if (ts.isCallExpression(node)) checkCall(sf, scope, node);
  ts.forEachChild(node, (child) => visit(sf, scope, child));
}

let presentationFiles = 0;
let contentFiles = 0;
for (const sf of program.getSourceFiles()) {
  if (sf.isDeclarationFile) continue;
  const scope = scopeOf(sf.fileName);
  if (!scope) continue;
  if (scope === 'presentation') presentationFiles++;
  else contentFiles++;
  visit(sf, scope, sf);
}

const allowlist: AllowlistEntry[] = fs.existsSync(ALLOWLIST_PATH)
  ? (JSON.parse(fs.readFileSync(ALLOWLIST_PATH, 'utf-8')).entries ?? [])
  : [];
const usedAllowlist = new Set<number>();
const unallowed = violations.filter((v) => {
  const idx = allowlist.findIndex((a) => a.file === v.file && a.member === v.member);
  if (idx >= 0) {
    usedAllowlist.add(idx);
    return false;
  }
  return true;
});
const staleAllowlist = allowlist.filter((_, i) => !usedAllowlist.has(i));

console.log(`\n======================================================`);
console.log(`ENGINE ENCAPSULATION VERIFICATION AUDIT`);
console.log(`Presentation files inspected (ui/rendering/main.ts/main/**): ${presentationFiles}`);
console.log(`Content files inspected: ${contentFiles}`);
console.log(`Allowlisted sanctioned writes: ${usedAllowlist.size}`);
console.log(`======================================================\n`);

// A run that inspects nothing (the wrong cwd, a moved directory) is a failure, not a pass.
if (presentationFiles === 0 || contentFiles === 0) {
  console.error('❌ Inspected no presentation or content files: run from the repository root.');
  process.exit(1);
}

if (unallowed.length > 0 || staleAllowlist.length > 0) {
  if (unallowed.length > 0) {
    console.error(`❌ Found ${unallowed.length} direct mutation(s) of engine internals outside src/engine/:\n`);
    for (const v of unallowed) {
      console.error(`  [${v.rule}] ${v.file}:${v.line}  (${v.member})`);
      console.error(`    ${v.text}\n`);
    }
  }
  if (staleAllowlist.length > 0) {
    console.error(`❌ ${staleAllowlist.length} stale allowlist entr${staleAllowlist.length === 1 ? 'y' : 'ies'} (no longer matched; remove them):\n`);
    for (const a of staleAllowlist) console.error(`  ${a.file}  (${a.member})`);
    console.error('');
  }
  process.exit(1);
}

console.log(`✓ Engine Encapsulation: 0 unsanctioned mutations of engine internals outside src/engine/.`);
process.exit(0);
