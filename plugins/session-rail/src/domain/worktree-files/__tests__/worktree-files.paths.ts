import assert from "node:assert/strict"
import test from "node:test"
import { FileChanges, WorktreePath } from "../worktree-files.ts"

test("worktree の相対パスは Git 内部や親を参照せず、名前を元のまま保持する", () => {
  assert.equal(WorktreePath.child("src", "  日本語.txt "), "src/  日本語.txt ")
  assert.equal(WorktreePath.child("", ".Git"), null)
  assert.equal(WorktreePath.child("src", "nested/file"), null)
  assert.equal(WorktreePath.child("src", "a\0b"), null)
  for (const path of ["/outside", "../file", "src/../file", "src/./file", "src//file", "src/.git/config"]) {
    assert.equal(WorktreePath.isRelative(path), false, path)
  }
  assert.equal(WorktreePath.isRelative(""), true)
  assert.equal(WorktreePath.includes("src", "src-extra/file"), false)
  assert.equal(WorktreePath.includes("src", "src/file"), true)
})

test("Git のマークを相対パスに対応させ、変更されたファイルの祖先を含める", () => {
  const changes = FileChanges.fromStatus([
    { path: "src/deep/file name.ts", state: "modified" },
    { path: "src/new folder/", state: "untracked" },
    { path: "docs/deleted.md", state: "deleted" },
    { path: ".git/config", state: "added" },
  ])
  assert.deepEqual([...changes.paths], [
    ["src/deep/file name.ts", "modified"], ["src/new folder", "untracked"], ["docs/deleted.md", "deleted"],
  ])
  assert.deepEqual([...changes.folders], ["src/deep", "src", "docs"])
})

test("変更のある項目とその親フォルダを区別し、似た名前の別の項目は含めない", () => {
  const changes = FileChanges.fromStatus([
    { path: "src/deep/main.ts", state: "modified" },
    { path: "src/new/", state: "untracked" },
    { path: "link", state: "added" },
  ])
  assert.equal(FileChanges.includesEntry(changes, { path: "src", name: "src", kind: "dir" }), true)
  assert.equal(FileChanges.includesEntry(changes, { path: "src/deep", name: "deep", kind: "dir" }), true)
  assert.equal(FileChanges.includesEntry(changes, { path: "src/deep/main.ts", name: "main.ts", kind: "file" }), true)
  assert.equal(FileChanges.includesEntry(changes, { path: "src/new", name: "new", kind: "dir" }), true)
  assert.equal(FileChanges.includesEntry(changes, { path: "link", name: "link", kind: "link" }), true)
  assert.equal(FileChanges.includesEntry(changes, { path: "src/deep/other.ts", name: "other.ts", kind: "file" }), false)
  assert.equal(FileChanges.includesEntry(changes, { path: "src-extra", name: "src-extra", kind: "dir" }), false)
  assert.equal(FileChanges.includesEntry(changes, { path: "src", name: "src", kind: "file" }), false)
})
