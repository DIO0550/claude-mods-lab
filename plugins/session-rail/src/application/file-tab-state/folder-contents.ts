import { FileChanges, type WorktreeEntry } from "../../domain/worktree-files/worktree-files.ts"
import type { FileFolderSelection, WorktreeFileSources } from "./file-tab-state.ts"

export type FolderContents = Pick<FileFolderSelection, "path" | "filter"> & { entries: readonly WorktreeEntry[] }

export async function readFolderContents(
  { scope, root, path, filter }: FileFolderSelection,
  files: WorktreeFileSources,
): Promise<FolderContents | null> {
  if (!scope.cwd || await files.worktreeRoot(scope.cwd) !== root) {
    return null
  }
  if (filter === "all") {
    return { path, filter, entries: await files.directory(root, path) }
  }

  const [entries, changes] = await Promise.all([files.directory(root, path), files.fileChanges(root)])
  if (!changes) {
    return null
  }
  return { path, filter, entries: entries.filter((entry) => FileChanges.includesEntry(changes, entry)) }
}
