// Camada de IA — partes puras (parse/validação da resposta, elegibilidade)
import { describe, it, expect } from 'vitest';
import { parseAIResponse, buildUserPrompt, needsAI } from '../js/ai.js';

describe('parseAIResponse', () => {
  it('aceita JSON válido e normaliza os campos', () => {
    const r = parseAIResponse(JSON.stringify({
      tipo: 'BOMBEIROS', orgao_emissor: 'Corpo de Bombeiros PMESP',
      data_validade: '2027-09-16', obrigacao: 'Renovar CLCB',
      confianca: 95, justificativa: 'Campo "Validade:" na página 1',
    }));
    expect(r.tipo).toBe('BOMBEIROS');
    expect(r.dataValidade.toISOString().slice(0, 10)).toBe('2027-09-16');
    expect(r.confianca).toBe(95);
  });

  it('extrai JSON mesmo cercado de texto (modelos às vezes comentam)', () => {
    const raw = 'Aqui está a análise:\n{"tipo":"CND","data_validade":null,"confianca":40,"justificativa":"sem validade"}\nEspero ter ajudado.';
    const r = parseAIResponse(raw);
    expect(r.tipo).toBe('CND');
    expect(r.dataValidade).toBeNull();
  });

  it('nunca confia cegamente: tipo inventado vira OUTRO, data malformada vira null, confiança limitada a 0-100', () => {
    const r = parseAIResponse(JSON.stringify({
      tipo: 'DOCUMENTO_MAGICO', data_validade: '16/09/2027', confianca: 900,
    }));
    expect(r.tipo).toBe('OUTRO');
    expect(r.dataValidade).toBeNull();
    expect(r.confianca).toBe(100);
  });

  it('resposta sem JSON lança erro claro', () => {
    expect(() => parseAIResponse('não consegui analisar')).toThrow(/sem JSON/);
  });
});

describe('buildUserPrompt', () => {
  it('trunca texto longo e sinaliza ausência de texto', () => {
    const longo = buildUserPrompt('a.pdf', 'x'.repeat(20000));
    expect(longo.length).toBeLessThan(7000);
    const vazio = buildUserPrompt('a.pdf', '');
    expect(vazio).toMatch(/sem texto extraído/);
  });
});

describe('needsAI (elegibilidade do modo híbrido)', () => {
  it('caso claro (alta confiança + data) NÃO vai para a IA — economia', () => {
    expect(needsAI({ confiancaNivel: 'alta', dataValidade: '2027-01-01' })).toBe(false);
  });
  it('incerto ou sem data vai para a IA', () => {
    expect(needsAI({ confiancaNivel: 'baixa', dataValidade: null })).toBe(true);
    expect(needsAI({ confiancaNivel: 'alta', dataValidade: null })).toBe(true);
    expect(needsAI({ confiancaNivel: 'media', dataValidade: '2027-01-01' })).toBe(true);
  });
  it('correção manual e registro já refinado nunca são reenviados', () => {
    expect(needsAI({ manual: true, confiancaNivel: 'baixa' })).toBe(false);
    expect(needsAI({ aiUsado: true, confiancaNivel: 'baixa' })).toBe(false);
  });
});
