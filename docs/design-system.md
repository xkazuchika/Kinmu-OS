# Kinmu-OS UI foundations

Since v0.11, Kinmu-OS follows one rule for color: everyday information is ink, exceptions are vermilion, and anything you can press is evergreen. Work sits on white sheets over a pale paper canvas, separated by quiet rules rather than shadows. Earlier design references (v0.1 and v0.7) were removed in v0.11 and remain available in git history.

## Color roles

| Role           | Token                                        | Value                 | Use                                                                |
| -------------- | -------------------------------------------- | --------------------- | ------------------------------------------------------------------ |
| Paper          | `--color-canvas`                             | `#F4F6F3`             | Page background                                                    |
| Sheet          | `--color-surface`                            | `#FFFFFF`             | Tables, panels, forms                                              |
| Rule           | `--color-border` / `--color-border-strong`   | `#CBD5D0` / `#9AA8A2` | Dividers, input borders                                            |
| Ink            | `--color-text`                               | `#1D2A28`             | Body text, completed states                                        |
| Muted / subtle | `--color-text-muted` / `--color-text-subtle` | `#55625F` / `#66736F` | Secondary text, zero counts                                        |
| Evergreen      | `--color-accent`                             | `#17614F`             | Buttons, links, selected navigation, focus                         |
| Vermilion      | `--color-danger`                             | `#C4381E`             | Exceptions only: 未退勤, 未解決, 申請超過, 実績なし, missing times |
| Ochre          | `--color-warning`                            | `#8A6400`             | Waiting states such as 審査待ち and 差し戻し                       |

- Vermilion is never used for decoration. If nothing needs action, the screen has no vermilion.
- Color is never the only signal: exception marks carry a word and a dot, and missing times also have screen-reader text.
- Zero counts use the subtle text color and normal weight.
- Every text token keeps 4.5:1 contrast on paper, sheet and the subtle surface; `src/lib/__tests__/design-tokens.test.ts` checks this.

## Typography

- Body: BIZ UDPGothic 400 and 700, bundled with the app through Fontsource and served from the same origin. No external font service is contacted.
- Times, durations and counts: BIZ UDGothic (fixed width) via `--font-mono-digits`, so `9:02` and `18:30` line up in columns. Times keep the `9:02` form; a missing time is shown as `--:--` with 「未記録」 for screen readers.
- Scale: 13 / 14 / 16 / 20 / 25 / 31px (`--font-size-xs` to `--font-size-2xl`). Japanese body text uses a 1.8 line height.
- Bold is reserved for headings, the selected item, and counts that need action. Labels, table headers and values are regular weight.
- Labels remain visible. Placeholder text never substitutes for a label.

## Actions

- Actions are buttons or whole-row links, never a bare underlined word inside a panel.
- Primary actions use the filled evergreen button; secondary actions use the bordered button. The attendance punch button is the one large primary on the employee home.
- Touch targets are at least 44px tall.

## Layout

- Spacing follows a 4px-root scale exposed as `--space-1` through `--space-8`.
- Each screen states its purpose once, under the H1, through `PageHeader`. The top bar shows only the breadcrumb and help link.
- Radii are small (`--radius-sm` 4px to `--radius-lg` 8px). Sheets use a 1px rule, not a shadow.
- Tables become labelled cards below 48rem and never scroll horizontally at 320px.

## Wording

UI text is Japanese. These principles carry over from the v0.7 language guide.

- State what the screen is for in one sentence, not just its name.
- Buttons name the object and the result: 「勤怠CSVを生成」「2026年7月を締める」「休暇申請を提出」, not 「実行」「確定」「送信」.
- Show business states in Japanese (審査待ち, 締め済み, 申請時間を超過); internal values are supplementary at most. The labels live in `src/lib/display-labels.ts` and the per-feature label maps.
- Errors explain the cause and how to resolve it, without blaming the user.
- Name the object instead of writing 「こちら」 or 「上記」. When a short row action says 「見る」 or 「編集」, include the object in its accessible name.
- Form annotations: 「必須」 and 「任意」, the unit right after the input (分, 時間, 日), examples as 「例: 09:00」, ranges as 「10〜180分」, and a reason when a control is disabled (「対象月が締め済みのため変更できません」).

## Focus and disabled states

- Keyboard focus uses a solid 3px evergreen outline on links, inputs, selects and buttons.
- Disabled controls keep a readable label, change color instead of fading, and are reinforced by text and disabled semantics.
