import assert from "node:assert/strict"
import test from "node:test"
import type { WorktreeEntry } from "../../../domain/worktree-files/worktree-files.ts"
import { renderFolderSnapshot } from "../folder-snapshot.ts"

function item(name: string, kind: WorktreeEntry["kind"] = "file"): WorktreeEntry {
  return { name, path: name, kind }
}

test("空のフォルダと絞り込みの結果が空である場合を区別する", () => {
  assert.equal(renderFolderSnapshot({ path: "", filter: "all", entries: [] }, 30).split("\r\n").at(-1), "空のフォルダ")
  assert.deepEqual(renderFolderSnapshot({ path: "src/feature", filter: "changed", entries: [] }, 30).split("\r\n"), [
    "フォルダ一覧", "開いた時点 · 読み取り専用", "./src/feature/", "変更ありのみ", "", "変更項目なし",
  ])
})

test("表示用のパスと名前は幅に収め、制御文字を除いた先頭 10 件を並べる", () => {
  const entries = [
    item("とても長い名前のフォルダで最後の名前が確認対象", "dir"),
    item("a\x1b\r\n\u202eb", "link"),
    ...Array.from({ length: 10 }, (_, index) => item(`entry-${index + 1}.ts`)),
  ]
  const rows = renderFolderSnapshot({ path: "src/とても長い名前のパス/末尾", filter: "all", entries }, 30).split("\r\n")
  assert.match(rows[2] ?? "", /^\.\/src\/.*\.\.\..*末尾\/$/)
  assert.match(rows[4] ?? "", /\.\.\..*確認対象\/$/)
  assert.equal(rows[5], "a����b (リンク)")
  assert.deepEqual(rows.slice(-2), ["entry-8.ts", "ほか 2 件"])
  assert.equal(rows.length, 15)
  assert.ok(rows.every((row) => Array.from(row).reduce((width, character) => width + (character.charCodeAt(0) < 128 ? 1 : 2), 0) <= 30))
})
