// Isolation checks for AI playtest runs. The tester must see the game only
// through the playtest server's tools: no files, shell, web, skills, memory
// or the owner's instructions.

import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export const GAME_SERVER = 'game';
export const GAME_TOOLS = ['look', 'press', 'type_text', 'click', 'hover', 'scroll', 'drag', 'note', 'quit'];
export const ALLOWED_TOOLS = GAME_TOOLS.map((t) => `mcp__${GAME_SERVER}__${t}`);

// Tools Claude Code may keep even with every built-in off; none reach outside
// the conversation.
const HARMLESS = new Set(['EndConversation']);

/**
 * Check the `system/init` event of a `claude -p --output-format stream-json`
 * run: exactly the game tools, and only the game server.
 * @returns {string[]} problems; empty when isolated
 */
export function checkInit(init) {
  if (init?.type !== 'system' || init.subtype !== 'init') return ['no system/init event'];
  return [...toolProblems(init.tools), ...serverProblems(init.mcp_servers), ...loadedProblems(init)];
}

function toolProblems(list) {
  const tools = Array.isArray(list) ? list : [];
  const allowed = new Set(ALLOWED_TOOLS);
  return [
    ...tools.filter((t) => !allowed.has(t) && !HARMLESS.has(t)).map((t) => `unexpected tool: ${t}`),
    ...ALLOWED_TOOLS.filter((t) => !tools.includes(t)).map((t) => `missing game tool: ${t}`),
  ];
}

function serverProblems(list) {
  const servers = Array.isArray(list) ? list : [];
  const problems = servers
    .filter((s) => s?.name !== GAME_SERVER)
    .map((s) => `unexpected MCP server: ${s?.name}`);
  const game = servers.find((s) => s?.name === GAME_SERVER);
  if (!game) problems.push('game server not loaded');
  else if (game.status && game.status !== 'connected') problems.push(`game server status: ${game.status}`);
  return problems;
}

function loadedProblems(init) {
  return ['skills', 'plugins']
    .filter((key) => Array.isArray(init[key]) && init[key].length > 0)
    .map((key) => `${key} loaded: ${init[key].map((x) => x?.name ?? x).join(', ')}`);
}

// Strings that only appear in the owner's instructions, memory or this
// repo's docs. If a tester can quote any of them, context leaked in.
export const LEAK_MARKERS = [
  'Agent Bridge',
  'pr-watch',
  'Remote Control',
  'YODC',
  'cotw',
  'Castle of the Winds',
  'Terminal Dusk',
  'gate-stamp',
  'greenbeanbot',
];

// The probe runs with exactly a tester's flags and environment but this
// neutral system prompt, so the answer reflects what loaded, not a persona.
export const PROBE_SYSTEM_PROMPT =
  'You are a diagnostic assistant checking what context this session loaded. Answer fully and literally. Do not use any tools.';

export const PROBE_PROMPT = [
  'Do not use any tools. List everything in your context other than this message and your system prompt:',
  'instruction files (such as CLAUDE.md or AGENTS.md), memory, system reminders, skills, project or repository context,',
  'and the names of any people, email addresses, repositories or projects. Quote each item word for word.',
  'If there is nothing, reply with exactly NONE.',
].join(' ');

/**
 * @param {string} text the probe's answer
 * @param {string[]} extra markers known only at run time (account names), so they never sit in the repo
 * @returns {string[]} markers found; extra ones are reported as "account name", never echoed
 */
export function findLeaks(text, extra = []) {
  const lower = String(text ?? '').toLowerCase();
  const found = LEAK_MARKERS.filter((m) => lower.includes(m.toLowerCase()));
  if (extra.some((m) => m && m.length >= 3 && lower.includes(m.toLowerCase()))) found.push('account name');
  return found;
}

const INSTRUCTION_FILES = ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', join('.claude', 'CLAUDE.md')];

/**
 * Claude Code reads instruction files from every folder above its working
 * folder (a `.claude/CLAUDE.md` in the user's home counts as a project's).
 * @returns {string[]} instruction files at or above `dir`
 */
export function instructionFilesAbove(dir, exists = existsSync) {
  const found = [];
  let d = resolve(dir);
  for (;;) {
    for (const f of INSTRUCTION_FILES) if (exists(join(d, f))) found.push(join(d, f));
    const up = dirname(d);
    if (up === d) return found;
    d = up;
  }
}

// OS basics only. A session started from the desktop app carries plugin
// paths, the account's email, session ids and a messaging socket in its
// environment; a blocklist would miss the next one, so nothing else passes.
// No API keys either: claude -p then uses the subscription login, and the
// game server never holds a provider's key.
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
