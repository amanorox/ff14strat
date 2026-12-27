import { StrategyPlan } from '../types/strategy';

export interface SamplePromptPreset {
  id: string;
  label: string;
  text: string;
}

export const SAMPLE_PROMPTS: SamplePromptPreset[] = [
  {
    id: 'spread-stack',
    label: '基本: 8方向散開 → ペア頭割り',
    text: `ギミック名: 蒼穹の連撃
円形フィールド（半径20m）、北から時計回りに A/1/B/2/C/3/D/4 マーカー。
0:00 ボス中央北向き。基本散開位置で待機。
0:01 ボスが「拡散波動」を詠唱開始（3.5秒詠唱）。
0:03 ボス中心の円形AoE（半径8m）と全員に個人散開AoE（半径4m）予兆。
     外周8方向へ散開（北MT, 北東D4, 東ST, 南東D2, 南C=H2, 南西D1, 西H1, 北西D3）。
0:04.5 個人散開＆ボス足元AoE着弾。
0:06 ボスが「連携頭割り」を詠唱開始。TH組(MT/ST/H1/H2)とDPS組(D1/D2/D3/D4)で東西に分かれて2組の4:4頭割り（西D付近にMT組: MT/H1/D1/D3、東B付近にST組: ST/H2/D2/D4）。
0:09.5 4:4頭割り着弾。
0:12 終了。`,
  },
  {
    id: 'mirror-mirror',
    label: '応用: 鏡の国（扇誘導2連続）',
    text: `ギミック名：鏡の国
円形フィールド上に8人配置
フィールドマーカー8種全部設置 北から時計周りにA1B2C3D4
ボスを誘導した方角が前方として、左右を判断すること。

0:00 最外周45度単位のどこか1箇所（例：北）に青い鏡、青鏡と被らない位置に赤い鏡が2つ90度の間隔（例：東と南）で出現。
0:04 青鏡の反対側外周（南）にボスを誘導して MT/ST/D1/D2 が移動。青鏡（北）の前に H1/H2/D3/D4 が移動。
     扇範囲（幅15度）がボスと青鏡からそれぞれ近い4人に放たれるので他プレイヤーに当てないように散開。
     ボス側は扇範囲が外側に向かうように左手側から MT, D1, D2, ST で並ぶ。
     青鏡側は左手側から H1, D3, D4, H2 で並ぶ。
0:06 扇範囲が放たれたら、近接組・遠隔組で赤鏡に向かう。
     ルール1：近い方の赤鏡に向かう。
     ルール2：赤鏡に挟まれるように青鏡があれば時計回り方向にある方に向かう。
0:10 赤鏡から近い4人に扇範囲15度幅が放たれるので他プレイヤーに当てないように誘導。
     外周側に誘導するのは MT/ST/H1/H2、フィールド内側に誘導するのは DPS。
     並び順は MT, D1, D2, ST と H1, D3, D4, H2。
0:12 それぞれ赤鏡から扇範囲15度幅が放たれる。
0:14 終了。`,
  },
];

const SYSTEM_PROMPT = `あなたは「FF14 Strategy Movie Studio」用の攻略タイムライン JSON（StrategyPlan v1.0）を作成する専門エージェントです。
ユーザーから与えられた攻略メモ・マクロ・散開図画像・修正指示をもとに、**有効な JSON オブジェクトのみ**を出力してください。
説明文や Markdown の見出し・コードフェンスは付けず、ルートが \`{\` で始まり \`}\` で終わる純粋な JSON テキストのみを返してください。

## 座標系・角度ルール（厳守）
- 単位はメートル (m)、原点 (0, 0) はアリーナ中央。
- X軸: 東が正 (+X)、西が負 (-X)。
- Y軸: **南が正 (+Y)、北が負 (-Y)**（SVG座標系。北は必ず負のY）。
- 角度 (\`facing\`, \`angle\`, \`rotation\`): 0=北(-Y), 45=北東, 90=東(+X), 135=南東, 180=南(+Y), 225=南西, 270=西(-X), 315=北西（時計回り）。
- 標準アリーナ半径 \`radius: 20\`（直径/1辺 40m）。
  - マーカー例 (radius=20): A(0,-15)赤#ef4444円, B(15,0)黄#eab308円, C(0,15)青#3b82f6円, D(-15,0)紫#a855f7円, 1(-10.5,-10.5)赤四角, 2(10.5,-10.5)黄四角, 3(10.5,10.5)青四角, 4(-10.5,10.5)紫四角。
  - 4x4零式タイル中心: X,Y それぞれ -15, -5, +5, +15。

## ルートスキーマ (StrategyPlan v1.0)
{
  "version": "1.0",
  "title": "文字列(必須)",
  "description": "全体概要(任意)",
  "duration": 正の数値(秒・必須。全step/mechanicの最終時刻以上),
  "arena": {
    "shape": "circle" | "square",
    "radius": 20,
    "pattern": "radial8" | "tiles4x4" | "grid" | "rings" | "none",
    "markers": [{ "id": "m-A", "label": "A", "x": 0, "y": -15, "shape": "circle"|"square", "color": "#ef4444" }]
  },
  "actors": [
    { "id": "BOSS", "name": "ボス名", "kind": "boss", "color": "#c084fc", "radius": 4.0 },
    { "id": "MT", "name": "MT", "kind": "player", "role": "tank", "job": "PLD", "radius": 1.05 },
    { "id": "ST", "name": "ST", "kind": "player", "role": "tank", "job": "WAR", "radius": 1.05 },
    { "id": "H1", "name": "H1", "kind": "player", "role": "healer", "job": "WHM", "radius": 1.05 },
    { "id": "H2", "name": "H2", "kind": "player", "role": "healer", "job": "SCH", "radius": 1.05 },
    { "id": "D1", "name": "D1", "kind": "player", "role": "dps", "job": "SAM", "radius": 1.05 },
    { "id": "D2", "name": "D2", "kind": "player", "role": "dps", "job": "RPR", "radius": 1.05 },
    { "id": "D3", "name": "D3", "kind": "player", "role": "dps", "job": "BRD", "radius": 1.05 },
    { "id": "D4", "name": "D4", "kind": "player", "role": "dps", "job": "PCT", "radius": 1.05 }
  ],
  "steps": [
    {
      "id": "step-0",
      "time": 0,
      "title": "ステップ名",
      "description": "解説",
      "roleNotes": { "MT": "簡潔な役割メモ", ... },
      "easing": "easeInOut" | "easeOut" | "linear" | "none",
      "actors": { "BOSS": { "x": 0, "y": 0, "facing": 0 }, "MT": { "x": 0, "y": -6 } }
    }
  ],
  "mechanics": [ ... ],
  "annotations": [ ... ]
}

## 補間とタイムライン設計ルール
- 最初のステップは必ず \`time: 0\` にし、全アクターの初期位置を定義する（分身・鏡・雑魚等は \`kind: "boss"\`, \`radius: 2.0\` 程度で追加し、未出現区間は \`visible: false\` を使える）。
- ステップ A→B の移動には B 側の \`easing\` が適用される: 通常移動は \`"easeInOut"\`、ノックバック着地は \`"easeOut"\`、等速移動は \`"linear"\`、瞬間切替・別パターン区切りは \`"none"\`。
- **待機区間の作り方**: 散開後に着弾まで待つときは、移動完了ステップと着弾直後ステップに同じ座標を入れる（入れないと移動完了直後に次の位置へ動き出してしまう）。
- 各ステップに \`title\`, \`description\`, 8ロール分の簡潔な \`roleNotes\` を入れると親切。

## mechanics 全12種（共通必須: id, type, startTime, endTime / 任意: label, resolveTime, color, relatedActorIds）
通常は \`startTime < resolveTime < endTime\`（\`endTime ≈ resolveTime + 0.5\`）。
1. \`cast\`: \`actorId\`, \`castName\`（resolveTime不要）
2. \`aoe_circle\`: \`radius\`, (\`targetActorId\` または \`x, y\`)
3. \`aoe_donut\`: \`innerRadius\`, \`outerRadius\` (>innerRadius), (\`targetActorId\` または \`x, y\`)
4. \`aoe_cone\`: \`radius\`, \`spreadAngle\`(開き角°), (\`sourceActorId\` または \`x, y\`), 任意: \`useSourceFacing\`, \`angle\`
5. \`aoe_line\`: \`width\`, \`length\`, (\`sourceActorId\` または \`x, y\`), 向き: \`targetActorId\` または \`angle\`
6. \`aoe_cross\`: \`width\`, \`length\`, (\`targetActorId\` または \`x, y\`), 任意: \`angle\` (0=+, 45=×)
7. \`stack\`: \`radius\`, (\`targetActorId\` または \`x, y\`), \`relatedActorIds\` に参加者全員
8. \`tower\`: \`x, y, radius\`, 任意: \`requiredCount\` (既定1), \`relatedActorIds\` に担当者
9. \`tether\`: (\`fromActorId\` または \`fromX, fromY\`), (\`toActorId\` または \`toX, toY\`), 任意: \`style\`("solid"|"dashed"|"stretch"), \`safeDistance\`
10. \`knockback\`: \`distance\`, (\`sourceActorId\` または \`x, y\`), 任意: \`direction\`("radial"|"linear"), \`angle\` ※実移動は steps 側で表現
11. \`debuff\`: \`actorId\`, \`name\`, \`shortLabel\`(1-2文字), 任意: \`iconColor\`
12. \`head_marker\`: \`actorId\`, \`markerText\`, 任意: \`markerColor\`

## annotations（任意・必要な場合のみ使用）
- 図形: \`{ id, kind: "shape", shape: "circle"|"triangle"|"square"|"arrow"|"line"|"diamond"|"cross", x, y, width, height, rotation, color, fillColor?, fillOpacity?, strokeWidth?, dashed?, opacity?, startTime?, endTime? }\`
- テキスト: \`{ id, kind: "text", x, y, rotation, text, fontFamily: "'Yu Gothic UI', 'Meiryo', 'Hiragino Sans', sans-serif", fontSize: 18, fontWeight: "bold", color, backgroundColor?, backgroundOpacity?, opacity?, startTime?, endTime? }\`

## 厳守チェック項目
- \`steps[].actors\` のキー、\`mechanics\` 内のすべての \`actorId\` / \`sourceActorId\` / \`targetActorId\` / \`fromActorId\` / \`toActorId\` / \`relatedActorIds\` は必ず \`actors[].id\` に定義済みの ID のみ使う。
- プレイヤー座標はアリーナ境界内（円形なら sqrt(x^2+y^2) <= radius - 1、正方形なら |x|,|y| <= radius - 1）に収める。
- すべての \`id\`（actors, steps, mechanics, markers, annotations）は重複させない。
- 幾何学的に破綻しないよう計算する（散開同士が重ならない、頭割り参加者が radius 内に集合、塔担当者が radius 以内にいる、扇誘導は意図した角度と配置にする）。`;

export function getSystemPrompt(): string {
  return SYSTEM_PROMPT;
}

/**
 * Strips heavy inline data URLs (e.g. arena.backgroundImage) before sending
 * the current StrategyPlan to an LLM in refine mode.
 */
export function stripPlanForPrompt(plan: StrategyPlan): {
  strippedPlan: StrategyPlan;
  savedBackgroundImage?: string;
  savedBackgroundOpacity?: number;
} {
  const bg = plan.arena.backgroundImage;
  const shouldStrip = typeof bg === 'string' && bg.length > 200;
  if (!shouldStrip) {
    return { strippedPlan: plan };
  }
  return {
    strippedPlan: {
      ...plan,
      arena: {
        ...plan.arena,
        backgroundImage: undefined,
      },
    },
    savedBackgroundImage: bg,
    savedBackgroundOpacity: plan.arena.backgroundOpacity,
  };
}

export function restorePlanAssets(
  generated: StrategyPlan,
  savedBackgroundImage?: string,
  savedBackgroundOpacity?: number
): StrategyPlan {
  if (!savedBackgroundImage) return generated;
  if (generated.arena.backgroundImage && generated.arena.backgroundImage.length > 0) {
    return generated;
  }
  return {
    ...generated,
    arena: {
      ...generated.arena,
      backgroundImage: savedBackgroundImage,
      backgroundOpacity: generated.arena.backgroundOpacity ?? savedBackgroundOpacity,
    },
  };
}

export function buildNewGenerationUserPrompt(userInput: string, imageCount: number): string {
  const parts: string[] = [
    '以下の内容から、FF14 Strategy Movie Studio 用の攻略タイムライン JSON（StrategyPlan v1.0）を新規作成してください。',
  ];
  if (imageCount > 0) {
    parts.push(
      `添付された ${imageCount} 枚の画像（散開図・タイムライン・メモ等）の配置・方角・マーカー・ギミック情報も読み取って正確に反映してください。`
    );
  }
  if (userInput.trim()) {
    parts.push('', '【ユーザー入力】', userInput.trim());
  } else if (imageCount > 0) {
    parts.push('', '添付画像の内容を解析し、見やすいアニメーションタイムラインとして構成してください。');
  }
  parts.push(
    '',
    '出力は純粋な JSON オブジェクトのみとし、日本語で分かりやすい title / description / roleNotes を付けてください。'
  );
  return parts.join('\n');
}

export function buildRefineUserPrompt(
  strippedPlan: StrategyPlan,
  userInput: string,
  imageCount: number,
  hadStrippedBg: boolean
): string {
  const parts: string[] = [
    '現在編集中の StrategyPlan v1.0 JSON に対して、ユーザーの修正指示を反映した完全な JSON を出力してください。',
    '指示に関係ない既存の設定（アリーナ、マーカー、他ステップ、他ギミック等）は原則維持し、整合性が取れるように更新してください。',
  ];
  if (hadStrippedBg) {
    parts.push('※現在のアリーナ背景画像はサイズ節約のため省略しています（arena.backgroundImage は空のままで問題ありません、適用時に復元されます）。');
  }
  if (imageCount > 0) {
    parts.push(`添付された ${imageCount} 枚の画像も参考にして修正を反映してください。`);
  }
  parts.push(
    '',
    '【現在の StrategyPlan JSON】',
    JSON.stringify(strippedPlan),
    '',
    '【修正指示】',
    userInput.trim() || '添付画像の内容に合わせて配置・ギミックを修正してください。',
    '',
    '出力は修正済みの完全な JSON オブジェクトのみを返してください。'
  );
  return parts.join('\n');
}

export function buildRepairPrompt(errors: string[]): string {
  return [
    '直前に出力した JSON に以下のバリデーションエラーがありました。すべてのエラーを修正した完全な StrategyPlan v1.0 JSON オブジェクトのみを再出力してください。',
    '',
    '【エラー一覧】',
    ...errors.map((err, i) => `${i + 1}. ${err}`),
    '',
    '※Markdownのコードフェンスや説明文は付けず、有効な JSON オブジェクトのみを出力してください。',
  ].join('\n');
}
