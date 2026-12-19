// The other end of protocol.mjs: a minimal MCP client over newline-delimited
// JSON-RPC 2.0, so the API runners drive the same game server as claude -p.

import { spawn } from 'node:child_process';
import { GAME_SERVER_SCRIPT } from './session.mjs';

const PROTOCOL = '2025-06-18';

/**
 * A client over a pair of streams: requests go to `input`, answers come from `output`.
 * `onClose` runs after `close()` ends the input, and its result is close()'s.
 */
export function createMcpClient({ input, output, onClose }) {
  let nextId = 1;
  let buffer = '';
  const waiting = new Map();
  output.setEncoding?.('utf8');
  output.on('data', (chunk) => {
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      const w = waiting.get(msg.id);
      if (!w) continue;
      waiting.delete(msg.id);
      if (msg.error) w.reject(new Error(`MCP error ${msg.error.code}: ${msg.error.message}`));
      else w.resolve(msg.result);
    }
  });
  output.on('end', () => {
    for (const w of waiting.values()) w.reject(new Error('the game server closed'));
    waiting.clear();
  });
  const send = (msg) => input.write(JSON.stringify(msg) + '\n');
  const request = (method, params) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      waiting.set(id, { resolve, reject });
      send({ jsonrpc: '2.0', id, method, params });
    });

  return {
    async initialize() {
      const result = await request('initialize', {
        protocolVersion: PROTOCOL,
        capabilities: {},
        clientInfo: { name: 'playtest-runner', version: '1.0.0' },
      });
      send({ jsonrpc: '2.0', method: 'notifications/initialized' });
      return result;
    },
    async listTools() {
      return (await request('tools/list', {}))?.tools ?? [];
    },
    callTool: (name, args) => request('tools/call', { name, arguments: args ?? {} }),
    async close() {
      input.end();
      return onClose?.();
    },
  };
}

/**
 * Start gameServer.mjs with exactly `env` (the caller passes testerEnv() plus
 * the server's settings: never a provider's key) and connect to it.
 * close() resolves to the tail of the server's stderr.
 */
export function spawnGameServer(env) {
  const child = spawn(process.execPath, [GAME_SERVER_SCRIPT], { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (d) => (stderr += d));
  const exited = new Promise((resolve) => child.on('close', resolve));
  return createMcpClient({
    input: child.stdin,
    output: child.stdout,
    onClose: async () => {
      const timer = setTimeout(() => child.kill(), 15_000);
      await exited;
      clearTimeout(timer);
      return stderr.slice(-2000);
    },
  });
}
