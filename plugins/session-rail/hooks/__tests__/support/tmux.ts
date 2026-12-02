import { harness } from "./rail-harness.ts"

export const response = (stdout: string, exitCode = 0) => ({ stdout, stderr: "", exitCode, isStdoutTruncated: false, isStderrTruncated: false })
export const originalGeometry = (columns = 158, left = 0) => response(`5391 @7 %42 ${columns} 0 ${left} 0\n`)

export function withTmux() {
  const rail = harness()
  const tmux: { args: readonly string[]; stdin?: string }[] = []
  const preview = { open: false }
  const geometry = { read: async (target: string) => {
    if (target === "%42") {
      return preview.open ? originalGeometry(127, 31) : originalGeometry()
    }
    return preview.open && target === "%43" ? response("5391 @7 %43 30 0 0 0\n") : response("", 1)
  } }
  const original = rail.api.process.run
  rail.api.env.get = async (name) => name === "TMUX" ? "/tmp/rail/session,5391,0" : "%42"
  rail.api.process.run = async (args, options) => {
    if (args[0] !== "tmux") {
      return original(args, options)
    }
    tmux.push({ args, stdin: options.stdin })
    if (args.includes("split-window")) {
      if (args.includes("-I")) {
        preview.open = true
        return response("%43\n")
      }
      return response("")
    }
    if (args.includes("-I")) {
      return response("")
    }
    return args.at(-1) === "#{pane_id}" ? response("%42\n") : geometry.read(args.at(-2) ?? "")
  }
  return { ...rail, tmux, geometry, preview }
}
