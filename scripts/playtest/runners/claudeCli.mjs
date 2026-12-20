// The claude-cli runner: each tester is a sandboxed `claude -p` on the
// owner's Claude subscription, whose only tools are the game server's.
//
// Isolation, checked on every run rather than assumed:
//  - built-in tools off (--tools ""), skills and commands off, permission prompts denied;
//  - only the game server (--strict-mcp-config); user settings, hooks and
//    plugins off; auto memory off; an allowlisted environment (no API key,
//    so the subscription login is used);
//  - an empty folder outside the user's home, with no instruction file above it;
//  - the run's system/init event must list exactly the game tools (checkInit);
//  - a probe asks a tester-configured session to quote any context it was
//    given; a marker from the owner's instructions or this repo aborts the
//    round (findLeaks). A control probe with user settings on must find one.

import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ALLOWED_TOOLS,
  GAME_SERVER,
  PROBE_PROMPT,
  PROBE_SYSTEM_PROMPT,
  checkInit,
  findLeaks,
  instructionFilesAbove,
  testerEnv,
} from '../isolation.mjs';
import { DEBRIEF_PROMPT, playPrompt } from '../personas.mjs';
import { GAME_SERVER_SCRIPT, findOnPath, gameServerVars, log, parseDebrief } from '../session.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
let claudeBin = null;
const claudePath = () => (claudeBin ??= findOnPath('claude'));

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

function writeMcpConfig(file, vars) {
  writeFileSync(
    file,
    JSON.stringify(
      { mcpServers: { [GAME_SERVER]: { type: 'stdio', command: process.execPath, args: [GAME_SERVER_SCRIPT], env: gameServerVars(vars) } } },
      null,
      2,
    ),
  );
}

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

/**
 * Run one `claude -p` call; stream its events to `transcript`, check isolation
 * on the init event, and kill it on a breach or a time-out.
 */
export function runClaude({ args, prompt, cwd, transcript, timeoutMs, checkIsolation = true }) {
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
    const take = (line) => {
      appendFileSync(transcript, line + '\n');
      const ev = parseLine(line);
      if (ev && recordEvent(ev, out) && checkIsolation) kill('isolation');
    };
    const timer = setTimeout(() => kill('timeout'), timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buf += chunk;
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines.map((l) => l.trim()).filter(Boolean)) take(line);
    });
    child.stderr.on('data', (d) => (out.stderr += d));
    child.on('close', (code) => {
      clearTimeout(timer);
      // The last event (the result) may arrive without a closing newline.
      if (buf.trim()) take(buf.trim());
      buf = '';
      out.code = code;
      resolveRun(out);
    });
    child.stdin.end(prompt);
  });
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
    rmSync(dir, { recursive: true, force: true });
    throw new Error(`instruction files above the tester folder (${above.join(', ')}); set PLAYTEST_WORK_ROOT elsewhere`);
  }
  return dir;
}

const removeFolder = (dir) => {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // a folder still held by a dying process is left for the next clean-up
  }
};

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
async function probe(roundDir, gameUrl, { model, control = false, disabledPlugins, attempt = 1 }) {
  const dir = join(roundDir, control ? 'probe-control' : `probe-${attempt}`);
  mkdirSync(dir, { recursive: true });
  const cwd = control ? repo : testerFolder();
  try {
    const systemPromptFile = join(dir, 'system-prompt.txt');
    const mcpConfigFile = join(dir, 'mcp.json');
    writeFileSync(systemPromptFile, PROBE_SYSTEM_PROMPT);
    writeMcpConfig(mcpConfigFile, { gameUrl, outDir: dir, closed: true });
    const run = await runClaude({
      args: claudeArgs({ model, systemPromptFile, mcpConfigFile, maxTurns: 3, control, disabledPlugins }),
      prompt: PROBE_PROMPT,
      cwd,
      transcript: join(dir, 'transcript.jsonl'),
      timeoutMs: 10 * 60_000,
      checkIsolation: !control,
    });
    const answer = run.lastText;
    const leaks = findLeaks(answer, accountMarkers());
    const report = {
      model,
      isolation: run.isolation,
      apiKeySource: run.apiKeySource,
      plugins: run.plugins,
      leaks,
      answer,
      killed: run.killed,
      stderr: run.stderr.slice(-2000),
    };
    const reportPath = join(dir, 'probe.json');
    writeFileSync(reportPath, JSON.stringify(report, null, 2));
    return { ...report, reportPath };
  } finally {
    if (!control) removeFolder(cwd);
  }
}

/**
 * Probe the tester setup. When the only problem is a plugin that loaded
 * anyway (Claude Code adds built-in ones between versions), switch it off
 * and probe again; anything else stands.
 */
async function probeUntilPluginsOff(roundDir, gameUrl, model) {
  const disabledPlugins = [...DEFAULT_DISABLED_PLUGINS];
  for (let attempt = 1; ; attempt++) {
    const report = await probe(roundDir, gameUrl, { model, disabledPlugins, attempt });
    const onlyPlugins = report.isolation?.length > 0 && report.isolation.every((s) => s.startsWith('plugins loaded:'));
    const fresh = report.plugins.filter((p) => !disabledPlugins.includes(p));
    if (!onlyPlugins || !fresh.length || attempt >= 3) return { report, disabledPlugins };
    log(`probe: switching off plugins that still loaded: ${fresh.join(', ')}`);
    disabledPlugins.push(...fresh);
  }
}

/**
 * The control probe, then the tester probe.
 * @returns {Promise<{ ok: boolean, disabledPlugins: string[] }>}
 */
export async function verifyIsolation(roundDir, gameUrl, model) {
  const c = await probe(roundDir, gameUrl, { model, control: true });
  log(`probe control (${model}, user settings on, in the repo): leaks ${c.leaks.length ? c.leaks.join(', ') : 'none'}`);
  if (!c.leaks.length) {
    log('the probe found nothing even with user settings on, so it cannot vouch for isolation: no runs started');
    return { ok: false, disabledPlugins: [] };
  }
  const { report: p, disabledPlugins } = await probeUntilPluginsOff(roundDir, gameUrl, model);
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
    log(`isolation probe failed: no runs started (see ${p.reportPath})`);
    return { ok: false, disabledPlugins };
  }
  return { ok: true, disabledPlugins };
}

/**
 * Play one session through `claude -p`, then resume it for the debrief.
 * @returns {Promise<import('./types').PlaySessionResult>}
 */
export async function playClaudeCli({ dir, gameUrl, model, systemPromptFile, opts }) {
  const cwd = testerFolder();
  try {
    const playMcp = join(dir, 'mcp-play.json');
    writeMcpConfig(playMcp, { gameUrl, outDir: dir, imgWidth: opts.imgWidth, stallLimit: opts.stallLimit, plant: opts.plant, start: opts.start });
    const play = await runClaude({
      args: claudeArgs({ model, systemPromptFile, mcpConfigFile: playMcp, maxTurns: opts.turns, disabledPlugins: opts.disabledPlugins }),
      prompt: playPrompt(opts.goal),
      cwd,
      transcript: join(dir, 'transcript.jsonl'),
      timeoutMs: opts.timeoutMin * 60_000,
    });

    let debriefRun = null;
    if (play.sessionId && play.killed !== 'isolation') {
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
    }
    const debrief = parseDebrief(debriefRun?.lastText);
    return {
      ended: play.killed ?? play.result?.subtype ?? `exit ${play.code}`,
      turns: play.result?.num_turns ?? null,
      estCostUsd: (play.result?.total_cost_usd ?? 0) + (debriefRun?.result?.total_cost_usd ?? 0),
      isolation: play.isolation ?? ['no system/init event'],
      debrief,
      debriefRaw: debrief ? null : debriefRun?.lastText ?? null,
      stderr: play.stderr ? play.stderr.slice(-2000) : undefined,
    };
  } finally {
    removeFolder(cwd);
  }
}
