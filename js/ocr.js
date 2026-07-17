// ocr.js — Reconhecimento óptico de caracteres (usado apenas quando o PDF/imagem não tem texto embutido)
/* global Tesseract */
import { CONFIG } from './config.js';
import { deskewCanvas, rotateCanvas90, enhanceCanvasForOCR } from './imagePrep.js';

// ---------------------------------------------------------------------------
// Pool real de workers do Tesseract.
// O singleton anterior serializava todo o OCR, desperdiçando o paralelismo
// de MAX_CONCURRENT_WORKERS na varredura de arquivos. Aqui os workers são
// criados sob demanda (até OCR_POOL_SIZE) e reutilizados via fila: quem pede
// um worker com o pool cheio espera o próximo ficar livre.
// ---------------------------------------------------------------------------
const pool = {
  workers: [],   // todos os workers vivos
  idle: [],      // workers livres
  waiters: [],   // resolvers de quem está esperando worker
  creating: 0,   // criações em andamento (evita ultrapassar o teto em corrida)
};

async function acquireWorker() {
  if (pool.idle.length > 0) return pool.idle.pop();
  if (pool.workers.length + pool.creating < CONFIG.OCR_POOL_SIZE) {
    pool.creating++;
    try {
      const worker = await Tesseract.createWorker(CONFIG.OCR_LANG, 1, { logger: () => {} });
      pool.workers.push(worker);
      return worker;
    } finally {
      pool.creating--;
    }
  }
  return new Promise(resolve => pool.waiters.push(resolve));
}

function releaseWorker(worker) {
  const waiter = pool.waiters.shift();
  if (waiter) waiter(worker);
  else pool.idle.push(worker);
}

// Executa fn com um worker do pool, garantindo a devolução mesmo em erro.
async function withWorker(fn) {
  const worker = await acquireWorker();
  try {
    return await fn(worker);
  } finally {
    releaseWorker(worker);
  }
}

async function recognizeWith(worker, canvas) {
  const { data } = await worker.recognize(canvas, {}, { text: true });
  return { text: data.text || '', confidence: data.confidence ?? 0 };
}

// OCR "inteligente" de uma página:
//   1. corrige skew pequeno (deskew);
//   2. reconhece na orientação dada (knownRotation, se já descoberta em página anterior);
//   3. se a confiança sair baixa e a orientação ainda for desconhecida, testa
//      180° (caso mais comum: digitalização de cabeça para baixo) e depois 90°/270°,
//      ficando com o melhor resultado.
// A busca de orientação roda inteira no MESMO worker (withWorker) para não
// fragmentar a fila do pool com sub-tarefas do mesmo documento.
// Retorna { text, confidence, rotation } — rotation deve ser reaproveitada nas
// páginas seguintes do mesmo documento para não pagar a busca de novo.
export async function ocrCanvasSmart(canvas, knownRotation = null, onProgress) {
  let prepared;
  try {
    // contraste primeiro (ajuda o próprio deskew a enxergar as linhas), depois deskew
    prepared = deskewCanvas(enhanceCanvasForOCR(canvas));
  } catch (e) {
    prepared = canvas; // pré-processamento é otimização: nunca pode impedir o OCR
  }

  const result = await withWorker(async (worker) => {
    if (knownRotation !== null) {
      const res = await recognizeWith(worker, rotateCanvas90(prepared, knownRotation));
      return { ...res, rotation: knownRotation };
    }
    let best = { ...(await recognizeWith(worker, prepared)), rotation: 0 };
    if (best.confidence < CONFIG.OCR_MIN_CONFIDENCE_FOR_ORIENTATION) {
      for (const deg of [180, 90, 270]) {
        const res = await recognizeWith(worker, rotateCanvas90(prepared, deg));
        if (res.confidence > best.confidence) best = { ...res, rotation: deg };
        // se alguma orientação já ficou boa, não precisa testar as restantes
        if (best.confidence >= CONFIG.OCR_MIN_CONFIDENCE_FOR_ORIENTATION) break;
      }
    }
    return best;
  });

  onProgress?.(1);
  return result;
}

// Compatibilidade: OCR simples de canvas (sem busca de orientação).
export async function ocrCanvas(canvas, onProgress) {
  const res = await withWorker(w => recognizeWith(w, canvas));
  onProgress?.(1);
  return res;
}

export async function terminateOCR() {
  const workers = pool.workers.slice();
  pool.workers = [];
  pool.idle = [];
  pool.waiters = [];
  await Promise.allSettled(workers.map(w => w.terminate()));
}
