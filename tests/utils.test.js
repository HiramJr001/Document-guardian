// Testes das funções puras de data e status (js/utils.js)
import { describe, it, expect } from 'vitest';
import { extractExpiryDate, extractDateCandidates, computeStatus } from '../js/utils.js';

const ALERTS = { CRITICAL: 7, WARNING: 15, NOTICE: 30 };

describe('extractDateCandidates', () => {
  it('reconhece dd/mm/yyyy, ISO e por extenso', () => {
    const text = 'Emitido 01/02/2025. Ref 2026-03-04. Vence em 5 de maio de 2027.';
    const dates = extractDateCandidates(text).map(c => c.date.toISOString().slice(0, 10));
    expect(dates).toContain('2025-02-01');
    expect(dates).toContain('2026-03-04');
    expect(dates).toContain('2027-05-05');
  });

  it('descarta datas impossíveis (31/02, mês 13, ano fora da faixa)', () => {
    expect(extractDateCandidates('31/02/2025')).toHaveLength(0);
    expect(extractDateCandidates('10/13/2025')).toHaveLength(0);
    expect(extractDateCandidates('10/10/1980')).toHaveLength(0);
  });

  it('aceita ano com 2 dígitos como 20xx', () => {
    const [c] = extractDateCandidates('15/03/27');
    expect(c.date.getFullYear()).toBe(2027);
  });
});

describe('extractExpiryDate', () => {
  it('prioriza a data ancorada em palavra-chave de validade', () => {
    const r = extractExpiryDate('Emitido em 10/01/2024. Válido até 15/03/2027.');
    expect(r.date.toISOString().slice(0, 10)).toBe('2027-03-15');
    expect(r.hasKeyword).toBe(true);
    expect(r.keywordStrength).toBeGreaterThanOrEqual(2);
  });

  it('"validade final" tem a maior força de âncora', () => {
    const r = extractExpiryDate('VALIDADE FINAL: 12 de março de 2027');
    expect(r.keywordStrength).toBe(3);
  });

  it('data sem palavra-chave é sinalizada (hasKeyword=false)', () => {
    const r = extractExpiryDate('Reunião marcada para 20/02/2024.');
    expect(r).not.toBeNull();
    expect(r.hasKeyword).toBe(false);
  });

  it('retorna null quando não há data', () => {
    expect(extractExpiryDate('documento sem nenhuma data')).toBeNull();
    expect(extractExpiryDate('')).toBeNull();
  });
});

describe('computeStatus', () => {
  const daysFromNow = (n) => new Date(Date.now() + n * 864e5);

  it('mapeia faixas de dias para status', () => {
    expect(computeStatus(daysFromNow(-3), ALERTS).status).toBe('EXPIRADO');
    expect(computeStatus(new Date(), ALERTS).status).toBe('VENCE_HOJE');
    expect(computeStatus(daysFromNow(5), ALERTS).status).toBe('CRITICO');
    expect(computeStatus(daysFromNow(12), ALERTS).status).toBe('ATENCAO');
    expect(computeStatus(daysFromNow(25), ALERTS).status).toBe('PROXIMO');
    expect(computeStatus(daysFromNow(90), ALERTS).status).toBe('VALIDO');
  });

  it('sem data -> DESCONHECIDO', () => {
    expect(computeStatus(null, ALERTS).status).toBe('DESCONHECIDO');
  });
});
