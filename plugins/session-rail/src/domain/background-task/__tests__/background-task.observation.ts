import assert from "node:assert/strict"
import test from "node:test"
import { BackgroundTask } from "../background-task.ts"

const entry = { id: "task-1", type: "shell", status: "running", description: "テストを実行" }

test("現セッションで扱う種類と実行状態を分類する", () => {
  assert.deepEqual(BackgroundTask.fromObservation(entry), {
    id: "task-1", kind: "shell", status: "running", description: "テストを実行",
  })
  assert.equal(BackgroundTask.fromObservation({ ...entry, type: "monitor" })?.kind, "monitor")
  assert.equal(BackgroundTask.fromObservation({ ...entry, type: "workflow" })?.kind, "workflow")
  assert.deepEqual(BackgroundTask.fromObservation({ ...entry, type: "MCP task", status: "pending" }), {
    id: "task-1", kind: "mcp", status: "pending", description: "テストを実行",
  })
})

test("別セッション・サブエージェント・未知の種類や終了済みタスクを対象外にする", () => {
  for (const type of ["cloud session", "remote agent", "subagent", "teammate", "unknown"]) {
    assert.equal(BackgroundTask.fromObservation({ ...entry, type }), null)
  }
  for (const status of ["completed", "failed", "killed", "unknown"]) {
    assert.equal(BackgroundTask.fromObservation({ ...entry, status }), null)
  }
  assert.equal(BackgroundTask.fromObservation({ ...entry, id: " " }), null)
})

test("説明を一行に整え、表示できる説明がなければ ID を使う", () => {
  assert.equal(BackgroundTask.fromObservation({ ...entry, description: "ログ\n\u001b\u202eを確認" })?.description, "ログ を確認")
  assert.equal(BackgroundTask.fromObservation({ ...entry, description: "\t\n" })?.description, "task-1")
})
