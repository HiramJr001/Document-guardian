// processor.js — Pipeline por arquivo:
// hash -> cache? -> extrair texto (nativo ou OCR multipágina) -> parse+confiança -> salvar
import { CONFIG } from './config.js';
import { hashFile, computeStatus, extractExpiryDate } from './utils.js';
import { getRecord, putRecord } from './database.js';
import { extractTextFromPDF, renderPageToCanvas, isTextMeaningful } from './pdfReader.js';
import { ocrCanvasSmart } from './ocr.js';
import { imageFileToCanvas } from './imagePrep.js';
import { extractTextFromDocx, extractTextFromSpreadsheet } from './officeReader.js';
import { parseDocument } from './parser.js';
import { getExtension } from './scanner.js';
import { classifyWithAI, needsAI } from './ai.js';
import { DOCUMENT_TYPES } from './config.js';

// ---------------------------------------------------------------------------
// Refinamento híbrido por IA: aplica o resultado do Claude sobre o parse local
// quando a IA está mais segura que o motor local. Nunca sobrescreve correções
// manuais. Motivo legível sempre registrado (nada de mudança silenciosa).
// ---------------------------------------------------------------------------
function applyAIResult(target, ai) {
  const tipoDef = DOCUMENT_TYPES.find(t => t.key === ai.tipo) || DOCUMENT_TYPES.find(t => t.key === 'OUTRO');
  target.tipo = tipoDef.key;
  target.tipoLabel = tipoDef.label;
  target.obrigacao = ai.obrigacao || tipoDef.obrigacao;
  target.orgaoEmissor = ai.orgaoEmissor;
  target.dataValidade = ai.dataValidade ? ai.dataValidade.toISOString() : null;
  target.confianca = ai.confianca;
  target.confiancaNivel = ai.confianca >= CONFIG.CONFIDENCE.HIGH ? 'alta' : ai.confianca >= CONFIG.CONFIDENCE.LOW ? 'media' : 'baixa';
  target.confiancaMotivos = [`IA: ${ai.justificativa || 'classificado pelo Claude'}`];
  target.aiUsado = true;
  return target;
}

async function refineWithAI(record, aiOptions, logs) {
  if (!aiOptions?.enabled || !aiOptions.apiKey || !needsAI(record)) return false;
  try {
    const ai = await classifyWithAI({
      fileName: record.documento,
      text: record.textoExtraido,
      apiKey: aiOptions.apiKey,
      model: aiOptions.model,
    });
    // só aplica se a IA está pelo menos tão segura quanto o motor local
    if (ai.confianca >= (record.confianca || 0)) {
      applyAIResult(record, ai);
      const st = computeStatus(record.dataValidade ? new Date(record.dataValidade) : null, CONFIG.ALERT_DAYS);
      record.status = (record.dataValidade && record.confiancaNivel === 'baixa') ? 'REVISAO' : st.status;
      record.daysLeft = st.daysLeft;
      return true;
    }
    logs?.push({ type: 'revisao', path: record.path, message: `[ia] IA menos segura que o motor local (${ai.confianca} < ${record.confianca}) — resultado local mantido` });
  } catch (err) {
    logs?.push({ type: 'erro', path: record.path, message: `[ia] ${err.message}` });
  }
  return false;
}

// Traduz erros conhecidos do pdf.js em mensagens acionáveis para a aba Logs.
function describePdfError(err) {
  if (err?.name === 'PasswordException') return { type: 'senha', message: 'PDF protegido por senha — não foi possível ler o conteúdo' };
  if (err?.name === 'InvalidPDFException') return { type: 'corrompido', message: 'PDF corrompido ou inválido' };
  return { type: 'erro', message: err?.message || 'Erro desconhecido ao ler PDF' };
}

export async function processFile({ file, path, companyName }, logs, aiOptions) {
  const hash = await hashFile(file);
  const cached = await getRecord(hash);
  // Correções manuais do usuário valem mais que qualquer reprocessamento:
  // são preservadas mesmo quando o esquema muda. Registros automáticos de
  // versões antigas do esquema são reprocessados normalmente.
  if (cached && (cached.manual === true || cached.schemaVersion === CONFIG.RECORD_SCHEMA_VERSION)) {
    // Upgrade por IA sem re-OCR: se a IA foi ligada depois da varredura,
    // registros incertos do cache são refinados usando o texto já extraído.
    if (await refineWithAI(cached, aiOptions, logs)) {
      cached.atualizadoEm = Date.now();
      await putRecord(cached);
    }
    return { ...cached, fromCache: true };
  }

  const ext = getExtension(file.name);
  let text = '';
  let ocrUsed = false;
  let ocrPages = 0;
  let leituraFalhou = null; // motivo legível quando o arquivo não pôde ser lido
  const ocrConfidences = [];

  // Cada formato tem seu próprio try/catch com a etapa identificada: um arquivo
  // problemático (senha, corrompido, formato inesperado) vira log + registro
  // de baixa confiança — nunca derruba a varredura nem some silenciosamente.
  if (ext === '.pdf') {
    let pdf = null;
    try {
      const buf = await file.arrayBuffer();
      const result = await extractTextFromPDF(buf);
      pdf = result.pdf;
      if (isTextMeaningful(result.text)) text = result.text;
    } catch (err) {
      const { type, message } = describePdfError(err);
      leituraFalhou = message;
      logs?.push({ type, path, message: `[leitura] ${message}` });
    }
    if (pdf && !text && CONFIG.OCR_ENABLED) {
      // OCR multipágina: varre até OCR_MAX_PAGES, parando cedo se uma data
      // ancorada em palavra-chave de validade já tiver sido encontrada.
      ocrUsed = true;
      let rotation = null; // orientação descoberta na 1ª página é reaproveitada
      const maxPages = Math.min(pdf.numPages, CONFIG.OCR_MAX_PAGES);
      for (let pageNum = 1; pageNum <= maxPages; pageNum++) {
        try {
          const canvas = await renderPageToCanvas(pdf, pageNum, CONFIG.OCR_SCALE);
          const res = await ocrCanvasSmart(canvas, rotation);
          rotation = res.rotation;
          ocrConfidences.push(res.confidence);
          text += res.text + '\n';
          ocrPages = pageNum;
          const probe = extractExpiryDate(text);
          if (probe && probe.hasKeyword) break; // data plausível encontrada
        } catch (pageErr) {
          // uma página problemática não pode derrubar as demais
          logs?.push({ type: 'erro', path, message: `[ocr] Falha na página ${pageNum}: ${pageErr.message}` });
        }
      }
    }
  } else if (CONFIG.IMAGE_EXTENSIONS.includes(ext)) {
    if (CONFIG.OCR_ENABLED) {
      try {
        ocrUsed = true;
        const canvas = await imageFileToCanvas(file);
        const res = await ocrCanvasSmart(canvas);
        ocrConfidences.push(res.confidence);
        text = res.text;
        ocrPages = 1;
      } catch (err) {
        leituraFalhou = `Imagem ilegível: ${err.message}`;
        logs?.push({ type: 'corrompido', path, message: `[leitura] ${leituraFalhou}` });
      }
    }
  } else if (ext === '.docx') {
    try {
      text = await extractTextFromDocx(await file.arrayBuffer());
    } catch (err) {
      leituraFalhou = `DOCX ilegível: ${err.message}`;
      logs?.push({ type: 'corrompido', path, message: `[leitura] ${leituraFalhou}` });
    }
  } else if (['.xlsx', '.xls', '.csv'].includes(ext)) {
    try {
      text = extractTextFromSpreadsheet(await file.arrayBuffer());
    } catch (err) {
      leituraFalhou = `Planilha ilegível: ${err.message}`;
      logs?.push({ type: 'corrompido', path, message: `[leitura] ${leituraFalhou}` });
    }
  }

  const avgOcrConfidence = ocrConfidences.length
    ? ocrConfidences.reduce((a, b) => a + b, 0) / ocrConfidences.length
    : null;

  const parsed = parseDocument({
    fileName: file.name,
    text,
    companyName,
    ocrInfo: { used: ocrUsed, avgConfidence: avgOcrConfidence },
  });

  // Arquivo ilegível: a classificação acima usou só o nome do arquivo.
  // Forçamos confiança baixa e registramos o motivo — o item aparece na
  // tabela (não some), marcado para revisão humana.
  if (leituraFalhou) {
    parsed.confianca = Math.min(parsed.confianca, CONFIG.CONFIDENCE.LOW - 1);
    parsed.confiancaNivel = 'baixa';
    parsed.confiancaMotivos = [leituraFalhou, ...parsed.confiancaMotivos];
  }

  // Status final:
  //   sem data            -> DESCONHECIDO (comportamento original)
  //   data + confiança baixa -> REVISAO (nunca "adivinhar" silenciosamente)
  //   caso contrário      -> status por proximidade do vencimento
  let { status, daysLeft } = computeStatus(parsed.dataValidade, CONFIG.ALERT_DAYS);
  if (parsed.dataValidade && parsed.confiancaNivel === 'baixa') {
    status = 'REVISAO';
  }

  if (!parsed.dataValidade) {
    logs?.push({ type: 'data_nao_encontrada', path, message: 'Nenhuma data de validade identificada' });
  }
  if (status === 'REVISAO') {
    logs?.push({ type: 'revisao', path, message: `Confiança baixa (${parsed.confianca}/100): ${parsed.confiancaMotivos.join('; ')}` });
  }
  if (ocrUsed && !text.trim()) {
    logs?.push({ type: 'ocr_falhou', path, message: 'OCR não retornou texto' });
  }

  const record = {
    hash,
    schemaVersion: CONFIG.RECORD_SCHEMA_VERSION,
    empresa: companyName,
    documento: file.name,
    tipo: parsed.tipo,
    tipoLabel: parsed.tipoLabel,
    obrigacao: parsed.obrigacao,
    dataValidade: parsed.dataValidade ? parsed.dataValidade.toISOString() : null,
    status,
    daysLeft,
    confianca: parsed.confianca,
    confiancaNivel: parsed.confiancaNivel,
    confiancaMotivos: parsed.confiancaMotivos,
    path,
    tamanho: file.size,
    ultimaModificacao: file.lastModified,
    ocrRealizado: ocrUsed,
    ocrPaginas: ocrPages,
    erroLeitura: leituraFalhou,
    ocrConfiancaMedia: avgOcrConfidence,
    textoExtraido: parsed.textoExtraido,
    aiUsado: false,
    atualizadoEm: Date.now(),
  };

  // Camada híbrida: o motor local não fechou o caso? A IA analisa o texto
  // completo (inclusive OCR de manuscrito) e refina tipo/data/confiança.
  await refineWithAI(record, aiOptions, logs);

  await putRecord(record);
  return { ...record, fromCache: false };
}
