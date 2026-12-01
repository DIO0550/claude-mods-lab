import assert from "node:assert/strict"
import test from "node:test"
import type { Subagent } from "../../../domain/subagent/subagent.ts"
import { renderSubagentSnapshot } from "../subagent-snapshot.ts"

function named(name: string, status: Subagent["status"] = "running"): Subagent {
  return { id: "agent", name, type: "Explore", task: "task", progress: "progress", status }
}

test("空の一覧も右とは別に表示できる", () => {
  assert.equal(renderSubagentSnapshot([], 30), "サブエージェント\r\n開いた時点 · 読み取り専用\r\n\r\nサブエージェントはいません")
})

test("状態を残して名前を省略し、安全に表示できる 10 件に絞る", () => {
  const agents = [
    named("a\x1b\r\n\u202eb"),
    named("とても長いサブエージェントの表示名で最後は調査係", "unknown"),
    ...Array.from({ length: 10 }, (_, index) => named(`エージェント${index + 1}`, "completed")),
  ]
  const rows = renderSubagentSnapshot(agents, 30).split("\r\n")
  assert.equal(rows[3], "実行中 a����b")
  assert.match(rows[4] ?? "", /^状態不明 \.\.\..*調査係$/)
  assert.equal(rows.at(-2), "完了 エージェント8")
  assert.equal(rows.at(-1), "ほか 2 件")
  assert.equal(rows.length, 14)
  assert.ok(rows.every((row) => Array.from(row).reduce((width, character) => width + (character.charCodeAt(0) < 128 ? 1 : 2), 0) <= 30))
})
