import assert from "node:assert/strict"
import test from "node:test"
import { drawFrame, moveSelection, readFrame } from "../explorer-view.mjs"

const frame = { revision: 2, lines: ["探索", "dir/", "その他", "file.ts"], selectable: [1, 3] }

test("選べない行を飛ばし、上下の端では止まる", () => {
  assert.equal(moveSelection(frame, undefined, 1), 1)
  assert.equal(moveSelection(frame, 1, 1), 3)
  assert.equal(moveSelection(frame, 3, 1), 3)
  assert.equal(moveSelection(frame, 3, -1), 1)
  assert.equal(moveSelection(frame, 1, -1), 1)
})

test("不正な行番号と、静的一覧への選択を拒否する", () => {
  assert.deepEqual(readFrame(JSON.stringify(frame)), frame)
  for (const broken of [
    { ...frame, selectable: [1, 1] }, { ...frame, selectable: [99] },
    { ...frame, selectable: [-1] }, { ...frame, revision: 0 }, { ...frame, lines: [42] },
  ]) {
    assert.equal(readFrame(JSON.stringify(broken)), null)
  }
})

test("狭いペインでも選択行を表示し、データに含まれる端末制御文字を表示しない", () => {
  const selected = { ...frame, lines: [...frame.lines.slice(0, 3), "名\x1b\u009d\n\u202e長いファイル"] }
  const display = drawFrame(selected, 3, 12, 3)
  assert.match(display, /\x1b\[7m> 名����\x1b\[0m/)
  assert.doesNotMatch(display, /\u009d|\u202e|dir\//)
  assert.equal(display.split("\r\n").length, 3)
})
