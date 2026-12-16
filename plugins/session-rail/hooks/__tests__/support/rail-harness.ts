import assert from "node:assert/strict"
import type { AgentInfo, BoxProps, CommandRunArgs, CommandRunResult, CommandSpec, FsBytes, FsEntry, FsReadBytesOptions, FsStat, FsStatOptions, On, PaneOpenArgs, SessionContextBreakdown, SessionUsage, SessionUsageArgs, TextProps, UiFocusArgs, UiOpenResult, VcsDetectInput, VcsStatusInput, VcsStatusResult, VcsWorkingCopy } from "claude-code"
import { register } from "../../register.ts"

export const PANE_ID = "claude-mods-lab-session-rail"
const OID = "a".repeat(40)
export const CWD = "/workspace/rail-worktree/src"
export const ROOT = "/workspace/rail-worktree"

type Tree = Pick<BoxProps, "flexDirection" | "borderStyle" | "borderColor" | "gap" | "marginBottom" | "marginLeft" | "marginTop" | "minWidth" | "paddingX" | "width" | "height" | "overflow" | "flexShrink"> & Pick<TextProps, "backgroundColor" | "color" | "dimColor" | "underline" | "weight" | "wrap"> & {
  type: "Box" | "Text" | "Button" | "Link" | "Input"
  children?: readonly (Tree | string)[]
  key?: string
  label?: string
  href?: string
  value?: string
  onPress?: () => void | Promise<void>
  onInput?: (value: string) => void
  onSubmit?: (value: string) => void
}

type Hook = (
  api: ReturnType<typeof createApi>,
  event: Record<string, unknown>,
  next: (event: Record<string, unknown>) => unknown,
) => unknown

function createApi(openResult: UiOpenResult) {
  const commands: CommandSpec[] = []
  const openPanes = new Set<string>()
  const opens: PaneOpenArgs[] = []
  const closes: string[] = []
  const redraws: string[] = []
  const gitCalls: Array<{ args: readonly string[]; cwd?: string }> = []
  const ghCalls: typeof gitCalls = []
  const commandRuns: CommandRunArgs[] = []
  const focusCalls: UiFocusArgs[] = []
  const toasts: string[] = []
  const agentListCalls: string[] = []
  const viewChanges: (string | undefined)[] = []
  const usageCalls: (SessionUsageArgs | undefined)[] = []
  const output = (stdout: string) => ({ stdout, stderr: "", exitCode: 0, isStdoutTruncated: false, isStderrTruncated: false })
  const sessionState = {
    id: "session-a",
    cwd: CWD,
    branch: "feature/rail",
    usage: { tokens: 42_000, window: 200_000, percent: 21 },
    breakdown: undefined as SessionContextBreakdown | undefined,
    gh: { ...output(""), exitCode: 1, stderr: 'no pull requests found for branch "feature/rail"' },
    agents: [] as AgentInfo[],
  }

  return {
    commands,
    openPanes,
    opens,
    closes,
    redraws,
    gitCalls,
    ghCalls,
    commandRuns,
    focusCalls,
    toasts,
    agentListCalls,
    viewChanges,
    usageCalls,
    sessionState,
    session: {
      async id() { return sessionState.id },
      async cwd() { return sessionState.cwd },
      async repo() { return { name: null, root: "/workspace/project" } },
      async usage(args?: SessionUsageArgs): Promise<SessionUsage> {
        usageCalls.push(args)
        const context = args?.breakdown ? { ...sessionState.usage, breakdown: sessionState.breakdown } : sessionState.usage
        return { startedAt: 0, rateLimits: [], context }
      },
    },
    agent: {
      async list(): Promise<AgentInfo[]> {
        agentListCalls.push(sessionState.id)
        return sessionState.agents
      },
    },
    env: {
      async get(_name: string): Promise<string | undefined> {
        return undefined
      },
    },
    fs: {
      async stat(_path: string, _options?: FsStatOptions): Promise<FsStat> {
        throw new Error("stat unavailable")
      },
      async list(_path: string): Promise<FsEntry[]> {
        return []
      },
      async read(_path: string, _options: FsReadBytesOptions): Promise<FsBytes> {
        throw new Error("read unavailable")
      },
    },
    vcs: {
      async detect(_input: VcsDetectInput): Promise<VcsWorkingCopy | null> {
        return null
      },
      async status(_input: VcsStatusInput): Promise<VcsStatusResult> {
        return { unknown: "status unavailable" }
      },
    },
    process: {
      async run(args: readonly string[], options: { cwd?: string; stdin?: string }) {
        if (args[0] === "gh") {
          ghCalls.push({ args, cwd: options.cwd })
          return sessionState.gh
        }
        gitCalls.push({ args, cwd: options.cwd })
        if (args.includes("--show-toplevel")) {
          const root = options.cwd === CWD ? ROOT : options.cwd ?? ROOT
          if (args.includes("--symbolic-full-name")) {
            return output(`${root}\nrefs/heads/${sessionState.branch}\n`)
          }
          return output(`${root}\n`)
        }
        if (args.includes("--porcelain=v2")) {
          return output([`# branch.oid ${OID}`, `# branch.head ${sessionState.branch}`, "1 .M fake", "? new.txt", ""].join("\0"))
        }
        if (args.includes("--numstat")) {
          return output("2\t1\tsample.txt\0")
        }
        assert.ok(args.includes("--symbolic-full-name"))
        return output(`${OID}\nrefs/heads/${sessionState.branch}\n`)
      },
    },
    command: {
      async register(spec: CommandSpec) {
        commands.push(spec)
        return { command: spec.name }
      },
      async run(args: CommandRunArgs): Promise<CommandRunResult> {
        commandRuns.push(args)
        return {}
      },
    },
    ui: {
      async focus(args: UiFocusArgs) {
        focusCalls.push(args)
        return {}
      },
      async panes() {
        return [...openPanes].map((id) => ({ id, isPlaced: openResult.isPlaced }))
      },
      async open(args: PaneOpenArgs) {
        opens.push(args)
        openPanes.add(args.id)
        return openResult
      },
      async close({ id }: { id: string }) {
        closes.push(id)
        openPanes.delete(id)
      },
      invalidate(event: string) {
        redraws.push(event)
      },
      toast(message: string) {
        toasts.push(message)
      },
      async view({ agentId }: { agentId?: string }) {
        viewChanges.push(agentId)
      },
      resolve() {
        return {
          Box: (props: Omit<Tree, "type">): Tree => ({ type: "Box", ...props }),
          Text: (props: Omit<Tree, "type">): Tree => ({ type: "Text", ...props }),
          Button: (props: Omit<Tree, "type">): Tree => ({ type: "Button", ...props }),
          Link: (props: Omit<Tree, "type">): Tree => ({ type: "Link", ...props }),
          Input: (props: Omit<Tree, "type">): Tree => ({ type: "Input", ...props }),
        }
      },
    },
  }
}

export function harness(openResult: UiOpenResult = { isPlaced: true }) {
  const api = createApi(openResult)
  const hooks = new Map<string, { selector?: Record<string, string>; handle: Hook }>()
  const on = (event: string, selectorOrHook: Record<string, string> | Hook, handle?: Hook) => {
    if (typeof selectorOrHook === "function") {
      hooks.set(event, { handle: selectorOrHook })
      return
    }
    assert.ok(handle)
    hooks.set(event, { selector: selectorOrHook, handle })
  }
  register(on as unknown as On)

  async function renderTree(placement: "dock" | "inline", columns?: number): Promise<Tree> {
    const hook = hooks.get("ui.render")
    assert.ok(hook)
    return await hook.handle(api, paneRender(placement, columns), () => undefined) as Tree
  }

  return {
    api,
    hooks,
    renderTree,
    async render(placement: "dock" | "inline") {
      return lines(await renderTree(placement))
    },
    async buttonPress(key: string, placement: "dock" | "inline" = "dock") {
      const button = findElement(await renderTree(placement), "Button", key)
      assert.ok(button?.onPress, `missing button ${key}`)
      return button.onPress
    },
    async input(key: string, placement: "dock" | "inline" = "dock") {
      const element = findElement(await renderTree(placement), "Input", key)
      assert.ok(element?.onInput && element.onSubmit, `missing input ${key}`)
      return { value: element.value, change: element.onInput, submit: element.onSubmit }
    },
    async fire(event: string, input: Record<string, unknown>) {
      const hook = hooks.get(event)
      assert.ok(hook, `missing hook for ${event}`)
      return hook.handle(api, input, (forwarded) => ({ forwarded }))
    },
  }
}

function lines(tree: Tree): string[] {
  if ((tree.type === "Button" || tree.type === "Link") && tree.label) {
    return [tree.label]
  }
  const text = (tree.children ?? []).flatMap((child) => typeof child === "string" ? [child] : lines(child))
  return tree.type === "Text" ? [text.join("")] : text
}

export function nodes(tree: Tree): Tree[] {
  return [tree, ...(tree.children ?? []).flatMap((child) => typeof child === "string" ? [] : nodes(child))]
}

export function textNodes(tree: Tree): Tree[] {
  return nodes(tree).filter(({ type }) => type === "Text")
}

function findElement(tree: Tree, type: Tree["type"], key: string): Tree | undefined {
  if (tree.type === type && tree.key === key) {
    return tree
  }
  for (const child of tree.children ?? []) {
    if (typeof child === "string") {
      continue
    }
    const element = findElement(child, type, key)
    if (element) {
      return element
    }
  }
}

export function paneRender(placement: "dock" | "inline", bodyColumns = 42) {
  return { requestId: PANE_ID, surface: "terminal", props: { placement, bodyColumns } }
}
