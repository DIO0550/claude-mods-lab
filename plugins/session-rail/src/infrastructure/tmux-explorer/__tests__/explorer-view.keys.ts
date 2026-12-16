import assert from "node:assert/strict"
import test from "node:test"
import { drawFrame, moveSelection, readFrame, retainSelection } from "../explorer-view.mjs"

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

test("更新で行が動いても同じ項目を選び、検索語が変われば先頭の一致に戻る", () => {
  const previous = { ...frame, anchors: [10, 11] }
  const next = { revision: 3, lines: ["探索", "agent", "dir/", "その他", "file.ts"], selectable: [1, 2, 4], anchors: [12, 10, 11] }
  assert.deepEqual(readFrame(JSON.stringify(next)), next)
  assert.equal(retainSelection(previous, next, 3), 4)
  assert.equal(retainSelection(previous, { ...next, selected: 2 }, 3), 2)
  assert.equal(retainSelection(previous, { ...next, query: "file" }, 3), 1)
  assert.equal(readFrame(JSON.stringify({ ...next, anchors: [1, 1, 2] })), null)
  assert.equal(readFrame(JSON.stringify({ ...next, selected: 3 })), null)
})

test("長い検索語の末尾と読み込み表示を幅に収め、7 行以上では区切り線と案内を薄く出す", () => {
  const width = 24
  const cjk = drawFrame(frame, 1, width, 7, "とても長い日本語の検索語")
  const rows = cjk.split("\r\n")
  assert.equal(rows.length, 7)
  assert.equal(rows[4], `\x1b[2m${"-".repeat(width)}\x1b[0m`)
  assert.match(rows[5] ?? "", /^\/….*の検索語 …$/)
  assert.doesNotMatch(rows[5] ?? "", /^\x1b\[2m/)
  assert.match(rows[6] ?? "", /^\x1b\[2m.*Esc 戻る\x1b\[0m$/)
  const promptColumns = Array.from(rows[5] ?? "").reduce((total, ch) => total + ((ch.codePointAt(0) ?? 0) < 128 ? 1 : 2), 0)
  assert.ok(promptColumns <= width)

  const ascii = drawFrame(frame, 1, 16, 7, "very/long/ascii/query.ts")
  const asciiPrompt = ascii.split("\r\n")[5] ?? ""
  assert.match(asciiPrompt, /^\/….*query\.ts …$/)
  assert.ok(asciiPrompt.length <= 16)
})
