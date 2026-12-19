#!/usr/bin/env node
// AI playtest round: headless Claude testers, each a model x persona, play
// the built game through scripts/playtest/gameServer.mjs and nothing else.
//
//   npm run build
//   node scripts/playtest/run.mjs [--models haiku,sonnet,opus] [--personas newcomer,veteran]
//                                 [--turns 120] [--concurrency 3] [--timeout-min 60] [--probe-only]
//                                 [--img-width 960]   (the tester's screenshot width; 1366 = full size)
//
// Runs on the owner's Claude subscription: ANTHROPIC_API_KEY is removed from
// the testers' environment so the login is used. Output: .prompts/playtest/<stamp>/.
//
// Isolation, checked on every run rather than assumed:
//  - built-in tools off (--tools ""), skills and commands off, permission prompts denied;
//  - only the game server (--strict-mcp-config); user settings, hooks and
//    plugins off; auto memory off; an allowlisted environment;
//  - an empty folder outside the user's home, with no instruction file above it;
//  - the run's system/init event must list exactly the game tools (checkInit);
//  - a probe asks a tester-configured session to quote any context it was
//    given; a marker from the owner's instructions or this repo aborts the
//    round (findLeaks). A control probe with user settings on must find one.

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  ALLOWED_TOOLS,
  GAME_SERVER,
  PROBE_PROMPT,
  PROBE_SYSTEM_PROMPT,
  checkInit,
  findLeaks,
  instructionFilesAbove,
} from './isolation.mjs';
import { DEBRIEF_PROMPT, PERSONAS, PLAY_PROMPT, systemPrompt } from './personas.mjs';
import { DEFAULT_IMG_WIDTH, MIN_IMG_WIDTH, VIEWPORT } from './coords.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
let claudeBin = null;
const claudePath = () => (claudeBin ??= findOnPath('claude'));

export function parseArgs(argv) {
  const opts = {
    models: ['haiku', 'sonnet', 'opus'],
    personas: Object.keys(PERSONAS),
    turns: 120,
    concurrency: 3,
    timeoutMin: 60,
    probeOnly: false,
    imgWidth: DEFAULT_IMG_WIDTH,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--models') opts.models = next().split(',').filter(Boolean);
    else if (a === '--personas') opts.personas = next().split(',').filter(Boolean);
    else if (a === '--turns') opts.turns = Number(next());
    else if (a === '--concurrency') opts.concurrency = Number(next());
    else if (a === '--timeout-min') opts.timeoutMin = Number(next());
    else if (a === '--probe-only') opts.probeOnly = true;
    else if (a === '--img-width') opts.imgWidth = Number(next());
    else throw new Error(`Unknown argument: ${a}`);
  }
  for (const p of opts.personas) if (!PERSONAS[p]) throw new Error(`Unknown persona: ${p}`);
  if (!Number.isInteger(opts.imgWidth) || opts.imgWidth < MIN_IMG_WIDTH || opts.imgWidth > VIEWPORT.width) {
    throw new Error(`--img-width must be a whole number from ${MIN_IMG_WIDTH} to ${VIEWPORT.width}`);
  }
  return opts;
}

// Claude Code's own built-in plugins load even with user settings skipped,
// and the set changes between versions: the probe adds any it meets here.
export const DEFAULT_DISABLED_PLUGINS = ['agents-md', 'telemetry', 'privacy', 'plugin-authoring', 'verbs', 'easel'].map(
  (p) => `cc-plugin-${p}@builtin`,
);

const testerSettings = (disabledPlugins) => ({
  enabledPlugins: Object.fromEntries(disabledPlugins.map((p) => [p, false])),
  autoMemoryEnabled: false,
});

/** The `claude` arguments for one sandboxed call. The prompt goes on stdin. */
export function claudeArgs({
  model,
  systemPromptFile,
  mcpConfigFile,
  maxTurns,
  resume,
  control = false,
  disabledPlugins = DEFAULT_DISABLED_PLUGINS,
}) {
  const args = ['-p'];
  if (resume) args.push('--resume', resume);
  args.push(
    '--model', model,
    '--system-prompt-file', systemPromptFile,
    '--tools', '',
    '--mcp-config', mcpConfigFile,
    '--strict-mcp-config',
    '--allowedTools', ALLOWED_TOOLS.join(','),
    '--permission-mode', 'dontAsk',
    '--disable-slash-commands',
    '--max-turns', String(maxTurns),
    '--output-format', 'stream-json',
    '--verbose',
  );
  // The control run keeps user settings, so the probe must find a leak there.
  if (!control) args.push('--setting-sources', 'project,local', '--settings', JSON.stringify(testerSettings(disabledPlugins)));
  return args;
}

// OS basics only. A session started from the desktop app carries plugin
// paths, the account's email, session ids and a messaging socket in its
// environment; a blocklist would miss the next one, so nothing else passes.
// No ANTHROPIC_API_KEY either, so the subscription login is used.
const ENV_ALLOW = new Set(
  [
    'PATH', 'PATHEXT', 'SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'OS',
    'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'USERNAME',
    'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432',
    'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'LANG', 'TZ', 'PLAYWRIGHT_BROWSERS_PATH',
  ].map((k) => k.toLowerCase()),
);

/** The testers' environment: an allowlist of OS variables, auto memory and claude.ai connectors off. */
export function testerEnv(base = process.env) {
  const env = {};
  for (const [k, v] of Object.entries(base)) {
    if (ENV_ALLOW.has(k.toLowerCase())) env[k] = v;
  }
  env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = '1';
  env.ENABLE_CLAUDEAI_MCP_SERVERS = 'false';
  return env;
}

function writeMcpConfig(file, { gameUrl, outDir, closed, imgWidth }) {
  const env = { PLAYTEST_GAME_URL: gameUrl, PLAYTEST_OUT_DIR: outDir };
  if (imgWidth) env.PLAYTEST_IMG_WIDTH = String(imgWidth);
  if (closed) env.PLAYTEST_CLOSED = '1';
  writeFileSync(
    file,
    JSON.stringify(
      { mcpServers: { [GAME_SERVER]: { type: 'stdio', command: process.execPath, args: [join(here, 'gameServer.mjs')], env } } },
      null,
      2,
    ),
  );
}

/**
 * Run one `claude -p` call; stream its events to `transcript`, check isolation
 * on the init event, and kill it on a breach or a time-out.
 */
/** Fold one stream-json event into the run's record. @returns true when isolation failed */
function recordEvent(ev, out) {
  if (ev.session_id) out.sessionId = ev.session_id;
  if (ev.type === 'result') out.result = ev;
  if (ev.type === 'assistant') {
    const t = (ev.message?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    if (t) out.lastText = t;
  }
  if (ev.type === 'system' && ev.subtype === 'init' && out.isolation === null) {
    out.isolation = checkInit(ev);
    out.apiKeySource = ev.apiKeySource;
    out.plugins = (ev.plugins ?? []).map((p) => p?.source ?? p?.name).filter(Boolean);
    return out.isolation.length > 0;
  }
  return false;
}

function parseLine(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

function runClaude({ args, prompt, cwd, transcript, timeoutMs, checkIsolation = true }) {
  return new Promise((resolveRun) => {
    const child = spawn(claudePath(), args, { cwd, env: testerEnv(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const out = {
      sessionId: null,
      isolation: null,
      apiKeySource: null,
      plugins: [],
      result: null,
      lastText: '',
      stderr: '',
      killed: null,
    };
    let buf = '';
    const kill = (why) => {
      if (!out.killed) out.killed = why;
      child.kill();
    };
    const timer = setTimeout(() => kill('timeout'), timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buf += chunk;
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines.map((l) => l.trim()).filter(Boolean)) {
        appendFileSync(transcript, line + '\n');
        const ev = parseLine(line);
        if (ev && recordEvent(ev, out) && checkIsolation) kill('isolation');
      }
    });
    child.stderr.on('data', (d) => (out.stderr += d));
    child.on('close', (code) => {
      clearTimeout(timer);
      out.code = code;
      resolveRun(out);
    });
    child.stdin.end(prompt);
  });
}

function parseDebrief(text) {
  const s = String(text ?? '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(s.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** An executable's absolute path, found on PATH once, so no later call resolves a bare name. */
function findOnPath(name) {
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', ''] : [''];
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    for (const ext of exts) {
      const candidate = join(dir, name + ext);
      if (dir && existsSync(candidate)) return candidate;
    }
  }
  throw new Error(`${name} not found on PATH`);
}

function readJsonl(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

// Testers start in an empty folder outside the user's home: Claude Code reads
// instruction files from every folder above its own, and the home holds the
// owner's .claude/CLAUDE.md.
const WORK_ROOT =
  process.env.PLAYTEST_WORK_ROOT ??
  (process.platform === 'win32' ? join(process.env.SystemDrive ?? 'C:', '\\', 'game-playtest') : join(tmpdir(), 'game-playtest'));

function testerFolder() {
  mkdirSync(WORK_ROOT, { recursive: true });
  const dir = mkdtempSync(join(WORK_ROOT, 'run-'));
  const above = instructionFilesAbove(dir);
  if (above.length) {
    throw new Error(`instruction files above the tester folder (${above.join(', ')}); set PLAYTEST_WORK_ROOT elsewhere`);
  }
  return dir;
}

/** The local account's names, for the probe's leak check; read at run time, never stored. */
function accountMarkers() {
  const git = (key) => {
    try {
      return execFileSync(findOnPath('git'), ['config', '--get', key], { cwd: repo, encoding: 'utf8' }).trim();
    } catch {
      return '';
    }
  };
  return [userInfo().username, git('user.name'), git('user.email')].filter(Boolean);
}

/**
 * Ask a tester-configured session to quote any context it was given. With
 * `control`, run it inside the repo with user settings on: the probe must
 * then find a leak, or it proves nothing.
 */
async function probe(roundDir, gameUrl, timeoutMs, { control = false, disabledPlugins, attempt = 1 } = {}) {
  const dir = join(roundDir, control ? 'probe-control' : `probe-${attempt}`);
  mkdirSync(dir, { recursive: true });
  const cwd = control ? repo : testerFolder();
  const systemPromptFile = join(dir, 'system-prompt.txt');
  const mcpConfigFile = join(dir, 'mcp.json');
  writeFileSync(systemPromptFile, PROBE_SYSTEM_PROMPT);
  writeMcpConfig(mcpConfigFile, { gameUrl, outDir: dir, closed: true });
  const run = await runClaude({
    args: claudeArgs({ model: 'sonnet', systemPromptFile, mcpConfigFile, maxTurns: 3, control, disabledPlugins }),
    prompt: PROBE_PROMPT,
    cwd,
    transcript: join(dir, 'transcript.jsonl'),
    timeoutMs,
    checkIsolation: !control,
  });
  const answer = run.lastText;
  const leaks = findLeaks(answer, accountMarkers());
  const report = {
    isolation: run.isolation,
    apiKeySource: run.apiKeySource,
    plugins: run.plugins,
    leaks,
    answer,
    killed: run.killed,
    stderr: run.stderr.slice(-2000),
  };
  writeFileSync(join(dir, 'probe.json'), JSON.stringify(report, null, 2));
  return report;
}

async function playOne({ roundDir, gameUrl, model, persona, opts }) {
  const name = `${model}-${persona}`;
  const dir = join(roundDir, name);
  mkdirSync(dir, { recursive: true });
  const cwd = testerFolder();
  const systemPromptFile = join(dir, 'system-prompt.txt');
  writeFileSync(systemPromptFile, systemPrompt(persona));
  const timeoutMs = opts.timeoutMin * 60_000;
  const started = Date.now();

  const playMcp = join(dir, 'mcp-play.json');
  writeMcpConfig(playMcp, { gameUrl, outDir: dir, closed: false, imgWidth: opts.imgWidth });
  log(`${name}: playing (up to ${opts.turns} turns)`);
  const play = await runClaude({
    args: claudeArgs({ model, systemPromptFile, mcpConfigFile: playMcp, maxTurns: opts.turns, disabledPlugins: opts.disabledPlugins }),
    prompt: PLAY_PROMPT,
    cwd,
    transcript: join(dir, 'transcript.jsonl'),
    timeoutMs,
  });

  let debrief = null;
  let debriefRun = null;
  if (play.sessionId && play.killed !== 'isolation') {
    log(`${name}: debrief`);
    const debriefMcp = join(dir, 'mcp-debrief.json');
    writeMcpConfig(debriefMcp, { gameUrl, outDir: dir, closed: true });
    debriefRun = await runClaude({
      args: claudeArgs({
        model,
        systemPromptFile,
        mcpConfigFile: debriefMcp,
        maxTurns: 3,
        resume: play.sessionId,
        disabledPlugins: opts.disabledPlugins,
      }),
      prompt: DEBRIEF_PROMPT,
      cwd,
      transcript: join(dir, 'debrief-transcript.jsonl'),
      timeoutMs: 10 * 60_000,
    });
    debrief = parseDebrief(debriefRun.lastText);
  }

  const actions = readJsonl(join(dir, 'actions.jsonl'));
  const quitEntry = actions.find((a) => a.tool === 'quit');
  const lastTruth = [...actions].reverse().find((a) => a.truth)?.truth ?? null;
  const summary = {
    model,
    persona,
    imgWidth: opts.imgWidth,
    minutes: Math.round((Date.now() - started) / 6000) / 10,
    ended: quitEntry ? 'quit' : play.killed ?? play.result?.subtype ?? `exit ${play.code}`,
    quitReason: quitEntry?.reason ?? null,
    isolation: play.isolation,
    turns: play.result?.num_turns ?? null,
    estCostUsd: (play.result?.total_cost_usd ?? 0) + (debriefRun?.result?.total_cost_usd ?? 0),
    actions: actions.filter((a) => a.tool !== 'note' && a.tool !== 'quit').length,
    notes: actions.filter((a) => a.tool === 'note').map((a) => ({ step: a.step, text: a.text })),
    lastTruth,
    debrief,
    debriefRaw: debrief ? undefined : debriefRun?.lastText ?? null,
    stderr: play.stderr ? play.stderr.slice(-2000) : undefined,
  };
  writeFileSync(join(dir, 'summary.json'), JSON.stringify(summary, null, 2));
  log(`${name}: done (${summary.ended}, ${summary.actions} actions, ${summary.notes.length} notes)`);
  return summary;
}

function log(msg) {
  process.stdout.write(`[playtest ${new Date().toISOString().slice(11, 19)}] ${msg}\n`);
}

async function pool(items, size, fn) {
  const results = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.max(1, size) }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await fn(items[i]);
      }
    }),
  );
  return results;
}

/**
 * Probe the tester setup. When the only problem is a plugin that loaded
 * anyway (Claude Code adds built-in ones between versions), switch it off
 * and probe again; anything else stands.
 */
async function probeUntilPluginsOff(roundDir, gameUrl) {
  const disabledPlugins = [...DEFAULT_DISABLED_PLUGINS];
  for (let attempt = 1; ; attempt++) {
    const report = await probe(roundDir, gameUrl, 10 * 60_000, { disabledPlugins, attempt });
    const onlyPlugins = report.isolation?.length > 0 && report.isolation.every((s) => s.startsWith('plugins loaded:'));
    const fresh = report.plugins.filter((p) => !disabledPlugins.includes(p));
    if (!onlyPlugins || !fresh.length || attempt >= 3) return { report, disabledPlugins };
    log(`probe: switching off plugins that still loaded: ${fresh.join(', ')}`);
    disabledPlugins.push(...fresh);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const html = join(repo, 'dist', 'index.html');
  if (!existsSync(html)) throw new Error('dist/index.html is missing: run `npm run build` first');
  const gameUrl = pathToFileURL(html).href;
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  const roundDir = join(repo, '.prompts', 'playtest', stamp);
  mkdirSync(roundDir, { recursive: true });
  log(`round ${roundDir}`);

  const c = await probe(roundDir, gameUrl, 10 * 60_000, { control: true });
  log(`probe control (user settings on, in the repo): leaks ${c.leaks.length ? c.leaks.join(', ') : 'none'}`);
  if (!c.leaks.length) {
    log('the probe found nothing even with user settings on, so it cannot vouch for isolation: no runs started');
    process.exitCode = 1;
    return;
  }
  const { report: p, disabledPlugins } = await probeUntilPluginsOff(roundDir, gameUrl);
  opts.disabledPlugins = disabledPlugins;
  // A subscription login always attaches the account's email to the context
  // (only API-key --bare mode drops it). It says nothing about the game, so it
  // is accepted and recorded; any instruction or repo marker stops the round.
  const blocking = p.leaks.filter((l) => l !== 'account name');
  log(
    `probe: isolation ${p.isolation?.length ? p.isolation.join('; ') : 'ok'}; ` +
      `leaks ${blocking.length ? blocking.join(', ') : 'none'}` +
      (p.leaks.includes('account name') ? ' (account email present, as on every subscription login)' : ''),
  );
  if (p.isolation === null || p.isolation.length || blocking.length || p.killed) {
    log('isolation probe failed: no runs started (see probe/probe.json)');
    process.exitCode = 1;
    return;
  }
  if (opts.probeOnly) return;

  const jobs = opts.models.flatMap((model) => opts.personas.map((persona) => ({ model, persona })));
  const summaries = await pool(jobs, opts.concurrency, (job) =>
    playOne({ roundDir, gameUrl, ...job, opts }).catch((err) => ({ ...job, ended: `harness error: ${err?.message ?? err}` })),
  );
  writeFileSync(join(roundDir, 'round.json'), JSON.stringify({ opts, summaries }, null, 2));
  log(`round done: ${join(roundDir, 'round.json')}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    await main();
  } catch (err) {
    process.stderr.write(`${err?.stack ?? err}\n`);
    process.exit(1);
  }
}
