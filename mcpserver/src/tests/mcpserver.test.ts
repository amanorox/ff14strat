import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createFf14StrategyMcpServer } from '../server.js';
import { SAMPLE_STRATEGY } from '../engine/templates.js';
import { validateStrategyPlanDetailed } from '../engine/validation.js';

function parseToolJson(result: Awaited<ReturnType<Client['callTool']>>): Record<string, unknown> {
  const content = result.content as Array<{ type: string; text?: string }>;
  assert.ok(content.length > 0, 'Tool result must contain at least one content block');
  assert.equal(content[0].type, 'text');
  return JSON.parse(content[0].text ?? '{}') as Record<string, unknown>;
}

describe('FF14 Strategy MCP Server', () => {
  it('exposes all tools, resources, and prompts over MCP protocol', async () => {
    const { server } = createFf14StrategyMcpServer();
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const toolsRes = await client.listTools();
      const toolNames = toolsRes.tools.map((t) => t.name).sort();
      assert.deepEqual(toolNames, [
        'calculate_coordinates',
        'create_strategy_template',
        'delete_items',
        'evaluate_frame',
        'export_strategy_file',
        'get_draft',
        'inspect_timeline',
        'load_draft',
        'render_frame_svg',
        'shift_timeline',
        'update_plan_settings',
        'upsert_annotations',
        'upsert_mechanics',
        'upsert_step',
        'validate_strategy_json',
      ]);

      const resourcesRes = await client.listResources();
      const resourceUris = resourcesRes.resources.map((r) => r.uri).sort();
      assert.deepEqual(resourceUris, [
        'ff14strat://docs/specification',
        'ff14strat://reference/coordinates',
        'ff14strat://schema/strategy-plan',
        'ff14strat://templates/minimal',
        'ff14strat://templates/sample',
      ]);

      for (const uri of resourceUris) {
        const readRes = await client.readResource({ uri });
        assert.ok(readRes.contents.length === 1);
        const first = readRes.contents[0];
        assert.ok('text' in first && first.text.length > 50);
      }

      const promptsRes = await client.listPrompts();
      const promptNames = promptsRes.prompts.map((p) => p.name).sort();
      assert.deepEqual(promptNames, [
        'create_strategy_from_notes',
        'review_and_fix_strategy',
      ]);

      const promptResult = await client.getPrompt({
        name: 'create_strategy_from_notes',
        arguments: { notes: '8方向散開から頭割り', arenaShape: 'circle', partySize: '8man' },
      });
      assert.ok(promptResult.messages.length === 1);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('supports end-to-end authoring, validation, simulation, SVG rendering, and file export', async () => {
    const { server } = createFf14StrategyMcpServer();
    const client = new Client({ name: 'authoring-test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ff14strat-mcp-'));
    try {
      // 1. Create template in draft
      const created = parseToolJson(
        await client.callTool({
          name: 'create_strategy_template',
          arguments: {
            title: 'テスト攻略：散開→頭割り',
            duration: 12,
            arenaShape: 'circle',
            arenaRadius: 20,
            markerPreset: 'clock_a1b2',
            partyPreset: '8man',
            draftId: 'test-draft',
          },
        })
      );
      assert.equal(created.ok, true);
      assert.equal(created.savedToDraft, 'test-draft');

      // 2. Calculate clock8 formation coordinates
      const clock = parseToolJson(
        await client.callTool({
          name: 'calculate_coordinates',
          arguments: {
            mode: 'formation',
            formation: 'clock8',
            radius: 14,
          },
        })
      );
      assert.equal(clock.ok, true);
      const clockPositions = clock.positions as Record<string, { x: number; y: number }>;
      assert.equal(clockPositions.MT.x, 0);
      assert.equal(clockPositions.MT.y, -14);

      // 3. Calculate knockback landing
      const kb = parseToolJson(
        await client.callTool({
          name: 'calculate_coordinates',
          arguments: {
            mode: 'knockback',
            px: 0,
            py: -3,
            sx: 0,
            sy: 0,
            distance: 11,
            direction: 'radial',
          },
        })
      );
      assert.equal(kb.endX, 0);
      assert.equal(kb.endY, -14);
      assert.equal(kb.fallsOffArena, false);

      // 4. Add spread step + hold step
      const spreadActors: Record<string, { x: number; y: number }> = {};
      for (const [id, pt] of Object.entries(clockPositions)) {
        spreadActors[id] = { x: pt.x, y: pt.y };
      }

      const step1 = parseToolJson(
        await client.callTool({
          name: 'upsert_step',
          arguments: {
            draftId: 'test-draft',
            stepId: 'step-spread',
            time: 3.0,
            title: '8方向散開',
            actors: spreadActors,
            roleNotes: { MT: '北へ散開' },
          },
        })
      );
      assert.equal(step1.ok, true);
      assert.equal(step1.action, 'created');

      const step1Hold = parseToolJson(
        await client.callTool({
          name: 'upsert_step',
          arguments: {
            draftId: 'test-draft',
            stepId: 'step-spread-hold',
            time: 4.8,
            title: '散開着弾待機',
            seedMode: 'previous',
            easing: 'linear',
          },
        })
      );
      assert.equal(step1Hold.ok, true);

      // 5. Upsert mechanics (cast + chariot + 8 spreads)
      const mechs = parseToolJson(
        await client.callTool({
          name: 'upsert_mechanics',
          arguments: {
            draftId: 'test-draft',
            mechanics: [
              {
                id: 'cast-1',
                type: 'cast',
                actorId: 'BOSS',
                castName: '拡散波動',
                startTime: 0.5,
                endTime: 4.2,
              },
              {
                id: 'aoe-center',
                type: 'aoe_circle',
                label: 'チャリオット',
                targetActorId: 'BOSS',
                radius: 8,
                startTime: 1.0,
                resolveTime: 4.2,
                endTime: 4.7,
              },
              ...Object.keys(clockPositions).map((id) => ({
                id: `spread-${id}`,
                type: 'aoe_circle',
                label: `散開 (${id})`,
                targetActorId: id,
                radius: 4.0,
                startTime: 1.5,
                resolveTime: 4.2,
                endTime: 4.7,
                relatedActorIds: [id],
              })),
            ],
          },
        })
      );
      assert.equal(mechs.ok, true);
      assert.deepEqual(mechs.geometryIssues, []);

      // 6. Upsert annotations
      const anns = parseToolJson(
        await client.callTool({
          name: 'upsert_annotations',
          arguments: {
            draftId: 'test-draft',
            annotations: [
              {
                id: 'ann-label',
                kind: 'text',
                x: 0,
                y: -17,
                text: '北基準',
                startTime: 1.0,
                endTime: 5.0,
              },
            ],
          },
        })
      );
      assert.equal(anns.ok, true);
      assert.equal(anns.annotationCount, 1);

      // 7. Shift timeline and verify duration adjusted
      const shifted = parseToolJson(
        await client.callTool({
          name: 'shift_timeline',
          arguments: {
            draftId: 'test-draft',
            fromTime: 3.0,
            deltaSeconds: 1.0,
          },
        })
      );
      assert.equal(shifted.ok, true);
      assert.equal(shifted.duration, 13);

      // 8. Validate draft
      const validated = parseToolJson(
        await client.callTool({
          name: 'validate_strategy_json',
          arguments: { draftId: 'test-draft' },
        })
      );
      assert.equal(validated.valid, true);
      assert.equal(validated.errorCount, 0);
      assert.equal(validated.geometryIssueCount, 0);

      // 9. Evaluate frame and inspect timeline
      const evalRes = parseToolJson(
        await client.callTool({
          name: 'evaluate_frame',
          arguments: { draftId: 'test-draft', time: 5.2 },
        })
      );
      assert.equal(evalRes.ok, true);

      const inspectRes = parseToolJson(
        await client.callTool({
          name: 'inspect_timeline',
          arguments: { draftId: 'test-draft' },
        })
      );
      assert.equal(inspectRes.ok, true);

      // 10. Render SVG preview to file
      const svgPath = path.join(tmpDir, 'frame.svg');
      const svgRes = parseToolJson(
        await client.callTool({
          name: 'render_frame_svg',
          arguments: { draftId: 'test-draft', time: 5.2, outputPath: svgPath },
        })
      );
      assert.equal(svgRes.ok, true);
      const svgContent = await fs.readFile(svgPath, 'utf8');
      assert.ok(svgContent.startsWith('<svg '));
      assert.ok(svgContent.includes('テスト攻略'));

      // 11. Export JSON file and reload it into a new draft
      const jsonPath = path.join(tmpDir, 'strategy.json');
      const exportRes = parseToolJson(
        await client.callTool({
          name: 'export_strategy_file',
          arguments: { draftId: 'test-draft', outputPath: jsonPath },
        })
      );
      assert.equal(exportRes.ok, true);

      const loadRes = parseToolJson(
        await client.callTool({
          name: 'load_draft',
          arguments: { filePath: jsonPath, draftId: 'reloaded' },
        })
      );
      assert.equal(loadRes.ok, true);

      // 12. Delete annotation from reloaded draft
      const delRes = parseToolJson(
        await client.callTool({
          name: 'delete_items',
          arguments: { draftId: 'reloaded', annotationIds: ['ann-label'] },
        })
      );
      assert.equal(delRes.ok, true);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
      await client.close();
      await server.close();
    }
  });

  it('validates SAMPLE_STRATEGY cleanly and detects geometric issues on flawed plans', () => {
    const clean = validateStrategyPlanDetailed(JSON.stringify(SAMPLE_STRATEGY), {
      checkGeometry: true,
    });
    assert.equal(clean.valid, true);
    assert.equal(clean.errors.length, 0);
    assert.equal(clean.geometryIssues.length, 0);

    // Intentionally introduce spread overlap, missing stack member, empty tower, and unstretched tether
    const broken = structuredClone(SAMPLE_STRATEGY);
    // Move ST right on top of MT during spread
    broken.steps[1].actors.ST = { x: 0.5, y: -14.5 };
    broken.steps[2].actors.ST = { x: 0.5, y: -14.5 };
    // Move D3 far outside MT stack
    broken.steps[3].actors.D3 = { x: 12, y: 12 };
    broken.steps[4].actors.D3 = { x: 12, y: 12 };
    // Move H1 off the NW tower and MT too close for stretch tether
    broken.steps[6].actors.H1 = { x: -2, y: -2 };
    broken.steps[7].actors.H1 = { x: -2, y: -2 };
    broken.steps[6].actors.MT = { x: 0, y: -5 };
    broken.steps[7].actors.MT = { x: 0, y: -5 };

    const audited = validateStrategyPlanDetailed(JSON.stringify(broken), {
      checkGeometry: true,
    });
    assert.equal(audited.valid, true);
    const categories = new Set(audited.geometryIssues.map((i) => i.category));
    assert.ok(categories.has('spread_overlap'), 'Should detect spread overlap');
    assert.ok(categories.has('stack_missing'), 'Should detect stack member outside radius');
    assert.ok(categories.has('tower_count'), 'Should detect insufficient tower players');
    assert.ok(categories.has('tether_stretch'), 'Should detect unstretched tether');
  });

  it('boots cleanly over real stdio transport', async () => {
    const entryPath = path.resolve(process.cwd(), 'dist/index.js');
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [entryPath],
    });
    const client = new Client({ name: 'stdio-smoke-client', version: '1.0.0' });

    await client.connect(transport);
    try {
      const tools = await client.listTools();
      assert.equal(tools.tools.length, 15);
    } finally {
      await client.close();
    }
  });
});
