// Cambio automatico: tassi di riferimento BCE tramite Frankfurter (v1, nessuna chiave richiesta).
// rate = quante unita' di valuta base valgono 1 unita' della valuta della spesa.
import { round6, todayISO } from './util.js';

const API = 'https://api.frankfurter.dev/v1';

function cacheGet(key) {
  try {
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : null;
  } catch (e) {
    return null;
  }
}
function cacheSet(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch (e) {
    /* storage non disponibile */
  }
}

/**
 * Restituisce { rate, date } oppure null se non disponibile (offline, errore, valuta non supportata).
 * Per date future usa l'ultimo cambio disponibile. Nei weekend il servizio restituisce l'ultimo giorno lavorativo.
 */
export async function getRate(from, to, date) {
  if (from === to) return { rate: 1, date };
  const useLatest = !date || date > todayISO();
  const when = useLatest ? 'latest' : date;
  const key = `rate:${from}:${to}:${when}${useLatest ? ':' + todayISO() : ''}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(`${API}/${when}?base=${encodeURIComponent(from)}&symbols=${encodeURIComponent(to)}`, { signal: ctrl.signal });
    if (!res.ok) return null;
    const data = await res.json();
    const r = data && data.rates && data.rates[to];
    if (!r) return null;
    const out = { rate: round6(r), date: data.date || when };
    cacheSet(key, out);
    return out;
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
