import assert from "node:assert/strict"
import test from "node:test"
import { setImmediate } from "node:timers/promises"
import { harness, nodes, textNodes } from "./support/rail-harness.ts"

const BUTTON = "session-rail-left-changes"
const LABEL = "左に変更一覧 (tmux)"
const CURRENT_CWD = "/workspace/current linked worktree/src"
const response = (stdout: string, exitCode = 0) => ({ stdout, stderr: "", exitCode, isStdoutTruncated: false, isStderrTruncated: false })

function withTmux() {
  const rail = harness()
  const changes = [] as string[]
  const tmux = [] as { args: readonly string[]; stdin?: string }[]
  const status = { read: async () => response(" M src/latest.ts\n?? draft.txt\n") }
  const geometry = { read: async () => response("%42 158 0\n") }
  const original = rail.api.process.run
  rail.api.env.get = async (name) => name === "TMUX" ? "/tmp/rail/session,5391,0" : "%42"
  rail.api.process.run = async (args, options) => {
    if (args.includes("--porcelain=v1")) {
      changes.push(options.cwd ?? "")
      return status.read()
    }
    if (args[0] !== "tmux") {
      return original(args, options)
    }
    tmux.push({ args, stdin: options.stdin })
    if (args.includes("split-window")) {
      return response("")
    }
    return args.at(-1) === "#{pane_id}" ? response("%42\n") : geometry.read()
  }
  return { ...rail, changes, tmux, status, geometry }
}

test("右の概要にだけ表示し、押した時点の worktree の一覧を標準入力で渡す", async () => {
  const fallback = harness()
  await fallback.fire("command.run", {})
  await setImmediate()
  assert.ok(!(await fallback.render("dock")).includes(LABEL))

  const rail = withTmux()
  await rail.fire("command.run", {})
  await setImmediate()
  assert.ok((await rail.render("dock")).includes(LABEL))
  assert.ok(!(await rail.render("inline")).includes(LABEL))
  assert.deepEqual(rail.changes, [])
  assert.equal(rail.tmux.length, 1)
  rail.api.sessionState.cwd = CURRENT_CWD
  await (await rail.buttonPress(BUTTON))()

  assert.deepEqual(rail.changes, [CURRENT_CWD])
  assert.deepEqual(rail.tmux.at(-1), {
    args: ["tmux", "-S", "/tmp/rail/session", "split-window", "-h", "-b", "-d", "-I", "-l", "30", "-t", "%42"],
    stdin: "変更ファイル\r\n開いた時点 · 読み取り専用\r\n\r\n M src/latest.ts\r\n?? draft.txt",
  })
  assert.deepEqual(rail.api.commandRuns, [])
  assert.deepEqual(rail.api.toasts, [])
})

test("幅が足りない場合や Git が失敗した場合は分割せずに理由を出す", async () => {
  const rail = withTmux()
  await rail.fire("command.run", {})
  await setImmediate()
  const press = await rail.buttonPress(BUTTON)
  rail.geometry.read = async () => response("%42 140 0\n")
  await press()
  rail.status.read = async () => response("", 1)
  await press()
  assert.ok(rail.api.toasts[0]?.includes("141 列"))
  assert.equal(rail.api.toasts[1], "変更ファイルを取得できません。")
  assert.ok(rail.tmux.every(({ args }) => !args.includes("split-window")))
})

test("左の変更一覧は同じ変更カード内のローカル操作に置き、PR とは区切る", async () => {
  const rail = withTmux()
  const url = "https://github.com/owner/project/pull/7"
  rail.api.sessionState.gh = response(JSON.stringify({
    number: 7, title: "PR title", url, additions: 3, deletions: 1,
    state: "OPEN", isDraft: false, headRefName: "feature/rail", statusCheckRollup: [],
  }))
  await rail.fire("command.run", {})
  await setImmediate()

  const card = nodes(await rail.renderTree("dock")).find((node) =>
    node.borderStyle === "round" && textNodes(node)[0]?.children?.[0] === "変更",
  )
  assert.ok(card)
  const parts = nodes(card)
  const diff = parts.findIndex(({ key }) => key === "session-rail-local-diff")
  const left = parts.findIndex(({ key }) => key === BUTTON)
  const rule = parts.findIndex(({ type, children }) => type === "Text" && children?.[0] === "─".repeat(36))
  const pr = parts.findIndex(({ type, href }) => type === "Link" && href === url)
  assert.ok(diff >= 0 && diff < left && left < rule && rule < pr)
  assert.ok(!nodes(await rail.renderTree("inline")).some(({ key }) => key === BUTTON))
  assert.deepEqual(rail.changes, [])
  assert.equal(rail.tmux.length, 1)
})

test("取得中の連打や作業先の切り替えで新しい左ペインを作らない", async () => {
  const rail = withTmux()
  await rail.fire("command.run", {})
  await setImmediate()
  const press = await rail.buttonPress(BUTTON)
  const pending = Promise.withResolvers<ReturnType<typeof response>>()
  rail.geometry.read = () => pending.promise
  const open = press()
  await setImmediate()
  await press()
  assert.equal(rail.changes.length, 1)
  rail.api.sessionState.cwd = CURRENT_CWD
  pending.resolve(response("%42 158 0\n"))
  await open
  assert.ok(rail.tmux.every(({ args }) => !args.includes("split-window")))
})
