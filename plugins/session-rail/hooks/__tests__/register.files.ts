import assert from "node:assert/strict"
import test from "node:test"
import { setImmediate } from "node:timers/promises"
import type { FsEntry, VcsStatusResult } from "claude-code"
import { CWD, ROOT, harness } from "./support/rail-harness.ts"

const FILES = "session-rail-tab-files"
const OVERVIEW = "session-rail-tab-overview"
const SUBAGENTS = "session-rail-tab-subagents"
const RELOAD = "session-rail-files-reload"
const entryKey = (path: string) => `session-rail-file-entry-${encodeURIComponent(path)}`

function entry(name: string, kind: FsEntry["kind"] = "file", isLink = false): FsEntry {
  return { name, kind, isLink, size: 0, mtimeMs: 0 }
}

function fileHarness() {
  const rail = harness()
  const { api } = rail
  const folders = new Map([
    [ROOT, [entry("README.md"), entry("src", "dir"), entry(".git"), entry("linked-dir", "other", true)]],
    [CWD, [entry("index.ts"), entry("binary.dat"), entry("nested", "dir")]],
  ])
  const detects: string[] = []
  const listed: string[] = []
  const statuses: string[] = []
  const reads: { path: string; length?: number }[] = []
  api.vcs.detect = async ({ path }) => {
    detects.push(path)
    return { vcs: "git", root: ROOT, mainRoot: "/workspace/project", revision: null, branch: "feature/rail", defaultBranch: "main", remote: null }
  }
  api.vcs.status = async ({ path }) => {
    statuses.push(path)
    return { changes: [{ path: "src/index.ts", state: "modified" }], unpublished: 0 }
  }
  api.fs.stat = async (path, options) => {
    assert.deepEqual(options, { resolve: true })
    return { ...entry("", folders.has(path) ? "dir" : "file"), realPath: path }
  }
  api.fs.list = async (path) => {
    listed.push(path)
    return folders.get(path) ?? []
  }
  api.fs.read = async (path, { as, offset, length }) => {
    assert.equal(as, "bytes")
    assert.equal(offset, 0)
    reads.push({ path, length })
    return { base64: Buffer.from(path.endsWith(".dat") ? "\0binary" : "hello 日本語\nsecond line\n").toString("base64") }
  }

  return {
    ...rail, detects, listed, statuses, reads,
    async open() {
      await rail.fire("command.run", {})
      await setImmediate()
    },
    async press(key: string, placement: "dock" | "inline" = "dock") {
      await (await rail.buttonPress(key, placement))()
      await setImmediate()
    },
  }
}

test("現在の worktree を起点に、開いたフォルダの直下と選んだファイルだけを読む", async () => {
  const rail = fileHarness()
  await rail.open()
  assert.deepEqual(rail.detects, [])
  assert.deepEqual(rail.listed, [])
  assert.deepEqual(rail.statuses, [])
  await rail.press(FILES, "inline")
  const root = await rail.render("dock")
  assert.ok(root.includes("● ファイル"))
  assert.ok(root.includes(ROOT))
  assert.ok(root.includes("▸ src/ [変更あり]"))
  assert.ok(root.includes("linked-dir (リンク)"))
  assert.ok(!root.some((row) => row.includes(".git") || row.includes("index.ts")))
  assert.deepEqual(rail.detects, [CWD])
  assert.deepEqual(rail.listed, [ROOT])
  assert.deepEqual(rail.statuses, [ROOT])

  await rail.press(entryKey("src"))
  const folder = await rail.render("inline")
  assert.ok(folder.includes("  · index.ts [M]"))
  assert.ok(folder.includes("  ▸ nested/"))
  assert.deepEqual(rail.listed, [ROOT, CWD])
  assert.deepEqual(rail.reads, [])

  await rail.press(entryKey("src/index.ts"))
  const preview = await rail.render("dock")
  assert.ok(preview.includes("  ▾ index.ts [M]"))
  assert.ok(preview.includes("    hello 日本語"))
  assert.deepEqual(rail.reads, [{ path: `${CWD}/index.ts`, length: 4097 }])
  await rail.press(entryKey("src"))
  assert.ok(!(await rail.render("dock")).some((row) => row.includes("index.ts") || row.includes("hello")))
  assert.deepEqual(rail.api.commandRuns, [])
  assert.deepEqual(rail.api.viewChanges, [])
})

test("変更印の応答を待たずフォルダを開け、Git 管理外では読み込まない", async () => {
  const rail = fileHarness()
  const pending = Promise.withResolvers<VcsStatusResult>()
  rail.api.vcs.status = () => pending.promise
  await rail.open()
  await rail.press(FILES)
  await rail.press(entryKey("src"))
  assert.ok((await rail.render("dock")).includes("  · index.ts"))
  pending.resolve({ unknown: "status unavailable" })
  await setImmediate()
  assert.ok((await rail.render("dock")).includes("Git の変更印を取得できません"))

  rail.api.vcs.detect = async () => null
  await rail.press(RELOAD)
  assert.ok((await rail.render("dock")).includes("現在の作業先は Git 管理外です"))
  assert.deepEqual(rail.listed, [ROOT, CWD])
})

test("worktree の外へ解決されたファイルを読まず、バイナリはプレビューしない", async () => {
  const rail = fileHarness()
  const stat = rail.api.fs.stat
  rail.api.fs.stat = async (path, options) => {
    const observed = await stat(path, options)
    return path.endsWith("index.ts") ? { ...observed, realPath: "/workspace/project/index.ts" } : observed
  }
  await rail.open()
  await rail.press(FILES)
  await rail.press(entryKey("src"))
  await rail.press(entryKey("src/index.ts"))
  assert.ok((await rail.render("dock")).includes("    このファイルを読み取れません"))
  assert.deepEqual(rail.reads, [])
  await rail.press(entryKey("src/binary.dat"))
  assert.ok((await rail.render("dock")).includes("    UTF-8 のテキストのみプレビューできます"))
  assert.deepEqual(rail.reads, [{ path: `${CWD}/binary.dat`, length: 4097 }])
})

test("メインターンで展開を保って変更印だけ更新し、タブを離れると停止する", async () => {
  const rail = fileHarness()
  await rail.open()
  await rail.press(FILES)
  await rail.press(entryKey("src"))
  rail.api.vcs.status = async () => ({ changes: [{ path: "src/index.ts", state: "untracked" }], unpublished: 0 })
  await rail.fire("turn.complete", { agentId: "agent-a" })
  await setImmediate()
  assert.ok((await rail.render("dock")).includes("  · index.ts [M]"))
  await rail.fire("turn.complete", {})
  await setImmediate()
  assert.ok((await rail.render("dock")).includes("  · index.ts [?]"))
  assert.deepEqual(rail.listed, [ROOT, CWD])
  assert.deepEqual(rail.detects, [CWD, CWD])

  await rail.press(OVERVIEW)
  await rail.fire("turn.complete", {})
  await setImmediate()
  assert.deepEqual(rail.detects, [CWD, CWD])
  assert.deepEqual(rail.listed, [ROOT, CWD])
  await rail.press(FILES)
  assert.deepEqual(rail.listed, [ROOT, CWD, ROOT, CWD])
  assert.ok((await rail.render("dock")).includes("  · index.ts [?]"))
})

test("別のタブから戻っても開いていたフォルダとファイルを最新の内容で表示する", async () => {
  const rail = fileHarness()
  await rail.open()
  await rail.press(FILES)
  await rail.press(entryKey("src"))
  await rail.press(entryKey("src/index.ts"))
  assert.ok((await rail.render("dock")).includes("    hello 日本語"))
  await rail.press(OVERVIEW)
  await rail.press(SUBAGENTS)
  const read = rail.api.fs.read
  rail.api.fs.read = async (path, options) => {
    await read(path, options)
    return { base64: Buffer.from("updated preview\n").toString("base64") }
  }

  await rail.press(FILES)
  const resumed = await rail.render("inline")
  assert.ok(resumed.includes("▾ src/ [変更あり]"))
  assert.ok(resumed.includes("  ▾ index.ts [M]"))
  assert.ok(resumed.includes("    updated preview"))
  assert.ok(!resumed.includes("    hello 日本語"))
  assert.deepEqual(rail.listed, [ROOT, CWD, ROOT, CWD])
  assert.deepEqual(rail.reads.map(({ path }) => path), [`${CWD}/index.ts`, `${CWD}/index.ts`])

  await rail.press(RELOAD)
  assert.ok((await rail.render("dock")).includes("▸ src/ [変更あり]"))
  assert.equal(rail.reads.length, 2)
})

test("ファイルタブ以外を表示したままペインを閉じると閲覧位置を引き継がない", async () => {
  const rail = fileHarness()
  await rail.open()
  await rail.press(FILES)
  await rail.press(entryKey("src"))
  await rail.press(entryKey("src/index.ts"))
  await rail.press(OVERVIEW)
  await rail.open()
  await rail.open()
  await rail.press(FILES)

  assert.ok((await rail.render("dock")).includes("▸ src/ [変更あり]"))
  assert.equal(rail.reads.length, 1)
})
