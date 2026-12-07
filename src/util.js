// Funzioni di utilita' generiche (formattazione, parsing, escaping)

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const round6 = (n) => Math.round((Number(n) + Number.EPSILON) * 1e6) / 1e6;

const pad = (n) => String(n).padStart(2, '0');

export function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Sostituisce gli spazi "speciali" prodotti da Intl con spazi normali
const clean = (s) => s.replace(/[  ]/g, ' ');

const numFmt = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const fmtNum = (n) => clean(numFmt.format(Number(n) || 0));

export function fmtMoney(n, cur) {
  try {
    return clean(new Intl.NumberFormat('it-IT', { style: 'currency', currency: cur }).format(Number(n) || 0));
  } catch (e) {
    return `${fmtNum(n)} ${cur}`;
  }
}

export function fmtDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

const dayFmt = new Intl.DateTimeFormat('it-IT', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
export function fmtDayLong(iso) {
  return dayFmt.format(new Date(`${iso}T12:00:00`));
}

// Accetta "12,50", "12.50", "1.234,56", "1,234.56"
export function parseAmount(str) {
  let s = String(str ?? '').trim().replace(/\s/g, '');
  if (!s) return NaN;
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (lastComma >= 0) {
    s = s.replace(',', '.');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

export const firstGrapheme = (s, fallback = '🏷️') => Array.from(String(s || '').trim())[0] || fallback;

export function slug(s) {
  return String(s || 'viaggio')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'viaggio';
}
