// officeReader.js — Extração de texto de documentos Office no browser
// DOCX via mammoth.js; XLSX/XLS/CSV via SheetJS (já carregado para o export).
// .msg/.eml/.doc não têm biblioteca client-side confiável — são apenas logados
// (ver CONFIG.UNSUPPORTED_NOTIFY e o README).
/* global mammoth, XLSX */

export async function extractTextFromDocx(arrayBuffer) {
  if (typeof mammoth === 'undefined') {
    throw new Error('Biblioteca mammoth.js não carregada (verifique a conexão com o CDN)');
  }
  const result = await mammoth.extractRawText({ arrayBuffer });
  return result.value || '';
}

const MAX_SHEET_ROWS = 200; // datas de validade não vivem na linha 5000 de uma planilha

export function extractTextFromSpreadsheet(arrayBuffer) {
  if (typeof XLSX === 'undefined') {
    throw new Error('Biblioteca SheetJS não carregada (verifique a conexão com o CDN)');
  }
  const wb = XLSX.read(arrayBuffer, { type: 'array' });
  const parts = [];
  for (const sheetName of wb.SheetNames.slice(0, 5)) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, raw: false, defval: '' });
    for (const row of rows.slice(0, MAX_SHEET_ROWS)) {
      const line = row.filter(c => c !== '').join(' ');
      if (line) parts.push(line);
    }
  }
  return parts.join('\n');
}
