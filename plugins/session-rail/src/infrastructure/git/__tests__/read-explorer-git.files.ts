import assert from "node:assert/strict"
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { FileIndex } from "../../../domain/worktree-files/file-index.ts"
import { FilePreview } from "../../../domain/worktree-files/worktree-files.ts"
import { readFileDiff, readFileIndex } from "../read-explorer-git.ts"
import { git, initialize, runGit } from "./support/git-repository.ts"

test("検索は worktree 全体の追跡・未追跡ファイルを対象にし、無視設定と削除を反映する", async (t) => {
  const root = initialize(t)
  mkdirSync(join(root, "deep path"))
  writeFileSync(join(root, "deep path", "note.txt"), "new")
  writeFileSync(join(root, "note-new.txt"), "near")
  writeFileSync(join(root, "deep path", "日本語\tname.md"), "name")
  writeFileSync(join(root, "ignore.tmp"), "ignored")
  writeFileSync(join(root, ".gitignore"), "*.tmp\n")
  symlinkSync("note.txt", join(root, "link.txt"))
  git(root, "add", "link.txt")
  rmSync(join(root, "rename.txt"))

  const index = await readFileIndex(runGit, root)
  assert.ok(index)
  assert.equal(index.partial, false)
  assert.deepEqual(FileIndex.find(index, "NOTE.TXT"), ["deep path/note.txt", "note.txt"])
  assert.deepEqual(FileIndex.find(index, "deep path 日本語"), ["deep path/日本語\tname.md"])
  assert.deepEqual(FileIndex.find(index, "deep path/note"), ["deep path/note.txt"])
  assert.deepEqual(FileIndex.find(index, "note"), ["deep path/note.txt", "note-new.txt", "note.txt"])
  for (const absent of ["ignore.tmp", "rename.txt", "link.txt", ".git/config"]) {
    assert.ok(!index.paths.includes(absent), absent)
  }
})

test("途中で切れた Git のレコードを検索結果にしない", async () => {
  const run = async () => ({ exitCode: 0, stderr: "", stdout: "? safe.txt\0? incomplete", isStdoutTruncated: true })
  assert.deepEqual(await readFileIndex(run, "/repo"), { paths: ["safe.txt"], partial: true })
})

test("ステージ済みと未ステージの差分を実 Git から読み分け、別ファイルや glob は含めない", async (t) => {
  const root = initialize(t)
  const path = ":(glob)*.txt"
  writeFileSync(join(root, path), "staged\n")
  git(root, "add", "--", "./" + path)
  writeFileSync(join(root, path), "unstaged\n")
  writeFileSync(join(root, "note.txt"), "other change\n")

  const diff = await readFileDiff(runGit, root, path, async () => assert.fail("tracked file"))
  assert.ok(diff?.kind === "tracked")
  assert.ok(diff.staged.lines.includes("+staged"))
  assert.ok(diff.unstaged.lines.includes("-staged"))
  assert.ok(diff.unstaged.lines.includes("+unstaged"))
  assert.ok(!diff.unstaged.lines.includes("+other change"))
  assert.match(git(root, "status", "--short"), /AM /)
})

test("削除・バイナリ・未追跡・差分なしを区別する", async (t) => {
  const root = initialize(t)
  const noPreview = async () => assert.fail("no preview")
  rmSync(join(root, "rename.txt"))
  writeFileSync(join(root, "data.bin"), Buffer.from([0, 1, 255]))
  writeFileSync(join(root, "new.txt"), "new draft\n")

  const deleted = await readFileDiff(runGit, root, "rename.txt", noPreview)
  assert.ok(deleted?.kind === "tracked" && deleted.unstaged.lines.includes("-rename me"))
  const binary = await readFileDiff(runGit, root, "data.bin", noPreview)
  assert.ok(binary?.kind === "tracked" && binary.unstaged.lines.some((line) => line.startsWith("Binary files")))
  const untracked = await readFileDiff(runGit, root, "new.txt", async () => FilePreview.fromBytes(Buffer.from("new draft\n")))
  assert.deepEqual(untracked, { kind: "untracked", content: { lines: ["+new draft"], truncated: false } })
  const clean = await readFileDiff(runGit, root, "note.txt", noPreview)
  assert.deepEqual(clean, { kind: "tracked", staged: { lines: [], truncated: false }, unstaged: { lines: [], truncated: false } })
})
