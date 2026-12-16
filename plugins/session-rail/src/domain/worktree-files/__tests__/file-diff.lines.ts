import assert from "node:assert/strict"
import test from "node:test"
import { FileDiff } from "../file-diff.ts"

test("CRLF を含む差分行から CR を取り除き、切り詰め判定を保つ", () => {
  const diff = FileDiff.tracked(
    { text: "@@ -1 +1 @@\r\n-old\r\n+new\r\n", truncated: false },
    { text: "", truncated: false },
  )
  assert.deepEqual(diff, {
    kind: "tracked",
    staged: { lines: ["@@ -1 +1 @@", "-old", "+new"], truncated: false },
    unstaged: { lines: [], truncated: false },
  })

  const many = Array.from({ length: 41 }, (_, index) => `+line ${index + 1}`).join("\r\n") + "\r\n"
  const limited = FileDiff.tracked({ text: many, truncated: false }, { text: many, truncated: true })
  assert.equal(limited.kind, "tracked")
  assert.equal(limited.staged.lines.length, 40)
  assert.equal(limited.staged.lines[0], "+line 1")
  assert.equal(limited.staged.truncated, true)
  assert.equal(limited.unstaged.truncated, true)
})
