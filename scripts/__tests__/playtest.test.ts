import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ALLOWED_TOOLS,
  checkInit,
  findLeaks,
  instructionFilesAbove,
} from '../playtest/isolation.mjs';
import { modelViewport, scaleClick, VIEWPORT } from '../playtest/coords.mjs';
import { handleMessage } from '../playtest/protocol.mjs';
import { DEFAULT_DISABLED_PLUGINS, claudeArgs, parseArgs, testerEnv } from '../playtest/run.mjs';
import { systemPrompt } from '../playtest/personas.mjs';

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
