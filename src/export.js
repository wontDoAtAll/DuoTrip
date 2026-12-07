// Export PDF (jsPDF + autotable, caricati solo al primo uso) e CSV
import { computeBalances, settlements, categoryTotals, sortExpenses } from './calc.js';
import { fmtNum, fmtDate, slug, todayISO } from './util.js';

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`file ${src} non trovato o non raggiungibile (controlla la cartella vendor su GitHub e la connessione)`));
    document.head.appendChild(s);
  });
}

async function loadPdfLibs() {
  if (!(window.jspdf && window.jspdf.jsPDF)) await loadScript('vendor/jspdf.umd.min.js');
  const probe = new window.jspdf.jsPDF();
  if (typeof probe.autoTable !== 'function') await loadScript('vendor/jspdf.plugin.autotable.min.js');
  return window.jspdf.jsPDF;
}

// I font standard del PDF coprono il Latin-1 (accenti italiani inclusi) ma non polacco, emoji, ecc.
// Qui i caratteri non supportati vengono ridotti alla lettera base o rimossi.
function pdfSafe(s) {
  return String(s ?? '')
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/€/g, 'EUR')
    .split('')
    .map((ch) => (ch.charCodeAt(0) <= 255 ? ch : ch.normalize('NFD').replace(/[̀-ͯ]/g, '')))
    .join('')
    .replace(/[^\u0000-ÿ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const typeLabel = (e) => (e.type === 'personal' ? 'Personale' : 'Gruppo');

/**
 * ctx: { group, expenses (gia' filtrate o tutte), allExpenses, payments, full: boolean, filterNote: string }
 * full = true  -> include saldo e rimborsi (calcolati su tutte le spese)
 * full = false -> export parziale: riepilogo e categorie sulle sole spese filtrate
 */
export async function exportPdf(ctx) {
  const { group, expenses, allExpenses, payments, full, filterNote } = ctx;
  const JsPDF = await loadPdfLibs();
  const doc = new JsPDF({ unit: 'mm', format: 'a4' });
  const base = group.baseCurrency;
  const nameOf = (uid) => pdfSafe(group.members?.[uid]?.name || 'Sconosciuto');
  const catName = (id) => pdfSafe((group.categories || []).find((c) => c.id === id)?.name || 'Categoria eliminata');
  const teal = [15, 118, 110];
  const table = (opts) => doc.autoTable({ margin: { left: 14, right: 14 }, styles: { fontSize: 9, cellPadding: 1.8 }, headStyles: { fillColor: teal }, ...opts });

  doc.setFontSize(18);
  doc.setTextColor(20);
  doc.text(pdfSafe(group.name), 14, 18);
  doc.setFontSize(9);
  doc.setTextColor(100);
  doc.text(pdfSafe(`Spese di viaggio · valuta base ${base} · generato il ${fmtDate(todayISO())}`), 14, 24);
  let y = 28;
  if (!full && filterNote) {
    doc.text(pdfSafe(`Export parziale (filtri attivi): ${filterNote}`), 14, y + 2);
    y += 6;
  }
  doc.setTextColor(20);

  // Riepilogo per persona
  const scope = full ? allExpenses : expenses;
  const calc = computeBalances(group, scope, full ? payments : []);
  const head = full
    ? [['Persona', 'Ha speso (tot.)', 'Spese di gruppo', 'Spese personali', 'Saldo']]
    : [['Persona', 'Ha speso (tot.)', 'Spese di gruppo', 'Spese personali']];
  const body = (group.memberUids || []).map((u) => {
    const r = calc.rows[u];
    const line = [nameOf(u), fmtNum(r.totalPaid), fmtNum(r.paidGroup), fmtNum(r.personal)];
    if (full) line.push((r.balance > 0 ? '+' : '') + fmtNum(r.balance));
    return line;
  });
  doc.setFontSize(12);
  doc.text('Riepilogo', 14, y + 6);
  table({ startY: y + 9, head, body, columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' } } });
  y = doc.lastAutoTable.finalY + 5;

  doc.setFontSize(10);
  doc.text(pdfSafe(`Totale spese di gruppo: ${fmtNum(calc.groupTotal)} ${base}   ·   Totale personali: ${fmtNum(calc.personalTotal)} ${base}`), 14, y);
  y += 5;
  if (full) {
    const sets = settlements(calc.rows);
    doc.setFontSize(11);
    if (!sets.length) doc.text('Siete in pari: nessun importo da rimborsare.', 14, y);
    else sets.forEach((s, i) => doc.text(pdfSafe(`${nameOf(s.from)} deve dare a ${nameOf(s.to)}: ${fmtNum(s.amount)} ${base}`), 14, y + i * 5));
    y += Math.max(1, sets.length) * 5 + 3;
  }

  // Per categoria
  const cats = categoryTotals(scope, 'all');
  if (cats.list.length) {
    doc.setFontSize(12);
    doc.text('Per categoria', 14, y + 4);
    table({
      startY: y + 7,
      head: [['Categoria', `Importo (${base})`, '%']],
      body: cats.list.map((c) => [catName(c.categoryId), fmtNum(c.amount), fmtNum(c.pct) + '%']),
      foot: [['Totale', fmtNum(cats.total), '']],
      footStyles: { fillColor: [230, 238, 237], textColor: 20 },
      columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' } },
    });
    y = doc.lastAutoTable.finalY + 5;
  }

  // Elenco spese
  const list = sortExpenses(expenses).reverse();
  doc.setFontSize(12);
  if (y > 250) {
    doc.addPage();
    y = 14;
  }
  doc.text(`Elenco spese (${list.length})`, 14, y + 4);
  table({
    startY: y + 7,
    head: [['Data', 'Descrizione', 'Categoria', 'Pagato da', 'Tipo', 'Importo', `${base}`]],
    body: list.map((e) => [
      fmtDate(e.date),
      pdfSafe(e.description || ''),
      catName(e.categoryId),
      nameOf(e.paidBy),
      typeLabel(e),
      e.currency === base ? '' : `${fmtNum(e.amount)} ${e.currency}`,
      fmtNum(e.amountBase),
    ]),
    columnStyles: { 5: { halign: 'right' }, 6: { halign: 'right' } },
    styles: { fontSize: 8, cellPadding: 1.5 },
  });
  y = doc.lastAutoTable.finalY + 5;

  // Rimborsi registrati (solo export completo)
  if (full && payments.length) {
    if (y > 250) {
      doc.addPage();
      y = 14;
    }
    doc.setFontSize(12);
    doc.text('Rimborsi registrati', 14, y + 4);
    table({
      startY: y + 7,
      head: [['Data', 'Da', 'A', `Importo (${base})`, 'Nota']],
      body: [...payments].sort((a, b) => (a.date < b.date ? -1 : 1)).map((p) => [fmtDate(p.date), nameOf(p.from), nameOf(p.to), fmtNum(p.amount), pdfSafe(p.note || '')]),
      columnStyles: { 3: { halign: 'right' } },
    });
  }

  // Numerazione pagine
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(130);
    doc.text(`Pagina ${i} di ${pages}`, 196, 290, { align: 'right' });
  }
  doc.save(`Spese-${slug(group.name)}-${todayISO()}.pdf`);
}

export function exportCsv(group, expenses) {
  const base = group.baseCurrency;
  const nameOf = (uid) => group.members?.[uid]?.name || 'Sconosciuto';
  const catName = (id) => (group.categories || []).find((c) => c.id === id)?.name || 'Categoria eliminata';
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const num = (n) => String(n ?? '').replace('.', ',');
  const rows = [['Data', 'Descrizione', 'Categoria', 'Pagato da', 'Tipo', 'Importo', 'Valuta', 'Cambio', `Importo ${base}`]];
  sortExpenses(expenses)
    .reverse()
    .forEach((e) => rows.push([fmtDate(e.date), e.description || '', catName(e.categoryId), nameOf(e.paidBy), typeLabel(e), num(e.amount), e.currency, num(e.rate), num(e.amountBase)]));
  const csv = '﻿' + rows.map((r) => r.map(q).join(';')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `Spese-${slug(group.name)}-${todayISO()}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
