import assert from "node:assert/strict"
import test from "node:test"
import { setImmediate } from "node:timers/promises"
import type { AgentInfo, SessionUsage } from "claude-code"
import { harness, nodes, textNodes } from "./support/rail-harness.ts"
import { agent } from "./support/subagent.ts"

const OVERVIEW = "session-rail-tab-overview"
const AGENTS = "session-rail-tab-subagents"
const REFRESH = "session-rail-subagents-refresh"

type Rail = ReturnType<typeof harness>

async function open(rail: Rail): Promise<void> {
  await rail.fire("command.run", {})
  await setImmediate()
}

async function press(rail: Rail, key: string, placement: "dock" | "inline" = "dock"): Promise<void> {
  await (await rail.buttonPress(key, placement))()
  await setImmediate()
}

test("タブを選んだときだけ取得し、行の展開で会話や入力先を変えない", async () => {
  const rail = harness()
  rail.api.sessionState.agents = [
    agent(" \ta \n", { name: "レビュー係" }),
    agent("b", { status: "waiting", label: "レポートを待っています" }),
    agent("team", { name: "team-only", kind: "in_process_teammate" }),
  ]
  await open(rail)
  assert.deepEqual(rail.api.agentListCalls, [])
  assert.ok((await rail.render("dock")).includes("環境"))

  await press(rail, AGENTS, "inline")
  const rows = await rail.render("dock")
  assert.ok(rows.includes("サブエージェント 2件"))
  assert.ok(rows.includes("▸ レビュー係"))
  assert.ok(rows.includes("● 実行中"))
  assert.ok(rows.includes("▸ Explore"))
  assert.ok(rows.includes("● 処理待ち"))
  assert.ok(rows.includes("タスク 更新処理の確認"))
  assert.ok(!rows.some((line) => line.includes("team-only") || line.includes("進捗") || line === "環境"))

  await press(rail, "session-rail-subagent-a")
  const detail = await rail.render("inline")
  assert.ok(detail.includes("▾ 実行中 · レビュー係"))
  assert.ok(detail.includes("進捗 差分を比較しています"))
  assert.ok(detail.includes("種別 Explore"))
  assert.ok(detail.includes("ID a"))
  assert.deepEqual(rail.api.viewChanges, [])
  assert.deepEqual(rail.api.commandRuns, [])
  assert.equal(rail.api.agentListCalls.length, 1)

  const cards = nodes(await rail.renderTree("dock")).filter(({ borderStyle }) => borderStyle === "round")
  assert.deepEqual(cards.map(({ borderColor }) => borderColor), ["planMode", "subtle"])
  const agentLabels = cards.map((card) => nodes(card).find(({ type }) => type === "Button")?.label)
  assert.deepEqual(agentLabels, ["▾ レビュー係", "▸ Explore"])
  const [expanded, collapsed] = cards
  assert.ok(expanded && collapsed)
  assert.equal(textNodes(expanded).find(({ children }) => children?.[0] === "● 実行中")?.color, "planMode")
  assert.equal(textNodes(expanded).find(({ children }) => children?.[0] === "タスク 更新処理の確認")?.wrap, "wrap")
  assert.equal(textNodes(expanded).find(({ children }) => children?.[0] === "進捗 差分を比較しています")?.wrap, "wrap")
  assert.equal(textNodes(collapsed).find(({ children }) => children?.[0] === "タスク 更新処理の確認")?.wrap, "truncate-middle")
  assert.ok(!nodes(await rail.renderTree("inline")).some(({ borderStyle }) => borderStyle))

  await press(rail, OVERVIEW)
  assert.ok((await rail.render("dock")).includes("環境"))
})

test("一覧表示中だけサブエージェントの開始・終了に追従し、概要の Git を読み直さない", async () => {
  const rail = harness()
  rail.api.sessionState.agents = [agent("a", { status: "pending" })]
  await open(rail)
  await rail.fire("turn.start", { agentId: "a" })
  await setImmediate()
  assert.deepEqual(rail.api.agentListCalls, [])

  await press(rail, AGENTS)
  const gitCount = rail.api.gitCalls.length
  assert.ok((await rail.render("dock")).includes("● 開始待ち"))
  rail.api.sessionState.agents = [agent("a")]
  await rail.fire("turn.start", { agentId: "a" })
  await setImmediate()
  assert.ok((await rail.render("dock")).includes("● 実行中"))
  await press(rail, "session-rail-subagent-a")
  rail.api.sessionState.agents = [agent("a", { status: "completed", taskStatus: "completed" })]
  await rail.fire("turn.complete", { agentId: "a" })
  await setImmediate()
  assert.ok((await rail.render("dock")).includes("● 完了"))
  assert.equal(textNodes(await rail.renderTree("dock")).find(({ children }) => children?.[0] === "● 完了")?.color, "success")
  assert.equal(rail.api.gitCalls.length, gitCount)
  assert.equal(rail.api.agentListCalls.length, 3)
})

test("一覧の取得失敗と空を区別し、再取得して概要へ戻れる", async () => {
  const rail = harness()
  const list = rail.api.agent.list
  rail.api.agent.list = async () => { throw new Error("agent list unavailable") }
  await open(rail)
  await press(rail, AGENTS)
  assert.ok((await rail.render("dock")).includes("サブエージェント一覧を取得できません"))

  rail.api.agent.list = list
  await press(rail, REFRESH)
  assert.ok((await rail.render("dock")).includes("サブエージェントはいません"))
  await press(rail, OVERVIEW)
  assert.ok((await rail.render("inline")).includes("コンテキスト  21%"))
})

test("概要を待たずに表示し、ペインを閉じたときの遅い一覧を持ち越さない", async () => {
  const rail = harness()
  const usage = Promise.withResolvers<SessionUsage>()
  const agents = Promise.withResolvers<AgentInfo[]>()
  rail.api.session.usage = () => usage.promise
  rail.api.agent.list = () => agents.promise
  await open(rail)
  await press(rail, AGENTS)
  assert.ok((await rail.render("inline")).includes("サブエージェントを取得中"))

  await rail.fire("command.run", {})
  await open(rail)
  const redraws = [...rail.api.redraws]
  agents.resolve([agent("old", { name: "前の一覧" })])
  await setImmediate()
  assert.deepEqual(rail.api.redraws, redraws)
  const reopened = await rail.render("dock")
  assert.ok(reopened.includes("環境"))
  assert.ok(!reopened.some((line) => line.includes("前の一覧")))
  usage.resolve({ startedAt: 0, rateLimits: [], context: { tokens: 1, window: 100 } })
  await setImmediate()
})
