// API runners: a tester played straight through a provider's HTTP API
// (Anthropic, OpenAI-compatible, Gemini) with fetch, no SDK. The game is the
// same gameServer.mjs, reached through mcpClient.mjs, so screenshots, truth
// logging, network blocking and click scaling match the claude-cli runner.
//
// Isolated by construction: the only context is the persona's system prompt,
// the play prompt and the game tools; nothing from the owner's machine is
// loaded. The provider's key stays in this process, never the game server's.
//
// Older screenshots are replaced with a line of text before each request
// (--keep-screenshots), so a long session doesn't resend every image.

import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { GAME_TOOLS, testerEnv } from '../isolation.mjs';
import { spawnGameServer } from '../mcpClient.mjs';
import { DEBRIEF_PROMPT, playPrompt } from '../personas.mjs';
import { gameServerVars, parseDebrief } from '../session.mjs';

export const OMITTED_SCREENSHOT = '[Earlier screenshot omitted to save context]';
const MAX_TOKENS = 4096;
const DEBRIEF_TIMEOUT_MS = 10 * 60_000;
const RETRIES = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- Screenshot pruning ----------------------------------------------------

const isImage = (b) => !!b && typeof b === 'object' && (b.type === 'image' || b.type === 'image_url' || 'inlineData' in b);
function blockKey(m) {
  if (Array.isArray(m?.content)) return 'content';
  if (Array.isArray(m?.parts)) return 'parts';
  return null;
}
const nested = (b) => b?.type === 'tool_result' && Array.isArray(b.content);

function countImages(blocks) {
  let n = 0;
  for (const b of blocks) {
    if (isImage(b)) n++;
    else if (nested(b)) n += countImages(b.content);
  }
  return n;
}

/**
 * Keep the newest `keepLast` screenshots and replace each older one with a
 * line of text. Images are counted in Anthropic (`{type:'image'}`, also inside
 * a tool_result), OpenAI (`{type:'image_url'}`) and Gemini (`{inlineData}`)
 * shapes; text, tool calls and their arguments are kept. The input is never
 * changed: changed messages are copies, the rest are the same objects.
 * `keepLast` 0 keeps everything.
 */
export function pruneOldScreenshots(messages, keepLast) {
  if (!Number.isFinite(keepLast) || keepLast <= 0) return messages;
  let total = 0;
  for (const m of messages) {
    const k = blockKey(m);
    if (k) total += countImages(m[k]);
  }
  let drop = total - keepLast;
  if (drop <= 0) return messages;

  const replace = (blocks, gemini) => {
    let changed = false;
    const out = blocks.map((b) => {
      if (drop <= 0) return b;
      if (isImage(b)) {
        drop--;
        changed = true;
        return gemini ? { text: OMITTED_SCREENSHOT } : { type: 'text', text: OMITTED_SCREENSHOT };
      }
      if (nested(b)) {
        const inner = replace(b.content, false);
        if (inner !== b.content) {
          changed = true;
          return { ...b, content: inner };
        }
      }
      return b;
    });
    return changed ? out : blocks;
  };

  return messages.map((m) => {
    if (drop <= 0) return m;
    const k = blockKey(m);
    if (!k) return m;
    const blocks = replace(m[k], k === 'parts');
    return blocks === m[k] ? m : { ...m, [k]: blocks };
  });
}

// ---- Providers ---------------------------------------------------------------

async function postJson(url, headers, body, signal) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal,
    });
    if (res.ok) return res.json();
    const detail = (await res.text()).slice(0, 600);
    if ((res.status === 429 || res.status >= 500) && attempt < RETRIES) {
      const after = Number(res.headers.get('retry-after')) * 1000;
      await sleep(Math.min(after > 0 ? after : 2000 * 2 ** attempt, 60_000));
      continue;
    }
    throw new Error(`HTTP ${res.status}: ${detail}`);
  }
}

const textOf = (result) =>
  (result?.content ?? [])
    .filter((c) => c?.type === 'text')
    .map((c) => c.text)
    .join('\n');
const imagesOf = (result) => (result?.content ?? []).filter((c) => c?.type === 'image');

/** Add a user text after the history, joining the last user turn when there is one. */
function appendUserText(messages, text, { key, block }) {
  const last = messages.at(-1);
  if (last?.role === 'user' && Array.isArray(last[key])) {
    return [...messages.slice(0, -1), { ...last, [key]: [...last[key], block(text)] }];
  }
  return [...messages, { role: 'user', [key]: [block(text)] }];
}

const isThinking = (b) => b?.type === 'thinking' || b?.type === 'redacted_thinking';

const anthropic = {
  keyEnv: 'ANTHROPIC_API_KEY',
  start: (prompt) => [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
  /**
   * Pruning rewrites earlier messages, and on models with preserved thinking a
   * thinking block is only valid while everything before it is unchanged.
   * Thinking may be left out from the newest end, so drop it from the turns
   * after the first rewritten message.
   */
  prepare(messages, keep) {
    const pruned = pruneOldScreenshots(messages, keep);
    if (pruned === messages) return messages;
    const first = pruned.findIndex((m, i) => m !== messages[i]);
    return pruned.map((m, i) =>
      i > first && m.role === 'assistant' && m.content.some(isThinking) ? { ...m, content: m.content.filter((b) => !isThinking(b)) } : m,
    );
  },
  async call({ model, system, tools, messages, toolChoice, signal, key }) {
    const res = await postJson(
      'https://api.anthropic.com/v1/messages',
      { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      {
        model,
        max_tokens: MAX_TOKENS,
        system,
        tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema })),
        tool_choice: { type: toolChoice },
        messages,
      },
      signal,
    );
    const content = res.content ?? [];
    const u = res.usage ?? {};
    return {
      message: content.length ? { role: 'assistant', content } : null,
      calls: content.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, args: b.input ?? {} })),
      text: content.filter((b) => b.type === 'text').map((b) => b.text).join('\n'),
      stop: res.stop_reason ?? null,
      usage: {
        inputTokens: u.input_tokens ?? 0,
        outputTokens: u.output_tokens ?? 0,
        cacheReadTokens: u.cache_read_input_tokens ?? 0,
        cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
      },
    };
  },
  results: (calls, results) => [
    {
      role: 'user',
      content: calls.map((c, i) => ({
        type: 'tool_result',
        tool_use_id: c.id,
        content: (results[i]?.content ?? []).map((b) =>
          b.type === 'image' ? { type: 'image', source: { type: 'base64', media_type: b.mimeType, data: b.data } } : { type: 'text', text: String(b.text ?? '') },
        ),
        ...(results[i]?.isError ? { is_error: true } : {}),
      })),
    },
  ],
  addText: (messages, text) => appendUserText(messages, text, { key: 'content', block: (t) => ({ type: 'text', text: t }) }),
};

const parseArgsJson = (s) => {
  try {
    const v = JSON.parse(s || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
};

const openai = {
  keyEnv: 'OPENAI_API_KEY',
  start: (prompt) => [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
  prepare: pruneOldScreenshots,
  async call({ model, system, tools, messages, toolChoice, signal, key }) {
    let base = process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1';
    while (base.endsWith('/')) base = base.slice(0, -1);
    const res = await postJson(
      `${base}/chat/completions`,
      { authorization: `Bearer ${key}` },
      {
        model,
        messages: [{ role: 'system', content: system }, ...messages],
        tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } })),
        tool_choice: toolChoice,
      },
      signal,
    );
    const choice = res.choices?.[0];
    const msg = choice?.message ?? {};
    const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
    const u = res.usage ?? {};
    return {
      message:
        msg.content || toolCalls.length
          ? { role: 'assistant', content: msg.content ?? null, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) }
          : null,
      calls: toolCalls.map((c) => ({ id: c.id, name: c.function?.name, args: parseArgsJson(c.function?.arguments) })),
      text: typeof msg.content === 'string' ? msg.content : '',
      stop: choice?.finish_reason ?? null,
      usage: {
        inputTokens: u.prompt_tokens ?? 0,
        outputTokens: u.completion_tokens ?? 0,
        cacheReadTokens: u.prompt_tokens_details?.cached_tokens ?? 0,
      },
    };
  },
  // A tool message carries text only, so the screens follow in one user message.
  results(calls, results) {
    const out = calls.map((c, i) => ({
      role: 'tool',
      tool_call_id: c.id,
      content: (results[i]?.isError ? 'Error. ' : '') + (textOf(results[i]) || (imagesOf(results[i]).length ? 'Done; the screen follows.' : 'Done.')),
    }));
    const images = results.flatMap(imagesOf);
    if (images.length) {
      out.push({
        role: 'user',
        content: [
          { type: 'text', text: images.length > 1 ? 'The screens after your actions, in order:' : 'The screen now:' },
          ...images.map((b) => ({ type: 'image_url', image_url: { url: `data:${b.mimeType};base64,${b.data}` } })),
        ],
      });
    }
    return out;
  },
  addText: (messages, text) => appendUserText(messages, text, { key: 'content', block: (t) => ({ type: 'text', text: t }) }),
};

/** Gemini's function parameters take an OpenAPI subset without additionalProperties. */
function geminiSchema(schema) {
  if (Array.isArray(schema)) return schema.map(geminiSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const out = {};
  for (const [k, v] of Object.entries(schema)) if (k !== 'additionalProperties') out[k] = geminiSchema(v);
  return out;
}

const gemini = {
  keyEnv: 'GEMINI_API_KEY',
  start: (prompt) => [{ role: 'user', parts: [{ text: prompt }] }],
  prepare: pruneOldScreenshots,
  async call({ model, system, tools, messages, toolChoice, signal, key }) {
    const res = await postJson(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      { 'x-goog-api-key': key },
      {
        systemInstruction: { parts: [{ text: system }] },
        contents: messages,
        tools: [
          { functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parameters: geminiSchema(t.inputSchema) })) },
        ],
        toolConfig: { functionCallingConfig: { mode: toolChoice === 'none' ? 'NONE' : 'AUTO' } },
        generationConfig: { maxOutputTokens: MAX_TOKENS },
      },
      signal,
    );
    const cand = res.candidates?.[0];
    // Sent back exactly as received: function calls carry thought signatures.
    const parts = cand?.content?.parts ?? [];
    const u = res.usageMetadata ?? {};
    return {
      message: parts.length ? { role: 'model', parts } : null,
      calls: parts.filter((p) => p.functionCall).map((p) => ({ id: p.functionCall.id, name: p.functionCall.name, args: p.functionCall.args ?? {} })),
      text: parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('\n'),
      stop: cand?.finishReason ?? res.promptFeedback?.blockReason ?? null,
      usage: {
        inputTokens: u.promptTokenCount ?? 0,
        outputTokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
        cacheReadTokens: u.cachedContentTokenCount ?? 0,
      },
    };
  },
  results: (calls, results) => [
    {
      role: 'user',
      parts: [
        ...calls.map((c, i) => ({
          functionResponse: {
            name: c.name,
            ...(c.id ? { id: c.id } : {}),
            response: results[i]?.isError
              ? { error: textOf(results[i]) || 'failed' }
              : { result: textOf(results[i]) || (imagesOf(results[i]).length ? 'Done; the screen follows.' : 'Done.') },
          },
        })),
        ...results.flatMap(imagesOf).map((b) => ({ inlineData: { mimeType: b.mimeType, data: b.data } })),
      ],
    },
  ],
  addText: (messages, text) => appendUserText(messages, text, { key: 'parts', block: (t) => ({ text: t }) }),
};

export const API_PROVIDERS = { 'anthropic-api': anthropic, 'openai-api': openai, 'gemini-api': gemini };

/** The env variable holding a runner's key, for the up-front check. */
export const apiKeyEnv = (runner) => API_PROVIDERS[runner]?.keyEnv;

// ---- One session ---------------------------------------------------------------

/** For transcript.jsonl: base64 screenshots become their size (the full shots are in shots/). */
const transcriptReplacer = (k, v) => {
  if (typeof v !== 'string') return v;
  if (k === 'data' && v.length > 1000) return `[base64 image, ${v.length} chars]`;
  if (k === 'url' && v.startsWith('data:') && v.length > 1000) return `[data URL image, ${v.length} chars]`;
  return v;
};

async function callTools(server, calls) {
  const results = [];
  for (const c of calls) {
    results.push(
      await server.callTool(c.name, c.args).catch((err) => ({ content: [{ type: 'text', text: `Error: ${err?.message ?? err}` }], isError: true })),
    );
  }
  return results;
}

/** The play loop over session `s`; returns why it ended. */
async function playLoop(s) {
  await s.server.initialize();
  // The game server offers only game tools; keep to the known list all the same.
  s.tools = (await s.server.listTools()).filter((t) => GAME_TOOLS.includes(t.name));
  for (;;) {
    if (s.turns >= s.opts.turns) return 'max_turns';
    const left = s.deadline - Date.now();
    if (left <= 0) return 'timeout';
    const reply = await s.ask('auto', AbortSignal.timeout(left));
    s.turns++;
    s.record({ role: 'assistant', turn: s.turns, stop: reply.stop, usage: reply.usage, message: reply.message });
    if (reply.message) s.messages.push(reply.message);
    if (!reply.calls.length) return `stopped: ${reply.stop ?? 'no tool call'}`;
    const replies = s.api.results(reply.calls, await callTools(s.server, reply.calls));
    s.record({ role: 'tools', turn: s.turns, messages: replies });
    s.messages.push(...replies);
    if (reply.calls.some((c) => c.name === 'quit')) return 'quit';
  }
}

/** One last turn in the same conversation, tool calls off. */
async function debriefTurn(s) {
  try {
    s.messages = s.api.addText(s.messages, DEBRIEF_PROMPT);
    s.record({ role: 'user', content: DEBRIEF_PROMPT });
    const reply = await s.ask('none', AbortSignal.timeout(DEBRIEF_TIMEOUT_MS));
    s.record({ role: 'assistant', debrief: true, usage: reply.usage, message: reply.message });
    const debrief = parseDebrief(reply.text);
    return { debrief, debriefRaw: debrief ? null : reply.text };
  } catch (err) {
    return { debrief: null, debriefRaw: `debrief failed: ${err?.message ?? err}` };
  }
}

/**
 * Play one session through a provider's API, then debrief in the same
 * conversation with tool calls turned off.
 * @returns {Promise<import('./types').PlaySessionResult>}
 */
export async function playApi({ runner, dir, gameUrl, model, system, opts }) {
  const api = API_PROVIDERS[runner];
  if (!api) throw new Error(`Unknown API runner: ${runner}`);
  const key = process.env[api.keyEnv];
  if (!key) throw new Error(`${api.keyEnv} is not set`);
  const transcript = join(dir, 'transcript.jsonl');
  const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  const keep = opts.keepScreenshots ?? 0;
  const s = {
    api,
    opts,
    server: spawnGameServer({ ...testerEnv(), ...gameServerVars({ gameUrl, outDir: dir, imgWidth: opts.imgWidth, stallLimit: opts.stallLimit, plant: opts.plant, start: opts.start }) }),
    deadline: Date.now() + opts.timeoutMin * 60_000,
    messages: api.start(playPrompt(opts.goal)),
    tools: [],
    turns: 0,
    record: (ev) => appendFileSync(transcript, JSON.stringify({ t: new Date().toISOString(), ...ev }, transcriptReplacer) + '\n'),
    async ask(toolChoice, signal) {
      const reply = await api.call({ model, system, tools: s.tools, messages: api.prepare(s.messages, keep), toolChoice, signal, key });
      for (const k of Object.keys(usage)) usage[k] += reply.usage?.[k] ?? 0;
      return reply;
    },
  };
  s.record({ role: 'user', content: playPrompt(opts.goal) });

  let ended;
  let stderr;
  try {
    ended = await playLoop(s);
  } catch (err) {
    ended = err?.name === 'TimeoutError' || err?.name === 'AbortError' ? 'timeout' : `api error: ${err?.message ?? err}`;
  } finally {
    stderr = await s.server.close();
  }
  const { debrief, debriefRaw } = s.turns > 0 ? await debriefTurn(s) : { debrief: null, debriefRaw: null };
  return {
    ended,
    turns: s.turns,
    estCostUsd: null, // prices differ by provider and change; usage is recorded instead
    usage,
    isolation: [],
    debrief,
    debriefRaw,
    stderr: stderr || undefined,
  };
}
