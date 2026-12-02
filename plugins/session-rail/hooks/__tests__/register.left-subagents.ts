import assert from "node:assert/strict"
import test from "node:test"
import { setImmediate } from "node:timers/promises"
import type { AgentInfo } from "claude-code"
import { harness, nodes } from "./support/rail-harness.ts"
import { agent } from "./support/subagent.ts"
import { originalGeometry, response, withTmux } from "./support/tmux.ts"

const TAB = "session-rail-tab-subagents"
const BUTTON = "session-rail-left-subagents"
const LABEL = "左に一覧 (tmux)"

async function selectSubagents(rail: ReturnType<typeof harness>) {
  await (await rail.buttonPress(TAB))()
  await setImmediate()
}

test("tmux の右のサブエージェントタブでだけ左一覧を開ける", async () => {
  const fallback = harness()
  await fallback.fire("command.run", {})
  await selectSubagents(fallback)
  assert.ok(!(await fallback.render("dock")).includes(LABEL))

  const rail = withTmux()
  await rail.fire("command.run", {})
  await setImmediate()
  assert.ok(!(await rail.render("dock")).includes(LABEL))
  await selectSubagents(rail)
  assert.ok((await rail.render("dock")).includes(LABEL))
  assert.ok(!(await rail.render("inline")).includes(LABEL))
  assert.ok(nodes(await rail.renderTree("dock", 28)).some(({ key }) => key === BUTTON))
  assert.equal(rail.tmux.length, 1)
})

test("同じ作業フォルダでも押した時点のセッションから取得し、名前と状態だけを渡す", async () => {
  const rail = withTmux()
  rail.api.sessionState.agents = [agent("old", { name: "前の一覧" })]
  await rail.fire("command.run", {})
  await selectSubagents(rail)
  assert.ok((await rail.render("dock")).includes("▸ 前の一覧"))

  rail.api.sessionState.id = "session-b"
  rail.api.sessionState.agents = [
    agent("new", { name: "レビュー係" }),
    agent("done", { name: "調査係", status: "completed" }),
    agent("team", { name: "チームメンバー", kind: "in_process_teammate" }),
  ]
  await (await rail.buttonPress(BUTTON))()

  assert.deepEqual(rail.api.agentListCalls, ["session-a", "session-b"])
  assert.deepEqual(rail.tmux.at(-1), {
    args: ["tmux", "-S", "/tmp/rail/session", "split-window", "-h", "-b", "-d", "-I", "-P", "-F", "#{pane_id}", "-l", "30", "-t", "%42"],
    stdin: "サブエージェント\r\n取得時点 · 読み取り専用\r\n\r\n実行中 レビュー係\r\n完了 調査係",
  })
  assert.deepEqual(rail.api.commandRuns, [])
  assert.deepEqual(rail.api.viewChanges, [])
  assert.deepEqual(rail.api.focusCalls, [])
  assert.deepEqual(rail.api.toasts, [])
})

test("一覧の取得中に同じ作業フォルダでセッションが変わったら分割しない", async () => {
  const rail = withTmux()
  await rail.fire("command.run", {})
  await selectSubagents(rail)
  const pending = Promise.withResolvers<AgentInfo[]>()
  const started = Promise.withResolvers<void>()
  rail.api.agent.list = () => {
    started.resolve()
    return pending.promise
  }
  const open = (await rail.buttonPress(BUTTON))()
  await started.promise
  rail.api.sessionState.id = "session-b"
  pending.resolve([agent("old", { name: "前の一覧" })])
  await open
  assert.equal(rail.tmux.length, 1)
  assert.deepEqual(rail.api.toasts, [])
})

test("分割直前にもセッションを確かめ、連打でも 1 回しか取得しない", async () => {
  const rail = withTmux()
  await rail.fire("command.run", {})
  await selectSubagents(rail)
  const press = await rail.buttonPress(BUTTON)
  const pending = Promise.withResolvers<ReturnType<typeof response>>()
  const started = Promise.withResolvers<void>()
  rail.geometry.read = () => {
    started.resolve()
    return pending.promise
  }
  const open = press()
  await started.promise
  await press()
  assert.deepEqual(rail.api.agentListCalls, ["session-a", "session-a"])
  rail.api.sessionState.id = "session-b"
  pending.resolve(originalGeometry())
  await open
  assert.ok(rail.tmux.every(({ args }) => !args.includes("split-window")))
  assert.deepEqual(rail.api.toasts, [])
})

test("セッションや一覧を取得できなければ分割せず、空の一覧は表示できる", async () => {
  const rail = withTmux()
  await rail.fire("command.run", {})
  await selectSubagents(rail)
  const press = await rail.buttonPress(BUTTON)
  const list = rail.api.agent.list
  rail.api.sessionState.id = ""
  await press()
  assert.deepEqual(rail.api.agentListCalls, ["session-a"])
  rail.api.sessionState.id = "session-a"
  rail.api.agent.list = async () => { throw new Error("agent list unavailable") }
  await press()
  assert.deepEqual(rail.api.toasts, ["現在のセッションを確認できません。", "サブエージェント一覧を取得できません。"])
  assert.equal(rail.tmux.length, 1)

  rail.api.agent.list = list
  await press()
  assert.ok(rail.tmux.at(-1)?.args.includes("split-window"))
  assert.ok(rail.tmux.at(-1)?.stdin?.endsWith("サブエージェントはいません"))
})
