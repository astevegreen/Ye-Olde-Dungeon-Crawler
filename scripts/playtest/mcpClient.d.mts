import type { Readable, Writable } from 'node:stream';

export interface McpClient {
  initialize(): Promise<unknown>;
  listTools(): Promise<Array<{ name: string; description: string; inputSchema: object }>>;
  callTool(name: string, args?: Record<string, unknown>): Promise<{ content: any[]; isError?: boolean }>;
  close(): Promise<unknown>;
}
export declare function createMcpClient(opts: { input: Writable; output: Readable; onClose?: () => unknown }): McpClient;
export declare function spawnGameServer(env: Record<string, string | undefined>): McpClient;
