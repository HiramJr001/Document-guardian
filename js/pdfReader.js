// pdfReader.js — Extração de texto de PDFs via PDF.js (com fallback para rasterização/OCR)
/* global pdfjsLib */

export async function extractTextFromPDF(arrayBuffer) {
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;
  let fullText = '';
  const maxPages = Math.min(pdf.numPages, 6); // documentos de validade normalmente concentram a data nas primeiras páginas

  for (let i = 1; i <= maxPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const pageText = content.items.map(it => it.str).join(' ');
    fullText += pageText + '\n';
  }

  return { text: fullText.trim(), numPages: pdf.numPages, pdf };
}

// Rasteriza uma página do PDF em canvas para posterior OCR (quando não há texto extraível)
export async function renderPageToCanvas(pdf, pageNumber = 1, scale = 2.0) {
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  const ctx = canvas.getContext('2d');
  await page.render({ canvasContext: ctx, viewport }).promise;
  return canvas;
}

export function isTextMeaningful(text) {
  return !!text && text.replace(/\s/g, '').length > 30;
}
