import { LocalChanges, type DiffTotals } from "../../domain/local-changes/local-changes.ts"
import { Checkout, WorktreeSummary } from "../../domain/worktree.ts"

type GitOutput = {
  exitCode: number
  stdout: string
  stderr: string
  isStdoutTruncated: boolean
}

export type RunGit = (args: readonly string[], cwd: string) => Promise<GitOutput>

type Status = {
  checkout: Checkout
  oid: string | null
  tracked: number
  untracked: number
}

function nulRecords(stdout: string): string[] | null {
  if (stdout === "") {
    return []
  }
  if (!stdout.endsWith("\0")) {
    return null
  }
  return stdout.slice(0, -1).split("\0")
}

function parseStatus(stdout: string): Status | null {
  const records = nulRecords(stdout)
  if (!records) {
    return null
  }

  let branch = ""
  let oid = ""
  let tracked = 0
  let untracked = 0
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index] ?? ""
    if (record.startsWith("# branch.head ")) {
      branch = record.slice("# branch.head ".length)
      continue
    }
    if (record.startsWith("# branch.oid ")) {
      oid = record.slice("# branch.oid ".length)
      continue
    }
    if (record.startsWith("# ") || record.startsWith("! ")) {
      continue
    }
    if (record.startsWith("? ")) {
      untracked += 1
      continue
    }
    if (record.startsWith("2 ")) {
      // 名前変更・コピーの旧パスは、状態のない別レコードとして続く。
      if (!records[index + 1]) {
        return null
      }
      index += 1
      tracked += 1
      continue
    }
    if (record.startsWith("1 ") || record.startsWith("u ")) {
      tracked += 1
      continue
    }
    return null
  }

  if (!branch || !/^(?:\(initial\)|[0-9a-f]{40}|[0-9a-f]{64})$/.test(oid)) {
    return null
  }
  const head = oid === "(initial)" ? null : oid
  if (branch === "(detached)") {
    if (head === null) {
      return null
    }
    return { checkout: Checkout.detached(head), oid: head, tracked, untracked }
  }
  return { checkout: Checkout.branch(branch), oid: head, tracked, untracked }
}

function parseNumstat(stdout: string): DiffTotals | null {
  const records = nulRecords(stdout)
  if (!records) {
    return null
  }

  const changes = { added: 0, deleted: 0, binary: 0 }
  for (let index = 0; index < records.length; index += 1) {
    const row = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(records[index] ?? "")
    if (!row) {
      return null
    }
    if (row[3] === "") {
      if (!records[index + 1] || !records[index + 2]) {
        return null
      }
      index += 2
    }
    if (row[1] === "-" && row[2] === "-") {
      changes.binary += 1
      continue
    }
    const added = Number(row[1])
    const deleted = Number(row[2])
    if (!Number.isSafeInteger(added) || !Number.isSafeInteger(deleted)) {
      return null
    }
    changes.added += added
    changes.deleted += deleted
  }
  return changes
}

function succeeded(result: GitOutput): boolean {
  return result.exitCode === 0 && !result.isStdoutTruncated
}

export async function readChangedFileLines(run: RunGit, cwd: string): Promise<readonly string[] | null> {
  try {
    // porcelain v1 の引用を使い、改行を含むファイル名も 1 行のまま表示する。
    const result = await run(["-c", "core.quotepath=false", "status", "--porcelain=v1", "--untracked-files=all"], cwd)
    if (!succeeded(result)) {
      return null
    }
    return result.stdout === "" ? [] : result.stdout.replace(/\r?\n$/, "").split("\n")
  } catch {
    return null
  }
}

export async function readUntrackedFiles(run: RunGit, cwd: string, folders: readonly string[]): Promise<readonly string[] | null> {
  if (folders.length === 0) {
    return []
  }
  try {
    const result = await run(["--literal-pathspecs", "ls-files", "--others", "--exclude-standard", "-z", "--", ...folders], cwd)
    return succeeded(result) ? nulRecords(result.stdout) : null
  } catch {
    return null
  }
}

async function readDiffTotals(run: RunGit, cwd: string, status: Status): Promise<DiffTotals | null> {
  if (status.tracked === 0 || status.oid === null) {
    return null
  }

  try {
    const diff = await run(["diff", "--no-ext-diff", "--no-textconv", "--numstat", "-z", status.oid, "--"], cwd)
    return succeeded(diff) ? parseNumstat(diff.stdout) : null
  } catch {
    return null
  }
}

async function checkoutMatches(run: RunGit, cwd: string, status: Status): Promise<boolean> {
  if (status.oid === null) {
    return true
  }
  const revision = await run(["rev-parse", "HEAD", "--symbolic-full-name", "HEAD"], cwd)
  const { checkout } = status
  const expectedBranch = checkout.kind === "detached" ? "HEAD" : `refs/heads/${checkout.name}`
  const [oid, branch] = revision.stdout.trimEnd().split(/\r?\n/)
  return succeeded(revision) && oid === status.oid && branch === expectedBranch
}

export async function readWorktree(run: RunGit, cwd: string): Promise<WorktreeSummary> {
  try {
    const rootResult = await run(["rev-parse", "--show-toplevel"], cwd)
    if (rootResult.exitCode !== 0 && /not a git repository|must be run in a work tree/.test(rootResult.stderr)) {
      return WorktreeSummary.outside()
    }
    const root = rootResult.stdout.replace(/\r?\n$/, "")
    if (!succeeded(rootResult) || !root) {
      return WorktreeSummary.unavailable()
    }

    const statusResult = await run(["status", "--porcelain=v2", "--branch", "--no-ahead-behind", "--untracked-files=all", "-z"], root)
    const status = succeeded(statusResult) ? parseStatus(statusResult.stdout) : null
    if (!status) {
      return WorktreeSummary.unavailable()
    }

    const totals = await readDiffTotals(run, root, status)
    // 同じコミットを指す別ブランチへの切り替えも検出する。
    if (!(await checkoutMatches(run, root, status))) {
      return WorktreeSummary.unavailable()
    }

    const changes = LocalChanges.fromCounts(status, totals)
    return WorktreeSummary.ready(root, status.checkout, changes)
  } catch {
    return WorktreeSummary.unavailable()
  }
}
