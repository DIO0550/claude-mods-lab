# claude-mods-lab

Claude Code CLI 向けの自作 Mod を試すリポジトリです。

## プラグイン

- [session-rail](plugins/session-rail/) — `/rail` でブランチ・コンテキスト使用量・差分や PR・サブエージェント・ファイルを確認するペイン

## テスト

```sh
node --test "plugins/**/__tests__/*.ts"
```

Node.js 22.18 以降と Git が必要です。テストの書き方は [AGENTS.md](AGENTS.md) にあります。

GitHub Actions は Ubuntu と macOS で通常のテストに加え、実 tmux での動作テストも実行します。手元で tmux のテストだけを実行するには、tmux が利用できる環境で次を実行してください。

```sh
SESSION_RAIL_TMUX_SMOKE=1 node --test plugins/session-rail/src/infrastructure/claude-code/__tests__/tmux-terminal.live.ts
```

検証用の tmux サーバーを一時ディレクトリに起動するので、普段使っている tmux セッションや設定には触れません。
