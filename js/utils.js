// utils.js — Funções puras reutilizáveis
import { MONTHS_PT } from './config.js';

export async function hashFile(file) {
  // Hash rápido baseado em metadados (nome+tamanho+mtime) — evita ler bytes de 500k arquivos.
  // Para arquivos pequenos/alterados, complementamos com um hash de conteúdo parcial.
  const meta = `${file.name}|${file.size}|${file.lastModified}`;
  let contentSample = '';
  try {
    const sliceSize = Math.min(file.size, 65536);
    const buf = await file.slice(0, sliceSize).arrayBuffer();
    contentSample = await sha1ArrayBuffer(buf);
  } catch (e) {
    contentSample = 'nosample';
  }
  return sha1String(meta) + '_' + contentSample;
}

async function sha1ArrayBuffer(buf) {
  const digest = await crypto.subtle.digest('SHA-1', buf);
  return bufferToHex(digest);
}

async function sha1String(str) {
  const enc = new TextEncoder().encode(str);
  const digest = await crypto.subtle.digest('SHA-1', enc);
  return bufferToHex(digest);
}

function bufferToHex(buffer) {
  return Array.from(new Uint8Array(buffer)).map(b => b.toString(16).padStart(2, '0')).join('');
}

export function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0, val = bytes;
  while (val >= 1024 && i < units.length - 1) { val /= 1024; i++; }
  return `${val.toFixed(1)} ${units[i]}`;
}

export function formatDuration(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60), rs = s % 60;
  if (m < 60) return `${m}m ${rs}s`;
  const h = Math.floor(m / 60), rm = m % 60;
  return `${h}h ${rm}m`;
}

export function formatDateBR(date) {
  if (!date) return '—';
  const d = String(date.getDate()).padStart(2, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${d}/${m}/${date.getFullYear()}`;
}

/* ============================================================================
   MOTOR DE DATAS v2 — projetado para texto de OCR real.
   O OCR de digitalizações municipais perde acentos ("válido" → "valido"),
   insere espaços em datas ("31 / 12 / 2026") e os alvarás raramente trazem
   "válido até dd/mm/aaaa" limpo: o comum é "válido por 1 ano" + emissão,
   "exercício 2026", "31.12.2026" etc. Tudo isso é tratado aqui.
   ========================================================================== */

// Remove acentos preservando o comprimento (1 char → 1 char), para que os
// índices no texto normalizado batam com os do texto original.
export function normalizeForMatching(text) {
  if (!text) return '';
  let out = '';
  for (const ch of text) {
    const base = ch.normalize('NFD')[0];
    out += base;
  }
  return out.toLowerCase();
}

const MONTH_ABBR = { jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12 };
const NUM_EXTENSO = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10 };

// Extrai todos os candidatos a data de um bloco de texto.
// Cada candidato: { index, date, weak? } — weak marca padrões propensos a
// falso positivo (mês/ano, exercício), que só valem perto de palavra-chave.
export function extractDateCandidates(text) {
  if (!text) return [];
  const norm = normalizeForMatching(text);
  const candidates = [];
  let m;

  // dd/mm/yyyy, dd-mm-yyyy, dd.mm.yyyy — com espaços opcionais (OCR)
  const reBR = /(\d{1,2})\s{0,2}[\/\-.]\s{0,2}(\d{1,2})\s{0,2}[\/\-.]\s{0,2}(\d{2,4})/g;
  while ((m = reBR.exec(norm)) !== null) {
    const y = +m[3] < 100 ? 2000 + +m[3] : +m[3];
    const d = safeDate(y, +m[2], +m[1]);
    if (d) candidates.push({ index: m.index, date: d });
  }

  // yyyy-mm-dd
  const reISO = /(\d{4})-(\d{1,2})-(\d{1,2})/g;
  while ((m = reISO.exec(norm)) !== null) {
    const d = safeDate(+m[1], +m[2], +m[3]);
    if (d) candidates.push({ index: m.index, date: d });
  }

  // por extenso: "12 de março de 2027" (norm já está sem acento: "marco")
  const reExt = /(\d{1,2})\s+de\s+([a-z]+)\s+de\s+(\d{4})/g;
  while ((m = reExt.exec(norm)) !== null) {
    const month = MONTHS_PT[m[2]] || MONTHS_PT[m[2].normalize('NFD').replace(/[^a-z]/g, '')];
    if (month) {
      const d = safeDate(+m[3], month, +m[1]);
      if (d) candidates.push({ index: m.index, date: d });
    }
  }

  // mês abreviado: "15 mar 2027", "15/mar/2027", "15 mar. de 2027"
  const reAbbr = /(\d{1,2})\s{0,2}[\/\-. ]\s{0,2}(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-z]*\.?\s{0,2}(?:de\s+)?[\/\-. ]?\s{0,2}(\d{4})/g;
  while ((m = reAbbr.exec(norm)) !== null) {
    const d = safeDate(+m[3], MONTH_ABBR[m[2]], +m[1]);
    if (d) candidates.push({ index: m.index, date: d });
  }

  // mês/ano: "12/2026" → último dia do mês (fraco: só vale perto de keyword)
  const reMY = /(?<![\d\/\-.])(\d{1,2})\s{0,2}\/\s{0,2}(\d{4})(?![\d\/\-.])/g;
  while ((m = reMY.exec(norm)) !== null) {
    const mo = +m[1], y = +m[2];
    if (mo >= 1 && mo <= 12 && y >= 2000 && y <= 2100) {
      candidates.push({ index: m.index, date: new Date(y, mo, 0), weak: true });
    }
  }

  // "exercício 2026" (alvarás municipais valem até 31/12 do exercício)
  const reEx = /exercicio\s+(?:de\s+)?(\d{4})/g;
  while ((m = reEx.exec(norm)) !== null) {
    const y = +m[1];
    if (y >= 2000 && y <= 2100) {
      candidates.push({ index: m.index, date: new Date(y, 11, 31), weak: true, exercicio: true });
    }
  }

  // Validade derivada: "válido por N ano(s)/meses" + data de emissão/expedição.
  // Padrão dominante em alvarás de bombeiros (AVCB/CLCB) e vigilância sanitária.
  const derived = deriveExpiryFromIssue(norm);
  if (derived) candidates.push(derived);

  return candidates;
}

// Procura "valido(a) por N anos/meses" e uma data de emissão para somar.
function deriveExpiryFromIssue(norm) {
  const reDur = /valid[oa]\s+(?:por|pelo\s+prazo\s+de)\s+(?:\(?\s*)?(\d{1,2}|um|uma|dois|duas|tres|quatro|cinco)(?:\s*\([a-z]+\))?\s+(ano|anos|mes|meses)/;
  const dur = norm.match(reDur);
  if (!dur) return null;
  const n = NUM_EXTENSO[dur[1]] || parseInt(dur[1], 10);
  if (!n || n <= 0) return null;

  // data de emissão: keyword de emissão seguida de data em até ~40 chars
  const reIssue = /(emissao|emitid[oa](?:\s+em)?|expedicao|expedid[oa](?:\s+em)?|data\s+de\s+expedicao|concedid[oa]\s+em)[^0-9]{0,40}(\d{1,2})\s{0,2}[\/\-.]\s{0,2}(\d{1,2})\s{0,2}[\/\-.]\s{0,2}(\d{2,4})/;
  const iss = norm.match(reIssue);
  if (!iss) return null;
  const y = +iss[4] < 100 ? 2000 + +iss[4] : +iss[4];
  const issueDate = safeDate(y, +iss[3], +iss[2]);
  if (!issueDate) return null;

  const expiry = new Date(issueDate);
  if (dur[2].startsWith('ano')) expiry.setFullYear(expiry.getFullYear() + n);
  else expiry.setMonth(expiry.getMonth() + n);

  return { index: dur.index, date: expiry, derived: true };
}

// Palavras-chave de validade em texto normalizado (sem acentos), por força.
const KW_STRONG = /(validade\s+final|data\s+limite|data\s+de\s+validade|prazo\s+de\s+validade|data\s+de\s+vencimento)/;
const KW_MED = /(valid[oa]\s+ate|vence\s+em|vencera|expira|vencimento|vigente\s+ate)/;
const KW_WEAK = /(validade|valid[oa]|vigencia)/;

function keywordStrengthAt(norm, index) {
  // Rótulo colado na data ("Validade: 16/09/2027") é o sinal mais forte que
  // existe — é o formato padrão de CLCB/AVCB e alvarás. Vale força máxima.
  const adjacent = norm.slice(Math.max(0, index - 20), index);
  if (/(validade|vencimento|vigencia|valid[oa]\s+ate)\s*:?\s*$/.test(adjacent)) return 3;

  // janela antes (OCR frequentemente separa rótulo e valor) e depois
  // ("31/12/2026 — data de validade" também acontece em carimbos)
  const before = norm.slice(Math.max(0, index - 90), index);
  const after = norm.slice(index, index + 45);
  const ctx = before + ' ' + after;
  if (KW_STRONG.test(ctx)) return 3;
  if (KW_MED.test(ctx)) return 2;
  if (KW_WEAK.test(ctx)) return 1;
  return 0;
}

// Tenta extrair a data de validade mais provável de um bloco de texto.
// Retorna { date, score, hasKeyword, keywordStrength, derived } ou null.
export function extractExpiryDate(text) {
  const candidates = extractDateCandidates(text);
  if (candidates.length === 0) return null;
  const norm = normalizeForMatching(text);

  let best = null, bestScore = -Infinity, bestMeta = { keywordStrength: 0, derived: false };
  const now = new Date();
  for (const c of candidates) {
    let strength = keywordStrengthAt(norm, c.index);
    // validade derivada carrega a própria âncora ("válido por N anos")
    if (c.derived && strength < 2) strength = 2;
    if (c.exercicio && strength < 1) strength = 1;

    // candidatos fracos (mês/ano) sem keyword são ignorados: falso positivo comum
    if (c.weak && !c.exercicio && strength === 0) continue;

    let score = [0, 25, 40, 50][strength];
    const diffYears = (c.date - now) / (1000 * 3600 * 24 * 365);
    if (diffYears > -5 && diffYears < 15) score += 10; // plausível para documento vigente
    if (diffYears >= 0) score += 5;                    // datas futuras são mais prováveis
    if (c.derived) score += 3;                         // emissão+prazo é sinal muito específico

    if (score > bestScore) {
      bestScore = score;
      best = c;
      bestMeta = { keywordStrength: strength, derived: !!c.derived };
    }
  }

  if (!best) {
    // só sobraram candidatos fortes sem âncora nenhuma: mantém o último
    // (comportamento herdado), sinalizando a fragilidade para a confiança
    const solid = candidates.filter(c => !c.weak);
    if (solid.length === 0) return null;
    return { date: solid[solid.length - 1].date, score: 0, hasKeyword: false, keywordStrength: 0, derived: false };
  }
  return { date: best.date, score: bestScore, hasKeyword: bestMeta.keywordStrength > 0, keywordStrength: bestMeta.keywordStrength, derived: bestMeta.derived };
}

function safeDate(y, mo, d) {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null;
  const dt = new Date(y, mo - 1, d);
  if (dt.getMonth() !== mo - 1) return null; // dia inválido (ex: 31/02)
  return dt;
}

export function computeStatus(expiryDate, alertConfig) {
  if (!expiryDate) return { status: 'DESCONHECIDO', daysLeft: null };
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const exp = new Date(expiryDate); exp.setHours(0, 0, 0, 0);
  const daysLeft = Math.round((exp - today) / (1000 * 3600 * 24));

  if (daysLeft < 0) return { status: 'EXPIRADO', daysLeft };
  if (daysLeft === 0) return { status: 'VENCE_HOJE', daysLeft };
  if (daysLeft <= alertConfig.CRITICAL) return { status: 'CRITICO', daysLeft };
  if (daysLeft <= alertConfig.WARNING) return { status: 'ATENCAO', daysLeft };
  if (daysLeft <= alertConfig.NOTICE) return { status: 'PROXIMO', daysLeft };
  return { status: 'VALIDO', daysLeft };
}

export const STATUS_LABELS = {
  EXPIRADO: 'Expirado', VENCE_HOJE: 'Vence hoje', CRITICO: 'Crítico (≤7d)',
  ATENCAO: 'Atenção (≤15d)', PROXIMO: 'Próximo (≤30d)', VALIDO: 'Válido',
  DESCONHECIDO: 'Data não encontrada', REVISAO: 'Requer revisão',
};

// Aproximações hex da paleta oklch da identidade Inovare (os badges concatenam
// sufixos de alpha — '22'/'55' — então precisam de hex de 6 dígitos):
// erro 24° · alerta 78° · índigo 266° · sucesso 150° · rosa 340° (revisão)
export const STATUS_COLORS = {
  EXPIRADO: '#ee5d49', VENCE_HOJE: '#ee5d49', CRITICO: '#ee5d49',
  ATENCAO: '#e5b352', PROXIMO: '#6f5bf5', VALIDO: '#3fce85',
  DESCONHECIDO: '#8a8fa3', REVISAO: '#ea6fb4',
};

export function debounce(fn, wait) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), wait); };
}
