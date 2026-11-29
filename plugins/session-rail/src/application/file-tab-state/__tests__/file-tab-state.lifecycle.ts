import assert from "node:assert/strict"
import test from "node:test"
import { DIRECTORY_PAGE_SIZE, createFileTabState, type WorktreeFileSources } from "../file-tab-state.ts"
import type { FilePreview, WorktreeEntry } from "../../../domain/worktree-files/worktree-files.ts"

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
