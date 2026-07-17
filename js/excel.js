// excel.js — Geração de planilha profissional via SheetJS
/* global XLSX */
import { STATUS_LABELS } from './utils.js';

export function exportToExcel(records, filename = 'Document_Guardian_Relatorio.xlsx') {
  // NOTA: a versão anterior tinha as linhas desalinhadas do cabeçalho
  // (tipo duplicado na coluna "Documento", nome do arquivo em "Nome Arquivo").
  // Cabeçalho e linhas agora são gerados na mesma ordem.
  const header = [
    'Empresa', 'Documento', 'Tipo', 'Data Validade', 'Dias Restantes', 'Status',
    'Confiança (%)', 'Obrigação', 'Motivos de Revisão', 'Caminho', 'Última Atualização', 'Hash',
  ];

  const rows = records.map(r => ([
    r.empresa,
    r.documento,
    r.tipoLabel || r.tipo,
    r.dataValidade ? new Date(r.dataValidade).toLocaleDateString('pt-BR') : '—',
    r.daysLeft ?? '—',
    STATUS_LABELS[r.status] || r.status,
    r.confianca ?? '—',
    r.obrigacao || '—',
    (r.confiancaMotivos || []).join('; '),
    r.path,
    new Date(r.atualizadoEm).toLocaleString('pt-BR'),
    r.hash,
  ]));

  const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);

  ws['!cols'] = [
    { wch: 24 }, { wch: 28 }, { wch: 18 }, { wch: 14 }, { wch: 14 }, { wch: 16 },
    { wch: 12 }, { wch: 32 }, { wch: 40 }, { wch: 40 }, { wch: 20 }, { wch: 20 },
  ];

  // Formatação condicional manual (cor de fundo por status), já que XLSX puro não suporta
  // conditional formatting nativo do Excel — aplicamos cor direto na célula de Status.
  const statusColIdx = header.indexOf('Status');
  for (let i = 0; i < rows.length; i++) {
    const cellRef = XLSX.utils.encode_cell({ r: i + 1, c: statusColIdx });
    const cell = ws[cellRef];
    if (!cell) continue;
    const status = records[i].status;
    const color = statusToFillColor(status);
    cell.s = { fill: { fgColor: { rgb: color } }, font: { bold: true, color: { rgb: 'FFFFFFFF' } } };
  }

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Documentos');
  XLSX.writeFile(wb, filename, { cellStyles: true });
}

// Paleta da identidade Inovare (mesmos tons de STATUS_COLORS em utils.js)
function statusToFillColor(status) {
  switch (status) {
    case 'EXPIRADO':
    case 'VENCE_HOJE':
    case 'CRITICO': return 'FFEE5D49';
    case 'ATENCAO': return 'FFE5B352';
    case 'PROXIMO': return 'FF6F5BF5';
    case 'VALIDO': return 'FF3FCE85';
    case 'REVISAO': return 'FFEA6FB4';
    default: return 'FF8A8FA3';
  }
}
