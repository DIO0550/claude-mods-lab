import assert from "node:assert/strict"
import test from "node:test"
import { DIRECTORY_PAGE_SIZE, createFileTabState, type WorktreeFileSources } from "../file-tab-state.ts"
import { FileChanges, type FilePreview, type WorktreeEntry } from "../../../domain/worktree-files/worktree-files.ts"

function fixture(files: Partial<WorktreeFileSources> = {}) {
  const state = createFileTabState()
  const scope = { id: "session-a", cwd: "/worktree/a" }
  let redraws = 0
  const ports = {
    sources: { sessionId: async () => scope.id, workingDirectory: async () => scope.cwd },
    files: {
      worktreeRoot: async (cwd: string) => cwd,
      directory: async (): Promise<WorktreeEntry[]> => [
        { path: "src", name: "src", kind: "dir" }, { path: "index.ts", name: "index.ts", kind: "file" },
      ],
      preview: async (): Promise<FilePreview> => ({ kind: "text", lines: ["preview"], truncated: false }),
      fileChanges: async () => null,
      ...files,
    },
    redraw: () => { redraws += 1 },
  }
  function ready() {
    const view = state.snapshot()
    assert.equal(view.kind, "ready")
    return view
  }
  return {
    state, scope, ports, ready,
    redraws: () => redraws,
    select: (path: string) => state.dispatch({ kind: "select", tree: ready().id, path }, ports),
    refresh: () => state.refresh(ports),
  }
}

test("取得中のフォルダを折りたたむと、遅れて返った子を描画しない", async () => {
  const started = Promise.withResolvers<void>()
  const children = Promise.withResolvers<WorktreeEntry[]>()
  const rail = fixture({
    async directory(_root, path) {
      if (!path) {
        return [{ path: "src", name: "src", kind: "dir" }]
      }
      started.resolve()
      return children.promise
    },
  })
  await rail.refresh()
  const pending = rail.select("src")
  await started.promise
  await rail.select("src")
  const redraws = rail.redraws()
  children.resolve([{ path: "src/late.ts", name: "late.ts", kind: "file" }])
  await pending

  assert.deepEqual([...rail.ready().directories.keys()], [""])
  assert.equal(rail.redraws(), redraws)
})

test("以前のセッションや作業先のプレビューを新しいツリーに反映しない", async () => {
  const started = Promise.withResolvers<void>()
  const preview = Promise.withResolvers<FilePreview>()
  const rail = fixture({ preview: () => {
    started.resolve()
    return preview.promise
  } })
  await rail.refresh()
  const oldTree = rail.ready().id
  const pending = rail.select("index.ts")
  await started.promise
  rail.scope.id = "session-b"
  rail.scope.cwd = "/worktree/b"
  await rail.refresh()
  const redraws = rail.redraws()
  preview.resolve({ kind: "text", lines: ["previous worktree"], truncated: false })
  await pending
  await rail.state.dispatch({ kind: "select", tree: oldTree, path: "src" }, rail.ports)

  assert.equal(rail.ready().root, "/worktree/b")
  assert.notEqual(rail.ready().id, oldTree)
  assert.equal(rail.ready().preview, null)
  assert.equal(rail.redraws(), redraws)
})

test("ページ切り替えは選択を閉じ、表示している行だけを選択できる", async () => {
  const entries = Array.from({ length: DIRECTORY_PAGE_SIZE + 1 }, (_, i) => {
    const name = `file-${i}.txt`
    return { name, path: name, kind: "file" } as const
  })
  let reads = 0
  const rail = fixture({ directory: async () => {
    reads += 1
    return entries
  } })
  await rail.refresh()
  const first = entries[0].path
  const last = entries.at(-1)!.path
  await rail.select(last)
  assert.equal(rail.ready().preview, null)
  await rail.select(first)
  assert.equal(rail.ready().preview?.path, first)
  await rail.state.dispatch({ kind: "page", tree: rail.ready().id, path: "", direction: 1 }, rail.ports)
  assert.equal(rail.ready().preview, null)
  await rail.select(first)
  assert.equal(rail.ready().preview, null)
  await rail.select(last)
  assert.equal(rail.ready().preview?.path, last)
  assert.equal(reads, 1)
})

test("戻ったときにページと選択を復元し、消えたファイルの本文は読み直さない", async () => {
  const entries = Array.from({ length: DIRECTORY_PAGE_SIZE + 1 }, (_, i) => {
    const name = `file-${i}.txt`
    return { name, path: name, kind: "file" } as const
  })
  const previews: string[] = []
  const rail = fixture({
    directory: async () => entries.slice(),
    preview: async (_root, path) => {
      previews.push(path)
      return { kind: "text", lines: [path], truncated: false }
    },
  })
  await rail.refresh()
  const before = rail.ready().id
  await rail.state.dispatch({ kind: "page", tree: before, path: "", direction: 1 }, rail.ports)
  const name = entries.at(-1)!.path
  await rail.select(name)
  rail.state.suspend()
  assert.equal(rail.state.snapshot().kind, "loading")
  await rail.refresh()

  const restored = rail.ready()
  assert.notEqual(restored.id, before)
  assert.deepEqual(restored.directories.get(""), { kind: "ready", entries, offset: DIRECTORY_PAGE_SIZE })
  assert.equal(restored.preview?.path, name)
  assert.deepEqual(previews, [name, name])

  rail.state.suspend()
  entries.pop()
  await rail.refresh()
  assert.deepEqual(rail.ready().directories.get(""), { kind: "ready", entries, offset: 0 })
  assert.equal(rail.ready().preview, null)
  assert.deepEqual(previews, [name, name])
})

test("取得中の古いプレビューはタブを離れると破棄し、戻ってから読み直す", async () => {
  const started = Promise.withResolvers<void>()
  const first = Promise.withResolvers<FilePreview>()
  let reads = 0
  const rail = fixture({
    preview: async () => {
      reads += 1
      if (reads === 1) {
        started.resolve()
        return first.promise
      }
      return { kind: "text", lines: ["new preview"], truncated: false }
    },
  })
  await rail.refresh()
  const pending = rail.select("index.ts")
  await started.promise
  rail.state.suspend()
  await rail.refresh()
  const redraws = rail.redraws()
  first.resolve({ kind: "text", lines: ["old preview"], truncated: false })
  await pending

  assert.deepEqual(rail.ready().preview, { kind: "ready", path: "index.ts", value: { kind: "text", lines: ["new preview"], truncated: false } })
  assert.equal(rail.redraws(), redraws)
})

test("同じ worktree 内の移動は閲覧位置を保ち、別セッションや別 worktree には引き継がない", async () => {
  let root = "/worktree/a"
  const rail = fixture({ worktreeRoot: async () => root })
  await rail.refresh()
  await rail.select("index.ts")
  rail.state.suspend()
  rail.scope.cwd = "/worktree/a/src"
  await rail.refresh()
  assert.equal(rail.ready().preview?.path, "index.ts")

  rail.state.suspend()
  rail.scope.id = "session-b"
  await rail.refresh()
  assert.equal(rail.ready().preview, null)

  await rail.select("index.ts")
  rail.state.suspend()
  root = "/worktree/b"
  await rail.refresh()
  assert.equal(rail.ready().root, root)
  assert.equal(rail.ready().preview, null)
})

test("変更ありだけをページに分け、変更が減ったときにページとプレビューを更新する", async () => {
  const entries: WorktreeEntry[] = Array.from({ length: 45 }, (_, i) => {
    const name = `file-${i}.txt`
    return { name, path: name, kind: "file" }
  })
  const changed = entries.slice(23)
  let changes = FileChanges.fromStatus(changed.map(({ path }) => ({ path, state: "modified" })))
  let reads = 0
  const rail = fixture({
    directory: async () => {
      reads += 1
      return entries
    },
    fileChanges: async () => changes,
  })
  await rail.refresh()
  const tree = rail.ready().id

  await rail.state.dispatch({ kind: "page", tree, path: "", direction: 1 }, rail.ports)
  await rail.state.dispatch({ kind: "toggle-filter", tree }, rail.ports)
  assert.deepEqual(rail.ready().directories.get(""), { kind: "ready", entries: changed, offset: 0 })
  await rail.state.dispatch({ kind: "page", tree, path: "", direction: 1 }, rail.ports)
  const secondPage = rail.ready().directories.get("")
  assert.ok(secondPage?.kind === "ready")
  assert.equal(secondPage.offset, DIRECTORY_PAGE_SIZE)
  await rail.select("file-43.txt")
  assert.equal(rail.ready().preview?.path, "file-43.txt")

  changes = FileChanges.fromStatus([{ path: "file-44.txt", state: "untracked" }])
  await rail.refresh()
  assert.equal(rail.ready().filter, "changed")
  assert.deepEqual(rail.ready().directories.get(""), { kind: "ready", entries: changed.slice(-1), offset: 0 })
  assert.equal(rail.ready().preview, null)
  assert.equal(reads, 1)
})

test("別タブから戻る際に Git の状態が取れなければ、選択に合わせて全件表示のページを計算する", async () => {
  const path = "src/z-selected.txt"
  const rootEntries: WorktreeEntry[] = [
    { kind: "dir", name: "archive", path: "archive" },
    ...Array.from({ length: DIRECTORY_PAGE_SIZE }, (_, index) => {
      const name = `folder-${index}`
      return { kind: "dir", name, path: name } as const
    }),
    { kind: "dir", name: "src", path: "src" },
  ]
  const folderEntries: WorktreeEntry[] = [
    { kind: "file", name: "a.txt", path: "src/a.txt" },
    ...Array.from({ length: DIRECTORY_PAGE_SIZE }, (_, index) => {
      const name = `note-${index}.txt`
      return { kind: "file", name, path: `src/${name}` } as const
    }),
    { kind: "file", name: "z-selected.txt", path },
  ]
  let changes: FileChanges | null = FileChanges.fromStatus([
    { path: "archive/a.txt", state: "modified" },
    { path: "src/a.txt", state: "modified" },
    { path, state: "modified" },
  ])
  const rail = fixture({
    directory: async (_root, folder) => folder === "" ? rootEntries : folderEntries,
    fileChanges: async () => changes,
  })
  await rail.refresh()
  await rail.state.dispatch({ kind: "toggle-filter", tree: rail.ready().id }, rail.ports)
  await rail.select("src")
  await rail.select(path)
  assert.equal(rail.ready().preview?.path, path)
  rail.state.suspend()
  changes = null
  await rail.refresh()

  const resumed = rail.ready()
  assert.equal(resumed.filter, "all")
  assert.deepEqual(resumed.directories.get(""), { kind: "ready", entries: rootEntries, offset: DIRECTORY_PAGE_SIZE })
  assert.deepEqual(resumed.directories.get("src"), { kind: "ready", entries: folderEntries, offset: DIRECTORY_PAGE_SIZE })
  assert.equal(resumed.preview?.path, path)
})

test("選択がなくても前に見ていた行を含む全件表示のページへ戻れる", async () => {
  const entries: WorktreeEntry[] = Array.from({ length: DIRECTORY_PAGE_SIZE + 1 }, (_, index) => {
    const name = `file-${index}.txt`
    return { kind: "file", name, path: name }
  })
  const changed = entries.at(-1)!
  let changes: FileChanges | null = FileChanges.fromStatus([{ path: changed.path, state: "modified" }])
  const rail = fixture({ directory: async () => entries, fileChanges: async () => changes })
  await rail.refresh()
  await rail.state.dispatch({ kind: "toggle-filter", tree: rail.ready().id }, rail.ports)
  assert.deepEqual(rail.ready().directories.get(""), { kind: "ready", entries: [changed], offset: 0 })
  rail.state.suspend()
  changes = null
  await rail.refresh()

  assert.deepEqual(rail.ready().directories.get(""), { kind: "ready", entries, offset: DIRECTORY_PAGE_SIZE })
  assert.equal(rail.ready().preview, null)
})

test("復元中にタブを切り替え直しても、絞り込みと選択を引き継ぐ", async () => {
  const changes = FileChanges.fromStatus([{ path: "index.ts", state: "modified" }])
  const waiting = Promise.withResolvers<FileChanges>()
  const started = Promise.withResolvers<void>()
  let calls = 0
  const rail = fixture({
    async fileChanges() {
      calls += 1
      if (calls === 2) {
        started.resolve()
        return waiting.promise
      }
      return changes
    },
  })
  await rail.refresh()
  await rail.state.dispatch({ kind: "toggle-filter", tree: rail.ready().id }, rail.ports)
  await rail.select("index.ts")
  rail.state.suspend()
  const older = rail.refresh()
  await started.promise
  rail.state.suspend()
  await rail.refresh()
  waiting.resolve(FileChanges.fromStatus([]))
  await older

  assert.equal(rail.ready().filter, "changed")
  assert.equal(rail.ready().preview?.path, "index.ts")
})
