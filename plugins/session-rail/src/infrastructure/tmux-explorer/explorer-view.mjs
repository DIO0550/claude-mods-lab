function fitLine(text, width) {
  let columns = 0
  let visible = ""
  for (const character of text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "�")) {
    columns += character.codePointAt(0) < 128 ? 1 : 2
    if (columns > width) {
      break
    }
    visible += character
  }
  return visible
}

export function readFrame(value) {
  if (!value || value.length > 16000) {
    return null
  }
  try {
    const { revision, lines, selectable } = JSON.parse(value)
    if (!Number.isSafeInteger(revision) || revision < 0 || !Array.isArray(lines) || lines.length > 64) {
      return null
    }
    if (!lines.every((line) => typeof line === "string") || !Array.isArray(selectable)) {
      return null
    }
    if (!selectable.every((row, index) => Number.isInteger(row) && row >= 0 && row < lines.length && (index === 0 || row > selectable[index - 1]))) {
      return null
    }
    if (revision === 0 && selectable.length) {
      return null
    }
    return { revision, lines, selectable }
  } catch {
    return null
  }
}

export function moveSelection(frame, selected, step) {
  const index = frame.selectable.indexOf(selected)
  if (index < 0) {
    return frame.selectable[0]
  }
  return frame.selectable[Math.max(0, Math.min(index + step, frame.selectable.length - 1))]
}

export function drawFrame(frame, selected, width, height) {
  const visible = Math.max(1, height - 1)
  const start = Math.max(0, (selected ?? 0) - visible + 1)
  const lines = frame.lines.slice(start, start + visible).map((line, index) => {
    const row = index + start
    const prefix = frame.selectable.includes(row) ? "  " : ""
    if (row === selected) {
      return "\x1b[7m" + fitLine("> " + line, width) + "\x1b[0m"
    }
    return fitLine(prefix + line, width)
  })
  if (height > 1) {
    const hint = frame.selectable.length ? "↑↓ 選択 · Enter · q" : "q で閉じる"
    lines.push(fitLine(hint, width))
  }
  return "\x1b[2J\x1b[H" + lines.join("\r\n")
}
