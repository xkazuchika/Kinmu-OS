# Design

## Context

動機はproposal.mdの「Why」を参照。設計に関わる現状は次のとおり。

- `src/lib/time.ts`に`workDateFor`と`organizationLocalDateTimeToInstant`があり、DBに依存しないのでクライアントからも使える。`currentMonthInTimezone`は`attendance-closing.ts`にあり、クライアントからは使えない。
- 認証済み画面のクライアント部品は`useOrganizationTimezone()`で組織タイムゾーンを得られる。画面のサーバーコンポーネントは`shellSessionForToken`の`organizationTimezone`を持つ。APIの`requireActor`が返す`SessionActor`は持たない。
- `resolveWorkSchedule`が、在籍、曜日パターン、会社・従業員別の例外、勤務ルールから一日の予定を返す。承認済みの休暇は含まない。
- `compose.production.yaml`と`Dockerfile`は`TZ`を指定しておらず、本番のサーバーはUTCで動く。承認引継ぎの画面は`datetime-local`の値をオフセットなしで送り、サーバーが`new Date(value)`で解釈している。
- 承認引継ぎには編集・取消の操作がなく、期間が重なる引継ぎは登録できない。

## Goals / Non-Goals

**Goals:**

- 「今日」「今月」を求める方法を一つにし、誤った書き方をLintで検出する。
- 既存のAPIの形とDBを変えずに直す。

**Non-Goals:**

- 承認引継ぎの編集・取消機能の追加と、保存済みの引継ぎの自動補正。
- 「今日の予定」への残業・休日出勤申請、翌日以降の予定、シフトの表示。
- サーバー全体の`TZ`を変えることによる対処。
- `Date.UTC`を使った暦日の加算（`nextWorkDate`など）の変更。時点ではなく日付だけの計算なので正しい。

## Decisions

### 1. `time.ts`に`currentWorkDate`と`currentMonth`を置く

`currentWorkDate(timezone, instant = new Date())`と`currentMonth(timezone, instant = new Date())`を追加し、`workDateFor`から導く。`currentMonthInTimezone`の呼び出しはこれへ寄せ、同じ計算を二つ残さない。

代替として各所で`workDateFor(new Date(), timezone)`を直接呼ぶ方法もあるが、月の切り出しが散らばるため採らない。

### 2. APIでは既定値が必要なときだけタイムゾーンを引く

`organizationTimezone(db, organizationId)`をサーバー用の共通関数にし、パラメーターが省略されたときだけ呼ぶ。`SessionActor`へタイムゾーンを加える案は、全リクエストのセッション照会と多数のテスト用actorに影響するので、修正版では採らない。

### 3. 承認経路の判定日は`resolveApprovalRoute`の中で求める

提出時点（`submittedAt`）は時点のまま渡し、関数の中で組織タイムゾーンの日付へ変換する。部署の所属期間と経路の適用期間に同じ日付を使う。引継ぎは時点同士の比較なので変えない。呼び出し側に日付を渡させると、変換漏れが起きうるため採らない。

### 4. 日時入力は、オフセットのない値だけを組織タイムゾーンで解釈する

承認引継ぎはサーバーで解釈する。`YYYY-MM-DDTHH:mm`（秒が付いてもよい）でオフセットのない文字列は`organizationLocalDateTimeToInstant`で変換し、`Z`やオフセット付きの文字列と`Date`は従来どおり時点として扱う。APIを直接使う利用者の指定を壊さず、画面側の変換漏れも防げる。存在しない・曖昧な日時（夏時間の切替）は、既存の検証エラーと同じ422で返す。

代理申請と差し戻し後の再申請は、既存の勤怠修正APIが時点を受け取るので、画面で`dateTimeInputValue`と`organizationLocalDateTimeToInstant`を使って変換する。`attendance-correction-panel.tsx`にある独自の変換も同じ関数へ置き換える。

### 5. 「今日の予定」は表示用の状態に変換してから描画する

`src/lib/today-schedule.ts`で`resolveWorkSchedule`の結果と、当日の承認済み休暇（一件の問い合わせ）を合わせ、次のいずれかにする。

| 状態 | 表示 |
| --- | --- |
| 勤務 | 「9:00〜18:00」、休憩、所定時間。日をまたぐ終了は「翌6:00」。例外による勤務日はその名称 |
| 半日休暇 | 勤務の表示に、休暇種別と「半日」を添える |
| 全日休暇 | 休暇種別と「全日」。所定時刻は出さない |
| 休日 | 「今日は休日です」と、例外があればその名称 |
| 勤務ルールなし | 勤務日だが勤務ルールが未設定であることと依頼先 |
| カレンダー未有効 | 勤務カレンダーが未有効であることと依頼先 |
| 従業員情報なし・在籍期間外 | 予定を表示できない理由と依頼先 |

基準日は組織の暦日の今日とする。夜勤で前日の勤務が続いている間も、打刻欄は前日の勤務、予定は今日を示すので、予定欄に対象日を添えて区別する。予定の取得に失敗しても、打刻と他の欄は表示する。色は通常の墨だけを使い、休日や休暇を朱にしない。

月次一覧の当日行（`projectOperationalAttendanceMonth`）を使う案は、所定の開始・終了時刻を持たず、カレンダー未有効の日は行自体がないため採らない。

### 6. Lintで再発を防ぐ

`new Date().toISOString().slice(0, 7 | 10)`と、変数を介さない同種の書き方を`no-restricted-syntax`で`src`全体に禁止する（テストを除く）。ESLintは同じ規則を後の設定で上書きするため、既存の日時表示の制限と合わせて定義し、両方が効くことを確認する。引数付きの`new Date(Date.UTC(...))`は対象にしない。

## Risks / Trade-offs

- [保存済みの引継ぎは直らず、編集もできない] → 更新ガイドで、「承認引継ぎ」の期間を確認し、開始が遅れているものは、不足する時間帯だけを重ならない期間で追加登録するよう案内する。終了側の超過分は残るため、終了後の受信箱の確認も書く。
- [オフセットなしの日時をUTCのつもりでAPIへ送っていた利用者は、解釈が変わる] → 更新ガイドに明記する。画面以外からの利用は想定しにくく、仕様は組織タイムゾーンが基準である。
- [日付をまたいで画面を開き続けると、初期値は古いまま] → 従来と同じ。再読み込みで更新される。
- [0時から9時だけ起きる不具合は通常のテストで見逃す] → 時点を固定し、UTCと組織の日付・月が異なる境界で検査する。

## Migration Plan

DBの移行はない。通常の`scripts/update.sh`で更新し、戻すときは0.11.0のイメージへ戻す。更新後に登録した引継ぎは正しい時点で保存されているため、戻してもデータの変換は不要である。
