import assert from "node:assert/strict"
import test from "node:test"
import { renderChangeSnapshot } from "../change-snapshot.ts"

test("変更のない worktree でも取得時点と読み取り専用を示す", () => {
  assert.equal(renderChangeSnapshot([], 30), "変更ファイル\r\n開いた時点 · 読み取り専用\r\n\r\n変更なし")
})

test("30 列に収まるようにパスを省略し、変更記号と末尾を残す", () => {
  const long = " M src/日本語の長いファイル名はここです/変更.txt"
  const [row] = renderChangeSnapshot([long], 30).split("\r\n").slice(3)
  assert.match(row ?? "", /^ M src\/.*\.\.\..*変更\.txt$/)
  const columns = Array.from(row ?? "").reduce((width, character) => width + (/^[\u0000-\u007f]$/.test(character) ? 1 : 2), 0)
  assert.ok(columns <= 30)
})

test("制御文字を表示用の文字に置き換え、左ペインに渡す件数を絞る", () => {
  const lines = ["?? a\x1b\u009db\u202ec", ...Array.from({ length: 12 }, (_, i) => ` M item-${i + 1}`)]
  const rows = renderChangeSnapshot(lines, 30).split("\r\n")
  assert.equal(rows[3], "?? a��b�c")
  assert.equal(rows.at(-2), " M item-9")
  assert.equal(rows.at(-1), "ほか 3 件")
  assert.equal(rows.length, 14)
})
