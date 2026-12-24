---
name: ff14-strategy-json
description: FF14 Strategy Movie Studio 用の攻略タイムライン JSON（StrategyPlan v1.0）を作成・検証・修正するためのガイドと仕様リファレンス。ユーザーから「〇〇のギミック解説JSONを作って」「散開図・タイムラインをアニメーション化したい」などの依頼があったときに使用する。
---

# SKILLS.md — FF14 Strategy Movie Studio JSON作成ガイド（AIエージェント向け手順書）

このドキュメントは、AIエージェントが **FF14 Strategy Movie Studio** に読み込める攻略タイムライン JSON（`StrategyPlan` v1.0）を作成・検証・修正するための手順書および仕様リファレンスです。

ユーザーから「〇〇のギミック解説JSONを作って」「この散開図・タイムラインをアニメーション化したい」と依頼された際は、本手順書に従って JSON データを生成してください。

---

## 1. 作成の基本ワークフロー

AIエージェントは以下の 5 ステップで JSON を作成します。

1. **要件の整理**: 対象ギミック、アリーナ形状（円形 / 正方形）と床模様、参加ロール（標準8人、4人パーティ、複数ボス/分身など）、処理手順（散開・頭割り・塔・線・ノックバック等）、必要に応じて補足用の図形・テキスト注釈（`annotations`）を把握する。不足があればユーザーに確認する。
2. **タイムライン設計**: 全体の尺（`duration`）と、動きの節目となるキーフレーム（`steps`）、ギミック（`mechanics`）、注釈（`annotations`）の発生・着弾・終了時刻を秒単位で設計する。
3. **座標・幾何学計算**: 後述の座標系・角度ルールに従い、各ステップのアクター座標とギミック位置を算出する。
   - 散開AoE同士が不要に重なっていないか
   - 頭割りメンバーが `stack.radius` 内に集合しているか
   - 塔担当者が `tower` の `(x, y)` から `radius` 以内にいるか
   - 線伸ばし（`style: "stretch"`）で最終位置が `safeDistance` 以上離れているか
   - ノックバック前後の移動距離が `knockback.distance` と概ね一致しているか
4. **JSON生成とセルフチェック**: 巻末のチェックリストとスキーマ仕様に照らして構文・必須項目・ID重複・時刻整合性を確認する。
5. **出力と読み込み案内**: 純粋な JSON（ファイル保存またはコードブロック）として提示し、アプリ上部の **`読込`** ボタン、または編集モードの **「JSON」タブ** から読み込めることを案内する。

---

## 2. 座標系・角度・単位のルール（重要）

本ツールは **SVG 準拠の2D座標系** と **FF14 準拠の時計回り角度** を採用しています。

### 座標系（単位: メートル `m`）
- **原点 `(0, 0)`**: アリーナ中央
- **X軸**: 東が正 (`+X`)、西が負 (`-X`)
- **Y軸**: **南が正 (`+Y`)、北が負 (`-Y`)** ※数学のY軸とは上下逆なので注意
- **標準アリーナサイズ**: `radius: 20`
  - `shape: "circle"` の場合: 半径 `20m`（直径 `40m`）
  - `shape: "square"` の場合: 1辺 `40m`（`-20 <= x <= 20`, `-20 <= y <= 20`）

```text
           北 (0, -20) [0°]
                 ▲
                 │
西 (-20, 0) ◄───(0, 0)───► 東 (+20, 0) [90°]
   [270°]        │
                 ▼
           南 (0, +20) [180°]
```

### 角度（`facing`, `angle`）
- `0` = 北 (`-Y`)
- `45` = 北東 (`+X, -Y`)
- `90` = 東 (`+X`)
- `135` = 南東 (`+X, +Y`)
- `180` = 南 (`+Y`)
- `225` = 南西 (`-X, +Y`)
- `270` = 西 (`-X`)
- `315` = 北西 (`-X, -Y`)

### よく使う座標の早見表（`arena.radius = 20` 基準）

| 用途 | 位置の例 |
| --- | --- |
| 東西南北マーカー（A/B/C/D） | A(北): `(0, -15)`, B(東): `(15, 0)`, C(南): `(0, 15)`, D(西): `(-15, 0)` |
| 斜め4方向マーカー（1/2/3/4） | 1(北西): `(-10.5, -10.5)`, 2(北東): `(10.5, -10.5)`, 3(南東): `(10.5, 10.5)`, 4(南西): `(-10.5, 10.5)` |
| 4×4 零式タイルの各マス中心 | X, Y それぞれ `-15`, `-5`, `+5`, `+15` の組み合わせ（1マス = `10m × 10m`） |
| ボス周囲の基本配置（半径4mボス） | MT: `(0, -6)`, ST: `(5.5, 2)`, D1: `(-3.2, 6.2)`, D2: `(3.2, 6.2)`, H1: `(-5.5, 4)`, H2: `(5.5, 5)`, D3: `(-7.5, 1)`, D4: `(7.5, 1)` |

---

## 3. JSON ルートスキーマとバリデーション要件

アプリ読み込み時（`src/engine/validation.ts`）に以下の条件が検証されます。1つでも欠けるとエラーになります。

| フィールド | 型 | 必須 | 説明 |
| --- | --- | --- | --- |
| `version` | `"1.0"` | 推奨 | 固定文字列 `"1.0"` |
| `title` | `string` | **必須** | 空文字不可。ストラテジーのタイトル |
| `description` | `string` | 任意 | 全体の概要説明 |
| `duration` | `number` | **必須** | 正の数値（秒）。最後のステップやギミックの `endTime` 以上にする |
| `arena` | `ArenaConfig` | **必須** | フィールド設定（`shape`, `radius`, `markers` が必須） |
| `actors` | `ActorDefinition[]` | **必須** | プレイヤー・ボスの一覧 |
| `steps` | `TimelineStep[]` | **必須** | **1つ以上**のキーフレーム配列 |
| `mechanics` | `MechanicEvent[]` | **必須** | ギミックイベントの配列（空配列 `[]` 可） |
| `annotations` | `CanvasAnnotation[]` | 任意 | 図形・テキスト注釈の配列（指定する場合は配列であること） |

---

## 4. 各セクションの詳細仕様

### 4.1 `arena`（フィールド設定）

```json
"arena": {
  "shape": "circle",
  "radius": 20,
  "pattern": "radial8",
  "backgroundOpacity": 0.35,
  "markers": [
    { "id": "m-A", "label": "A", "x": 0, "y": -15, "shape": "circle", "color": "#ef4444" },
    { "id": "m-B", "label": "B", "x": 15, "y": 0, "shape": "circle", "color": "#eab308" },
    { "id": "m-C", "label": "C", "x": 0, "y": 15, "shape": "circle", "color": "#3b82f6" },
    { "id": "m-D", "label": "D", "x": -15, "y": 0, "shape": "circle", "color": "#a855f7" },
    { "id": "m-1", "label": "1", "x": -10.5, "y": -10.5, "shape": "square", "color": "#ef4444" },
    { "id": "m-2", "label": "2", "x": 10.5, "y": -10.5, "shape": "square", "color": "#eab308" },
    { "id": "m-3", "label": "3", "x": 10.5, "y": 10.5, "shape": "square", "color": "#3b82f6" },
    { "id": "m-4", "label": "4", "x": -10.5, "y": 10.5, "shape": "square", "color": "#a855f7" }
  ]
}
```

- `shape`: `"circle"` | `"square"`
- `radius`: 正の数値（推奨 `15`〜`25`、標準 `20`）
- `pattern`:
  - `"radial8"`: 8方向放射＋同心円（円形アリーナの定番）
  - `"tiles4x4"`: 4×4 零式タイル（正方形アリーナの定番）
  - `"grid"`: 5m グリッド
  - `"rings"`: 同心円＋十字
  - `"none"`: 無地
- `backgroundImage`: 任意。フロア図などの画像 URL または Data URL（通常は省略可）。
- `backgroundOpacity`: 任意。背景画像の不透明度（`0`〜`1`、標準 `0.35`）。
- `markers`: フィールドマーカーの配列。FF14標準配色は 赤 `#ef4444` (A/1)、黄 `#eab308` (B/2)、青 `#3b82f6` (C/3)、紫 `#a855f7` (D/4)。A〜D は `shape: "circle"`、1〜4 は `shape: "square"` が自然。

### 4.2 `actors`（キャラクター・ボス定義）

```json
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
]
```

- `id`: 一意な識別子。標準8人パーティは `MT`, `ST`, `H1`, `H2`, `D1`, `D2`, `D3`, `D4`、メインボスは `BOSS`。人数は任意に変更でき、外周分身・雑魚・複数ボスが必要な場合は `BOSS2`, `ADD_N`, `CLONE_1` 等を `kind: "boss"` で追加可能。
- `kind`: `"player"` | `"boss"`
- `role`: プレイヤーのみ `"tank"` | `"healer"` | `"dps"`（`color` 省略時は Tank=`#3b82f6`, Healer=`#22c55e`, DPS=`#ef4444`, Boss=`#a855f7`）
- `job`: ジョブ略称（`PLD`, `WAR`, `DRK`, `GNB`, `WHM`, `SCH`, `AST`, `SGE`, `MNK`, `DRG`, `NIN`, `SAM`, `RPR`, `VPR`, `BRD`, `MCH`, `DNC`, `BLM`, `SMN`, `RDM`, `PCT`）
- `radius`: プレイヤーは `1.0`〜`1.1`、ボスは `3.5`〜`4.5`（外周分身・小型雑魚は `2.0`〜`2.5`）が目安。

### 4.3 `steps`（キーフレームとアニメーション補間）

```json
{
  "id": "step-1",
  "time": 3.2,
  "title": "8方向散開",
  "description": "ボス足元AoEと個人散開を避けるため外周8方向へ散開します。",
  "roleNotes": {
    "MT": "Aマーカー（北）へ退避。",
    "ST": "Bマーカー（東）へ退避。"
  },
  "easing": "easeInOut",
  "actors": {
    "BOSS": { "x": 0, "y": 0, "facing": 0 },
    "MT": { "x": 0, "y": -14.5 }
  }
}
```

#### 補間エンジンの重要仕様（`src/engine/interpolate.ts`）
- **時刻順評価**: `steps` は `time` の昇順にソートして評価されます。最初のステップは `time: 0` とし、**全アクターの初期位置を定義**してください。
- **省略時の引き継ぎ**: あるステップの `actors` に特定の `actorId` を書かなかった場合、そのアクターは直前のステップから次の出現ステップへ直接補間されます（動かさない場合でも明示しておくと意図通りの待機区間を作りやすいです）。
- **イージングの適用先**: ステップ A → ステップ B への移動には、**到着側（ステップ B）の `easing`** が適用されます。
  - `"easeInOut"`: 通常の滑らかな移動（デフォルト）
  - `"easeOut"`: **ノックバック着地ステップ**に最適（初速が速く、着地点で減速する）
  - `"linear"`: 等速移動（外周移動や回転ギミックなど）
  - `"none"`: **補間なし（瞬間切替 / シーン区切り）**。直前ステップの位置で静止したまま、到着時刻になった瞬間に次の配置へ切り替わる（移動方向矢印も非表示）。ロール強調時の軌跡表示もこのステップで新しい区間に区切られるため、1本のタイムラインの前半にパターン1・後半にパターン2を分割して並べる用途や、ボスの瞬間移動にも適している。
- **待機区間の作り方**: 「散開位置で着弾まで 1.5 秒待つ」場合、移動完了ステップ（例 `3.2s`）と待機終了ステップ（例 `4.7s`）に同じ座標を入れます。入れないと移動完了直後から次の位置へ動き出してしまいます。
- **出現・消滅**: `visible: false` を指定するとそのステップから非表示にできます（外周分身の出現・消失に便利）。
- **`roleNotes`**: ロール強調モードで画面下部・サイドバーに表示されます。全 8 ロール分を簡潔に書くと実用性が大きく上がります。

### 4.4 `mechanics`（全 12 種類のギミックイベント）

#### 共通フィールド（`BaseMechanic`）
| フィールド | 型 | 必須 | 説明 |
| --- | --- | --- | --- |
| `id` | `string` | **必須** | 一意なID（例: `"cast-1"`, `"spread-MT"`） |
| `type` | `MechanicType` | **必須** | 下記 12 種類のいずれか |
| `label` | `string` | 推奨 | タイムラインや編集UIで表示される名称 |
| `startTime` | `number` | **必須** | 予兆・表示開始時刻（秒） |
| `resolveTime` | `number` | 推奨 | 着弾・発動時刻（秒）。この時刻から `endTime` までフラッシュ演出が入る |
| `endTime` | `number` | **必須** | 表示終了時刻（秒）。通常は `resolveTime + 0.5` 秒程度 |
| `color` | `string` | 任意 | Hexカラー（例: `"#fb923c"`）。全ギミック種別で色指定可能（省略時は種別ごとのデフォルト色）。`debuff` は `iconColor`、`head_marker` は `markerColor` が描画色として優先される |
| `relatedActorIds` | `string[]` | 任意 | ロール強調時にハイライトする対象アクターID配列 |

> **ヒント (`relatedActorIds`)**: ロール強調時、`cast`, `knockback`, `aoe_donut`, `aoe_cone`, `aoe_cross` は常に強調されます。`aoe_circle`, `aoe_line`, `stack` は `targetActorId` 未指定（固定座標）なら常に強調、指定時は対象または `relatedActorIds` に一致する場合のみ強調されます。`tower` は `relatedActorIds` 未指定/空配列なら常に強調、指定時は一致するロールのみ強調されます。`tether` は `fromActorId` / `toActorId` / `relatedActorIds` に一致する場合、`debuff` / `head_marker` は `actorId` / `relatedActorIds` に一致する場合に強調されます。頭割りや塔など担当が明確なギミックには `relatedActorIds` を設定してください。

#### ギミック種別ごとの仕様一覧

1. **`cast`（ボス詠唱バー）**
   - 必須: `actorId`, `castName`
   - 挙動: 画面上部に詠唱バーを表示。`startTime`〜`endTime` で進捗 0→100%（`resolveTime` は不要）。`color` を指定すると単色バー、省略時はアンバー系グラデーション。

2. **`aoe_circle`（円形AoE / チャリオット / 個人散開）**
   - 必須: `radius`
   - 位置: `targetActorId`（アクター追従） **または** `x`, `y`（固定座標）
   - 挙動: `startTime`→`resolveTime` で内側から予兆リングが広がる。デフォルト色は予兆 `#f97316`・着弾時 `#fed7aa`（`color` 指定時は予兆・着弾とも指定色ベースでフラッシュ）。

3. **`aoe_donut`（ドーナツAoE / ダイナモ）**
   - 必須: `innerRadius`, `outerRadius`（`innerRadius < outerRadius`）
   - 位置: `targetActorId` **または** `x`, `y`
   - 色: デフォルト `#f97316`（`color` で変更可能）

4. **`aoe_cone`（扇形AoE / 半面焼き）**
   - 必須: `spreadAngle`（開き角°。半面焼きなら `180`、1/4なら `90`）, `radius`
   - 位置: `sourceActorId` **または** `x`, `y`
   - 向き: `useSourceFacing: true` の場合、`sourceActorId` の `facing + (angle ?? 0)` が中心方向。`false` または省略時は `angle` が絶対角度（0=北）。
   - 色: デフォルト `#f97316`（`color` で変更可能）

5. **`aoe_line`（直線AoE / 誘導ビーム）**
   - 必須: `width`（幅m）, `length`（長さm）
   - 起点: `sourceActorId` **または** `x`, `y`
   - 向き: `targetActorId` を指定すると起点から対象アクター方向へ自動追尾。未指定なら `angle`（0=北）。
   - 色: デフォルト `#f97316`（`color` で変更可能）

6. **`aoe_cross`（十字 / X字AoE）**
   - 必須: `width`（幅m）, `length`（全長m、中心から両端へ `length/2` ずつ伸びる）
   - 位置: `targetActorId` **または** `x`, `y`
   - 向き: `angle`（`0` = 十字 `+`、`45` = X字 `×`）
   - 色: デフォルト `#f97316`（`color` で変更可能）

7. **`stack`（頭割り）**
   - 必須: `radius`
   - 位置: `targetActorId` **または** `x`, `y`
   - 挙動: 破線円と内側を向く4本のFF14風矢印を表示（デフォルト色 `#facc15`、`color` で変更可能）。`relatedActorIds` に参加メンバー全員を入れる。

8. **`tower`（塔踏み）**
   - 必須: `x`, `y`, `radius`
   - 任意: `requiredCount`（デフォルト `1`）
   - 挙動: 範囲内（`radius + 0.3m` 以内）にいるプレイヤー数を**自動カウント**し、中央に `現在人数/必要人数` を表示。未達成時は `color`（デフォルト `#f59e0b`）、必要人数を満たすと水色 (`#38bdf8`) に変化する。

9. **`tether`（線・テザー）**
   - 始点: `fromActorId` **または** `fromX`, `fromY`
   - 終点: `toActorId` **または** `toX`, `toY`
   - 任意: `style`（`"solid"` | `"dashed"` | `"stretch"`）, `safeDistance`（`style: "stretch"` のとき、この距離以上で `color`（デフォルト `#c084fc`）→緑 (`#34d399`)・`"OK"` 表示に変化。デフォルト `14`）。`solid` / `dashed` のデフォルト色は `#f43f5e`。

10. **`knockback`（ノックバック予告）**
    - 必須: `distance`（ノックバック距離m）
    - 起点: `sourceActorId` **または** `x`, `y`
    - 任意: `direction`（`"radial"` = 放射状 / `"linear"` = 直線状）, `angle`（`linear` 時の吹き飛ばし方向°、デフォルト `180`）, `color`（デフォルト `#38bdf8`）
    - **注意**: `knockback` は視覚的な予告エフェクトのみを描画します。プレイヤーの実際の吹き飛び移動は、`steps` 側で着地前ステップと着地後ステップ（`easing: "easeOut"`）を定義して表現してください。

11. **`debuff`（デバフアイコン）**
    - 必須: `actorId`, `name`（ツールチップ/一覧名）, `shortLabel`（1〜2文字、例: `"頭"`, `"炎"`, `"1"`）
    - 任意: `iconColor`（デフォルト `"#f97316"`）
    - 挙動: 対象プレイヤーの下側にアイコンと残り秒数を表示。

12. **`head_marker`（頭上マーカー / サイコロ等）**
    - 必須: `actorId`, `markerText`（例: `"1"`, `"2"`, `"×"`）
    - 任意: `markerColor`（デフォルト `"#facc15"`）
    - 挙動: 対象プレイヤーの頭上にマーカーを表示。

### 4.5 `annotations`（図形・テキスト注釈）

安全地帯の囲み、移動方向の補足矢印、禁止エリアのバツ印、散開ペアや優先度のテキストラベルなどをキャンバス上に直接配置できます（任意フィールド）。

```json
"annotations": [
  {
    "id": "ann-safe-zone",
    "kind": "shape",
    "shape": "square",
    "x": -10,
    "y": -10,
    "width": 8,
    "height": 8,
    "rotation": 0,
    "color": "#22c55e",
    "fillColor": "#22c55e",
    "fillOpacity": 0.18,
    "strokeWidth": 0.35,
    "dashed": true,
    "opacity": 1,
    "startTime": 5.0,
    "endTime": 9.8
  },
  {
    "id": "ann-arrow-1",
    "kind": "shape",
    "shape": "arrow",
    "x": -5,
    "y": -10,
    "width": 2.4,
    "height": 6,
    "rotation": 270,
    "color": "#38bdf8",
    "fillColor": "#38bdf8",
    "fillOpacity": 0.85,
    "strokeWidth": 0.35,
    "startTime": 5.0,
    "endTime": 8.5
  },
  {
    "id": "ann-label-mt",
    "kind": "text",
    "x": -10,
    "y": -15,
    "rotation": 0,
    "text": "MT組 安置",
    "fontFamily": "'Yu Gothic UI', 'Meiryo', 'Hiragino Sans', sans-serif",
    "fontSize": 18,
    "fontWeight": "bold",
    "color": "#f8fafc",
    "backgroundColor": "#0f172a",
    "backgroundOpacity": 0.72,
    "opacity": 1,
    "startTime": 5.0,
    "endTime": 9.8
  }
]
```

#### 共通フィールド（`BaseAnnotation`）
| フィールド | 型 | 必須 | 説明 |
| --- | --- | --- | --- |
| `id` | `string` | **必須** | 一意なID（例: `"shape-1"`, `"text-safe"`） |
| `kind` | `"shape"` \| `"text"` | **必須** | 図形かテキストかの種別 |
| `x`, `y` | `number` | **必須** | 中心座標（m） |
| `rotation` | `number` | **必須** | 時計回り角度（°、`0` = 正立 / 北向き） |
| `color` | `string` | **必須** | Hexカラー（図形は枠線/線色、テキストは文字色） |
| `opacity` | `number` | 任意 | 全体の不透明度（`0`〜`1`、デフォルト `1`） |
| `startTime` | `number` | 任意 | 表示開始時刻（秒）。省略時は最初から表示 |
| `endTime` | `number` | 任意 | 表示終了時刻（秒）。省略時は最後まで表示 |

#### 図形注釈（`kind: "shape"` / `ShapeAnnotation`）
| フィールド | 型 | 必須 | 説明 |
| --- | --- | --- | --- |
| `shape` | `AnnotationShapeKind` | **必須** | `"circle"`（円/楕円）, `"triangle"`（三角）, `"square"`（四角）, `"arrow"`（矢印）, `"line"`（直線）, `"diamond"`（ひし形）, `"cross"`（バツ） |
| `width` | `number` | **必須** | 幅（m、最小 `0.8`） |
| `height` | `number` | **必須** | 高さ・長さ（m、最小 `0.8`）。`arrow` / `line` は `rotation: 0` で北向き（上向き）、`height` が全長になる（例: 東向き矢印は `rotation: 90`） |
| `fillColor` | `string` | 任意 | 塗りつぶし色（省略時は `color`） |
| `fillOpacity` | `number` | 任意 | 塗りつぶし不透明度（`0`〜`1`、デフォルト `0.18`。`line` / `cross` は塗りなし、`arrow` は `0.85` 程度が視認しやすい） |
| `strokeWidth` | `number` | 任意 | 線幅（m、デフォルト `0.35`） |
| `dashed` | `boolean` | 任意 | `true` で破線表示 |

#### テキスト注釈（`kind: "text"` / `TextAnnotation`）
| フィールド | 型 | 必須 | 説明 |
| --- | --- | --- | --- |
| `text` | `string` | **必須** | 表示テキスト（`\n` で複数行対応） |
| `fontFamily` | `string` | **必須** | フォント指定（標準は `"'Yu Gothic UI', 'Meiryo', 'Hiragino Sans', sans-serif"`） |
| `fontSize` | `number` | **必須** | 文字サイズ（目安 `10`〜`80`、標準 `18`。キャンバス上では `fontSize * 0.1` m で描画） |
| `fontWeight` | `"normal"` \| `"bold"` | 任意 | 文字の太さ（デフォルト `"bold"`） |
| `backgroundColor` | `string` | 任意 | 背景ボックス色（デフォルト `"#0f172a"`） |
| `backgroundOpacity` | `number` | 任意 | 背景ボックス不透明度（`0`〜`1`、デフォルト `0`、推奨 `0.72`。`0.3` 未満だと文字に暗色縁取りが自動付与される） |

---

## 5. 最小構成テンプレート

新規作成時は以下をベースに拡張してください。

```json
{
  "version": "1.0",
  "title": "ギミック解説タイトル",
  "description": "このギミックの概要説明。",
  "duration": 12,
  "arena": {
    "shape": "circle",
    "radius": 20,
    "pattern": "radial8",
    "backgroundOpacity": 0.35,
    "markers": [
      { "id": "m-A", "label": "A", "x": 0, "y": -15, "shape": "circle", "color": "#ef4444" },
      { "id": "m-B", "label": "B", "x": 15, "y": 0, "shape": "circle", "color": "#eab308" },
      { "id": "m-C", "label": "C", "x": 0, "y": 15, "shape": "circle", "color": "#3b82f6" },
      { "id": "m-D", "label": "D", "x": -15, "y": 0, "shape": "circle", "color": "#a855f7" }
    ]
  },
  "actors": [
    { "id": "BOSS", "name": "ボス", "kind": "boss", "color": "#c084fc", "radius": 4.0 },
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
      "title": "初期配置",
      "description": "フェーズ開始時の配置。",
      "roleNotes": {
        "MT": "ボスを中央北向きに固定。",
        "ST": "側面待機。",
        "H1": "南西待機。",
        "H2": "南東待機。",
        "D1": "背面西寄り。",
        "D2": "背面東寄り。",
        "D3": "西寄り遠隔。",
        "D4": "東寄り遠隔。"
      },
      "easing": "easeInOut",
      "actors": {
        "BOSS": { "x": 0, "y": 0, "facing": 0 },
        "MT": { "x": 0, "y": -6 },
        "ST": { "x": 5.5, "y": 2 },
        "H1": { "x": -5.5, "y": 4 },
        "H2": { "x": 5.5, "y": 5 },
        "D1": { "x": -3.2, "y": 6.2 },
        "D2": { "x": 3.2, "y": 6.2 },
        "D3": { "x": -7.5, "y": 1 },
        "D4": { "x": 7.5, "y": 1 }
      }
    }
  ],
  "mechanics": [
    {
      "id": "cast-1",
      "type": "cast",
      "actorId": "BOSS",
      "castName": "スキル名",
      "startTime": 0.5,
      "endTime": 4.5
    }
  ],
  "annotations": []
}
```

---

## 6. 出力前のセルフチェックリスト

JSON をユーザーに提示する前に、以下をすべて確認してください。

- [ ] **JSON構文**: コメント・末尾カンマ・シングルクォートがない有効な JSON である。
- [ ] **必須フィールド**: `title`, `duration (>0)`, `arena.shape`, `arena.radius (>0)`, `arena.markers`, `actors`, `steps (1件以上)`, `mechanics` がすべて存在する（`annotations` を含める場合は配列であること）。
- [ ] **IDの整合性**: `steps[].actors` のキー、`mechanics` の `actorId` / `sourceActorId` / `targetActorId` / `fromActorId` / `toActorId` / `relatedActorIds` がすべて `actors[].id` に定義されている。また `steps[].id`, `mechanics[].id`, `arena.markers[].id`, `annotations[].id` が重複していない。
- [ ] **座標の符号**: 北が `-Y`、南が `+Y` になっているか（特に MT の初期位置や北マーカーが `-Y` か）。
- [ ] **アリーナ境界**: プレイヤー座標がアリーナ外（円形なら `sqrt(x^2 + y^2) > radius`、正方形なら `|x| > radius` or `|y| > radius`）にはみ出していないか。
- [ ] **時刻の整合性**: すべてのステップ `time` およびギミック `endTime` が `0 <= t <= duration` に収まり、`startTime < resolveTime < endTime` を満たしている（`annotations` で `startTime` / `endTime` を指定している場合も `startTime < endTime` かつ `0 <= t <= duration` になっているか）。
- [ ] **待機と移動のメリハリ**: 着弾前に移動が完了しており、必要なら着弾までの短い待機ステップを挟んで「着弾直前に動き出して被弾して見える」現象を防いでいる。
- [ ] **解説の充実度**: 各ステップに `title`, `description`, `roleNotes` が入っており、再生するだけでギミック意図が伝わる。
