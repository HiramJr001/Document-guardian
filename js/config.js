// config.js — Configuração central da aplicação
export const CONFIG = {
  ALERT_DAYS: { CRITICAL: 7, WARNING: 15, NOTICE: 30 },
  ALLOWED_EXTENSIONS: ['.pdf', '.jpg', '.jpeg', '.png', '.tif', '.tiff', '.webp', '.docx', '.xlsx', '.xls', '.csv'],
  IMAGE_EXTENSIONS: ['.jpg', '.jpeg', '.png', '.tif', '.tiff', '.webp'],
  OFFICE_EXTENSIONS: ['.docx', '.xlsx', '.xls', '.csv'],
  // Formatos que existem nas pastas reais mas NÃO são processáveis no browser.
  // Em vez de sumir silenciosamente, cada arquivo destes vira uma linha na aba Logs.
  UNSUPPORTED_NOTIFY: ['.msg', '.eml', '.doc', '.rtf', '.odt'],
  IGNORED_FOLDERS: ['.git', 'node_modules', '.DS_Store', 'thumbs.db'],
  OCR_ENABLED: true,
  OCR_LANG: 'por',
  // OCR multipágina: processa até N páginas de um PDF escaneado, parando antes
  // se uma data de validade plausível (ancorada em palavra-chave) for encontrada.
  OCR_MAX_PAGES: 6,
  // Abaixo desta confiança média do Tesseract (0-100), testamos outras orientações
  // da página (180°/90°/270°) — digitalizações de cabeça para baixo são comuns.
  OCR_MIN_CONFIDENCE_FOR_ORIENTATION: 45,
  BATCH_SIZE: 25,           // arquivos processados por lote antes de liberar a UI
  MAX_CONCURRENT_WORKERS: Math.max(2, Math.min(navigator.hardwareConcurrency || 4, 8)),
  // Pool de workers do Tesseract. Cada worker consome ~100MB+ de memória e o
  // OCR é CPU-bound: mais que ~4 em paralelo raramente compensa no browser.
  OCR_POOL_SIZE: Math.max(1, Math.min((navigator.hardwareConcurrency || 4) - 1, 4)),
  DB_NAME: 'DocumentGuardianDB',
  DB_VERSION: 1,
  STORE_FILES: 'files',     // cache por hash
  STORE_CONFIG: 'settings',
  THEME_DEFAULT: 'dark',
  // Escala de rasterização do PDF para OCR (maior = mais nítido e mais lento)
  OCR_SCALE: 2.2,
  // Versão do formato do registro no cache. Registros antigos são reprocessados
  // automaticamente ao mudar esta versão (v4: rótulo "Validade:" com força
  // máxima + classificação de tipo ponderada por posição no documento).
  // Correções manuais são preservadas.
  RECORD_SCHEMA_VERSION: 5, // v5: força reprocessamento após o bug do pdf.js (varredura sem leitura de PDF)
  // Limiares de confiança da classificação (0-100)
  CONFIDENCE: { HIGH: 70, LOW: 45 },
};

// Tipos de documento reconhecidos.
// patterns: regexes testadas no nome do arquivo e no conteúdo.
// obrigacao: obrigação curta associada ao vencimento (usada quando o tipo é identificado).
export const DOCUMENT_TYPES = [
  { key: 'AVCB', label: 'AVCB', obrigacao: 'Renovar AVCB junto ao Corpo de Bombeiros', patterns: [/avcb/i, /auto de vistoria/i, /corpo de bombeiros/i] },
  { key: 'ALVARA', label: 'Alvará', obrigacao: 'Renovar alvará de funcionamento', patterns: [/alvar[aá]/i, /licen[çc]a de funcionamento/i] },
  { key: 'LICENCA_AMBIENTAL', label: 'Licença Ambiental', obrigacao: 'Renovar licença ambiental', patterns: [/licen[çc]a ambiental/i, /\bLAO\b/, /\bLAS\b/, /\bLAI\b/] },
  { key: 'VIGILANCIA_SANITARIA', label: 'Vigilância Sanitária', obrigacao: 'Renovar alvará sanitário', patterns: [/vigil[aâ]ncia sanit[aá]ria/i, /alvar[aá] sanit[aá]rio/i] },
  { key: 'CERTIFICADO_DIGITAL', label: 'Certificado Digital', obrigacao: 'Renovar certificado digital', patterns: [/certificado digital/i, /e-cnpj/i, /e-cpf/i, /\bICP-Brasil\b/i] },
  { key: 'CONTRATO_SOCIAL', label: 'Contrato Social', obrigacao: null, patterns: [/contrato social/i, /altera[çc][ãa]o contratual/i] },
  { key: 'PROCURACAO', label: 'Procuração', obrigacao: 'Renovar procuração', patterns: [/procura[çc][ãa]o/i] },
  { key: 'INSCRICAO_ESTADUAL', label: 'Inscrição Estadual', obrigacao: 'Regularizar inscrição estadual', patterns: [/inscri[çc][ãa]o estadual/i] },
  { key: 'LICENCA_MUNICIPAL', label: 'Licença Municipal', obrigacao: 'Renovar licença municipal', patterns: [/licen[çc]a municipal/i] },
  { key: 'HABITE_SE', label: 'Habite-se', obrigacao: null, patterns: [/habite-?se/i] },
  { key: 'BOMBEIROS', label: 'Bombeiros', obrigacao: 'Renovar certificado do Corpo de Bombeiros', patterns: [/corpo de bombeiros/i, /\bCLCB\b/i] },
  { key: 'CREA', label: 'CREA', obrigacao: 'Renovar certidão/registro CREA', patterns: [/\bCREA\b/i] },
  { key: 'CRF', label: 'CRF', obrigacao: 'Emitir novo Certificado de Regularidade do FGTS', patterns: [/\bCRF\b/i, /certificado de regularidade do fgts/i] },
  { key: 'CRM', label: 'CRM', obrigacao: 'Renovar registro CRM', patterns: [/\bCRM\b/i] },
  { key: 'CRC', label: 'CRC', obrigacao: 'Renovar registro CRC', patterns: [/\bCRC\b/i] },
  { key: 'ART', label: 'ART', obrigacao: 'Emitir nova ART', patterns: [/\bART\b/i, /anota[çc][ãa]o de responsabilidade t[ée]cnica/i] },
  { key: 'CND', label: 'CND', obrigacao: 'Emitir nova certidão negativa de débitos', patterns: [/\bCND\b/i, /certid[ãa]o negativa de d[ée]bito/i] },
  { key: 'INSS', label: 'INSS', obrigacao: 'Emitir nova certidão INSS', patterns: [/\bINSS\b/i] },
  { key: 'FGTS', label: 'FGTS', obrigacao: 'Emitir novo certificado FGTS', patterns: [/\bFGTS\b/i] },
  { key: 'RECEITA_FEDERAL', label: 'Receita Federal', obrigacao: 'Emitir nova certidão Receita Federal', patterns: [/receita federal/i, /\bRFB\b/i] },
  { key: 'RECEITA_ESTADUAL', label: 'Receita Estadual', obrigacao: 'Emitir nova certidão Receita Estadual', patterns: [/receita estadual/i, /sefaz/i] },
  { key: 'RECEITA_MUNICIPAL', label: 'Receita Municipal', obrigacao: 'Emitir nova certidão Receita Municipal', patterns: [/receita municipal/i] },
  { key: 'OUTRO', label: 'Outro', obrigacao: null, patterns: [] },
];

// Palavras-chave que indicam a data de validade dentro do texto (ordem = prioridade)
export const DATE_KEYWORDS = [
  /validade\s+final/i, /data\s+limite/i, /v[aá]lido\s+at[ée]/i, /data\s+de\s+vencimento/i,
  /expira\s+em/i, /vig[êe]ncia/i, /validade/i, /v[aá]lido/i, /vencimento/i,
];

export const MONTHS_PT = {
  'janeiro': 1, 'fevereiro': 2, 'março': 3, 'marco': 3, 'abril': 4, 'maio': 5, 'junho': 6,
  'julho': 7, 'agosto': 8, 'setembro': 9, 'outubro': 10, 'novembro': 11, 'dezembro': 12,
};
