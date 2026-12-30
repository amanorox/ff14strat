import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { DraftStore } from './engine/draftStore.js';
import { registerPrompts } from './prompts/registerPrompts.js';
import { registerResources } from './resources/registerResources.js';
import { registerTools } from './tools/registerTools.js';

export interface CreateServerResult {
  server: McpServer;
  store: DraftStore;
}

export function createFf14StrategyMcpServer(): CreateServerResult {
  const server = new McpServer(
    {
      name: 'ff14strat-mcp-server',
      version: '1.0.0',
    },
    {
      instructions:
        'FF14 Strategy Movie Studio (StrategyPlan v1.0) authoring assistant. ' +
        'Coordinate rules: origin (0,0) = arena center, +X = East, -Y = North, +Y = South, 0deg = North clockwise. ' +
        'Recommended workflow: create_strategy_template -> calculate_coordinates -> upsert_step / upsert_mechanics / upsert_annotations -> validate_strategy_json -> export_strategy_file or get_draft.',
    }
  );

  const store = new DraftStore();
  registerTools(server, store);
  registerResources(server);
  registerPrompts(server);

  return { server, store };
}
