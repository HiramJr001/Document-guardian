// ai.js — Camada híbrida de classificação via API da Anthropic (Claude)
//
// Mesma arquitetura do Extrator de Documentos do Hub Inovare: a chave de API
// é do usuário, fica no IndexedDB local e o texto extraído dos documentos
// INCERTOS (confiança local abaixo de "alta" ou sem data) é enviado ao Claude
// para classificação estruturada. Casos claros continuam 100% locais e de
// graça. Opt-in: desligado por padrão, com aviso explícito nas Configurações.
import { CONFIG, DOCUMENT_TYPES } from './config.js';

const API_URL = 'https://api.anthropic.com/v1/messages';
const DEFAULT_MODEL = 'claude-haiku-4-5-20251001'; // rápido e barato: ideal p/ 2000+ docs
const MAX_TEXT_CHARS = 6000;   // documentos de validade concentram tudo no início
const MAX_RETRIES = 2;         // 429/5xx: backoff exponencial
const AI_CONCURRENCY = 4;      // paralelismo de chamadas (respeita rate limits)

const VALID_TYPE_KEYS = new Set(DOCUMENT_TYPES.map(t => t.key));

// ---------------------------------------------------------------------------
// Limitador de concorrência — evita estourar rate limit com 2000 arquivos.
// ---------------------------------------------------------------------------
let activeSlots = 0;
const slotQueue = [];

async function withSlot(fn) {
  if (activeSlots >= AI_CONCURRENCY) {
    await new Promise(resolve => slotQueue.push(resolve));
  }
  activeSlots++;
  try {
    return await fn();
  } finally {
    activeSlots--;
    const next = slotQueue.shift();
    if (next) next();
  }
}

// ---------------------------------------------------------------------------
// Prompt — pede JSON estrito com o vocabulário de tipos do app.
// ---------------------------------------------------------------------------
const SYSTEM_PROMPT = [
  'Você é um classificador de documentos de escritório de contabilidade brasileiro.',
  'Analise o documento e responda SOMENTE com um objeto JSON válido, sem markdown, sem explicações fora do JSON.',
  'Campos obrigatórios:',
  `- "tipo": um destes códigos: ${[...VALID_TYPE_KEYS].join(', ')}`,
  '- "orgao_emissor": órgão que emitiu (string curta) ou null',
  '- "data_validade": data de vencimento/validade no formato YYYY-MM-DD, ou null se o documento não tem validade',
  '- "obrigacao": ação curta que o vencimento exige (ex: "Renovar alvará de funcionamento") ou null',
  '- "confianca": inteiro 0-100 da sua certeza sobre tipo E data',
  '- "justificativa": frase curta explicando onde encontrou a validade (ou por que não há)',
  'Regras: se a validade é derivada ("válido por 1 ano" + emissão), calcule a data. ',
  '"Exercício AAAA" em alvará municipal vale até 31/12 do exercício. ',
  'Nunca invente data: na dúvida, data_validade null e confianca baixa.',
].join('\n');

export function buildUserPrompt(fileName, text) {
  const body = (text || '').slice(0, MAX_TEXT_CHARS).trim() || '(sem texto extraído — use apenas o nome do arquivo)';
  return `Nome do arquivo: ${fileName}\n\nTexto extraído do documento:\n"""\n${body}\n"""`;
}

// Normaliza/valida a resposta do modelo. Nunca confia cegamente:
// tipo fora do vocabulário vira OUTRO, data malformada vira null.
export function parseAIResponse(raw) {
  const match = String(raw).match(/\{[\s\S]*\}/);
  if (!match) throw new Error('resposta da IA sem JSON');
  const obj = JSON.parse(match[0]);

  const tipo = VALID_TYPE_KEYS.has(obj.tipo) ? obj.tipo : 'OUTRO';
  let dataValidade = null;
  if (typeof obj.data_validade === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.data_validade)) {
    const d = new Date(obj.data_validade + 'T00:00:00');
    if (!isNaN(d) && d.getFullYear() >= 1990 && d.getFullYear() <= 2100) dataValidade = d;
  }
  const confianca = Math.max(0, Math.min(100, Math.round(Number(obj.confianca) || 0)));

  return {
    tipo,
    orgaoEmissor: typeof obj.orgao_emissor === 'string' ? obj.orgao_emissor.slice(0, 120) : null,
    dataValidade,
    obrigacao: typeof obj.obrigacao === 'string' ? obj.obrigacao.slice(0, 160) : null,
    confianca,
    justificativa: typeof obj.justificativa === 'string' ? obj.justificativa.slice(0, 300) : '',
  };
}

// ---------------------------------------------------------------------------
// Chamada à API com retry/backoff. Erros viram exceção com mensagem acionável.
// ---------------------------------------------------------------------------
export async function classifyWithAI({ fileName, text, apiKey, model = DEFAULT_MODEL }) {
  if (!apiKey) throw new Error('chave da API não configurada');

  return withSlot(async () => {
    let lastError;
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      if (attempt > 0) await new Promise(r => setTimeout(r, 1500 * 2 ** (attempt - 1)));
      try {
        const res = await fetch(API_URL, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
            // exigido pela Anthropic para chamadas diretas do browser
            'anthropic-dangerous-direct-browser-access': 'true',
          },
          body: JSON.stringify({
            model,
            max_tokens: 400,
            system: SYSTEM_PROMPT,
            messages: [{ role: 'user', content: buildUserPrompt(fileName, text) }],
          }),
        });

        if (res.status === 429 || res.status >= 500) {
          lastError = new Error(`API retornou ${res.status} (sobrecarga) — nova tentativa`);
          continue; // retry com backoff
        }
        if (res.status === 401) throw new Error('chave da API inválida (401)');
        if (!res.ok) {
          const errBody = await res.text().catch(() => '');
          throw new Error(`API retornou ${res.status}: ${errBody.slice(0, 160)}`);
        }

        const data = await res.json();
        const textOut = (data.content || []).map(b => b.text || '').join('');
        return parseAIResponse(textOut);
      } catch (err) {
        if (err.message.includes('401') || err.message.includes('sem JSON')) throw err;
        lastError = err;
      }
    }
    throw lastError || new Error('falha desconhecida na chamada da IA');
  });
}

// Carregamento das opções salvas (feito uma vez por varredura, no dashboard).
export async function loadAIOptions(getSetting) {
  return {
    enabled: await getSetting('aiEnabled', false),
    apiKey: await getSetting('aiApiKey', ''),
    model: await getSetting('aiModel', DEFAULT_MODEL),
  };
}

// Um registro precisa de IA quando o motor local não fechou o caso.
export function needsAI(record) {
  return !record.manual
    && !record.aiUsado
    && (record.confiancaNivel !== 'alta' || !record.dataValidade);
}

export { DEFAULT_MODEL };
