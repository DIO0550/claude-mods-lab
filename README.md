# claude-mods-lab

Claude Code CLI 向けの自作 Mod を試すリポジトリです。

## session-rail

`/rail` で現在セッションの情報をペイン表示する Mod です（[`plugins/session-rail`](plugins/session-rail)）。広い fullscreen 端末では会話の右、狭い端末や classic 表示では入力欄の上に表示されます。

### 使い方

Mods 対応の対話型 Claude Code CLI で、リポジトリのルートから起動します。

```sh
claude plugin validate ./plugins/session-rail
claude --plugin-dir ./plugins/session-rail
```

起動後に `/rail` でペインを開き、もう一度 `/rail` か `Esc` で閉じます。キーボード操作は `Ctrl+X` → `Tab` でペインにフォーカスを移し、`Tab` と `Enter` で選びます。

### 機能

- **概要**
  - 現在の作業フォルダとブランチ（worktree 対応）
  - コンテキスト使用量と折りたたみ式の内訳（使用中・自動圧縮バッファ・空き。遅延読み込みは別枠表示、取得不可時は `/context` を案内）
  - 未コミット差分（未追跡ファイルは別カウント）と `/diff` 起動
  - 現在ブランチの PR と CI 状況（`gh` 経由。`gh` が使えなくてもローカル情報は表示）
- **サブエージェント**
  - 現セッションのサブエージェント一覧（名前・タスク・状態・進捗）
  - 閲覧専用で、選択しても会話の入力先は切り替えない
- **ファイル**
  - 現在の worktree 内のファイル閲覧と、UTF-8 テキストのプレビュー（最大 4 KiB・40 行、シンボリックリンク非追従）
  - Git の変更マーク表示と「変更ありだけ表示」フィルタ（削除済みファイルは `/diff` で確認）
  - 同じセッション・worktree 内でタブを往復したときの閲覧位置復元

### テスト

リポジトリのルートから実行します（Node.js 22.18 以降と Git が必要です）。

```sh
node --test "plugins/**/__tests__/*.ts"
```

テストの配置や書き方は [AGENTS.md](AGENTS.md) にまとめています。

### 資料

- [設計・仕様メモ](docs/session-rail/implementation-plan.md)
- [画面モック](docs/session-rail/design.html)（ブラウザで開く）
