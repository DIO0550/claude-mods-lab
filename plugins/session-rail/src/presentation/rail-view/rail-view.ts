import type { RailSnapshot } from "../../application/rail-summary-state/rail-summary-state.ts"
import type { ContextUsage } from "../../domain/context-usage/context-usage.ts"
import type { RailSummary } from "../../domain/session-summary.ts"
import type { Checkout, WorktreeSummary } from "../../domain/worktree.ts"

type Section<Detail> = { label: string; compact: string; detail: Detail }

export type EnvironmentDetail = {
  name?: string
  facts: readonly { label: string; value: string }[]
  status?: string
}

export type ContextDetail =
  | { kind: "status"; message: string }
  | { kind: "measured"; percent: number; tokens: string }

export type LineDiff = { added: number; deleted: number }

export type ChangesDetail = {
  summary: string
  lineDiff?: LineDiff & { untracked: number }
  note?: string
}

function shortPath(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path
}

export function oneLine(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f-\u009f]/g, "�")
}

function section<Detail>(label: string, compact: string, detail: Detail): Section<Detail> {
  return { label, compact: oneLine(compact), detail }
}

function checkoutLabel(checkout: Checkout): string {
  return checkout.kind === "branch" ? checkout.name : `detached HEAD ${checkout.oid.slice(0, 7)}`
}

function presentEnvironment({ scope, worktree, repository }: RailSummary): Section<EnvironmentDetail> {
  const { cwd } = scope
  const facts = [{ label: "作業先", value: cwd ? oneLine(cwd) : "取得不可" }]
  if (worktree.kind !== "ready") {
    const reason = worktree.kind === "outside" ? "Git 管理外" : "Git 情報を取得できません"
    return section("環境", cwd ? `${shortPath(cwd)} · ${reason}` : reason, { facts, status: reason })
  }

  const name = repository?.name ?? shortPath(repository?.root ?? worktree.root)
  const checkout = checkoutLabel(worktree.checkout)
  facts.unshift({ label: worktree.checkout.kind === "detached" ? "参照" : "ブランチ", value: oneLine(checkout) })
  if (worktree.root !== cwd) {
    facts.push({ label: "worktree", value: oneLine(worktree.root) })
  }
  return section("環境", `${name} · ${checkout}`, { name: oneLine(name), facts })
}

function presentContext(context: ContextUsage): Section<ContextDetail> {
  if (context.kind === "unmeasured") {
    return section("コンテキスト", "未計測", { kind: "status", message: "未計測" })
  }
  if (context.kind === "unavailable") {
    return section("コンテキスト", "取得不可", { kind: "status", message: "取得不可" })
  }
  const tokens = `${context.tokens.toLocaleString("en-US")} / ${context.window.toLocaleString("en-US")} tokens`
  return section("コンテキスト", `${context.percent}%`, { kind: "measured", percent: context.percent, tokens })
}

function presentChanges(worktree: WorktreeSummary): Section<ChangesDetail> {
  if (worktree.kind === "outside") {
    return section("変更", "Git 管理外", { summary: "Git 管理外" })
  }
  if (worktree.kind === "unavailable") {
    return section("変更", "取得不可", { summary: "取得不可" })
  }
  const { changes } = worktree
  if (changes.kind === "clean") {
    return section("変更", "変更なし", { summary: "変更なし" })
  }
  if (changes.kind === "untracked-only") {
    return section("変更", `未追跡 ${changes.untracked}件`, { summary: `未コミット 0件 · 未追跡 ${changes.untracked}件` })
  }

  const { tracked, untracked, diff } = changes
  const summary = `未コミット ${tracked}件 · 未追跡 ${untracked}件`
  if (diff.kind === "unavailable") {
    return section("変更", summary, { summary, note: "行数を取得できません" })
  }
  if (diff.kind === "no-text") {
    const note = diff.binary > 0 ? `バイナリ ${diff.binary}件` : "テキストの行差分なし"
    return section("変更", summary, { summary, note })
  }

  const { added, deleted, binary } = diff
  return section("変更", `+${added} / −${deleted} · 未追跡 ${untracked}件`, {
    summary,
    lineDiff: { added, deleted, untracked },
    ...(binary > 0 ? { note: `バイナリ ${binary}件` } : {}),
  })
}

export function presentRail(snapshot: RailSnapshot): readonly [Section<EnvironmentDetail>, Section<ContextDetail>, Section<ChangesDetail>] {
  if (snapshot.kind === "pending") {
    const message = "読み込み中"
    return [
      section("環境", message, { facts: [], status: message }),
      section("コンテキスト", message, { kind: "status", message }),
      section("変更", message, { summary: message }),
    ]
  }
  const { summary } = snapshot
  return [presentEnvironment(summary), presentContext(summary.context), presentChanges(summary.worktree)]
}
