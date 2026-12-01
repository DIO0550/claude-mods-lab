import { harness } from "./rail-harness.ts"

export const response = (stdout: string, exitCode = 0) => ({ stdout, stderr: "", exitCode, isStdoutTruncated: false, isStderrTruncated: false })

export function withTmux() {
  const rail = harness()
  const tmux: { args: readonly string[]; stdin?: string }[] = []
  const geometry = { read: async () => response("%42 158 0\n") }
  const original = rail.api.process.run
  rail.api.env.get = async (name) => name === "TMUX" ? "/tmp/rail/session,5391,0" : "%42"
  rail.api.process.run = async (args, options) => {
    if (args[0] !== "tmux") {
      return original(args, options)
    }
    tmux.push({ args, stdin: options.stdin })
    if (args.includes("split-window")) {
      return response("")
    }
    return args.at(-1) === "#{pane_id}" ? response("%42\n") : geometry.read()
  }
  return { ...rail, tmux, geometry }
}
