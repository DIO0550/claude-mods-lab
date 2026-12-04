function isFileName(name: string): boolean {
  return name.length > 0 && name !== "." && name !== ".." && name.toLowerCase() !== ".git" && !/[\/\0]/.test(name)
}

export const WorktreePath = {
  isRelative(path: string): boolean {
    return path === "" || path.split("/").every(isFileName)
  },
  child(parent: string, name: string): string | null {
    if (!isFileName(name)) {
      return null
    }
    return parent ? `${parent}/${name}` : name
  },
  includes(folder: string, path: string): boolean {
    return folder === "" || path === folder || path.startsWith(`${folder}/`)
  },
  parent(path: string): string {
    return path.slice(0, Math.max(0, path.lastIndexOf("/")))
  },
}

export type WorktreeEntry = { path: string; name: string; kind: "dir" | "file" | "link" | "other" }
export type ChangeState = "modified" | "added" | "deleted" | "untracked" | "conflict"

export type FileChanges = {
  paths: ReadonlyMap<string, ChangeState>
  folders: ReadonlySet<string>
  untrackedFolders: ReadonlySet<string>
}

export const FileChanges = {
  fromStatus(changes: readonly { path: string; state: ChangeState }[]): FileChanges {
    const paths = new Map<string, ChangeState>()
    const folders = new Set<string>()
    const untrackedFolders = new Set<string>()
    for (const { path: reportedPath, state } of changes) {
      // Git は未追跡のフォルダを末尾の / 付きでまとめることがある。
      const path = reportedPath.replace(/\/$/, "")
      if (!path || !WorktreePath.isRelative(path)) {
        continue
      }
      const grouped = reportedPath.endsWith("/")
      if (grouped && state === "untracked") {
        untrackedFolders.add(path)
      } else if (!grouped) {
        paths.set(path, state)
      }
      for (let folder = grouped ? path : WorktreePath.parent(path); folder; folder = WorktreePath.parent(folder)) {
        folders.add(folder)
      }
    }
    return { paths, folders, untrackedFolders }
  },
  includesEntry(changes: FileChanges, entry: WorktreeEntry): boolean {
    return changes.paths.has(entry.path) || (entry.kind === "dir" && changes.folders.has(entry.path))
  },
}

export type FilePreview = { kind: "text"; lines: readonly string[]; truncated: boolean } | { kind: "not-text" }

const BYTE_LIMIT = 4096
const LINE_LIMIT = 40

function previewEnd(bytes: Uint8Array): number {
  if (bytes.length <= BYTE_LIMIT) {
    return bytes.length
  }
  // 上限の次が UTF-8 の継続バイトなら、途中で切れた文字を表示に含めない。
  let end = BYTE_LIMIT
  while (end > BYTE_LIMIT - 3 && (bytes[end] & 0xc0) === 0x80) {
    end -= 1
  }
  return end
}

export const FilePreview = {
  byteLimit: BYTE_LIMIT,
  fromBytes(bytes: Uint8Array): FilePreview {
    const partial = bytes.length > BYTE_LIMIT
    try {
      // Mod の TextDecoder に fatal オプションがないため、不正な UTF-8 を検出できるデコードを使う。
      const escaped = Array.from(bytes.subarray(0, previewEnd(bytes)), (byte) => `%${byte.toString(16).padStart(2, "0")}`).join("")
      const text = decodeURIComponent(escaped).replace(/^\uFEFF/, "")
      if (text.includes("\0")) {
        return { kind: "not-text" }
      }
      const lines = text.split(/\r\n|\n|\r/)
      if (lines.at(-1) === "") {
        lines.pop()
      }
      return { kind: "text", lines: lines.slice(0, LINE_LIMIT), truncated: partial || lines.length > LINE_LIMIT }
    } catch {
      return { kind: "not-text" }
    }
  },
}
