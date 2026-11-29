import { SessionScope } from "../../domain/session-summary.ts"
import { WorktreePath, type FileChanges, type FilePreview, type WorktreeEntry } from "../../domain/worktree-files/worktree-files.ts"
import { readScope, type SummarySources } from "../read-rail-summary/read-rail-summary.ts"

export const DIRECTORY_PAGE_SIZE = 20

export type WorktreeFileSources = {
  worktreeRoot(cwd: string): Promise<string | null>
  directory(root: string, relative: string): Promise<readonly WorktreeEntry[]>
  preview(root: string, relative: string): Promise<FilePreview>
  fileChanges(root: string): Promise<FileChanges | null>
}

type FilePorts = {
  sources: Pick<SummarySources, "sessionId" | "workingDirectory">
  files: WorktreeFileSources
  redraw(): void
}

type ReadyDirectory = { kind: "ready"; entries: readonly WorktreeEntry[]; offset: number }
type Directory = { kind: "loading"; offset: number } | { kind: "unavailable" } | ReadyDirectory
type LoadingPreview = { kind: "loading"; path: string }
type Preview = LoadingPreview | ({ path: string } & ({ kind: "unavailable" } | { kind: "ready"; value: FilePreview }))
type FileTabPosition = {
  sessionId: SessionScope["id"]
  root: string
  pages: ReadonlyMap<string, number>
  previewPath: string | null
}
type Restoring = { pages: FileTabPosition["pages"]; preview: LoadingPreview | null }

type Tree = {
  id: symbol
  scope: SessionScope
  root: string
  directories: Map<string, Directory>
  preview: Preview | null
  changes: FileChanges | null | undefined
  changeRequest?: symbol
}

type Empty = "loading" | "outside" | "unavailable"

export type FileTabSnapshot = { kind: Empty } | {
  kind: "ready"
  id: symbol
  root: string
  directories: ReadonlyMap<string, Directory>
  preview: Preview | null
  changes: FileChanges | null | undefined
}

export type FileTabAction =
  | { kind: "reload" }
  | { kind: "select"; tree: symbol; path: string }
  | { kind: "page"; tree: symbol; path: string; direction: -1 | 1 }

function clearDescendants(tree: Tree, folder: string): void {
  for (const path of tree.directories.keys()) {
    if (path !== folder && WorktreePath.includes(folder, path)) {
      tree.directories.delete(path)
    }
  }
  if (tree.preview && WorktreePath.includes(folder, tree.preview.path)) {
    tree.preview = null
  }
}

function visibleEntries(directory: ReadyDirectory): readonly WorktreeEntry[] {
  return directory.entries.slice(directory.offset, directory.offset + DIRECTORY_PAGE_SIZE)
}

export function createFileTabState() {
  let tree: Tree | null = null
  let position: FileTabPosition | null = null
  let empty: Empty = "loading"
  let discovery: symbol | undefined

  function resetView(): void {
    tree = null
    empty = "loading"
    discovery = undefined
  }

  function clear(): void {
    resetView()
    position = null
  }

  function suspend(): void {
    if (tree) {
      const { scope, root, directories, preview } = tree
      const pages = new Map(Array.from(directories, ([path, directory]) => [
        path, directory.kind === "unavailable" ? 0 : directory.offset,
      ]))
      // フォルダの一覧とファイル本文は残さず、戻るときに現在の内容を読み直す。
      position = { sessionId: scope.id, root, pages, previewPath: preview?.path ?? null }
    }
    resetView()
  }

  function showEmpty(kind: Empty, ports: FilePorts): void {
    clear()
    empty = kind
    ports.redraw()
  }

  async function isActive(target: Tree, ports: FilePorts): Promise<boolean> {
    if (tree !== target) {
      return false
    }
    const active = await readScope(ports.sources)
    if (tree !== target) {
      return false
    }
    if (!SessionScope.equals(target.scope, active)) {
      // 再検出中の新しいリクエストは消さず、古い表示だけを捨てる。
      tree = null
      empty = discovery ? "loading" : "unavailable"
      ports.redraw()
      return false
    }
    return true
  }

  async function loadDirectory(target: Tree, path: string, ports: FilePorts, restore?: Restoring): Promise<void> {
    const loading = { kind: "loading", offset: restore?.pages.get(path) ?? 0 } as const
    target.directories.set(path, loading)
    ports.redraw()
    if (!(await isActive(target, ports)) || target.directories.get(path) !== loading) {
      return
    }
    let result: Directory
    try {
      const entries = await ports.files.directory(target.root, path)
      const lastOffset = Math.floor(Math.max(0, entries.length - 1) / DIRECTORY_PAGE_SIZE) * DIRECTORY_PAGE_SIZE
      result = { kind: "ready", entries, offset: Math.min(loading.offset, lastOffset) }
    } catch {
      result = { kind: "unavailable" }
    }
    if (!(await isActive(target, ports)) || target.directories.get(path) !== loading) {
      return
    }
    target.directories.set(path, result)
    ports.redraw()
    if (result.kind !== "ready" || !restore) {
      return
    }
    await Promise.all(visibleEntries(result).map(async (entry) => {
      if (entry.kind === "dir" && restore.pages.has(entry.path)) {
        return loadDirectory(target, entry.path, ports, restore)
      }
      const preview = restore.preview
      if (entry.kind === "file" && preview?.path === entry.path && target.preview === preview) {
        return readPreview(target, preview, ports)
      }
    }))
  }

  async function loadTree(target: Tree, ports: FilePorts, restore?: Restoring): Promise<void> {
    await loadDirectory(target, "", ports, restore)
    if (tree === target && restore?.preview && target.preview === restore.preview) {
      // 消えたファイルや、再取得後のページにはないファイルは選択しない。
      target.preview = null
    }
  }

  async function refreshChanges(target: Tree, ports: FilePorts): Promise<void> {
    const request = Symbol()
    target.changeRequest = request
    let changes: FileChanges | null
    try {
      changes = await ports.files.fileChanges(target.root)
    } catch {
      changes = null
    }
    if (target.changeRequest !== request || !(await isActive(target, ports)) || target.changeRequest !== request) {
      return
    }
    target.changes = changes
    ports.redraw()
  }

  async function discover(ports: FilePorts, reload: boolean): Promise<void> {
    if (reload) {
      showEmpty("loading", ports)
    }
    const request = Symbol()
    discovery = request
    const scope = await readScope(ports.sources)
    if (discovery !== request) {
      return
    }
    if (!scope.id || !scope.cwd) {
      showEmpty("unavailable", ports)
      return
    }
    if (tree && !SessionScope.equals(tree.scope, scope)) {
      tree = null
      empty = "loading"
      ports.redraw()
    }

    let root: string | null
    try {
      root = await ports.files.worktreeRoot(scope.cwd)
    } catch {
      if (discovery === request) {
        showEmpty("unavailable", ports)
      }
      return
    }
    const active = await readScope(ports.sources)
    if (discovery !== request) {
      return
    }
    if (!SessionScope.equals(scope, active)) {
      showEmpty("unavailable", ports)
      return
    }
    if (root === null) {
      showEmpty("outside", ports)
      return
    }
    discovery = undefined
    if (tree?.root === root && SessionScope.equals(tree.scope, scope)) {
      return refreshChanges(tree, ports)
    }
    const saved = position
    position = null
    let restore: Restoring | undefined
    if (saved?.root === root && saved.sessionId === scope.id) {
      const preview: LoadingPreview | null = saved.previewPath ? { kind: "loading", path: saved.previewPath } : null
      restore = { pages: saved.pages, preview }
    }
    const next: Tree = { id: Symbol(), scope, root, directories: new Map(), preview: restore?.preview ?? null, changes: undefined }
    tree = next
    await Promise.all([loadTree(next, ports, restore), refreshChanges(next, ports)])
  }

  async function readPreview(target: Tree, loading: LoadingPreview, ports: FilePorts): Promise<void> {
    if (!(await isActive(target, ports)) || target.preview !== loading) {
      return
    }
    const { path } = loading
    let result: Preview
    try {
      result = { kind: "ready", path, value: await ports.files.preview(target.root, path) }
    } catch {
      result = { kind: "unavailable", path }
    }
    if (!(await isActive(target, ports)) || target.preview !== loading) {
      return
    }
    target.preview = result
    ports.redraw()
  }

  async function openPreview(target: Tree, path: string, ports: FilePorts): Promise<void> {
    if (target.preview?.path === path) {
      target.preview = null
      ports.redraw()
      return
    }
    const loading = { kind: "loading", path } as const
    target.preview = loading
    ports.redraw()
    return readPreview(target, loading, ports)
  }

  async function dispatch(action: FileTabAction, ports: FilePorts): Promise<void> {
    if (action.kind === "reload") {
      return discover(ports, true)
    }
    if (!tree || tree.id !== action.tree) {
      return
    }
    const { path } = action
    if (action.kind === "page") {
      const directory = tree.directories.get(path)
      if (directory?.kind !== "ready") {
        return
      }
      const offset = directory.offset + action.direction * DIRECTORY_PAGE_SIZE
      if (offset < 0 || offset >= directory.entries.length) {
        return
      }
      clearDescendants(tree, path)
      tree.directories.set(path, { ...directory, offset })
      ports.redraw()
      return
    }
    const directory = tree.directories.get(WorktreePath.parent(path))
    if (directory?.kind !== "ready") {
      return
    }
    const entry = visibleEntries(directory).find((candidate) => candidate.path === path)
    if (entry?.kind === "file") {
      return openPreview(tree, path, ports)
    }
    if (entry?.kind !== "dir") {
      return
    }
    if (tree.directories.has(path)) {
      clearDescendants(tree, path)
      tree.directories.delete(path)
      ports.redraw()
      return
    }
    return loadDirectory(tree, path, ports)
  }

  function snapshot(): FileTabSnapshot {
    if (!tree) {
      return { kind: empty }
    }
    const { id, root, directories, preview, changes } = tree
    return { kind: "ready", id, root, directories, preview, changes }
  }

  return { clear, suspend, snapshot, dispatch, refresh: (ports: FilePorts) => discover(ports, false) }
}
