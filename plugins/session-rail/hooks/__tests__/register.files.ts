import assert from "node:assert/strict"
import test from "node:test"
import { setImmediate } from "node:timers/promises"
import type { FsEntry, VcsStatusResult } from "claude-code"
import { CWD, ROOT, harness, nodes, textNodes } from "./support/rail-harness.ts"

const FILES = "session-rail-tab-files"
const OVERVIEW = "session-rail-tab-overview"
const SUBAGENTS = "session-rail-tab-subagents"
const RELOAD = "session-rail-files-reload"
const FILTER = "session-rail-files-filter"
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
    return { base64: Buffer.from(path.endsWith(".dat") ? "\0binary" : "hello 日本語\n\n\tsecond line\n").toString("base64") }
  }

  return {
    ...rail, detects, folders, listed, statuses, reads,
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
  assert.ok(preview.includes("hello 日本語"))
  assert.deepEqual(rail.reads, [{ path: `${CWD}/index.ts`, length: 4097 }])
  await rail.press(entryKey("src"))
  assert.ok(!(await rail.render("dock")).some((row) => row.includes("index.ts") || row.includes("hello")))
  assert.deepEqual(rail.api.commandRuns, [])
  assert.deepEqual(rail.api.viewChanges, [])
})

test("右ペインは選んだファイル本文だけを囲い、空行とインデントを保つ", async () => {
  const rail = fileHarness()
  await rail.open()
  await rail.press(FILES)
  await rail.press(entryKey("src"))
  assert.ok(!nodes(await rail.renderTree("dock")).some(({ borderStyle }) => borderStyle))

  await rail.press(entryKey("src/index.ts"))
  const [card, ...otherCards] = nodes(await rail.renderTree("dock")).filter(({ borderStyle }) => borderStyle === "round")
  assert.ok(card)
  assert.deepEqual(otherCards, [])
  assert.equal(card.marginLeft, 2)
  assert.deepEqual(textNodes(card).map(({ children }) => children?.[0]), [
    "プレビュー · 読み取り専用", "hello 日本語", " ", "    second line",
  ])
  const inline = await rail.render("inline")
  assert.ok(inline.includes("    hello 日本語"))
  assert.ok(!inline.includes("プレビュー · 読み取り専用"))
  assert.ok(!nodes(await rail.renderTree("inline")).some(({ borderStyle }) => borderStyle))

  await rail.press(entryKey("src/index.ts"))
  assert.ok(!nodes(await rail.renderTree("dock")).some(({ borderStyle }) => borderStyle))
})

test("変更印は色だけに頼らず、フォルダとファイルの状態を文字でも残す", async () => {
  const rail = fileHarness()
  rail.folders.get(ROOT)?.push(entry("added.ts"), entry("untracked.ts"), entry("conflict.ts"))
  rail.api.vcs.status = async () => ({
    changes: [
      { path: "src/index.ts", state: "modified" },
      { path: "added.ts", state: "added" },
      { path: "untracked.ts", state: "untracked" },
      { path: "conflict.ts", state: "conflict" },
    ],
    unpublished: 0,
  })
  await rail.open()
  await rail.press(FILES)
  await rail.press(entryKey("src"))
  const texts = textNodes(await rail.renderTree("dock"))
  for (const [label, color] of [[" [変更あり]", "warning"], [" [M]", "warning"], [" [A]", "success"], [" [?]", "suggestion"], [" [U]", "error"]]) {
    assert.equal(texts.find(({ children }) => children?.[0] === label)?.color, color)
  }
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
  assert.ok((await rail.render("dock")).includes("このファイルを読み取れません"))
  assert.deepEqual(rail.reads, [])
  await rail.press(entryKey("src/binary.dat"))
  assert.ok((await rail.render("dock")).includes("UTF-8 のテキストのみプレビューできます"))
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
  assert.ok((await rail.render("dock")).includes("hello 日本語"))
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

test("変更ありだけに切り替え、開いていた変更ファイルを残す", async () => {
  const rail = fileHarness()
  await rail.open()
  await rail.press(FILES)
  assert.ok((await rail.render("dock")).includes("変更ありだけ表示"))
  await rail.press(entryKey("src"))
  const hiddenFile = await rail.buttonPress(entryKey("src/binary.dat"))
  await rail.press(entryKey("src/index.ts"))

  await rail.press(FILTER, "inline")
  const filtered = await rail.render("inline")
  assert.ok(filtered.includes("すべて表示"))
  assert.ok(filtered.includes("▾ src/ [変更あり]"))
  assert.ok(filtered.includes("  ▾ index.ts [M]"))
  assert.ok(filtered.includes("    hello 日本語"))
  assert.ok(!filtered.some((row) => /README|binary|nested|linked-dir/.test(row)))
  await hiddenFile()
  await setImmediate()
  assert.deepEqual(rail.listed, [ROOT, CWD])
  assert.deepEqual(rail.statuses, [ROOT])
  assert.equal(rail.reads.length, 1)

  await rail.press(OVERVIEW)
  await rail.press(FILES)
  const restored = await rail.render("dock")
  assert.ok(restored.includes("すべて表示"))
  assert.ok(restored.includes("hello 日本語"))
  assert.ok(!restored.includes("  · binary.dat"))
  assert.equal(rail.reads.length, 2)

  await rail.press(FILTER)
  const all = await rail.render("dock")
  assert.ok(all.includes("変更ありだけ表示"))
  assert.ok(all.includes("· README.md"))
  assert.ok(all.includes("  · binary.dat"))
  assert.deepEqual(rail.listed, [ROOT, CWD, ROOT, CWD])
})

test("別タブから戻る際に Git の状態が取れなくても、全件表示でプレビューを読み直す", async () => {
  const rail = fileHarness()
  await rail.open()
  await rail.press(FILES)
  await rail.press(FILTER)
  await rail.press(entryKey("src"))
  await rail.press(entryKey("src/index.ts"))
  assert.ok((await rail.render("dock")).includes("hello 日本語"))
  await rail.press(OVERVIEW)

  rail.api.vcs.status = async () => { throw new Error("status unavailable") }
  const read = rail.api.fs.read
  rail.api.fs.read = async (path, options) => {
    await read(path, options)
    return { base64: Buffer.from("updated after return\n").toString("base64") }
  }
  await rail.press(FILES)

  const view = await rail.render("inline")
  assert.ok(view.includes("Git の変更印を取得できません"))
  assert.ok(view.includes("· README.md"))
  assert.ok(view.includes("▾ src/"))
  assert.ok(view.includes("  ▾ index.ts"))
  assert.ok(view.includes("    updated after return"))
  assert.ok(!view.includes("    hello 日本語"))
  assert.deepEqual(rail.listed, [ROOT, CWD, ROOT, CWD])
  assert.deepEqual(rail.reads.map(({ path }) => path), [`${CWD}/index.ts`, `${CWD}/index.ts`])
})

test("変更なしと取得不可を区別し、取得できないときは全項目を閲覧できる", async () => {
  const rail = fileHarness()
  const status = Promise.withResolvers<VcsStatusResult>()
  rail.api.vcs.status = () => status.promise
  await rail.open()
  await rail.press(FILES)
  const pending = await rail.render("dock")
  assert.ok(pending.includes("· README.md"))
  assert.ok(!pending.includes("変更ありだけ表示"))

  status.resolve({ changes: [], unpublished: 0 })
  await setImmediate()
  await rail.press(FILTER)
  assert.ok((await rail.render("dock")).includes("表示できる変更項目はありません"))
  rail.api.vcs.status = async () => ({ unknown: "unavailable" })
  await rail.fire("turn.complete", {})
  await setImmediate()

  const unavailable = await rail.render("dock")
  assert.ok(unavailable.includes("Git の変更印を取得できません"))
  assert.ok(unavailable.includes("· README.md"))
  assert.ok(!unavailable.some((row) => ["すべて表示", "表示できる変更項目はありません", "変更ありだけ表示"].includes(row)))
  assert.deepEqual(rail.listed, [ROOT])
})

test("Git がまとめた未追跡フォルダを補い、取得できないときはフォルダの印を残す", async () => {
  const rail = fileHarness()
  const drafts = `${ROOT}/drafts [new]`
  const folders = rail.folders.get(ROOT) ?? []
  rail.folders.set(ROOT, [...folders, entry("drafts [new]", "dir")])
  rail.folders.set(drafts, [entry("new file.txt"), entry("local.ignored")])
  rail.api.vcs.status = async () => ({ changes: [{ path: "drafts [new]/", state: "untracked" }], unpublished: 0 })
  const run = rail.api.process.run
  let truncated = false
  const requests: unknown[] = []
  rail.api.process.run = async (args, options) => {
    if (!args.includes("ls-files")) {
      return run(args, options)
    }
    requests.push({ args, cwd: options.cwd })
    return { exitCode: 0, stdout: "drafts [new]/new file.txt\0", stderr: "", isStdoutTruncated: truncated, isStderrTruncated: false }
  }
  await rail.open()
  await rail.press(FILES)
  assert.deepEqual(requests, [{
    cwd: ROOT, args: ["git", "--no-optional-locks", "--literal-pathspecs", "ls-files", "--others", "--exclude-standard", "-z", "--", "drafts [new]"],
  }])
  await rail.press(FILTER)
  assert.deepEqual(rail.listed, [ROOT])
  await rail.press(entryKey("drafts [new]"))
  const filtered = await rail.render("dock")
  assert.ok(filtered.includes("  · new file.txt [?]"))
  assert.ok(!filtered.some((line) => line.includes("local.ignored")))

  truncated = true
  await rail.fire("turn.complete", {})
  await setImmediate()
  const fallback = await rail.render("inline")
  assert.ok(fallback.includes("▾ drafts [new]/ [変更あり]"))
  assert.ok(fallback.includes("  未追跡の内訳は「すべて表示」へ"))
  assert.ok(!fallback.some((line) => line.includes("new file.txt")))
  assert.deepEqual(rail.listed, [ROOT, drafts])
})
