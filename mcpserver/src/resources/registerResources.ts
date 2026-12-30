import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  COORDINATE_REFERENCE,
  STRATEGY_PLAN_JSON_SCHEMA,
  STRATEGY_SPECIFICATION_MARKDOWN,
} from '../schema/strategyJsonSchema.js';
import { createStrategyTemplate, SAMPLE_STRATEGY } from '../engine/templates.js';

export function registerResources(server: McpServer): void {
  server.registerResource(
    'strategy_specification',
    'ff14strat://docs/specification',
    {
      title: 'StrategyPlan v1.0 Specification',
      description:
        'Complete authoring specification for FF14 Strategy Movie Studio JSON (coordinate system, angles, 12 mechanic types, annotations, easing, and workflow).',
      mimeType: 'text/markdown',
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'text/markdown',
          text: STRATEGY_SPECIFICATION_MARKDOWN,
        },
      ],
    })
  );

  server.registerResource(
    'strategy_json_schema',
    'ff14strat://schema/strategy-plan',
    {
      title: 'StrategyPlan v1.0 JSON Schema',
      description: 'JSON Schema (Draft 2020-12) describing the StrategyPlan v1.0 document structure.',
      mimeType: 'application/schema+json',
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/schema+json',
          text: JSON.stringify(STRATEGY_PLAN_JSON_SCHEMA, null, 2),
        },
      ],
    })
  );

  server.registerResource(
    'template_minimal',
    'ff14strat://templates/minimal',
    {
      title: 'Minimal 8-man Strategy Template',
      description: 'Ready-to-use minimal StrategyPlan v1.0 JSON template with 8-man party and standard circle arena.',
      mimeType: 'application/json',
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify(
            createStrategyTemplate({
              title: 'ギミック解説タイトル',
              description: 'このギミックの概要説明。',
              duration: 12,
              arenaShape: 'circle',
              arenaRadius: 20,
              arenaPattern: 'radial8',
              markerPreset: 'cardinals',
              partyPreset: '8man',
            }),
            null,
            2
          ),
        },
      ],
    })
  );

  server.registerResource(
    'template_sample',
    'ff14strat://templates/sample',
    {
      title: 'Full Sample Strategy (Savage Demo)',
      description:
        'Complete multi-phase example demonstrating spread, cone dodge + 4:4 stacks, radial knockback, towers, stretch tethers, and baited line AoEs.',
      mimeType: 'application/json',
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify(SAMPLE_STRATEGY, null, 2),
        },
      ],
    })
  );

  server.registerResource(
    'coordinate_reference',
    'ff14strat://reference/coordinates',
    {
      title: 'FF14 Arena Coordinates & Reference',
      description:
        'Quick reference of FF14 SVG coordinates, clockwise angles, marker colors, job codes, 4x4 tile centers, and standard uptime positions.',
      mimeType: 'application/json',
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify(COORDINATE_REFERENCE, null, 2),
        },
      ],
    })
  );
}
