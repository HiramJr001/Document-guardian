// parser.js — Identifica o tipo do documento e extrai a data de validade a partir do texto/nome
import { DOCUMENT_TYPES } from './config.js';
import { extractExpiryDate } from './utils.js';
import { computeConfidence } from './confidence.js';

// Avalia TODOS os tipos e pontua cada um, em vez de retornar o primeiro match.
// Conteúdo pesa mais que nome de arquivo (nomes são frequentemente aleatórios),
// e siglas curtas (CRM, CRC, CND...) casam fácil demais — a pontuação por
// quantidade de padrões distintos desempata a favor do tipo mais evidente.
export function identifyDocumentType(fileName, text) {
  const content = text || '';
  // "CND_federal.pdf": o underscore é caractere de palavra, então \bCND\b não
  // casaria — normalizamos separadores comuns de nome de arquivo para espaço.
  const normalizedName = (fileName || '').replace(/[_\-.]+/g, ' ');
  const scored = [];

  for (const type of DOCUMENT_TYPES) {
    if (type.key === 'OUTRO') continue;
    let matchedContent = 0, matchedFilename = 0, contentWeight = 0;
    for (const re of type.patterns) {
      // Match no cabeçalho (primeiros ~800 chars) vale o dobro: é onde vive o
      // título do documento. Menções em observações/rodapé (ex: CLCB citando
      // o AVCB que substitui) não podem decidir o tipo.
      const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
      let mm, w = 0;
      while ((mm = g.exec(content)) !== null) {
        w = Math.max(w, mm.index < 800 ? 2 : 1);
        if (w === 2) break;
      }
      if (w > 0) matchedContent++;
      contentWeight += w;
      if (re.test(normalizedName)) matchedFilename++;
    }
    // nome do arquivo é intenção explícita de quem salvou — peso alto no desempate
    const score = contentWeight * 2 + matchedFilename * 2;
    if (score > 0) scored.push({ type, score, matchedContent, matchedFilename });
  }

  if (scored.length === 0) {
    return { key: 'OUTRO', label: 'Outro', obrigacao: null, matchedContent: 0, matchedFilename: 0, ambiguous: false };
  }

  scored.sort((a, b) => b.score - a.score);
  const best = scored[0];
  // ambíguo se o segundo colocado empata ou quase empata com o primeiro
  const ambiguous = scored.length > 1 && scored[1].score >= best.score - 1;

  return {
    key: best.type.key,
    label: best.type.label,
    obrigacao: best.type.obrigacao,
    matchedContent: best.matchedContent,
    matchedFilename: best.matchedFilename,
    ambiguous,
  };
}

// ocrInfo: { used, avgConfidence } — repassado pelo processor para a pontuação de confiança
export function parseDocument({ fileName, text, companyName, ocrInfo }) {
  const docType = identifyDocumentType(fileName, text);
  const dateResult = extractExpiryDate(text) || extractExpiryDate(fileName);
  const confianca = computeConfidence({ typeResult: docType, dateResult, text, ocrInfo });

  return {
    empresa: companyName,
    tipo: docType.key,
    tipoLabel: docType.label,
    obrigacao: docType.obrigacao,
    dataValidade: dateResult ? dateResult.date : null,
    dataAncorada: dateResult ? dateResult.hasKeyword : false,
    confianca: confianca.score,
    confiancaNivel: confianca.nivel,
    confiancaMotivos: confianca.motivos,
    textoExtraido: (text || '').slice(0, 5000), // limitar armazenamento no cache
  };
}

