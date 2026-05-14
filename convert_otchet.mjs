/**
 * vtb-debt-export — отчёт (HTML как .xls) → файл для ВТБ (CSV ';', UTF-8).
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const COMPANY = 'ООО "Самара Секьюрити Сервис"';
const EXCLUDE_SERVICE = "Обслуживание охранной сигнализации";
const OUT_PREFIX = "6315622422_40702810254400007263_000_";

function cellText(html) {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .trim();
}

function parseRows(html) {
  const rows = [];
  const trRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let m;
  while ((m = trRe.exec(html))) {
    const inner = m[1];
    const cells = [];
    const tdRe = /<td[^>]*>([\s\S]*?)<\/td>/gi;
    let tm;
    while ((tm = tdRe.exec(inner))) {
      cells.push(cellText(tm[1]));
    }
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}

function parseSaldoEuroNumber(s) {
  const cleaned = String(s).replace(/\s/g, "").replace(",", ".");
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) ? n : NaN;
}

/** Запятая как десятичный разделитель, 2 знака; минус только слева */
function saldoOut(n) {
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  const [intPart, frac] = abs.toFixed(2).split(".");
  return `${sign}${intPart},${frac}`;
}

function escapeCsv(field, delim) {
  const s = String(field);
  if (s.includes(delim) || s.includes('"') || s.includes("\n") || s.includes("\r")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/** Самый свежий по дате изменения `.xls` в каталоге (HTML, сохранённый как Excel). */
function newestXlsInDir(dir) {
  let bestPath = null;
  let bestMtime = -Infinity;
  for (const name of fs.readdirSync(dir)) {
    if (path.extname(name).toLowerCase() !== ".xls") continue;
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (!st.isFile()) continue;
    const t = st.mtimeMs;
    if (t > bestMtime) {
      bestMtime = t;
      bestPath = full;
    }
  }
  return bestPath;
}

function main() {
  const INPUT = newestXlsInDir(DIR);
  if (!INPUT) {
    console.error(`В папке со скриптом нет файлов .xls: ${DIR}`);
    process.exit(1);
  }
  console.log(`Входной файл: ${path.basename(INPUT)}`);
  const html = fs.readFileSync(INPUT, "utf8");
  const all = parseRows(html);
  const wide = all.filter((r) => r.length >= 17);
  if (wide.length < 3) {
    console.error("Не найдена таблица с 17+ колонками.");
    process.exit(1);
  }

  const headerRow = wide[0];
  const idxMap = {};
  for (let i = 0; i < headerRow.length; i++) {
    idxMap[headerRow[i]] = i;
  }

  const colLc = idxMap["Лицевой счет"];
  const colFio = idxMap["ФИО абонента"];
  const colAddr = idxMap["Адрес"];
  const colSaldo = idxMap["Исходящее сальдо"];
  const colPrincipial = idxMap["Принципал"];

  if ([colLc, colFio, colAddr, colSaldo, colPrincipial].some((x) => x === undefined)) {
    console.error("Не найдены нужные столбцы в заголовке:", idxMap);
    process.exit(1);
  }

  const dataRows = wide.slice(2);
  const now = new Date();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  const period = `${mm}${dd}`;
  const outName = `${OUT_PREFIX}${period}.txt`;
  const outPath = path.join(DIR, outName);

  const delim = ";";
  /** По нормализованному адресу: сумма исходных «Исходящее сальдо» до инверсии; лицевой счёт и ФИО — с первой встретившейся строки. */
  const byAddress = new Map();

  for (const row of dataRows) {
    const principal = row[colPrincipial] ?? "";
    if (!principal.includes(COMPANY)) continue;
    const rowText = row.join(" ");
    if (rowText.includes(EXCLUDE_SERVICE)) continue;

    const lc = row[colLc] ?? "";
    const fio = (row[colFio] ?? "").replace(/\s+/g, " ").trim();
    const addr = (row[colAddr] ?? "").replace(/\s+/g, " ").trim();
    const rawSaldo = row[colSaldo] ?? "";
    const saldoNum = parseSaldoEuroNumber(rawSaldo);
    const addend = Number.isFinite(saldoNum) ? saldoNum : NaN;

    let g = byAddress.get(addr);
    if (!g) {
      g = { lc, fio, addr, saldoSum: 0, hadNumericSaldo: false };
      byAddress.set(addr, g);
    }
    if (Number.isFinite(addend)) {
      g.saldoSum += addend;
      g.hadNumericSaldo = true;
    }
  }

  const lines = [];
  for (const g of byAddress.values()) {
    const saldoStr = g.hadNumericSaldo ? saldoOut(-g.saldoSum) : "";
    lines.push([g.lc, g.fio, g.addr, period, saldoStr].map((c) => escapeCsv(c, delim)).join(delim));
  }

  fs.writeFileSync(outPath, lines.join("\r\n"), "utf8");
  console.log(`Записано строк: ${lines.length} → ${outPath}`);
}

main();
