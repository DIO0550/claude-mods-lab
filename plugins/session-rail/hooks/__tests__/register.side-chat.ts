import assert from "node:assert/strict"
import test from "node:test"
import { setImmediate } from "node:timers/promises"
import type { CommandRunResult } from "claude-code"
import { harness, PANE_ID, textNodes } from "./support/rail-harness.ts"

const OPEN = "session-rail-open-side-chat"
const CANCEL = "session-rail-side-chat-cancel"
const INPUT = "session-rail-side-chat-question"
const LABEL = "サイドチャット (/btw)"

test("概要だけに操作を出し、質問欄を開いてもコマンドを実行しない", async () => {
  const rail = harness()
  assert.ok(!(await rail.render("dock")).includes(LABEL))
  await rail.fire("command.run", {})
  assert.ok((await rail.render("dock")).includes(LABEL))
  assert.ok((await rail.render("inline")).includes(LABEL))
  const open = await rail.buttonPress(OPEN, "inline")
  await (await rail.buttonPress("session-rail-tab-subagents"))()
  assert.ok(!(await rail.render("dock")).includes(LABEL))
  await open()
  assert.deepEqual(rail.api.focusCalls, [])
  await (await rail.buttonPress("session-rail-tab-overview"))()
  await open()

  assert.equal((await rail.input(INPUT, "inline")).value, "")
  assert.equal(textNodes(await rail.renderTree("dock")).find(({ children }) => children?.[0] === LABEL)?.weight, "semibold")
  assert.deepEqual(rail.api.focusCalls, [{ requestId: PANE_ID, key: INPUT }])
  assert.deepEqual(rail.api.commandRuns, [])
})

test("編集中に送信せず、空でない質問を Enter で /btw に一度だけ渡す", async () => {
  const rail = harness()
  await rail.fire("command.run", {})
  await (await rail.buttonPress(OPEN))()
  const input = await rail.input(INPUT)
  input.change("編集中")
  assert.equal((await rail.input(INPUT)).value, "編集中")
  input.submit("　\n")
  assert.deepEqual(rail.api.commandRuns, [])

  const pending = Promise.withResolvers<CommandRunResult>()
  const run = rail.api.command.run
  rail.api.command.run = async (args) => {
    await run(args)
    return pending.promise
  }
  input.submit("　設定の名前は？\n短くお願いします。 ")
  input.submit("重複した送信")
  assert.ok((await rail.render("dock")).includes("サイドチャットを開いています…"))
  assert.deepEqual(rail.api.commandRuns, [{ command: "btw", args: "設定の名前は？\n短くお願いします。" }])
  assert.deepEqual(rail.api.opens.map((pane) => pane.closeOnEscape), [true, undefined])
  pending.resolve({})
  await setImmediate()
  assert.ok(await rail.buttonPress(OPEN))
  assert.deepEqual(rail.api.opens.map((pane) => pane.closeOnEscape), [true, undefined, true])
})

test("送信できないときは質問を残して手動実行を案内する", async () => {
  const rail = harness()
  const run = rail.api.command.run
  rail.api.command.run = async () => { throw new Error("unknown command") }
  await rail.fire("command.run", {})
  await (await rail.buttonPress(OPEN))()
  const input = await rail.input(INPUT)
  input.submit(" 残してほしい質問 ")
  await setImmediate()
  assert.ok((await rail.render("dock")).some((line) => line.includes("本編で /btw 質問 を実行")))
  assert.equal(
    textNodes(await rail.renderTree("dock")).find(({ children }) => typeof children?.[0] === "string" && children[0].includes("本編で /btw 質問 を実行"))?.color,
    "error",
  )
  assert.equal((await rail.input(INPUT)).value, " 残してほしい質問 ")
  rail.api.command.run = run
  const retry = await rail.input(INPUT)
  retry.submit(" 残してほしい質問 ")
  await setImmediate()
  assert.ok(await rail.buttonPress(OPEN))
  assert.deepEqual(rail.api.commandRuns, [{ command: "btw", args: "残してほしい質問" }])
})

test("タブを往復しても下書きを保つ。キャンセルした入力欄は送信できない", async () => {
  const rail = harness()
  await rail.fire("command.run", {})
  await (await rail.buttonPress(OPEN))()
  const input = await rail.input(INPUT)
  input.change("送らない質問")
  await (await rail.buttonPress("session-rail-tab-files"))()
  input.submit("別のタブからの送信")
  await (await rail.buttonPress("session-rail-tab-overview"))()
  assert.equal((await rail.input(INPUT)).value, "送らない質問")
  await (await rail.buttonPress(CANCEL))()
  await (await rail.buttonPress(OPEN))()
  input.submit("キャンセルした入力欄からの送信")
  assert.deepEqual(rail.api.commandRuns, [])
  assert.equal((await rail.input(INPUT)).value, "")
})

test("閉じたペインの送信結果で、新しいペインの質問欄を上書きしない", async () => {
  const rail = harness()
  const pending = Promise.withResolvers<CommandRunResult>()
  rail.api.command.run = () => pending.promise
  await rail.fire("command.run", {})
  await (await rail.buttonPress(OPEN))()
  const input = await rail.input(INPUT)
  input.submit("前のペインの質問")
  await setImmediate()
  await rail.fire("command.run", {})
  await rail.fire("command.run", {})
  await (await rail.buttonPress(OPEN))()
  const fresh = await rail.input(INPUT)
  fresh.change("新しいペインの質問")
  pending.reject(new Error("could not run"))
  await setImmediate()

  assert.equal((await rail.input(INPUT)).value, "新しいペインの質問")
  assert.ok(!(await rail.render("dock")).some((line) => line.includes("送信できません")))
  assert.deepEqual(rail.api.opens.map((pane) => pane.closeOnEscape), [true, undefined, true])
})

test("送信前にペインが閉じたら、その質問を実行しない", async () => {
  const rail = harness()
  await rail.fire("command.run", {})
  const pending = Promise.withResolvers<{ isPlaced: true }>()
  rail.api.ui.open = () => pending.promise
  await (await rail.buttonPress(OPEN))()
  const input = await rail.input(INPUT)
  input.submit("閉じたペインの質問")
  await rail.fire("command.run", {})
  pending.resolve({ isPlaced: true })
  await setImmediate()

  assert.deepEqual(rail.api.commandRuns, [])
})
