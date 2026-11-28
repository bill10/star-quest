// Python's json.dumps(obj, default=str) with its default separators (', ' and ': ') and ensure_ascii, so the JSON that
// Star Quest writes into Finnamon's columns (transactions.raw_json, alerts.payload_json) reads byte for byte as
// Finnamon's own would. The one gap: JavaScript can't tell 500 from 500.0 once parsed, so a whole float is written as 500.
const esc = s => JSON.stringify(s).replace(/[\u007f-￿]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

export function pyDumps(v) {
  if (v === null || v === undefined) return 'null';
  if (v === true) return 'true';
  if (v === false) return 'false';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : (Number.isNaN(v) ? 'NaN' : v > 0 ? 'Infinity' : '-Infinity');
  if (typeof v === 'string') return esc(v);
  if (Array.isArray(v)) return `[${v.map(pyDumps).join(', ')}]`;
  if (typeof v === 'object') return `{${Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => `${esc(k)}: ${pyDumps(x)}`).join(', ')}}`;
  return esc(String(v)); // default=str
}
