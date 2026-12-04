import { FileDiff } from "../../domain/worktree-files/file-diff.ts"
import type { FileIndex } from "../../domain/worktree-files/file-index.ts"
import { WorktreePath, type FilePreview } from "../../domain/worktree-files/worktree-files.ts"
import type { RunGit } from "./read-worktree.ts"

export async function readFileIndex(run: RunGit, root: string): Promise<FileIndex | null> {
  const result = await run(["ls-files", "-t", "--stage", "-z", "--cached", "--deleted", "--others", "--exclude-standard", "--"], root)
  if (result.exitCode !== 0 || (!result.isStdoutTruncated && result.stdout && !result.stdout.endsWith("\0"))) {
    return null
  }
  const paths = new Set<string>()
  const removed = new Set<string>()
  // NUL で終わらない最後のレコードは、出力制限にかかったファイル名かもしれない。
  for (const record of result.stdout.split("\0").slice(0, -1)) {
    if (record.startsWith("? ")) {
      paths.add(record.slice(2))
      continue
    }
    // 追跡中の通常ファイルだけを対象にする。シンボリックリンクや submodule は含めない。
    const tracked = /^([HMR]) 100(?:644|755) [0-9a-f]+ [0-3]\t([\s\S]+)$/.exec(record)
    if (tracked?.[1] === "R") {
      removed.add(tracked[2])
    } else if (tracked) {
      paths.add(tracked[2])
    }
  }
  return {
    paths: [...paths].filter((path) => path && WorktreePath.isRelative(path) && !removed.has(path)).sort(),
    partial: result.isStdoutTruncated,
  }
}

export async function readFileDiff(
  run: RunGit,
  root: string,
  path: string,
  preview: () => Promise<FilePreview | null>,
): Promise<FileDiff | null> {
  if (!path || !WorktreePath.isRelative(path)) {
    return null
  }
  const diff = ["--literal-pathspecs", "diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--no-relative", "--submodule=short"]
  const [staged, unstaged] = await Promise.all([
    run([...diff, "--cached", "--", path], root),
    run([...diff, "--", path], root),
  ])
  if (staged.exitCode !== 0 || unstaged.exitCode !== 0) {
    return null
  }
  if (!staged.stdout && !unstaged.stdout && !staged.isStdoutTruncated && !unstaged.isStdoutTruncated) {
    const untracked = await run(["--literal-pathspecs", "ls-files", "-z", "--others", "--exclude-standard", "--", path], root)
    if (untracked.exitCode === 0 && !untracked.isStdoutTruncated && untracked.stdout === path + "\0") {
      return FileDiff.untracked(await preview())
    }
  }
  return FileDiff.tracked(
    { text: staged.stdout, truncated: staged.isStdoutTruncated },
    { text: unstaged.stdout, truncated: unstaged.isStdoutTruncated },
  )
}
