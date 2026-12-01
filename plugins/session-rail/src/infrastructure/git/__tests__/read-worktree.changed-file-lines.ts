import assert from "node:assert/strict"
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { readChangedFileLines } from "../read-worktree.ts"
import { git, initialize, runGit, temporaryDirectory } from "./support/git-repository.ts"

test("指定されたリンク worktree 全体の変更を、サブディレクトリから取得する", async (t) => {
  const main = initialize(t)
  const checkout = join(temporaryDirectory(t), "別 worktree")
  git(main, "worktree", "add", "-qb", "feature/rail", checkout)
  const nested = join(checkout, "source")
  mkdirSync(nested)
  writeFileSync(join(checkout, "note.txt"), "updated")
  rmSync(join(checkout, "data.bin"))
  writeFileSync(join(nested, "追加.txt"), "new")
  git(checkout, "add", "source/追加.txt")
  writeFileSync(join(nested, "draft\nfile.txt"), "untracked")

  assert.deepEqual(await readChangedFileLines(runGit, nested), [
    " D data.bin",
    " M note.txt",
    "A  source/追加.txt",
    '?? "source/draft\\nfile.txt"',
  ])
  assert.deepEqual(await readChangedFileLines(runGit, main), [])
})

test("Git 管理外や結果の切り詰めを変更なしと扱わない", async (t) => {
  assert.equal(await readChangedFileLines(runGit, temporaryDirectory(t)), null)
  const run = async () => ({ stdout: " M partial", stderr: "", exitCode: 0, isStdoutTruncated: true })
  assert.equal(await readChangedFileLines(run, "/project"), null)
})
