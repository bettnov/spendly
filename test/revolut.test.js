import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { startApp } from "./helpers.js";
import {
  parseEuroCents,
  parseRevolut,
  pdfToText,
  readStatement,
} from "../src/services/statement.js";

const fixture = fs.readFileSync(
  new URL("./fixtures/revolut.txt", import.meta.url),
  "utf8",
);
const show = (rows) =>
  rows.map((r) => [r.date, r.amount_c, r.merchant, r.own_transfer]);

// A tiny PDF made from made-up lines: pages -> lines -> cells. Only Latin-1 text plus the euro sign.
const enc = (s) => s.replace(/€/g, "\x80").replace(/[\\()]/g, "\\$&");
const textOp = (c, x, y) =>
  `BT /F1 9 Tf 1 0 0 1 ${x} ${y} Tm (${enc(c)}) Tj ET`;

function makePdf(pages) {
  return buildPdf(
    pages.map((lines) => {
      let y = 780;
      const ops = [];
      for (const cells of lines) {
        cells.forEach((c, i) => ops.push(textOp(c, 20 + i * 70, y)));
        y -= 14;
      }
      return ops.join("\n");
    }),
  );
}

// One page with items at exact positions, in the given (e.g. shuffled) order: [[text, x, y], ...]
const makePdfAt = (items) =>
  buildPdf([items.map(([c, x, y]) => textOp(c, x, y)).join("\n")]);

function buildPdf(streams) {
  const pages = streams;
  const objs = [];
  objs[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ");
  objs[2] = `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`;
  objs[3] =
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  streams.forEach((s, i) => {
    objs[4 + i * 2] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`;
    objs[5 + i * 2] = `<< /Length ${s.length} >>\nstream\n${s}\nendstream`;
  });
  let out = "%PDF-1.4\n";
  const offsets = [];
  for (let i = 1; i < objs.length; i++) {
    offsets[i] = out.length;
    out += `${i} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objs.length; i++)
    out += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

const textToPages = (text) =>
  text.split("\f").map((p) => p.split("\n").map((l) => l.split("\t")));

test("V6 parseEuroCents", () => {
  assert.equal(parseEuroCents("-12,50€"), -1250);
  assert.equal(parseEuroCents("1 234,56€"), 123456);
  assert.equal(parseEuroCents("1.234,56€"), 123456);
  assert.equal(parseEuroCents("0,00€"), 0);
  assert.equal(parseEuroCents("12.50€"), null);
  assert.equal(parseEuroCents("abc"), null);
});

test("V5 5.1 parseRevolut: the reference sample", () => {
  const s = parseRevolut(fixture, "jane novak");
  assert.deepEqual([s.from, s.to], ["2026-11-01", "2026-11-30"]);
  assert.deepEqual(show(s.rows), [
    ["2026-11-03", 5000, "Dobitie Google Pay kartou *1234", true],
    ["2026-11-04", -1250, "Billa", false],
    ["2026-11-05", -800, "PETER HORVATH", false],
    ["2026-11-07", 1500, "HORVATHOVA MARIA ANNA", false],
    ["2026-11-12", 10000, "JANE NOVAK", true],
    ["2026-11-12", -2347, "Lidl", false],
    ["2026-11-15", -2020, "Online Shop", false],
    ["2026-11-18", -3000, "NOVAK JANE", true],
    ["2026-11-20", -599, "Poplatok za doručenie karty", false],
  ]);
});

test("5.6 Revolut own transfers by owner name", () => {
  const own = (name) =>
    parseRevolut(fixture, name).rows.filter((r) => r.own_transfer).length;
  assert.equal(own("jane novak"), 3);
  assert.equal(own("Novák Jane"), 3);
  assert.equal(own(""), 1); // only "Dobitie"
  assert.equal(own("Peter Horvath"), 2); // "PETER HORVATH" is a different person's row here
});

test("5.1 parseRevolut: a changed balance, total or layout is refused", () => {
  const bad = (t) =>
    assert.throws(() => parseRevolut(t, ""), { code: "UNKNOWN_STATEMENT" });
  bad(fixture.replace("47,50€", "47,51€"));
  bad(fixture.replace("Spolu\t64,84€", "Spolu\t64,85€"));
  bad(fixture.replace("Spolu\t64,84€", "Spolu"));
  bad(fixture.replaceAll("Výpis transakcií", "Výpis"));
  bad(fixture.replaceAll("Revolut Bank", "Other Bank"));
  bad("nothing here");
});

test("5.1 parseRevolut: a zero transaction is checked but not returned", () => {
  const zero =
    "6. 11. 2026\tOverenie karty\tPredajca\t0,00€\t39,50€\t0,00€\t0,00€\t0,00€";
  const text = fixture.replace(
    "7. 11. 2026\tPlatba od HORVATHOVA",
    `${zero}\n7. 11. 2026\tPlatba od HORVATHOVA`,
  );
  const s = parseRevolut(text, "jane novak");
  assert.equal(s.rows.length, 9);
  assert.ok(!s.rows.some((r) => r.merchant.includes("Overenie")));
  assert.throws(() =>
    parseRevolut(
      text.replace(
        "39,50€\t0,00€\t0,00€\t0,00€\n7.",
        "39,60€\t0,00€\t0,00€\t0,00€\n7.",
      ),
      "",
    ),
  );
});

test("5.1 parseRevolut: two tables are checked separately and joined; another currency is ignored", () => {
  const head = "Dátum\tPopis\tKategória\tZostatok\tIné dane\tPoplatky";
  const second = [
    "\f",
    "Výpis transakcií",
    head,
    "20. 11. 2026\tLidl\tPredajca\t-1,00€\t9,00€\t0,00€\t0,00€\t0,00€",
    "Spolu\t-1,00€\t0,00€\t0,00€\t0,00€",
    "\f",
    "Výpis transakcií",
    head,
    "21. 11. 2026\tShop\tPredajca\t-5,00 USD\t5,00 USD\t0,00 USD\t0,00 USD\t0,00 USD",
    "Spolu\t-5,00 USD\t0,00 USD",
  ].join("\n");
  const s = parseRevolut(fixture + second, "jane novak");
  assert.equal(s.rows.length, 10);
  assert.deepEqual(s.rows[9].amount_c, -100);
  // the second table with a wrong total is refused
  assert.throws(() =>
    parseRevolut(
      (fixture + second).replace("Spolu\t-1,00€", "Spolu\t-2,00€"),
      "",
    ),
  );
});

test("V4 the period falls back to the earliest and the latest date", () => {
  const s = parseRevolut(
    fixture.replaceAll("1. 11. 2026 - 30. 11. 2026", "x"),
    "jane novak",
  );
  assert.deepEqual([s.from, s.to], ["2026-11-03", "2026-11-20"]);
});

test("V2 pdfToText: lines, items and pages from a generated PDF", async () => {
  const pdf = makePdf([
    [["Revolut Bank", "UAB"], ["Výpis transakcií"]],
    [["Billa", "-12,50€"]],
  ]);
  assert.equal(
    await pdfToText(pdf),
    "Revolut Bank\tUAB\nVýpis transakcií\f" + "Billa\t-12,50€",
  );
});

test("5.1 PDF: a generated statement is read through pdf.js", async () => {
  const pdf = makePdf(
    textToPages(
      fixture.replaceAll("Dobiť účet", "Iné").replace(/[^\x00-\xff€\t\n\f]/g, "n").replaceAll("\n\f", "\f"),
    ),
  );
  const s = await readStatement(pdf, "statement.PDF", "jane novak");
  assert.equal(s.source, "revolut");
  assert.deepEqual([s.from, s.to], ["2026-11-01", "2026-11-30"]);
  assert.equal(s.rows.length, 9);
  assert.equal(s.rows.filter((r) => r.own_transfer).length, 3);
  assert.equal(
    s.rows.reduce((a, r) => a + r.amount_c, 0),
    6484 - 0,
  );
});

test("5.1 PDF: not a statement, not a PDF, empty", async () => {
  const other = makePdf([[["Some other bank"], ["Billa", "-1,00€"]]]);
  await assert.rejects(readStatement(other, "a.pdf", ""), {
    code: "UNKNOWN_STATEMENT",
  });
  await assert.rejects(
    readStatement(Buffer.from([1, 2, 3, 4, 5, 6]), "a.pdf", ""),
    { code: "UNKNOWN_STATEMENT" },
  );
  await assert.rejects(
    readStatement(Buffer.from("%PDF-1.4 broken"), "a.pdf", ""),
    { code: "UNKNOWN_STATEMENT" },
  );
  await assert.rejects(readStatement(other, "a.txt", ""), {
    code: "UNKNOWN_STATEMENT",
  });
  const empty = makePdf([[["Revolut Bank"], ["Výpis transakcií"]]]);
  await assert.rejects(readStatement(empty, "a.pdf", ""), {
    code: "EMPTY_STATEMENT",
  });
});

test("5.1/5.6 PDF upload: compare, owner name from settings, nothing written", async () => {
  const t = await startApp();
  try {
    await t.json("/api/settings", "PUT", { owner_name: "Jane Novak" });
    const pdf = makePdf(
      textToPages(
        fixture.replaceAll("Dobiť účet", "Iné").replace(/[^\x00-\xff€\t\n\f]/g, "n").replaceAll("\n\f", "\f"),
      ),
    );
    const r = await t.fetch("/api/statement/upload?name=s.pdf", {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: pdf,
    });
    assert.equal(r.status, 200);
    const res = await r.json();
    assert.equal(res.source, "revolut");
    // own transfers missing in the app are not returned (C6): 9 rows - 3 own = 6
    assert.equal(res.rows.length, 6);
    const list = await (await t.fetch("/api/payments?month=2026-11")).json();
    assert.equal(list.length, 0);

    const bad = await t.fetch("/api/statement/upload?name=s.pdf", {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: Buffer.from("random bytes"),
    });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).code, "UNKNOWN_STATEMENT");
  } finally {
    await t.close();
  }
});

test("V2 pdfToText: items are sorted, 2 points is one line, more is another", async () => {
  const pdf = makePdfAt([
    ["C", 300, 700],
    ["E", 20, 600],
    ["B", 160, 702], // 2 points higher than C: the same line
    ["D", 20, 650], // below the first line
    ["A", 20, 700],
    ["F", 100, 597], // 3 points lower than E: another line
  ]);
  assert.equal(await pdfToText(pdf), "A\tB\tC\nD\nE\nF");
});

const head = "Dátum\tPopis\tKategória\tZostatok\tIné dane\tPoplatky";
const euroTable = (rows, total) =>
  ["\f", "Výpis transakcií", head, ...rows, ...(total ? [total] : [])].join(
    "\n",
  );
const ok = "20. 11. 2026\tLidl\tPredajca\t-1,00€\t9,00€\t0,00€\t0,00€\t0,00€";
const oneColumnLess =
  "5. 11. 2026\tLidl\tPredajca\t-1,00€\t9,00€\t0,00€\t0,00€";

test("5.1 V4 rule 8: a euro table that cannot be read is refused, not dropped", async () => {
  const refused = (t) =>
    assert.throws(() => parseRevolut(t, ""), { code: "UNKNOWN_STATEMENT" });
  // A: a second euro table with one column fewer
  refused(fixture + euroTable([oneColumnLess], "Spolu\t-1,00€"));
  // the same through a generated PDF
  const pdf = makePdf(
    textToPages(
      fixture.replaceAll("Dobiť účet", "Iné").replace(/[^\x00-\xff€\t\n\f]/g, "n").replaceAll("\n\f", "\f") +
        euroTable([oneColumnLess], "Spolu\t-1,00€"),
    ),
  );
  await assert.rejects(readStatement(pdf, "s.pdf", ""), {
    code: "UNKNOWN_STATEMENT",
  });
  // B: the only table cannot be read at all (not EMPTY_STATEMENT)
  const only = (rows, total) =>
    "Revolut Bank\nVýpis transakcií\n" +
    head +
    "\n" +
    rows.join("\n") +
    (total ? "\n" + total : "");
  refused(only([oneColumnLess], "Spolu\t-1,00€"));
  // an unterminated table with no readable row
  refused(only([oneColumnLess]));
  // an unreadable row in a second table without "Spolu" on the last page
  refused(fixture + euroTable([oneColumnLess]));
});

test("5.1 V4 rule 8: a euro table without payments and total 0,00€ is fine", () => {
  const s = parseRevolut(fixture + euroTable([], "Spolu\t0,00€"), "jane novak");
  assert.equal(s.rows.length, 9);
});

// Review fixes: a table with € is a euro table whatever the form of its amounts.
const onlyTable = (rows, total) =>
  "Revolut Bank\nVýpis transakcií\n" +
  [head, ...rows, ...(total ? [total] : [])].join("\n");
const pdfOf = (text) =>
  makePdf(textToPages(text.replaceAll("Dobiť účet", "Iné").replace(/[^\x00-\xff€\t\n\f]/g, "n")));
const layouts = {
  "merged cells": [
    "4. 11. 2026\tLidl\tPredajca\t-1,00€ 9,00€ 0,00€ 0,00€ 0,00€",
    "Spolu\t-1,00€ 0,00€ 0,00€",
  ],
  "a decimal dot": [
    "4. 11. 2026\tLidl\tPredajca\t-1.00€\t9.00€\t0.00€\t0.00€\t0.00€",
    "Spolu\t-1.00€",
  ],
  "a separate euro sign": [
    "4. 11. 2026\tLidl\tPredajca\t-1,00\t€\t9,00\t€\t0,00\t€\t0,00\t€\t0,00\t€",
    "Spolu\t-1,00\t€",
  ],
};

for (const [name, [row, total]] of Object.entries(layouts)) {
  test(`5.1 V4 rule 8: euro amounts in ${name} are refused (second table, only table)`, async () => {
    const second = fixture + euroTable([row], total);
    const only = onlyTable([row], total);
    assert.throws(() => parseRevolut(second, ""), { code: "UNKNOWN_STATEMENT" });
    assert.throws(() => parseRevolut(only, ""), { code: "UNKNOWN_STATEMENT" });
    await assert.rejects(readStatement(pdfOf(second), "s.pdf", ""), {
      code: "UNKNOWN_STATEMENT",
    });
    await assert.rejects(readStatement(pdfOf(only), "s.pdf", ""), {
      code: "UNKNOWN_STATEMENT",
    });
  });
}

test("5.1 V4 rule 8: a table in another currency (no €) is still ignored", () => {
  const usd = euroTable(
    ["21. 11. 2026\tShop\tPredajca\t-5,00 USD\t5,00 USD\t0,00 USD\t0,00 USD\t0,00 USD"],
    "Spolu\t-5,00 USD",
  );
  assert.equal(parseRevolut(fixture + usd, "jane novak").rows.length, 9);
});

test("5.1 V4 rule 8: unreadable euro rows adding up to zero are still refused", () => {
  const a = "5. 11. 2026\tLidl\tPredajca\t-1,00€\t9,00€\t0,00€\t0,00€";
  const b = "6. 11. 2026\tShop\tPredajca\t1,00€\t10,00€\t0,00€\t0,00€";
  assert.throws(() => parseRevolut(fixture + euroTable([a, b], "Spolu\t0,00€"), ""), {
    code: "UNKNOWN_STATEMENT",
  });
});

test("5.1 V4 rule 3: the category is removed, the rest of the description is kept", () => {
  const row =
    "20. 11. 2026\tPlatba od\tJANE NOVAK Iné\t1,00€\t9,00€\t0,00€\t0,00€\t0,00€";
  const t = onlyTable([row], "Spolu\t1,00€");
  const s = parseRevolut(t, "jane novak");
  assert.deepEqual(show(s.rows), [["2026-11-20", 100, "JANE NOVAK", true]]);
  const sep = "20. 11. 2026\tPlatba od\tJANE NOVAK\tIné\t1,00€\t9,00€\t0,00€\t0,00€\t0,00€";
  assert.deepEqual(
    show(parseRevolut(onlyTable([sep], "Spolu\t1,00€"), "jane novak").rows),
    [["2026-11-20", 100, "JANE NOVAK", true]],
  );
});

test("5.1 V4 rule 3: an unknown category in its own cell does not get into the merchant", () => {
  const row = "20. 11. 2026\tLidl\tInvestície\t-1,00€\t9,00€\t0,00€\t0,00€\t0,00€";
  const s = parseRevolut(onlyTable([row], "Spolu\t-1,00€"), "");
  assert.equal(s.rows[0].merchant, "Lidl");
});

test("5.1 V4 rule 4: only the line directly after a transaction continues it", () => {
  const rows = [
    "20. 11. 2026\tLidl\tPredajca\t-1,00€\t9,00€\t0,00€\t0,00€\t0,00€",
    "Prevádzka Centrum",
    "Revolut Bank UAB",
    "Strana 2 z 5",
  ];
  const s = parseRevolut(onlyTable(rows, "Spolu\t-1,00€"), "");
  assert.equal(s.rows[0].merchant, "Lidl Prevádzka Centrum");
});

test("5.1 V4 rule 3: a category alone is not a merchant", () => {
  const row = "20. 11. 2026\tPredajca\t-1,00€\t9,00€\t0,00€\t0,00€\t0,00€";
  assert.equal(parseRevolut(onlyTable([row], "Spolu\t-1,00€"), "").rows[0].merchant, "");
});

test("5.1 V4 rule 8: rows merged into one cell are refused, also when they add up to zero", () => {
  const rows = [
    "20. 11. 2026\tLidl\tPredajca\t-1,00€\t9,00€\t0,00€\t0,00€\t0,00€",
    "21. 11. 2026 Shop Predajca -5,00€ 4,00€ 0,00€ 0,00€ 0,00€",
    "21. 11. 2026 Shop Predajca 5,00€ 9,00€ 0,00€ 0,00€ 0,00€",
  ];
  assert.throws(() => parseRevolut(onlyTable(rows, "Spolu\t-1,00€"), ""), { code: "UNKNOWN_STATEMENT" });
});

test("5.6 V4 rule 7: own transfer only with the right beginning and exactly the owner's words", () => {
  const own = (desc, owner, form = "NFC") => {
    const row = `20. 11. 2026\t${desc}\tIné\t1,00€\t9,00€\t0,00€\t0,00€\t0,00€`;
    return parseRevolut(onlyTable([row], "Spolu\t1,00€").normalize(form), owner).rows[0].own_transfer;
  };
  assert.equal(own("Platba od JANE NOVAK", "jane novak"), true);
  assert.equal(own("Prevod príjemcovi JANE NOVAK", "jane novak", "NFD"), true);
  assert.equal(own("JANE NOVAK", "jane novak"), false); // no "Platba od" and the like
  assert.equal(own("Platba od JANE NOVAK ML", "jane novak"), false); // somebody else
  assert.equal(own("Platba od JANE", "jane novak"), false);
  assert.equal(own("Platba od ***", ""), false); // no owner name
  assert.equal(own("Dobitie kartou", ""), true);
  assert.equal(own("Dobitieshop", ""), false);
});

test("5.1 V4 rule 8: the total decides the currency, a € in a description does not", () => {
  const usd = (row, total = "Spolu\t-5,00 USD\t0,00 USD") => `${fixture}\n\fDátum\tPopis\tKategória\n${row}\n${total}`;
  const row = (desc) => `21. 11. 2026\t${desc}\tPredajca\t-5,00 USD\t5,00 USD\t0,00 USD\t0,00 USD\t0,00 USD`;
  const read = (t) => parseRevolut(t, "jane novak").rows.length;
  assert.equal(read(usd(row("Poukážka 50€"))), 9);
  assert.equal(read(usd(`${row("Shop")}\nKurz 1$ = 0,92€`)), 9);
  assert.equal(read(usd(row("Shop"), "Spolu\t-$5.00\t$0.00")), 9);
  const refused = (t) => assert.throws(() => read(t), { code: "UNKNOWN_STATEMENT" });
  // euro written in another way, a total without a currency, rows and total that disagree
  refused(usd("21. 11. 2026\tLidl\tPredajca\t-1,00 EUR\t9,00 EUR\t0,00 EUR\t0,00 EUR\t0,00 EUR", "Spolu\t-1,00 EUR"));
  refused(usd(row("Shop"), "Spolu\t-5,00"));
  refused(usd("21. 11. 2026\tLidl\tPredajca\t-5,00€\t5,00€\t0,00€\t0,00€\t0,00€"));
});
