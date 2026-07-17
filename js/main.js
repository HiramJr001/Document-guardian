// main.js — Bootstrap da aplicação
import { initHome, initDashboardEvents } from './dashboard.js';

// pdf.js precisa do worker configurado (versão deve casar com o <script> do index.html)
if (window.pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

// Pré-voo: se uma biblioteca essencial não carregou (CDN fora, script quebrado),
// a varredura NÃO pode rodar — rodaria inteira sem ler nenhum PDF e produziria
// um relatório inútil em silêncio (aconteceu com o build 4.x do pdf.js).
export function checkLibraries() {
  const missing = [];
  if (!window.pdfjsLib) missing.push('pdf.js (leitura de PDF)');
  if (typeof window.Tesseract === 'undefined') missing.push('Tesseract.js (OCR)');
  if (typeof window.XLSX === 'undefined') missing.push('SheetJS (Excel/planilhas)');
  if (typeof window.mammoth === 'undefined') missing.push('mammoth.js (DOCX)');
  return missing;
}

initHome();
initDashboardEvents();

const missing = checkLibraries();
if (missing.length > 0) {
  alert(
    'ATENÇÃO — bibliotecas essenciais não carregaram:\n\n• ' + missing.join('\n• ') +
    '\n\nVerifique a conexão com a internet e recarregue a página (Ctrl+Shift+R). ' +
    'A análise fica bloqueada para não gerar resultados errados.'
  );
}
