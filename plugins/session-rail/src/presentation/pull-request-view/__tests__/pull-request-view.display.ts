import assert from "node:assert/strict"
import test from "node:test"
import { presentPullRequest } from "../pull-request-view.ts"

test("PR の差分として表示し、改行を含むタイトルは 1 行にする", () => {
  const view = presentPullRequest({
    number: 7, title: "PR\nタイトル", url: "https://github.com/owner/project/pull/7",
    additions: 301, deletions: 0, phase: "draft", ci: "unavailable",
  })
  assert.deepEqual(view, {
    title: "PR�タイトル", url: "https://github.com/owner/project/pull/7",
    id: "PR #7", phase: { label: "ドラフト", color: "inactive" },
    lineDiff: { added: 301, deleted: 0 }, checks: { label: "CI 取得不可", color: "inactive" },
  })
})

test("マージ済みの状態と失敗した CI を独立した色で表示する", () => {
  const { phase, checks } = presentPullRequest({
    number: 7, title: "PR タイトル", url: "https://github.com/owner/project/pull/7",
    additions: 1, deletions: 2, phase: "merged", ci: "failure",
  })
  assert.deepEqual(phase, { label: "マージ済み", color: "merged" })
  assert.deepEqual(checks, { label: "CI 失敗", color: "error" })
})
