// Lettura di uno scontrino da foto, interamente sul telefono (OCR Tesseract.js, file nella cartella vendor).
// La foto non viene salvata ne' inviata: resta in memoria il tempo della lettura e poi viene scartata.
import { parseReceipt } from './receiptParse.js';

const LANGS = ['ita']; // per scontrini stranieri si potranno aggiungere altre lingue (es. 'pol') e il relativo file in vendor/tesseract/lang
const MAX_SIDE = 2400; // lato lungo massimo della foto di lavoro, per non riempire la memoria del telefono
const TARGET_W = 1800; // larghezza a cui portare lo scontrino prima della lettura

const abs = (p) => new URL(p, document.baseURI).href;

let scriptPromise = null;
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'vendor/tesseract/tesseract.min.js';
      s.onload = () => resolve(window.Tesseract);
      s.onerror = () => {
        scriptPromise = null;
        reject(new Error('motore di lettura non trovato: controlla la cartella vendor/tesseract su GitHub e la connessione'));
      };
      document.head.appendChild(s);
    });
  }
  return scriptPromise;
}

async function decode(file) {
  if (window.createImageBitmap) {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch (e) {
      /* si prova con il metodo classico */
    }
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('immagine non leggibile'));
    };
    img.src = url;
  });
}

// Soglia di Otsu su un istogramma a 256 livelli
function otsu(hist, total) {
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      thr = t;
    }
  }
  return thr;
}

// Trova il foglio dello scontrino (la zona chiara piu' grande) su una versione piccola dell'immagine.
// Restituisce il riquadro in frazioni 0..1, oppure null se non e' riconoscibile e conviene usare tutta la foto.
function findPaperBox(src, sw, sh) {
  const w = 160;
  const h = Math.max(20, Math.round((w * sh) / sw));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(src, 0, 0, sw, sh, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  const g = new Uint8Array(w * h);
  const hist = new Array(256).fill(0);
  for (let i = 0; i < w * h; i++) {
    const v = Math.round(0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]);
    g[i] = v;
    hist[v]++;
  }
  const thr = otsu(hist, w * h);
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = g[i] > thr ? 1 : 0;
  // componente connessa piu' grande
  const seen = new Uint8Array(w * h);
  let best = null;
  const stack = [];
  for (let s = 0; s < w * h; s++) {
    if (!mask[s] || seen[s]) continue;
    let area = 0;
    let x0 = w;
    let y0 = h;
    let x1 = 0;
    let y1 = 0;
    stack.push(s);
    seen[s] = 1;
    while (stack.length) {
      const p = stack.pop();
      const x = p % w;
      const y = (p - x) / w;
      area++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (x > 0 && mask[p - 1] && !seen[p - 1]) (seen[p - 1] = 1), stack.push(p - 1);
      if (x < w - 1 && mask[p + 1] && !seen[p + 1]) (seen[p + 1] = 1), stack.push(p + 1);
      if (y > 0 && mask[p - w] && !seen[p - w]) (seen[p - w] = 1), stack.push(p - w);
      if (y < h - 1 && mask[p + w] && !seen[p + w]) (seen[p + w] = 1), stack.push(p + w);
    }
    if (!best || area > best.area) best = { area, x0, y0, x1, y1 };
  }
  if (!best) return null;
  const bw = best.x1 - best.x0 + 1;
  const bh = best.y1 - best.y0 + 1;
  const frac = (bw * bh) / (w * h);
  if (best.area < w * h * 0.08 || frac > 0.97) return null;
  const mx = 0.02;
  const my = 0.02;
  return {
    x: Math.max(0, best.x0 / w - mx),
    y: Math.max(0, best.y0 / h - my),
    w: Math.min(1, (best.x1 + 1) / w + mx) - Math.max(0, best.x0 / w - mx),
    h: Math.min(1, (best.y1 + 1) / h + my) - Math.max(0, best.y0 / h - my),
  };
}

// Foto -> canvas in scala di grigi, ritagliato sul foglio, con contrasto stretto sul 2%-98% dei grigi
export async function prepareImage(file, { crop = true } = {}) {
  const src = await decode(file);
  try {
    const sw = src.width;
    const sh = src.height;
    let box = crop ? findPaperBox(src, sw, sh) : null;
    const rx = box ? box.x * sw : 0;
    const ry = box ? box.y * sh : 0;
    const rw = box ? box.w * sw : sw;
    const rh = box ? box.h * sh : sh;
    // scala: porta lo scontrino a ~TARGET_W di larghezza, senza esagerare
    let scale = Math.min(2, Math.max(0.5, TARGET_W / rw));
    if (Math.max(rw, rh) * scale > MAX_SIDE * 1.5) scale = (MAX_SIDE * 1.5) / Math.max(rw, rh);
    const cw = Math.max(1, Math.round(rw * scale));
    const ch = Math.max(1, Math.round(rh * scale));
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, rx, ry, rw, rh, 0, 0, cw, ch);
    const img = ctx.getImageData(0, 0, cw, ch);
    const d = img.data;
    const hist = new Array(256).fill(0);
    for (let i = 0; i < d.length; i += 4) {
      const v = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
      d[i] = v;
      hist[v]++;
    }
    const n = cw * ch;
    let acc = 0;
    let lo = 0;
    let hi = 255;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (acc >= n * 0.02) {
        lo = i;
        break;
      }
    }
    acc = 0;
    for (let i = 255; i >= 0; i--) {
      acc += hist[i];
      if (acc >= n * 0.02) {
        hi = i;
        break;
      }
    }
    const span = Math.max(30, hi - lo);
    for (let i = 0; i < d.length; i += 4) {
      const v = Math.max(0, Math.min(255, Math.round(((d[i] - lo) * 255) / span)));
      d[i] = d[i + 1] = d[i + 2] = v;
      d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return { canvas, cropped: !!box };
  } finally {
    if (src.close) src.close();
  }
}

const STATUS_IT = {
  'loading tesseract core': 'Preparo il motore di lettura (solo la prima volta)…',
  'initializing tesseract': 'Preparo il motore di lettura…',
  'loading language traineddata': 'Carico la lingua (solo la prima volta)…',
  'initializing api': 'Preparo il motore di lettura…',
  'recognizing text': 'Leggo lo scontrino…',
};

// Flatten dell'output di Tesseract.js in righe {text, conf}
function toLines(data) {
  const out = [];
  for (const b of data.blocks || [])
    for (const p of b.paragraphs || [])
      for (const l of p.lines || []) out.push({ text: String(l.text || '').replace(/\s+/g, ' ').trim(), conf: l.confidence });
  if (!out.length && data.text) for (const t of String(data.text).split('\n')) out.push({ text: t.trim() });
  return out;
}

// Crea il motore di lettura, esegue fn(worker) e lo chiude sempre (libera la memoria del telefono)
async function withWorker(onProgress, fn) {
  const T = await loadTesseract();
  const worker = await T.createWorker(LANGS.length === 1 ? LANGS[0] : LANGS, 1, {
    workerPath: abs('vendor/tesseract/worker.min.js'),
    corePath: abs('vendor/tesseract/core'),
    langPath: abs('vendor/tesseract/lang'),
    workerBlobURL: false,
    logger: (m) => {
      if (onProgress && m && STATUS_IT[m.status]) onProgress(STATUS_IT[m.status], m.progress);
    },
  });
  try {
    return await fn(worker, T);
  } finally {
    worker.terminate().catch(() => {});
  }
}

async function recognize(worker, T, canvas, psm) {
  await worker.setParameters({ tessedit_pageseg_mode: String(psm), preserve_interword_spaces: '1' });
  const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true });
  return toLines(data);
}

export const ocrCanvas = (canvas, onProgress, psm = 6) => withWorker(onProgress, (w, T) => recognize(w, T, canvas, psm));

const incomplete = (r) => r.amount == null || !r.date;

// Legge una foto di scontrino e restituisce i dati trovati. La foto non viene conservata.
// Prima lettura sul foglio ritagliato; se importo o data non risultano, seconda lettura sulla foto intera
// e le due vengono unite (i valori confermati da entrambe le letture pesano di piu').
export async function readReceipt(file, onProgress) {
  if (!file || !/^image\//.test(file.type || 'image/')) throw new Error('scegli un file immagine');
  onProgress && onProgress('Preparo la foto…', 0);
  const first = await prepareImage(file);
  let second = null;
  try {
    return await withWorker(onProgress, async (w, T) => {
      const lines1 = await recognize(w, T, first.canvas, 6);
      let res = parseReceipt(lines1);
      if (!incomplete(res)) return res;
      onProgress && onProgress('Provo una seconda lettura…', 0);
      second = await prepareImage(file, { crop: !first.cropped });
      const lines2 = await recognize(w, T, second.canvas, first.cropped ? 6 : 4);
      res = parseReceipt([...lines1, ...lines2]);
      return res;
    });
  } finally {
    first.canvas.width = first.canvas.height = 0; // libera la memoria
    if (second) second.canvas.width = second.canvas.height = 0;
  }
}
