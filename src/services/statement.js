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


// ---------------------------------------------------------------------------
// Revolut PDF (V2, V4-V7)
// ---------------------------------------------------------------------------

// V2. PDF -> text. Items whose vertical position differs by at most 2 points form one line,
// lines go from top to bottom, items from left to right; items are separated by a tab, lines
// by "\n" and pages by "\f". Anything that is not a readable PDF -> UNKNOWN_STATEMENT.
export async function pdfToText(buffer) {
  let task;
  try {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    task = pdfjs.getDocument({
      data: new Uint8Array(buffer),
      isEvalSupported: false,
      useSystemFonts: false,
      verbosity: 0,
    });
    const doc = await task.promise;
    const pages = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const items = content.items
        .filter((it) => typeof it.str === 'string' && it.str.trim() !== '')
        .map((it) => ({ str: it.str, x: it.transform[4], y: it.transform[5] }))
        .sort((a, b) => b.y - a.y);
      const lines = [];
      for (const it of items) {
        const last = lines[lines.length - 1];
        if (last && Math.abs(last.y - it.y) <= 2) last.items.push(it);
        else lines.push({ y: it.y, items: [it] });
      }
      pages.push(
        lines.map((l) => l.items.sort((a, b) => a.x - b.x).map((i) => i.str).join('\t')).join('\n'),
      );
    }
    return pages.join('\f');
  } catch {
    throw new ValidationError('UNKNOWN_STATEMENT', UNKNOWN);
  } finally {
    if (task) await task.destroy().catch(() => {});
  }
}

// V6. "-12,50€", "1 234,56€", "1.234,56€" -> signed whole cents, from text. null if not an amount.
export function parseEuroCents(cell) {
  const m = /^([-+\u2212]?)\s*(\d{1,3}(?:[ .\u00a0]\d{3})+|\d+),(\d{2})\s*€$/.exec(String(cell).trim());
  if (!m) return null;
  const cents = Number(m[2].replace(/[ .\u00a0]/g, '')) * 100 + Number(m[3]);
  if (!Number.isSafeInteger(cents)) return null;
  return m[1] === '-' || m[1] === '\u2212' ? -cents : cents;
}

const DATE_CELL = /^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})$/;
const MERGED_ROW = /^\d{1,2}\.\s*\d{1,2}\.\s*\d{4}\s.*€/; // a whole transaction in one cell
const PERIOD = /(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})\s*-\s*(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/;
const CATEGORY_AT_END = /(?:^|\s+)(Predajca|Dobiť účet|Iné)$/;
const PREFIX = /^(Prevod príjemcovi|Prevod od príjemcu|Platba od)\s+/i;

// Amounts like "-5,00 USD" or "$5.00": a currency that is not the euro.
function isForeign(amounts) {
  return /\d/.test(amounts) && /[\p{L}\p{Sc}]/u.test(amounts) && !/€|EUR/i.test(amounts);
}

function isoDate(d, m, y) {
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return isDate(iso) ? iso : null;
}

function sameWords(a, b) {
  const wa = norm(a).split(' ').filter(Boolean).sort();
  const wb = norm(b).split(' ').filter(Boolean).sort();
  return wa.length > 0 && wa.length === wb.length && wa.every((w, i) => w === wb[i]);
}

// V4. Text of a Revolut statement (see pdfToText) -> { from, to, rows }.
export function parseRevolut(text, ownerName) {
  const unknown = () => new ValidationError('UNKNOWN_STATEMENT', UNKNOWN);
  text = String(text).normalize('NFC');
  if (!text.includes('Revolut Bank') || !text.includes('Výpis transakcií')) throw unknown();

  const tables = [];
  let table = null; // { txs, total }
  let period = null;

  for (const page of text.split('\f')) {
    let reading = false;
    let pending = null;
    for (const line of page.split('\n')) {
      if (!period) {
        const p = PERIOD.exec(line);
        if (p) {
          const from = isoDate(p[1], p[2], p[3]);
          const to = isoDate(p[4], p[5], p[6]);
          if (from && to) period = { from, to };
        }
      }
      const cells = line.split('\t').map((c) => c.trim());
      if (cells[0] === 'Dátum' && cells[1] === 'Popis') {
        // 1. the header repeats on every page; a table goes on until its "Spolu" line
        reading = true;
        pending = null;
        table ??= { txs: [], total: null, rows: 0, euroRows: 0, bad: false, foreign: false };
        continue;
      }
      if (!reading) continue;
      if (cells[0].startsWith('Spolu')) {
        table.total = cells.length > 1 ? parseEuroCents(cells[1]) : null;
        table.foreign = isForeign(cells.slice(1).join(' '));
        tables.push(table);
        table = null;
        reading = false;
        pending = null;
        continue;
      }
      const date = DATE_CELL.exec(cells[0]);
      if (date) {
        // 2. a transaction: a date and 5 amounts in euro at the end
        const tail = cells.slice(-5).map(parseEuroCents);
        const iso = isoDate(date[1], date[2], date[3]);
        pending = null;
        table.rows++;
        if (cells.at(-1).endsWith('€')) table.euroRows++;
        if (cells.length < 6 || !iso || tail.some((v) => v === null)) {
          // a dated row that cannot be read: harmless in another currency, a refusal in euro
          table.bad = true;
          continue;
        }
        // 3. the category is the cell before the amounts, or stuck to the description
        const words = cells.slice(1, cells.length - 5);
        const full = words.join(' ');
        let desc = full.replace(CATEGORY_AT_END, '');
        // a category we do not know yet, in its own cell
        if (desc === full && words.length > 1) desc = words.slice(0, -1).join(' ');
        pending = { date: iso, amount_c: tail[0], balance_c: tail[1], desc: desc.trim() };
        table.txs.push(pending);
      } else {
        // 4. a long description goes on the next line only (one line, not every following one)
        if (MERGED_ROW.test(line.trim())) {
          table.bad = true;
        } else if (pending && cells.length === 1 && cells[0]) {
          pending.desc = `${pending.desc} ${cells[0]}`.trim();
        } else if (cells.length > 1 && line.includes('€')) {
          table.bad = true; // a row with amounts in euro that is not a readable transaction
        }
        pending = null;
      }
    }
  }
  if (table && (table.rows || table.bad)) throw unknown(); // a table without its "Spolu" line

  // 8. check every table separately; wrong numbers are never shown
  const txs = [];
  for (const t of tables) {
    // a table with its total in another currency is ignored
    if (t.foreign && !t.euroRows) continue;
    if (t.foreign || t.bad || t.total === null) throw unknown();
    let sum = 0;
    t.txs.forEach((tx, i) => {
      if (i > 0 && t.txs[i - 1].balance_c + tx.amount_c !== tx.balance_c) throw unknown();
      sum += tx.amount_c;
    });
    if (sum !== t.total) throw unknown();
    txs.push(...t.txs);
  }

  const rows = [];
  for (const tx of txs) {
    if (tx.amount_c === 0) continue; // 9. nothing with a zero amount can be saved
    const prefixed = PREFIX.test(tx.desc);
    const merchant = tx.desc.replace(PREFIX, '').trim();
    // 7. own transfer
    const own_transfer =
      /^Dobitie(?![\p{L}\p{N}])/iu.test(tx.desc) || (prefixed && sameWords(merchant, ownerName));
    rows.push({ date: tx.date, amount_c: tx.amount_c, merchant, own_transfer });
  }
  // 10. the period is printed in the header; if it is missing, earliest and latest date
  let { from, to } = period ?? {};
  if (!from) {
    const dates = txs.map((t) => t.date).sort();
    from = dates[0];
    to = dates[dates.length - 1];
  }
  return { from, to, rows };
}

// 5.7. -> { source, from, to, rows }
export async function readStatement(buffer, fileName, ownerName) {
  const name = String(fileName ?? '');
  let statement;
  if (/\.csv$/i.test(name)) {
    const rows = parseCsv(buffer, ownerName);
    const dates = rows.map((r) => r.date).sort();
    statement = { source: 'bank', from: dates[0], to: dates[dates.length - 1], rows };
  } else if (/\.pdf$/i.test(name)) {
    const { from, to, rows } = parseRevolut(await pdfToText(buffer), ownerName);
    statement = { source: 'revolut', from, to, rows };
  } else {
    throw new ValidationError('UNKNOWN_STATEMENT', UNKNOWN);
  }
  if (!statement.rows.length) throw new ValidationError('EMPTY_STATEMENT', 'No payments found in the statement.');
  return statement;
}
