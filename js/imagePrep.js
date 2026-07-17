// imagePrep.js — Pré-processamento de imagem antes do OCR
//
// Digitalizações reais chegam tortas (skew de alguns graus) ou giradas
// (90°/180°/270°). O Tesseract degrada rápido com skew: corrigimos ângulos
// pequenos aqui via perfil de projeção horizontal; orientações de 90°/180°/270°
// são tratadas em ocr.js testando rotações quando a confiança do OCR sai baixa.

const DESKEW_MAX_ANGLE = 7;      // graus; além disso é rotação de orientação, não skew
const DESKEW_STEP = 0.5;         // resolução angular da busca
const DESKEW_MIN_ANGLE = 0.6;    // abaixo disso não vale o custo de rotacionar
const DESKEW_SAMPLE_WIDTH = 700; // busca do ângulo roda em versão reduzida (rápido)

// Rotaciona um canvas em múltiplos de 90° (0, 90, 180, 270).
export function rotateCanvas90(canvas, deg) {
  if (deg % 360 === 0) return canvas;
  const out = document.createElement('canvas');
  const swap = deg === 90 || deg === 270;
  out.width = swap ? canvas.height : canvas.width;
  out.height = swap ? canvas.width : canvas.height;
  const ctx = out.getContext('2d');
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((deg * Math.PI) / 180);
  ctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return out;
}

// Rotaciona por ângulo arbitrário (pequeno), com fundo branco para não criar
// bordas pretas que o Tesseract interpretaria como conteúdo.
function rotateCanvasSmall(canvas, deg) {
  const rad = (deg * Math.PI) / 180;
  const out = document.createElement('canvas');
  out.width = canvas.width;
  out.height = canvas.height;
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate(rad);
  ctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return out;
}

// Estima o ângulo de skew maximizando a variância do perfil de projeção
// horizontal: quando as linhas de texto estão retas, as somas por linha têm
// picos (linhas) e vales (entrelinhas) bem marcados — variância máxima.
export function estimateSkewAngle(canvas) {
  const scale = Math.min(1, DESKEW_SAMPLE_WIDTH / canvas.width);
  const w = Math.max(1, Math.round(canvas.width * scale));
  const h = Math.max(1, Math.round(canvas.height * scale));
  const small = document.createElement('canvas');
  small.width = w; small.height = h;
  const ctx = small.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);

  // binarização por limiar na média de luminância
  let sum = 0;
  const lum = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const l = (data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114) | 0;
    lum[i] = l; sum += l;
  }
  const threshold = (sum / (w * h)) * 0.85;

  // coleta pixels escuros (amostrados, teto de ~30k para custo previsível)
  const dark = [];
  const stride = Math.max(1, Math.floor((w * h) / 120000));
  for (let i = 0; i < w * h; i += stride) {
    if (lum[i] < threshold) dark.push(i);
  }
  if (dark.length < 200) return 0; // página quase vazia — nada a corrigir

  let bestAngle = 0, bestVariance = -1;
  for (let angle = -DESKEW_MAX_ANGLE; angle <= DESKEW_MAX_ANGLE; angle += DESKEW_STEP) {
    const tan = Math.tan((angle * Math.PI) / 180);
    const bins = new Float64Array(h + 2 * Math.ceil(w * Math.abs(tan)) + 2);
    const offset = Math.ceil(w * Math.abs(tan)) + 1;
    for (const i of dark) {
      const x = i % w, y = (i / w) | 0;
      const row = Math.round(y - x * tan) + offset;
      if (row >= 0 && row < bins.length) bins[row]++;
    }
    let mean = 0;
    for (const b of bins) mean += b;
    mean /= bins.length;
    let variance = 0;
    for (const b of bins) variance += (b - mean) * (b - mean);
    if (variance > bestVariance) { bestVariance = variance; bestAngle = angle; }
  }
  return bestAngle;
}

// Corrige skew pequeno. Retorna o próprio canvas se o ângulo for desprezível.
export function deskewCanvas(canvas) {
  const angle = estimateSkewAngle(canvas);
  if (Math.abs(angle) < DESKEW_MIN_ANGLE) return canvas;
  // rotaciona no sentido oposto ao skew detectado
  return rotateCanvasSmall(canvas, -angle);
}

// Realce para OCR: escala de cinza + alargamento de contraste (percentis 5-95).
// Digitalizações municipais desbotadas/acinzentadas ganham muito com isso;
// evitamos binarização dura, que destrói carimbos e impressões fracas.
export function enhanceCanvasForOCR(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  const n = canvas.width * canvas.height;

  // histograma de luminância
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    const l = (d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114) | 0;
    hist[l]++;
  }
  // percentis 5 e 95
  let lo = 0, hi = 255, acc = 0;
  const p5 = n * 0.05, p95 = n * 0.95;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= p5) { lo = v; break; } }
  acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= p95) { hi = v; break; } }
  if (hi - lo < 10) return canvas; // imagem quase uniforme: não mexer

  const range = hi - lo;
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) lut[v] = Math.max(0, Math.min(255, ((v - lo) * 255) / range));

  for (let i = 0; i < n; i++) {
    const l = (d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114) | 0;
    const out = lut[l];
    d[i * 4] = out; d[i * 4 + 1] = out; d[i * 4 + 2] = out;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

// Converte um File de imagem em canvas (para unificar o pipeline de OCR).
export async function imageFileToCanvas(file) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas;
}
