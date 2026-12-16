function cellWidth(text) {
  let columns = 0
  for (const character of text) {
    columns += character.codePointAt(0) < 128 ? 1 : 2
  }
  return columns
}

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
    const { revision, lines, selectable, anchors, selected, query } = JSON.parse(value)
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
    if (anchors !== undefined && (!Array.isArray(anchors) || anchors.length !== selectable.length
      || !anchors.every((id) => Number.isSafeInteger(id) && id > 0) || new Set(anchors).size !== anchors.length)) {
      return null
    }
    if (selected !== undefined && !selectable.includes(selected)) {
      return null
    }
    if (query !== undefined && (revision === 0 || typeof query !== "string" || query.length > 120 || /[\p{C}\p{Zl}\p{Zp}]/u.test(query))) {
      return null
    }
    return {
      revision, lines, selectable,
      ...(anchors === undefined ? {} : { anchors }),
      ...(selected === undefined ? {} : { selected }),
      ...(query === undefined ? {} : { query }),
    }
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

export function retainSelection(previous, next, selected) {
  if (next.revision === previous.revision && next.selectable.includes(selected)) {
    return selected
  }
  if (next.selected !== undefined) {
    return next.selected
  }
  if (previous.query === next.query && previous.anchors && next.anchors) {
    const anchor = previous.anchors[previous.selectable.indexOf(selected)]
    const match = next.anchors.indexOf(anchor)
    if (match >= 0) {
      return next.selectable[match]
    }
  }
  return next.selectable[0]
}

function controls(frame, editor, width, height) {
  if (height < 2) {
    return []
  }
  if (!frame.revision) {
    return ["q 閉じる"]
  }
  if (editor !== undefined || frame.query !== undefined) {
    const query = editor ?? frame.query
    const pending = editor !== undefined && frame.query !== editor ? " …" : ""
    const extra = height >= 7 ? ["↑↓ Enter · Esc 戻る", ...(editor === undefined ? ["r 更新 · y コピー · q"] : [])] : []
    const prompt = "/" + query + pending
    if (fitLine(prompt, width) === prompt) {
      return [prompt, ...extra]
    }
    const budget = Math.max(0, width - cellWidth("/…") - cellWidth(pending))
    const tail = [...fitLine([...query].reverse().join(""), budget)].reverse().join("")
    return ["/…" + tail + pending, ...extra]
  }
  return height >= 7 ? ["↑↓ 選択 · Enter · / 検索", "r 更新 · y コピー · q"] : ["Enter · / · r · y · q"]
}

export function drawFrame(frame, selected, width, height, editor) {
  const hints = controls(frame, editor, width, height)
  const divider = hints.length > 0 && height >= 7 ? 1 : 0
  const visible = Math.max(1, height - hints.length - divider)
  const start = Math.max(0, (selected ?? 0) - visible + 1)
  const lines = frame.lines.slice(start, start + visible).map((line, index) => {
    const row = index + start
    const prefix = frame.selectable.includes(row) ? "  " : ""
    if (row === selected) {
      return "\x1b[7m" + fitLine("> " + line, width) + "\x1b[0m"
    }
    return fitLine(prefix + line, width)
  })
  if (divider) {
    lines.push("\x1b[2m" + "-".repeat(Math.max(0, width)) + "\x1b[0m")
  }
  const searchPrompt = Boolean(frame.revision) && (editor !== undefined || frame.query !== undefined)
  lines.push(...hints.map((hint, index) => {
    const fitted = fitLine(hint, width)
    return searchPrompt && index === 0 ? fitted : "\x1b[2m" + fitted + "\x1b[0m"
  }))
  return "\x1b[2J\x1b[H" + lines.join("\r\n")
}
