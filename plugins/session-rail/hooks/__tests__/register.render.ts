import assert from "node:assert/strict"
import test from "node:test"
import { setImmediate } from "node:timers/promises"
import { CWD, ROOT, harness, nodes, paneRender, textNodes } from "./support/rail-harness.ts"

const TABS = ["概要", "サブエージェント", "ファイル", "タスク"]
const TAB_KEYS = ["overview", "subagents", "files", "tasks"].map((tab) => `session-rail-tab-${tab}`)
const RULE = "─".repeat(40)

type Node = Awaited<ReturnType<ReturnType<typeof harness>["renderTree"]>>

function children(node: Node): Node[] {
  return (node.children ?? []).filter((child) => typeof child !== "string")
}

function tabButtons(node: Node): Node[] {
  if (node.type === "Button" && node.key?.startsWith("session-rail-tab-")) {
    return [node]
  }
  return children(node).flatMap(tabButtons)
}

test("右ペインは読み込み後に現在のセッションと worktree を表示する", async () => {
  const { api, fire, render, renderTree } = harness()
  assert.ok((await render("dock")).includes("読み込み中"))
  await fire("command.run", {})
  await setImmediate()

  assert.deepEqual(await render("dock"), [
    "セッション",
    ...TABS,
    "環境",
    "project",
    "ブランチ",
    "feature/rail",
    "作業先",
    CWD,
    "worktree",
    ROOT,
    "コンテキスト",
    "21%",
    "42,000 / 200,000 tokens",
    "━".repeat(8),
    "━".repeat(28),
    "▸ 内訳を表示",
    "変更",
    "ローカル差分 (/diff)",
    "+2 / −1",
    "未コミット 1件 · 未追跡 1件",
    "このブランチにPRはありません",
    "サイドチャット (/btw)",
  ])
  const cards = nodes(await renderTree("dock")).filter(({ borderStyle }) => borderStyle === "round")
  assert.deepEqual(cards.map((card) => textNodes(card)[0]?.children), [["環境"], ["コンテキスト"], ["変更"]])
  assert.ok(cards.every(({ borderColor, paddingX }) => borderColor === "subtle" && paddingX === 1))
  assert.deepEqual(api.redraws, ["ui.render", "ui.render"])
  assert.equal(api.gitCalls[0]?.cwd, CWD)
  assert.ok(api.gitCalls.slice(1).every(({ cwd }) => cwd === ROOT))
  const calls = api.gitCalls.length
  await render("dock")
  assert.equal(api.gitCalls.length, calls)
})

test("入力欄上では 3 セクションを要約する", async () => {
  const { fire, render, renderTree } = harness()
  await fire("command.run", {})
  await setImmediate()
  assert.deepEqual(await render("inline"), [
    ...TABS,
    "環境  project · feature/rail",
    "コンテキスト  21%",
    "変更  +2 / −1 · 未追跡 1件",
    "サイドチャット (/btw)",
    "ローカル差分を開く (/diff)",
    "▸ 内訳を表示",
  ])
  assert.ok(!nodes(await renderTree("inline")).some(({ borderStyle }) => borderStyle))
})

test("右ペインのタイトルとタブの間だけに 1 行の余白を入れる", async () => {
  const rail = harness()
  await rail.fire("command.run", {})
  const [title, tabs] = children(await rail.renderTree("dock"))
  assert.equal(title?.marginBottom, 1)
  assert.ok(tabs)
  assert.deepEqual(tabButtons(tabs).map(({ key }) => key), TAB_KEYS)
  const [inlineTabs] = children(await rail.renderTree("inline"))
  assert.ok(inlineTabs)
  assert.equal(inlineTabs.marginBottom, undefined)
  assert.deepEqual(tabButtons(inlineTabs).map(({ key }) => key), TAB_KEYS)
})

test("幅に合わせてタブを折り返しても、ラベルと操作順は変わらない", async () => {
  const rail = harness()
  await rail.fire("command.run", {})
  for (const { columns, direction, perRow } of [
    { columns: 42, direction: "row", perRow: [1, 1, 1, 1] },
    { columns: 41, direction: "column", perRow: [2, 2] },
    { columns: 28, direction: "column", perRow: [2, 2] },
    { columns: 27, direction: "column", perRow: [1, 1, 1, 1] },
  ]) {
    const tree = await rail.renderTree("dock", columns)
    const [title, tabs, body] = children(tree)
    assert.equal(title?.paddingX, 1)
    assert.equal(body?.paddingX, 1)
    assert.ok(tabs && body)
    assert.equal(tabs.flexDirection, direction)
    assert.deepEqual(children(tabs).map((row) => tabButtons(row).length), perRow)
    assert.deepEqual(tabButtons(tabs).map(({ key, label }) => [key, label]), TAB_KEYS.map((key, index) => [key, TABS[index]]))
    const [overview] = children(body)
    assert.ok(overview)
    assert.equal(children(overview).filter(({ borderStyle }) => borderStyle === "round").length, 3)
  }
  await (await rail.buttonPress("session-rail-tab-files"))()
  const body = children(await rail.renderTree("dock"))[2]
  assert.ok(body)
  assert.deepEqual(children(body)[0]?.children, [RULE])
})

test("選択中のタブだけ背景が付き、左右の余白とフォーカス順は変わらない", async () => {
  const rail = harness()
  await rail.fire("command.run", {})
  for (const selected of TAB_KEYS) {
    await (await rail.buttonPress(selected, "inline"))()
    for (const placement of ["dock", "inline"] as const) {
      const buttons = tabButtons(await rail.renderTree(placement))
      assert.deepEqual(buttons.map(({ key }) => key), TAB_KEYS)
      for (const button of buttons) {
        const active = button.key === selected
        assert.equal(button.dimColor, !active)
        if (!active) {
          assert.deepEqual(button.children, [` ${button.label} `])
          continue
        }
        const [fill] = children(button)
        assert.equal(fill?.backgroundColor, "claude")
        assert.equal(fill.color, "#171717")
        assert.equal(fill.weight, "semibold")
        const [label] = children(fill)
        assert.equal(label?.underline, true)
        assert.deepEqual(label.children, [button.label])
        assert.deepEqual(fill.children, [" ", label, " "])
      }
    }
  }
})

test("別の ID と描画サーフェスには干渉しない", async () => {
  const { fire } = harness()
  const differentPane = { ...paneRender("dock"), requestId: "other" }
  const desktop = { ...paneRender("dock"), surface: "desktop" }
  assert.deepEqual(await fire("ui.render", differentPane), { forwarded: differentPane })
  assert.deepEqual(await fire("ui.render", desktop), { forwarded: desktop })
})

test("未計測と取得不可を分け、Git が起動できなくても他の項目を出す", async () => {
  const { api, fire, render } = harness()
  api.session.usage = async () => ({ startedAt: 0, rateLimits: [], context: { window: 200_000 } })
  api.process.run = async () => { throw new Error("git is unavailable") }
  await fire("command.run", {})
  await setImmediate()
  assert.deepEqual(await render("dock"), [
    "セッション", ...TABS,
    "環境", "作業先", CWD, "Git 情報を取得できません",
    "コンテキスト", "未計測", "▸ 内訳を表示",
    "変更", "ローカル差分", "取得不可", "サイドチャット (/btw)",
  ])
})

test("コンテキストを取得できない場合も、Git 情報は表示する", async () => {
  const { api, fire, render } = harness()
  api.session.usage = async () => { throw new Error("usage is unavailable") }
  await fire("command.run", {})
  await setImmediate()
  assert.deepEqual(await render("inline"), [
    ...TABS,
    "環境  project · feature/rail", "コンテキスト  取得不可", "変更  +2 / −1 · 未追跡 1件", "サイドチャット (/btw)", "ローカル差分を開く (/diff)", "▸ 内訳を表示",
  ])
})
