// confidence.js — Pontuação de confiança da classificação (0-100)
//
// Combina três sinais independentes:
//   1. Tipo (0-40): força do match do tipo de documento (conteúdo vale mais que
//      nome de arquivo; múltiplos padrões distintos valem mais; ambiguidade penaliza).
//   2. Data (0-45): data ancorada em palavra-chave de validade vale muito;
//      data "solta" no texto vale pouco (é onde o regex puro mais erra).
//   3. Qualidade do texto (0-15): texto nativo de PDF é confiável; OCR degradado
//      (confiança baixa do Tesseract, alta proporção de lixo) penaliza tudo.
//
// A decisão "requer revisão humana" nunca é silenciosa: cada dedução gera um
// motivo legível exibido na UI.
import { CONFIG } from './config.js';

// Heurística de qualidade do texto extraído: proporção de caracteres "esperados"
// em documentos pt-BR e tamanho médio de palavra plausível. Retorna 0..1.
export function assessTextQuality(text) {
  if (!text || text.trim().length < 20) return 0;
  const sample = text.slice(0, 4000);
  const total = sample.length;
  const good = (sample.match(/[a-zA-ZÀ-ÿ0-9\s.,;:\/\-()ºª°]/g) || []).length;
  const goodRatio = good / total;

  const words = sample.split(/\s+/).filter(w => w.length > 0);
  const avgLen = words.reduce((s, w) => s + w.length, 0) / (words.length || 1);
  // OCR de lixo tende a produzir palavras muito curtas (ruído) ou muito longas (blocos colados)
  const lenScore = avgLen >= 3 && avgLen <= 12 ? 1 : 0.5;

  return Math.max(0, Math.min(1, goodRatio * lenScore));
}

// typeResult: { key, matchedContent, matchedFilename, ambiguous }  (de parser.identifyDocumentType)
// dateResult: { hasKeyword, keywordStrength, derived } | null      (de utils.extractExpiryDate)
// ocrInfo:    { used, avgConfidence }                              (avgConfidence 0-100 do Tesseract)
//
// Calibração v2: a versão anterior punia demais o cenário mais comum do
// mundo real (tipo pelo nome do arquivo + data ancorada em OCR mediano),
// jogando quase tudo para "baixa". Os pesos abaixo garantem que sinais
// fortes de data (âncora nível 2-3 ou validade derivada de emissão+prazo)
// dominem a pontuação mesmo com OCR imperfeito.
export function computeConfidence({ typeResult, dateResult, text, ocrInfo }) {
  const motivos = [];
  let score = 0;

  // --- Tipo (0-35) ---
  let typeOk = false;
  if (typeResult.key === 'OUTRO') {
    motivos.push('Tipo de documento não identificado');
  } else {
    typeOk = true;
    let t = 0;
    if (typeResult.matchedContent > 0) t += 20;           // match no conteúdo é o sinal mais forte
    if (typeResult.matchedFilename > 0) t += 12;
    if (typeResult.matchedContent + typeResult.matchedFilename >= 2) t += 6; // padrões distintos se reforçam
    if (typeResult.ambiguous) {
      t = Math.round(t * 0.7);
      motivos.push('Mais de um tipo de documento possível');
    }
    if (typeResult.matchedContent === 0 && typeResult.matchedFilename > 0) {
      motivos.push('Tipo identificado apenas pelo nome do arquivo');
    }
    score += Math.min(35, t);
  }

  // --- Data (0-50) ---
  let dateStrong = false;
  if (!dateResult) {
    motivos.push('Nenhuma data de validade encontrada');
  } else if (dateResult.keywordStrength >= 3) {
    score += 50; dateStrong = true; // "data de validade", "validade final"...
  } else if (dateResult.keywordStrength === 2) {
    score += 42; dateStrong = true; // "válido até", "vencimento", derivada de emissão+prazo
  } else if (dateResult.keywordStrength === 1) {
    score += 30;                    // "validade"/"vigência" genéricos
  } else {
    score += 15;
    motivos.push('Data encontrada sem palavra-chave de validade próxima');
  }

  // --- Validação cruzada tipo↔data (0-5) ---
  // tipo reconhecido + data fortemente ancorada raramente é coincidência
  if (typeOk && dateStrong) score += 5;

  // --- Qualidade do texto (0-15) ---
  const quality = assessTextQuality(text);
  if (!ocrInfo?.used) {
    score += Math.round(15 * Math.max(quality, 0.8)); // texto nativo: quase sempre confiável
  } else {
    const tesseract = (ocrInfo.avgConfidence ?? 50) / 100;
    const q = (quality + tesseract) / 2;
    score += Math.round(15 * q);
    if (q < 0.45) motivos.push(`OCR de baixa qualidade (confiança ${Math.round(tesseract * 100)}%)`);
  }

  score = Math.max(0, Math.min(100, score));
  const nivel = score >= CONFIG.CONFIDENCE.HIGH ? 'alta' : score >= CONFIG.CONFIDENCE.LOW ? 'media' : 'baixa';
  return { score, nivel, motivos };
}
