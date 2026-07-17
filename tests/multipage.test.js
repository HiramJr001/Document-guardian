// Simula o OCR multipágina do processor.js: a condição de parada antecipada
// (data ancorada em palavra-chave) é lógica pura e testável fora do browser.
// Caso exigido no escopo: PDF escaneado de 3 páginas com a validade na página 3.
import { describe, it, expect } from 'vitest';
import { extractExpiryDate } from '../js/utils.js';

// réplica exata da condição usada no loop de OCR do processor.js
const shouldStop = (accumulatedText) => {
  const probe = extractExpiryDate(accumulatedText);
  return !!(probe && probe.hasKeyword);
};

describe('OCR multipágina — parada antecipada', () => {
  const pages = [
    'PREFEITURA MUNICIPAL — protocolo 12345 emitido em 10/01/2025',      // pág 1: data, mas sem âncora
    'Dados do estabelecimento: rua tal, CNPJ 00.000.000/0001-00',        // pág 2: nada
    'Este alvará é VÁLIDO ATÉ 15/09/2026 conforme decreto municipal',    // pág 3: validade
  ];

  it('não para nas páginas 1-2, para na página 3 e extrai a data certa', () => {
    let text = '';
    const stops = pages.map(p => { text += p + '\n'; return shouldStop(text); });
    expect(stops).toEqual([false, false, true]);

    const r = extractExpiryDate(text);
    expect(r.date.toISOString().slice(0, 10)).toBe('2026-09-15');
    expect(r.hasKeyword).toBe(true);
  });

  it('documento sem validade nenhuma nunca dispara a parada', () => {
    let text = '';
    for (const p of ['página um', 'página dois', 'página três']) {
      text += p + '\n';
      expect(shouldStop(text)).toBe(false);
    }
    expect(extractExpiryDate(text)).toBeNull();
  });
});
