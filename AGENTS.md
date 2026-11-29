# Claude Mods Lab

## テスト

- 対象の `.ts` と同じディレクトリに `__tests__/` を置く。
- ファイル名は `<対象>.<カテゴリ>.ts` とする（例: `register.ts` → `__tests__/register.command.ts`, `__tests__/register.render.ts`）。
- `describe` は使わず、トップレベルの `test()` で書く。グループ分けはファイル単位で行う。
- 複数ファイルで使うヘルパーは `__tests__/support/` に置く。
- リポジトリのルートから `node --test "plugins/**/__tests__/*.ts"` で実行する。
