import assert from "node:assert/strict"
import test from "node:test"
import { setImmediate } from "node:timers/promises"
import { ROOT, harness, nodes, textNodes } from "./support/rail-harness.ts"

const URL = "https://github.com/owner/project/pull/7"
const DIFF = "session-rail-local-diff"
const pr = {
  number: 7, title: "PR title", url: URL, additions: 301, deletions: 4,
  state: "OPEN", isDraft: false, headRefName: "feature/rail",
  statusCheckRollup: [{ __typename: "CheckRun", status: "COMPLETED", conclusion: "SUCCESS" }],
}

type Rail = ReturnType<typeof harness>
type Tree = Awaited<ReturnType<Rail["renderTree"]>>

function links(tree: Tree): string[] {
  if (tree.type === "Link" && tree.href) {
    return [tree.href]
  }
  return (tree.children ?? []).flatMap((child) => typeof child === "string" ? [] : links(child))
}

function delayPullRequest(rail: Rail) {
  const release = Promise.withResolvers<void>()
  const run = rail.api.process.run
  rail.api.process.run = async (args, options) => {
    const result = await run(args, options)
    if (args[0] === "gh") {
      await release.promise
    }
    return result
  }
  return release.resolve
}

async function open(rail: Rail): Promise<void> {
  await rail.fire("command.run", {})
  await setImmediate()
}

test("PR が遅くてもローカル差分は先に描画し、数値とリンクは後から別に出す", async () => {
  const rail = harness()
  rail.api.sessionState.gh = { ...rail.api.sessionState.gh, exitCode: 0, stdout: JSON.stringify(pr), stderr: "" }
  const release = delayPullRequest(rail)
  await open(rail)

  assert.equal(rail.api.ghCalls.length, 1)
  assert.equal(rail.api.ghCalls[0]?.cwd, ROOT)
  assert.ok((await rail.render("dock")).includes("+2 / −1"))
  assert.deepEqual(links(await rail.renderTree("dock")), [])
  release()
  await setImmediate()

  const dock = await rail.render("dock")
  assert.ok(dock.includes("+2 / −1"))
  assert.ok(dock.includes("PR差分 +301 / −4"))
  assert.ok(dock.includes("CI 成功"))
  assert.deepEqual(links(await rail.renderTree("dock")), [URL])
  const inline = await rail.render("inline")
  assert.ok(inline.includes("変更  +2 / −1 · 未追跡 1件"))
  assert.ok(inline.includes("PR #7"))
  assert.ok(inline.includes("· +301 / −4 · CI 成功"))
  assert.deepEqual(links(await rail.renderTree("inline")), [URL])
  assert.equal(rail.api.ghCalls.length, 1)
})

test("PR がない場合と GitHub CLI で取得できない場合を区別する", async () => {
  const rail = harness()
  await open(rail)
  assert.ok((await rail.render("dock")).includes("このブランチにPRはありません"))
  rail.api.sessionState.gh = { ...rail.api.sessionState.gh, exitCode: 4, stderr: "authentication required" }
  await rail.fire("turn.complete", {})
  await setImmediate()

  const lines = await rail.render("dock")
  assert.ok(lines.includes("PR を取得できません"))
  assert.ok(lines.includes("+2 / −1"))
  assert.ok(!lines.includes("このブランチにPRはありません"))
  assert.deepEqual(links(await rail.renderTree("dock")), [])
})

test("右ペインとインラインでローカルと PR の増減を同じ色にし、CI 成功を区別する", async () => {
  const rail = harness()
  rail.api.sessionState.gh = { ...rail.api.sessionState.gh, exitCode: 0, stdout: JSON.stringify(pr), stderr: "" }
  await open(rail)
  for (const placement of ["dock", "inline"] as const) {
    const texts = textNodes(await rail.renderTree(placement))
    for (const [label, backgroundColor] of [["+2", "diffAdded"], ["−1", "diffRemoved"], ["+301", "diffAdded"], ["−4", "diffRemoved"]]) {
      assert.equal(texts.find(({ children }) => children?.[0] === label)?.backgroundColor, backgroundColor)
    }
    assert.equal(texts.find(({ children }) => children?.[0] === "CI 成功")?.color, "success")
  }
})

test("右ペインとインラインは URL を表示せず、PR 番号だけをリンクにする", async () => {
  const rail = harness()
  rail.api.sessionState.gh = { ...rail.api.sessionState.gh, exitCode: 0, stdout: JSON.stringify(pr), stderr: "" }
  await open(rail)

  for (const placement of ["dock", "inline"] as const) {
    const tree = await rail.renderTree(placement)
    const [link, ...others] = nodes(tree).filter(({ type }) => type === "Link")
    assert.ok(link)
    assert.deepEqual(others, [])
    assert.equal(link.href, URL)
    assert.equal(link.children?.length, 1)
    const [label] = textNodes(link)
    assert.deepEqual(label?.children, ["PR #7"])
    assert.equal(label?.underline, true)
    const oneLine = nodes(tree).find(({ height, overflow }) => height === 1 && overflow === "hidden")
    assert.ok(oneLine)
    assert.equal(oneLine.width, "PR #7".length)
    assert.ok(nodes(oneLine).includes(link))
    assert.ok(!(await rail.render(placement)).some((line) => line.includes(URL)))
  }

  const tree = await rail.renderTree("dock")
  const changes = nodes(tree).find((node) => node.borderStyle === "round" && textNodes(node)[0]?.children?.[0] === "変更")
  assert.ok(changes)
  assert.equal(nodes(changes).filter(({ borderStyle }) => borderStyle).length, 1)
  assert.ok(textNodes(changes).some(({ children }) => children?.[0] === "─".repeat(36)))
  assert.deepEqual(links(changes), [URL])
})

test("PR の取得中にブランチを切り替えたら古いカードは表示しない", async () => {
  const rail = harness()
  rail.api.sessionState.gh = { ...rail.api.sessionState.gh, exitCode: 0, stdout: JSON.stringify(pr), stderr: "" }
  const release = delayPullRequest(rail)
  await open(rail)
  rail.api.sessionState.branch = "feature/another"
  release()
  await setImmediate()
  assert.deepEqual(links(await rail.renderTree("dock")), [])
})

test("差分ボタンは /diff を呼び、起動できないときは手動実行を案内する", async () => {
  const rail = harness()
  await open(rail)
  await (await rail.buttonPress(DIFF))()
  assert.deepEqual(rail.api.commandRuns, [{ command: "diff" }])
  assert.deepEqual(rail.api.toasts, [])

  rail.api.command.run = async () => { throw new Error("not supported") }
  await (await rail.buttonPress(DIFF, "inline"))()
  assert.deepEqual(rail.api.toasts, ["差分を直接開けません。プロンプトで /diff を実行してください。"])
})

test("幅が狭いときは PR 差分と CI を縦に積み、2,048 文字を超える URL にはリンクを付けない", async () => {
  const rail = harness()
  rail.api.sessionState.gh = { ...rail.api.sessionState.gh, exitCode: 0, stdout: JSON.stringify(pr), stderr: "" }
  await open(rail)

  const wide = await rail.renderTree("dock", 42)
  const wideRow = nodes(wide).find((node) =>
    node.flexDirection === "row"
    && textNodes(node).some(({ children }) => children?.[0] === "PR差分 ")
    && textNodes(node).some(({ children }) => children?.[0] === "CI 成功"),
  )
  assert.ok(wideRow)
  assert.ok(wideRow.children?.some((child) => typeof child !== "string" && child.minWidth === 0 && child.flexShrink === 1))
  assert.ok(wideRow.children?.some((child) => typeof child !== "string" && child.flexShrink === 0 && textNodes(child).some(({ children }) => children?.[0] === "CI 成功")))

  const narrow = await rail.renderTree("dock", 36)
  assert.ok(!nodes(narrow).some((node) =>
    node.flexDirection === "row"
    && textNodes(node).some(({ children }) => children?.[0] === "PR差分 ")
    && textNodes(node).some(({ children }) => children?.[0] === "CI 成功"),
  ))

  rail.api.sessionState.gh = {
    ...rail.api.sessionState.gh,
    exitCode: 0,
    stdout: JSON.stringify({ ...pr, url: `https://github.com/owner/${"a".repeat(2050)}/pull/7` }),
    stderr: "",
  }
  await rail.fire("turn.complete", {})
  await setImmediate()
  const noLink = await rail.renderTree("dock")
  assert.deepEqual(links(noLink), [])
  assert.ok((await rail.render("dock")).includes("PR #7"))
  assert.equal(textNodes(noLink).find(({ children }) => children?.[0] === "PR #7")?.underline, false)
})
