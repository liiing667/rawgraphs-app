/**
 * Quote-aware normalization for pasted/delimited text.
 *
 * The previous CSV preprocessing used a global line-start whitespace regular
 * expression. Because `\s` matches line breaks as well as spaces/tabs, it
 * removed the indentation from continuation lines inside quoted multi-line
 * cells. Leading spaces are part of the original cell text and must survive
 * the parse.
 *
 * This scanner only drops physical lines that are empty/whitespace-only when
 * no quoted field is open. Every line inside a quoted field is preserved.
 */
export function normalizeDelimitedText(dataString) {
  if (typeof dataString !== 'string') {
    return dataString
  }

  const text =
    dataString.charCodeAt(0) === 0xfeff ? dataString.slice(1) : dataString
  const physicalLines = text.split(/\r\n|\r|\n/)
  const keptLines = []
  let inQuotedField = false

  const updateQuoteState = (line, currentlyQuoted) => {
    let quoted = currentlyQuoted
    for (let i = 0; i < line.length; i += 1) {
      const char = line[i]
      if (char === '"') {
        // CSV escapes a quote inside a quoted field by doubling it.
        if (quoted && line[i + 1] === '"') {
          i += 1
        } else {
          quoted = !quoted
        }
      }
    }
    return quoted
  }

  for (const line of physicalLines) {
    if (!inQuotedField && /^[ \t]*$/.test(line)) {
      // Pasted sheets often contain empty separator lines. Indented non-empty
      // lines are data and are never removed here.
      continue
    }
    keptLines.push(line)
    inQuotedField = updateQuoteState(line, inQuotedField)
  }

  return keptLines.join('\n')
}
