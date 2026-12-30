import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

export function registerPrompts(server: McpServer): void {
  server.registerPrompt(
    'create_strategy_from_notes',
    {
      title: 'Create FF14 Strategy JSON from Notes',
      description:
        'Guides the agent through designing, building, geometrically verifying, and exporting a valid StrategyPlan v1.0 JSON from raid notes or macros.',
      argsSchema: {
        notes: z
          .string()
          .describe('Raid mechanic notes, timeline memo, macro text, or gimmick description.'),
        arenaShape: z
          .enum(['circle', 'square'])
          .optional()
          .describe('Preferred arena shape (circle or square).'),
        partySize: z
          .enum(['8man', '4man'])
          .optional()
          .describe('Party size preset (8man or 4man).'),
      },
    },
    async ({ notes, arenaShape, partySize }) => {
      const shapeHint = arenaShape ? `アリーナ形状は "${arenaShape}"` : 'アリーナ形状はメモ内容に合わせて適切に選択';
      const partyHint = partySize ? `パーティ編成は "${partySize}"` : 'パーティ編成は基本 8人 (MT/ST/H1/H2/D1/D2/D3/D4)';

      return {
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: [
                '以下の攻略メモをもとに、FF14 Strategy Movie Studio 用の攻略タイムライン JSON（StrategyPlan v1.0）を作成してください。',
                '',
                `条件: ${shapeHint} / ${partyHint}`,
                '',
                '【推奨手順】',
                '1. 必要に応じて `ff14strat://docs/specification` を参照して座標規約（北が -Y、時計回り角度）を確認する。',
                '2. `create_strategy_template` でベースとなるドラフトを作成する。',
                '3. `calculate_coordinates` を使って、散開・頭割り・ノックバック着地・整列などの正確な座標を計算する。',
                '4. `upsert_step`（着弾前の待機ステップも忘れずに）と `upsert_mechanics`、`upsert_annotations` で段階的に組み立てる。各ステップに分かりやすい `title`, `description`, `roleNotes` を入れる。',
                '5. `validate_strategy_json` を実行し、構文エラーだけでなく幾何学チェック（散開重複・頭割り集合・塔人数・線伸ばし距離・着弾時移動中）の問題がなくなるまで修正する。',
                '6. `inspect_timeline` で移動速度や全体構成を確認し、`get_draft` で最終 JSON を取得してユーザーに提示する（ファイル保存の要望があれば `export_strategy_file` を使う）。',
                '',
                '【攻略メモ】',
                notes,
              ].join('\n'),
            },
          },
        ],
      };
    }
  );

  server.registerPrompt(
    'review_and_fix_strategy',
    {
      title: 'Review and Fix StrategyPlan JSON',
      description:
        'Audits an existing StrategyPlan v1.0 JSON for schema errors, coordinate/angle mistakes, AoE overlaps, stack/tower/tether mismatches, and missing hold steps.',
      argsSchema: {
        strategyJsonOrPath: z
          .string()
          .describe('Raw StrategyPlan JSON string or local file path to review.'),
        focus: z
          .string()
          .optional()
          .describe('Optional specific concern or modification request from the user.'),
      },
    },
    async ({ strategyJsonOrPath, focus }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              '以下の FF14 StrategyPlan v1.0 JSON をレビューし、問題点があれば修正版を作成してください。',
              '',
              '【手順】',
              '1. `load_draft` で対象 JSON（またはファイル）をドラフトに読み込む。',
              '2. `validate_strategy_json`（checkGeometry: true）と `inspect_timeline` を実行して、スキーマエラー・警告・幾何学的不整合・移動速度異常を洗い出す。',
              '3. 問題がある時刻は `evaluate_frame` で各アクターの座標とギミック状態を確認する。',
              '4. 必要な修正を `upsert_step` / `upsert_mechanics` / `update_plan_settings` 等で反映し、再検証でエラー・重大な幾何学警告が 0 件になることを確認する。',
              '5. 修正内容の要約と最終 JSON を提示する。',
              focus ? `\n【重点確認・修正要望】\n${focus}` : '',
              '',
              '【対象 JSON またはファイルパス】',
              strategyJsonOrPath,
            ]
              .filter(Boolean)
              .join('\n'),
          },
        },
      ],
    })
  );
}
