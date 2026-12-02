import type { FolderContents } from "../../application/file-tab-state/folder-contents.ts"
import type { WorktreeEntry } from "../../domain/worktree-files/worktree-files.ts"
import { renderLeftSnapshot } from "../left-snapshot/left-snapshot.ts"

const SUFFIX = { dir: "/", file: "", link: " (リンク)", other: " (その他)" } satisfies Record<WorktreeEntry["kind"], string>

export function folderSnapshotLines(entries: readonly WorktreeEntry[]): string[] {
  return entries.map(({ name, kind }) => `${name}${SUFFIX[kind]}`)
}

export function renderFolderSnapshot({ path, filter, entries }: FolderContents, columns: number): string {
  const changedOnly = filter === "changed"
  const location = path ? `./${path}/` : "./"
  return renderLeftSnapshot({
    title: "フォルダ一覧",
    detail: changedOnly ? [location, "変更ありのみ"] : [location],
    sections: [{ empty: changedOnly ? "変更項目なし" : "空のフォルダ", lines: folderSnapshotLines(entries) }],
  }, columns)
}
