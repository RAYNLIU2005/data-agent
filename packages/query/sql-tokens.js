// Lexical preflight only. Gateway still owns parsing, permissions and execution.
export function sqlTokens(sql) {
  const tokens = [];
  let i = 0;
  const token = /[\p{L}_\u0080-\uFFFF][\w$\u0080-\uFFFF]*|\$\d+|\$(?:[a-z_\u0080-\uFFFF][\w\u0080-\uFFFF]*)?\$|--|\/\*|\s+|./isuy;
  while (i < sql.length) {
    token.lastIndex = i;
    const word = token.exec(sql)[0];
    i = token.lastIndex;
    if (/^\s/.test(word)) continue;
    if (word === '--') {
      while (i < sql.length && !/[\r\n]/.test(sql[i])) i++;
    } else if (word === '/*') {
      let depth = 1;
      while (depth && i < sql.length) {
        const pair = sql.slice(i, i + 2);
        if (pair === '/*') { depth++; i += 2; }
        else if (pair === '*/') { depth--; i += 2; }
        else i++;
      }
      if (depth) throw Error('SQL_UNCLOSED_LITERAL');
    } else if (word === "'" || word === '"') {
      const escaped = word === "'" && /^e$/i.test(tokens.at(-1) ?? '') && /e/i.test(sql[i - 2] ?? '');
      for (;;) {
        if (i >= sql.length) throw Error('SQL_UNCLOSED_LITERAL');
        const ch = sql[i++];
        if (escaped && ch === '\\') i++;
        else if (ch === word) {
          if (sql[i] !== word) break;
          i++;
        }
      }
      tokens.push('?');
    } else if (word.startsWith('$') && word.endsWith('$') && word.length > 1) {
      const end = sql.indexOf(word, i);
      if (end < 0) throw Error('SQL_UNCLOSED_LITERAL');
      i = end + word.length;
      tokens.push('?');
    } else tokens.push(word);
  }
  return tokens;
}

export function checkBindings(sql, count) {
  const tokens = sqlTokens(sql);
  if (tokens.at(-1) === ';') tokens.pop();
  if (!tokens.length || tokens.includes(';')) throw Error('SQL_SINGLE_STATEMENT_REQUIRED');
  const bound = new Set();
  for (const word of tokens) {
    if (!/^\$\d+$/.test(word)) continue;
    const index = Number(word.slice(1));
    if (index < 1 || index > count) throw Error('SQL_PARAMETER_MISMATCH');
    bound.add(index);
  }
  if (bound.size !== count) throw Error('SQL_PARAMETER_MISMATCH');
}
