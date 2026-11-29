import assert from "node:assert/strict"
import test from "node:test"
import { FilePreview } from "../worktree-files.ts"

const encode = (value: string) => new TextEncoder().encode(value)

test("UTF-8 の BOM と行末を処理し、空ファイルは行を作らない", () => {
  assert.deepEqual(FilePreview.fromBytes(encode("\uFEFF日本語\r\n\r\n2行目\r末尾\n")), {
    kind: "text", lines: ["日本語", "", "2行目", "末尾"], truncated: false,
  })
  assert.deepEqual(FilePreview.fromBytes(encode("")), { kind: "text", lines: [], truncated: false })
})

test("上限が UTF-8 文字の途中でも、壊れた文字をプレビューに含めない", () => {
  for (const prefixBytes of [1, 2, 3]) {
    const prefix = "a".repeat(FilePreview.byteLimit - prefixBytes)
    const input = encode(`${prefix}🐈`)
    assert.deepEqual(FilePreview.fromBytes(input.subarray(0, FilePreview.byteLimit + 1)), {
      kind: "text", lines: [prefix], truncated: true,
    })
  }
  const full = "a".repeat(FilePreview.byteLimit)
  assert.deepEqual(FilePreview.fromBytes(encode(full)), { kind: "text", lines: [full], truncated: false })
})

test("不正な UTF-8 や NUL を除外し、プレビューを先頭 40 行に制限する", () => {
  assert.deepEqual(FilePreview.fromBytes(Uint8Array.of(0xff, 0xfe)), { kind: "not-text" })
  assert.deepEqual(FilePreview.fromBytes(encode("a\0b")), { kind: "not-text" })
  const lines = Array.from({ length: 41 }, (_, index) => `line ${index + 1}`)
  assert.deepEqual(FilePreview.fromBytes(encode(lines.join("\n"))), {
    kind: "text", lines: lines.slice(0, 40), truncated: true,
  })
})
