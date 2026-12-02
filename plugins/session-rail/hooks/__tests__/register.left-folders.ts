import assert from "node:assert/strict"
import test from "node:test"
import { entry, withFiles } from "./support/file-harness.ts"
import { CWD, ROOT, harness, nodes } from "./support/rail-harness.ts"
import { originalGeometry, response, withTmux } from "./support/tmux.ts"

const TAB = "session-rail-tab-files"
const FILTER = "session-rail-files-filter"
const entryKey = (path: string) => `session-rail-file-entry-${encodeURIComponent(path)}`
const left = (path = "") => `session-rail-left-folder-${encodeURIComponent(path)}`
const splits = (rail: ReturnType<typeof withTmux>) => rail.tmux.filter(({ args }) => args.includes("split-window"))

test("tmux の右のファイルタブで、読み込み済みのフォルダにだけボタンを表示する", async () => {
  const fallback = withFiles(harness())
  await fallback.open()
  await fallback.press(TAB)
  assert.ok(!nodes(await fallback.renderTree("dock")).some(({ key }) => key === left()))

  const rail = withFiles(withTmux())
  await rail.open()
  await rail.press(TAB)
  assert.ok((await rail.render("dock")).includes("左にフォルダ一覧 (tmux)"))
  assert.ok(!nodes(await rail.renderTree("dock")).some(({ key }) => key === left("src")))
  await rail.press(entryKey("src"))
  assert.ok((await rail.render("dock")).includes("  左に一覧 (tmux)"))
  assert.ok(!nodes(await rail.renderTree("inline")).some(({ key }) => key?.startsWith("session-rail-left-folder-")))
  assert.deepEqual(rail.listed, [ROOT, CWD])
  assert.deepEqual(splits(rail), [])
})

test("worktree 直下を読み直し、名前だけを左の標準入力へ送る", async () => {
  const rail = withFiles(withTmux())
  await rail.open()
  await rail.press(TAB)
  rail.folders.get(ROOT)?.push(entry("latest.ts"))
  await rail.press(left())

  const [split] = splits(rail)
  assert.deepEqual(split?.args, ["tmux", "-S", "/tmp/rail/session", "split-window", "-h", "-b", "-d", "-I", "-P", "-F", "#{pane_id}", "-l", "30", "-t", "%42"])
  const rows = split?.stdin?.split("\r\n") ?? []
  assert.deepEqual(rows.slice(0, 5), ["フォルダ一覧", "取得時点 · 読み取り専用", "./", "", "src/"])
  assert.deepEqual(new Set(rows.slice(5)), new Set(["README.md", "latest.ts", "linked-dir (リンク)"]))
  assert.deepEqual(rail.detects, [CWD, CWD])
  assert.deepEqual(rail.listed, [ROOT, ROOT])
  assert.deepEqual(rail.statuses, [ROOT])
  assert.deepEqual(rail.reads, [])
})

test("開いたフォルダを今の Git 変更で絞り込み、右の本文や入力先を変えない", async () => {
  const rail = withFiles(withTmux())
  await rail.open()
  await rail.press(TAB)
  await rail.press(FILTER)
  await rail.press(entryKey("src"))
  await rail.press(entryKey("src/index.ts"))
  assert.ok((await rail.render("dock")).includes("hello 日本語"))

  rail.folders.get(CWD)?.push(entry("latest.ts"), entry("ignored.ts"), entry(".git", "dir"))
  rail.api.vcs.status = async () => ({
    changes: [
      { path: "src/latest.ts", state: "added" },
      { path: "src/nested/child.ts", state: "modified" },
    ],
    unpublished: 0,
  })
  await rail.press(left("src"))

  assert.deepEqual(splits(rail)[0]?.stdin?.split("\r\n"), [
    "フォルダ一覧", "取得時点 · 読み取り専用", "./src/", "変更ありのみ", "", "nested/", "latest.ts",
  ])
  assert.deepEqual(rail.listed, [ROOT, CWD, CWD])
  assert.deepEqual(rail.reads, [{ path: `${CWD}/index.ts`, length: 4097 }])
  assert.ok((await rail.render("dock")).includes("hello 日本語"))
  assert.deepEqual(rail.api.focusCalls, [])
  assert.deepEqual(rail.api.commandRuns, [])
  assert.deepEqual(rail.api.viewChanges, [])

  rail.api.vcs.status = async () => ({ unknown: "status unavailable" })
  await rail.press(left("src"))
  assert.equal(splits(rail).length, 1)
  assert.deepEqual(rail.api.toasts, ["フォルダの一覧を取得できません。"])
})

test("開き始める前にセッションや worktree が変わっていたら、古いフォルダを読まない", async () => {
  const rail = withFiles(withTmux())
  await rail.open()
  await rail.press(TAB)
  rail.api.sessionState.id = "session-b"
  await rail.press(left())
  assert.deepEqual(rail.detects, [CWD])
  rail.api.sessionState.id = "session-a"
  rail.api.vcs.detect = async () => null
  await rail.press(left())
  assert.deepEqual(rail.listed, [ROOT])
  assert.deepEqual(splits(rail), [])
})

test("分割を待つ間に右でフォルダを閉じたら、左には開かない", async () => {
  const rail = withFiles(withTmux())
  await rail.open()
  await rail.press(TAB)
  await rail.press(entryKey("src"))
  const press = await rail.buttonPress(left("src"))
  const geometry = Promise.withResolvers<ReturnType<typeof response>>()
  const started = Promise.withResolvers<void>()
  rail.geometry.read = () => {
    started.resolve()
    return geometry.promise
  }
  const opening = press()
  await started.promise
  await rail.press(entryKey("src"))
  geometry.resolve(originalGeometry())
  await opening
  await press()
  assert.deepEqual(splits(rail), [])
  assert.deepEqual(rail.listed, [ROOT, CWD, CWD])
  assert.deepEqual(rail.api.toasts, [])
})

test("表示後にリンクへ置き換わったフォルダへの読み込みを行わない", async () => {
  const rail = withFiles(withTmux())
  await rail.open()
  await rail.press(TAB)
  await rail.press(entryKey("src"))
  const stat = rail.api.fs.stat
  rail.api.fs.stat = async (path, options) => {
    const result = await stat(path, options)
    return path === CWD ? { ...result, isLink: true, realPath: "/another-worktree/src" } : result
  }
  await rail.press(left("src"))
  assert.deepEqual(rail.listed, [ROOT, CWD])
  assert.deepEqual(splits(rail), [])
  assert.deepEqual(rail.api.toasts, ["フォルダの一覧を取得できません。"])
})
