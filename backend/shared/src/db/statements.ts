// Lexing just deep enough to split statements and tell reads from writes:
// quoted strings, quoted identifiers and comments are skipped.

const QUOTES: Record<string, string> = {
  "'": "'",
  '"': '"',
  '`': '`',
  '[': ']',
}

/** Calls onCode for each run of SQL outside quotes and comments. */
function scan(sql: string, onCode: (code: string, start: number) => void) {
  let i = 0
  let codeStart = 0
  const flush = (end: number) => {
    if (end > codeStart) onCode(sql.slice(codeStart, end), codeStart)
  }
  while (i < sql.length) {
    const c = sql[i]
    const close = QUOTES[c]
    let end = -1
    if (close) {
      end = i + 1
      for (;;) {
        end = sql.indexOf(close, end)
        if (end === -1) throw new Error(`Unterminated ${c} in SQL`)
        // A doubled closing quote is an escaped quote, except for ']'.
        if (close !== ']' && sql[end + 1] === close) end += 2
        else break
      }
      end += 1
    } else if (c === '-' && sql[i + 1] === '-') {
      end = sql.indexOf('\n', i)
      end = end === -1 ? sql.length : end + 1
    } else if (c === '/' && sql[i + 1] === '*') {
      end = sql.indexOf('*/', i + 2)
      if (end === -1) throw new Error('Unterminated comment in SQL')
      end += 2
    }
    if (end === -1) {
      i++
      continue
    }
    flush(i)
    i = end
    codeStart = end
  }
  flush(sql.length)
}

/** A statement that does nothing: what a builder returns for no rows. */
export const NO_OP_SQL = 'select 1 where false'

export const isNoOp = (statement: string) =>
  statement.trim().toLowerCase() === NO_OP_SQL

/** Splits on top-level semicolons, dropping empty and comment-only statements. */
export function splitStatements(sql: string): string[] {
  const cuts: number[] = []
  scan(sql, (code, start) => {
    for (let i = code.indexOf(';'); i !== -1; i = code.indexOf(';', i + 1))
      cuts.push(start + i)
  })
  const statements: string[] = []
  let from = 0
  for (const cut of [...cuts, sql.length]) {
    const statement = sql.slice(from, cut).trim()
    if (codeOf(statement).trim()) statements.push(statement)
    from = cut + 1
  }
  return statements
}

const WRITE = /\b(insert|update|delete|replace|create|drop|alter)\b/i

export function isWrite(statement: string) {
  return WRITE.test(codeOf(statement))
}

export function hasReturning(statement: string) {
  return /\breturning\b/i.test(codeOf(statement))
}

function codeOf(sql: string) {
  let code = ''
  scan(sql, (part) => (code += part + ' '))
  return code
}
