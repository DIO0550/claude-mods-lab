import assert from "node:assert/strict"
import test from "node:test"
import { createTmuxTerminal } from "../tmux-terminal.ts"

const SOCKET = "/tmp/rail,session/socket"
const PANE = "%73"
const values = { TMUX: `${SOCKET},5391,0`, TMUX_PANE: PANE }
const result = { stdout: `${PANE}\n`, stderr: "", exitCode: 0, isStdoutTruncated: false, isStderrTruncated: false }

function fixture(env: Record<string, string | undefined>, response = result) {
  const calls: { args: readonly string[]; cwd?: string; timeoutMs?: number }[] = []
  const terminal = createTmuxTerminal({
    env: { get: async (name) => env[name] },
    process: {
      async run(args, options) {
        calls.push({ args, cwd: options?.cwd, timeoutMs: options?.timeoutMs })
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
