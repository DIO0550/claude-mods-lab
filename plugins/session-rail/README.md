# session-rail

Claude Code CLI で作業中の情報を確認するペイン Mod です。`/rail` で開閉します。

## 試す

リポジトリのルートから起動します（Mods 対応の Claude Code CLI が必要です）。

```sh
claude plugin validate ./plugins/session-rail
claude --plugin-dir ./plugins/session-rail
```

起動後に `/rail` を実行すると、広い fullscreen 端末では会話の右、狭い端末や classic 表示では入力欄の上にペインが開きます。もう一度 `/rail` か `Esc` で閉じます。

ペイン内の操作は `Ctrl+X` → `Tab` でフォーカスを移し、`Tab` と `Enter` で選びます。

## 表示内容

- **概要**: 作業フォルダとブランチ、コンテキスト使用量と内訳、未コミット差分（`/diff` 起動付き）、現在ブランチの PR・CI（`gh` 経由）、tmux での下ペインターミナル起動、サイドチャット（`/btw`）
- **サブエージェント**: 実行中・完了済みのサブエージェント一覧と進捗
- **ファイル**: 現在の worktree 内のファイル閲覧・テキストプレビュー、Git の変更マークと変更ありフィルタ

## サイドチャット

概要の「サイドチャット (/btw)」を選ぶと、本編とは別の質問欄が開きます。Enter で組み込みの `/btw` に送り、「キャンセル」では送らずに戻ります。どちらでも本編の下書きは残ります。

本編が応答中なら、ペインからの送信はターン終了まで待ちます。回答が出たときに右ペインにフォーカスが残っている場合は、Esc でキーを返し、もう一度 Esc で回答を閉じます。

## 関連資料

- [設計・仕様メモ](../../docs/session-rail/implementation-plan.md)
- [画面モック](../../docs/session-rail/design.html)
