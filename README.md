# FF14 Strategy Movie Studio

**FF14 Strategy Movie Studio** は、ファイナルファンタジーXIV のレイド・高難易度コンテンツにおけるギミック処理や散開・移動ルートを、アニメーション付きの 2D タイムラインとして作成・再生・動画書き出し・JSON 共有できるクライアントサイド Web アプリケーションです。

> エンドユーザー向けの操作方法・機能ガイドについては [MANUAL.md](./MANUAL.md) を参照してください。  
> AI エージェントに攻略タイムライン JSON（`StrategyPlan` v1.0）を作成させるための仕様・手順書は [.agents/skills/ff14-strategy-json/SKILL.md](./.agents/skills/ff14-strategy-json/SKILL.md) にあります。

---

## 技術スタック

| カテゴリ | 採用技術 |
| --- | --- |
| フレームワーク | React 19 / TypeScript 5.8 (`strict: true`) |
| ビルドツール | Vite 6 (`@vitejs/plugin-react`) |
| スタイリング | Tailwind CSS v4 (`@tailwindcss/vite`) |
| アイコン | `lucide-react` |
| 描画・動画書き出し | SVG アリーナレンダリング / Canvas + `MediaRecorder` API（WebM / MP4） |
| データ永続化 | ブラウザ `localStorage`（自動保存）＋ JSON ファイルのインポート／エクスポート |
| ホスティング | GitHub Pages（GitHub Actions による自動デプロイ） |

バックエンドサーバーを持たない完全静的 SPA として動作します。

---

## 開発環境のセットアップ

### 前提条件

- **Node.js**: v22 推奨（CI のデプロイ環境は Node.js 22）
- **npm**: Node.js 同梱版

### 手順

```bash
# リポジトリのクローン
git clone https://github.com/amanorox/ff14strat.git
cd ff14strat

# 依存関係のインストール
npm ci

# 開発サーバーの起動 (HMR 有効)
npm run dev
```

### 利用可能なスクリプト

| コマンド | 内容 |
| --- | --- |
| `npm run dev` | Vite 開発サーバーを起動します |
| `npm run build` | `tsc -b` による型チェック後、`vite build` で `./dist` に本番ビルドを出力します |
| `npm run preview` | `./dist` のビルド成果物をローカルでプレビューします |

---

## ディレクトリ構成とアーキテクチャ

```text
.
├── .agents/skills/ff14-strategy-json/
│   └── SKILL.md                 # AI エージェント向け StrategyPlan v1.0 JSON 生成スキル定義
├── .github/workflows/
│   └── deploy.yml               # master プッシュ時の GitHub Pages 自動ビルド・デプロイ
├── src/
│   ├── App.tsx                  # 全体の状態管理（Undo/Redo、再生ループ、ショートカット、localStorage 保存）
│   ├── main.tsx                 # エントリポイント
│   ├── index.css                # Tailwind CSS v4 エントリ・グローバルスタイル
│   ├── types/
│   │   └── strategy.ts          # StrategyPlan v1.0 の全型定義・ロールカラーユーティリティ
│   ├── engine/
│   │   ├── interpolate.ts       # 時刻 t におけるフレーム評価・座標/角度補間・ギミック状態計算
│   │   └── validation.ts        # JSON 文字列の構文・スキーマ検証
│   ├── components/
│   │   ├── ArenaCanvas.tsx      # SVG アリーナ描画、ドラッグ編集、ズーム/パン、方角回転対応
│   │   ├── RotationControl.tsx  # アリーナ視点回転（北上/東上/南上/西上・任意角度）コントロール
│   │   ├── TimelinePanel.tsx    # 再生操作、シークバー、ステップピンのドラッグ時刻調整
│   │   ├── CastBarOverlay.tsx   # ボス詠唱バーオーバーレイ
│   │   ├── ViewSidebar.tsx      # 再生モード右サイドバー（解説・ロール別メモ・チャプター）
│   │   ├── EditSidebar.tsx      # 編集モード右サイドバー（ステップ/ギミック/場設定/注釈/JSON）
│   │   ├── VideoExportModal.tsx # 動画書き出し設定・進捗モーダル
│   │   └── AiGenerateModal.tsx  # AI自動データ作成・修正およびAPI設定モーダル
│   ├── utils/
│   │   ├── svgGeometry.ts       # FF14 角度規約に基づく極座標・扇形/ドーナツ SVG パス計算
│   │   ├── annotations.ts       # 図形・テキスト注釈のプリセットおよび初期値生成
│   │   ├── remoteStrategy.ts    # URL クエリ `?data=` からの外部 JSON 取得・検証ユーティリティ
│   │   ├── videoExport.ts       # SVG ラスタライズ＋Canvas 描画＋MediaRecorder 動画出力
│   │   ├── aiSettings.ts        # AIプロバイダー設定・APIキー保存管理（sessionStorage/localStorage分離）
│   │   ├── aiImage.ts           # マルチモーダル入力用 1024px 自動リサイズユーティリティ
│   │   ├── aiPrompt.ts          # StrategyPlan v1.0 用システムプロンプト・修正/修復プロンプト構築
│   │   └── aiClient.ts          # Gemini / OpenAI（互換含む）APIクライアント・自動修復ループ
│   └── data/
│       └── sampleStrategy.ts    # 初回表示用サンプルデータ・新規作成テンプレート
├── MANUAL.md                    # ユーザー向け操作マニュアル
├── LICENSE                      # Apache License 2.0
├── index.html
├── package.json
├── tsconfig.json
└── vite.config.ts
```

### データフロー概要

1. `App.tsx` が現在の `StrategyPlan` と Undo/Redo 履歴（`past` / `present` / `future`、最大 60 件）および再生時刻 `currentTime` を保持し、変更時は `localStorage`（キー: `ff14strategy_plan_v1`）へ自動保存します。
2. `src/engine/interpolate.ts` の `evaluateFrame(plan, currentTime)` が純粋関数として現在時刻の `EvaluatedFrame`（各アクターの補間済み座標・向き、有効なギミックの進行度・着弾フラッシュ、詠唱バー、デバフ、頭上マーカー）を算出します。
3. `ArenaCanvas.tsx`・`CastBarOverlay.tsx`・`ViewSidebar.tsx`・`TimelinePanel.tsx` は `EvaluatedFrame` を受け取って描画します。
4. 編集操作（ドラッグ、ギミック追加、JSON 適用など）は `App.tsx` の更新ハンドラを通じて履歴付きの新しい `StrategyPlan` を生成します。

---

## 開発時の重要規約・設計ポイント

### 1. 座標系と角度の規約

本プロジェクトでは **SVG 準拠の 2D 座標系** と **FF14 準拠の時計回り角度** を統一して使用しています。

- **単位**: メートル（`m`）。標準アリーナ半径は `20`（円形なら直径 `40m`、正方形なら 1 辺 `40m`）。
- **原点 `(0, 0)`**: アリーナ中央。
- **X 軸**: 東が正 (`+X`)、西が負 (`-X`)。
- **Y 軸**: 南が正 (`+Y`)、北が負 (`-Y`) ※数学の直交座標とは上下逆。
- **角度（`facing` / `angle`）**: `0°` = 北 (`-Y`) から時計回り（`90°` = 東、`180°` = 南、`270°` = 西）。
  - SVG 上の角度計算には [`src/utils/svgGeometry.ts`](./src/utils/svgGeometry.ts) の `degToRadFF14` / `polarToCartesian` を使用してください。
  - アクターの向き補間は最短経路で回転するよう [`src/engine/interpolate.ts`](./src/engine/interpolate.ts) の `lerpAngle` を使用しています。

### 2. データスキーマ（`StrategyPlan`）を変更する際のチェックリスト

新しいギミック種別、フィールド、注釈プロパティ等を追加・変更する場合は、以下の箇所を漏れなく同期してください。

1. [`src/types/strategy.ts`](./src/types/strategy.ts) — TypeScript 型定義
2. [`src/engine/validation.ts`](./src/engine/validation.ts) — JSON 読み込み時のバリデーション
3. [`src/engine/interpolate.ts`](./src/engine/interpolate.ts) — フレーム評価・補間ロジック（必要な場合）
4. [`src/components/ArenaCanvas.tsx`](./src/components/ArenaCanvas.tsx) / [`src/components/EditSidebar.tsx`](./src/components/EditSidebar.tsx) — キャンバス描画および編集 UI
5. [`src/utils/videoExport.ts`](./src/utils/videoExport.ts) — 動画書き出しへの反映（描画レイヤーやオーバーレイに影響する場合）
6. [`.agents/skills/ff14-strategy-json/SKILL.md`](./.agents/skills/ff14-strategy-json/SKILL.md) — AI エージェント向け JSON 仕様リファレンス
7. [`MANUAL.md`](./MANUAL.md) — ユーザー向け操作マニュアル

### 3. 後方互換性の維持

既存のユーザーが `localStorage` に保存しているデータや共有済みの `.json` ファイルが読み込めなくならないよう、以下を心がけてください。

- `StrategyPlan` v1.0 への新規フィールド追加は原則 **オプショナル** とし、未指定時のデフォルト値で安全にフォールバックさせる。
- 破壊的スキーマ変更が必要な場合は、読み込み時のマイグレーション処理を検討する。

### 4. Undo/Redo とドラッグ操作

- キャンバスやタイムライン上でのドラッグのような高頻度な更新では、1 フレームごとに Undo 履歴を積まないよう、操作開始時のみ履歴スナップショットを記録し、ドラッグ中は `present` のみを更新する設計になっています（`App.tsx` の `dragActiveRef` を参照）。新しいドラッグインタラクションを追加する際もこの方針に合わせてください。

### 5. 動画書き出しのクロスブラウザ互換性

[`src/utils/videoExport.ts`](./src/utils/videoExport.ts) は、Firefox におけるスタンドアロン SVG ラスタライズの制限（`xmlns`・明示的な数値幅／高さの指定、外部 `backgroundImage` の Data URL 化による Canvas 汚染回避、VP8 WebM の優先選択など）を考慮しています。SVG 描画要素（外部リソース参照や `<foreignObject>` 等）を追加する場合は、動画書き出し機能でも正常に出力されるか確認してください。

---

## コントリビューションガイド

バグ報告、機能提案、ドキュメント改善、Pull Request を歓迎します！

### Issue を立てるとき

- **バグ報告**: 再現手順、期待する動作、実際の動作、使用ブラウザ・OS、再現に使えるサンプル JSON（可能であれば）を添えてください。
- **機能提案**: どのような FF14 のギミック表現・編集体験を改善したいのか、具体的なユースケースを記載してください。

### Pull Request の手順

1. リポジトリを Fork し、`master` ブランチから作業用ブランチを作成します。
   ```bash
   git checkout -b feat/your-feature-name
   # または fix/your-bug-fix
   ```
2. 変更を実装します。
   - TypeScript の `strict: true` に準拠し、不要な `any` の導入を避けてください。
   - 既存のコードスタイルおよび Tailwind CSS ユーティリティクラスの方針に合わせてください。
   - 外部依存ライブラリの追加は最小限にとどめ、追加する場合は PR 説明に理由を記載してください。
3. ローカルで型チェック・ビルドおよび動作確認を行います。
   ```bash
   npm run build
   npm run preview
   ```
   - 再生モード・編集モード（Undo/Redo 含む）・JSON 読込/保存・アリーナ回転・動画書き出しなど、変更の影響範囲をブラウザで確認してください。
4. 1 つの PR はなるべく 1 つのトピックにまとめ、変更内容・意図・確認手順（UI 変更がある場合はスクリーンショットや動画）を記載して `master` ブランチ宛に Pull Request を作成してください。

---

## デプロイ（CI/CD）

[`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml) により、`master` ブランチへのプッシュ（または手動の `workflow_dispatch`）をトリガーに以下が自動実行されます。

1. Node.js 22 環境で `npm ci` と `npm run build` を実行
2. `./dist` を GitHub Pages へデプロイ

サブパス配下でも相対パスでアセットが解決できるよう、[`vite.config.ts`](./vite.config.ts) では `base: './'` を設定しています。

---

## ライセンス

本プロジェクトは **Apache License 2.0** の下で公開されています。詳細は [LICENSE](./LICENSE) ファイルを参照してください。

本ツールは有志による非公式のファンツールです。『ファイナルファンタジーXIV』および関連する名称・商標は株式会社スクウェア・エニックスの登録商標または商標です。
