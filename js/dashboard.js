// dashboard.js — Controlador da interface: home, progresso, dashboard, tabela, logs, configurações
import { CONFIG, DOCUMENT_TYPES } from './config.js';
import { scanRootFolder } from './scanner.js';
import { processFile } from './processor.js';
import { exportToExcel } from './excel.js';
import { getAllRecords, clearAllRecords, getSetting, setSetting, putRecord } from './database.js';
import { STATUS_LABELS, STATUS_COLORS, computeStatus, formatBytes, formatDuration, formatDateBR, debounce } from './utils.js';
import { loadAIOptions } from './ai.js';

const state = {
  companies: [],
  allFiles: [],       // { file, path, companyName }
  records: [],
  logs: [],
  processedCount: 0,
  startTime: 0,
  filters: { empresa: '', tipo: '', status: '', busca: '' },
  page: 1,
  pageSize: 100,
  cancelRequested: false,
  modalHash: null,
};

const el = (id) => document.getElementById(id);

function screen(name) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  el(`screen-${name}`).classList.add('active');
}

// ---------- HOME ----------
export function initHome() {
  el('btn-select-folder').addEventListener('click', selectFolder);
  el('btn-start-analysis').addEventListener('click', startAnalysis);
  initTheme();
  loadPreviousResultsIfAny();
  offerSavedFolder();
}

// O FileSystemDirectoryHandle é clonável para o IndexedDB: salvamos o handle
// da última pasta e oferecemos "reabrir" na próxima sessão. A permissão de
// leitura precisa ser reconfirmada via requestPermission dentro de um gesto
// do usuário (clique) — por isso é um botão, não uma reabertura automática.
async function offerSavedFolder() {
  try {
    const handle = await getSetting('rootHandle');
    if (!handle?.queryPermission) return;
    const btn = el('btn-reopen-folder');
    btn.textContent = `↻ Reabrir "${handle.name}"`;
    btn.classList.remove('hidden');
    btn.addEventListener('click', async () => {
      try {
        let perm = await handle.queryPermission({ mode: 'read' });
        if (perm !== 'granted') perm = await handle.requestPermission({ mode: 'read' });
        if (perm !== 'granted') {
          alert('Permissão de leitura negada. Selecione a pasta manualmente.');
          return;
        }
        await useRootHandle(handle);
      } catch (err) {
        // handle pode ter ficado órfão (pasta movida/renomeada)
        alert('Não foi possível reabrir a pasta salva: ' + err.message + '\nSelecione a pasta manualmente.');
        btn.classList.add('hidden');
      }
    });
  } catch (e) { /* handle antigo incompatível — segue sem o atalho */ }
}

async function loadPreviousResultsIfAny() {
  const records = await getAllRecords();
  if (records.length > 0) {
    el('btn-view-previous').classList.remove('hidden');
    el('btn-view-previous').addEventListener('click', () => {
      state.records = records;
      renderDashboard();
      screen('dashboard');
    });
  }
}

async function selectFolder() {
  if (!window.showDirectoryPicker) {
    alert('Seu navegador não suporta seleção de pastas (File System Access API). Use Chrome ou Edge atualizados.');
    return;
  }
  try {
    const rootHandle = await window.showDirectoryPicker();
    // salva o handle para o atalho "reabrir" das próximas sessões
    try { await setSetting('rootHandle', rootHandle); } catch (e) { /* não crítico */ }
    await useRootHandle(rootHandle);
  } catch (err) {
    if (err.name !== 'AbortError') alert('Erro ao selecionar a pasta: ' + err.message);
  }
}

async function useRootHandle(rootHandle) {
  try {
    el('folder-summary').classList.remove('hidden');
    el('summary-scanning').textContent = 'Escaneando pasta...';

    const result = await scanRootFolder(rootHandle, (p) => {
      el('summary-scanning').textContent = `Escaneando... ${p.companiesFound} empresas, ${p.totalFiles} arquivos (${p.currentCompany})`;
    });

    state.companies = result.companies;
    // .msg/.eml/.doc etc.: não processáveis no browser — registrados na aba Logs
    // em vez de ignorados silenciosamente (limitação documentada no README)
    state.pendingUnsupportedLogs = (result.unsupported || []).map(u => ({
      type: 'ignorado', path: u.path, message: `Formato ${u.ext} não suportado no navegador — arquivo não analisado`,
    }));
    state.allFiles = [];
    for (const c of result.companies) {
      for (const f of c.files) state.allFiles.push({ file: f.file, path: `${c.name}/${f.path}`, companyName: c.name });
    }

    const estimateSeconds = Math.round(state.allFiles.length * 0.6); // estimativa grosseira
    el('summary-scanning').textContent = 'Pronto para iniciar a análise.';
    el('summary-companies').textContent = result.companies.length;
    el('summary-docs').textContent = result.totalFiles;
    el('summary-pdf').textContent = result.pdfCount;
    el('summary-img').textContent = result.imageCount;
    el('summary-time').textContent = formatDuration(estimateSeconds * 1000);
    el('btn-start-analysis').classList.remove('hidden');
  } catch (err) {
    el('summary-scanning').textContent = 'Falha ao escanear a pasta.';
    alert('Erro ao escanear a pasta: ' + err.message);
  }
}

async function startAnalysis() {
  // bloqueio duro: sem pdf.js não existe análise válida
  if (!window.pdfjsLib) {
    alert('A biblioteca de leitura de PDF não carregou. Recarregue a página (Ctrl+Shift+R) com internet ativa antes de analisar.');
    return;
  }
  screen('progress');
  state.records = [];
  state.logs = [...(state.pendingUnsupportedLogs || [])];
  state.processedCount = 0;
  state.cancelRequested = false;
  el('btn-cancel-scan').textContent = 'Cancelar varredura';
  el('btn-cancel-scan').disabled = false;
  state.startTime = performance.now();

  const total = state.allFiles.length;
  const concurrency = CONFIG.MAX_CONCURRENT_WORKERS;
  // opções da camada de IA carregadas UMA vez por varredura (não por arquivo)
  const aiOptions = await loadAIOptions(getSetting);
  let cursor = 0;

  async function worker() {
    while (cursor < total && !state.cancelRequested) {
      const idx = cursor++;
      const item = state.allFiles[idx];
      try {
        const record = await processFile(item, state.logs, aiOptions);
        state.records.push(record);
      } catch (err) {
        state.logs.push({ type: 'erro', path: item.path, message: err.message });
      }
      state.processedCount++;
      if (state.processedCount % 5 === 0 || state.processedCount === total) {
        updateProgressUI(item);
      }
    }
  }

  const workers = Array.from({ length: concurrency }, () => worker());
  await Promise.all(workers);

  if (state.cancelRequested) {
    state.logs.push({ type: 'ignorado', path: '—', message: `Varredura cancelada pelo usuário — ${state.processedCount} de ${total} arquivos processados` });
  }
  updateProgressUI(null, true);
  renderDashboard();
  setTimeout(() => screen('dashboard'), 400);
}

function updateProgressUI(currentItem, done = false) {
  const total = state.allFiles.length;
  const processed = state.processedCount;
  const elapsedMs = performance.now() - state.startTime;
  const rate = processed / (elapsedMs / 1000 || 1);
  const remaining = total - processed;
  const etaMs = remaining / (rate || 1) * 1000;

  el('progress-bar-fill').style.width = `${(processed / total * 100).toFixed(1)}%`;
  el('progress-count').textContent = `${processed} / ${total}`;
  el('progress-company').textContent = currentItem?.companyName || (done ? 'Concluído' : '—');
  el('progress-document').textContent = currentItem?.file?.name || '—';
  el('progress-speed').textContent = `${rate.toFixed(1)} arq/s`;
  el('progress-eta').textContent = done ? '0s' : formatDuration(etaMs);
}

// ---------- DASHBOARD ----------
function renderDashboard() {
  const records = state.records;
  const total = records.length;
  const empresasSet = new Set(records.map(r => r.empresa));
  const expired = records.filter(r => r.status === 'EXPIRADO').length;
  const proximos = records.filter(r => ['CRITICO', 'ATENCAO', 'PROXIMO', 'VENCE_HOJE'].includes(r.status)).length;
  // "requer revisão" = confiança baixa com data (REVISAO) + data não encontrada (DESCONHECIDO)
  const revisao = records.filter(r => r.status === 'REVISAO' || r.status === 'DESCONHECIDO').length;
  const ocrCount = records.filter(r => r.ocrRealizado).length;
  const elapsedMs = performance.now() - state.startTime;
  const rate = state.processedCount / (elapsedMs / 1000 || 1);

  el('card-empresas').textContent = empresasSet.size;
  el('card-documentos').textContent = total;
  el('card-vencidos').textContent = expired;
  el('card-proximos').textContent = proximos;
  el('card-revisao').textContent = revisao;
  el('card-ocr').textContent = ocrCount;
  el('card-tempo').textContent = formatDuration(elapsedMs);
  el('card-velocidade').textContent = `${rate.toFixed(1)} arq/s`;

  populateFilterOptions();
  renderTable();
  renderLogs();
}

function populateFilterOptions() {
  const empresas = [...new Set(state.records.map(r => r.empresa))].sort();
  const tipos = [...new Set(state.records.map(r => r.tipoLabel))].sort();

  fillSelect('filter-empresa', empresas, 'Todas as empresas');
  fillSelect('filter-tipo', tipos, 'Todos os tipos');
}

function fillSelect(id, options, allLabel) {
  const select = el(id);
  const current = select.value;
  select.innerHTML = `<option value="">${allLabel}</option>` + options.map(o => `<option value="${o}">${o}</option>`).join('');
  if (options.includes(current)) select.value = current;
}

function getFilteredRecords() {
  const { empresa, tipo, status, busca } = state.filters;
  return state.records.filter(r => {
    if (empresa && r.empresa !== empresa) return false;
    if (tipo && r.tipoLabel !== tipo) return false;
    // NEEDS_REVIEW é uma visão agregada: tudo que pede olho humano
    if (status === 'NEEDS_REVIEW') {
      if (r.status !== 'REVISAO' && r.status !== 'DESCONHECIDO') return false;
    } else if (status && r.status !== status) return false;
    if (busca) {
      const q = busca.toLowerCase();
      if (!r.documento.toLowerCase().includes(q) && !r.empresa.toLowerCase().includes(q)) return false;
    }
    return true;
  });
}

function renderTable() {
  const filtered = getFilteredRecords();
  const start = (state.page - 1) * state.pageSize;
  const pageItems = filtered.slice(start, start + state.pageSize);

  const tbody = el('table-body');
  tbody.innerHTML = pageItems.map(r => `
    <tr class="row-click" data-hash="${escapeHtml(r.hash)}" title="Clique para revisar/corrigir este documento">
      <td>${escapeHtml(r.empresa)}</td>
      <td>${escapeHtml(r.documento)}</td>
      <td>${escapeHtml(r.tipoLabel)}</td>
      <td>${r.dataValidade ? formatDateBR(new Date(r.dataValidade)) : '—'}</td>
      <td>${r.daysLeft ?? '—'}</td>
      <td><span class="badge" style="background:${STATUS_COLORS[r.status]}22;color:${STATUS_COLORS[r.status]};border:1px solid ${STATUS_COLORS[r.status]}55">${STATUS_LABELS[r.status]}</span></td>
      <td>${renderConfidence(r)}</td>
      <td class="obrigacao-cell" title="${escapeHtml(r.obrigacao || '')}">${escapeHtml(r.obrigacao || '—')}</td>
      <td class="path-cell" title="${escapeHtml(r.path)}">${escapeHtml(r.path)}</td>
    </tr>
  `).join('');

  el('table-info').textContent = `${filtered.length} documento(s) encontrado(s) — página ${state.page} de ${Math.max(1, Math.ceil(filtered.length / state.pageSize))}`;
}

// Bolinha colorida + percentual; motivos aparecem no title (tooltip nativo).
// Registros do esquema antigo (sem confiança) mostram "—".
function renderConfidence(r) {
  if (r.manual) return '<span class="conf-badge conf-alta" title="Confirmado manualmente"><span class="conf-dot"></span>manual</span>';
  if (r.confianca == null) return '<span class="muted">—</span>';
  const nivel = r.confiancaNivel || 'baixa';
  const motivos = (r.confiancaMotivos || []).join('; ');
  const iaTag = r.aiUsado ? ' · IA' : '';
  return `<span class="conf-badge conf-${nivel}" title="${escapeHtml(motivos || 'Sem ressalvas')}"><span class="conf-dot"></span>${r.confianca}%${iaTag}</span>`;
}

// ---------- MODAL DE REVISÃO MANUAL ----------
// Clique na linha abre o detalhe: texto extraído, motivos da confiança e
// correção de tipo/data. A correção é persistida no IndexedDB com manual=true
// e sobrevive a reprocessamentos (o processor preserva registros manuais).
function openDetailModal(hash) {
  const r = state.records.find(x => x.hash === hash);
  if (!r) return;
  state.modalHash = hash;

  el('modal-doc-name').textContent = r.documento;
  el('modal-empresa').textContent = r.empresa;
  el('modal-path').textContent = r.path;
  const c = STATUS_COLORS[r.status] || '#8a8fa3';
  el('modal-status').innerHTML = `<span class="badge" style="background:${c}22;color:${c};border:1px solid ${c}55">${STATUS_LABELS[r.status] || r.status}</span>`;
  el('modal-conf').innerHTML = renderConfidence(r);

  const motivos = r.confiancaMotivos || [];
  el('modal-motivos').innerHTML = motivos.length
    ? motivos.map(m => `<li>${escapeHtml(m)}</li>`).join('')
    : '<li class="muted">Sem ressalvas</li>';

  el('modal-tipo').innerHTML = DOCUMENT_TYPES
    .map(t => `<option value="${t.key}" ${t.key === r.tipo ? 'selected' : ''}>${escapeHtml(t.label)}</option>`).join('');
  el('modal-data').value = r.dataValidade ? r.dataValidade.slice(0, 10) : '';

  const texto = (r.textoExtraido || '').trim();
  el('modal-texto').textContent = texto ? texto.slice(0, 1200) : '(nenhum texto foi extraído deste arquivo)';

  el('detail-modal').classList.remove('hidden');
}

function closeDetailModal() {
  state.modalHash = null;
  el('detail-modal').classList.add('hidden');
}

async function saveManualCorrection() {
  const r = state.records.find(x => x.hash === state.modalHash);
  if (!r) return;
  const tipoDef = DOCUMENT_TYPES.find(t => t.key === el('modal-tipo').value) || DOCUMENT_TYPES.find(t => t.key === 'OUTRO');
  const dateStr = el('modal-data').value;
  const date = dateStr ? new Date(dateStr + 'T00:00:00') : null;
  const { status, daysLeft } = computeStatus(date, CONFIG.ALERT_DAYS);

  Object.assign(r, {
    tipo: tipoDef.key,
    tipoLabel: tipoDef.label,
    obrigacao: tipoDef.obrigacao,
    dataValidade: date ? date.toISOString() : null,
    status,
    daysLeft,
    confianca: 100,
    confiancaNivel: 'alta',
    confiancaMotivos: ['Confirmado manualmente'],
    manual: true,
    atualizadoEm: Date.now(),
  });

  try {
    await putRecord({ ...r });
  } catch (err) {
    alert('Não foi possível salvar a correção: ' + err.message);
    return;
  }
  closeDetailModal();
  renderDashboard();
}

function renderLogs() {
  const container = el('logs-body');
  if (state.logs.length === 0) {
    container.innerHTML = '<p class="muted">Nenhuma ocorrência registrada.</p>';
    return;
  }
  container.innerHTML = state.logs.slice(0, 500).map(l => `
    <div class="log-row log-${l.type}">
      <span class="log-type">${logTypeLabel(l.type)}</span>
      <span class="log-path">${escapeHtml(l.path)}</span>
      <span class="log-msg">${escapeHtml(l.message)}</span>
    </div>
  `).join('');
}

function logTypeLabel(type) {
  return ({
    erro: 'Erro', data_nao_encontrada: 'Data não encontrada', ocr_falhou: 'OCR falhou',
    ignorado: 'Ignorado', revisao: 'Requer revisão', senha: 'PDF com senha', corrompido: 'Arquivo ilegível',
  })[type] || type;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- EVENTOS DE UI ----------
export function initDashboardEvents() {
  el('filter-empresa').addEventListener('change', e => { state.filters.empresa = e.target.value; state.page = 1; renderTable(); });
  el('filter-tipo').addEventListener('change', e => { state.filters.tipo = e.target.value; state.page = 1; renderTable(); });
  el('filter-status').addEventListener('change', e => { state.filters.status = e.target.value; state.page = 1; renderTable(); });
  el('filter-busca').addEventListener('input', debounce(e => { state.filters.busca = e.target.value; state.page = 1; renderTable(); }, 200));

  el('btn-export-excel').addEventListener('click', () => exportToExcel(getFilteredRecords()));
  el('btn-prev-page').addEventListener('click', () => { if (state.page > 1) { state.page--; renderTable(); } });
  el('btn-next-page').addEventListener('click', () => {
    const totalPages = Math.max(1, Math.ceil(getFilteredRecords().length / state.pageSize));
    if (state.page < totalPages) { state.page++; renderTable(); }
  });

  el('tab-dashboard').addEventListener('click', () => switchTab('dashboard'));
  el('tab-tabela').addEventListener('click', () => switchTab('tabela'));
  el('tab-logs').addEventListener('click', () => switchTab('logs'));
  el('tab-config').addEventListener('click', () => switchTab('config'));

  el('btn-clear-cache').addEventListener('click', async () => {
    if (confirm('Isso apagará todo o cache local de documentos processados. Deseja continuar?')) {
      await clearAllRecords();
      alert('Cache limpo. Selecione a pasta novamente para reprocessar tudo.');
    }
  });

  el('btn-theme-toggle').addEventListener('click', toggleTheme);
  initAISettings();

  // card "Requer revisão" leva direto à visão filtrada na tabela
  el('card-revisao-wrap').addEventListener('click', () => {
    state.filters.status = 'NEEDS_REVIEW';
    el('filter-status').value = 'NEEDS_REVIEW';
    state.page = 1;
    switchTab('tabela');
    renderTable();
  });

  // navegação: voltar à home de qualquer lugar e cancelar varredura em curso
  el('btn-back-home').addEventListener('click', () => screen('home'));
  el('btn-cancel-scan').addEventListener('click', () => {
    state.cancelRequested = true;
    el('btn-cancel-scan').textContent = 'Cancelando…';
    el('btn-cancel-scan').disabled = true;
  });

  // modal de revisão manual (clique na linha da tabela)
  el('table-body').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-hash]');
    if (tr) openDetailModal(tr.dataset.hash);
  });
  el('btn-modal-close').addEventListener('click', closeDetailModal);
  el('btn-modal-save').addEventListener('click', saveManualCorrection);
  el('detail-modal').addEventListener('click', (e) => {
    if (e.target === el('detail-modal')) closeDetailModal(); // clique no backdrop
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !el('detail-modal').classList.contains('hidden')) closeDetailModal();
  });
}

// ---------- CONFIGURAÇÃO DA IA ----------
// A chave fica só no IndexedDB deste navegador. O toggle exige chave presente.
async function initAISettings() {
  el('ai-enabled').checked = await getSetting('aiEnabled', false);
  el('ai-key').value = await getSetting('aiApiKey', '');

  el('btn-save-ai').addEventListener('click', async () => {
    const enabled = el('ai-enabled').checked;
    const key = el('ai-key').value.trim();
    if (enabled && !key) {
      alert('Para ativar a IA, informe a chave da API Anthropic (sk-ant-...).');
      return;
    }
    if (enabled && !key.startsWith('sk-ant-')) {
      if (!confirm('A chave não tem o formato usual (sk-ant-...). Salvar mesmo assim?')) return;
    }
    await setSetting('aiEnabled', enabled);
    await setSetting('aiApiKey', key);
    alert(enabled
      ? 'IA híbrida ativada. A próxima varredura refinará os documentos incertos com o Claude — inclusive os já em cache, sem refazer OCR.'
      : 'IA desativada. O processamento volta a ser 100% local.');
  });
}

function switchTab(name) {
  document.querySelectorAll('.tab-panel').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.tab-btn').forEach(t => t.classList.remove('active'));
  el(`panel-${name}`).classList.add('active');
  el(`tab-${name}`).classList.add('active');
}

// ---------- TEMA ----------
async function initTheme() {
  const saved = await getSetting('theme', CONFIG.THEME_DEFAULT);
  document.documentElement.setAttribute('data-theme', saved);
}

async function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme');
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  await setSetting('theme', next);
}
