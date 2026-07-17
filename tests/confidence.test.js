// Testes do motor de confiança (js/confidence.js)
import { describe, it, expect } from 'vitest';
import { computeConfidence, assessTextQuality } from '../js/confidence.js';

const tipoForte = { key: 'CND', matchedContent: 2, matchedFilename: 1, ambiguous: false };
const tipoOutro = { key: 'OUTRO', matchedContent: 0, matchedFilename: 0, ambiguous: false };
const dataForte = { hasKeyword: true, keywordStrength: 3, score: 60 };
const dataSolta = { hasKeyword: false, keywordStrength: 0, score: 15 };
const textoLimpo = 'Certidão negativa de débitos relativos aos tributos federais e à dívida ativa da União.';

describe('assessTextQuality', () => {
  it('texto limpo pontua mais que lixo de OCR', () => {
    expect(assessTextQuality(textoLimpo)).toBeGreaterThan(assessTextQuality('##@!∂ƒ©˙∆˚¬ !!!###'));
  });
  it('texto vazio/curto vale 0', () => {
    expect(assessTextQuality('')).toBe(0);
    expect(assessTextQuality('abc')).toBe(0);
  });
});

describe('computeConfidence', () => {
  it('todos os sinais fortes -> alta', () => {
    const r = computeConfidence({ typeResult: tipoForte, dateResult: dataForte, text: textoLimpo, ocrInfo: { used: false } });
    expect(r.nivel).toBe('alta');
    expect(r.score).toBeGreaterThanOrEqual(70);
  });

  it('tipo OUTRO + data solta + OCR ruim -> baixa, com motivos acumulados', () => {
    const r = computeConfidence({ typeResult: tipoOutro, dateResult: dataSolta, text: 'x#@ 12', ocrInfo: { used: true, avgConfidence: 20 } });
    expect(r.nivel).toBe('baixa');
    expect(r.motivos.length).toBeGreaterThanOrEqual(2);
  });

  it('ambiguidade de tipo reduz a pontuação e gera motivo', () => {
    const ambiguo = { ...tipoForte, ambiguous: true };
    const rA = computeConfidence({ typeResult: ambiguo, dateResult: dataForte, text: textoLimpo, ocrInfo: { used: false } });
    const rB = computeConfidence({ typeResult: tipoForte, dateResult: dataForte, text: textoLimpo, ocrInfo: { used: false } });
    expect(rA.score).toBeLessThan(rB.score);
    expect(rA.motivos.join(' ')).toMatch(/Mais de um tipo/);
  });

  it('sem data nenhuma o score nunca chega a alta (não inventa validade)', () => {
    const r = computeConfidence({ typeResult: tipoForte, dateResult: null, text: textoLimpo, ocrInfo: { used: false } });
    expect(r.score).toBeLessThan(70);
    expect(r.motivos.join(' ')).toMatch(/Nenhuma data/);
  });
});
