// SessionStart (startup, clear): tell the owner when an unclaimed handoff note is waiting, from the
// local copy of origin/handoffs (no fetch: a session start never waits on the network or a login).
// Shown to the owner only, never to Claude.
// Stop hook, two checks, both held while background work is running (below). A reply that sends the owner to /clear or /handoff resume goes back to
// Claude unless an unclaimed note is published (below). And once the conversation passes the handoff line (handoffLine, below), send Claude back to write the handoff
// before it finishes the turn. CLAUDE.md's "the session has run long" never fired on judgement
// alone: sessions ran to auto-compaction first. Fires once per session, and again only after the
// context drops below the line (a compaction) and climbs past it once more. Exit 2 feeds the reason
// to Claude; any other path exits 0 silently.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { openNotes } from '../skills/handoff/notes.mjs';

const HANDOFF_AT = 240_000; // the handoff line, set apart from the compact window; CLAUDE_HANDOFF_LINE overrides it
const NOTE_ROOM = 60_000; // never later than this before the window: compaction starts ~33k early, the note needs the rest
const GROWTH = 50_000;

let input;
try {
  input = JSON.parse(readFileSync(0, 'utf8'));
} catch {
  process.exit(0);
}
if (input?.hook_event_name === 'SessionStart') {
  const cwd = input.cwd || process.cwd();
  const out = {};
  let notes = [];
  try {
    notes = openNotes(cwd);
  } catch {
    notes = [];
  }
  if (notes.length > 0) {
    out.systemMessage =
      notes.length === 1
        ? `Open handoff note: ${notes[0].name}. Type /handoff resume to continue it.`
        : `${notes.length} open handoff notes, newest ${notes[0].name}. Type /handoff resume to pick one.`;
  }
  if (Object.keys(out).length > 0) process.stdout.write(JSON.stringify(out));
  process.exit(0);
}
if (input?.stop_hook_active || !input?.transcript_path || !input?.session_id) process.exit(0);

let entries;
try {
  entries = readFileSync(input.transcript_path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
} catch {
  process.exit(0);
}

// A turn that ends by sending the owner to /clear or /handoff resume needs a note `list` will
// offer: published by this session after its last commit, with no Resumed: line. Sessions that
// resumed a note, worked on, and republished that claimed note sent the owner to an empty list.
// Only the reply's closing instruction counts ("After `/clear`, type `/handoff resume`"), not a
// reply that explains the workflow ("if Claude tells you to /clear or /handoff resume").
const closing = lastAssistantText(entries).trim().split(/\n\s*\n/).slice(-2).join('\n');
const CLEAR = '`?/clear`?';
const sendsToClear = new RegExp(
  `${CLEAR}[^.\\n]{0,40}?\\b(then|and)\\b[^.\\n]{0,30}(/handoff resume|fresh session)` +
    `|\\b(after|with|suggest|ready to|to continue[:,]?|to start it[:,]?)\\s+(type\\s+|run\\s+)?${CLEAR}`,
  'i',
);
// Background work still running (a push and its gates, a test run, an agent) makes any note written
// now say "running" and sends the next session to check it. Hold the size nudge until the turn that
// follows its notification, and stop a reply that sends the owner to /clear before it lands.
const running = runningInBackground(entries);
if (running.length > 0) {
  if (sendsToClear.test(closing)) {
    process.stderr.write(
      `Your reply sends the owner to /clear, but background work is still running: ${running.join('; ')}. ` +
        `End the turn saying what it waits on; when its notification arrives, report the result and ` +
        `write or update the note with it, so the next session has nothing to check.\n`,
    );
    process.exit(2);
  }
  process.exit(0);
}

if (sendsToClear.test(closing) && !publishedOpenNote(entries)) {
  process.stderr.write(
    `Your reply sends the owner to /clear or /handoff resume, but this session has published no ` +
      `unclaimed note since its last commit, so the next session's \`notes.mjs list\` finds nothing. ` +
      `Run the handoff skill's write branch now (a new note; a note you resumed stays claimed), then ` +
      `tell the owner. When the reply only explains the workflow, or \`notes.mjs list\` already shows ` +
      `the note it points to, end the turn as it is.\n`,
  );
  process.exit(2);
}

// Context size: what the latest model call read, cached or not; the session's first call read the start size.
const calls = entries.filter((e) => e.type === 'assistant' && e.message?.usage);
const context = calls.length > 0 ? tokens(calls.at(-1).message.usage) : 0;
const window = compactWindow(entries);
const start = calls.length > 0 ? tokens(calls[0].message.usage) : 0;
const LIMIT = handoffLine(window, start);

const marker = join(tmpdir(), 'yodc-handoff-nudge', input.session_id.replace(/[^\w-]/g, ''));
if (context < LIMIT) {
  rmSync(marker, { force: true });
  process.exit(0);
}
if (existsSync(marker)) process.exit(0);

// A handoff written this turn already did the job; a resume (list, claim) did not.
const toolUses = entries
  .slice(lastOwnerMessage(entries) + 1)
  .flatMap((e) => (e.type === 'assistant' && Array.isArray(e.message?.content) ? e.message.content : []))
  .filter((part) => part?.type === 'tool_use');
const handedOff = toolUses.some(
  (part) =>
    (part.name === 'Skill' &&
      String(part.input?.skill ?? '').endsWith('handoff') &&
      !String(part.input?.args ?? '').trim().startsWith('resume')) ||
    /notes\.mjs"?\s+publish\b/.test(String(part.input?.command ?? '')),
);

mkdirSync(join(tmpdir(), 'yodc-handoff-nudge'), { recursive: true });
writeFileSync(marker, String(context));
if (handedOff) process.exit(0);

process.stderr.write(
  `The conversation is ${Math.round(context / 1000)}k tokens, past the ${Math.round(LIMIT / 1000)}k handoff line ` +
    `(${HANDOFF_AT / 1000}k or ${GROWTH / 1000}k past the ${Math.round(start / 1000)}k this session started at, whichever ` +
    `is later, held ${NOTE_ROOM / 1000}k under the ${Math.round(window / 1000)}k auto-compact window; CLAUDE.md, ` +
    `Sessions: the session has run long). Before ending this turn, run the handoff skill's ` +
    `write branch. A question this turn was about to ask the owner goes under Decide first; work in ` +
    `progress stays uncommitted and listed, as the skill says.\n`,
);
process.exit(2);

function tokens(usage) {
  return (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
}

// The handoff line: its own setting (CLAUDE_HANDOFF_LINE, else 240k), not a share of the compact window. It moves
// later to sit GROWTH past the session's start, and earlier to leave NOTE_ROOM before the window. The window wins:
// a session starting within GROWTH + NOTE_ROOM of the window gets the line NOTE_ROOM under the window.
// In step with root's copy (C:\Antigravity\.claude\hooks\handoff-nudge.mjs).
function handoffLine(window, start, env = process.env) {
  const own = Number(env.CLAUDE_HANDOFF_LINE) > 0 ? Number(env.CLAUDE_HANDOFF_LINE) : HANDOFF_AT;
  return Math.min(Math.max(own, start + GROWTH), window - NOTE_ROOM);
}

// The auto-compact window this session really has: the env var (.claude/settings.json sets 300k), else the user
// settings' per-model `modelSettings.<model>.autoCompactWindow` for the model of the latest call, else Claude
// Code's 200k default.
function compactWindow(list, env = process.env, settingsPath = join(homedir(), '.claude', 'settings.json')) {
  const fromEnv = Number(env.CLAUDE_CODE_AUTO_COMPACT_WINDOW);
  if (fromEnv > 0) return fromEnv;
  const model = list.findLast((e) => e.type === 'assistant' && e.message?.model)?.message.model;
  if (model) {
    try {
      const settings = JSON.parse(readFileSync(settingsPath, 'utf8'));
      const base = String(model).replace(/\[.*\]$/, '');
      const n = Number(settings.modelSettings?.[model]?.autoCompactWindow ?? settings.modelSettings?.[base]?.autoCompactWindow);
      if (n > 0) return n;
    } catch {
      // unreadable settings: fall through to the default
    }
  }
  return 200_000;
}

// Calls started in the background (a Bash or PowerShell run_in_background, an async Agent) whose
// <task-notification>, naming the call's <tool-use-id>, has not arrived. A launch older than
// STALE_MS counts as finished: a task that was stopped or lost never notifies.
function runningInBackground(list) {
  const STALE_MS = 2 * 60 * 60 * 1000;
  const calls = new Map();
  const started = new Set();
  const finished = new Set();
  for (const e of list) {
    const content = e.message?.content;
    if (e.type === 'assistant' && Array.isArray(content)) {
      for (const part of content) {
        if (part?.type === 'tool_use') {
          calls.set(part.id, {
            what: part.input?.description ?? part.name,
            at: Date.parse(e.timestamp ?? ''),
            shell: part.input?.run_in_background === true,
            agent: part.name === 'Agent' || part.name === 'Task',
          });
        }
      }
    }
    if (e.type === 'user' && Array.isArray(content)) {
      for (const part of content) {
        if (part?.type !== 'tool_result') continue;
        // Judge by the launching call and the result's opening words: a foreground command's output
        // can contain these phrases (a grep of a transcript does).
        const call = calls.get(part.tool_use_id);
        const text = (Array.isArray(part.content) ? part.content.map((x) => x?.text ?? '').join('') : String(part.content ?? '')).trimStart();
        if ((call?.shell && text.startsWith('Command running in background')) || (call?.agent && text.startsWith('Async agent launched'))) {
          started.add(part.tool_use_id);
        }
      }
    }
    const raw = JSON.stringify(e);
    if (raw.includes('task-notification')) {
      for (const m of raw.matchAll(/<tool-use-id>(toolu_\w+)<\/tool-use-id>/g)) finished.add(m[1]);
    }
  }
  const now = Date.now();
  return [...started]
    .filter((id) => !finished.has(id))
    .map((id) => calls.get(id))
    .filter((call) => call && !(now - call.at > STALE_MS))
    .map((call) => call.what);
}

function lastAssistantText(list) {
  for (let i = list.length - 1; i >= 0; i--) {
    const content = list[i].type === 'assistant' && list[i].message?.content;
    if (!Array.isArray(content)) continue;
    const text = content.filter((part) => part?.type === 'text').map((part) => part.text).join('\n');
    if (text) return text;
  }
  return '';
}

// The latest `notes.mjs publish` after the latest `git commit` printed `pushed` or `unchanged`
// for a note that, on the local copy of origin/handoffs, carries no Resumed: line.
function publishedOpenNote(list) {
  const results = new Map();
  for (const e of list) {
    if (e.type !== 'user' || !Array.isArray(e.message?.content)) continue;
    for (const part of e.message.content) {
      if (part?.type !== 'tool_result') continue;
      const c = part.content;
      results.set(part.tool_use_id, Array.isArray(c) ? c.map((x) => x?.text ?? '').join('') : String(c ?? ''));
    }
  }
  let name = null;
  for (const e of list) {
    if (e.type !== 'assistant' || !Array.isArray(e.message?.content)) continue;
    for (const part of e.message.content) {
      const command = part?.type === 'tool_use' ? String(part.input?.command ?? '') : '';
      if (/notes\.mjs"?\s+publish\b/.test(command)) {
        const out = results.get(part.id) ?? '';
        const m = out.match(/pushed (\S+\.md) to origin|unchanged: (\S+\.md) is already/);
        if (m) name = m[1] ?? m[2];
      } else if (/\bgit\s+commit\b/.test(command)) {
        name = null;
      }
    }
  }
  if (!name) return false;
  try {
    const note = execFileSync('git', ['show', `refs/remotes/origin/handoffs:${name}`], {
      cwd: input.cwd || process.cwd(),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return !/^Resumed:/m.test(note);
  } catch {
    return false;
  }
}

function lastOwnerMessage(list) {
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i];
    if (e.type !== 'user' || e.isMeta) continue;
    const content = e.message?.content;
    if (typeof content === 'string') return i;
    if (Array.isArray(content) && content.some((part) => part?.type === 'text')) return i;
  }
  return -1;
}
