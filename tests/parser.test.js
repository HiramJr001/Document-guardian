// Testes da classificação de tipo e do parse completo (js/parser.js)
import { describe, it, expect } from 'vitest';
import { identifyDocumentType, parseDocument } from '../js/parser.js';

describe('identifyDocumentType', () => {
  it('classifica pelo conteúdo mesmo com nome de arquivo aleatório', () => {
    const r = identifyDocumentType('scan0001.pdf', 'CERTIDÃO NEGATIVA DE DÉBITO — CND emitida pela Receita Federal');
    expect(r.key).toBe('CND');
    expect(r.matchedContent).toBeGreaterThanOrEqual(1);
  });

  it('classifica pelo nome do arquivo quando não há texto', () => {
    const r = identifyDocumentType('alvara_2024.pdf', '');
    expect(r.key).toBe('ALVARA');
    expect(r.matchedContent).toBe(0);
  });

  it('normaliza separadores: \\bCND\\b casa com CND_federal.pdf', () => {
    expect(identifyDocumentType('CND_federal_2025.pdf', '').key).toBe('CND');
    expect(identifyDocumentType('cnd-estadual.pdf', '').key).toBe('CND');
  });

  it('retorna OUTRO sem match, sem chutar', () => {
    const r = identifyDocumentType('scan.pdf', 'texto genérico qualquer');
    expect(r.key).toBe('OUTRO');
    expect(r.obrigacao).toBeNull();
  });

  it('sinaliza ambiguidade quando dois tipos empatam', () => {
    // "corpo de bombeiros" pontua tanto AVCB quanto BOMBEIROS
    const r = identifyDocumentType('doc.pdf', 'vistoria do corpo de bombeiros');
    expect(r.ambiguous).toBe(true);
  });
});

describe('parseDocument', () => {
  it('caso forte: tipo + data ancorada + texto nativo -> confiança alta e obrigação', () => {
    const p = parseDocument({
      fileName: 'alvara.pdf',
      text: 'ALVARÁ DE FUNCIONAMENTO. Licença de funcionamento válido até 20/10/2026.',
      companyName: 'Empresa X',
      ocrInfo: { used: false },
    });
    expect(p.tipo).toBe('ALVARA');
    expect(p.confiancaNivel).toBe('alta');
    expect(p.obrigacao).toBe('Renovar alvará de funcionamento');
    expect(p.dataValidade.getFullYear()).toBe(2026);
  });

  it('caso fraco: OCR ruim + data solta -> confiança baixa com motivos', () => {
    const p = parseDocument({
      fileName: 'scan_9917.pdf',
      text: 'x@# 12/05/2024 (*&kj',
      companyName: 'Empresa X',
      ocrInfo: { used: true, avgConfidence: 22 },
    });
    expect(p.confiancaNivel).toBe('baixa');
    expect(p.confiancaMotivos.length).toBeGreaterThanOrEqual(2);
  });

  it('documento sem data não vira falso positivo: dataValidade null', () => {
    const p = parseDocument({
      fileName: 'contrato_social.pdf',
      text: 'CONTRATO SOCIAL da empresa, sem validade definida',
      companyName: 'Empresa X',
      ocrInfo: { used: false },
    });
    expect(p.dataValidade).toBeNull();
  });
});
