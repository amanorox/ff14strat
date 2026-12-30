/**
 * StrategyPlan v1.0 JSON Schema, specification markdown, and coordinate reference data
 * exposed through MCP Resources.
 */

export const STRATEGY_PLAN_JSON_SCHEMA: Record<string, unknown> = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://ff14strat.local/schemas/strategy-plan-v1.0.json',
  title: 'FF14 StrategyPlan v1.0',
  description: 'Timeline strategy JSON format for FF14 Strategy Movie Studio.',
  type: 'object',
  required: ['version', 'title', 'duration', 'arena', 'actors', 'steps', 'mechanics'],
  properties: {
    version: { const: '1.0' },
    title: { type: 'string', minLength: 1 },
    description: { type: 'string' },
    duration: { type: 'number', exclusiveMinimum: 0 },
    arena: {
      type: 'object',
      required: ['shape', 'radius', 'pattern', 'markers'],
      properties: {
        shape: { type: 'string', enum: ['circle', 'square'] },
        radius: { type: 'number', exclusiveMinimum: 0 },
        pattern: {
          type: 'string',
          enum: ['none', 'grid', 'rings', 'tiles4x4', 'radial8'],
        },
        backgroundImage: { type: 'string' },
        backgroundOpacity: { type: 'number', minimum: 0, maximum: 1 },
        markers: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'label', 'x', 'y', 'shape', 'color'],
            properties: {
              id: { type: 'string', minLength: 1 },
              label: { type: 'string', minLength: 1 },
              x: { type: 'number' },
              y: { type: 'number' },
              shape: { type: 'string', enum: ['circle', 'square'] },
              color: { type: 'string' },
            },
          },
        },
      },
    },
    actors: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['id', 'name', 'kind'],
        properties: {
          id: { type: 'string', minLength: 1 },
          name: { type: 'string', minLength: 1 },
          kind: { type: 'string', enum: ['player', 'boss'] },
          role: { type: 'string', enum: ['tank', 'healer', 'dps'] },
          job: { type: 'string' },
          color: { type: 'string' },
          radius: { type: 'number', exclusiveMinimum: 0 },
        },
      },
    },
    steps: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['id', 'time', 'title', 'actors'],
        properties: {
          id: { type: 'string', minLength: 1 },
          time: { type: 'number', minimum: 0 },
          title: { type: 'string', minLength: 1 },
          description: { type: 'string' },
          roleNotes: {
            type: 'object',
            additionalProperties: { type: 'string' },
          },
          easing: {
            type: 'string',
            enum: ['linear', 'easeInOut', 'easeOut', 'none'],
          },
          actors: {
            type: 'object',
            additionalProperties: {
              type: 'object',
              required: ['x', 'y'],
              properties: {
                x: { type: 'number' },
                y: { type: 'number' },
                facing: { type: 'number' },
                visible: { type: 'boolean' },
              },
            },
          },
        },
      },
    },
    mechanics: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'type', 'startTime', 'endTime'],
        properties: {
          id: { type: 'string', minLength: 1 },
          type: {
            type: 'string',
            enum: [
              'cast',
              'aoe_circle',
              'aoe_donut',
              'aoe_cone',
              'aoe_line',
              'aoe_cross',
              'stack',
              'tower',
              'tether',
              'knockback',
              'debuff',
              'head_marker',
            ],
          },
          label: { type: 'string' },
          startTime: { type: 'number', minimum: 0 },
          resolveTime: { type: 'number', minimum: 0 },
          endTime: { type: 'number', minimum: 0 },
          color: { type: 'string' },
          relatedActorIds: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    annotations: {
      type: 'array',
      items: {
        oneOf: [
          {
            type: 'object',
            required: ['id', 'kind', 'shape', 'x', 'y', 'width', 'height', 'rotation', 'color'],
            properties: {
              id: { type: 'string', minLength: 1 },
              kind: { const: 'shape' },
              shape: {
                type: 'string',
                enum: ['circle', 'triangle', 'square', 'arrow', 'line', 'diamond', 'cross'],
              },
              x: { type: 'number' },
              y: { type: 'number' },
              width: { type: 'number', exclusiveMinimum: 0 },
              height: { type: 'number', exclusiveMinimum: 0 },
              rotation: { type: 'number' },
              color: { type: 'string' },
              fillColor: { type: 'string' },
              fillOpacity: { type: 'number', minimum: 0, maximum: 1 },
              strokeWidth: { type: 'number', exclusiveMinimum: 0 },
              dashed: { type: 'boolean' },
              opacity: { type: 'number', minimum: 0, maximum: 1 },
              startTime: { type: 'number', minimum: 0 },
              endTime: { type: 'number', minimum: 0 },
            },
          },
          {
            type: 'object',
            required: ['id', 'kind', 'x', 'y', 'rotation', 'color', 'text', 'fontFamily', 'fontSize'],
            properties: {
              id: { type: 'string', minLength: 1 },
              kind: { const: 'text' },
              x: { type: 'number' },
              y: { type: 'number' },
              rotation: { type: 'number' },
              color: { type: 'string' },
              text: { type: 'string', minLength: 1 },
              fontFamily: { type: 'string', minLength: 1 },
              fontSize: { type: 'number', exclusiveMinimum: 0 },
              fontWeight: { type: 'string', enum: ['normal', 'bold'] },
              backgroundColor: { type: 'string' },
              backgroundOpacity: { type: 'number', minimum: 0, maximum: 1 },
              opacity: { type: 'number', minimum: 0, maximum: 1 },
              startTime: { type: 'number', minimum: 0 },
              endTime: { type: 'number', minimum: 0 },
            },
          },
        ],
      },
    },
  },
};

export const STRATEGY_SPECIFICATION_MARKDOWN = `# FF14 Strategy Movie Studio — StrategyPlan v1.0 仕様リファレンス

## 1. 座標系・角度ルール（厳守）
- 単位: メートル (\`m\`)、原点 \`(0, 0)\` = アリーナ中央
- X軸: 東が正 (\`+X\`)、西が負 (\`-X\`)
- Y軸: **南が正 (\`+Y\`)、北が負 (\`-Y\`)**（SVG準拠。数学の直交座標と上下逆）
- 角度 (\`facing\`, \`angle\`, \`rotation\`): 時計回り（\`0°\` = 北 \`-Y\`, \`90°\` = 東 \`+X\`, \`180°\` = 南 \`+Y\`, \`270°\` = 西 \`-X\`）
- 標準アリーナ半径: \`radius: 20\`（円形なら直径 40m、正方形なら 1 辺 40m）

## 2. 補間とステップ設計の重要ルール
- 最初のステップは必ず \`time: 0\` とし、全アクターの初期位置を定義する。
- ステップ A → ステップ B への移動には **B 側の \`easing\`** が適用される。
  - \`"easeInOut"\`: 通常の滑らかな移動（標準）
  - \`"easeOut"\`: ノックバック着地ステップに最適
  - \`"linear"\`: 等速移動・待機区間
  - \`"none"\`: 補間なし（瞬間切替・別パターンへのシーン区切り）
- **待機区間の作り方**: 散開後に着弾まで静止させたい場合は、移動完了ステップと着弾直後ステップに同じ座標を入れる。
- 出現・消滅は \`visible: false\` で表現可能（外周分身・鏡・雑魚など）。

## 3. ギミック種別（全 12 種）
共通必須: \`id\`, \`type\`, \`startTime\`, \`endTime\`（任意: \`label\`, \`resolveTime\`, \`color\`, \`relatedActorIds\`）
通常は \`startTime < resolveTime < endTime\`（\`endTime ≈ resolveTime + 0.5\`）。

1. \`cast\`: \`actorId\`, \`castName\`（\`resolveTime\` 不要）
2. \`aoe_circle\`: \`radius\`, (\`targetActorId\` または \`x, y\`)
3. \`aoe_donut\`: \`innerRadius\`, \`outerRadius\` (\`> innerRadius\`), (\`targetActorId\` または \`x, y\`)
4. \`aoe_cone\`: \`radius\`, \`spreadAngle\`, (\`sourceActorId\` または \`x, y\`), 任意: \`useSourceFacing\`, \`angle\`
5. \`aoe_line\`: \`width\`, \`length\`, (\`sourceActorId\` または \`x, y\`), 向き: \`targetActorId\` または \`angle\`
6. \`aoe_cross\`: \`width\`, \`length\`, (\`targetActorId\` または \`x, y\`), 任意: \`angle\` (\`0\`=+, \`45\`=×)
7. \`stack\`: \`radius\`, (\`targetActorId\` または \`x, y\`), \`relatedActorIds\` に参加メンバー全員
8. \`tower\`: \`x, y, radius\`, 任意: \`requiredCount\`（既定 1）, \`relatedActorIds\` に担当者
9. \`tether\`: (\`fromActorId\` または \`fromX, fromY\`), (\`toActorId\` または \`toX, toY\`), 任意: \`style\` (\`"solid"|"dashed"|"stretch"\`), \`safeDistance\`
10. \`knockback\`: \`distance\`, (\`sourceActorId\` または \`x, y\`), 任意: \`direction\` (\`"radial"|"linear"\`), \`angle\` ※プレイヤーの吹き飛び移動は \`steps\` 側で定義
11. \`debuff\`: \`actorId\`, \`name\`, \`shortLabel\` (1-2文字), 任意: \`iconColor\`
12. \`head_marker\`: \`actorId\`, \`markerText\`, 任意: \`markerColor\`

## 4. 注釈 (\`annotations\`)
- 図形 (\`kind: "shape"\`): \`shape\` (\`circle|triangle|square|arrow|line|diamond|cross\`), \`x, y, width, height, rotation, color\`, 任意: \`fillColor, fillOpacity, strokeWidth, dashed, opacity, startTime, endTime\`
- テキスト (\`kind: "text"\`): \`x, y, rotation, text, fontFamily, fontSize, color\`, 任意: \`fontWeight, backgroundColor, backgroundOpacity, opacity, startTime, endTime\`

## 5. MCP 推奨ワークフロー
1. \`create_strategy_template\` でベースドラフトを作成
2. \`calculate_coordinates\` で散開・頭割り・ノックバック・整列の正確な座標を算出
3. \`upsert_step\` / \`upsert_mechanics\` / \`upsert_annotations\` で段階的に組み立て
4. \`validate_strategy_json\` でスキーマ＋幾何学（散開重複・頭割り集合・塔人数・線伸ばし・着弾時移動中）を自動チェック
5. 必要に応じて \`evaluate_frame\` / \`inspect_timeline\` / \`render_frame_svg\` で確認し、\`export_strategy_file\` または \`get_draft\` で最終 JSON を出力
`;

export const COORDINATE_REFERENCE = {
  coordinateSystem: {
    unit: 'meters',
    origin: { x: 0, y: 0, meaning: 'Arena center' },
    axes: {
      positiveX: 'East',
      negativeX: 'West',
      negativeY: 'North (SVG convention)',
      positiveY: 'South (SVG convention)',
    },
    anglesClockwiseFromNorth: {
      north: 0,
      northEast: 45,
      east: 90,
      southEast: 135,
      south: 180,
      southWest: 225,
      west: 270,
      northWest: 315,
    },
  },
  standardArenaRadius: 20,
  markerColors: {
    A_or_1: '#ef4444',
    B_or_2: '#eab308',
    C_or_3: '#3b82f6',
    D_or_4: '#a855f7',
  },
  roleColors: {
    tank: '#3b82f6',
    healer: '#22c55e',
    dps: '#ef4444',
    boss: '#c084fc',
  },
  jobs: {
    tank: ['PLD', 'WAR', 'DRK', 'GNB'],
    healer: ['WHM', 'SCH', 'AST', 'SGE'],
    melee: ['MNK', 'DRG', 'NIN', 'SAM', 'RPR', 'VPR'],
    ranged: ['BRD', 'MCH', 'DNC'],
    caster: ['BLM', 'SMN', 'RDM', 'PCT'],
  },
  commonPositionsRadius20: {
    cardinalMarkers: {
      A: { x: 0, y: -15 },
      B: { x: 15, y: 0 },
      C: { x: 0, y: 15 },
      D: { x: -15, y: 0 },
    },
    intercardinalMarkers: {
      '1_NW': { x: -10.5, y: -10.5 },
      '2_NE': { x: 10.5, y: -10.5 },
      '3_SE': { x: 10.5, y: 10.5 },
      '4_SW': { x: -10.5, y: 10.5 },
    },
    tiles4x4Centers: [-15, -5, 5, 15],
    bossUptimeDefault: {
      BOSS: { x: 0, y: 0, facing: 0 },
      MT: { x: 0, y: -6 },
      ST: { x: 5.5, y: 2 },
      H1: { x: -5.5, y: 4 },
      H2: { x: 5.5, y: 5 },
      D1: { x: -3.2, y: 6.2 },
      D2: { x: 3.2, y: 6.2 },
      D3: { x: -7.5, y: 1 },
      D4: { x: 7.5, y: 1 },
    },
  },
};
