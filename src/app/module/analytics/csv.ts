/**
 * RFC 4180 CSV with spreadsheet-formula protection: a cell that starts with
 * = + - @ (or a tab/CR) is prefixed with an apostrophe so Excel/Sheets treat it
 * as text, not a formula, when an admin opens an export containing user input.
 */
export function toCsv(
  rows: Record<string, unknown>[],
  columns?: string[],
): string {
  const cols = columns ?? [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cell = (value: unknown): string => {
    if (value === null || value === undefined) return '';
    let text: string;
    if (value instanceof Date) text = value.toISOString();
    else if (typeof value === 'string') text = value;
    else if (
      typeof value === 'number' ||
      typeof value === 'boolean' ||
      typeof value === 'bigint'
    )
      text = String(value);
    else text = JSON.stringify(value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return (
    [
      cols.join(','),
      ...rows.map((r) => cols.map((c) => cell(r[c])).join(',')),
    ].join('\r\n') + '\r\n'
  );
}
