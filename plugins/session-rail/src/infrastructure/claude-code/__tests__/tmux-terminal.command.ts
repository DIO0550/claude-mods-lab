import assert from "node:assert/strict"
import test from "node:test"
import { createTmuxTerminal } from "../tmux-terminal.ts"

const SOCKET = "/tmp/rail,session/socket"
const PANE = "%73"
const PREVIEW = "%74"
const FORMAT = "#{pid} #{window_id} #{pane_id} #{pane_width} #{window_zoomed_flag} #{pane_left} #{pane_top}"
const values = { TMUX: `${SOCKET},5391,0`, TMUX_PANE: PANE }
const result = { stdout: `${PANE}\n`, stderr: "", exitCode: 0, isStdoutTruncated: false, isStderrTruncated: false }
const pane = { owner: { socket: SOCKET, serverPid: "5391", id: PANE }, id: PREVIEW }
const preview = { ...result, stdout: "5391 @4 %74 30 0 0 0\n" }
const request = { cwd: "/project", text: "変更なし", previous: null, isCurrent: async () => true }

function fixture(env: Record<string, string | undefined>, ...responses: typeof result[]) {
  const calls: { args: readonly string[]; cwd?: string; timeoutMs?: number; stdin?: string }[] = []
  const terminal = createTmuxTerminal({
    env: { get: async (name) => env[name] },
    process: {
      async run(args, options) {
        const { cwd, timeoutMs, stdin } = options ?? {}
        const response = responses[calls.length] ?? result
        calls.push({ args, cwd, timeoutMs, ...(stdin !== undefined ? { stdin } : {}) })
        return response
      },
    },
  })
  return { terminal, calls }
}

test("起動元のソケットとペイン ID を指定して、分割せずに確認する", async () => {
  const { terminal, calls } = fixture(values)
  assert.equal(await terminal.available(), true)
  assert.deepEqual(calls, [{
    args: ["tmux", "-S", SOCKET, "display-message", "-p", "-t", PANE, "#{pane_id}"],
    cwd: undefined,
    timeoutMs: 2500,
  }])
})

test("tmux の外や無効なペイン ID では、既定のサーバーに接続しない", async () => {
  for (const env of [{}, { TMUX: values.TMUX }, { ...values, TMUX_PANE: "0" }, { ...values, TMUX: "default,5391,0" }]) {
    const { terminal, calls } = fixture(env)
    assert.equal(await terminal.available(), false)
    assert.equal(await terminal.open("/project"), false)
    assert.deepEqual(calls, [])
  }
})

test("同じペインを確認できなければ利用可能とみなさない", async () => {
  for (const response of [{ ...result, exitCode: 1 }, { ...result, stdout: "%8\n" }, { ...result, isStdoutTruncated: true }]) {
    const { terminal } = fixture(values, response)
    assert.equal(await terminal.available(), false)
  }
})

test("空白、ハッシュ、セミコロンを含む作業先を一つの引数として渡す", async () => {
  const { terminal, calls } = fixture(values)
  const cwd = "/worktree/下書き #[notes] #2;"
  assert.equal(await terminal.open(cwd), true)
  assert.deepEqual(calls, [{
    args: ["tmux", "-S", SOCKET, "split-window", "-v", "-d", "-t", PANE, "-c", "/worktree/下書き #[notes] ##2;/."],
    cwd,
    timeoutMs: 2500,
  }])
})

test("幅がちょうど足りるとき、元のペインを選んだまま左の空ペインにテキストを渡す", async () => {
  const { terminal, calls } = fixture(values, { ...result, stdout: "5391 @4 %73 141 0 0 0\n" }, { ...result, stdout: "%74\n" })
  const cwd = "/worktree/変更 #1;"
  const text = "変更ファイル\r\n?? 変更.txt"

  assert.deepEqual(await terminal.openLeftSnapshot({ ...request, cwd, text }), { kind: "shown", pane })
  assert.deepEqual(calls, [{
    args: ["tmux", "-S", SOCKET, "display-message", "-p", "-t", PANE, FORMAT],
    cwd: undefined,
    timeoutMs: 2500,
  }, {
    args: ["tmux", "-S", SOCKET, "split-window", "-h", "-b", "-d", "-I", "-P", "-F", "#{pane_id}", "-l", "30", "-t", PANE],
    cwd,
    stdin: text,
    timeoutMs: 2500,
  }])
})

test("幅不足・ズーム中・別ペインの応答では分割しない", async () => {
  for (const [stdout, expected] of [
    ["5391 @4 %73 140 0 0 0\n", "too-narrow"],
    ["5391 @4 %73 170 1 0 0\n", "zoomed"],
    ["5391 @4 %8 170 0 0 0\n", "unavailable"],
    ["5391 @4 %73 0 0 0 0\n", "unavailable"],
    ["5391 @4 %73 170\n", "unavailable"],
    ["9999 @4 %73 170 0 0 0\n", "unavailable"],
  ] as const) {
    const { terminal, calls } = fixture(values, { ...result, stdout })
    assert.equal((await terminal.openLeftSnapshot(request)).kind, expected)
    assert.equal(calls.length, 1)
  }
})

test("分割直前に作業先が無効になった場合は何も開かない", async () => {
  const { terminal, calls } = fixture(values, { ...result, stdout: "5391 @4 %73 158 0 0 0\n" })
  assert.equal((await terminal.openLeftSnapshot({ ...request, isCurrent: async () => false })).kind, "cancelled")
  assert.equal(calls.length, 1)
})

test("分割後の幅が 110 列でも、自分で開いた左の空ペインだけを更新できる", async () => {
  const { terminal, calls } = fixture(values, { ...result, stdout: "5391 @4 %73 110 0 31 0\n" }, preview)
  assert.deepEqual(await terminal.openLeftSnapshot({ ...request, previous: pane }), { kind: "shown", pane })
  assert.deepEqual(calls.map(({ args }) => args.slice(3)), [
    ["display-message", "-p", "-t", PANE, FORMAT],
    ["display-message", "-p", "-t", PREVIEW, FORMAT],
    ["display-message", "-I", "-t", PREVIEW],
  ])
  assert.equal(calls[2]?.stdin, "\x1b[2J\x1b[H変更なし")
})

test("左ペインが閉じられた場合は、幅を再確認してから開き直す", async () => {
  const { terminal, calls } = fixture(values,
    { ...result, stdout: "5391 @4 %73 141 0 0 0\n" },
    { ...result, stdout: "", exitCode: 1 },
    { ...result, stdout: "%75\n" },
  )
  assert.deepEqual(await terminal.openLeftSnapshot({ ...request, previous: pane }), { kind: "shown", pane: { ...pane, id: "%75" } })
  assert.ok(calls[2]?.args.includes("split-window"))
})

test("所有者が違うか、別のウィンドウや位置に移ったペインには書き込まない", async () => {
  const origin = { ...result, stdout: "5391 @4 %73 110 0 31 0\n" }
  const { terminal, calls } = fixture(values, origin)
  const previousServer = { ...pane, owner: { ...pane.owner, serverPid: "1110" } }
  assert.equal((await terminal.openLeftSnapshot({ ...request, previous: previousServer })).kind, "too-narrow")
  assert.equal(calls.length, 1)
  for (const stdout of ["5391 @5 %74 30 0 0 0\n", "5391 @4 %74 30 0 142 0\n", "5391 @4 %73 30 0 0 0\n"]) {
    const { terminal, calls } = fixture(values, origin, { ...result, stdout })
    assert.equal((await terminal.openLeftSnapshot({ ...request, previous: pane })).kind, "too-narrow")
    assert.equal(calls.length, 2)
  }
})

test("更新の直前に一覧が古くなった場合は書き込まず、空ペインでない場合も代替分割しない", async () => {
  const origin = { ...result, stdout: "5391 @4 %73 160 0 31 0\n" }
  const skipped = fixture(values, origin, preview)
  assert.equal((await skipped.terminal.openLeftSnapshot({ ...request, previous: pane, isCurrent: async () => false })).kind, "cancelled")
  assert.equal(skipped.calls.length, 2)
  const refused = fixture(values, origin, preview, { ...result, exitCode: 1 })
  assert.equal((await refused.terminal.openLeftSnapshot({ ...request, previous: pane })).kind, "unavailable")
  assert.equal(refused.calls.length, 3)
  assert.ok(refused.calls.every(({ args }) => !args.includes("split-window")))
})
