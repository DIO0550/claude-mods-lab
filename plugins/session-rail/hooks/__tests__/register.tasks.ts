import assert from "node:assert/strict"
import test from "node:test"
import { setImmediate } from "node:timers/promises"
import { harness } from "./support/rail-harness.ts"

const TASKS = "session-rail-tab-tasks"
const shell = { id: "task-1", type: "shell", status: "running", description: "テストを実行" }

test("ペインを開く前の応答終了時の報告を、タスクタブにだけ表示する", async () => {
  const rail = harness()
  await rail.fire("session.start", { isInteractive: true, surface: "terminal" })
  const stop = {
    session_id: rail.api.sessionState.id,
    background_tasks: [
      { ...shell, command: "コマンド本体は表示しない" },
      { ...shell, id: "task-2", type: "monitor", status: "pending", description: "ログの監視" },
      { ...shell, id: "task-3", type: "cloud session", description: "クラウドの作業" },
      { ...shell, id: "task-4", type: "subagent", description: "サブエージェントの作業" },
    ],
  }
  assert.deepEqual(await rail.fire("classic.Stop", stop), { forwarded: stop })
  await setImmediate()
  assert.deepEqual(rail.api.redraws, [])
  await rail.fire("command.run", {})
  await setImmediate()
  assert.ok(!(await rail.render("dock")).includes("直近の応答終了時点"))

  await (await rail.buttonPress(TASKS))()
  for (const placement of ["dock", "inline"] as const) {
    const rows = await rail.render(placement)
    assert.ok(rows.includes("バックグラウンドタスク"))
    assert.ok(rows.includes("直近の応答終了時点"))
    assert.ok(rows.includes("実行中 · シェル · テストを実行"))
    assert.ok(rows.includes("待機中 · 監視 · ログの監視"))
    assert.ok(!rows.some((line) => /コマンド本体|クラウドの作業|サブエージェントの作業/.test(line)))
  }
  assert.deepEqual(rail.api.commandRuns, [])
  assert.deepEqual(rail.api.viewChanges, [])
})

test("表示中のタスク一覧を更新し、前のセッションの一覧は残さない", async () => {
  const rail = harness()
  await rail.fire("session.start", { isInteractive: true, surface: "terminal" })
  await rail.fire("command.run", {})
  await (await rail.buttonPress(TASKS))()
  assert.ok((await rail.render("dock")).includes("応答終了時の一覧をまだ受け取っていません"))
  const session_id = rail.api.sessionState.id

  await rail.fire("classic.Stop", { session_id, background_tasks: [shell] })
  await setImmediate()
  assert.ok((await rail.render("dock")).includes("実行中 · シェル · テストを実行"))
  await rail.fire("classic.Stop", { session_id })
  await setImmediate()
  assert.ok((await rail.render("dock")).includes("タスク一覧を取得できません"))
  await rail.fire("classic.Stop", { session_id, background_tasks: [] })
  await setImmediate()
  assert.ok((await rail.render("dock")).includes("対象のタスクはありません"))

  await rail.fire("classic.Stop", { session_id, background_tasks: [shell] })
  await setImmediate()
  await rail.fire("command.run", {})
  await rail.fire("command.run", {})
  await (await rail.buttonPress(TASKS))()
  assert.ok((await rail.render("dock")).includes("実行中 · シェル · テストを実行"))
  await rail.fire("session.end", { reason: "clear", sessionId: session_id })
  rail.api.sessionState.id = "next-session"
  await rail.fire("classic.Stop", { session_id, background_tasks: [shell] })
  await rail.fire("command.run", {})
  await rail.fire("command.run", {})
  await (await rail.buttonPress(TASKS))()
  assert.ok((await rail.render("dock")).includes("応答終了時の一覧をまだ受け取っていません"))
})
