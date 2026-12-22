# AGENTS.md

このリポジトリで作業するコーディングエージェント（Claude Code、Codex など）向けの共通の手引きです。

Kinmu-OS は従業員100名以下の組織向けのセルフホスト型の労務・勤怠管理ソフト（AGPL-3.0-only）です。画面・文書・エラーメッセージは日本語で書きます。

## コマンド

Node.js 26 と pnpm 11 を使います（mise で入れた場合、非対話のシェルではシムを PATH に加えます: `export PATH="$HOME/.local/share/mise/shims:$PATH"`）。

```sh
pnpm install
docker compose up -d db        # 開発用 PostgreSQL（localhost:5432, kinmu/kinmu）
pnpm db:migrate                # drizzle/ のマイグレーションを適用
pnpm dev                       # http://localhost:3000/setup で最初の組織と所有者を作成

pnpm format:check && pnpm typecheck && pnpm lint && pnpm test && pnpm build
pnpm db:generate               # src/lib/db/schema.ts を変えたらマイグレーションを生成
pnpm reminders:once            # 要対応の日次通知 worker を一回だけ実行
```

### テスト

- 単体テスト: `pnpm test`（Vitest、`src/**/*.test.{ts,tsx}`、ファイルは直列実行）。一つだけなら `pnpm vitest run src/lib/__tests__/time.test.ts`、名前で絞るなら `-t "名前"`。
- DB統合テスト（`*.integration.test.ts`）は `TEST_DATABASE_URL` を指定したときだけ動き、未指定ならスキップされます。対象DBのデータを初期化するので、マイグレーション済みの空の専用DBを指定します。`DATABASE_URL` と `SESSION_SECRET`（32文字以上）も必要です。
- E2E: `pnpm test:e2e`（Playwright、Chromium、`workers: 1`）。対象は `E2E_BASE_URL`（既定は `http://localhost:3100`）。空のDBに対して本番ビルド（`pnpm build && pnpm start`）を立ち上げてから実行します。
  - `e2e/ui-foundation.spec.ts` のテストは前のテストが作ったデータ（初期設定、利用者、打刻など）に依存して順に動きます。単独のテストを空のDBで実行すると失敗するので、検証は全件で行います。
  - ブラウザーのタイムゾーンは UTC、組織のタイムゾーンは Asia/Tokyo で、両者がずれる前提の確認を含みます。
- 本番ビルドだけを試すとき: `SESSION_SECRET=build-only-secret-not-for-production DATABASE_URL=postgresql://x:x@127.0.0.1:1/x pnpm build`

CI（`.github/workflows`）は整形 → マイグレーション → 型 → Lint → 全テスト（専用DB）→ ビルド → 別の空DBでE2E → `pnpm security:audit`・ライセンス確認の順に実行します。

## アーキテクチャ

- **ルーティング**: Next.js 16 App Router。画面は `src/app/**/page.tsx`（サーバーコンポーネント）、API は `src/app/api/**/route.ts`。画面のサーバーコンポーネントは API を経由せず、`getDatabase()` と `src/lib` の関数を直接呼びます。クライアント部品は API を `fetch` します。
- **ドメイン層 `src/lib`**: 業務ロジックはここに集めます。関数は `(db: AppDatabase, actor: SessionActor, input)` の形で、権限と組織境界をこの層とルートの両方で検査します。ルートは `requireActor` → `requirePermission`（`src/lib/authorization.ts`）→ ドメイン関数 → `recordAudit` の順で、ドメイン固有のエラークラスを HTTP 状態（403・409・422）に変換します。
- **認証**: DB に保存するセッションと Cookie（`src/lib/auth.ts`）。役割は所有者・労務管理者・承認担当者・従業員。
- **`src/proxy.ts`**: 変更系 API の送信元検査と、CSP（`default-src 'self'`）などのセキュリティヘッダーを付けます。外部の書体・CDN・解析には実行時に接続できないので、書体は `@fontsource/*` を同梱しています。
- **DB**: Drizzle ORM と PostgreSQL 16。スキーマは `src/lib/db/schema.ts` の一か所で、マイグレーションは `drizzle/`。
- **時刻**: 勤務日と日時は組織のタイムゾーンで扱います（`src/lib/time.ts` の `workDateFor` など）。「今日」「今月」は `currentWorkDate`・`currentMonth`、`datetime-local` の値は `localDateTimeToInstant` で求めます。本番のサーバーは UTC で動くため、`new Date().toISOString().slice(…)` は Lint が禁止し、オフセットのない文字列を `new Date()` に渡すのも避けます。表示は `src/lib/date-format.ts`、時刻は「9:02」の形です。
- **worker**: `src/workers/action-reminders.ts` が要対応の日次通知を作ります。本番では app・worker・migrator・db を `compose.production.yaml` で動かし、`scripts/update.sh` はビルド後に worker を止めて移行し、成功時だけ入れ替えます。

### 横断的な仕組み（変更時に複数ファイルが連動するもの）

- **承認**: 勤怠修正・休暇・残業／休日出勤の申請はすべて承認ケース（`approval_cases`）と不変の改訂を持ちます。経路・引継ぎ・再割当・代理申請は `approval-*.ts`。
- **在籍**: ある勤務日に在籍しているかは `src/lib/employment.ts`（`isEmployedOn`・`employedOn`）で在籍履歴から判定し、`employees.status` の現在値を日付の判定に使いません。退職日は在籍の最終日で、先の日付も登録できます。
- **月次締め**: 締め済みの月は打刻・申請・審査・カレンダーや残高の変更を拒否します（`attendance-closing.ts`、競合は 409）。締めはリビジョン付きで、再開には理由が必要です。
- **監査ログ**: 操作名は `schema.ts` の `audit_action` という pgEnum です。操作を追加するとマイグレーションが必要で、`src/lib/audit-log-view.ts` に日本語名を付けないと型チェックが失敗します。記録項目の表示定義は統合テストが網羅を検査します。
- **画面定義**: ナビゲーション、役割ごとのメニュー、各画面の目的文、対応するガイド記事は `src/lib/screen-catalog.ts` にあります。画面の目的は `PageHeader` が見出しの下に一度だけ表示します（`ScreenPurposeProvider`）。
- **利用ガイド**: `docs/user-guide/*.md` をアプリ内で表示します。カタログは `src/lib/user-guide.ts`。使える Markdown は見出し1〜3、段落、箇条書き、番号付き手順、コード、同じディレクトリへの内部リンクだけです（表・画像・外部URL・生HTMLは不可）。機能や画面操作を変えたら同じ変更で記事も直します。
- **表示名**: 状態・申請種別・雇用区分などの日本語名は `src/lib/display-labels.ts` にまとめ、画面ごとに作り直しません。「差し戻し」だけは、申請者側（修正待ち）と審査者側で文言を分けています。日付の加算は `src/lib/time.ts` の `addDays`・`monthDateRange` を使います。
- **見た目**: 「普段は墨、例外は朱、操作は常盤」。色は `src/app/globals.css` の `:root` のトークンだけを使い、朱（`--color-danger`）は対応が必要な例外だけに使います。時刻・時間・件数は `--font-mono-digits`。表は幅48rem以下でカード表示になり、全画面が幅320で横スクロールしないことを E2E が検査します。詳しくは `docs/design-system.md`。

## 開発の進め方

- ブランチや PR は使わず、main へ直接コミットします。
- 仕様は OpenSpec で管理します（`openspec/specs`、変更は `openspec/changes`、完了後に `openspec archive`）。前提とルールは `openspec/config.yaml` の `context`・`rules` にあります。`.claude/skills/` は生成物で追跡しません。
- **版を上げるとき**は次をすべて揃えます。`package.json`、`.env.example`、`.env.production.example`（`SOURCE_CODE_URL` のタグ）、`compose.yaml`、`compose.production.yaml`、`src/lib/env.ts` の既定値と `src/lib/__tests__/env.test.ts`、`src/lib/user-guide.ts` の `GUIDE_VERSION`、全ガイド記事の「対象バージョン」。版ごとに `docs/vX.Y-upgrade.md` と `docs/vX.Y-release-candidate-review.md` を作り、`docs/UPGRADING.md` の先頭に追記して、README は最新の更新ガイドへのリンクだけ差し替えます（`RELEASING.md`）。
- リリース前には、前版のタグの本番構成にデータを作り、`scripts/update.sh` で実際に更新して件数の一致と E2E を確認するのが慣例です（結果はリリース候補レビューに記録）。
