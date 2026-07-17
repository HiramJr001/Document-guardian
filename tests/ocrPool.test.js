// Testes do pool de workers do Tesseract (js/ocr.js) com Tesseract simulado.
import { describe, it, expect, vi, beforeAll } from 'vitest';

const state = { created: 0, active: 0, maxActive: 0 };

beforeAll(() => {
  vi.stubGlobal('Tesseract', {
    async createWorker() {
      state.created++;
      return {
        async recognize() {
          state.active++;
          state.maxActive = Math.max(state.maxActive, state.active);
          await new Promise(r => setTimeout(r, 25));
          state.active--;
          return { data: { text: 'ok', confidence: 90 } };
        },
        async terminate() {},
      };
    },
  });
});

describe('pool de workers OCR', () => {
  it('limita criação ao teto, paraleliza de verdade e devolve workers', async () => {
    const { ocrCanvas, terminateOCR } = await import('../js/ocr.js');
    const { CONFIG } = await import('../js/config.js');

    const results = await Promise.all(Array.from({ length: 12 }, () => ocrCanvas({})));

    expect(results).toHaveLength(12);
    expect(results.every(r => r.text === 'ok')).toBe(true);
    expect(state.created).toBeLessThanOrEqual(CONFIG.OCR_POOL_SIZE);
    // paralelismo real (só verificável quando a máquina permite pool > 1;
    // OCR_POOL_SIZE depende de navigator.hardwareConcurrency)
    if (CONFIG.OCR_POOL_SIZE > 1) {
      expect(state.maxActive).toBeGreaterThan(1);                  // não serializa como o singleton antigo
    }
    expect(state.maxActive).toBeLessThanOrEqual(CONFIG.OCR_POOL_SIZE);

    await terminateOCR();
    const again = await ocrCanvas({});                             // pool se reconstrói após terminate
    expect(again.text).toBe('ok');
  });
});
