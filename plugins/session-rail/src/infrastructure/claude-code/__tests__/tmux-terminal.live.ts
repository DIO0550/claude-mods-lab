import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test, { type TestContext } from "node:test"
import { setTimeout } from "node:timers/promises"
import { fileURLToPath } from "node:url"
import type { ProcessRunInit } from "claude-code"
import { createTmuxTerminal } from "../tmux-terminal.ts"

const options = { skip: process.env.SESSION_RAIL_TMUX_SMOKE !== "1" }
const script = fileURLToPath(new URL("../../tmux-explorer/explorer.mjs", import.meta.url))

function fixture(t: TestContext, columns: number) {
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
    assert.equal(result.exitCode, 0, `tmux ${args[0]}: ${result.stderr.trim()}`)
    return result.stdout.trim()
  }

  t.after(() => {
    try {
      run(["tmux", "-S", socket, "kill-server"])
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
  tmux("-f", "/dev/null", "new-session", "-d", "-s", "rail", "-x", String(columns), "-y", "24", "/bin/sh", "-c", "exec sleep 60")
  const origin = tmux("display-message", "-p", "-t", "rail", "#{pane_id}")
  const pid = tmux("display-message", "-p", "-t", origin, "#{pid}")
  const terminal = createTmuxTerminal({
    env: { get: async (name) => name === "TMUX" ? `${socket},${pid},0` : origin },
    process: { run: async (argv, options) => run(argv, options) },
  })
  return {
    origin,
    tmux,
    terminal,
    request: { cwd: directory, previous: null, isCurrent: async () => true },
    panes: () => tmux("list-panes", "-t", "rail", "-F", "#{pane_id} #{pane_left} #{pane_width} #{pane_active}").split("\n"),
  }
}

async function waitFor<T>(description: string, read: () => T | undefined | Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + 5_000
  while (Date.now() < deadline) {
    const value = await read()
    if (value !== undefined) {
      return value
    }
    await setTimeout(50)
  }
  return assert.fail(description)
}

test("実 tmux で 140 列のときは左を開かない", options, async (t) => {
  const { origin, panes, request, terminal } = fixture(t, 140)
  const result = await terminal.openLeftSnapshot({ ...request, text: "Explorer" })
  assert.deepEqual(result, { kind: "too-narrow" })
  assert.deepEqual(panes(), [`${origin} 0 140 1`])
})

test("実 tmux で 141 列のときに開き、同じ左ペインに表示を更新できる", options, async (t) => {
  const { origin, panes, request, terminal, tmux } = fixture(t, 141)
  assert.equal(await terminal.available(), true)
  const text = "Session Rail\r\n M src/main.ts"
  const result = await terminal.openLeftSnapshot({ ...request, text })
  assert.ok(result.kind === "shown", result.kind)

  const leftId = result.pane.id
  const initial = panes()
  assert.deepEqual(new Set(initial), new Set([`${origin} 31 110 1`, `${leftId} 0 30 0`]))
  assert.match(tmux("capture-pane", "-p", "-t", leftId), /^Session Rail\n M src\/main\.ts$/)

  const refreshed = await terminal.openLeftSnapshot({ ...request, text: "Explorer", previous: result.pane })
  assert.deepEqual(refreshed, result)
  assert.equal(tmux("capture-pane", "-p", "-t", leftId), "Explorer")
  assert.deepEqual(panes(), initial)

  tmux("kill-pane", "-t", leftId)
  const reopened = await terminal.openLeftSnapshot({ ...request, text, previous: result.pane })
  assert.ok(reopened.kind === "shown", reopened.kind)
  assert.notEqual(reopened.pane.id, leftId)
  assert.ok(panes().includes(`${origin} 31 110 1`))
})

test("実 tmux で探索を直接開き、選択・更新・終了ができる", options, async (t) => {
  const { origin, panes, request, terminal, tmux } = fixture(t, 141)
  const frame = { revision: 9, lines: ["Explorer", "src/", "README.md"], selectable: [1, 2] }
  const interactive = await terminal.openLeftSnapshot({
    ...request, text: "", interactive: { program: [process.execPath, script], frame },
  })
  assert.ok(interactive.kind === "shown", interactive.kind)
  const viewer = interactive.pane.id
  const screen = () => tmux("capture-pane", "-p", "-t", viewer)
  await waitFor("探索の最初の行が表示されなかった", () => screen().includes("> src/") ? true : undefined)
  tmux("send-keys", "-t", viewer, "Down", "Enter")
  const selected = await waitFor("矢印キーと Enter の選択が届かなかった", async () => (await terminal.readViewerChoice(interactive.pane))?.choice ?? undefined)
  assert.deepEqual(selected, { revision: 9, row: 2, sequence: 1 })

  const updated = { revision: 10, lines: ["Explorer", "../", "index.ts"], selectable: [1, 2] }
  assert.equal(await terminal.updateViewer(interactive.pane, updated, request.isCurrent), true)
  await waitFor("更新した一覧が表示されなかった", () => screen().includes("> ../") ? true : undefined)
  assert.doesNotMatch(screen(), /README\.md/)
  tmux("send-keys", "-t", viewer, "Enter")
  const second = await waitFor("更新後の一覧の選択が届かなかった", async () => {
    const choice = (await terminal.readViewerChoice(interactive.pane))?.choice
    return choice?.revision === 10 ? choice : undefined
  })
  assert.deepEqual(second, { revision: 10, row: 1, sequence: 2 })
  assert.ok(panes().includes(`${origin} 31 110 1`))

  tmux("send-keys", "-t", viewer, "C-q")
  await setTimeout(100)
  assert.equal(panes().length, 2)

  tmux("send-keys", "-t", viewer, "q")
  await waitFor("q で左ペインが閉じなかった", () => panes().length === 1 ? true : undefined)
  assert.deepEqual(panes(), [`${origin} 0 141 1`])
})

test("実 tmux で空ペインを探索用に切り替え、別の一覧も同じ枠に出せる", options, async (t) => {
  const { origin, panes, request, terminal, tmux } = fixture(t, 141)
  const initial = await terminal.openLeftSnapshot({ ...request, text: "Snapshot" })
  assert.ok(initial.kind === "shown", initial.kind)
  const interactive = await terminal.openLeftSnapshot({
    ...request, text: "", previous: initial.pane,
    interactive: {
      program: [process.execPath, script],
      frame: { revision: 11, lines: ["Explorer", "src/"], selectable: [1] },
    },
  })
  assert.ok(interactive.kind === "shown", interactive.kind)
  const viewer = initial.pane.id
  assert.equal(interactive.pane.id, viewer)
  const screen = () => tmux("capture-pane", "-p", "-t", viewer)
  await waitFor("同じペインに探索が表示されなかった", () => screen().includes("> src/") ? true : undefined)
  const latest = await terminal.openLeftSnapshot({ ...request, text: "Changed files", previous: interactive.pane })
  assert.deepEqual(latest, interactive)
  await waitFor("同じペインに別の一覧が表示されなかった", () => screen().includes("Changed files") ? true : undefined)
  assert.doesNotMatch(screen(), /> src\//)
  assert.deepEqual(new Set(panes()), new Set([`${origin} 31 110 1`, `${viewer} 0 30 0`]))
})

test("実 tmux で検索・選択・更新・相対パスコピーを続けて操作できる", options, async (t) => {
  const { origin, panes, request, terminal, tmux } = fixture(t, 141)
  const frame = { revision: 20, lines: ["Explorer", "src/", "README.md"], selectable: [1, 2], anchors: [1, 2] }
  const interactive = await terminal.openLeftSnapshot({
    ...request, text: "", interactive: { program: [process.execPath, script], frame },
  })
  assert.ok(interactive.kind === "shown", interactive.kind)
  const { pane } = interactive
  const screen = () => tmux("capture-pane", "-p", "-t", pane.id)
  const read = async () => (await terminal.readViewerChoice(pane))?.choice ?? undefined
  await waitFor("探索が表示されなかった", () => screen().includes("> src/") ? true : undefined)
  tmux("send-keys", "-l", "-t", pane.id, "/src/query.ts")
  tmux("send-keys", "-t", pane.id, "Enter")
  await waitFor("q と y を含む検索語が届かなかった", async () => {
    const choice = await read()
    return choice?.kind === "search" && choice.query === "src/query.ts" ? choice : undefined
  })
  const results = { revision: 21, lines: ["Search", "src/query.ts"], selectable: [1], anchors: [3], query: "src/query.ts" }
  assert.equal(await terminal.updateViewer(pane, results, request.isCurrent), true)
  const open = await waitFor("検索結果を待った Enter が右への選択にならなかった", async () => {
    const choice = await read()
    return choice?.revision === 21 && choice.kind === undefined ? choice : undefined
  })
  assert.equal(open.row, 1)

  tmux("send-keys", "-t", pane.id, "r")
  const refresh = await waitFor("r が届かなかった", async () => {
    const choice = await read()
    return choice?.kind === "refresh" ? choice : undefined
  })
  assert.equal(refresh.row, 1)
  const refreshed = { ...results, revision: 22, lines: ["Search", "other/query.ts", "src/query.ts"], selectable: [1, 2], anchors: [4, 3] }
  assert.equal(await terminal.updateViewer(pane, refreshed, request.isCurrent), true)
  await waitFor("更新後に選択を維持できなかった", () => screen().includes("> src/query.ts") && screen().includes("other/query.ts") ? true : undefined)
  tmux("send-keys", "-t", pane.id, "y")
  const copy = await waitFor("y が届かなかった", async () => {
    const choice = await read()
    return choice?.kind === "copy" ? choice : undefined
  })
  assert.equal(copy.row, 2)
  assert.equal(await terminal.copyViewerPath(pane, "src/query name; #.ts", request.isCurrent), true)
  assert.equal(tmux("show-buffer"), "src/query name; #.ts")
  assert.equal(await terminal.copyViewerPath(pane, "line\nbreak", request.isCurrent), false)
  tmux("send-keys", "-t", pane.id, "Escape")
  await waitFor("Esc が届かなかった", async () => {
    const choice = await read()
    return choice?.kind === "browse" ? choice : undefined
  })
  assert.ok(panes().includes(`${origin} 31 110 1`))
})
