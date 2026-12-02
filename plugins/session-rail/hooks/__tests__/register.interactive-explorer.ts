import assert from "node:assert/strict"
import test from "node:test"
import type { FsBytes } from "claude-code"
import { VIEWER_CHOICE, VIEWER_FRAME, type ViewerFrame } from "../../src/infrastructure/claude-code/left-viewer.ts"
import { entry, withFiles } from "./support/file-harness.ts"
import { CWD, ROOT } from "./support/rail-harness.ts"
import { agent } from "./support/subagent.ts"
import { response, withTmux } from "./support/tmux.ts"

const EXPLORER = "session-rail-left-explorer"
const ROOT_SNAPSHOT = "session-rail-left-folder-"
const FILES = "session-rail-tab-files"
const OVERVIEW = "session-rail-tab-overview"

function fixture() {
  const rail = withFiles(withTmux())
  const frames: ViewerFrame[] = []
  const viewer = { pick: "", live: true, window: "@7", allowed: true }
  let onTick: (() => Promise<void>) | undefined
  let sequence = 0
  Object.assign(rail.api, { clock: { every: async (_ms: number, fn: () => Promise<void>) => { onTick = fn } } })
  Object.assign(rail.api.process, { hookEnv: async () => ({ CLAUDE_PLUGIN_ROOT: "/plugins/Session Rail" }) })
  const run = rail.api.process.run
  rail.api.process.run = async (args, options) => {
    if (args[0] === "node") {
      assert.deepEqual(args.slice(1), ["/plugins/Session Rail/src/infrastructure/tmux-explorer/explorer.mjs", "--probe"])
      return response("/tools/node/bin/node\n", viewer.allowed ? 0 : 1)
    }
    if (args[3] === "split-window" && args.includes("--")) {
      rail.tmux.push({ args, stdin: options.stdin })
      rail.preview.open = true
      return response("%43\n")
    }
    if (args[3] === "respawn-pane") {
      rail.tmux.push({ args, stdin: options.stdin })
      return response("")
    }
    if (args[3] === "set-option" && args[7] === VIEWER_FRAME) {
      rail.tmux.push({ args, stdin: options.stdin })
      frames.push(JSON.parse(args[8]))
      return response("")
    }
    if (args[3] === "display-message" && args.at(-1)?.includes(VIEWER_CHOICE)) {
      const dead = viewer.live ? 0 : 1
      return response(`5391 ${viewer.window} %43 ${dead}|${viewer.pick}\n`)
    }
    return run(args, options)
  }
  async function tick() {
    assert.ok(onTick)
    await onTick()
  }
  function lastFrame() {
    const frame = frames.at(-1)
    assert.ok(frame)
    return frame
  }
  return {
    ...rail, frames, viewer, lastFrame, tick,
    async start() {
      await rail.fire("session.start", { isInteractive: true, surface: "terminal" })
      await rail.open()
    },
    async choose(label: string) {
      const frame = lastFrame()
      const row = frame.lines.indexOf(label)
      assert.ok(frame.selectable.includes(row), label)
      viewer.pick = `${frame.revision}:${row}:${++sequence}`
      await tick()
    },
  }
}

test("左でフォルダを移動し、ファイルを選ぶと右に本文が現れる", async () => {
  const rail = fixture()
  await rail.start()
  await rail.press(EXPLORER)
  const initial = rail.lastFrame()
  assert.ok(initial.lines.includes("フォルダ ./"))
  assert.ok(initial.lines.includes("linked-dir (リンク)"))
  assert.ok(!initial.selectable.includes(initial.lines.indexOf("linked-dir (リンク)")))
  assert.ok(!initial.lines.includes(".git"))
  const split = rail.tmux.find(({ args }) => args[3] === "split-window")
  assert.deepEqual(split?.args.slice(-3), ["--", "/tools/node/bin/node", "/plugins/Session Rail/src/infrastructure/tmux-explorer/explorer.mjs"])
  assert.equal(split?.stdin, undefined)
  assert.ok(split?.args.includes("-d"))

  await rail.choose("src/")
  assert.ok(rail.lastFrame().lines.includes("フォルダ ./src/"))
  assert.ok(rail.lastFrame().lines.includes("index.ts"))
  assert.ok((await rail.render("dock")).includes("環境"))
  await rail.choose("index.ts")
  const shown = await rail.render("dock")
  assert.ok(shown.includes("src/index.ts"))
  assert.ok(shown.includes("hello 日本語"))
  assert.deepEqual(rail.reads, [{ path: CWD + "/index.ts", length: 4097 }])
  assert.ok(rail.frames.every(({ lines }) => !lines.join("\n").includes("hello 日本語")))
  assert.deepEqual(rail.api.commandRuns, [])
  assert.deepEqual(rail.api.focusCalls, [])
  assert.deepEqual(rail.api.viewChanges, [])

  await rail.tick() // 同じ choice の反復は読み直さない。
  assert.equal(rail.reads.length, 1)
  await rail.press("session-rail-close-explorer-detail")
  assert.ok((await rail.render("dock")).includes("環境"))
  await rail.choose("../ 上のフォルダ")
  assert.ok(rail.lastFrame().lines.includes("フォルダ ./"))
  assert.equal(rail.tmux.filter(({ args }) => args[3] === "split-window").length, 1)
})

test("左のサブエージェントを選ぶと最新の状態を右に出し、タブに戻れる", async () => {
  const rail = fixture()
  rail.api.sessionState.agents = [agent("one", { name: "検証係" })]
  await rail.start()
  await rail.press(EXPLORER)
  rail.api.sessionState.agents = [agent("one", { name: "検証係", status: "completed", label: "結果を確認済み" })]
  await rail.choose("実行中 検証係")
  const shown = await rail.render("dock")
  assert.ok(shown.includes("▾ 完了 · 検証係"))
  assert.ok(shown.includes("進捗 結果を確認済み"))
  await rail.press(FILES)
  assert.ok(!(await rail.render("dock")).includes("進捗 結果を確認済み"))
  assert.ok((await rail.render("dock")).includes(ROOT))
  assert.deepEqual(rail.api.viewChanges, [])
})

test("古い一覧・未表示行・異なるウィンドウやセッションの選択を無視する", async () => {
  const rail = fixture()
  await rail.start()
  await rail.press(EXPLORER)
  const original = rail.lastFrame()
  const file = original.lines.indexOf("README.md")
  rail.viewer.pick = `${original.revision}:0:1`
  await rail.tick()
  rail.viewer.pick = `999:${file}:2`
  await rail.tick()
  rail.viewer.pick = `${original.revision}:${file}:3`
  rail.viewer.window = "@42"
  await rail.tick()
  assert.deepEqual(rail.reads, [])

  rail.viewer.window = "@7"
  await rail.press(EXPLORER)
  const active = rail.lastFrame()
  rail.viewer.pick = `${active.revision}:${active.lines.indexOf("README.md")}:4`
  rail.api.sessionState.id = "session-b"
  await rail.tick()
  assert.deepEqual(rail.reads, [])
  assert.ok((await rail.render("dock")).includes("環境"))
})

test("空ペインを安全に探索用に切り替え、その後も同じ枠で静的一覧に戻せる", async () => {
  const rail = fixture()
  await rail.start()
  await rail.press(FILES)
  await rail.press(ROOT_SNAPSHOT)
  await rail.press(OVERVIEW)
  await rail.press(EXPLORER)
  const respawn = rail.tmux.find(({ args }) => args[3] === "respawn-pane")
  assert.deepEqual(respawn?.args.slice(4, 8), ["-t", "%43", "--", "/tools/node/bin/node"])
  assert.ok(!respawn?.args.includes("-k"))
  await rail.press(FILES)
  await rail.press(ROOT_SNAPSHOT)
  assert.equal(rail.lastFrame().revision, 0)
  assert.deepEqual(rail.lastFrame().selectable, [])
  assert.equal(rail.tmux.filter(({ args }) => args[3] === "split-window").length, 1)
})

test("補助プログラムがない場合も読み取り専用の探索一覧を開ける", async () => {
  const rail = fixture()
  rail.viewer.allowed = false
  await rail.start()
  await rail.press(EXPLORER)
  assert.deepEqual(rail.frames, [])
  assert.ok(rail.tmux.at(-1)?.args.includes("-I"))
  assert.ok(rail.tmux.at(-1)?.stdin?.includes("フォルダ ./"))
})

test("ファイルをページ送りして先頭以外の項目も選べる", async () => {
  const rail = fixture()
  rail.folders.set(ROOT, Array.from({ length: 7 }, (_, index) => entry(`file-${index + 1}.txt`)))
  await rail.start()
  await rail.press(EXPLORER)
  assert.ok(!rail.lastFrame().lines.includes("file-7.txt"))
  await rail.choose("次の一覧 ›")
  await rail.choose("file-7.txt")
  assert.ok((await rail.render("dock")).includes("file-7.txt"))
})

test("右のタブ切り替えを詳細の遅い応答で上書きしない", async () => {
  const rail = fixture()
  await rail.start()
  await rail.press(EXPLORER)
  const started = Promise.withResolvers<void>()
  const pending = Promise.withResolvers<FsBytes>()
  rail.api.fs.read = () => {
    started.resolve()
    return pending.promise
  }
  const choice = rail.choose("README.md")
  await started.promise
  await rail.press(FILES)
  pending.resolve({ base64: Buffer.from("古いプレビュー").toString("base64") })
  await choice
  const shown = await rail.render("dock")
  assert.ok(shown.includes(ROOT))
  assert.ok(!shown.includes("古いプレビュー"))
})
