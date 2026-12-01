import assert from "node:assert/strict"
import test from "node:test"
import { createTmuxTerminal } from "../tmux-terminal.ts"

const SOCKET = "/tmp/rail,session/socket"
const PANE = "%73"
const values = { TMUX: `${SOCKET},5391,0`, TMUX_PANE: PANE }
const result = { stdout: `${PANE}\n`, stderr: "", exitCode: 0, isStdoutTruncated: false, isStderrTruncated: false }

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
  const { terminal, calls } = fixture(values, { ...result, stdout: "%73 141 0\n" })
  const cwd = "/worktree/変更 #1;"
  const text = "変更ファイル\r\n?? 変更.txt"

  assert.equal(await terminal.openChangeSnapshot({ cwd, text, isCurrent: async () => true }), "opened")
  assert.deepEqual(calls, [{
    args: ["tmux", "-S", SOCKET, "display-message", "-p", "-t", PANE, "#{pane_id} #{pane_width} #{window_zoomed_flag}"],
    cwd: undefined,
    timeoutMs: 2500,
  }, {
    args: ["tmux", "-S", SOCKET, "split-window", "-h", "-b", "-d", "-I", "-l", "30", "-t", PANE],
    cwd,
    stdin: text,
    timeoutMs: 2500,
  }])
})

test("幅不足・ズーム中・別ペインの応答では分割しない", async () => {
  for (const [stdout, expected] of [
    ["%73 140 0\n", "too-narrow"],
    ["%73 170 1\n", "zoomed"],
    ["%8 170 0\n", "unavailable"],
    ["%73 0 0\n", "unavailable"],
    ["%73 170\n", "unavailable"],
  ] as const) {
    const { terminal, calls } = fixture(values, { ...result, stdout })
    assert.equal(await terminal.openChangeSnapshot({ cwd: "/project", text: "変更なし", isCurrent: async () => true }), expected)
    assert.equal(calls.length, 1)
  }
})

test("分割直前に作業先が無効になった場合は何も開かない", async () => {
  const { terminal, calls } = fixture(values, { ...result, stdout: "%73 158 0\n" })
  assert.equal(await terminal.openChangeSnapshot({ cwd: "/project", text: "変更なし", isCurrent: async () => false }), "cancelled")
  assert.equal(calls.length, 1)
})
