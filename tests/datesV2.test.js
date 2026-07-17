// Motor de datas v2 — padrões do mundo real de alvarás/certidões digitalizados
import { describe, it, expect } from 'vitest';
import { extractExpiryDate, extractDateCandidates, normalizeForMatching } from '../js/utils.js';

const iso = (r) => r.date.toISOString().slice(0, 10);

describe('normalizeForMatching', () => {
  it('remove acentos preservando o comprimento (índices alinhados)', () => {
    const original = 'VÁLIDO ATÉ março';
    const norm = normalizeForMatching(original);
    expect(norm).toBe('valido ate marco');
    expect(norm.length).toBe(original.length);
  });
});

describe('datas em texto de OCR real', () => {
  it('data com espaços nos separadores: "31 / 12 / 2026"', () => {
    const r = extractExpiryDate('VENCIMENTO 31 / 12 / 2026');
    expect(iso(r)).toBe('2026-12-31');
    expect(r.keywordStrength).toBeGreaterThanOrEqual(2);
  });

  it('data com pontos: "31.12.2026"', () => {
    const r = extractExpiryDate('Prazo de validade: 31.12.2026');
    expect(iso(r)).toBe('2026-12-31');
    expect(r.keywordStrength).toBe(3);
  });

  it('keyword sem acento (OCR perde acentos): "VALIDO ATE"', () => {
    const r = extractExpiryDate('DOCUMENTO VALIDO ATE 15/09/2026');
    expect(r.hasKeyword).toBe(true);
    expect(r.keywordStrength).toBeGreaterThanOrEqual(2);
  });

  it('rótulo colado na data (padrão CLCB/alvará): "Validade: 16/09/2027" = força máxima', () => {
    const r = extractExpiryDate('Nº de Pavimentos: 1\nValidade: 16/09/2027\nOBSERVAÇÕES:');
    expect(iso(r)).toBe('2027-09-16');
    expect(r.keywordStrength).toBe(3);
  });

  it('keyword DEPOIS da data (carimbo): "31/12/2026 - data de validade"', () => {
    const r = extractExpiryDate('xyz 31/12/2026 - data de validade do alvara');
    expect(iso(r)).toBe('2026-12-31');
    expect(r.keywordStrength).toBe(3);
  });

  it('mês abreviado: "15 mar 2027"', () => {
    const r = extractExpiryDate('valido ate 15 mar 2027');
    expect(iso(r)).toBe('2027-03-15');
  });

  it('mês/ano perto de keyword: "validade: 12/2026" → fim do mês', () => {
    const r = extractExpiryDate('validade: 12/2026');
    expect(iso(r)).toBe('2026-12-31');
  });

  it('mês/ano SEM keyword é descartado (falso positivo comum)', () => {
    const cands = extractDateCandidates('processo n 4/2026 protocolo');
    // candidato fraco existe, mas extractExpiryDate não o promove sem âncora
    const r = extractExpiryDate('processo n 4/2026 protocolo');
    expect(r).toBeNull();
    expect(cands.some(c => c.weak)).toBe(true);
  });
});

describe('validade derivada (padrão bombeiros/vigilância)', () => {
  it('"válido por 1 (um) ano" + data de expedição → emissão + 1 ano', () => {
    const texto = 'CERTIFICADO CLCB — EXPEDIDO EM 15/08/2025. Este certificado é VÁLIDO POR 01 (UM) ANO a contar da expedição.';
    const r = extractExpiryDate(texto);
    expect(iso(r)).toBe('2026-08-15');
    expect(r.derived).toBe(true);
    expect(r.keywordStrength).toBeGreaterThanOrEqual(2);
  });

  it('"válida por 2 anos" + emissão em meses/anos corretos', () => {
    const texto = 'Licença emitida em 01/03/2025, válida por 2 anos.';
    const r = extractExpiryDate(texto);
    expect(iso(r)).toBe('2027-03-01');
  });

  it('"exercício 2026" (alvará municipal) → 31/12/2026', () => {
    const r = extractExpiryDate('ALVARÁ DE LOCALIZAÇÃO E FUNCIONAMENTO — EXERCÍCIO 2026');
    expect(iso(r)).toBe('2026-12-31');
  });
});
