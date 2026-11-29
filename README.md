# claude-mods-lab

Claude Code CLI 向けの自作 Mod を試すリポジトリです。

## プラグイン

- [session-rail](plugins/session-rail/) — `/rail` でブランチ・コンテキスト使用量・差分や PR・サブエージェント・ファイルを確認するペイン

## テスト

```sh
node --test "plugins/**/__tests__/*.ts"
```

Node.js 22.18 以降と Git が必要です。テストの書き方は [AGENTS.md](AGENTS.md) にあります。
