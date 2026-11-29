import assert from "node:assert/strict"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { readUntrackedFiles } from "../read-worktree.ts"
import { initialize, runGit } from "./support/git-repository.ts"

test("指定フォルダ名をそのまま扱い、無視対象と別のフォルダを含めない", async (t) => {
  const root = initialize(t)
  writeFileSync(join(root, ".gitignore"), "*.ignored\n")
  const group = "drafts [new]"
  const other = "drafts n"
  mkdirSync(join(root, group))
  mkdirSync(join(root, other))
  writeFileSync(join(root, group, "new file.txt"), "untracked\n")
  writeFileSync(join(root, group, "local.ignored"), "ignored\n")
  writeFileSync(join(root, other, "outside.txt"), "untracked outside the requested folder\n")

  assert.deepEqual(await readUntrackedFiles(runGit, root, [group]), [`${group}/new file.txt`])
})
