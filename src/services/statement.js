import { isDate } from '../lib/date.js';
import { ValidationError } from '../lib/errors.js';
import { parseAmount } from '../lib/money.js';
import { norm } from '../lib/text.js';

const UNKNOWN = "I don't recognise this statement. Supported are Revolut (PDF), or CSV with the columns date;amount;description.";

// V6. Text like "-12,50" or "1 234,56 €" -> signed whole cents. Works on text only.
// Returns null for anything that cannot be saved (not a number, zero, too high).
export function parseSignedCents(text) {
  const s = String(text)
    .replace(/[\s\u00a0]/g, '')
    .replace(/^([-+]?)€/, '$1')
    .replace(/€$/, '');
  const negative = s.startsWith('-');
  const unsigned = s.replace(/^[-+]/, '');
  if (/^[-+]/.test(unsigned)) return null;
  try {
    const cents = parseAmount(unsigned);
    return negative ? -cents : cents;
  } catch {
    return null;
  }
}

// V1. The file is UTF-8 (a BOM is ignored); if it is not valid UTF-8, Windows-1250.
function decode(buffer) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('windows-1250').decode(buffer);
  }
}

// Splits a row at the separator; a separator inside double quotes does not split.
function splitFields(line, sep) {
  const fields = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === sep) {
      fields.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur);
  return fields;
}

// YYYY-MM-DD or D.M.YYYY -> YYYY-MM-DD, or null.
function readDate(text) {
  const s = text.trim();
  if (isDate(s)) return s;
  const m = /^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})$/.exec(s);
  if (!m) return null;
  const iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return isDate(iso) ? iso : null;
}

// A row is an own transfer if it mentions "revolut" and all words of the owner's name.
export function isRevolutOwnTransfer(description, ownerName) {
  const owner = norm(ownerName).split(' ').filter(Boolean);
  if (!owner.length) return false;
  const words = new Set(norm(description).split(' '));
  return words.has('revolut') && owner.every((w) => words.has(w));
}

export function parseCsv(buffer, ownerName) {
  const rows = [];
  for (const line of decode(buffer).split(/\r?\n/)) {
    if (!line.trim()) continue;
    // The date comes first and contains neither, so the first one found is the separator.
    const sep = line.match(/[;\t]/)?.[0] ?? ';';
    const [d, a, desc = ''] = splitFields(line, sep);
    if (a === undefined) continue;
    const date = readDate(d);
    const amount_c = parseSignedCents(a);
    if (!date || amount_c === null) continue;
    const merchant = desc.trim();
    rows.push({ date, amount_c, merchant, own_transfer: isRevolutOwnTransfer(merchant, ownerName) });
  }
  return rows;
}

// 5.7. -> { source, from, to, rows }. Only CSV is supported in this step.
export function readStatement(buffer, fileName, ownerName) {
  if (!/\.csv$/i.test(String(fileName ?? ''))) throw new ValidationError('UNKNOWN_STATEMENT', UNKNOWN);
  const rows = parseCsv(buffer, ownerName);
  if (!rows.length) throw new ValidationError('EMPTY_STATEMENT', 'No payments found in the statement.');
  const dates = rows.map((r) => r.date).sort();
  return { source: 'bank', from: dates[0], to: dates[dates.length - 1], rows };
}
