import assert from "node:assert/strict"
import test from "node:test"
import { setImmediate } from "node:timers/promises"
import { harness } from "./support/rail-harness.ts"

const OPEN_TERMINAL = "session-rail-open-terminal"
const LABEL = "ターミナルを下に開く (tmux)"
const result = { stdout: "%42\n", stderr: "", exitCode: 0, isStdoutTruncated: false, isStderrTruncated: false }

function inTmux() {
  const rail = harness()
  const calls: { args: readonly string[]; cwd?: string }[] = []
  const run = rail.api.process.run
  const controls = {
    probe: async () => result,
    split: async () => result,
  }
  const environment = new Map([["TMUX", "/tmp/rail/session,5391,0"], ["TMUX_PANE", "%42"]])
  rail.api.env.get = async (name) => environment.get(name)
  rail.api.process.run = async (args, options) => {
    if (args[0] !== "tmux") {
      return run(args, options)
    }
    calls.push({ args, cwd: options.cwd })
    return args.includes("display-message") ? controls.probe() : controls.split()
  }
  return { ...rail, calls, controls, environment }
}

test("検出に成功しても表示するだけで、押したときの作業フォルダで分割する", async () => {
  const rail = inTmux()
  await rail.fire("command.run", {})
  await setImmediate()
  assert.ok((await rail.render("dock")).includes(LABEL))
  assert.ok((await rail.render("inline")).includes(LABEL))
  assert.equal(rail.calls.length, 1)
  const cwd = "/workspace/current worktree/src"
  rail.api.sessionState.cwd = cwd
  await (await rail.buttonPress(OPEN_TERMINAL, "inline"))()

  assert.deepEqual(rail.calls[1], {
    args: ["tmux", "-S", "/tmp/rail/session", "split-window", "-v", "-d", "-t", "%42", "-c", `${cwd}/.`],
    cwd,
  })
  assert.equal(rail.calls.length, 2)
  assert.deepEqual(rail.api.commandRuns, [])
  assert.deepEqual(rail.api.toasts, [])
})

test("tmux が実行できない場合は操作を出さず、概要は表示する", async () => {
  const rail = inTmux()
  rail.controls.probe = async () => { throw new Error("tmux unavailable") }
  await rail.fire("command.run", {})
  await setImmediate()
  const rows = await rail.render("dock")
  assert.ok(rows.includes("● 概要"))
  assert.ok(!rows.includes(LABEL))
  assert.ok(!rail.calls.some(({ args }) => args.includes("split-window")))
})

test("分割に失敗したことを案内し、閉じたペインの操作は実行しない", async () => {
  const rail = inTmux()
  rail.controls.split = async () => ({ ...result, exitCode: 1 })
  await rail.fire("command.run", {})
  await setImmediate()
  const press = await rail.buttonPress(OPEN_TERMINAL)
  await press()
  assert.deepEqual(rail.api.toasts, ["tmux のペインを開けませんでした。"])
  await rail.fire("command.run", {})
  await press()
  assert.equal(rail.calls.length, 2)
  assert.equal(rail.api.toasts.length, 1)
})

test("閉じたあとに返った検出結果を新しいペインに流用しない", async () => {
  const rail = inTmux()
  const pending = Promise.withResolvers<typeof result>()
  rail.controls.probe = () => pending.promise
  await rail.fire("command.run", {})
  await setImmediate()
  assert.equal(rail.calls.length, 1)
  await rail.fire("command.run", {})
  rail.environment.clear()
  await rail.fire("command.run", {})
  pending.resolve(result)
  await setImmediate()

  assert.ok(!(await rail.render("dock")).includes(LABEL))
  assert.equal(rail.calls.length, 1)
})
