import assert from "node:assert/strict"
import test from "node:test"
import type { AgentInfo } from "claude-code"
import { entry, withFiles } from "./support/file-harness.ts"
import { CWD, ROOT, harness } from "./support/rail-harness.ts"
import { agent } from "./support/subagent.ts"
import { withTmux } from "./support/tmux.ts"

const LABEL = "左に探索一覧 (tmux)"
const EXPLORER = "session-rail-left-explorer"
const FILES = "session-rail-tab-files"
const OVERVIEW = "session-rail-tab-overview"
const ROOT_FOLDER = "session-rail-left-folder-"

test("右の概要にだけ探索操作を置き、一覧は押した時点に取得する", async () => {
  const fallback = withFiles(harness())
  await fallback.open()
  assert.ok(!(await fallback.render("dock")).includes(LABEL))

  const rail = withFiles(withTmux())
  await rail.open()
  assert.ok((await rail.render("dock")).includes(LABEL))
  assert.ok(!(await rail.render("inline")).includes(LABEL))
  assert.deepEqual(rail.listed, [])
  assert.deepEqual(rail.api.agentListCalls, [])

  rail.api.sessionState.agents = [
    agent("a", { name: "調査係" }),
    agent("b", { name: "チームメンバー", kind: "in_process_teammate" }),
  ]
  await rail.press(EXPLORER)

  const lines = rail.tmux.at(-1)?.stdin?.split("\r\n") ?? []
  assert.deepEqual(lines.slice(0, 9), [
    "探索", "取得時点 · 読み取り専用", "", "サブエージェント", "実行中 調査係", "", "フォルダ ./", "src/", "linked-dir (リンク)",
  ])
  assert.equal(lines.at(-1), "README.md")
  assert.deepEqual(rail.detects, [CWD])
  assert.deepEqual(rail.listed, [ROOT])
  assert.deepEqual(rail.reads, [])
  assert.deepEqual(rail.api.focusCalls, [])
  assert.deepEqual(rail.api.commandRuns, [])
  assert.deepEqual(rail.api.viewChanges, [])
  assert.ok((await rail.render("dock")).includes("環境"))
})

test("左を開き直さず、同じペインでフォルダと新しい探索一覧に切り替える", async () => {
  const rail = withFiles(withTmux())
  rail.api.sessionState.agents = [agent("a", { name: "前の状態" })]
  await rail.open()
  await rail.press(EXPLORER)
  await rail.press(FILES)
  assert.ok(!(await rail.render("dock")).includes(LABEL))
  await rail.press(ROOT_FOLDER)
  assert.ok(rail.tmux.at(-1)?.stdin?.startsWith("\x1b[2J\x1b[Hフォルダ一覧"))

  rail.api.sessionState.agents = [agent("a", { name: "新しい状態", status: "completed" })]
  rail.folders.get(ROOT)?.push(entry("追加.md"))
  await rail.press(OVERVIEW)
  await rail.press(EXPLORER)

  const writes = rail.tmux.filter(({ args }) => args.includes("-I"))
  assert.equal(writes.length, 3)
  assert.ok(writes[0]?.args.includes("split-window"))
  for (const update of writes.slice(1)) {
    assert.deepEqual(update.args, ["tmux", "-S", "/tmp/rail/session", "display-message", "-I", "-t", "%43"])
  }
  assert.match(writes[2]?.stdin ?? "", /完了 新しい状態/)
  assert.match(writes[2]?.stdin ?? "", /追加\.md/)
  assert.doesNotMatch(writes[2]?.stdin ?? "", /前の状態/)
})

test("片方を取得できなくても取れた一覧は表示する", async () => {
  const rail = withFiles(withTmux())
  rail.api.agent.list = async () => { throw new Error("agent listing unavailable") }
  await rail.open()
  await rail.press(EXPLORER)
  assert.match(rail.tmux.at(-1)?.stdin ?? "", /サブエージェント\r\n一覧を取得できません/)
  assert.match(rail.tmux.at(-1)?.stdin ?? "", /フォルダ \.\/\r\nsrc\//)
  assert.deepEqual(rail.api.toasts, [])
})

test("取得中にセッションが変わったら左の表示を変えない", async () => {
  const rail = withFiles(withTmux())
  await rail.open()
  await rail.press(EXPLORER)
  const agents = Promise.withResolvers<AgentInfo[]>()
  const started = Promise.withResolvers<void>()
  rail.api.agent.list = () => {
    started.resolve()
    return agents.promise
  }
  const opening = rail.press(EXPLORER)
  await started.promise
  rail.api.sessionState.id = "session-b"
  agents.resolve([agent("old", { name: "古い情報" })])
  await opening
  assert.equal(rail.tmux.filter(({ args }) => args.includes("-I")).length, 1)
  assert.deepEqual(rail.api.toasts, [])
})
