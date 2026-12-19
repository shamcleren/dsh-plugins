// GenUI parses inline markdown/KaTeX (\$, \\, **, ==, `...`, [label](url)); keep website values strictly plain text.
export const plain = (value: string): string => value
  .replace(/\\/gu, '\\\\')
  .replace(/\$/gu, '\\$')
  .replace(/\]\(/gu, ']\u200B(')
  .replace(/\*\*/gu, '*\u200B*')
  .replace(/==/gu, '=\u200B=')
  .replace(/`/gu, '\u02CB')
