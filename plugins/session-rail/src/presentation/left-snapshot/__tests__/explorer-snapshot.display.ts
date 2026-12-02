import assert from "node:assert/strict"
import test from "node:test"
import type { Subagent } from "../../../domain/subagent/subagent.ts"
import type { WorktreeEntry } from "../../../domain/worktree-files/worktree-files.ts"
import { renderExplorerSnapshot } from "../explorer-snapshot.ts"

test("独立した二つの一覧を 5 件ずつ表示し、全体が 30 列に収まる", () => {
  const agents: Subagent[] = Array.from({ length: 7 }, (_, index) => ({
    id: "agent", name: `a${index + 1}`, type: null, task: null, progress: null, status: "waiting",
  }))
  const entries: WorktreeEntry[] = Array.from({ length: 6 }, (_, index) => ({
    name: `とても長いフォルダの名前を並べたときに残す末尾${index + 1}`, path: `dir${index + 1}`, kind: "dir",
  }))
  const lines = renderExplorerSnapshot({ agents, entries }, 30).split("\r\n")
  assert.deepEqual(lines.slice(3, 12), [
    "サブエージェント", "処理待ち a1", "処理待ち a2", "処理待ち a3", "処理待ち a4", "処理待ち a5", "ほか 2 件", "", "フォルダ ./",
  ])
  assert.match(lines.at(-2) ?? "", /\.\.\..*末尾5\/$/)
  assert.equal(lines.at(-1), "ほか 1 件")
  assert.ok(lines.every((line) => Array.from(line).reduce((width, character) => width + (character.charCodeAt(0) < 128 ? 1 : 2), 0) <= 30))
})

test("空の worktree と取得不可を区別する", () => {
  assert.deepEqual(renderExplorerSnapshot({ agents: null, entries: [] }, 30).split("\r\n").slice(3), [
    "サブエージェント", "一覧を取得できません", "", "フォルダ ./", "空のフォルダ",
  ])
})
