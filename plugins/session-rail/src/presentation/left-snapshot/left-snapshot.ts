const VISIBLE_LINE_LIMIT = 10
const OMIT = "..."

function cells(character: string): number {
  // 端末ごとの幅の扱いが異なるため、ASCII 以外は最大幅で見積もる。
  return (character.codePointAt(0) ?? 0) < 128 ? 1 : 2
}

function firstCells(characters: readonly string[], limit: number): string[] {
  const clipped: string[] = []
  let occupied = 0
  for (const character of characters) {
    occupied += cells(character)
    if (occupied > limit) {
      break
    }
    clipped.push(character)
  }
  return clipped
}

function fitLine(line: string, columns: number): string {
  const safe = Array.from(line.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "�"))
  if (safe.reduce((width, character) => width + cells(character), 0) <= columns) {
    return safe.join("")
  }
  const budget = columns - OMIT.length
  const leadingColumns = Math.floor(budget / 3)
  const head = firstCells(safe, leadingColumns).join("")
  const tail = firstCells(safe.reverse(), budget - leadingColumns).reverse().join("")
  return `${head}${OMIT}${tail}`
}

export function renderLeftSnapshot(
  { title, empty, lines, detail = [] }: { title: string; empty: string; lines: readonly string[]; detail?: readonly string[] },
  columns: number,
): string {
  const heading = [title, "開いた時点 · 読み取り専用", ...detail, ""]
  const rows = lines.slice(0, VISIBLE_LINE_LIMIT)
  if (rows.length === 0) {
    rows.push(empty)
  }
  if (lines.length > VISIBLE_LINE_LIMIT) {
    rows.push(`ほか ${lines.length - VISIBLE_LINE_LIMIT} 件`)
  }
  return [...heading, ...rows].map((line) => fitLine(line, columns)).join("\r\n")
}
