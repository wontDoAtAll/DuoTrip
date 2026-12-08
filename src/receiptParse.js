// Interpretazione del testo letto da uno scontrino (funzioni pure, senza browser).
// Input: righe {text, conf} lette dall'OCR. Output: importo, candidati, data, valuta, locale.
// Il risultato serve solo a precompilare il modulo: l'utente controlla sempre prima di salvare.
import { CURRENCIES } from './currencies.js';

const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

// ---------- Importi ----------

// Numeri con due decimali ("6,00", "16.74", "1.234,56"); scarta pezzi di date, orari, ID e prezzi al kg ("0,306")
const AMOUNT_RE = /(?<![\d.,/:\-])(\d{1,3}(?:[. ]\d{3})+|\d{1,6})\s?[.,]\s?(\d{2})(?![\d]|[.,]\d)/g;

// Parole che indicano il totale pagato (peso: quanto e' affidabile la riga)
const TOTAL_WORDS = [
  [/totale\s*complessivo|importo\s*totale|totale\s*da\s*pagare|da\s*pagare|zu\s*zahlen|do\s*zaplaty|suma\s*pln/, 5],
  [/importo\s*pagato|importo\s*eur|importo\s*dovuto|totale\s*eur|total\s*eur/, 4],
  [/pagamento\s*elettronico|pagamento\s*carta|pagato\s*con|\bcontanti\b|\bcarta\b/, 2.5],
  [/\btotale\b|\btotal\b|\bsumme\b|\bsuma\b|\brazem\b|\bsaldo\b/, 3],
  [/\bimporto\b/, 2],
];
// Righe che contengono importi che non sono il totale
const NOT_TOTAL = /\biva\b|imponibile|\bresto\b|sconto|subtotale|unit\b|unit\.|\bunitario|kg\b|eur\s*[/|il]\s*k|\bprezzo\b.*\bunit|mancia|\bmwst\b|\bptu\b|\bvat\b/;

function amountsIn(text) {
  const out = [];
  let m;
  AMOUNT_RE.lastIndex = 0;
  while ((m = AMOUNT_RE.exec(text))) {
    const intPart = m[1].replace(/[. ]/g, '');
    const v = Number(`${intPart}.${m[2]}`);
    if (Number.isFinite(v) && v > 0 && v < 1e6) out.push(v);
  }
  return out;
}

export function findAmounts(lines) {
  const score = new Map(); // valore -> {score, hits}
  const add = (v, s) => {
    const key = v.toFixed(2);
    const cur = score.get(key) || { value: v, score: 0, hits: 0 };
    cur.score += s;
    cur.hits += 1;
    score.set(key, cur);
  };
  for (const l of lines) {
    const t = norm(l.text);
    const vals = amountsIn(t);
    if (!vals.length) continue;
    if (NOT_TOTAL.test(t)) continue;
    let w = 0;
    for (const [re, weight] of TOTAL_WORDS) if (re.test(t)) w = Math.max(w, weight);
    // di solito il totale e' l'ultimo numero della riga (allineato a destra)
    if (w > 0) add(vals[vals.length - 1], w);
    else for (const v of vals) add(v, 0.3);
  }
  const cands = [...score.values()].sort((a, b) => b.score - a.score || b.hits - a.hits || b.value - a.value);
  const best = cands[0];
  let amount = null;
  let confidence = 'none';
  if (best && best.score >= 3) {
    amount = best.value;
    const rival = cands.find((c) => c !== best && c.score >= 3);
    confidence = best.score >= 4 && !rival ? 'high' : 'medium';
  }
  return { amount, confidence, candidates: cands.slice(0, 5).map((c) => c.value) };
}

// ---------- Data ----------

const pad = (n) => String(n).padStart(2, '0');
const DATE_RE = /(?<![\d/.\-])(\d{4})-(\d{2})-(\d{2})(?!\d)|(?<![\d/.\-])(\d{1,2})\s?[/\-.]\s?(\d{1,2})\s?[/\-.]\s?(\d{4}|\d{2})(?!\d)/g;

function validISO(y, m, d, today) {
  if (y < 2015 || m < 1 || m > 12 || d < 1) return null;
  const dim = new Date(y, m, 0).getDate();
  if (d > dim) return null;
  const iso = `${y}-${pad(m)}-${pad(d)}`;
  // non nel futuro (con un giorno di tolleranza per i fusi orari)
  const limit = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  if (new Date(y, m - 1, d) > limit) return null;
  return iso;
}

export function findDate(lines, { usFormat = false, today = new Date() } = {}) {
  const score = new Map();
  for (const l of lines) {
    const t = norm(l.text);
    if (/scad|valid|expir|exp\./.test(t)) continue; // scadenza carta
    let m;
    DATE_RE.lastIndex = 0;
    while ((m = DATE_RE.exec(t))) {
      let iso = null;
      if (m[1]) iso = validISO(Number(m[1]), Number(m[2]), Number(m[3]), today);
      else {
        const a = Number(m[4]);
        const b = Number(m[5]);
        let y = Number(m[6]);
        if (y < 100) y += 2000;
        const dmy = validISO(y, b, a, today); // giorno/mese
        const mdy = usFormat ? validISO(y, a, b, today) : null; // mese/giorno (solo scontrini USA)
        iso = usFormat ? mdy || dmy : dmy;
      }
      if (!iso) continue;
      const cur = score.get(iso) || 0;
      score.set(iso, cur + 1 + (/\bdata\b|\bdate\b|\bdatum\b|\bdata\s*e\s*ora/.test(t) ? 1 : 0));
    }
  }
  const best = [...score.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1))[0];
  return best ? best[0] : null;
}

// ---------- Valuta ----------

const KNOWN = new Set(CURRENCIES.map((c) => c[0]));
const NUM_CODES = { 978: 'EUR', 985: 'PLN', 840: 'USD', 826: 'GBP', 756: 'CHF', 203: 'CZK', 348: 'HUF', 946: 'RON', 208: 'DKK', 578: 'NOK', 752: 'SEK' };
const CUR_PATTERNS = [
  ['EUR', /\beur\b|€|\beuro\b/gi],
  ['PLN', /\bpln\b|zł|\bzl\b/gi],
  ['USD', /\busd\b|\$/gi],
  ['GBP', /\bgbp\b|£/gi],
  ['CHF', /\bchf\b/gi],
  ['CZK', /\bczk\b|kč/gi],
  ['HUF', /\bhuf\b/gi],
];

export function findCurrency(lines) {
  const text = lines.map((l) => l.text).join('\n');
  const tr = /TrCC\s*(\d{3})/i.exec(text); // codice valuta ISO numerico stampato sugli scontrini POS
  if (tr && NUM_CODES[tr[1]] && KNOWN.has(NUM_CODES[tr[1]])) return NUM_CODES[tr[1]];
  let best = null;
  let bestN = 0;
  for (const [code, re] of CUR_PATTERNS) {
    const n = (text.match(re) || []).length;
    if (n > bestN && KNOWN.has(code)) {
      best = code;
      bestN = n;
    }
  }
  return best;
}

// ---------- Locale ----------

const SKIP_LINE = /^(documento|ricevuta|scontrino|fattura|copia|cliente|acquisto|nex[it]|mastercard|visa|maestro|bancomat|pagobancomat|vpay|amex|american express|contactless|p\.?\s?iva|partita|cod\.|tel|fax|via\b|viale|piazza|corso|largo|strada|www|http|descrizione|prodotto|totale|data|ora\b|rt\b|bps|bper|intesa|unicredit|banca|sumup|satispay|paypal|[a-z]{0,3}\d)/;
const SMALL = new Set(['di', 'da', 'del', 'della', 'dei', 'delle', 'e', 'la', 'il', 'lo', 'al', 'alla', 'a', 'in', 'per']);
const LEGAL = /\s+(s\.?\s?r\.?\s?l\.?s?\.?|s\.?\s?p\.?\s?a\.?|s\.?\s?n\.?\s?c\.?|s\.?\s?a\.?\s?s\.?|gmbh(\/srl)?|ltd|llc|inc|sp\.?\s?z\.?\s?o\.?\s?o\.?)\s*$/i;

function titleCase(s) {
  if (s !== s.toUpperCase()) return s; // gia' in minuscolo/misto: non si tocca
  return s
    .toLowerCase()
    .split(' ')
    .map((w, i) => (i > 0 && SMALL.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

const letterCount = (w) => (w.match(/\p{L}/gu) || []).length;

function cleanName(s) {
  let t = String(s || '')
    .replace(/[^\p{L}\p{N}\s.,'&/\-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  let tk = t.split(' ').filter(Boolean);
  // rumore dell'OCR ai bordi della riga: pezzi di una o due lettere ("O ATB Servizi i")
  while (tk.length > 1 && letterCount(tk[0]) <= 2) tk.shift();
  while (tk.length > 1 && letterCount(tk[tk.length - 1]) <= 2) tk.pop();
  // riga scritta in maiuscolo con un pezzo minuscolo ai bordi: e' rumore ("RIFUGIO MELLO ... fico")
  const isUp = (w) => letterCount(w) >= 2 && w === w.toUpperCase();
  const isLow = (w) => letterCount(w) >= 2 && w === w.toLowerCase();
  if (tk.filter(isUp).length >= 2) {
    while (tk.length > 1 && isLow(tk[0])) tk.shift();
    while (tk.length > 1 && isLow(tk[tk.length - 1])) tk.pop();
  }
  t = tk.join(' ');
  t = t.replace(/^[^\p{L}\p{N}]+/u, '').replace(/[^\p{L}\p{N}.]+$/u, '');
  t = t.replace(LEGAL, '').trim();
  return t;
}

function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

function plausibleName(l) {
  const t = cleanName(l.text);
  const letters = letterCount(t);
  if (letters < 4) return null;
  const digits = (t.match(/\d/g) || []).length;
  if (digits > letters * 0.4) return null;
  // indirizzo: "Schwalbengasse 5" (controllo sulla riga prima di togliere il rumore ai bordi)
  const pre = String(l.text || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ');
  if (/\p{L}{4,}\s\d{1,3}(\s|$)/u.test(pre)) return null;
  if (SKIP_LINE.test(norm(t))) return null;
  if (!t.split(' ').some((w) => letterCount(w) >= 3)) return null;
  if (typeof l.conf === 'number' && l.conf < 60) return null;
  return t;
}

export function findMerchant(lines) {
  // di solito il nome del locale e' una delle prime righe leggibili dello scontrino
  for (const l of lines.slice(0, 10)) {
    const n = plausibleName(l);
    if (n) return titleCase(n).slice(0, 80);
  }
  // altrimenti, sulle ricevute POS, il nome dell'esercente segue la riga "ACQUISTO"
  const i = lines.findIndex((l) => {
    const w = cleanName(norm(l.text)).replace(/[^a-z]/g, '');
    return w.length >= 6 && w.length <= 9 && lev(w, 'acquisto') <= 2;
  });
  if (i >= 0)
    for (let k = i + 1; k < Math.min(lines.length, i + 4); k++) {
      const n = plausibleName(lines[k]);
      if (n) return titleCase(n).slice(0, 80);
    }
  return '';
}

// ---------- Tutto insieme ----------

export function parseReceipt(lines, opts = {}) {
  const ls = (lines || []).filter((l) => l && String(l.text || '').trim());
  const currency = findCurrency(ls);
  const amounts = findAmounts(ls);
  const date = findDate(ls, { usFormat: currency === 'USD', today: opts.today });
  return { ...amounts, date, currency, merchant: findMerchant(ls) };
}
