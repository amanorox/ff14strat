#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createFf14StrategyMcpServer } from './server.js';

async function main(): Promise<void> {
  const { server } = createFf14StrategyMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('[ff14strat-mcp-server] Connected via stdio transport.');
}

main().catch((err) => {
  console.error('[ff14strat-mcp-server] Fatal error:', err);
  process.exit(1);
});
