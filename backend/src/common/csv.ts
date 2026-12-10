/** Minimal RFC 4180 escaping for CSV exports. */
export function csvField(value: string | number): string {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** Joins rows (one array per line) into a CRLF CSV document. */
export function toCsvDocument(rows: (string | number)[][]): string {
  return rows.map((row) => row.map(csvField).join(',')).join('\r\n');
}
