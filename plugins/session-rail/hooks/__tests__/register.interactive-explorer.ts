import assert from "node:assert/strict"
import test from "node:test"
import { setImmediate } from "node:timers/promises"
import type { FsBytes } from "claude-code"
import { VIEWER_CHOICE, VIEWER_FRAME, type ViewerFrame } from "../../src/infrastructure/claude-code/left-viewer.ts"
import { entry, withFiles } from "./support/file-harness.ts"
import { CWD, ROOT, nodes, textNodes } from "./support/rail-harness.ts"
import { agent } from "./support/subagent.ts"
import { response, withTmux } from "./support/tmux.ts"

const EXPLORER = "session-rail-left-explorer"
const CHANGES = "session-rail-left-changes"
const ROOT_SNAPSHOT = "session-rail-left-folder-"
const FILES = "session-rail-tab-files"
const OVERVIEW = "session-rail-tab-overview"

function fixture() {
  const rail = withFiles(withTmux())
  const frames: ViewerFrame[] = []
  const viewer = { pick: "", live: true, window: "@7", allowed: true }
  const repo = { index: "? README.md\0? src/index.ts\0? deep/only.md\0", staged: "", unstaged: "" }
  const readsGit: { args: readonly string[]; cwd?: string }[] = []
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
    if (args[0] === "git" && (args.includes("--stage") || (args.includes("--literal-pathspecs") && args.includes("diff")))) {
      readsGit.push({ args, cwd: options.cwd })
      if (args[2] === "ls-files") {
        return response(repo.index)
      }
      return response(args.includes("--cached") ? repo.staged : repo.unstaged)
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
    if (args[3] === "load-buffer") {
      rail.tmux.push({ args, stdin: options.stdin })
      return response("")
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
    ...rail, frames, viewer, repo, readsGit, lastFrame, tick,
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
    async shortcut(kind: string, label?: string, query?: string) {
      const frame = lastFrame()
      const row = label ? frame.lines.indexOf(label) : undefined
      assert.ok(row === undefined || frame.selectable.includes(row), label)
      viewer.pick = JSON.stringify({ kind, revision: frame.revision, row, query, sequence: ++sequence })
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
  assert.ok(shown.includes("検証係"))
  assert.ok(shown.includes("● 完了"))
  assert.ok(!shown.some((line) => line.includes("▾")))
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

test("検索は開いていない階層も絞り込み、Esc 相当の操作で以前のフォルダと選択に戻る", async () => {
  const rail = fixture()
  await rail.start()
  await rail.press(EXPLORER)
  await rail.choose("src/")
  await rail.shortcut("search", "index.ts", "only")
  assert.equal(rail.lastFrame().query, "only")
  assert.ok(rail.lastFrame().lines.includes("deep/only.md"))
  assert.deepEqual(rail.reads, [])
  await rail.shortcut("search", undefined, "index")
  assert.equal(rail.readsGit.length, 1)
  assert.equal(rail.readsGit[0].cwd, ROOT)
  await rail.choose("src/index.ts")
  assert.ok((await rail.render("dock")).includes("hello 日本語"))
  await rail.shortcut("browse")
  assert.ok(rail.lastFrame().lines.includes("フォルダ ./src/"))
  assert.equal(rail.lastFrame().lines[rail.lastFrame().selected!], "index.ts")
})

test("更新で選択したファイルのページを保ち、検索結果を作り直す", async () => {
  const rail = fixture()
  rail.folders.set(ROOT, Array.from({ length: 6 }, (_, index) => entry(`file-${index + 1}.txt`)))
  await rail.start()
  await rail.press(EXPLORER)
  await rail.choose("次の一覧 ›")
  rail.folders.get(ROOT)?.unshift(entry("000.txt"))
  await rail.shortcut("refresh", "file-6.txt")
  const frame = rail.lastFrame()
  assert.equal(frame.lines[frame.selected!], "file-6.txt")
  assert.equal(rail.tmux.filter(({ args }) => args[3] === "split-window").length, 1)
  await rail.shortcut("search", "file-6.txt", "only")
  rail.repo.index += "? other/only.txt\0"
  await rail.shortcut("refresh", "deep/only.md")
  const refreshed = rail.lastFrame()
  assert.equal(refreshed.query, "only")
  assert.equal(refreshed.lines[refreshed.selected!], "deep/only.md")
  assert.ok(refreshed.lines.includes("other/only.txt"))
  await rail.shortcut("browse")
  assert.ok(rail.lastFrame().lines.includes("file-6.txt"))
})

test("サブエージェントの完了・失敗で左と右の詳細を更新し、フォルダは再取得しない", async () => {
  const rail = fixture()
  rail.api.sessionState.agents = [agent("one", { name: "検証係" })]
  await rail.start()
  await rail.press(EXPLORER)
  await rail.choose("実行中 検証係")
  const before = [...rail.listed]
  const frame = rail.lastFrame()
  rail.api.sessionState.agents = [
    agent("two", { name: "調査係", status: "failed" }),
    agent("one", { name: "検証係", status: "completed" }),
  ]
  await rail.fire("turn.complete", { agentId: "one" })
  await rail.tick()
  const after = rail.lastFrame()
  assert.ok(after.lines.includes("完了 検証係"))
  assert.ok(after.lines.includes("失敗 調査係"))
  assert.equal(after.anchors?.[after.selectable.indexOf(after.lines.indexOf("完了 検証係"))], frame.anchors?.[0])
  assert.deepEqual(rail.listed, before)
  const updated = await rail.render("dock")
  assert.ok(updated.includes("検証係"))
  assert.ok(updated.includes("● 完了"))
  assert.ok(!updated.some((line) => line.includes("▾")))
})

test("相対パスを入力欄に送らず tmux バッファへコピーし、見えていない行や古い世代は拒む", async () => {
  const rail = fixture()
  await rail.start()
  await rail.press(EXPLORER)
  await rail.shortcut("copy", "src/") // フォルダはコピーしない。
  const previous = rail.lastFrame()
  await rail.choose("src/")
  rail.viewer.pick = JSON.stringify({ kind: "copy", revision: previous.revision, sequence: 50, row: previous.lines.indexOf("README.md") })
  await rail.tick()
  await rail.shortcut("copy", "index.ts")
  const copied = rail.tmux.filter(({ args }) => args[3] === "load-buffer")
  assert.equal(copied.length, 1)
  assert.deepEqual(copied[0].args.slice(3), ["load-buffer", "-w", "-"])
  assert.equal(copied[0].stdin, "src/index.ts")
  assert.deepEqual(rail.reads, [])
  assert.deepEqual(rail.api.commandRuns, [])
  assert.deepEqual(rail.api.focusCalls, [])
})

test("変更一覧から削除ファイルの緑・赤の差分を開き、本文と切り替えられる", async () => {
  const rail = fixture()
  const stat = rail.api.fs.stat
  rail.api.fs.stat = async (path, options) => {
    if (path === ROOT + "/deleted.txt") {
      throw new Error("deleted")
    }
    return stat(path, options)
  }
  rail.api.vcs.status = async () => ({ changes: [{ path: "deleted.txt", state: "deleted" }], unpublished: 0 })
  rail.repo.unstaged = "@@ -1 +0,0 @@\n-old line\n"
  rail.repo.staged = "@@ -1 +1 @@\n+staged line\n"
  await rail.start()
  await rail.press(CHANGES)
  assert.deepEqual(rail.readsGit, [])
  await rail.choose("D deleted.txt")
  await setImmediate()
  const lines = await rail.render("dock")
  assert.ok(lines.includes("未ステージ"), lines.join("\n"))
  assert.ok(lines.includes("ステージ済み"))
  const tree = await rail.renderTree("dock")
  const texts = textNodes(tree)
  assert.ok(texts.some(({ backgroundColor, color, children }) => backgroundColor === "diffAdded" && color === "text" && children?.[0] === "+staged line"))
  assert.ok(texts.some(({ backgroundColor, color, children }) => backgroundColor === "diffRemoved" && color === "text" && children?.[0] === "-old line"))
  const diffTab = nodes(tree).find(({ key }) => key === "session-rail-explorer-diff")
  const diffPill = diffTab?.children?.[0]
  assert.ok(diffPill && typeof diffPill !== "string" && diffPill.backgroundColor === "claude" && diffPill.color === "#171717" && diffPill.weight === "semibold")
  assert.ok(diffPill.children?.some((child) => typeof child !== "string" && child.underline === true && child.children?.[0] === "差分"))
  assert.ok(nodes(tree).some((node) => node.marginTop === 1 && textNodes(node).some(({ children }) => children?.[0] === "ステージ済み")))
  assert.ok(rail.readsGit.every(({ args, cwd }) => cwd === ROOT && args.at(-1) === "deleted.txt" && args.includes("--literal-pathspecs")))
  await rail.press("session-rail-explorer-body")
  assert.ok((await rail.render("dock")).includes("このファイルを読み取れません"))
  await rail.press("session-rail-explorer-diff")
  assert.ok((await rail.render("dock")).includes("-old line"))
  assert.deepEqual(rail.reads, [])
})

test("本文に戻ったあと、遅れて返った差分で右の表示を上書きしない", async () => {
  const rail = fixture()
  await rail.start()
  await rail.press(EXPLORER)
  await rail.choose("README.md")
  const run = rail.api.process.run
  const started = Promise.withResolvers<void>()
  const waiting = Promise.withResolvers<ReturnType<typeof response>>()
  rail.api.process.run = async (args, options) => {
    if (args.includes("--literal-pathspecs") && args.includes("diff")) {
      started.resolve()
      return waiting.promise
    }
    return run(args, options)
  }
  const pending = rail.press("session-rail-explorer-diff")
  await started.promise
  assert.ok((await rail.render("dock")).includes("差分を取得中"))
  await rail.press("session-rail-explorer-body")
  waiting.resolve(response("@@ -1 +1 @@\n+late diff\n"))
  await pending
  const lines = await rail.render("dock")
  assert.ok(lines.includes("hello 日本語"))
  assert.ok(!lines.includes("+late diff"))
})

test("サイドチャット下書き中に別タブへ移っても左探索が動き、概要に戻ると下書きを残す", async () => {
  const rail = fixture()
  await rail.start()
  await rail.press(EXPLORER)
  await rail.press("session-rail-open-side-chat")
  const input = await rail.input("session-rail-side-chat-question")
  input.change("あとで送る質問")

  await rail.choose("README.md")
  assert.deepEqual(rail.reads, [])
  assert.ok((await rail.render("dock")).includes("キャンセル"))

  await rail.press(FILES)
  await rail.tick()
  const shown = await rail.render("dock")
  assert.ok(shown.includes("README.md"))
  assert.ok(shown.includes("hello 日本語"))

  await rail.press(OVERVIEW)
  assert.ok((await rail.render("dock")).includes("キャンセル"))
  assert.equal((await rail.input("session-rail-side-chat-question")).value, "あとで送る質問")
})
