export interface ToolResult {
  content: unknown[];
  isError?: boolean;
}
export interface McpTool {
  name: string;
  description: string;
  inputSchema: object;
  run: (args: any) => Promise<ToolResult>;
}
export interface McpServer {
  name: string;
  version: string;
  tools: McpTool[];
}
export declare function handleMessage(msg: unknown, server: McpServer): Promise<object | null>;
export declare function serveStdio(server: McpServer, opts?: { onClose?: () => void }): void;
