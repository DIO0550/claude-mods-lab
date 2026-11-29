import type { EngineInterface, FsEntry } from "claude-code"
import type { WorktreeFileSources } from "../../application/file-tab-state/file-tab-state.ts"
import { FileChanges, FilePreview, WorktreePath, type WorktreeEntry } from "../../domain/worktree-files/worktree-files.ts"
import { readUntrackedFiles } from "../git/read-worktree.ts"

type FileHost = Pick<EngineInterface, "fs" | "vcs" | "process">

function isWindowsPath(path: string): boolean {
  return /^[a-z]:[\\/]/i.test(path)
}

function isAbsolute(path: string): boolean {
  return isWindowsPath(path) || (path.startsWith("/") && !path.startsWith("//"))
}

async function localPath($: Pick<EngineInterface, "fs">, root: string, relative: string, kind: "file" | "dir"): Promise<string> {
  const windows = isWindowsPath(root)
  if (!isAbsolute(root) || !WorktreePath.isRelative(relative) || (windows && /[:\\]/.test(relative))) {
    throw new Error("invalid worktree path")
  }
  const base = windows ? root.replaceAll("\\", "/") : root
  const path = relative ? `${base.replace(/\/$/, "")}/${relative}` : base
  const { realPath, kind: actualKind, isLink } = await $.fs.stat(path, { resolve: true })
  const resolved = windows ? realPath?.replaceAll("\\", "/").toLowerCase() : realPath
  const expected = windows ? path.toLowerCase() : path
  if (actualKind !== kind || isLink || !realPath || resolved !== expected) {
    throw new Error("not a direct worktree entry")
  }
  return realPath
}

function folderEntries(entries: readonly FsEntry[], folder: string): WorktreeEntry[] {
  const observed: WorktreeEntry[] = []
  for (const { name, kind, isLink } of entries) {
    const path = WorktreePath.child(folder, name)
    if (path !== null) {
      observed.push({ name, path, kind: isLink ? "link" : kind })
    }
  }
  return observed.sort((a, b) => Number(b.kind === "dir") - Number(a.kind === "dir") || a.name.localeCompare(b.name))
}

export function createWorktreeFileSources($: FileHost): WorktreeFileSources {
  return {
    async worktreeRoot(cwd) {
      const copy = await $.vcs.detect({ path: cwd })
      if (!copy || copy.vcs !== "git") {
        return null
      }
      if (!isAbsolute(copy.root)) {
        throw new Error("invalid worktree root")
      }
      const stat = await $.fs.stat(copy.root, { resolve: true })
      if (stat.kind !== "dir" || !stat.realPath || !isAbsolute(stat.realPath)) {
        throw new Error("unavailable worktree")
      }
      return stat.realPath
    },
    async directory(root, relative) {
      const path = await localPath($, root, relative, "dir")
      return folderEntries(await $.fs.list(path), relative)
    },
    async preview(root, relative) {
      const path = await localPath($, root, relative, "file")
      const { base64 } = await $.fs.read(path, { as: "bytes", offset: 0, length: FilePreview.byteLimit + 1 })
      return FilePreview.fromBytes(Uint8Array.from(atob(base64), (character) => character.charCodeAt(0)))
    },
    async fileChanges(root) {
      const status = await $.vcs.status({ path: root, vcs: "git" })
      if (!status.changes) {
        return null
      }
      const grouped = status.changes
        .filter(({ path, state }) => state === "untracked" && path.endsWith("/"))
        .map(({ path }) => path.slice(0, -1))
        .filter((path) => path && WorktreePath.isRelative(path))
      if (grouped.length === 0) {
        return FileChanges.fromStatus(status.changes)
      }
      // 一括の未追跡フォルダだけを、無視設定を反映した個別のファイルパスで補う。
      const files = await readUntrackedFiles((args, cwd) => $.process.run(["git", "--no-optional-locks", ...args], {
        cwd,
        timeoutMs: 2500,
      }), root, grouped)
      const expanded = files?.map((path) => ({ path, state: "untracked" as const })) ?? []
      return FileChanges.fromStatus([...status.changes, ...expanded])
    },
  }
}
