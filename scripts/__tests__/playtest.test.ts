import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import {
  ALLOWED_TOOLS,
  GAME_TOOLS,
  checkInit,
  findLeaks,
  instructionFilesAbove,
  testerEnv,
} from '../playtest/isolation.mjs';
import { modelViewport, scaleClick, VIEWPORT } from '../playtest/coords.mjs';
import { pressPlan } from '../playtest/keys.mjs';
import { createMcpClient } from '../playtest/mcpClient.mjs';
import { handleMessage } from '../playtest/protocol.mjs';
import { jobName, parseArgs, parseModel } from '../playtest/run.mjs';
import { DEFAULT_DISABLED_PLUGINS, claudeArgs } from '../playtest/runners/claudeCli.mjs';
import { batchAction, collapseKeys } from '../playtest/runners/human.mjs';
import { OMITTED_SCREENSHOT, pruneOldScreenshots } from '../playtest/runners/apiRunner.mjs';
import { DEBRIEF_PROMPT, PLAY_PROMPT, playPrompt, systemPrompt } from '../playtest/personas.mjs';
import { PLANTS, getPlant, plantRecall, plantScript } from '../playtest/plants.mjs';
import { gameServerVars, parseDebrief } from '../playtest/session.mjs';
import { comparePerception, computeSignals, roundAgreement, roundArc, stateKey } from '../playtest/signals.mjs';
import {
  FINDINGS_SCHEMA,
  buildDossier,
  cell,
  findingsMarkdown,
  loadRound,
  normalizeFindings,
  parseTriageArgs,
  roundPlants,
  triageAnswer,
  triageArgs,
  triagePrompt,
} from '../playtest/triage.mjs';
import { compareFindings, compareRoundDirs, similarity } from '../playtest/compare.mjs';

const init = (over: Record<string, unknown> = {}) => ({
  type: 'system',
  subtype: 'init',
  tools: [...ALLOWED_TOOLS],
  mcp_servers: [{ name: 'game', status: 'connected' }],
  skills: [],
  plugins: [],
  ...over,
});

describe('checkInit', () => {
  it('passes a session with exactly the game tools and server', () => {
    expect(checkInit(init())).toEqual([]);
  });

  it('flags a built-in tool, a stray server, a plugin and a missing game tool', () => {
    const problems = checkInit(
      init({
        tools: [...ALLOWED_TOOLS.slice(1), 'Read'],
        mcp_servers: [{ name: 'game', status: 'connected' }, { name: 'notion', status: 'connected' }],
        plugins: [{ name: 'cartograph' }],
      }),
    );
    expect(problems).toEqual(
      expect.arrayContaining([
        'unexpected tool: Read',
        `missing game tool: ${ALLOWED_TOOLS[0]}`,
        'unexpected MCP server: notion',
        'plugins loaded: cartograph',
      ]),
    );
  });

  it('expects the mouse tools beside the keyboard and notepad, and nothing else', () => {
    for (const t of ['hover', 'scroll', 'drag', 'click', 'press', 'note', 'quit']) expect(GAME_TOOLS).toContain(t);
    expect(checkInit(init({ tools: [...ALLOWED_TOOLS, 'mcp__game__eval'] }))).toEqual(['unexpected tool: mcp__game__eval']);
    expect(checkInit(init({ tools: ALLOWED_TOOLS.filter((t) => !t.endsWith('__drag')) }))).toEqual([
      'missing game tool: mcp__game__drag',
    ]);
  });

  it('flags a game server that failed to connect, and a missing init event', () => {
    expect(checkInit(init({ mcp_servers: [{ name: 'game', status: 'failed' }] }))).toContain('game server status: failed');
    expect(checkInit(undefined)).toEqual(['no system/init event']);
  });
});

describe('findLeaks', () => {
  it('finds repo markers and reports account names without echoing them', () => {
    expect(findLeaks('see the YODC Agent Bridge notes', ['someone'])).toEqual(['Agent Bridge', 'YODC']);
    expect(findLeaks('mail SomeOne@example.com', ['someone@example.com'])).toEqual(['account name']);
    expect(findLeaks('NONE', ['someone'])).toEqual([]);
  });
});

describe('instructionFilesAbove', () => {
  it('finds instruction files in the folder and every parent', () => {
    const root = resolve('/fixture-home');
    const present = new Set([join(root, '.claude', 'CLAUDE.md'), join(root, 'a', 'AGENTS.md')]);
    const found = instructionFilesAbove(join(root, 'a', 'b'), (p: string) => present.has(p));
    expect(found.sort()).toEqual([...present].sort());
    expect(instructionFilesAbove(join(root, 'x'), () => false)).toEqual([]);
  });
});

describe('claudeArgs', () => {
  const base = { model: 'haiku', systemPromptFile: 's.txt', mcpConfigFile: 'm.json', maxTurns: 5 };

  it('turns off built-in tools, foreign MCP servers, commands, user settings and prompts', () => {
    const args = claudeArgs(base);
    const after = (flag: string) => args[args.indexOf(flag) + 1];
    expect(after('--tools')).toBe('');
    expect(args).toContain('--strict-mcp-config');
    expect(args).toContain('--disable-slash-commands');
    expect(after('--permission-mode')).toBe('dontAsk');
    expect(after('--setting-sources')).toBe('project,local');
    expect(after('--allowedTools')).toBe(ALLOWED_TOOLS.join(','));
    const settings = JSON.parse(after('--settings'));
    expect(settings.enabledPlugins).toEqual(Object.fromEntries(DEFAULT_DISABLED_PLUGINS.map((p) => [p, false])));
    expect(settings.autoMemoryEnabled).toBe(false);
    expect(args).not.toContain('--resume');
  });

  it('switches off the plugins it is given', () => {
    const args = claudeArgs({ ...base, disabledPlugins: ['x@builtin'] });
    expect(JSON.parse(args[args.indexOf('--settings') + 1]).enabledPlugins).toEqual({ 'x@builtin': false });
  });

  it('resumes for the debrief, and keeps user settings only for the control probe', () => {
    expect(claudeArgs({ ...base, resume: 'abc' }).slice(0, 3)).toEqual(['-p', '--resume', 'abc']);
    expect(claudeArgs({ ...base, control: true })).not.toContain('--setting-sources');
  });
});

describe('testerEnv', () => {
  it('passes only OS basics, whatever their case', () => {
    const env = testerEnv({
      Path: 'C:\\bin',
      SystemRoot: 'C:\\Windows',
      ANTHROPIC_API_KEY: 'k',
      CLAUDE_CODE_PLUGIN_DIRS: 'x',
      CLAUDE_CODE_USER_EMAIL: 'e',
      CLAUDE_CODE_MESSAGING_TOKEN: 't',
      GH_TOKEN: 'g',
    });
    expect(env).toEqual({
      Path: 'C:\\bin',
      SystemRoot: 'C:\\Windows',
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
      ENABLE_CLAUDEAI_MCP_SERVERS: 'false',
    });
  });
});

describe('parseArgs and personas', () => {
  it('reads the round options and rejects unknown ones', () => {
    const o = parseArgs(['--models', 'haiku,opus', '--personas', 'newcomer', '--turns', '40', '--probe-only']);
    expect(o).toMatchObject({ models: ['haiku', 'opus'], personas: ['newcomer'], turns: 40, probeOnly: true });
    expect(() => parseArgs(['--personas', 'pirate'])).toThrow(/Unknown persona/);
    expect(() => parseArgs(['--bogus'])).toThrow(/Unknown argument/);
  });

  it('reads the tester image width, 960 by default, and refuses one off the screen', () => {
    expect(parseArgs([]).imgWidth).toBe(960);
    expect(parseArgs(['--img-width', '1024']).imgWidth).toBe(1024);
    expect(parseArgs(['--img-width', '1366']).imgWidth).toBe(1366);
    for (const bad of ['0', '200', '1400', '800.5', 'wide']) {
      expect(() => parseArgs(['--img-width', bad])).toThrow(/--img-width/);
    }
  });

  it('reads runner, screenshot and probe options, and model prefixes', () => {
    const o = parseArgs([
      '--models', 'claude:haiku,anthropic:claude-sonnet-4-6,openai:gpt-5,gemini:gemini-2.5-pro,sonnet',
      '--keep-screenshots', '4',
      '--probe-model', 'haiku',
    ]);
    expect(o.jobs).toEqual([
      { runner: 'claude-cli', model: 'haiku' },
      { runner: 'anthropic-api', model: 'claude-sonnet-4-6' },
      { runner: 'openai-api', model: 'gpt-5' },
      { runner: 'gemini-api', model: 'gemini-2.5-pro' },
      { runner: 'claude-cli', model: 'sonnet' },
    ]);
    expect(o).toMatchObject({ keepScreenshots: 4, probeModel: 'haiku', runner: 'claude-cli' });
    expect(parseArgs([]).keepScreenshots).toBe(6);
    expect(parseArgs(['--keep-screenshots', '0']).keepScreenshots).toBe(0);
    expect(parseArgs(['--runner', 'openai-api', '--models', 'gpt-5']).jobs).toEqual([{ runner: 'openai-api', model: 'gpt-5' }]);
    expect(() => parseArgs(['--runner', 'bard'])).toThrow(/Unknown runner/);
  });

  it('keeps a model name whose colon is not a runner prefix', () => {
    expect(parseModel('meta-llama/llama-4:free', 'openai-api')).toEqual({ runner: 'openai-api', model: 'meta-llama/llama-4:free' });
    expect(parseModel('opus')).toEqual({ runner: 'claude-cli', model: 'opus' });
    expect(() => parseModel('gemini:')).toThrow(/No model/);
  });

  it('refuses a flag with no value, and counts that are not whole positive numbers', () => {
    for (const flag of ['--models', '--turns', '--img-width', '--keep-screenshots', '--probe-model', '--runner']) {
      expect(() => parseArgs([flag])).toThrow(/needs a value/);
    }
    expect(() => parseArgs(['--turns', '--probe-only'])).toThrow(/needs a value/);
    for (const flag of ['--turns', '--concurrency', '--timeout-min']) {
      for (const bad of ['0', '-3', '2.5', 'NaN', 'ten', '1e3']) expect(() => parseArgs([flag, bad])).toThrow(flag);
    }
    for (const bad of ['-1', '1.5', 'all']) expect(() => parseArgs(['--keep-screenshots', bad])).toThrow(/--keep-screenshots/);
  });

  it('tells the tester to note inline and not to quit merely satisfied', () => {
    const tools = systemPrompt('veteran');
    for (const t of ['hover', 'scroll', 'drag', 'optional note']) expect(tools).toContain(t);
    expect(PLAY_PROMPT).not.toMatch(/satisfied/);
    expect(PLAY_PROMPT).toMatch(/do not stop early/);
    // Round 4: all twenty quit on their own, most within 111 actions.
    expect(PLAY_PROMPT).toMatch(/keep playing until you are truly stuck, your character dies/);
  });

  it('adds a --goal to the play prompt, and leaves it unchanged without one', () => {
    const o = parseArgs(['--goal', 'reach floor 4']);
    expect(o.goal).toBe('reach floor 4');
    expect(parseArgs([]).goal).toBeNull();
    expect(playPrompt(null)).toBe(PLAY_PROMPT);
    expect(playPrompt('reach floor 4')).toBe(`${PLAY_PROMPT}\nYour friend also asked you to try for this: reach floor 4`);
  });

  it('never describes the game in the tester prompt', () => {
    const p = systemPrompt('newcomer').toLowerCase();
    for (const word of ['cotw', 'castle', 'winds', 'yodc', 'roguelike', 'dungeon crawler']) expect(p).not.toContain(word);
  });
});

describe('modelViewport and scaleClick', () => {
  it('keeps the 16:9 shape, and falls back to full size for a missing, bad or too-large width', () => {
    expect(modelViewport('960')).toEqual({ width: 960, height: 540 });
    expect(modelViewport(undefined)).toEqual({ width: 960, height: 540 });
    for (const w of ['1366', '2000', '0', '-5', 'wide']) expect(modelViewport(w)).toEqual(VIEWPORT);
  });

  it('maps a click back to the game screen, unchanged at full size, kept on the screen', () => {
    const small = { width: 960, height: 540 };
    expect(scaleClick(100, 200, VIEWPORT, VIEWPORT)).toEqual({ x: 100, y: 200 });
    expect(scaleClick(480, 270, small, VIEWPORT)).toEqual({ x: 683, y: 384 });
    expect(scaleClick(960, 540, small, VIEWPORT)).toEqual({ x: 1365, y: 767 });
    expect(scaleClick(-10, 9999, small, VIEWPORT)).toEqual({ x: 0, y: 767 });
  });
});

describe('handleMessage', () => {
  const server = {
    name: 'game',
    version: '1',
    tools: [
      {
        name: 'look',
        description: 'Look.',
        inputSchema: { type: 'object' },
        run: async () => ({ content: [{ type: 'text', text: 'a screen' }] }),
      },
      {
        name: 'boom',
        description: 'Throws.',
        inputSchema: { type: 'object' },
        run: async () => {
          throw new Error('kaput');
        },
      },
    ],
  };

  it('answers initialize, tools/list and tools/call', async () => {
    const initRes: any = await handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 'x' } }, server);
    expect(initRes.result).toMatchObject({ protocolVersion: 'x', capabilities: { tools: {} }, serverInfo: { name: 'game' } });
    const list: any = await handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, server);
    expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual(['look', 'boom']);
    expect(list.result.tools[0]).not.toHaveProperty('run');
    const call: any = await handleMessage({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'look' } }, server);
    expect(call.result.content[0].text).toBe('a screen');
  });

  it('turns a throwing tool into a tool error, and unknown names into protocol errors', async () => {
    const boom: any = await handleMessage({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'boom' } }, server);
    expect(boom.result).toMatchObject({ isError: true, content: [{ text: 'Error: kaput' }] });
    const unknownTool: any = await handleMessage({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'nope' } }, server);
    expect(unknownTool.error.code).toBe(-32602);
    const unknownMethod: any = await handleMessage({ jsonrpc: '2.0', id: 6, method: 'resources/list' }, server);
    expect(unknownMethod.error.code).toBe(-32601);
  });

  it('ignores notifications', async () => {
    expect(await handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }, server)).toBeNull();
  });
});

describe('pressPlan', () => {
  it('holds two ordinary keys together, and leaves single keys and modifier combinations as one press', () => {
    expect(pressPlan('ArrowUp+ArrowRight')).toEqual({ held: ['ArrowUp', 'ArrowRight'] });
    expect(pressPlan('Shift+ArrowUp+ArrowLeft')).toEqual({ held: ['Shift', 'ArrowUp', 'ArrowLeft'] });
    for (const k of ['Numpad9', '9', 'Shift+G', 'Control+Shift+k', '+', 'Shift++']) expect(pressPlan(k)).toEqual({ key: k });
  });
});

describe('parseDebrief', () => {
  it('reads the JSON object out of an answer, or gives null', () => {
    expect(parseDebrief('Sure! {"rating": 7, "keep_playing": "yes"} Thanks')).toEqual({ rating: 7, keep_playing: 'yes' });
    expect(parseDebrief('no json here')).toBeNull();
    expect(parseDebrief('{broken')).toBeNull();
    expect(parseDebrief(null)).toBeNull();
  });
});

describe('pruneOldScreenshots', () => {
  const anthropicImage = (n: number) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: `a${n}` } });
  const anthropicTurn = (n: number) => [
    { role: 'assistant', content: [{ type: 'tool_use', id: `t${n}`, name: 'press', input: { keys: ['a'], note: `n${n}` } }] },
    {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: `t${n}`, content: [{ type: 'text', text: `popup ${n}` }, anthropicImage(n)] }],
    },
  ];
  const images = (messages: any[]): string[] =>
    JSON.stringify(messages).match(/"[aog]\d+"/g)?.map((s) => s.replaceAll('"', '')) ?? [];

  it('keeps the newest screenshots in Anthropic tool results, and every other block', () => {
    const messages: any[] = [{ role: 'user', content: [{ type: 'text', text: 'play' }] }, ...[1, 2, 3, 4].flatMap(anthropicTurn)];
    const before = JSON.stringify(messages);
    const pruned = pruneOldScreenshots(messages, 2);
    expect(images(pruned)).toEqual(['a3', 'a4']);
    expect(JSON.stringify(messages)).toBe(before);
    expect(pruned[2].content[0].content).toEqual([{ type: 'text', text: 'popup 1' }, { type: 'text', text: OMITTED_SCREENSHOT }]);
    expect(pruned[1]).toBe(messages[1]); // untouched messages are the same objects
    expect(pruned[1].content[0].input.note).toBe('n1');
    expect(pruned.slice(5)).toEqual(messages.slice(5));
  });

  it('handles OpenAI image_url parts and Gemini inlineData parts', () => {
    const openai = [1, 2, 3].map((n) => ({
      role: 'user',
      content: [{ type: 'text', text: 'The screen now:' }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,o${n}` } }],
    }));
    const prunedOpenai = pruneOldScreenshots(openai, 1);
    expect(prunedOpenai[0].content[1]).toEqual({ type: 'text', text: OMITTED_SCREENSHOT });
    expect(prunedOpenai[2]).toBe(openai[2]);

    const gemini = [1, 2, 3].map((n) => ({
      role: 'user',
      parts: [{ functionResponse: { name: 'look', response: { result: 'ok' } } }, { inlineData: { mimeType: 'image/jpeg', data: `g${n}` } }],
    }));
    const prunedGemini = pruneOldScreenshots(gemini, 2);
    expect(images(prunedGemini)).toEqual(['g2', 'g3']);
    expect(prunedGemini[0].parts).toEqual([gemini[0].parts[0], { text: OMITTED_SCREENSHOT }]);
  });

  it('changes nothing when keeping all, or when there are no more images than kept', () => {
    const messages = [1, 2].flatMap(anthropicTurn);
    expect(pruneOldScreenshots(messages, 0)).toBe(messages);
    expect(pruneOldScreenshots(messages, 2)).toBe(messages);
    expect(pruneOldScreenshots(messages, 5)).toBe(messages);
  });
});

describe('createMcpClient', () => {
  it('initializes, lists and calls tools against the playtest server protocol', async () => {
    const toServer = new PassThrough();
    const fromServer = new PassThrough();
    const seen: any[] = [];
    const server = {
      name: 'game',
      version: '1',
      tools: [
        {
          name: 'look',
          description: 'Look.',
          inputSchema: { type: 'object' },
          run: async (args: any) => ({ content: [{ type: 'text', text: `saw ${args.note ?? 'nothing'}` }] }),
        },
      ],
    };
    let buf = '';
    toServer.setEncoding('utf8');
    toServer.on('data', async (chunk: string) => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const msg = JSON.parse(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
        seen.push(msg);
        const res = await handleMessage(msg, server);
        if (res) fromServer.write(JSON.stringify(res) + '\n');
      }
    });
    const client = createMcpClient({ input: toServer, output: fromServer, onClose: () => 'closed' });

    expect(await client.initialize()).toMatchObject({ serverInfo: { name: 'game' } });
    expect((await client.listTools()).map((t) => t.name)).toEqual(['look']);
    expect(await client.callTool('look', { note: 'a door' })).toEqual({ content: [{ type: 'text', text: 'saw a door' }] });
    await expect(client.callTool('nope')).rejects.toThrow(/Unknown tool/);
    expect(seen.map((m) => m.method)).toEqual(['initialize', 'notifications/initialized', 'tools/list', 'tools/call', 'tools/call']);
    expect(await client.close()).toBe('closed');
  });
});

describe('signals', () => {
  const game = (over: Record<string, unknown> = {}) => ({
    inGame: true, screen: 'game', uiHash: 'a', floor: 0, deepestFloor: 0, turn: 0, x: 5, y: 5,
    hp: 30, maxHp: 30, level: 1, xp: 0, gold: 100, items: 4, kills: 0, status: 'active', lastMessages: [],
    ...over,
  });
  const run = [
    { step: 1, tool: 'look', truth: { inGame: false, screen: 'title', uiHash: 't' } },
    { step: 2, tool: 'click', args: {}, truth: game() },
    { step: 3, tool: 'note', text: 'hm' },
    { step: 3, tool: 'press', args: { keys: ['ArrowUp'] }, truth: game({ turn: 1, y: 4 }) },
    { step: 4, tool: 'press', args: { keys: ['g'] }, truth: game({ turn: 1, y: 4 }) },
    { step: 5, tool: 'press', args: { keys: ['g'] }, truth: game({ turn: 1, y: 4 }) },
    { step: 6, tool: 'look', truth: game({ turn: 1, y: 4 }) },
    { step: 7, tool: 'click', args: {}, truth: game({ turn: 1, y: 4 }) },
    { step: 8, tool: 'press', args: { keys: ['b'] }, truth: game({ turn: 2, gold: 60, items: 5 }) },
    { step: 9, tool: 'press', args: { keys: ['>'] }, truth: game({ turn: 3, floor: 1, deepestFloor: 1, hp: 22 }) },
    { step: 10, tool: 'press', args: { keys: ['f'] }, truth: game({ turn: 4, floor: 1, deepestFloor: 1, hp: 22, kills: 1, xp: 9, level: 2 }) },
    { step: 11, tool: 'press', args: { keys: ['<'] }, truth: game({ turn: 5, floor: 0, deepestFloor: 1, hp: 0, status: 'dead', causeOfDeath: 'a rat' }) },
    { step: 11, tool: 'quit', reason: 'died', truth: game({ hp: 0 }) },
  ];

  it('reads the arc of a whole run', () => {
    const { arc } = computeSignals(run, { ended: 'quit' });
    expect(arc).toMatchObject({
      inGame: 2, firstTurn: 3, firstItem: 8, firstGoldSpent: 8, firstDescent: 9, firstDamage: 9,
      firstKill: 10, firstLevelUp: 10, backInTown: 11, deepestFloor: 1, ended: 'died',
    });
  });

  it('counts inputs that changed nothing, and a run of three as a stall; a look neither breaks nor extends it', () => {
    const s = computeSignals(run);
    expect(s.inputs).toBe(9);
    expect(s.noEffectInputs).toBe(3);
    expect(s.stalls).toEqual([{ from: 4, to: 7, length: 3, screen: 'game', inputs: ['press g on game', 'click on game'] }]);
    expect(s.noEffect[0]).toEqual({ input: 'press g on game', count: 2 });
    expect(s.screens).toMatchObject({ title: 1, game: 10 });
  });

  it('treats a new message, or changed text off the map, as an effect; the same message again is none', () => {
    const dialog = (h: string) => stateKey(game({ screen: 'dialog: Shop', uiHash: h }) as never);
    expect(dialog('b')).not.toBe(dialog('a'));
    expect(stateKey(game({ uiHash: 'b' }) as never)).toBe(stateKey(game() as never));
    // Round 3 counted pressing 1 (the spell aim) as no effect: the screen off the log changed.
    expect(stateKey(game({ hudHash: 'aim' }) as never)).not.toBe(stateKey(game({ hudHash: 'map' }) as never));
    expect(stateKey(game({ hudHash: 'map', uiHash: 'b' }) as never)).toBe(stateKey(game({ hudHash: 'map' }) as never));
    expect(stateKey(game({ lastMessages: ['You see a door.'] }) as never)).not.toBe(stateKey(game() as never));
    const bump = (log: string[]) => stateKey(game({ lastMessages: log }) as never);
    expect(bump(['a', 'You bump into a wall.', 'You bump into a wall.'])).toBe(bump(['You bump into a wall.']));
    expect(stateKey({ inGame: false, error: 'gone' })).toBeNull();
  });

  it('compares what the tester believed with the logged state', () => {
    const truth = game({ floor: 2, hp: 18, level: 3, gold: 240 });
    const p = comparePerception({ floor: '2', hp: 20, level: 1, gold: null, trying_to: 'find the stairs' }, truth as never);
    expect(p).toMatchObject({ answered: 3, correct: 2, goal: 'find the stairs' });
    expect(p?.fields.level).toEqual({ said: 1, actual: 3, match: false });
    expect(p?.fields.gold.match).toBeNull();
    expect(comparePerception(undefined, truth as never)).toBeNull();
    expect(comparePerception({ floor: 1 }, { inGame: false })).toBeNull();
  });

  it('sums a round: who reached each milestone, the median step, stalls from counts or lists', () => {
    const a = computeSignals(run);
    const b = { arc: { inGame: 4, firstTurn: 6, deepestFloor: 3 }, noEffectShare: 0.1, stalls: 2 };
    const r = roundArc([a, b, null]);
    expect(r.reached.inGame).toEqual({ testers: 2, of: 2, medianStep: 3 });
    expect(r.reached.firstKill).toEqual({ testers: 1, of: 2, medianStep: 10 });
    expect(r.deepestFloor).toEqual({ median: 2, max: 3 });
    expect(r.stalls).toBe(3);
  });

  it('asks the debrief where the tester stopped, and passes the stall limit to the server', () => {
    expect(DEBRIEF_PROMPT).toMatch(/where_i_stopped/);
    expect(gameServerVars({ gameUrl: 'u', outDir: 'o', stallLimit: 25 }).PLAYTEST_STALL_LIMIT).toBe('25');
    expect(gameServerVars({ gameUrl: 'u', outDir: 'o', stallLimit: 0 }).PLAYTEST_STALL_LIMIT).toBeUndefined();
    expect(parseArgs([]).stallLimit).toBe(25);
    expect(parseArgs(['--stall-limit', '0']).stallLimit).toBe(0);
  });
});

describe('repeats and agreement', () => {
  it('names each play of a repeated tester, and leaves single plays as before', () => {
    const cli = { runner: 'claude-cli', model: 'haiku' };
    expect(jobName(cli, 'newcomer')).toBe('haiku-newcomer');
    expect(jobName(cli, 'newcomer', 2, 3)).toBe('haiku-newcomer-r2');
    expect(jobName({ runner: 'openai-api', model: 'gpt/x:free' }, 'veteran', 1, 2)).toBe('openai-gpt-x-free-veteran-r1');
    expect(parseArgs([]).repeat).toBe(1);
    expect(parseArgs(['--repeat', '3']).repeat).toBe(3);
    expect(() => parseArgs(['--repeat', '0'])).toThrow(/above 0/);
  });

  it('keeps only what two or more runs share, and counts each run once', () => {
    const fields = (gold: boolean | null, hp: boolean) => ({
      fields: { gold: { said: 0, actual: 9, match: gold }, hp: { said: 1, actual: 1, match: hp } },
      answered: 2,
      correct: 1,
      goal: null,
    });
    const runs = [
      {
        noEffect: [{ input: 'click on game', count: 4 }, { input: 'press 1 on game', count: 1 }],
        stalls: [{ from: 1, to: 4, length: 3, screen: 'dialog: Shop', inputs: [] }, { from: 9, to: 12, length: 3, screen: 'dialog: Shop', inputs: [] }],
        perception: fields(false, true),
        arc: { ended: 'quit' },
        debrief: { keep_playing: 'maybe' },
      },
      {
        noEffect: [{ input: 'click on game', count: 1 }, { input: 'press g on game', count: 2 }],
        stalls: [{ from: 3, to: 6, length: 3, screen: 'dialog: Shop', inputs: [] }],
        perception: fields(false, false),
        arc: { ended: 'stalled' },
        debrief: { keep_playing: 'no' },
      },
      { noEffect: [{ input: 'press g on game', count: 1 }], stalls: [], perception: fields(null, true), arc: { ended: 'quit' }, debrief: null },
      null,
    ];
    const a = roundAgreement(runs as never);
    expect(a.runs).toBe(3);
    expect(a.noEffect).toEqual([{ input: 'click on game', runs: 2 }, { input: 'press g on game', runs: 2 }]);
    expect(a.stallScreens).toEqual([{ screen: 'dialog: Shop', runs: 2 }]);
    expect(a.misread).toEqual({ gold: { wrong: 2, answered: 2 }, hp: { wrong: 1, answered: 3 } });
    expect(a.ended).toEqual({ quit: 2, stalled: 1 });
    expect(a.keepPlaying).toEqual({ maybe: 1, no: 1 });
  });
});

describe('triage', () => {
  const truth = (over: Record<string, unknown> = {}) => ({
    inGame: true, screen: 'game', floor: 0, turn: 3, hp: 30, maxHp: 30, level: 1, gold: 100, lastMessages: ['a', 'b', 'c', 'd'], ...over,
  });
  /** A round folder on disk: two testers, one with a cited note, a stall and a debrief. */
  function fixtureRound() {
    const dir = mkdtempSync(join(tmpdir(), 'triage-'));
    const tester = (name: string, summary: Record<string, unknown>, signals: Record<string, unknown>, actions: object[]) => {
      mkdirSync(join(dir, name));
      writeFileSync(join(dir, name, 'summary.json'), JSON.stringify(summary));
      writeFileSync(join(dir, name, 'signals.json'), JSON.stringify(signals));
      writeFileSync(join(dir, name, 'actions.jsonl'), actions.map((a) => JSON.stringify(a)).join('\n') + '\n');
    };
    tester(
      'haiku-newcomer-r1',
      {
        model: 'haiku', persona: 'newcomer', ended: 'quit', quitReason: 'I could not find the shop',
        notes: [{ step: 2, text: 'Where is the shop?' }, { step: 3, text: 'Nice art.' }],
        lastTruth: truth({ turn: 9 }),
        debrief: { confusing: ['the shop'], stuck: [], frustrating: ['walking into walls'], one_change: 'a map', keep_playing: 'no', rating: 4 },
      },
      { arc: { inGame: 1 }, stalls: [{ from: 2, to: 5, length: 3, screen: 'game', inputs: ['press g on game'] }], noEffect: [], perception: null },
      [
        { step: 1, tool: 'click', args: {}, shot: 'shots/0001.jpg', truth: { inGame: false, screen: 'title' } },
        { step: 2, tool: 'press', args: { keys: ['g'] }, shot: 'shots/0002.jpg', truth: truth() },
        { step: 2, tool: 'note', text: 'Where is the shop?' },
        { step: 3, tool: 'press', args: { keys: ['g'] }, shot: 'shots/0003.jpg', truth: truth() },
      ],
    );
    tester(
      'haiku-newcomer-r2',
      { model: 'haiku', persona: 'newcomer', ended: 'error_max_turns', notes: [{ step: 4, text: 'No idea where to buy things.' }], debrief: { confusing: [] } },
      { arc: {}, stalls: [], noEffect: [] },
      [{ step: 4, tool: 'look', shot: 'shots/0004.jpg', truth: truth({ screen: 'dialog: Shop' }) }],
    );
    mkdirSync(join(dir, 'probe-1'));
    writeFileSync(join(dir, 'round.json'), JSON.stringify({ arc: { reached: {} }, agreement: { runs: 2 } }));
    return dir;
  }

  it('gives every complaint an id, with the input and state its note was written beside', () => {
    const dossier = buildDossier(loadRound(fixtureRound()));
    expect(dossier.runs).toBe(2);
    const [t1, t2] = dossier.testers;
    expect(t1.folder).toBe('haiku-newcomer-r1');
    expect(t1.complaints.map((c) => c.id)).toEqual(['t1.n2', 't1.n3', 't1.confusing.0', 't1.frustrating.0', 't1.one_change', 't1.quit']);
    const n2 = t1.complaints[0];
    expect(n2.at).toMatchObject({ tool: 'press', shot: 'shots/0002.jpg', truth: { floor: 0, lastMessages: ['b', 'c', 'd'] } });
    expect(t2.complaints.map((c) => c.id)).toEqual(['t2.n4']);
    expect(t2.complaints[0].at?.truth).toMatchObject({ screen: 'dialog: Shop' });
    expect(t1.stalls).toHaveLength(1);
    expect(triagePrompt(dossier)).toContain('"t1.quit"');
  });

  it('counts runs from the ids, drops unknown ones, and ranks by runs, then signals, then real', () => {
    const dossier = buildDossier(loadRound(fixtureRound()));
    const answer = {
      findings: [
        { title: 'Walls', sources: ['t1.frustrating.0'], verdict: 'by-design', backedBySignals: false, signals: '', explanation: 'x', code: [] },
        { title: 'Ghost', sources: ['t9.n1'], verdict: 'real', backedBySignals: true, signals: '', explanation: '', code: [] },
        { title: 'Art', sources: ['t1.n3'], verdict: 'real', backedBySignals: true, signals: 'none', explanation: '', code: [] },
        {
          title: 'The shop is hard to find', sources: ['t1.n2', 't1.quit', 't2.n4', 't2.n4', 'nope'], verdict: 'real', backedBySignals: true,
          signals: 'a stall on game at steps 2-5', explanation: 'y', code: [{ path: 'src/ui/shop.ts', line: 12, why: 'no hint' }],
        },
      ],
    };
    const r = normalizeFindings(answer, dossier);
    expect(r.findings.map((f) => [f.id, f.title, f.runs])).toEqual([
      ['F1', 'The shop is hard to find', 2],
      ['F2', 'Art', 1],
      ['F3', 'Walls', 1],
    ]);
    expect(cell('a\\|b|c\nd')).toBe('a\\\\\\|b\\|c d');
    expect(r.findings[0].evidence.map((e) => [e.tester, e.step, e.shot])).toEqual([
      ['haiku-newcomer-r1', 2, 'shots/0002.jpg'],
      ['haiku-newcomer-r1', null, null],
      ['haiku-newcomer-r2', 4, 'shots/0004.jpg'],
    ]);
    expect(r.warnings).toEqual(expect.arrayContaining([expect.stringMatching(/unknown complaint id nope/), expect.stringMatching(/Ghost.*dropped/)]));
    expect(r.ungrouped).toBe(2);
    const md = findingsMarkdown(r, { round: 'r', model: 'opus' });
    expect(md).toContain('| F1 | The shop is hard to find | real | 2 of 2 | yes |');
    expect(md).toContain('- haiku-newcomer-r1, step 2, shots/0002.jpg: "Where is the shop?"');
    expect(md).toContain('`src/ui/shop.ts:12`: no hint');
    expect(normalizeFindings(null, dossier).findings).toEqual([]);
  });

  it('runs read-only in the repo with a JSON schema, and reads the structured answer first', () => {
    const args = triageArgs({ model: 'opus' });
    const at = (flag: string) => args[args.indexOf(flag) + 1];
    expect(at('--tools')).toBe('Read,Grep,Glob');
    expect(at('--allowedTools')).toBe('Read,Grep,Glob');
    expect(JSON.parse(at('--settings'))).toMatchObject({ disableAllHooks: true });
    expect(JSON.parse(at('--json-schema'))).toEqual(FINDINGS_SCHEMA);
    expect(args).toContain('--strict-mcp-config');
    expect(args).not.toContain('--mcp-config');
    expect(triageAnswer({ result: { structured_output: { findings: [] } } })).toEqual({ findings: [] });
    expect(triageAnswer({ result: { result: 'Here: {"findings": [1]}' } })).toEqual({ findings: [1] });
    expect(triageAnswer({ result: null, lastText: 'nothing' })).toBeNull();
  });

  it('parses its own arguments and run.mjs --triage', () => {
    expect(parseTriageArgs(['r', '--model', 'sonnet'])).toEqual({ roundDir: 'r', model: 'sonnet', timeoutMin: 20 });
    expect(() => parseTriageArgs([])).toThrow(/usage/);
    expect(() => parseTriageArgs(['a', 'b'])).toThrow(/One round folder/);
    expect(() => parseTriageArgs(['a', '--timeout-min', '0'])).toThrow(/above 0/);
    expect(parseArgs([]).triage).toBe(false);
    expect(parseArgs(['--triage', '--triage-model', 'sonnet'])).toMatchObject({ triage: true, triageModel: 'sonnet' });
  });
});

describe('planted problems', () => {
  const dossier = {
    runs: 3,
    arc: null,
    agreement: null,
    testers: [
      { id: 't1', folder: 'a', perception: { fields: { hp: { said: 5, actual: 30, match: false } } }, complaints: [{ id: 't1.n2', kind: 'note', text: 'I cannot see my HP anywhere.' }] },
      { id: 't2', folder: 'b', perception: { fields: { hp: { said: 30, actual: 30, match: true } } }, complaints: [{ id: 't2.n1', kind: 'note', text: 'Nice snow.' }] },
      { id: 't3', folder: 'c', perception: null, complaints: [] },
    ],
  };
  const finding = (id: string, title: string) => ({
    id, title, verdict: 'real', runs: 1, of: 3, testers: ['a'], backedBySignals: false, signals: '', explanation: '', code: [], evidence: [],
  });

  it('rejects an unknown plant, and builds a page script for each (checked live in the built game, not here)', () => {
    expect(() => getPlant('nope')).toThrow(/Unknown plant: nope \(have: hide-hp/);
    for (const id of Object.keys(PLANTS)) {
      const script = plantScript(id);
      expect(script).toMatch(/^\(\(\) => \{[\s\S]*\}\)\(\);$/);
      expect(script).toContain('__playtestPlanted');
    }
    expect(plantScript('mislabel-new-game')).toContain('"#btn-menu-new-game":"Load a saved game"');
  });

  it('measures recall from the testers’ words, the findings and the perception check', () => {
    const r = plantRecall('hide-hp', dossier, [finding('F1', 'Health is invisible'), finding('F2', 'The map is dark')], { planted: 1 });
    expect(r).toMatchObject({ id: 'hide-hp', planted: 1, raised: { runs: 1, of: 3, testers: ['a'] }, inFindings: ['F1'], found: true });
    expect(r.misread).toEqual({ field: 'hp', wrong: 1, answered: 2 });
    const missed = plantRecall('hide-objective', dossier, [finding('F2', 'The map is dark')]);
    expect(missed).toMatchObject({ found: false, inFindings: [], raised: { runs: 0 }, misread: null });
  });

  it('records the plant on the round and passes it to the game server; triage reports it', () => {
    expect(parseArgs([]).plant).toBeNull();
    expect(parseArgs(['--plant', 'hide-hp']).plant).toBe('hide-hp');
    expect(() => parseArgs(['--plant', 'nope'])).toThrow(/Unknown plant/);
    expect(gameServerVars({ gameUrl: 'u', outDir: 'o', plant: 'hide-hp' }).PLAYTEST_PLANT).toBe('hide-hp');
    expect(gameServerVars({ gameUrl: 'u', outDir: 'o' }).PLAYTEST_PLANT).toBeUndefined();
    // The dungeon start (round 4: two of twenty testers reached floor 1).
    expect(gameServerVars({ gameUrl: 'u', outDir: 'o', start: 'dungeon' }).PLAYTEST_START).toBe('dungeon');
    expect(gameServerVars({ gameUrl: 'u', outDir: 'o', start: 'title' }).PLAYTEST_START).toBeUndefined();
    expect(parseArgs([]).start).toBe('title');
    expect(parseArgs(['--start', 'dungeon']).start).toBe('dungeon');
    expect(() => parseArgs(['--start', 'floor9'])).toThrow(/Unknown start/);
    const testers = [
      { name: 'a', summary: { plant: { id: 'hide-hp', planted: 0 } }, signals: null, actions: [] },
      { name: 'b', summary: { plant: { id: 'hide-hp', planted: 2 } }, signals: null, actions: [] },
      { name: 'c', summary: {}, signals: null, actions: [] },
    ];
    expect(roundPlants(testers)).toEqual([{ id: 'hide-hp', planted: 2 }]);
    const md = findingsMarkdown({
      runs: 3, findings: [], ungrouped: 0, warnings: [],
      plants: [{ ...plantRecall('hide-hp', dossier, []), planted: 0 }],
    });
    expect(md).toContain('## Planted problems');
    expect(md).toMatch(/\*\*hide-hp\*\*.*not found by triage; raised in 1 of 3 runs/);
    expect(md).toContain('hp misread in 1 of 2 perception answers');
    expect(md).toContain('planted: 0 changes');
  });
});

describe('human runner', () => {
  it('logs a batch of inputs as one action, a held key once with its count', () => {
    expect(collapseKeys(['ArrowUp', 'ArrowUp', 'g', 'ArrowUp'])).toEqual(['ArrowUp×2', 'g', 'ArrowUp']);
    expect(batchAction([{ kind: 'key', key: 'ArrowUp' }, { kind: 'key', key: 'ArrowUp' }])).toEqual({ tool: 'press', args: { keys: ['ArrowUp×2'] } });
    expect(batchAction([{ kind: 'click', x: 1, y: 2, button: 'left' }, { kind: 'click', x: 5, y: 6, button: 'right' }])).toEqual({
      tool: 'click',
      args: { viewportX: 5, viewportY: 6, button: 'right', clicks: 2 },
    });
    expect(batchAction([{ kind: 'scroll', deltaY: 100 }, { kind: 'scroll', deltaY: -40 }])).toEqual({ tool: 'scroll', args: { deltaY: 60 } });
    const mixed = batchAction([{ kind: 'click', x: 1, y: 1, button: 'left' }, { kind: 'key', key: 'Enter' }]);
    expect(mixed).toMatchObject({ tool: 'press', args: { keys: ['Enter'], viewportX: 1 } });
  });

  it('plays one owner session with no model, persona or probe', () => {
    const o = parseArgs(['--runner', 'human', '--models', 'opus', '--concurrency', '3']);
    expect(o.jobs).toEqual([{ runner: 'human', model: 'owner' }]);
    expect(o).toMatchObject({ personas: ['owner'], concurrency: 1 });
    expect(jobName(o.jobs[0], 'owner')).toBe('owner');
    expect(jobName(o.jobs[0], 'owner', 2, 2)).toBe('owner-r2');
    expect(parseArgs(['--runner', 'human', '--plant', 'hide-hp']).plant).toBe('hide-hp');
  });
});

describe('before and after', () => {
  const reach = (testers: number, of = 2, medianStep: number | null = testers ? 5 : null) => ({ testers, of, medianStep });
  const finding = (title: string, explanation = '', runs = 1, code: { path: string }[] = []) => ({ title, explanation, runs, of: 2, code });

  it('pairs differently worded findings about one problem, and leaves unrelated ones apart', () => {
    const a = finding('Character stats and the 5 leftover points are never explained');
    const b = finding('Character creation shows stats and a points pool no one has explained yet');
    const c = finding('Ranvild steps away when approached, so the talk never happened');
    expect(similarity(a, b).match).toBe(true);
    expect(similarity(a, c).match).toBe(false);
    const sameFile = finding('Rite timer meaning unclear', '', 1, [{ path: 'src/ui/hud.ts' }]);
    const other = finding('Timer stakes unknown', '', 1, [{ path: 'src/ui/hud.ts' }]);
    expect(similarity(sameFile, other).sameFile).toBe(true);
    // The closest pair is taken first, and each earlier finding pairs once.
    const { rows, gone } = compareFindings([c, a], [b, finding('The rescue objective points at the wrong people')]);
    expect(rows.map((r) => r.before?.title ?? 'new')).toEqual(['new', b.title]);
    expect(gone.map((g) => g.title)).toEqual(['The rescue objective points at the wrong people']);
  });

  it('writes compare.md beside the newer round, with or without triage', () => {
    const root = mkdtempSync(join(tmpdir(), 'compare-'));
    const round = (name: string, reached: Record<string, ReturnType<typeof reach>>, findings?: unknown) => {
      const dir = join(root, name);
      mkdirSync(dir);
      const agreement = { runs: 2, noEffect: name === 'old' ? [{ input: 'press 1 on game', runs: 2 }] : [], stallScreens: [] };
      writeFileSync(join(dir, 'round.json'), JSON.stringify({ arc: { reached, deepestFloor: { median: 0, max: 1 } }, agreement }));
      if (findings) writeFileSync(join(dir, 'findings.json'), JSON.stringify(findings));
      return dir;
    };
    const old = round('old', { inGame: reach(2), firstDescent: reach(0) }, { findings: [finding('Seidr is never explained', '', 2)] });
    const now = round('now', { inGame: reach(2), firstDescent: reach(1) }, { findings: [finding('Seidr and Megin are not explained', '', 1)], plants: [] });
    const c = compareRoundDirs(now, old);
    expect(c.arc.find((r) => r.milestone === 'firstDescent')?.change).toBe('+50 pts');
    expect(c.arc.find((r) => r.milestone === 'inGame')?.change).toBe('=');
    expect(c.agreement.noEffect).toEqual([{ input: 'press 1 on game', before: '2/2', now: '–' }]);
    expect(c.findings?.rows[0].before?.title).toBe('Seidr is never explained');
    const md = readFileSync(join(now, 'compare.md'), 'utf8');
    expect(md).toContain('| firstDescent | 0/2 | 1/2 (step 5) | +50 pts |');
    expect(md).toContain('| Seidr and Megin are not explained | 1/2 | Seidr is never explained | 2/2 |');
    expect(JSON.parse(readFileSync(join(now, 'compare.json'), 'utf8')).before).toBe('old');
    const bare = round('bare', { inGame: reach(1) });
    compareRoundDirs(bare, old);
    expect(readFileSync(join(bare, 'compare.md'), 'utf8')).toContain('run triage on it to compare findings');
  });

  it('checks --compare before any game is played', () => {
    expect(() => parseArgs(['--compare', join(tmpdir(), 'no-such-round')])).toThrow(/no round\.json/);
    expect(() => parseArgs(['--runner', 'human', '--plant', 'no-such-plant'])).toThrow(/Unknown plant/);
  });
});
