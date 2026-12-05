type Cell = string | bigint | number | null | undefined;

function encode(value: Cell) {
  if (value === null || value === undefined) return "";
  if (typeof value !== "string") return String(value);
  const firstVisible = Array.from(value).find((letter) => letter.charCodeAt(0) > 32 && letter.trim());
  const text = (firstVisible && "=+-@".includes(firstVisible)) || /^[\t\r\n]/.test(value) ? "'" + value : value;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function csv(rows: Cell[][]) {
  return "\ufeff" + rows.map((row) => row.map(encode).join(",")).join("\r\n") + "\r\n";
}
