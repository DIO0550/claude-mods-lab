import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { setTimeout } from "node:timers/promises"
import { fileURLToPath } from "node:url"
import type { ProcessRunInit } from "claude-code"
import { createTmuxTerminal } from "../tmux-terminal.ts"

test("実 tmux で左の表示・更新・幅・フォーカス維持を確認する", {
  skip: process.env.SESSION_RAIL_TMUX_SMOKE !== "1",
}, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "rail-tmux-"))
  const socket = join(directory, "s")
  const env = { ...process.env }
  delete env.TMUX
  delete env.TMUX_PANE

  function run(argv: readonly string[], options?: ProcessRunInit) {
    const [program, ...args] = argv
    assert.ok(program)
    const result = spawnSync(program, args, {
      cwd: options?.cwd ?? directory,
      env: { ...env, ...options?.env },
      input: options?.stdin,
      timeout: options?.timeoutMs ?? 2500,
      encoding: "utf8",
    })
    if (result.error) {
      throw result.error
    }
    return { exitCode: result.status ?? 1, stdout: result.stdout, stderr: result.stderr, isStdoutTruncated: false, isStderrTruncated: false }
  }
  function tmux(...args: string[]) {
    const result = run(["tmux", "-S", socket, ...args])
    assert.equal(result.exitCode, 0, result.stderr)
    return result.stdout.trim()
  }

  t.after(() => {
    try {
      run(["tmux", "-S", socket, "kill-server"])
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
  tmux("-f", "/dev/null", "new-session", "-d", "-s", "rail", "-x", "141", "-y", "24", "/bin/sh", "-c", "exec sleep 30")
  const origin = tmux("display-message", "-p", "-t", "rail", "#{pane_id}")
  const pid = tmux("display-message", "-p", "-t", origin, "#{pid}")
  const terminal = createTmuxTerminal({
    env: { get: async (name) => name === "TMUX" ? `${socket},${pid},0` : origin },
    process: { run: async (argv, options) => run(argv, options) },
  })
  assert.equal(await terminal.available(), true)
  const request = { cwd: directory, text: "Session Rail\r\n M src/main.ts", previous: null, isCurrent: async () => true }
  const result = await terminal.openLeftSnapshot(request)
  assert.ok(result.kind === "shown")

  const panes = tmux("list-panes", "-t", "rail", "-F", "#{pane_id} #{pane_left} #{pane_width} #{pane_active}").split("\n")
  assert.equal(panes.length, 2)
  assert.ok(panes.includes(`${origin} 31 110 1`))
  const left = panes.find((pane) => pane.endsWith(" 0 30 0"))
  assert.ok(left)
  const leftId = left.split(" ")[0]
  assert.ok(leftId)
  assert.equal(result.pane.id, leftId)
  assert.match(tmux("capture-pane", "-p", "-t", leftId), /^Session Rail\n M src\/main\.ts$/)

  const refreshed = await terminal.openLeftSnapshot({ ...request, text: "Explorer", previous: result.pane })
  assert.deepEqual(refreshed, result)
  assert.equal(tmux("capture-pane", "-p", "-t", leftId), "Explorer")
  assert.deepEqual(tmux("list-panes", "-t", "rail", "-F", "#{pane_id} #{pane_left} #{pane_width} #{pane_active}").split("\n"), panes)

  tmux("kill-pane", "-t", leftId)
  const reopened = await terminal.openLeftSnapshot({ ...request, previous: result.pane })
  assert.ok(reopened.kind === "shown")
  assert.notEqual(reopened.pane.id, leftId)

  const script = fileURLToPath(new URL("../../tmux-explorer/explorer.mjs", import.meta.url))
  const interactive = await terminal.openLeftSnapshot({
    ...request, previous: reopened.pane,
    interactive: {
      program: [process.execPath, script],
      frame: { revision: 9, lines: ["Explorer", "src/", "README.md"], selectable: [1, 2] },
    },
  })
  assert.ok(interactive.kind === "shown")
  assert.equal(interactive.pane.id, reopened.pane.id)
  const viewer = interactive.pane.id
  async function until<T>(read: () => Promise<T | undefined>): Promise<T> {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const value = await read()
      if (value !== undefined) {
        return value
      }
      await setTimeout(50)
    }
    return assert.fail("左の補助プログラムが準備できませんでした")
  }
  await until(async () => tmux("capture-pane", "-p", "-t", viewer).includes("> src/") ? true : undefined)
  tmux("send-keys", "-t", viewer, "Down", "Enter")
  const selected = await until(async () => (await terminal.readViewerChoice(interactive.pane))?.choice ?? undefined)
  assert.deepEqual(selected, { revision: 9, row: 2, sequence: 1 })
  assert.equal(tmux("display-message", "-p", "-t", "rail", "#{pane_id}"), origin)
})
