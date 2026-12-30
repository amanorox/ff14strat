# FF14 Strategy Movie Studio — MCP Server

**FF14 Strategy Movie Studio** 用の攻略タイムライン JSON（`StrategyPlan` v1.0）の作成・座標計算・スキーマ検証・幾何学監査・フレーム評価・SVGプレビュー出力を支援するローカル MCP（Model Context Protocol）サーバーです。

AI エージェント（Claude Desktop、Cursor、VS Code、Gemini CLI、Antigravity 等）に接続することで、攻略メモやマクロから座標ミス・AoE重複・塔人数不足・線伸ばし距離不足のない `StrategyPlan` v1.0 JSON を段階的かつ正確に生成・修正できます。

---

## セットアップ

前提: Node.js v22 以上（Node.js v20+ で動作します）

```bash
cd mcpserver
npm install
npm run build
```

動作確認テスト（MCP プロトコル E2E + stdio 起動テストを含む）:

```bash
npm test
```

---

## MCP クライアント設定例

### Claude Desktop / Cursor / Antigravity 等 (`mcpServers`)

```json
{
  "mcpServers": {
    "ff14strat": {
      "command": "node",
      "args": ["/path/to/ff14strat/mcpserver/dist/index.js"]
    }
  }
}
```

`/path/to/ff14strat` はローカルにクローンしたリポジトリの絶対パスに置き換えてください。

---

## 提供機能一覧

### Tools（15 種）

#### テンプレート生成・ドラフト管理
| ツール名 | 説明 |
| --- | --- |
| `create_strategy_template` | アリーナ形状（円/正方形）・半径・模様・マーカープリセット（`none`/`cardinals`/`all8`/`clock_a1b2`）・パーティ編成（`8man`/`4man`/`boss_only`）・追加ボス/分身を指定して `StrategyPlan` v1.0 テンプレートを生成し、ドラフトに保存します。`loadSample: true` で零式デモ全体を読み込めます。 |
| `load_draft` | 既存の JSON 文字列・オブジェクト・ローカル `.json` ファイルからドラフトを読み込み、検証します。 |
| `get_draft` | 現在のドラフトの完全 JSON (`full`)・要約 (`overview`)・一覧 (`list`) を取得します。 |
| `update_plan_settings` | `title`・`description`・`duration`・`arena`（形状/半径/模様/マーカー）・`actors` の追加・更新を行います。 |
| `upsert_step` | タイムラインステップを追加・更新します。新規ステップ作成時は補間スナップショットまたは直前ステップから未指定アクター座標を自動引き継ぎできます。 |
| `upsert_mechanics` | 全 12 種のギミックイベント（`cast`, `aoe_circle`, `aoe_donut`, `aoe_cone`, `aoe_line`, `aoe_cross`, `stack`, `tower`, `tether`, `knockback`, `debuff`, `head_marker`）を 1 件または複数一括で追加・更新します。 |
| `upsert_annotations` | 図形注釈（`circle`/`triangle`/`square`/`arrow`/`line`/`diamond`/`cross`）およびテキスト注釈をデフォルト補完付きで追加・更新します。 |
| `delete_items` | 指定した ID のステップ・ギミック・注釈・アクター・フィールドマーカーを削除します。 |
| `shift_timeline` | 指定時刻以降のステップ・ギミック・注釈の時刻を一括シフトし、`duration` を自動調整します。 |
| `export_strategy_file` | 検証済みの `StrategyPlan` v1.0 JSON をローカルの `.json` ファイルとして書き出します。 |

#### 座標計算・検証・シミュレーション・プレビュー
| ツール名 | 説明 |
| --- | --- |
| `calculate_coordinates` | FF14 座標規約（原点中央・`+X`=東・`-Y`=北・`0°`=北時計回り）で計算します。`polar`（極座標→XY）、`between`（2点間の距離・角度）、`knockback`（放射/直線ノックバック着地座標と落下判定）、`formation`（`clock8` / `light_parties` / `pairs` / `grid4x4` / `boss_uptime` / `line_spread`）に対応。 |
| `validate_strategy_json` | スキーマ詳細検証に加え、着弾時刻での **FF14 幾何学・タイミング監査**（散開AoE重複、固定AoE被弾、頭割り集合漏れ、塔人数不足、線伸ばし距離不足、着弾時の移動中検出、アリーナ外はみ出し）を実行します。 |
| `evaluate_frame` | 指定時刻（複数時刻一括可）における補間済みアクター座標・向き・移動状態・アクティブギミック・塔の現在人数・テザー距離・詠唱・デバフ・頭上マーカーを算出します。 |
| `inspect_timeline` | タイムライン全体の要約、各アクターの総移動距離、区間ごとの移動速度アラート（10m/s 超の急移動検出）を返します。 |
| `render_frame_svg` | 指定時刻のフィールド・マーカー・AoE・注釈・アクター配置をスタンドアロン SVG として出力（または `.svg` ファイル保存）します。 |

### Resources（5 種）

| URI | 内容 |
| --- | --- |
| `ff14strat://docs/specification` | `StrategyPlan` v1.0 完全仕様リファレンス（Markdown） |
| `ff14strat://schema/strategy-plan` | `StrategyPlan` v1.0 JSON Schema（Draft 2020-12） |
| `ff14strat://templates/minimal` | 最小構成の 8 人用テンプレート JSON |
| `ff14strat://templates/sample` | 散開・頭割り・ノックバック・塔・線・直線誘導を含むデモサンプル JSON |
| `ff14strat://reference/coordinates` | 座標系・角度・標準マーカー色・ジョブ略称・4×4タイル中心の早見表 JSON |

### Prompts（2 種）

| プロンプト名 | 内容 |
| --- | --- |
| `create_strategy_from_notes` | 攻略メモ・マクロから段階的に JSON を設計・検証・出力するためのガイド付きプロンプト |
| `review_and_fix_strategy` | 既存の StrategyPlan JSON を監査・修正するためのレビュープロンプト |

---

## 推奨ワークフロー

1. `create_strategy_template` でベースドラフトを作成
2. `calculate_coordinates` で散開・頭割り・ノックバック・整列座標を算出
3. `upsert_step`（着弾前の待機ステップを含む）と `upsert_mechanics`、`upsert_annotations` でタイムラインを構築
4. `validate_strategy_json` でスキーマ＆幾何学チェックを実行し、警告や重複被弾を解消
5. `evaluate_frame` / `inspect_timeline` / `render_frame_svg` で最終確認し、`export_strategy_file` または `get_draft` で JSON を出力
6. 出力した JSON を **FF14 Strategy Movie Studio** の「読込」ボタンまたは編集モード「JSON」タブから読み込む
