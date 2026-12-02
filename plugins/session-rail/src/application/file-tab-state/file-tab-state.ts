import { SessionScope } from "../../domain/session-summary.ts"
import { FileChanges, WorktreePath, type FilePreview, type WorktreeEntry } from "../../domain/worktree-files/worktree-files.ts"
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
type PendingDirectory = { kind: "loading"; offset: number } | { kind: "unavailable" }
type Directory = PendingDirectory | (ReadyDirectory & { allEntries: readonly WorktreeEntry[] })
type FileFilter = "all" | "changed"
export type FileFolderSelection = { scope: SessionScope; root: string; path: string; filter: FileFilter }
type LoadingPreview = { kind: "loading"; path: string }
type Preview = LoadingPreview | ({ path: string } & ({ kind: "unavailable" } | { kind: "ready"; value: FilePreview }))
type PagePosition = { offset: number; firstPath?: string }
type FileTabPosition = {
  sessionId: SessionScope["id"]
  root: string
  filter: FileFilter
  pages: ReadonlyMap<string, PagePosition>
  previewPath: string | null
}
type Restoring = Pick<FileTabPosition, "filter" | "pages"> & { preview: LoadingPreview | null }

type Tree = {
  id: symbol
  scope: SessionScope
  root: string
  filter: FileFilter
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
  filter: FileFilter
  directories: ReadonlyMap<string, ReadyDirectory | PendingDirectory>
  preview: Preview | null
  changes: FileChanges | null | undefined
}

export type FileTabAction =
  | { kind: "reload" }
  | { kind: "toggle-filter"; tree: symbol }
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

function pageStart(index: number): number {
  return Math.floor(Math.max(0, index) / DIRECTORY_PAGE_SIZE) * DIRECTORY_PAGE_SIZE
}

function fullListOffset(entries: readonly WorktreeEntry[], folder: string, restore: Restoring): number {
  // 絞り込み前後でページ番号は対応しない。選択、展開、直前の先頭行の順にパスで探す。
  const preview = restore.preview?.path
  const selected = preview ? entries.findIndex((entry) => WorktreePath.includes(entry.path, preview)) : -1
  if (selected >= 0) {
    return pageStart(selected)
  }
  const expanded = entries.findIndex((entry) => entry.kind === "dir" && restore.pages.has(entry.path))
  if (expanded >= 0) {
    return pageStart(expanded)
  }
  const saved = restore.pages.get(folder)
  const first = entries.findIndex((entry) => entry.path === saved?.firstPath)
  return first >= 0 ? pageStart(first) : saved?.offset ?? 0
}

function loadedDirectory(tree: Tree, allEntries: readonly WorktreeEntry[], offset: number): Directory {
  const { changes, filter } = tree
  const entries = filter === "changed" && changes ? allEntries.filter((entry) => FileChanges.includesEntry(changes, entry)) : allEntries
  const lastOffset = pageStart(entries.length - 1)
  return { kind: "ready", allEntries, entries, offset: Math.min(offset, lastOffset) }
}

function visibleEntry(tree: Tree, path: string): WorktreeEntry | undefined {
  const directory = tree.directories.get(WorktreePath.parent(path))
  if (directory?.kind !== "ready") {
    return undefined
  }
  return visibleEntries(directory).find((entry) => entry.path === path)
}

function applyFilter(tree: Tree, resetPage: boolean): void {
  // 親を開いてから子を読み込むため、親のページの更新が先に適用される。
  for (const [path, directory] of tree.directories) {
    if (path && !visibleEntry(tree, path)) {
      tree.directories.delete(path)
      continue
    }
    if (directory.kind === "ready") {
      tree.directories.set(path, loadedDirectory(tree, directory.allEntries, resetPage ? 0 : directory.offset))
    }
  }
  if (tree.preview && !visibleEntry(tree, tree.preview.path)) {
    tree.preview = null
  }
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
    // 絞り込みを復元するために Git を待っている間は、保存済みの位置を残す。
    if (tree?.directories.size) {
      const { scope, root, filter, directories, preview } = tree
      const pages = new Map(Array.from(directories, ([path, directory]) => [path, {
        offset: directory.kind === "unavailable" ? 0 : directory.offset,
        firstPath: directory.kind === "ready" ? directory.entries[directory.offset]?.path : undefined,
      }]))
      // フォルダの一覧とファイル本文は残さず、戻るときに現在の内容を読み直す。
      position = { sessionId: scope.id, root, filter, pages, previewPath: preview?.path ?? null }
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
    const loading = { kind: "loading", offset: restore?.pages.get(path)?.offset ?? 0 } as const
    target.directories.set(path, loading)
    ports.redraw()
    if (!(await isActive(target, ports)) || target.directories.get(path) !== loading) {
      return
    }
    let entries: readonly WorktreeEntry[] | null
    try {
      entries = await ports.files.directory(target.root, path)
    } catch {
      entries = null
    }
    if (!(await isActive(target, ports)) || target.directories.get(path) !== loading) {
      return
    }
    let offset = loading.offset
    if (entries && target.filter === "all" && restore?.filter === "changed") {
      offset = fullListOffset(entries, path, restore)
    }
    const result: Directory = entries ? loadedDirectory(target, entries, offset) : { kind: "unavailable" }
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
    target.preview = restore?.preview ?? null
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
    if (target.filter === "changed") {
      if (!changes) {
        target.filter = "all"
      }
      applyFilter(target, !changes)
    }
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
      if (tree.filter === "changed" && tree.changes === undefined) {
        // 絞り込みを復元するための最初の状態取得を待つ。
        return
      }
      return refreshChanges(tree, ports)
    }
    const saved = position
    let filter: FileFilter = "all"
    let restore: Restoring | undefined
    if (saved?.root === root && saved.sessionId === scope.id) {
      const preview: LoadingPreview | null = saved.previewPath ? { kind: "loading", path: saved.previewPath } : null
      restore = { filter: saved.filter, pages: saved.pages, preview }
      filter = saved.filter
    }
    position = filter === "changed" ? saved : null
    const next: Tree = { id: Symbol(), scope, root, filter, directories: new Map(), preview: null, changes: undefined }
    tree = next
    if (filter === "changed") {
      // 絞り込み後のページは、新しい変更印を取得してから復元する。
      ports.redraw()
      await refreshChanges(next, ports)
      if (tree !== next) {
        return
      }
      position = null
      return loadTree(next, ports, restore)
    }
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
    if (action.kind === "toggle-filter") {
      if (!tree.changes) {
        return
      }
      tree.filter = tree.filter === "all" ? "changed" : "all"
      applyFilter(tree, true)
      ports.redraw()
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
    const entry = visibleEntry(tree, path)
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
    const { id, root, filter, preview, changes } = tree
    const directories = new Map<string, ReadyDirectory | PendingDirectory>()
    for (const [path, directory] of tree.directories) {
      if (directory.kind === "ready") {
        const { kind, entries, offset } = directory
        directories.set(path, { kind, entries, offset })
        continue
      }
      directories.set(path, directory)
    }
    return { kind: "ready", id, root, filter, directories, preview, changes }
  }

  function openedFolder(id: symbol, path: string): FileFolderSelection | null {
    if (!tree || tree.id !== id || tree.directories.get(path)?.kind !== "ready") {
      return null
    }
    return { scope: tree.scope, root: tree.root, path, filter: tree.filter }
  }

  return { clear, suspend, snapshot, openedFolder, dispatch, refresh: (ports: FilePorts) => discover(ports, false) }
}
