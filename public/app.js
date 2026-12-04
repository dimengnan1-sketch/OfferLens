/* OfferLens 职镜 · 前端逻辑（无构建工具，原生 ES Module） */

const STORAGE = {
  settings: 'offerlens.settings.v1',
  draft: 'offerlens.draft.v1',
  tab: 'offerlens.tab.v1',
};

const DEFAULT_SETTINGS = {
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  key: '',
};

const state = {
  settings: { ...DEFAULT_SETTINGS },
  samples: [],
  sampleIndex: 0,
  tab: 'analyze',
  busy: false,
  analysis: null,
  analysisInputs: null,
  interview: null,
  report: null,
  envLLM: false,
  demoMode: false,
  defaultModel: 'deepseek-chat',
  loadingTimer: null,
  draftTimer: null,
  toastTimer: null,
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const els = {
  modeBadge: $('#modeBadge'),
  apiStatus: $('#apiStatus'),
  sampleBtn: $('#sampleBtn'),
  settingsBtn: $('#settingsBtn'),
  jdInput: $('#jdInput'),
  resumeInput: $('#resumeInput'),
  roleInput: $('#roleInput'),
  stageSelect: $('#stageSelect'),
  stageField: $('#stageField'),
  jdCount: $('#jdCount'),
  resumeCount: $('#resumeCount'),
  primaryBtn: $('#primaryBtn'),
  clearBtn: $('#clearBtn'),
  tabs: $$('.tab'),
  analyzePane: $('#analyzePane'),
  analyzeEmpty: $('#analyzeEmpty'),
  analyzeResult: $('#analyzeResult'),
  interviewPane: $('#interviewPane'),
  interviewEmpty: $('#interviewEmpty'),
  interviewSession: $('#interviewSession'),
  interviewReport: $('#interviewReport'),
  startInterviewBtn: $('#startInterviewBtn'),
  difficultySelect: $('#difficultySelect'),
  countSelect: $('#countSelect'),
  progressFill: $('#progressFill'),
  progressText: $('#progressText'),
  questionStrip: $('#questionStrip'),
  chatLog: $('#chatLog'),
  composer: $('#composer'),
  answerInput: $('#answerInput'),
  submitAnswerBtn: $('#submitAnswerBtn'),
  composerHint: $('#composerHint'),
  followupBanner: $('#followupBanner'),
  skipFollowupBtn: $('#skipFollowupBtn'),
  endInterviewBtn: $('#endInterviewBtn'),
  reportActions: $('#reportActions'),
  reportBtn: $('#reportBtn'),
  settingsModal: $('#settingsModal'),
  closeSettings: $('#closeSettings'),
  baseUrlInput: $('#baseUrlInput'),
  modelInput: $('#modelInput'),
  apiKeyInput: $('#apiKeyInput'),
  testBtn: $('#testBtn'),
  testResult: $('#testResult'),
  clearKeyBtn: $('#clearKeyBtn'),
  saveSettingsBtn: $('#saveSettingsBtn'),
  toast: $('#toast'),
};

init();

function init() {
  loadSettings();
  loadDraft();
  bindEvents();
  refreshModeBadge();
  updateCounts();
  switchTab(localStorage.getItem(STORAGE.tab) === 'interview' ? 'interview' : 'analyze', { silent: true });
  loadSamples();
  checkHealth();
}

/* ---------------- 基础工具 ---------------- */

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => {
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return map[ch];
  });
}

function clampScore(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, Math.round(n)));
}

function scrollChat() {
  requestAnimationFrame(() => {
    els.chatLog.scrollTop = els.chatLog.scrollHeight;
  });
}

function formatLatency(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value)) return '';
  return value < 100 ? '<0.1s' : `${(value / 1000).toFixed(1)}s`;
}

function toast(message, isError = false) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  els.toast.style.background = isError ? 'rgba(125, 54, 33, 0.96)' : '';
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 3200);
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      fallbackCopy(text);
    }
    toast('已复制到剪贴板');
  } catch {
    try {
      fallbackCopy(text);
      toast('已复制到剪贴板');
    } catch {
      toast('复制失败，请手动选择文本', true);
    }
  }
}

function fallbackCopy(text) {
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  document.execCommand('copy');
  area.remove();
}

function downloadMarkdown(markdown, filename) {
  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
  toast('已开始下载');
}

function dateStamp() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
}

/* ---------------- 本地存储 ---------------- */

function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE.settings);
    if (!raw) return;
    const saved = JSON.parse(raw);
    state.settings = {
      baseUrl: typeof saved.baseUrl === 'string' && saved.baseUrl ? saved.baseUrl : DEFAULT_SETTINGS.baseUrl,
      model: typeof saved.model === 'string' && saved.model ? saved.model : DEFAULT_SETTINGS.model,
      key: typeof saved.key === 'string' ? saved.key : '',
    };
  } catch {
    state.settings = { ...DEFAULT_SETTINGS };
  }
}

function saveSettings() {
  try {
    localStorage.setItem(STORAGE.settings, JSON.stringify(state.settings));
  } catch {
    // 忽略隐私模式下的写入失败
  }
}

function loadDraft() {
  try {
    const raw = localStorage.getItem(STORAGE.draft);
    if (!raw) return;
    const draft = JSON.parse(raw);
    if (typeof draft.jd === 'string') els.jdInput.value = draft.jd;
    if (typeof draft.resume === 'string') els.resumeInput.value = draft.resume;
    if (typeof draft.role === 'string') els.roleInput.value = draft.role;
    if (['一面', '二面', 'HR面'].includes(draft.stage)) els.stageSelect.value = draft.stage;
  } catch {
    // 忽略损坏的草稿
  }
}

function scheduleDraftSave() {
  clearTimeout(state.draftTimer);
  state.draftTimer = setTimeout(() => {
    try {
      localStorage.setItem(
        STORAGE.draft,
        JSON.stringify({
          jd: els.jdInput.value,
          resume: els.resumeInput.value,
          role: els.roleInput.value,
          stage: els.stageSelect.value,
        }),
      );
    } catch {
      // 忽略
    }
  }, 350);
}

/* ---------------- 服务健康检查与模式 ---------------- */

async function checkHealth() {
  try {
    const response = await fetch('/api/health');
    if (!response.ok) return;
    const data = await response.json();
    state.envLLM = Boolean(data.llmConfigured);
    state.defaultModel = data.defaultModel || state.defaultModel;
    if (data.demoMode) applyDemoMode();
    refreshModeBadge();
  } catch {
    // 服务未启动时静默，用户操作时会看到错误
  }
}

/* 公开演示版：服务端已关闭模型转发，界面上隐藏模型设置并说明数据边界 */
function applyDemoMode() {
  state.demoMode = true;
  state.settings.key = '';
  if (els.settingsBtn) els.settingsBtn.style.display = 'none';
  const privacy = document.querySelector('.privacy');
  if (privacy) {
    privacy.innerHTML = '<span aria-hidden="true">◇</span>在线演示版：材料仅在本次请求中计算、不保存；使用内置离线规则引擎。';
  }
}

function refreshModeBadge() {
  const { key, model } = state.settings;
  if (key) {
    els.modeBadge.className = 'badge badge-llm';
    els.modeBadge.textContent = `大模型 · ${model || '已配置'}`;
    els.modeBadge.title = '使用页面中配置的模型；Key 仅保存在本机浏览器';
    els.apiStatus.textContent = '大模型已配置';
    els.apiStatus.classList.add('is-llm');
    return;
  }
  if (state.envLLM) {
    els.modeBadge.className = 'badge badge-llm';
    els.modeBadge.textContent = '大模型 · 环境配置';
    els.modeBadge.title = '通过服务端环境变量配置了模型';
    els.apiStatus.textContent = `环境模型 · ${state.defaultModel}`;
    els.apiStatus.classList.add('is-llm');
    return;
  }
  els.modeBadge.className = 'badge badge-offline';
  els.modeBadge.textContent = '离线引擎';
  els.modeBadge.title = '未配置 API Key，使用内置规则引擎';
  els.apiStatus.textContent = '规则引擎就绪';
  els.apiStatus.classList.remove('is-llm');
}

function updateMode(meta) {
  if (!meta) return;
  if (meta.mode === 'llm') {
    els.modeBadge.className = 'badge badge-llm';
    els.modeBadge.textContent = `大模型 · ${meta.model || state.settings.model}`;
    els.modeBadge.title = '本次结果由大模型生成';
    els.apiStatus.textContent = `大模型 · ${formatLatency(meta.latencyMs)}`;
    els.apiStatus.classList.add('is-llm');
  } else {
    els.modeBadge.className = 'badge badge-offline';
    els.modeBadge.textContent = '离线引擎';
    els.modeBadge.title = meta.fallbackReason || '使用内置规则引擎';
    els.apiStatus.textContent = `离线引擎 · ${formatLatency(meta.latencyMs)}`;
    els.apiStatus.classList.remove('is-llm');
  }
}

/* ---------------- 输入与 Tab ---------------- */

function bindEvents() {
  [els.jdInput, els.resumeInput].forEach((input) => {
    input.addEventListener('input', () => {
      updateCounts();
      scheduleDraftSave();
    });
  });
  els.roleInput.addEventListener('input', scheduleDraftSave);
  els.stageSelect.addEventListener('change', scheduleDraftSave);

  els.tabs.forEach((tab) => {
    tab.addEventListener('click', () => switchTab(tab.dataset.tab));
  });

  els.primaryBtn.addEventListener('click', () => {
    if (state.tab === 'analyze') {
      runAnalysis();
      return;
    }
    if (state.report) {
      els.interviewReport.scrollIntoView({ behavior: 'smooth', block: 'start' });
      toast('报告在这里，可查看或重新开始');
      return;
    }
    if (state.interview) {
      if (state.interview.done) {
        els.reportActions.scrollIntoView({ behavior: 'smooth', block: 'center' });
        toast('面试已完成，点击「生成面试报告」');
      } else {
        els.interviewSession.scrollIntoView({ behavior: 'smooth', block: 'start' });
        els.answerInput.focus();
        toast('继续完成当前面试');
      }
      return;
    }
    startInterview();
  });
  els.startInterviewBtn.addEventListener('click', startInterview);
  els.clearBtn.addEventListener('click', clearInputs);
  els.sampleBtn.addEventListener('click', fillNextSample);

  els.settingsBtn.addEventListener('click', openSettings);
  els.closeSettings.addEventListener('click', closeSettings);
  els.settingsModal.addEventListener('click', (event) => {
    if (event.target === els.settingsModal) closeSettings();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !els.settingsModal.hidden) closeSettings();
    if (event.isComposing) return;
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && document.activeElement === els.answerInput) {
      event.preventDefault();
      submitAnswer();
    }
  });

  els.saveSettingsBtn.addEventListener('click', saveSettingsFromForm);
  els.testBtn.addEventListener('click', testConnection);
  els.clearKeyBtn.addEventListener('click', clearKey);

  els.submitAnswerBtn.addEventListener('click', submitAnswer);
  els.skipFollowupBtn.addEventListener('click', skipFollowup);
  els.endInterviewBtn.addEventListener('click', generateReport);
  els.reportBtn.addEventListener('click', generateReport);

  els.analyzeResult.addEventListener('click', handleAnalysisClick);
  els.interviewReport.addEventListener('click', handleReportClick);
  els.chatLog.addEventListener('click', handleChatClick);
}

function updateCounts() {
  els.jdCount.textContent = `${els.jdInput.value.length} 字`;
  els.resumeCount.textContent = `${els.resumeInput.value.length} 字`;
}

function switchTab(tab, options = {}) {
  state.tab = tab === 'interview' ? 'interview' : 'analyze';
  els.tabs.forEach((button) => {
    const active = button.dataset.tab === state.tab;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-selected', String(active));
  });
  els.analyzePane.hidden = state.tab !== 'analyze';
  els.interviewPane.hidden = state.tab !== 'interview';
  els.stageField.hidden = state.tab !== 'interview';
  updatePrimaryLabel();
  if (!options.silent) {
    try {
      localStorage.setItem(STORAGE.tab, state.tab);
    } catch {
      // 忽略
    }
  }
}

function updatePrimaryLabel() {
  if (state.tab === 'analyze') {
    els.primaryBtn.textContent = '开始匹配分析';
    return;
  }
  if (state.report) {
    els.primaryBtn.textContent = '查看面试报告';
    return;
  }
  if (state.interview) {
    els.primaryBtn.textContent = state.interview.done ? '查看面试结果' : '继续当前面试';
    return;
  }
  els.primaryBtn.textContent = '开始模拟面试';
}

function readInputs() {
  const jd = els.jdInput.value.trim();
  const resume = els.resumeInput.value.trim();
  const role = els.roleInput.value.trim();
  if (jd.length < 20) {
    toast('请先粘贴岗位 JD，至少 20 个字符', true);
    els.jdInput.focus();
    return null;
  }
  if (resume.length < 50) {
    toast('请先粘贴简历，至少 50 个字符', true);
    els.resumeInput.focus();
    return null;
  }
  return { jd, resume, role };
}

function clearInputs() {
  els.jdInput.value = '';
  els.resumeInput.value = '';
  els.roleInput.value = '';
  updateCounts();
  scheduleDraftSave();
  els.jdInput.focus();
  toast('已清空输入');
}

function setBusy(value) {
  state.busy = value;
  els.primaryBtn.disabled = value;
  els.startInterviewBtn.disabled = value;
  els.submitAnswerBtn.disabled = value;
}

/* ---------------- API ---------------- */

async function api(path, body, configOverride) {
  const config = configOverride || state.settings;
  const headers = { 'Content-Type': 'application/json' };
  if (config.key) {
    headers['x-llm-key'] = config.key;
    if (config.baseUrl) headers['x-llm-base-url'] = config.baseUrl;
    if (config.model) headers['x-llm-model'] = config.model;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 75000);
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers,
      body: JSON.stringify(body || {}),
      signal: controller.signal,
    });
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    if (!response.ok) {
      throw new Error(data?.error?.message || data?.message || `请求失败（HTTP ${response.status}）`);
    }
    if (!data) throw new Error('服务返回内容为空');
    return data;
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('请求超时，请检查模型服务后重试');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/* ---------------- 加载态 ---------------- */

function loadingHtml(title, steps) {
  return `<div class="loading">
    <div class="spinner" aria-hidden="true"></div>
    <div>
      <p class="loading-title">${esc(title)}</p>
      <p class="loading-step" data-loading-step>${esc(steps[0])}</p>
    </div>
    <div class="loading-bar" aria-hidden="true"><span></span></div>
  </div>`;
}

function startLoadingSteps(steps) {
  stopLoadingSteps();
  let index = 0;
  state.loadingTimer = setInterval(() => {
    const target = $('[data-loading-step]');
    if (!target) return;
    index = (index + 1) % steps.length;
    target.textContent = steps[index];
  }, 1500);
}

function stopLoadingSteps() {
  if (state.loadingTimer) {
    clearInterval(state.loadingTimer);
    state.loadingTimer = null;
  }
}

/* ---------------- 匹配分析 ---------------- */

async function runAnalysis() {
  if (state.busy) return;
  const inputs = readInputs();
  if (!inputs) return;

  setBusy(true);
  stopLoadingSteps();
  els.analyzeEmpty.hidden = true;
  els.analyzeResult.hidden = false;
  els.analyzeResult.innerHTML = loadingHtml('正在做匹配分析', [
    '正在拆解岗位要求……',
    '正在逐条比对简历证据……',
    '正在生成修改建议……',
  ]);
  startLoadingSteps(['正在拆解岗位要求……', '正在逐条比对简历证据……', '正在生成修改建议……']);

  try {
    const data = await api('/api/analyze', inputs);
    state.analysis = data;
    state.analysisInputs = inputs;
    updateMode(data.meta);
    renderAnalysis(data);
    toast(`分析完成 · ${data.meta.mode === 'llm' ? '大模型' : '离线引擎'}`);
    if (window.innerWidth <= 1100) {
      els.analyzeResult.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  } catch (error) {
    els.analyzeResult.hidden = true;
    els.analyzeResult.innerHTML = '';
    els.analyzeEmpty.hidden = false;
    toast(error.message || '分析失败，请稍后重试', true);
  } finally {
    stopLoadingSteps();
    setBusy(false);
  }
}

function scoreRing(score) {
  const value = clampScore(score);
  const circumference = 2 * Math.PI * 52;
  const filled = (value / 100) * circumference;
  return `<div class="score-ring" role="img" aria-label="得分 ${value}，满分 100">
    <svg viewBox="0 0 120 120" aria-hidden="true">
      <circle class="ring-bg" cx="60" cy="60" r="52"></circle>
      <circle class="ring-fg" cx="60" cy="60" r="52" stroke-dasharray="${filled.toFixed(1)} ${circumference.toFixed(1)}"></circle>
    </svg>
    <div class="score-num"><strong>${value}</strong><span>/ 100</span></div>
  </div>`;
}

function levelClass(level) {
  if (level === '中匹配' || level === '基本合格') return 'is-mid';
  if (level === '低匹配' || level === '需要重点提升') return 'is-low';
  return '';
}

function metaLine(meta) {
  if (!meta) return '';
  const mode = meta.mode === 'llm' ? `大模型 · ${esc(meta.model || '')}` : '离线规则引擎';
  const latency = formatLatency(meta.latencyMs);
  const showReason = meta.fallbackReason && !/未配置 API Key/.test(meta.fallbackReason);
  const fallback = showReason
    ? `<span class="fallback" title="${esc(meta.fallbackReason)}">${esc(meta.fallbackReason)}</span>`
    : '';
  return `<div class="meta-line"><span>${mode}</span>${latency ? `<span>${latency}</span>` : ''}${fallback}</div>`;
}

function dimRows(dimensions, { weighted = false } = {}) {
  if (!Array.isArray(dimensions) || !dimensions.length) return '';
  return dimensions
    .map((dim) => {
      const value = clampScore(dim.score);
      const weight = weighted && dim.weight ? `权重 ${Math.round(dim.weight * 100)}%` : '';
      return `<div class="dim-row">
        <div class="dim-top">
          <span class="dim-name">${esc(dim.name)}</span>
          ${weight ? `<span class="dim-weight">${weight}</span>` : ''}
          <span class="dim-score">${value}</span>
        </div>
        <div class="dim-track" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${value}" aria-label="${esc(dim.name)} ${value} 分">
          <span class="dim-fill" style="width:${value}%"></span>
        </div>
        ${dim.comment ? `<p class="dim-comment">${esc(dim.comment)}</p>` : ''}
      </div>`;
    })
    .join('');
}

function printHead(label) {
  const date = new Date().toLocaleDateString('zh-CN');
  return `<div class="print-only print-head">
    <span class="print-brand">OfferLens 职镜</span>
    <span>${esc(label)}</span>
    <span class="print-date">${esc(date)}</span>
  </div>`;
}

function renderAnalysis(data) {
  const headline = {
    高匹配: '这份简历已经值得一次面试',
    中匹配: '有基础，但还差几处关键证据',
    低匹配: '先补齐硬性要求，再投更稳',
  }[data.level] || '先看清差距，再改简历';

  const sections = [
    printHead('简历匹配分析'),
    `<div class="score-hero">
      ${scoreRing(data.overall)}
      <div class="score-info">
        <span class="level-tag ${levelClass(data.level)}">${esc(data.level)}</span>
        <h2>${esc(headline)}</h2>
        <p>${esc(data.summary)}</p>
        ${metaLine(data.meta)}
      </div>
    </div>`,
    `<section class="section">
      <div class="section-head">
        <h3>五维匹配度</h3>
        <p>技能 30% · 经验 25% · 成果 20% · 项目 15% · 表达 10%</p>
      </div>
      <div class="dim-list">${dimRows(data.dimensions, { weighted: true })}</div>
    </section>`,
    keywordSection(data),
    rewriteSection(data),
    riskSection(data),
    actionSection(data),
    `<div class="export-bar no-print">
      <button class="btn btn-ghost" data-export="copy" type="button">复制 Markdown</button>
      <button class="btn btn-ghost" data-export="download" type="button">下载 .md</button>
      <button class="btn btn-ghost" data-export="print" type="button">打印 / PDF</button>
      <span class="spacer"></span>
      <button class="btn btn-primary" data-go-interview="1" type="button">用这份简历模拟面试 →</button>
    </div>`,
  ];

  els.analyzeResult.innerHTML = sections.filter(Boolean).join('');
}

function keywordSection(data) {
  const matched = Array.isArray(data.matchedKeywords) ? data.matchedKeywords : [];
  const missing = Array.isArray(data.missingKeywords) ? data.missingKeywords : [];
  if (!matched.length && !missing.length) return '';

  const matchedHtml = matched.length
    ? `<div class="chips">${matched.map((item) => `<span class="chip chip-match">${esc(item)}</span>`).join('')}</div>`
    : '<p class="dim-comment">没有识别到明确的命中关键词。</p>';

  const missingHtml = missing.length
    ? `<div class="chips">${missing
        .map(
          (item) =>
            `<span class="chip chip-missing">${esc(item.keyword)}<span class="importance ${
              item.importance === '低' ? 'is-low' : ''
            }">${esc(item.importance)}</span></span>`,
        )
        .join('')}</div>`
    : '<p class="dim-comment">岗位关键词已基本覆盖。</p>';

  const suggestions = missing.filter((item) => item.suggestion).slice(0, 8);
  const suggestionHtml = suggestions.length
    ? `<div class="missing-suggestion">${suggestions
        .map(
          (item) =>
            `<div class="missing-item"><strong>${esc(item.keyword)}</strong><span>${esc(item.suggestion)}</span></div>`,
        )
        .join('')}</div>`
    : '';

  return `<section class="section">
    <div class="section-head"><h3>关键词对齐</h3><p>JD 要求与简历证据的逐词比对</p></div>
    <div class="chip-group">
      <div class="chip-label">已命中</div>
      ${matchedHtml}
    </div>
    <div class="chip-group">
      <div class="chip-label is-missing">待补齐</div>
      ${missingHtml}
    </div>
    ${suggestionHtml}
  </section>`;
}

function rewriteSection(data) {
  const rewrites = Array.isArray(data.rewrites) ? data.rewrites : [];
  if (!rewrites.length) return '';
  return `<section class="section">
    <div class="section-head"><h3>逐条修改建议</h3><p>${rewrites.length} 处可直接落笔的改动</p></div>
    <div class="rewrite-list">${rewrites
      .map(
        (item) => `<article class="rewrite-card">
          <div class="rewrite-head">
            <span class="priority priority-${esc(String(item.priority || 'P1').toLowerCase())}">${esc(item.priority || 'P1')}</span>
            <span class="rewrite-reason">${esc(item.reason)}</span>
            <button class="copy-btn" type="button">复制改写</button>
          </div>
          <div class="rewrite-body">
            <div class="rewrite-cell rewrite-original">
              <span class="tag">原文</span>
              <p class="rewrite-text">${esc(item.original)}</p>
            </div>
            <div class="rewrite-cell rewrite-improved">
              <span class="tag">建议</span>
              <p class="rewrite-text">${esc(item.improved)}</p>
            </div>
          </div>
        </article>`,
      )
      .join('')}</div>
  </section>`;
}

function riskSection(data) {
  const risks = Array.isArray(data.risks) ? data.risks : [];
  if (!risks.length) return '';
  return `<section class="section">
    <div class="section-head"><h3>面试官会追问什么</h3><p>提前准备，比临场反应更可靠</p></div>
    <div class="risk-list">${risks
      .map(
        (item) => `<div class="risk-card">
          <p class="risk-claim">${esc(item.claim)}</p>
          <p class="risk-why">${esc(item.why)}</p>
          <p class="risk-question">${esc(item.question)}</p>
        </div>`,
      )
      .join('')}</div>
  </section>`;
}

function actionSection(data) {
  const actions = Array.isArray(data.actions) ? data.actions : [];
  if (!actions.length) return '';
  return `<section class="section">
    <div class="section-head"><h3>行动清单</h3><p>按顺序执行，先解决影响最大的问题</p></div>
    <ol class="action-list">${actions.map((item) => `<li>${esc(item)}</li>`).join('')}</ol>
  </section>`;
}

function handleAnalysisClick(event) {
  const copyBtn = event.target.closest('.copy-btn');
  if (copyBtn) {
    const text = copyBtn.closest('.rewrite-card')?.querySelector('.rewrite-improved .rewrite-text')?.textContent;
    if (text) copyText(text.trim());
    return;
  }

  if (event.target.closest('[data-go-interview]')) {
    switchTab('interview');
    toast('材料已带入，点击「开始模拟面试」');
    document.querySelector('.workspace')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }

  const exportBtn = event.target.closest('[data-export]');
  if (!exportBtn || !state.analysis) return;
  const action = exportBtn.dataset.export;
  if (action === 'copy') copyText(analysisMarkdown(state.analysis));
  else if (action === 'download') downloadMarkdown(analysisMarkdown(state.analysis), `OfferLens-匹配分析-${dateStamp()}.md`);
  else if (action === 'print') window.print();
}

/* ---------------- 模拟面试 ---------------- */

async function startInterview() {
  if (state.busy) return;
  const inputs = readInputs();
  if (!inputs) return;

  setBusy(true);
  stopLoadingSteps();
  state.interview = null;
  state.report = null;
  updatePrimaryLabel();
  els.interviewReport.hidden = true;
  els.interviewEmpty.hidden = true;
  els.interviewSession.hidden = false;
  els.questionStrip.innerHTML = '';
  els.composer.hidden = true;
  els.reportActions.hidden = true;
  els.progressText.textContent = '正在出题……';
  els.progressFill.style.width = '8%';
  els.chatLog.innerHTML = loadingHtml('正在准备这场面试', [
    '正在读岗位要求……',
    '正在从简历里找切入点……',
    '正在设计追问链条……',
  ]);
  startLoadingSteps(['正在读岗位要求……', '正在从简历里找切入点……', '正在设计追问链条……']);

  try {
    const data = await api('/api/interview/questions', {
      ...inputs,
      stage: els.stageSelect.value,
      count: Number(els.countSelect.value) || 6,
      difficulty: els.difficultySelect.value,
    });
    updateMode(data.meta);
    stopLoadingSteps();
    state.interview = {
      questions: data.questions,
      index: 0,
      pending: null,
      transcript: [],
      done: false,
      meta: data.meta,
      inputs,
    };
    renderInterviewSession();
    toast(`已生成 ${data.questions.length} 道题`);
  } catch (error) {
    stopLoadingSteps();
    state.interview = null;
    els.interviewSession.hidden = true;
    els.interviewEmpty.hidden = false;
    toast(error.message || '出题失败，请稍后重试', true);
  } finally {
    setBusy(false);
  }
}

function renderInterviewSession() {
  const session = state.interview;
  if (!session) return;
  stopLoadingSteps();
  els.interviewEmpty.hidden = true;
  els.interviewReport.hidden = true;
  els.interviewSession.hidden = false;
  els.chatLog.innerHTML = '';
  els.composer.hidden = false;
  els.reportActions.hidden = true;
  els.followupBanner.hidden = true;
  els.answerInput.value = '';
  els.answerInput.disabled = false;
  els.submitAnswerBtn.disabled = false;
  updatePrimaryLabel();
  updateInterviewChrome();
  updateComposerHint();
  appendQuestion(session.questions[0], false);
}

function updateInterviewChrome() {
  const session = state.interview;
  if (!session) return;
  const total = session.questions.length;
  els.questionStrip.innerHTML = session.questions
    .map((question, index) => {
      const classes = ['question-chip'];
      if (session.done || index < session.index) classes.push('is-done');
      if (!session.done && index === session.index) classes.push('is-current');
      return `<span class="${classes.join(' ')}" title="${esc(question.type)}">Q${index + 1}</span>`;
    })
    .join('');

  if (session.done) {
    els.progressText.textContent = `已完成 ${total} 题`;
    els.progressFill.style.width = '100%';
  } else {
    els.progressText.textContent = `题目 ${session.index + 1} / ${total}`;
    els.progressFill.style.width = `${((session.index + 1) / total) * 100}%`;
  }
}

function appendQuestion(question, isFollowup) {
  disableFeedbackActions();
  const meta = isFollowup
    ? `<span class="type-tag is-followup">追问</span><span class="intent">针对上一题的最大漏洞</span>`
    : `<span class="type-tag">${esc(question.type)}</span>${
        question.intent ? `<span class="intent">${esc(question.intent)}</span>` : ''
      }${question.difficulty ? `<span class="difficulty">难度 ${Number(question.difficulty)}/3</span>` : ''}`;
  const html = `<div class="bubble bubble-interviewer">
    <div class="bubble-meta">${meta}</div>
    <p class="bubble-question">${esc(question.question)}</p>
  </div>`;
  els.chatLog.insertAdjacentHTML('beforeend', html);
  scrollChat();
  setTimeout(() => els.answerInput.focus(), 80);
}

function appendFollowupBubble(text) {
  const html = `<div class="bubble bubble-interviewer">
    <div class="bubble-meta">
      <span class="type-tag is-followup">追问</span>
      <span class="intent">针对上一题的最大漏洞</span>
    </div>
    <p class="bubble-question">${esc(text)}</p>
  </div>`;
  els.chatLog.insertAdjacentHTML('beforeend', html);
  scrollChat();
}

function appendUserBubble(text) {
  const html = `<div class="bubble bubble-user">
    <div class="bubble-meta"><span class="type-tag">我的回答</span></div>
    <p class="bubble-user-text">${esc(text)}</p>
  </div>`;
  els.chatLog.insertAdjacentHTML('beforeend', html);
  scrollChat();
}

function appendTyping() {
  const id = `typing-${Date.now()}`;
  const html = `<div class="bubble bubble-interviewer typing-bubble" id="${id}">
    <span class="typing-dot"></span><span class="typing-dot"></span><span class="typing-dot"></span>
    <span>面试官正在评估……</span>
  </div>`;
  els.chatLog.insertAdjacentHTML('beforeend', html);
  scrollChat();
  return id;
}

function removeTyping(id) {
  const element = document.getElementById(id);
  if (element) element.remove();
}

function disableFeedbackActions() {
  $$('.feedback-actions button', els.chatLog).forEach((button) => {
    button.disabled = true;
  });
}

function appendFeedback(turn, { hasFollowUp }) {
  const session = state.interview;
  const feedback = turn.feedback;
  const isLast = session.index >= session.questions.length - 1;
  const actionLabel = isLast ? '结束面试' : '下一题';
  const skipLabel = isLast ? '跳过追问，结束面试' : '跳过追问，下一题';

  disableFeedbackActions();

  const dimKeys = [
    ['结构化表达', 'star'],
    ['岗位相关性', 'relevance'],
    ['回答深度', 'depth'],
    ['表达清晰度', 'clarity'],
  ];
  const dims = dimKeys
    .map(([label, key]) => {
      const value = clampScore(feedback.dimensions?.[key]);
      return `<div class="mini-dim">
        <div class="mini-top"><span>${label}</span><strong>${value}</strong></div>
        <div class="mini-track" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${value}" aria-label="${label} ${value} 分">
          <span class="mini-fill" style="width:${value}%"></span>
        </div>
      </div>`;
    })
    .join('');

  const strengths = (feedback.strengths || []).map((item) => `<li>${esc(item)}</li>`).join('');
  const gaps = (feedback.gaps || []).map((item) => `<li>${esc(item)}</li>`).join('');

  const actions = hasFollowUp
    ? `<button class="btn btn-primary btn-sm" type="button" data-action="focus-followup">回答追问</button>
       <button class="btn btn-ghost btn-sm" type="button" data-action="advance">${skipLabel}</button>`
    : `<button class="btn btn-primary btn-sm" type="button" data-action="advance">${actionLabel}</button>`;

  const html = `<div class="feedback-card">
    <div class="feedback-head">
      <span class="score-pill">${clampScore(feedback.score)}<small>分</small></span>
      <span class="verdict">${esc(feedback.verdict)}</span>
      <span class="meta-note">${feedback.meta?.mode === 'llm' ? '大模型点评' : '离线点评'}</span>
    </div>
    <div class="mini-dims">${dims}</div>
    <div class="feedback-cols">
      <div class="feedback-col">
        <h4>做得好的</h4>
        <ul class="feedback-list">${strengths || '<li>回答完整，具备继续追问的基础。</li>'}</ul>
      </div>
      <div class="feedback-col is-gap">
        <h4>需要补的</h4>
        <ul class="feedback-list">${gaps || '<li>暂未发现明显问题。</li>'}</ul>
      </div>
    </div>
    ${
      feedback.improvedAnswer
        ? `<details class="improved"><summary>查看示范回答</summary><div class="improved-body">${esc(feedback.improvedAnswer)}</div></details>`
        : ''
    }
    ${feedback.tip ? `<p class="tip-line">${esc(feedback.tip)}</p>` : ''}
    <div class="feedback-actions">${actions}</div>
  </div>`;

  els.chatLog.insertAdjacentHTML('beforeend', html);
  scrollChat();
}

async function submitAnswer() {
  const session = state.interview;
  if (!session || state.busy) return;
  const answer = els.answerInput.value.trim();
  if (answer.length < 5) {
    toast('回答太短了，至少写 5 个字', true);
    els.answerInput.focus();
    return;
  }

  const isFollowup = Boolean(session.pending);
  const question = isFollowup ? session.pending : session.questions[session.index]?.question;
  if (!question) return;

  const inputs = session.inputs;
  if (!inputs) {
    toast('面试材料已丢失，请重新开始', true);
    return;
  }

  const history = session.transcript.map((turn) => ({
    question: turn.question,
    answer: turn.answer,
    feedback: turn.feedback,
  }));

  setBusy(true);
  els.answerInput.value = '';
  appendUserBubble(answer);
  const typingId = appendTyping();

  try {
    const data = await api('/api/interview/turn', {
      ...inputs,
      question,
      answer,
      history,
    });
    updateMode(data.meta);
    removeTyping(typingId);

    const turn = { question, answer, feedback: data, type: isFollowup ? 'followup' : 'main' };
    session.transcript.push(turn);

    if (isFollowup) {
      session.pending = null;
      els.followupBanner.hidden = true;
    }

    const hasFollowUp = !isFollowup && Boolean(data.followUp);
    if (hasFollowUp) {
      session.pending = data.followUp;
      els.followupBanner.hidden = false;
    } else {
      session.pending = null;
      els.followupBanner.hidden = true;
    }

    appendFeedback(turn, { hasFollowUp });

    if (hasFollowUp) {
      appendFollowupBubble(data.followUp);
      els.followupBanner.hidden = false;
    }

    updateComposerHint();
    els.answerInput.focus();
  } catch (error) {
    removeTyping(typingId);
    els.answerInput.value = answer;
    toast(error.message || '点评失败，请稍后重试', true);
  } finally {
    setBusy(false);
    els.answerInput.focus();
  }
}

function updateComposerHint() {
  const session = state.interview;
  const pending = Boolean(session?.pending);
  els.followupBanner.hidden = !pending;
  els.answerInput.placeholder = pending
    ? '继续回答面试官的追问……'
    : '输入你的回答……建议用 STAR 结构，尽量给出具体动作和结果';
  els.composerHint.textContent = pending ? '正在追问 · Ctrl + Enter 提交' : 'Ctrl + Enter 提交';
}

function handleChatClick(event) {
  const button = event.target.closest('[data-action]');
  if (!button || button.disabled) return;
  const action = button.dataset.action;
  if (action === 'advance') advanceInterview();
  else if (action === 'focus-followup') {
    els.answerInput.focus();
    els.answerInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

function skipFollowup() {
  if (!state.interview?.pending) return;
  state.interview.pending = null;
  els.followupBanner.hidden = true;
  advanceInterview();
}

function advanceInterview() {
  const session = state.interview;
  if (!session || state.busy) return;
  disableFeedbackActions();
  session.pending = null;
  els.followupBanner.hidden = true;
  els.answerInput.value = '';
  session.index += 1;

  if (session.index >= session.questions.length) {
    finishInterviewFlow();
    return;
  }

  updateInterviewChrome();
  updateComposerHint();
  appendQuestion(session.questions[session.index], false);
}

function finishInterviewFlow() {
  const session = state.interview;
  if (!session) return;
  session.done = true;
  session.pending = null;
  updateInterviewChrome();
  els.chatLog.querySelectorAll('.feedback-actions button').forEach((button) => {
    button.disabled = true;
  });
  els.composer.hidden = true;
  els.followupBanner.hidden = true;
  els.reportActions.hidden = false;
  updatePrimaryLabel();
  els.reportBtn.focus();
  els.reportActions.scrollIntoView({ behavior: 'smooth', block: 'center' });
  toast('所有题目已完成，可以生成报告了');
}

async function generateReport() {
  const session = state.interview;
  if (!session) return;
  if (!session.transcript.length) {
    toast('先回答至少一道题，再生成报告', true);
    return;
  }
  if (state.busy) return;

  const inputs = session.inputs;
  if (!inputs) {
    toast('面试材料已丢失，请重新开始', true);
    return;
  }

  setBusy(true);
  stopLoadingSteps();
  els.interviewSession.hidden = true;
  els.interviewReport.hidden = false;
  els.interviewReport.innerHTML = loadingHtml('正在生成面试报告', [
    '正在汇总每题表现……',
    '正在定位最关键的短板……',
    '正在生成训练计划……',
  ]);
  startLoadingSteps(['正在汇总每题表现……', '正在定位最关键的短板……', '正在生成训练计划……']);

  try {
    const data = await api('/api/interview/report', {
      ...inputs,
      transcript: session.transcript.map((turn) => ({
        question: turn.question,
        answer: turn.answer,
        feedback: turn.feedback,
      })),
    });
    updateMode(data.meta);
    state.report = data;
    stopLoadingSteps();
    renderReport(data);
    toast('面试报告已生成');
    els.interviewReport.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    stopLoadingSteps();
    els.interviewReport.hidden = true;
    els.interviewSession.hidden = false;
    toast(error.message || '报告生成失败，请稍后重试', true);
  } finally {
    setBusy(false);
  }
}

function renderReport(data) {
  updatePrimaryLabel();
  const headline = {
    表现优秀: '这场面试，已经有可以拿出去讲的回答了',
    基本合格: '方向对了，接下来补细节和确定性',
    需要重点提升: '先把最短的那块木板补上',
  }[data.level] || '每场模拟，都是下一次面试的底稿';

  const highlights = (data.highlights || []).map((item) => `<li>${esc(item)}</li>`).join('');
  const risks = (data.risks || []).map((item) => `<li>${esc(item)}</li>`).join('');
  const reviews = (data.answerReviews || [])
    .map(
      (item) => `<div class="review-item">
        <span class="review-score">${clampScore(item.score)}</span>
        <div class="review-body">
          <strong>${esc(item.question)}</strong>
          <p>${esc(item.summary)}</p>
        </div>
      </div>`,
    )
    .join('');
  const followups = (data.likelyFollowups || []).map((item) => `<li>${esc(item)}</li>`).join('');
  const nextSteps = (data.nextSteps || []).map((item) => `<li>${esc(item)}</li>`).join('');

  els.interviewReport.innerHTML = `
    ${printHead('模拟面试报告')}
    <div class="report-hero">
      ${scoreRing(data.overallScore)}
      <div class="score-info">
        <span class="level-tag ${levelClass(data.level)}">${esc(data.level)}</span>
        <h2>${esc(headline)}</h2>
        <p>${esc(data.summary)}</p>
        ${metaLine(data.meta)}
      </div>
    </div>

    <section class="section">
      <div class="section-head"><h3>四维表现</h3><p>基于 ${data.answerReviews?.length || 0} 个回答</p></div>
      <div class="dim-list">${dimRows(data.dimensions)}</div>
    </section>

    <div class="report-grid">
      <div class="report-card">
        <h3>做得好的</h3>
        <ul>${highlights || '<li>暂无数据</li>'}</ul>
      </div>
      <div class="report-card is-risk">
        <h3>需要补的</h3>
        <ul>${risks || '<li>暂无数据</li>'}</ul>
      </div>
    </div>

    <section class="section">
      <div class="section-head"><h3>逐题回顾</h3><p>分数不足 70 的回答优先重写</p></div>
      <div class="review-list">${reviews || '<p class="dim-comment">暂无记录</p>'}</div>
    </section>

    <section class="section">
      <div class="section-head"><h3>高概率追问</h3><p>真实面试里，面试官还会这样问</p></div>
      <ul class="feedback-list">${followups || '<li>暂无数据</li>'}</ul>
    </section>

    <section class="section">
      <div class="section-head"><h3>下一步训练计划</h3><p>7 天内可以完成</p></div>
      <ol class="action-list">${nextSteps || '<li>再完整跑一场模拟面试，对比分数变化。</li>'}</ol>
    </section>

    <div class="export-bar no-print">
      <button class="btn btn-ghost" data-report-export="copy" type="button">复制报告</button>
      <button class="btn btn-ghost" data-report-export="download" type="button">下载 .md</button>
      <button class="btn btn-ghost" data-report-export="print" type="button">打印 / PDF</button>
      <span class="spacer"></span>
      <button class="btn btn-ghost" data-report-action="back" type="button">查看面试记录</button>
      <button class="btn btn-primary" data-report-action="restart" type="button">重新开始</button>
    </div>`;
}

function handleReportClick(event) {
  const exportBtn = event.target.closest('[data-report-export]');
  if (exportBtn && state.report) {
    const action = exportBtn.dataset.reportExport;
    if (action === 'copy') copyText(reportMarkdown(state.report));
    else if (action === 'download') downloadMarkdown(reportMarkdown(state.report), `OfferLens-面试报告-${dateStamp()}.md`);
    else if (action === 'print') window.print();
    return;
  }

  const actionBtn = event.target.closest('[data-report-action]');
  if (!actionBtn) return;
  if (actionBtn.dataset.reportAction === 'back') {
    els.interviewReport.hidden = true;
    els.interviewSession.hidden = false;
    toast('已回到面试记录');
  } else if (actionBtn.dataset.reportAction === 'restart') {
    restartInterview();
  }
}

function restartInterview() {
  state.interview = null;
  state.report = null;
  stopLoadingSteps();
  els.interviewReport.hidden = true;
  els.interviewReport.innerHTML = '';
  els.interviewSession.hidden = true;
  els.interviewEmpty.hidden = false;
  els.chatLog.innerHTML = '';
  els.answerInput.value = '';
  els.composer.hidden = false;
  els.reportActions.hidden = true;
  els.followupBanner.hidden = true;
  updatePrimaryLabel();
  toast('已重置，可以重新开始');
  els.interviewEmpty.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ---------------- 设置 ---------------- */

function openSettings() {
  els.baseUrlInput.value = state.settings.baseUrl;
  els.modelInput.value = state.settings.model;
  els.apiKeyInput.value = state.settings.key;
  els.testResult.textContent = '';
  els.testResult.className = 'test-result';
  els.settingsModal.hidden = false;
  setTimeout(() => els.apiKeyInput.focus(), 50);
}

function closeSettings() {
  els.settingsModal.hidden = true;
}

function settingsFromForm() {
  return {
    baseUrl: els.baseUrlInput.value.trim() || DEFAULT_SETTINGS.baseUrl,
    model: els.modelInput.value.trim() || DEFAULT_SETTINGS.model,
    key: els.apiKeyInput.value.trim(),
  };
}

function saveSettingsFromForm() {
  const config = settingsFromForm();
  if (config.key && !/^https?:\/\//i.test(config.baseUrl)) {
    toast('Base URL 需要以 http:// 或 https:// 开头', true);
    els.baseUrlInput.focus();
    return;
  }
  state.settings = config;
  saveSettings();
  refreshModeBadge();
  closeSettings();
  toast(config.key ? '配置已保存，将使用大模型' : '配置已保存，当前使用离线引擎');
}

function clearKey() {
  els.apiKeyInput.value = '';
  state.settings.key = '';
  saveSettings();
  refreshModeBadge();
  els.testResult.textContent = '已清除 API Key';
  els.testResult.className = 'test-result is-ok';
  toast('已清除 API Key，使用离线引擎');
}

async function testConnection() {
  const config = settingsFromForm();
  if (!config.key) {
    els.testResult.textContent = '请先填写 API Key';
    els.testResult.className = 'test-result is-error';
    return;
  }
  els.testResult.textContent = '正在连接……';
  els.testResult.className = 'test-result';
  els.testBtn.disabled = true;
  try {
    const data = await api('/api/config/test', {}, config);
    els.testResult.textContent = `连接成功 · ${data.model || config.model} · ${data.latencyMs}ms`;
    els.testResult.className = 'test-result is-ok';
  } catch (error) {
    els.testResult.textContent = error.message || '连接失败';
    els.testResult.className = 'test-result is-error';
  } finally {
    els.testBtn.disabled = false;
  }
}

/* ---------------- 示例 ---------------- */

async function loadSamples() {
  try {
    const response = await fetch('/samples.json');
    if (!response.ok) return;
    const data = await response.json();
    if (Array.isArray(data)) state.samples = data;
  } catch {
    // 示例不可用不影响主流程
  }
}

function fillNextSample() {
  if (!state.samples.length) {
    toast('示例数据加载中，请稍后重试', true);
    return;
  }
  const sample = state.samples[state.sampleIndex % state.samples.length];
  state.sampleIndex += 1;
  els.jdInput.value = sample.jd || '';
  els.resumeInput.value = sample.resume || '';
  els.roleInput.value = sample.role || '';
  els.jdInput.scrollTop = 0;
  els.resumeInput.scrollTop = 0;
  updateCounts();
  scheduleDraftSave();
  toast(sample.hint || `已填入示例：${sample.label}`);
}

/* ---------------- Markdown 导出 ---------------- */

function mdCell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function modeLabel(meta) {
  if (!meta) return '未知';
  return meta.mode === 'llm' ? `大模型（${meta.model}）` : `离线规则引擎${meta.fallbackReason ? `（${meta.fallbackReason}）` : ''}`;
}

function analysisMarkdown(data) {
  const lines = [];
  lines.push('# OfferLens 匹配分析');
  lines.push('');
  lines.push(`- **匹配度**：${data.overall} / 100（${data.level}）`);
  const role = state.analysisInputs?.role || els.roleInput.value.trim();
  if (role) lines.push(`- **目标岗位**：${role}`);
  lines.push(`- **生成方式**：${modeLabel(data.meta)}`);
  lines.push('');
  lines.push(`> ${data.summary}`);
  lines.push('');
  lines.push('## 五维评分');
  lines.push('');
  lines.push('| 维度 | 得分 | 权重 | 说明 |');
  lines.push('| --- | --- | --- | --- |');
  for (const dim of data.dimensions || []) {
    lines.push(`| ${mdCell(dim.name)} | ${dim.score} | ${Math.round((dim.weight || 0) * 100)}% | ${mdCell(dim.comment)} |`);
  }
  lines.push('');
  lines.push('## 关键词');
  lines.push('');
  lines.push(`**已命中**：${(data.matchedKeywords || []).join('、') || '无'}`);
  lines.push('');
  lines.push('**待补齐**：');
  if ((data.missingKeywords || []).length) {
    for (const item of data.missingKeywords) {
      lines.push(`- ${item.keyword}（${item.importance}）：${item.suggestion || ''}`);
    }
  } else {
    lines.push('- 无');
  }
  lines.push('');

  if ((data.rewrites || []).length) {
    lines.push('## 修改建议');
    lines.push('');
    for (const item of data.rewrites) {
      lines.push(`### ${item.priority} · ${item.reason}`);
      lines.push('');
      lines.push(`- 原文：${item.original}`);
      lines.push(`- 建议：${item.improved}`);
      lines.push('');
    }
  }

  if ((data.risks || []).length) {
    lines.push('## 面试风险点');
    lines.push('');
    for (const item of data.risks) {
      lines.push(`### ${item.claim}`);
      lines.push(`- 风险：${item.why}`);
      lines.push(`- 可能追问：${item.question}`);
      lines.push('');
    }
  }

  if ((data.actions || []).length) {
    lines.push('## 行动清单');
    lines.push('');
    data.actions.forEach((item, index) => lines.push(`${index + 1}. ${item}`));
    lines.push('');
  }

  lines.push('---');
  lines.push('由 OfferLens 职镜生成');
  return lines.join('\n');
}

function reportMarkdown(data) {
  const lines = [];
  lines.push('# OfferLens 模拟面试报告');
  lines.push('');
  lines.push(`- **总分**：${data.overallScore} / 100（${data.level}）`);
  if (els.roleInput.value.trim()) lines.push(`- **目标岗位**：${els.roleInput.value.trim()}`);
  lines.push(`- **生成方式**：${modeLabel(data.meta)}`);
  lines.push('');
  lines.push(`> ${data.summary}`);
  lines.push('');
  lines.push('## 四维表现');
  lines.push('');
  lines.push('| 维度 | 得分 | 说明 |');
  lines.push('| --- | --- | --- |');
  for (const dim of data.dimensions || []) {
    lines.push(`| ${mdCell(dim.name)} | ${dim.score} | ${mdCell(dim.comment)} |`);
  }
  lines.push('');
  lines.push('## 做得好的');
  lines.push('');
  (data.highlights || []).forEach((item) => lines.push(`- ${item}`));
  lines.push('');
  lines.push('## 需要补的');
  lines.push('');
  (data.risks || []).forEach((item) => lines.push(`- ${item}`));
  lines.push('');
  lines.push('## 逐题回顾');
  lines.push('');
  for (const item of data.answerReviews || []) {
    lines.push(`1. **${item.score} 分** · ${item.question}`);
    lines.push(`   - ${item.summary}`);
  }
  lines.push('');
  lines.push('## 高概率追问');
  lines.push('');
  (data.likelyFollowups || []).forEach((item) => lines.push(`- ${item}`));
  lines.push('');
  lines.push('## 下一步训练计划');
  lines.push('');
  (data.nextSteps || []).forEach((item, index) => lines.push(`${index + 1}. ${item}`));
  lines.push('');
  lines.push('---');
  lines.push('由 OfferLens 职镜生成');
  return lines.join('\n');
}
