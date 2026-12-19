// Minimal MCP (Model Context Protocol) server over stdio: newline-delimited
// JSON-RPC 2.0. Dependency-free on purpose: the playtest server exposes a
// handful of tools and nothing else, so the whole surface is readable here.

const FALLBACK_PROTOCOL = '2025-06-18';

/**
 * Handle one parsed JSON-RPC message.
 * @param {any} msg
 * @param {{ name: string, version: string, tools: Array<{ name: string, description: string, inputSchema: object, run: (args: any) => Promise<{ content: any[], isError?: boolean }> }> }} server
 * @returns {Promise<object | null>} the response, or null for a notification
 */
export async function handleMessage(msg, server) {
  const isRequest = msg && msg.id !== undefined && msg.id !== null;
  const reply = (result) => ({ jsonrpc: '2.0', id: msg.id, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id: msg?.id ?? null, error: { code, message } });

  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return isRequest ? fail(-32600, 'Invalid request') : null;
  }
  if (!isRequest) return null; // notifications (initialized, cancelled) need no answer

  switch (msg.method) {
    case 'initialize':
      return reply({
        protocolVersion: msg.params?.protocolVersion ?? FALLBACK_PROTOCOL,
        capabilities: { tools: {} },
        serverInfo: { name: server.name, version: server.version },
      });
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({
        tools: server.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
      });
    case 'tools/call': {
      const tool = server.tools.find((t) => t.name === msg.params?.name);
      if (!tool) return fail(-32602, `Unknown tool: ${msg.params?.name}`);
      try {
        return reply(await tool.run(msg.params?.arguments ?? {}));
      } catch (err) {
        return reply({ content: [{ type: 'text', text: `Error: ${err?.message ?? err}` }], isError: true });
      }
    }
    default:
      return fail(-32601, `Method not found: ${msg.method}`);
  }
}

/** Serve `server` on this process's stdin/stdout until stdin closes. */
export function serveStdio(server, { onClose } = {}) {
  let buffer = '';
  let chain = Promise.resolve();
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      // Calls run one at a time, in order: the game is turn-based and a
      // human presses one key after another.
      chain = chain.then(async () => {
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n');
          return;
        }
        const res = await handleMessage(msg, server);
        if (res) process.stdout.write(JSON.stringify(res) + '\n');
      });
    }
  });
  process.stdin.on('end', () => {
    chain.then(() => onClose?.());
  });
}
