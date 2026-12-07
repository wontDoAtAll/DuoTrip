// Prepara la foto scelta come immagine del viaggio: ritaglio centrale 2:1, ridimensionamento e compressione JPEG.
// L'immagine viene salvata nel documento del viaggio (Firestore), quindi deve restare piccola:
// il limite di un documento e' 1 MB, qui si resta intorno a 100-160 KB.
const W = 1200;
const H = 600;
const MAX_CHARS = 220000;

async function loadSource(file) {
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
      reject(new Error('Immagine non leggibile'));
    };
    img.src = url;
  });
}

export async function fileToCover(file) {
  if (!file || !/^image\//.test(file.type)) throw new Error('Scegli un file immagine');
  const src = await loadSource(file);
  const sw = src.width;
  const sh = src.height;
  let cw = sw;
  let ch = sw / 2;
  if (ch > sh) {
    ch = sh;
    cw = sh * 2;
  }
  const sx = (sw - cw) / 2;
  const sy = (sh - ch) / 2;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.drawImage(src, sx, sy, cw, ch, 0, 0, W, H);
  if (src.close) src.close();
  let q = 0.8;
  let out = canvas.toDataURL('image/jpeg', q);
  while (out.length > MAX_CHARS && q > 0.35) {
    q -= 0.1;
    out = canvas.toDataURL('image/jpeg', q);
  }
  if (out.length > MAX_CHARS) throw new Error('Immagine troppo pesante');
  return out;
}

// Accetta solo immagini JPEG create dall'app (evita contenuti inattesi nel campo)
export const isCover = (s) => typeof s === 'string' && s.startsWith('data:image/jpeg;base64,');
