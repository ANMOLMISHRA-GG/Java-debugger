import { EXAMPLES } from './examples.js';
import { LESSONS } from './lessons.js';

const STORAGE_KEY = 'philosopher_completed_lessons_v1';
const ZOOM_STORAGE_KEY = 'philosopher_panel_zoom_v1';
const DEFAULT_PANEL_ZOOM = { code: 1, stage: 1, console: 1, stack: 1, variables: 1 };

function loadPanelZoom() {
  try {
    const raw = globalThis.localStorage?.getItem(ZOOM_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PANEL_ZOOM };
    const parsed = JSON.parse(raw);
    const out = { ...DEFAULT_PANEL_ZOOM };
    for (const k of Object.keys(DEFAULT_PANEL_ZOOM)) {
      const v = Number(parsed[k]);
      if (Number.isFinite(v) && v >= 0.7 && v <= 1.6) out[k] = v;
    }
    return out;
  } catch {
    return { ...DEFAULT_PANEL_ZOOM };
  }
}

function savePanelZoom(zoomObj) {
  try {
    globalThis.localStorage?.setItem(ZOOM_STORAGE_KEY, JSON.stringify(zoomObj));
  } catch {
    // Ignore storage errors
  }
}

function loadCompletedLessons() {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

function saveCompletedLessons(set) {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify([...set]));
  } catch {
    // Ignore storage errors
  }
}

const state = {
  workspaceMode: 'sandbox', // 'sandbox' | 'lessons'
  activeLessonId: LESSONS[0]?.id || '',
  completedLessons: loadCompletedLessons(),
  lessonCollapsed: false,
  files: [],
  activeFile: 'Main.java',
  theme: 'light',
  viewMode: 'edit', // 'edit' | 'debug'
  activeStageTab: 'viz', // 'viz' | 'memory' | 'stack' | 'explain'
  lastHasBinarySearch: false,
  breakpoints: new Map(), // file -> Set<line>
  trace: null,
  stepIdx: 0,
  lastRenderedStepIdx: -1,
  inspectedFrameIdx: null,
  prevRefKeys: new Set(),
  allocOrigins: { heap: new Map(), string: new Map() },
  isPlaying: false,
  playTimer: null,
  playSpeedMs: 750,
  arrowSyncTimer: null,
  isScrubbing: false,
  debugCodeCache: { file: null, content: null, bpKey: null, rows: [] },
  traceCache: new Map(),
  panelZoom: loadPanelZoom(),
};

const NONDETERMINISTIC_RE = /\b(?:Random|SecureRandom|ThreadLocalRandom|SplittableRandom|UUID|Math\.random|nanoTime|currentTimeMillis|LocalDate|LocalTime|LocalDateTime|Instant|Clock|ZonedDateTime)\b/;

const els = {
  brandBtn: document.getElementById('brand-btn'),
  modeSandbox: document.getElementById('mode-sandbox'),
  modeLessons: document.getElementById('mode-lessons'),
  lessonsProgressPill: document.getElementById('lessons-progress-pill'),
  exampleSelect: document.getElementById('example-select'),
  lessonSelect: document.getElementById('lesson-select'),
  searchModal: document.getElementById('search-modal'),
  searchModalInput: document.getElementById('search-modal-input'),
  searchModalClose: document.getElementById('search-modal-close'),
  searchResults: document.getElementById('search-results'),
  guideBtn: document.getElementById('guide-btn'),
  guideModal: document.getElementById('guide-modal'),
  guideClose: document.getElementById('guide-close'),
  themeToggle: document.getElementById('theme-toggle'),
  themeIcon: document.getElementById('theme-icon'),
  gradeBtn: document.getElementById('grade-btn'),
  runBtn: document.getElementById('run-btn'),
  runBtnText: document.getElementById('run-btn-text'),
  resetBtn: document.getElementById('reset-btn'),
  statusPill: document.getElementById('status-pill'),
  statusText: document.getElementById('status-text'),

  lessonPanel: document.getElementById('lesson-panel'),
  lessonStatusBadge: document.getElementById('lesson-status-badge'),
  lessonTitle: document.getElementById('lesson-title'),
  lessonBody: document.getElementById('lesson-body'),
  lessonConcept: document.getElementById('lesson-concept'),
  lessonTask: document.getElementById('lesson-task'),
  lessonHint: document.getElementById('lesson-hint'),
  gradeResults: document.getElementById('grade-results'),
  lessonExampleBtn: document.getElementById('lesson-example-btn'),
  lessonStarterBtn: document.getElementById('lesson-starter-btn'),
  lessonHintBtn: document.getElementById('lesson-hint-btn'),
  lessonCollapseBtn: document.getElementById('lesson-collapse-btn'),

  btnFirst: document.getElementById('btn-first'),
  btnBack: document.getElementById('btn-back'),
  btnPlay: document.getElementById('btn-play'),
  btnStagePlay: document.getElementById('btn-stage-play'),
  btnInto: document.getElementById('btn-into'),
  btnBp: document.getElementById('btn-bp'),
  btnLast: document.getElementById('btn-last'),
  speedCycleBtn: document.getElementById('speed-cycle-btn'),
  stepSlider: document.getElementById('step-slider'),
  stepCounter: document.getElementById('step-counter'),
  stageTitle: document.getElementById('stage-title'),
  stageTabs: document.querySelectorAll('.stage-tab'),

  fileTabs: document.getElementById('file-tabs'),
  ioToggleBtn: document.getElementById('io-toggle-btn'),
  ioDrawer: document.getElementById('io-drawer'),
  addFileBtn: document.getElementById('add-file-btn'),
  editToggleBtn: document.getElementById('edit-toggle-btn'),
  errorBanner: document.getElementById('error-banner'),
  editorContainer: document.getElementById('editor-container'),
  editorGutter: document.getElementById('editor-gutter'),
  codeTextarea: document.getElementById('code-textarea'),
  debugCodeView: document.getElementById('debug-code-view'),
  stdinTextarea: document.getElementById('stdin-textarea'),
  maxStepsInput: document.getElementById('max-steps-input'),

  bsearchHero: document.getElementById('bsearch-hero'),
  stackDetailView: document.getElementById('stack-detail-view'),
  explainDetailView: document.getElementById('explain-detail-view'),
  explainBadge: document.getElementById('explain-badge'),
  explainNext: document.getElementById('explain-next'),
  whMoreBtn: document.getElementById('wh-more-btn'),

  storyBanner: document.getElementById('story-banner'),
  storyIcon: document.getElementById('story-icon'),
  storyNext: document.getElementById('story-next'),
  storyActions: document.getElementById('story-actions'),
  returnPillSlot: document.getElementById('return-pill-slot'),

  memoryStage: document.getElementById('memory-stage'),
  memoryZoomWrap: document.getElementById('memory-zoom-wrap'),
  memoryColumns: document.getElementById('memory-columns'),
  rightMemoryCol: document.getElementById('right-memory-col'),
  arrowLayer: document.getElementById('arrow-layer'),
  stackDepthBadge: document.getElementById('stack-depth-badge'),
  stackContainer: document.getElementById('stack-container'),
  metaspaceSection: document.getElementById('metaspace-section'),
  metaspaceCountBadge: document.getElementById('metaspace-count-badge'),
  metaspaceContainer: document.getElementById('metaspace-container'),
  heapSection: document.getElementById('heap-section'),
  heapCountBadge: document.getElementById('heap-count-badge'),
  heapContainer: document.getElementById('heap-container'),
  stringPoolSection: document.getElementById('string-pool-section'),
  stringCountBadge: document.getElementById('string-count-badge'),
  stringPoolContainer: document.getElementById('string-pool-container'),

  consoleOutput: document.getElementById('console-output'),
  consoleStatus: document.getElementById('console-status'),
  copyOutputBtn: document.getElementById('copy-output-btn'),
  dockStackBadge: document.getElementById('dock-stack-badge'),
  dockStackList: document.getElementById('dock-stack-list'),
  dockVarsFrame: document.getElementById('dock-vars-frame'),
  dockVarsWrap: document.getElementById('dock-vars-wrap'),
};

function init() {
  populateExamples();
  populateLessons();
  updateLessonsProgressUI();
  loadExample(EXAMPLES[0].id);
  applyAllPanelZooms();
  bindEvents();
}

function populateExamples() {
  els.exampleSelect.innerHTML = '';
  for (const ex of EXAMPLES) {
    const opt = document.createElement('option');
    opt.value = ex.id;
    opt.textContent = ex.title;
    els.exampleSelect.appendChild(opt);
  }
}

function populateLessons() {
  els.lessonSelect.innerHTML = '';
  for (const l of LESSONS) {
    const opt = document.createElement('option');
    opt.value = l.id;
    const done = state.completedLessons.has(l.id) ? '✓ ' : '';
    opt.textContent = `${done}Lesson ${l.number}: ${l.title}`;
    els.lessonSelect.appendChild(opt);
  }
  els.lessonSelect.value = state.activeLessonId;
}

function updateLessonsProgressUI() {
  els.lessonsProgressPill.textContent = `${state.completedLessons.size}/${LESSONS.length}`;
  populateLessons();
}

function setWorkspaceMode(mode) {
  state.workspaceMode = mode;
  const isLessons = mode === 'lessons';
  els.modeSandbox.classList.toggle('active', !isLessons);
  els.modeLessons.classList.toggle('active', isLessons);
  els.exampleSelect.classList.toggle('hidden', isLessons);
  els.lessonSelect.classList.toggle('hidden', !isLessons);
  els.gradeBtn.classList.toggle('hidden', !isLessons);
  els.lessonPanel.classList.toggle('hidden', !isLessons);

  if (isLessons) {
    loadLesson(state.activeLessonId);
  } else {
    loadExample(els.exampleSelect.value || EXAMPLES[0].id);
  }
}

function loadLesson(id, useDemo = false) {
  const lesson = LESSONS.find((l) => l.id === id) || LESSONS[0];
  state.activeLessonId = lesson.id;
  els.lessonSelect.value = lesson.id;

  stopPlayback();
  const srcFiles = useDemo ? lesson.exampleFiles : lesson.starterFiles;
  state.files = srcFiles.map((f) => ({ name: f.name, content: f.content }));
  state.activeFile = state.files[0].name;
  state.breakpoints.clear();
  state.trace = null;
  state.stepIdx = 0;
  state.lastRenderedStepIdx = -1;
  state.inspectedFrameIdx = null;
  state.allocOrigins = { heap: new Map(), string: new Map() };

  const stdinVal = useDemo ? '' : (lesson.defaultStdin || '');
  els.stdinTextarea.value = stdinVal;
  const hasStdin = Boolean(stdinVal.trim());
  els.ioDrawer.classList.toggle('hidden', !hasStdin);
  els.ioToggleBtn.classList.toggle('active', hasStdin);

  // Render Lesson Card
  const isDone = state.completedLessons.has(lesson.id);
  els.lessonStatusBadge.textContent = isDone ? '✓ Completed' : (useDemo ? 'Concept Demo' : 'Exercise');
  els.lessonStatusBadge.className = `lesson-status${isDone ? ' done' : ''}`;
  els.lessonTitle.textContent = `Lesson ${lesson.number}: ${lesson.title}`;
  els.lessonConcept.innerHTML = lesson.conceptHtml;
  els.lessonTask.innerHTML = `<strong>Challenge:</strong> ${lesson.taskPrompt}`;
  els.lessonHint.textContent = `Hint: ${lesson.hint}`;
  els.lessonHint.classList.add('hidden');
  els.lessonHintBtn.classList.remove('active');
  els.gradeResults.classList.add('hidden');
  els.gradeResults.innerHTML = '';

  els.errorBanner.classList.add('hidden');
  updateBreakpointBtnVisibility();
  switchToEditMode();
  renderFileTabs();
  syncEditorFromState();
  resetVisualStage(lesson.summary);
}

function loadExample(id) {
  const ex = EXAMPLES.find((e) => e.id === id) || EXAMPLES[0];
  stopPlayback();
  state.files = ex.files.map((f) => ({ name: f.name, content: f.content }));
  state.activeFile = state.files[0].name;
  state.breakpoints.clear();
  state.trace = null;
  state.stepIdx = 0;
  state.lastRenderedStepIdx = -1;
  state.inspectedFrameIdx = null;
  state.allocOrigins = { heap: new Map(), string: new Map() };
  els.stdinTextarea.value = ex.stdin || '';

  // Auto-open Input drawer only if the example actually uses stdin
  const hasStdin = Boolean(ex.stdin && ex.stdin.trim());
  els.ioDrawer.classList.toggle('hidden', !hasStdin);
  els.ioToggleBtn.classList.toggle('active', hasStdin);

  els.errorBanner.classList.add('hidden');
  updateBreakpointBtnVisibility();
  switchToEditMode();
  renderFileTabs();
  syncEditorFromState();
  resetVisualStage(ex.description);
}

function resetVisualStage(subtitle) {
  setStatus('ready', 'Ready');
  state.lastHasBinarySearch = false;
  els.stageTitle.textContent = 'Ready to Visualize';
  els.stepCounter.textContent = '0 / 0';
  els.stepSlider.min = 0;
  els.stepSlider.max = 0;
  els.stepSlider.value = 0;
  els.stepSlider.disabled = true;
  [els.btnFirst, els.btnBack, els.btnPlay, els.btnStagePlay, els.btnInto, els.btnLast].forEach((b) => {
    if (b) b.disabled = true;
  });

  els.storyBanner.className = 'whats-happening idle';
  els.storyIcon.textContent = 'READY';
  const idleMsg = subtitle
    ? `${escapeHtml(subtitle)} Click <strong>Run</strong> to step through.`
    : 'Pick an example or write Java code, then click <strong>Run</strong>.';
  els.storyNext.innerHTML = idleMsg;
  els.explainBadge.textContent = 'READY';
  els.explainNext.innerHTML = idleMsg;
  els.storyActions.innerHTML = '<span class="action-chip is-idle">Step-by-step memory actions will animate here</span>';
  els.returnPillSlot.innerHTML = '';

  els.stackDepthBadge.textContent = '0';
  els.stackContainer.innerHTML = '<div class="empty-hint">Click <strong>Run</strong> to watch Java memory animate step by step.</div>';
  els.metaspaceSection.classList.add('hidden');
  els.heapSection.classList.add('hidden');
  els.stringPoolSection.classList.add('hidden');
  els.rightMemoryCol.classList.add('hidden');
  els.memoryColumns.classList.add('single-col');
  els.metaspaceContainer.innerHTML = '';
  els.bsearchHero.innerHTML = '';
  els.heapContainer.innerHTML = '';
  els.stringPoolContainer.innerHTML = '';
  els.stackDetailView.innerHTML = '<div class="empty-hint">Call stack frames appear here while debugging.</div>';
  els.arrowLayer.querySelectorAll('path').forEach((p) => p.remove());
  state.prevRefKeys = new Set();

  els.consoleStatus.textContent = '';
  els.copyOutputBtn.classList.add('hidden');
  els.consoleOutput.innerHTML = '<span class="dock-placeholder">Program output will appear here step by step...</span>';
  els.dockStackBadge.textContent = '0';
  els.dockStackList.innerHTML = '<span class="dock-placeholder">Active method frames appear here...</span>';
  els.dockVarsFrame.textContent = 'Active Frame';
  els.dockVarsWrap.innerHTML = '<span class="dock-placeholder">Local variables and their live values appear here...</span>';
  syncStageTabVisibility();
}

function setStatus(kind, text) {
  els.statusPill.className = `status-pill is-${kind}`;
  els.statusText.textContent = text;
}

function setActiveStageTab(tab) {
  state.activeStageTab = tab;
  els.stageTabs.forEach((btn) => btn.classList.toggle('active', btn.dataset.tab === tab));
  if (state.trace && state.viewMode === 'debug') {
    renderStep();
  } else {
    syncStageTabVisibility();
  }
}

function syncStageTabVisibility() {
  const tab = state.activeStageTab;
  const showHeroBsearch = tab === 'viz' && state.lastHasBinarySearch;
  const showMemory = tab === 'memory' || (tab === 'viz' && !state.lastHasBinarySearch);

  els.bsearchHero.classList.toggle('hidden', !showHeroBsearch);
  els.memoryStage.classList.toggle('hidden', !showMemory);
  els.stackDetailView.classList.toggle('hidden', tab !== 'stack');
  els.explainDetailView.classList.toggle('hidden', tab !== 'explain');

  if (showMemory) {
    requestAnimationFrame(() => drawReferenceArrows(false));
  }
}

function bindEvents() {
  els.modeSandbox.addEventListener('click', () => setWorkspaceMode('sandbox'));
  els.modeLessons.addEventListener('click', () => setWorkspaceMode('lessons'));
  els.exampleSelect.addEventListener('change', (e) => loadExample(e.target.value));
  els.lessonSelect.addEventListener('change', (e) => loadLesson(e.target.value));
  els.gradeBtn.addEventListener('click', gradeCurrentLesson);

  els.stageTabs.forEach((btn) => {
    btn.addEventListener('click', () => setActiveStageTab(btn.dataset.tab));
  });
  els.whMoreBtn.addEventListener('click', () => setActiveStageTab('explain'));

  els.searchModalClose.addEventListener('click', () => els.searchModal.classList.add('hidden'));
  els.searchModal.addEventListener('click', (e) => {
    if (e.target === els.searchModal) els.searchModal.classList.add('hidden');
  });
  els.searchModalInput.addEventListener('input', (e) => renderSearchResults(e.target.value));

  els.lessonExampleBtn.addEventListener('click', () => {
    loadLesson(state.activeLessonId, true);
    runDebugger();
  });
  els.lessonStarterBtn.addEventListener('click', () => loadLesson(state.activeLessonId, false));
  els.lessonHintBtn.addEventListener('click', () => {
    const willShow = els.lessonHint.classList.contains('hidden');
    els.lessonHint.classList.toggle('hidden', !willShow);
    els.lessonHintBtn.classList.toggle('active', willShow);
  });
  els.lessonCollapseBtn.addEventListener('click', () => {
    state.lessonCollapsed = !state.lessonCollapsed;
    els.lessonBody.classList.toggle('hidden', state.lessonCollapsed);
    els.lessonCollapseBtn.textContent = state.lessonCollapsed ? 'Show' : 'Hide';
  });

  if (els.brandBtn) els.brandBtn.addEventListener('click', () => els.guideModal.classList.remove('hidden'));
  els.guideBtn.addEventListener('click', () => els.guideModal.classList.remove('hidden'));
  els.guideClose.addEventListener('click', () => els.guideModal.classList.add('hidden'));
  els.guideModal.addEventListener('click', (e) => {
    if (e.target === els.guideModal) els.guideModal.classList.add('hidden');
  });
  els.themeToggle.addEventListener('click', () => setTheme(state.theme === 'light' ? 'dark' : 'light'));
  els.runBtn.addEventListener('click', runDebugger);
  els.resetBtn.addEventListener('click', () => {
    stopPlayback();
    if (state.trace && state.viewMode === 'debug' && state.stepIdx > 0) {
      goToStep(0);
    } else {
      switchToEditMode();
      resetVisualStage();
    }
  });

  els.copyOutputBtn.addEventListener('click', async () => {
    const text = els.consoleOutput.textContent || '';
    if (!text) return;
    try {
      await navigator.clipboard?.writeText(text);
      const prev = els.copyOutputBtn.textContent;
      els.copyOutputBtn.textContent = 'Copied';
      setTimeout(() => { els.copyOutputBtn.textContent = prev; }, 1100);
    } catch {
      // Ignore clipboard permission errors
    }
  });

  els.ioToggleBtn.addEventListener('click', () => {
    const willShow = els.ioDrawer.classList.contains('hidden');
    els.ioDrawer.classList.toggle('hidden', !willShow);
    els.ioToggleBtn.classList.toggle('active', willShow);
  });

  els.addFileBtn.addEventListener('click', addNewFile);
  els.editToggleBtn.addEventListener('click', () => {
    stopPlayback();
    switchToEditMode();
  });

  els.codeTextarea.addEventListener('input', () => {
    const f = getFile(state.activeFile);
    if (f) f.content = els.codeTextarea.value;
    updateEditorGutter();
  });

  els.codeTextarea.addEventListener('scroll', () => {
    els.editorGutter.scrollTop = els.codeTextarea.scrollTop;
  });

  els.codeTextarea.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const start = els.codeTextarea.selectionStart;
      const end = els.codeTextarea.selectionEnd;
      const val = els.codeTextarea.value;
      els.codeTextarea.value = val.slice(0, start) + '    ' + val.slice(end);
      els.codeTextarea.selectionStart = els.codeTextarea.selectionEnd = start + 4;
      const f = getFile(state.activeFile);
      if (f) f.content = els.codeTextarea.value;
      updateEditorGutter();
    }
  });

  els.btnFirst.addEventListener('click', () => { stopPlayback(); goToStep(0); });
  els.btnBack.addEventListener('click', () => { stopPlayback(); goToStep(state.stepIdx - 1); });
  els.btnInto.addEventListener('click', () => { stopPlayback(); goToStep(state.stepIdx + 1); });
  els.btnBp.addEventListener('click', () => { stopPlayback(); jumpToNextBreakpoint(); });
  els.btnLast.addEventListener('click', () => {
    stopPlayback();
    if (state.trace) goToStep(state.trace.steps.length - 1);
  });
  els.btnPlay.addEventListener('click', togglePlay);
  els.btnStagePlay.addEventListener('click', togglePlay);

  els.stepSlider.addEventListener('input', (e) => {
    stopPlayback();
    state.isScrubbing = true;
    goToStep(Number(e.target.value));
    state.isScrubbing = false;
  });

  const SPEED_STEPS = [
    { ms: 1400, label: '0.5×' },
    { ms: 750, label: '1×' },
    { ms: 280, label: '2×' },
    { ms: 120, label: '4×' },
  ];
  let speedCycleIdx = 1;
  if (els.speedCycleBtn) {
    els.speedCycleBtn.addEventListener('click', () => {
      speedCycleIdx = (speedCycleIdx + 1) % SPEED_STEPS.length;
      state.playSpeedMs = SPEED_STEPS[speedCycleIdx].ms;
      els.speedCycleBtn.textContent = SPEED_STEPS[speedCycleIdx].label;
      if (state.isPlaying) {
        stopPlayback();
        startPlayback();
      }
    });
  }

  els.memoryStage.addEventListener('scroll', () => requestAnimationFrame(() => drawReferenceArrows(false)));
  window.addEventListener('resize', () => requestAnimationFrame(() => drawReferenceArrows(false)));

  bindPanelZoomControls();

  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.prevethntDefault();
      openSearchModal();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      runDebugger();
      return;
    }
    if (e.key === 'Escape') {
      if (!els.searchModal.classList.contains('hidden')) {
        els.searchModal.classList.add('hidden');
        return;
      }
      if (!els.guideModal.classList.contains('hidden')) {
        els.guideModal.classList.add('hidden');
        return;
      }
    }
    const tag = document.activeElement?.tagName;
    if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT') return;
    if (!state.trace || state.viewMode !== 'debug') return;

    if (e.key === 'ArrowRight') {
      e.preventDefault();
      stopPlayback();
      goToStep(state.stepIdx + 1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      stopPlayback();
      goToStep(state.stepIdx - 1);
    } else if (e.key === ' ') {
      e.preventDefault();
      togglePlay();
    } else if (e.key === 'Home') {
      e.preventDefault();
      stopPlayback();
      goToStep(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      stopPlayback();
      goToStep(state.trace.steps.length - 1);
    }
  });
}

function setTheme(theme) {
  state.theme = theme;
  document.documentElement.setAttribute('data-theme', theme);
  if (els.themeIcon) {
    els.themeIcon.textContent = theme === 'light' ? '☾' : '☀';
  }
}

function getFile(name) {
  return state.files.find((f) => f.name === name);
}

function renderFileTabs() {
  els.fileTabs.innerHTML = '';
  for (const f of state.files) {
    const tab = document.createElement('button');
    tab.className = `file-tab${f.name === state.activeFile ? ' active' : ''}`;
    tab.type = 'button';
    tab.title = 'Click to switch • Double-click to rename';

    const label = document.createElement('span');
    label.textContent = f.name;
    tab.appendChild(label);

    if (state.files.length > 1) {
      const close = document.createElement('span');
      close.className = 'file-tab-close';
      close.textContent = '×';
      close.title = `Remove ${f.name}`;
      close.addEventListener('click', (ev) => {
        ev.stopPropagation();
        state.files = state.files.filter((x) => x.name !== f.name);
        if (state.activeFile === f.name) {
          state.activeFile = state.files[0].name;
        }
        renderFileTabs();
        if (state.viewMode === 'edit') syncEditorFromState();
        else renderDebugCodeView();
      });
      tab.appendChild(close);
    }

    tab.addEventListener('dblclick', (ev) => {
      ev.stopPropagation();
      const raw = window.prompt('Rename Java file:', f.name);
      if (!raw) return;
      let clean = raw.trim().replace(/[^A-Za-z0-9_./]/g, '');
      if (!clean) return;
      if (!clean.endsWith('.java')) clean += '.java';
      if (clean !== f.name && !getFile(clean)) {
        const oldName = f.name;
        f.name = clean;
        if (state.activeFile === oldName) state.activeFile = clean;
        renderFileTabs();
      }
    });

    tab.addEventListener('click', () => {
      state.activeFile = f.name;
      renderFileTabs();
      if (state.viewMode === 'edit') syncEditorFromState();
      else renderDebugCodeView();
    });

    els.fileTabs.appendChild(tab);
  }
}

function addNewFile() {
  const raw = window.prompt('New Java class name (e.g. Robot.java):', 'Helper.java');
  if (!raw) return;
  let clean = raw.trim().replace(/[^A-Za-z0-9_./]/g, '');
  if (!clean) return;
  if (!clean.endsWith('.java')) clean += '.java';
  if (getFile(clean)) {
    state.activeFile = clean;
    renderFileTabs();
    syncEditorFromState();
    return;
  }
  const className = clean.replace(/\.java$/, '').split('/').pop();
  state.files.push({
    name: clean,
    content: `public class ${className} {\n    \n}\n`,
  });
  state.activeFile = clean;
  switchToEditMode();
  renderFileTabs();
  syncEditorFromState();
}

function syncEditorFromState() {
  const f = getFile(state.activeFile);
  els.codeTextarea.value = f ? f.content : '';
  updateEditorGutter();
}

function updateEditorGutter() {
  const lines = (els.codeTextarea.value || '').split('\n').length;
  let text = '';
  for (let i = 1; i <= lines; i++) {
    text += i + (i < lines ? '\n' : '');
  }
  els.editorGutter.textContent = text;
}

function switchToEditMode() {
  state.viewMode = 'edit';
  els.editorContainer.classList.remove('hidden');
  els.debugCodeView.classList.add('hidden');
  els.editToggleBtn.classList.add('hidden');
  syncEditorFromState();
}

function switchToDebugMode() {
  state.viewMode = 'debug';
  els.editorContainer.classList.add('hidden');
  els.debugCodeView.classList.remove('hidden');
  els.editToggleBtn.classList.remove('hidden');
}

async function gradeCurrentLesson() {
  stopPlayback();
  els.errorBanner.classList.add('hidden');
  els.gradeBtn.classList.add('loading');
  els.gradeBtn.textContent = 'Checking...';

  try {
    const resp = await fetch('/api/grade', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lessonId: state.activeLessonId,
        files: state.files,
      }),
    });
    const data = await resp.json();

    if (!data.ok) {
      showErrorBanner(data);
      els.gradeResults.classList.add('hidden');
      return;
    }

    if (data.passedAll) {
      state.completedLessons.add(state.activeLessonId);
      saveCompletedLessons(state.completedLessons);
      updateLessonsProgressUI();
      els.lessonStatusBadge.textContent = '✓ Completed';
      els.lessonStatusBadge.className = 'lesson-status done';
    }

    renderGradeResults(data);
  } catch (err) {
    showErrorBanner({
      errors: [{ file: state.activeFile, line: 1, kidHint: 'Could not reach the auto-grader.', message: err.message }],
    });
  } finally {
    els.gradeBtn.classList.remove('loading');
    els.gradeBtn.textContent = '✓ Check';
  }
}

function renderGradeResults(data) {
  els.gradeResults.innerHTML = '';

  const summary = document.createElement('div');
  summary.className = `grade-summary ${data.passedAll ? 'pass' : 'fail'}`;
  summary.textContent = data.passedAll
    ? `All ${data.totalCount} tests passed! Lesson completed.`
    : `Passed ${data.passedCount} / ${data.totalCount} tests. Check the feedback below or click Debug Test.`;
  els.gradeResults.appendChild(summary);

  for (const r of data.results || []) {
    const row = document.createElement('div');
    row.className = 'grade-test-row';

    const meta = document.createElement('div');
    meta.className = 'grade-test-meta';
    const title = document.createElement('strong');
    title.textContent = `${r.passed ? '✓' : '✗'} ${r.label}`;
    meta.appendChild(title);

    if (!r.passed) {
      const diff = document.createElement('div');
      diff.className = 'grade-test-diff';
      if (r.timedOut) {
        diff.textContent = 'Timed out (possible infinite loop)';
      } else if (r.stderr) {
        diff.textContent = `Error: ${r.stderr.split('\n')[0]}`;
      } else if (r.hidden) {
        diff.textContent = `Your output: "${r.actual}" (hidden test case did not match)`;
      } else {
        diff.textContent = `Expected "${r.expected}" • Got "${r.actual}"`;
      }
      meta.appendChild(diff);
    }
    row.appendChild(meta);

    if (!r.passed && r.stdin !== null) {
      const dbgBtn = document.createElement('button');
      dbgBtn.className = 'mini-btn';
      dbgBtn.textContent = 'Debug Test';
      dbgBtn.title = 'Load this test input into Philosopher and animate why it failed';
      dbgBtn.addEventListener('click', () => {
        els.stdinTextarea.value = r.stdin || '';
        const hasStdin = Boolean(r.stdin && r.stdin.trim());
        els.ioDrawer.classList.toggle('hidden', !hasStdin);
        els.ioToggleBtn.classList.toggle('active', hasStdin);
        runDebugger();
      });
      row.appendChild(dbgBtn);
    }

    els.gradeResults.appendChild(row);
  }

  // Ensure lesson body is expanded so student sees test feedback
  state.lessonCollapsed = false;
  els.lessonBody.classList.remove('hidden');
  els.lessonCollapseBtn.textContent = 'Hide';
  els.gradeResults.classList.remove('hidden');
}

async function runDebugger() {
  stopPlayback();
  els.errorBanner.classList.add('hidden');

  const stdinVal = els.stdinTextarea.value;
  const maxStepsVal = Number(els.maxStepsInput.value || 1500);
  const canCache = !state.files.some((f) => NONDETERMINISTIC_RE.test(f.content || ''));
  const cacheKey = canCache
    ? JSON.stringify({ files: state.files, stdin: stdinVal, maxSteps: maxStepsVal })
    : null;

  if (cacheKey && state.traceCache.has(cacheKey)) {
    const cached = state.traceCache.get(cacheKey);
    state.traceCache.delete(cacheKey);
    state.traceCache.set(cacheKey, cached);
    setStatus('ready', 'Ready');
    applyTraceResult(cached);
    return;
  }

  els.runBtn.classList.add('loading');
  els.runBtnText.textContent = 'Running...';
  setStatus('tracing', 'Running...');

  try {
    const resp = await fetch('/api/debug', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        files: state.files,
        stdin: stdinVal,
        maxSteps: maxStepsVal,
      }),
    });
    const data = await resp.json();

    if (!data.ok) {
      setStatus('error', 'Error');
      showErrorBanner(data);
      return;
    }

    if (!data.steps || data.steps.length === 0) {
      setStatus('error', 'No Steps');
      showErrorBanner({
        errors: [
          {
            file: state.activeFile,
            line: 1,
            kidHint: 'No executable lines ran inside main(). Add statements inside main() to step through.',
            message: '0 steps recorded.',
          },
        ],
      });
      return;
    }

    if (cacheKey) {
      state.traceCache.set(cacheKey, data);
      if (state.traceCache.size > 20) {
        const oldest = state.traceCache.keys().next().value;
        state.traceCache.delete(oldest);
      }
    }

    setStatus('ready', 'Ready');
    applyTraceResult(data);
  } catch (err) {
    setStatus('error', 'Offline');
    showErrorBanner({
      errors: [
        {
          file: state.activeFile,
          line: 1,
          kidHint: 'Could not reach the Java Debugger server.',
          message: err.message,
        },
      ],
    });
  } finally {
    els.runBtn.classList.remove('loading');
    els.runBtnText.textContent = 'Run';
  }
}

function applyTraceResult(data) {
  state.trace = data;
  state.allocOrigins = buildAllocationOrigins(data);
  state.stepIdx = 0;
  state.lastRenderedStepIdx = -1;
  state.debugCodeCache = { file: null, content: null, bpKey: null, rows: [] };
  switchToDebugMode();
  setupTimeline();
  renderStep();
}

function showErrorBanner(data) {
  const errs = data.errors && data.errors.length > 0
    ? data.errors
    : [{ file: '', line: 0, kidHint: data.error || 'Compilation or runtime error.', message: data.rawCompilerOutput || '' }];

  els.errorBanner.innerHTML = '';
  for (const e of errs) {
    const item = document.createElement('div');
    item.className = 'error-item';
    item.title = e.file ? `Click to jump to ${e.file}:${e.line}` : '';
    item.innerHTML = `
      <div class="error-kid-hint">${e.file ? `[${escapeHtml(e.file)}:${e.line}] ` : ''}${escapeHtml(e.kidHint || '')}</div>
      <div class="error-raw">${escapeHtml(e.message || '')}${e.detail ? '\n' + escapeHtml(e.detail) : ''}</div>
    `;
    if (e.file && e.line > 0) {
      item.addEventListener('click', () => jumpToEditorLine(e.file, e.line));
    }
    els.errorBanner.appendChild(item);
  }
  els.errorBanner.classList.remove('hidden');
}

function jumpToEditorLine(fileName, lineNum) {
  const matched = findMatchingFile(fileName, fileName);
  if (matched) {
    state.activeFile = matched;
    renderFileTabs();
  }
  switchToEditMode();
  const lines = (els.codeTextarea.value || '').split('\n');
  let offset = 0;
  for (let i = 0; i < Math.min(lineNum - 1, lines.length); i++) {
    offset += lines[i].length + 1;
  }
  const lineLen = lines[lineNum - 1]?.length || 0;
  els.codeTextarea.focus();
  els.codeTextarea.setSelectionRange(offset, offset + lineLen);
}

function setupTimeline() {
  const total = state.trace.steps.length;
  els.stepSlider.min = 0;
  els.stepSlider.max = Math.max(0, total - 1);
  els.stepSlider.value = 0;
  els.stepSlider.disabled = total <= 1;
}

function hasAnyBreakpoint() {
  for (const set of state.breakpoints.values()) {
    if (set.size > 0) return true;
  }
  return false;
}

function updateBreakpointBtnVisibility() {
  els.btnBp.classList.toggle('hidden', !hasAnyBreakpoint());
}

function isBreakpointAt(file, line) {
  if (!file || line <= 0) return false;
  const set = state.breakpoints.get(file);
  return set ? set.has(line) : false;
}

function toggleBreakpoint(file, line) {
  if (!state.breakpoints.has(file)) {
    state.breakpoints.set(file, new Set());
  }
  const set = state.breakpoints.get(file);
  if (set.has(line)) set.delete(line);
  else set.add(line);
  updateBreakpointBtnVisibility();
  renderDebugCodeView();
}

function goToStep(idx) {
  if (!state.trace) return;
  const max = state.trace.steps.length - 1;
  state.stepIdx = Math.max(0, Math.min(max, idx));
  renderStep();
}

function stepOver() {
  if (!state.trace) return;
  const steps = state.trace.steps;
  const currDepth = steps[state.stepIdx].depth;
  for (let i = state.stepIdx + 1; i < steps.length; i++) {
    if (steps[i].depth <= currDepth) {
      goToStep(i);
      return;
    }
  }
  goToStep(steps.length - 1);
}

function stepOut() {
  if (!state.trace) return;
  const steps = state.trace.steps;
  const currDepth = steps[state.stepIdx].depth;
  for (let i = state.stepIdx + 1; i < steps.length; i++) {
    if (steps[i].depth < currDepth) {
      goToStep(i);
      return;
    }
  }
  goToStep(steps.length - 1);
}

function jumpToNextBreakpoint() {
  if (!state.trace) return;
  const steps = state.trace.steps;
  for (let i = state.stepIdx + 1; i < steps.length; i++) {
    const s = steps[i];
    if (s.kind === 'exception' || isBreakpointAt(s.file, s.line) || isBreakpointAt(s.sourcePath, s.line)) {
      goToStep(i);
      return;
    }
  }
  goToStep(steps.length - 1);
}

function togglePlay() {
  if (state.isPlaying) stopPlayback();
  else startPlayback();
}

function startPlayback() {
  if (!state.trace) return;
  if (state.stepIdx >= state.trace.steps.length - 1) {
    state.stepIdx = 0;
  }
  state.isPlaying = true;
  els.btnPlay.textContent = '⏸ Pause';
  els.btnPlay.classList.add('playing');
  if (els.btnStagePlay) els.btnStagePlay.textContent = '⏸';

  const tick = () => {
    if (!state.isPlaying) return;
    if (state.stepIdx >= state.trace.steps.length - 1) {
      stopPlayback();
      return;
    }
    state.stepIdx++;
    renderStep();

    const s = state.trace.steps[state.stepIdx];
    if (isBreakpointAt(s.file, s.line) || s.kind === 'exception') {
      stopPlayback();
      return;
    }
    state.playTimer = setTimeout(tick, state.playSpeedMs);
  };
  state.playTimer = setTimeout(tick, state.playSpeedMs);
}

function stopPlayback() {
  state.isPlaying = false;
  if (state.playTimer) {
    clearTimeout(state.playTimer);
    state.playTimer = null;
  }
  els.btnPlay.textContent = '▶ Auto';
  els.btnPlay.classList.remove('playing');
  if (els.btnStagePlay) els.btnStagePlay.textContent = '▶';
}

function renderStep() {
  const steps = state.trace.steps;
  const step = steps[state.stepIdx];
  const prevStep = state.stepIdx > 0 ? steps[state.stepIdx - 1] : null;
  const steppingForward = state.lastRenderedStepIdx === state.stepIdx - 1;
  state.inspectedFrameIdx = null;

  const matchedFile = findMatchingFile(step.file, step.sourcePath);
  if (matchedFile && matchedFile !== state.activeFile) {
    state.activeFile = matchedFile;
    renderFileTabs();
  }

  els.stepSlider.value = state.stepIdx;
  els.stepCounter.textContent = `Step ${state.stepIdx + 1} of ${steps.length}`;
  const atStart = state.stepIdx === 0;
  const atEnd = state.stepIdx >= steps.length - 1;
  els.btnFirst.disabled = atStart;
  els.btnBack.disabled = atStart;
  els.btnInto.disabled = atEnd;
  els.btnLast.disabled = atEnd;
  if (els.btnPlay) els.btnPlay.disabled = steps.length <= 1;
  if (els.btnStagePlay) els.btnStagePlay.disabled = steps.length <= 1;

  if (step.kind === 'exception' && step.exception?.uncaught) {
    setStatus('error', 'Exception');
  } else if (step.kind === 'end') {
    setStatus('ready', 'Finished');
  } else {
    setStatus('ready', 'Ready');
  }

  renderDebugCodeView(step);
  renderStoryBanner(prevStep, step);
  renderStackFrames(prevStep, step, steppingForward);
  const showMetaspace = renderMetaspace(prevStep, step);
  const bsearchArrId = renderBinarySearch(prevStep, step);
  const showBsearch = bsearchArrId !== null;
  state.lastHasBinarySearch = showBsearch;

  const showHeap = renderHeapObjects(prevStep, step, state.activeStageTab === 'memory' ? null : bsearchArrId);
  const showStrings = renderStringPool(prevStep, step);

  if (state.activeStageTab === 'viz') {
    els.stageTitle.textContent = showBsearch ? 'Binary Search' : 'Live Memory Map';
  } else if (state.activeStageTab === 'memory') {
    els.stageTitle.textContent = 'Memory Allocation (Stack, Heap & Pool)';
  } else if (state.activeStageTab === 'stack') {
    els.stageTitle.textContent = 'Call Stack Frames';
  } else {
    els.stageTitle.textContent = 'Step-by-Step Explanation';
  }

  els.metaspaceSection.classList.toggle('hidden', !showMetaspace);
  els.heapSection.classList.toggle('hidden', !showHeap);
  els.stringPoolSection.classList.toggle('hidden', !showStrings);

  const hasRightCol = showHeap || showStrings;
  els.rightMemoryCol.classList.toggle('hidden', !hasRightCol);
  els.memoryColumns.classList.toggle('single-col', !hasRightCol);

  renderStackDetailView(prevStep, step);
  renderBottomDock(prevStep, step);
  syncStageTabVisibility();

  state.lastRenderedStepIdx = state.stepIdx;

  if (state.arrowSyncTimer) {
    clearTimeout(state.arrowSyncTimer);
    state.arrowSyncTimer = null;
  }

  // Draw arrows immediately (animating newly added pointers) and re-sync coordinates after gentleEnter settles
  if (!els.memoryStage.classList.contains('hidden')) {
    requestAnimationFrame(() => drawReferenceArrows(true));
    if (!state.isScrubbing && (!state.isPlaying || state.playSpeedMs >= 260)) {
      state.arrowSyncTimer = setTimeout(() => {
        state.arrowSyncTimer = null;
        requestAnimationFrame(() => drawReferenceArrows(false));
      }, 240);
    }
  }
}

function findMatchingFile(fileName, sourcePath) {
  if (!fileName && !sourcePath) return null;
  const map = state.trace?.fileMap || {};
  const mappedName = map[sourcePath] || map[fileName];
  if (mappedName && getFile(mappedName)) return mappedName;
  const exact = state.files.find((f) => f.name === sourcePath || f.name === fileName);
  if (exact) return exact.name;
  const byBase = state.files.find((f) => f.name.endsWith('/' + fileName) || f.name === fileName);
  return byBase ? byBase.name : null;
}

function jumpToLineExecution(fileName, lineNum) {
  if (!state.trace?.steps?.length) return;
  const steps = state.trace.steps;
  const matches = (s) => s.line === lineNum && findMatchingFile(s.file, s.sourcePath) === fileName;
  // Prefer next occurrence after current step, else wrap around from step 0
  for (let i = state.stepIdx + 1; i < steps.length; i++) {
    if (matches(steps[i])) {
      stopPlayback();
      goToStep(i);
      return;
    }
  }
  for (let i = 0; i <= state.stepIdx; i++) {
    if (matches(steps[i])) {
      stopPlayback();
      goToStep(i);
      return;
    }
  }
}

function renderDebugCodeView(step = state.trace?.steps[state.stepIdx]) {
  const f = getFile(state.activeFile);
  if (!f) return;

  const activeFileMatch = step && findMatchingFile(step.file, step.sourcePath) === state.activeFile;
  const activeLine = activeFileMatch ? step.line : -1;

  const inspectedFrame = state.inspectedFrameIdx !== null ? step?.frames?.[state.inspectedFrameIdx] : null;
  const inspectedMatch = inspectedFrame && findMatchingFile(inspectedFrame.file, inspectedFrame.file) === state.activeFile;
  const waitingLine = inspectedMatch && state.inspectedFrameIdx !== (step?.frames?.length - 1) ? inspectedFrame.line : -1;

  const bpSet = state.breakpoints.get(state.activeFile);
  const bpKey = bpSet && bpSet.size > 0 ? [...bpSet].sort((a, b) => a - b).join(',') : '';

  const cache = state.debugCodeCache;
  if (cache.file !== state.activeFile || cache.content !== f.content || cache.bpKey !== bpKey) {
    const lines = f.content.split('\n');
    const frag = document.createDocumentFragment();
    const rows = [];
    const currentFile = state.activeFile;

    lines.forEach((rawLine, i) => {
      const lineNum = i + 1;
      const hasBp = Boolean(bpSet && bpSet.has(lineNum));

      const row = document.createElement('div');
      row.className = 'code-line' + (hasBp ? ' has-bp' : '');

      const gutter = document.createElement('div');
      gutter.className = 'line-gutter';
      gutter.title = 'Toggle breakpoint';
      gutter.addEventListener('click', () => toggleBreakpoint(currentFile, lineNum));

      const dot = document.createElement('span');
      dot.className = 'bp-dot';
      gutter.appendChild(dot);

      const ptr = document.createElement('span');
      ptr.className = 'exec-pointer hidden';
      gutter.appendChild(ptr);

      const numSpan = document.createElement('span');
      numSpan.textContent = String(lineNum);
      gutter.appendChild(numSpan);

      const textSpan = document.createElement('span');
      textSpan.className = 'line-text';
      textSpan.innerHTML = highlightJavaLine(rawLine) || ' ';
      textSpan.title = 'Click to jump to when this line runs';
      textSpan.addEventListener('click', () => jumpToLineExecution(currentFile, lineNum));

      row.appendChild(gutter);
      row.appendChild(textSpan);
      frag.appendChild(row);
      rows.push({ row, ptr });
    });

    els.debugCodeView.innerHTML = '';
    els.debugCodeView.appendChild(frag);
    state.debugCodeCache = { file: state.activeFile, content: f.content, bpKey, rows };
  }

  let focusRow = null;
  const rows = state.debugCodeCache.rows;
  for (let i = 0; i < rows.length; i++) {
    const lineNum = i + 1;
    const { row, ptr } = rows[i];
    const isActive = lineNum === activeLine;
    const isWaiting = lineNum === waitingLine;

    row.classList.toggle('active-line', isActive);
    row.classList.toggle('waiting-line', isWaiting);
    row.classList.toggle('exception-line', isActive && step?.kind === 'exception');

    if (isActive) {
      ptr.textContent = step.kind === 'exception' ? '!' : '▶';
      ptr.classList.remove('hidden');
      if (!focusRow) focusRow = row;
    } else if (isWaiting) {
      ptr.textContent = '⏸';
      ptr.classList.remove('hidden');
      focusRow = row;
    } else {
      ptr.classList.add('hidden');
    }
  }

  if (focusRow) {
    const instant = state.isScrubbing || (state.isPlaying && state.playSpeedMs <= 300);
    focusRow.scrollIntoView({ block: 'nearest', behavior: instant ? 'auto' : 'smooth' });
  }
}

const JAVA_KEYWORDS = new Set([
  'abstract', 'assert', 'break', 'case', 'catch', 'class', 'const', 'continue',
  'default', 'do', 'else', 'enum', 'extends', 'final', 'finally', 'for', 'goto',
  'if', 'implements', 'import', 'instanceof', 'interface', 'native', 'new',
  'package', 'private', 'protected', 'public', 'record', 'return', 'static',
  'strictfp', 'super', 'switch', 'synchronized', 'this', 'throw', 'throws',
  'transient', 'try', 'void', 'volatile', 'while', 'var', 'yield', 'true', 'false', 'null'
]);

const JAVA_TYPES = new Set([
  'boolean', 'byte', 'char', 'double', 'float', 'int', 'long', 'short',
  'String', 'Integer', 'Double', 'Boolean', 'List', 'ArrayList', 'LinkedList',
  'Map', 'HashMap', 'TreeMap', 'Set', 'HashSet', 'TreeSet', 'ArrayDeque',
  'PriorityQueue', 'Scanner', 'System', 'Math', 'Object', 'IO'
]);

function highlightJavaLine(line) {
  let out = '';
  let i = 0;
  while (i < line.length) {
    if (line[i] === '/' && line[i + 1] === '/') {
      out += `<span class="tok-com">${escapeHtml(line.slice(i))}</span>`;
      break;
    }
    if (line[i] === '"' || line[i] === "'") {
      const quote = line[i];
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === '\\') { j += 2; continue; }
        if (line[j] === quote) { j++; break; }
        j++;
      }
      out += `<span class="tok-str">${escapeHtml(line.slice(i, j))}</span>`;
      i = j;
      continue;
    }
    if (/[A-Za-z_$]/.test(line[i])) {
      let j = i + 1;
      while (j < line.length && /[A-Za-z0-9_$]/.test(line[j])) j++;
      const word = line.slice(i, j);
      if (JAVA_KEYWORDS.has(word)) out += `<span class="tok-kw">${word}</span>`;
      else if (JAVA_TYPES.has(word)) out += `<span class="tok-type">${word}</span>`;
      else out += escapeHtml(word);
      i = j;
      continue;
    }
    if (/[0-9]/.test(line[i])) {
      let j = i + 1;
      while (j < line.length && /[0-9._xXbBfFlL]/.test(line[j])) j++;
      out += `<span class="tok-num">${escapeHtml(line.slice(i, j))}</span>`;
      i = j;
      continue;
    }
    out += escapeHtml(line[i]);
    i++;
  }
  return out;
}

function describeUpcomingLine(rawLine, curr) {
  const line = (rawLine || '').trim();
  const prefix = `<strong>Next (▶ Line ${curr.line}):</strong> `;
  if (!line) return `${prefix}Stepping in <code>${escapeHtml(curr.method)}()</code>.`;

  if (/^for\s*\(/.test(line)) {
    return `${prefix}Loop step — setting up or checking the loop condition <code>${escapeHtml(line.slice(0, 48))}</code>.`;
  }
  if (/^while\s*\(/.test(line)) {
    return `${prefix}Loop check — testing if <code>${escapeHtml(line.slice(0, 46))}</code> is true or false.`;
  }
  if (/^(?:else\s+)?if\s*\(/.test(line)) {
    return `${prefix}Decision — checking if <code>${escapeHtml(line.slice(0, 46))}</code> is true.`;
  }
  if (/^else\b/.test(line)) {
    return `${prefix}Running the <code>else</code> path because the <code>if</code> was false.`;
  }
  if (/^return\b/.test(line)) {
    return `${prefix}Returning the answer from <code>${escapeHtml(curr.method)}()</code> back to its caller!`;
  }
  if (/System\.out\.print|IO\.print/.test(line)) {
    return `${prefix}About to print text onto the Output Screen below.`;
  }
  if (/\bnew\s+[A-Za-z_$][\w$<>[\]]*\s*\(/.test(line)) {
    return `${prefix}About to build a new object in Heap Memory and store its arrow.`;
  }
  if (/^try\b/.test(line)) {
    return `${prefix}Entering a <code>try</code> safety block to watch for errors.`;
  }
  if (/^catch\b/.test(line)) {
    return `${prefix}Handling the caught error inside <code>catch</code>.`;
  }
  if (/^(?:int|double|float|long|short|byte|boolean|char|String|var|List|Map|Set|Scanner|[A-Z][\w$]*(?:<[^>]+>)?(?:\[\])*)\s+[A-Za-z_$][\w$]*\s*=/.test(line)) {
    return `${prefix}About to create a new Variable Box: <code>${escapeHtml(line.replace(/;$/, '').slice(0, 52))}</code>.`;
  }
  if (/^[A-Za-z_$][\w$.[\]]*\s*(?:\+=|-=|\*=|\/=|%=|=|\+\+|--)/.test(line)) {
    return `${prefix}About to update a value: <code>${escapeHtml(line.replace(/;$/, '').slice(0, 52))}</code>.`;
  }
  return `${prefix}About to run <code>${escapeHtml(line.slice(0, 56))}</code>.`;
}

function getLineText(fileName, sourcePath, lineNum) {
  const mf = findMatchingFile(fileName, sourcePath);
  const f = mf ? getFile(mf) : null;
  if (!f || lineNum <= 0) return '';
  return f.content.split('\n')[lineNum - 1] || '';
}

function buildStepNarrative(prev, curr) {
  const currCode = getLineText(curr.file, curr.sourcePath, curr.line);

  if (curr.kind === 'exception' && curr.exception) {
    const ex = curr.exception;
    const shortEx = ex.type.split('.').pop();
    if (!ex.uncaught) {
      return {
        badge: 'CAUGHT',
        cls: 'kind-exception',
        nextText: `<strong>Line ${curr.line}:</strong> Caught <code>${escapeHtml(shortEx)}</code> — jumping into your <code>catch</code> block safely.`,
        chips: [{ cls: 'is-change', text: `Caught ${shortEx}` }],
      };
    }
    return {
      badge: 'ERROR',
      cls: 'kind-exception',
      nextText: `<strong>Crash at Line ${curr.line} (${escapeHtml(shortEx)}):</strong> ${explainExceptionForKids(shortEx, ex.message)}`,
      chips: [{ cls: 'is-change', text: `${shortEx} stopped program` }],
    };
  }

  if (curr.kind === 'end') {
    let extra = '';
    if (state.trace.truncatedByMaxSteps) {
      extra = ` Paused at ${state.trace.stepCount} steps (possible infinite loop).`;
    } else if (state.trace.truncatedByTimeout) {
      extra = ' Stopped after time limit (possible infinite loop).';
    }
    const chips = [];
    if (curr.stdout) chips.push({ cls: 'is-print', text: `Printed: "${curr.stdout.replace(/\n$/, '')}"` });
    chips.push({ cls: 'is-return', text: 'main() finished & cleared Call Stack' });
    return {
      badge: 'DONE',
      cls: 'kind-end',
      nextText: `<strong>Finished!</strong> All lines ran.${extra} Drag the slider above to replay any step.`,
      chips,
    };
  }

  if (!prev) {
    return {
      badge: 'START',
      cls: '',
      nextText: describeUpcomingLine(currCode, curr),
      chips: [{ cls: 'is-call', text: `Opened ${curr.className}.${curr.method}() on Call Stack` }],
    };
  }

  const chips = [];
  let badge = `LINE ${curr.line}`;

  if (curr.depth > prev.depth) {
    const top = curr.frames[curr.frames.length - 1];
    badge = 'CALL';
    chips.push({ cls: 'is-call', text: `Pushed ${formatMethodLabel(top)} onto Call Stack` });
  }

  if (curr.returned?.length > 0) {
    badge = 'RETURN';
    for (const r of curr.returned) {
      if (r.isVoid) {
        chips.push({ cls: 'is-return', text: `${r.method} finished & popped` });
      } else {
        chips.push({ cls: 'is-return', text: `${r.method} returned ${r.value}` });
      }
    }
  }

  if (curr.stdout) {
    badge = 'PRINT';
    chips.push({ cls: 'is-print', text: `Printed: "${curr.stdout.replace(/\n$/, '')}"` });
  }

  const prevTop = prev.frames[prev.frames.length - 1];
  const currTop = curr.frames[curr.frames.length - 1];
  if (currTop && prevTop && curr.depth === prev.depth && currTop.method === prevTop.method) {
    const prevMap = new Map(prevTop.locals.map((l) => [l.name, l.value]));
    for (const lv of currTop.locals) {
      if (lv.name === 'this') continue;
      const oldV = prevMap.get(lv.name);
      if (!oldV) {
        chips.push({ cls: 'is-create', text: `Created ${lv.name} = ${formatValueShort(lv.value)}` });
      } else if (valueSignature(oldV) !== valueSignature(lv.value)) {
        chips.push({ cls: 'is-change', text: `${lv.name}: ${formatValueShort(oldV)} → ${formatValueShort(lv.value)}` });
      }
    }
  }

  const prevHeapIds = new Set(Object.keys(prev.heap || {}));
  const newHeapObjs = Object.entries(curr.heap || {}).filter(([id]) => !prevHeapIds.has(id));
  if (newHeapObjs.length > 0 && newHeapObjs.length <= 2) {
    for (const [id, obj] of newHeapObjs) {
      chips.push({ cls: 'is-heap', text: `Built ${obj.type}#${id} in Heap` });
    }
  }

  for (const [id, obj] of Object.entries(curr.heap || {})) {
    const oldObj = prev.heap?.[id];
    if (!oldObj) continue;
    if ((obj.kind === 'array' || obj.kind === 'list') && oldObj.elements) {
      for (let i = 0; i < obj.elements.length; i++) {
        if (i >= oldObj.elements.length) {
          chips.push({ cls: 'is-heap', text: `Added ${formatValueShort(obj.elements[i])} to ${obj.type}#${id}` });
        } else if (valueSignature(obj.elements[i]) !== valueSignature(oldObj.elements[i])) {
          chips.push({ cls: 'is-change', text: `${obj.type}#${id}[${i}] → ${formatValueShort(obj.elements[i])}` });
        }
      }
    } else if (obj.kind === 'object' && oldObj.fields) {
      const oldFields = new Map(oldObj.fields.map((f) => [f.name, f.value]));
      for (const f of obj.fields) {
        const ov = oldFields.get(f.name);
        if (ov && valueSignature(ov) !== valueSignature(f.value)) {
          chips.push({ cls: 'is-change', text: `${obj.type}#${id}.${f.name} → ${formatValueShort(f.value)}` });
        }
      }
    }
  }

  if (chips.length === 0) {
    chips.push({ cls: 'is-idle', text: `Finished Line ${prev.line} and stepped to Line ${curr.line}` });
  }

  let nextText = describeUpcomingLine(currCode, curr);
  if (state.stepIdx === state.trace.steps.length - 1) {
    if (state.trace.truncatedByMaxSteps) {
      nextText += ` • <strong>Paused at ${state.trace.stepCount} max steps (possible infinite loop)</strong>`;
    } else if (state.trace.truncatedByTimeout) {
      nextText += ' • <strong>Stopped after time limit (possible infinite loop)</strong>';
    }
  }

  return { badge, cls: '', nextText, chips };
}

function explainExceptionForKids(shortEx, msg) {
  switch (shortEx) {
    case 'NullPointerException':
      return `Tried to use an empty (<code>null</code>) reference. Check which arrow is missing before this line.`;
    case 'ArrayIndexOutOfBoundsException':
    case 'IndexOutOfBoundsException':
      return `Index out of range — remember positions start at <code>0</code> and end at <code>length - 1</code>. (${escapeHtml(msg)})`;
    case 'ArithmeticException':
      return msg.includes('/ by zero') ? 'Cannot divide by zero!' : escapeHtml(msg);
    case 'StackOverflowError':
      return 'Too many stacked method calls — a recursive method likely missed its stopping condition.';
    case 'NoSuchElementException':
    case 'InputMismatchException':
      return 'Scanner input did not match what the program expected. Check the Input drawer.';
    default:
      return escapeHtml(msg || `${shortEx} occurred.`);
  }
}

function renderStoryBanner(prev, curr) {
  const story = buildStepNarrative(prev, curr);
  els.storyBanner.className = `whats-happening ${story.cls}`;
  els.storyIcon.textContent = story.badge;
  els.storyNext.innerHTML = story.nextText;
  if (els.explainBadge) els.explainBadge.textContent = story.badge;
  if (els.explainNext) els.explainNext.innerHTML = story.nextText;

  els.storyActions.innerHTML = '';
  for (const ch of story.chips) {
    const span = document.createElement('span');
    span.className = `action-chip ${ch.cls}`;
    span.textContent = ch.text;
    els.storyActions.appendChild(span);
  }

  els.returnPillSlot.innerHTML = '';
  if (curr.returned?.length) {
    for (const r of curr.returned) {
      if (r.isVoid) continue;
      const pill = document.createElement('div');
      pill.className = 'return-pill';
      pill.textContent = `${r.method} → ${r.value}`;
      els.returnPillSlot.appendChild(pill);
    }
  }
}

function renderStackFrames(prev, curr, animateTransitions = false) {
  const frames = curr.frames || [];
  els.stackDepthBadge.textContent = `${frames.length} frame${frames.length === 1 ? '' : 's'}`;

  if (frames.length === 0) {
    els.stackContainer.innerHTML = '<div class="empty-hint">No active stack frames.</div>';
    return;
  }

  const prevFrames = prev?.frames || [];
  const prevTop = prevFrames[prevFrames.length - 1];
  const prevTopMap = prevTop ? new Map(prevTop.locals.map((l) => [l.name, l.value])) : new Map();
  const pushedCount = animateTransitions && frames.length > prevFrames.length ? frames.length - prevFrames.length : 0;
  const justReturned = animateTransitions && curr.returned?.length > 0;

  const frag = document.createDocumentFragment();

  for (let i = frames.length - 1; i >= 0; i--) {
    const f = frames[i];
    const isTop = i === frames.length - 1;
    const isInspected = state.inspectedFrameIdx === i;
    const isNewlyPushed = pushedCount > 0 && i >= frames.length - pushedCount;

    if (f.isUser === false) {
      const bridge = document.createElement('div');
      bridge.className = 'bridge-frame';
      bridge.textContent = `via ${formatMethodLabel(f)}`;
      frag.appendChild(bridge);
      continue;
    }

    const card = document.createElement('div');
    card.className = 'frame-card'
      + (isTop ? ' active-frame' : ' inactive-frame')
      + (isInspected ? ' inspected-frame' : '')
      + (isNewlyPushed ? ' stack-push' : '')
      + (isTop && justReturned ? ' frame-receive' : '');
    card.title = isTop ? 'Currently running frame' : 'Click to inspect where this caller is paused';
    card.addEventListener('click', () => {
      state.inspectedFrameIdx = isTop ? null : i;
      const mf = findMatchingFile(f.file, f.file);
      if (mf && mf !== state.activeFile) {
        state.activeFile = mf;
        renderFileTabs();
      }
      renderDebugCodeView(curr);
      els.stackContainer.querySelectorAll('.frame-card').forEach((el) => el.classList.remove('inspected-frame'));
      if (!isTop) card.classList.add('inspected-frame');
      renderBottomDock(prev, curr);
    });

    const header = document.createElement('div');
    header.className = 'frame-header';
    header.innerHTML = `
      <span class="frame-title">${escapeHtml(formatMethodLabel(f))}</span>
      <span class="frame-loc">${escapeHtml(f.file || '')}:${f.line}</span>
    `;
    card.appendChild(header);

    const grid = document.createElement('div');
    grid.className = 'vars-grid';

    const locals = (f.locals || []).filter((lv) => !(lv.name === 'args' && lv.value?.kind === 'ref' && curr.heap?.[lv.value.id]?.length === 0));
    if (locals.length === 0) {
      const none = document.createElement('div');
      none.style.fontSize = '11.5px';
      none.style.color = 'var(--text-muted)';
      none.textContent = 'No local variables yet';
      grid.appendChild(none);
    } else {
      for (const lv of locals) {
        const oldVal = isTop && prevTop?.method === f.method && prev?.depth === curr.depth ? prevTopMap.get(lv.name) : null;
        const changed = oldVal && valueSignature(oldVal) !== valueSignature(lv.value);
        grid.appendChild(createVarBox(lv, changed ? oldVal : null));
      }
    }

    card.appendChild(grid);
    frag.appendChild(card);
  }

  els.stackContainer.innerHTML = '';
  els.stackContainer.appendChild(frag);
}

const OBJECT_PALETTE = ['#4f46e5', '#059669', '#d97706', '#e11d48', '#0284c7', '#0d9488'];

function getObjectColorInfo(id) {
  const key = String(id);
  const idx = state.allocOrigins.heapOrder?.get(key) ?? (Math.abs(Number(id) || 0));
  const palIdx = idx % OBJECT_PALETTE.length;
  return {
    idx,
    palIdx,
    color: OBJECT_PALETTE[palIdx],
    markerId: `arrow-head-c${palIdx}`,
  };
}

function buildAllocationOrigins(trace) {
  const heap = new Map();
  const heapOrder = new Map();
  const string = new Map();
  const steps = trace?.steps || [];

  const recordValOrigin = (val, origin) => {
    if (val?.kind === 'string' && val.id != null) {
      const k = String(val.id);
      if (!string.has(k)) string.set(k, origin);
    }
  };

  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    const prev = i > 0 ? steps[i - 1] : s;
    const mf = findMatchingFile(prev.file, prev.sourcePath) || prev.file || '';
    const origin = {
      file: mf,
      line: prev.line,
      method: prev.method,
    };

    const topMain = s.frames?.[0];
    for (const [id, obj] of Object.entries(s.heap || {})) {
      if (!heap.has(id)) heap.set(id, origin);
      const isEmptyArgs = obj.kind === 'array' && obj.type === 'String[]' && obj.length === 0
        && topMain?.locals?.some((l) => l.name === 'args' && l.value?.id === Number(id));
      if (!isEmptyArgs && !heapOrder.has(id)) {
        heapOrder.set(id, heapOrder.size);
      }
    }
    for (const f of s.frames || []) {
      for (const lv of f.locals || []) recordValOrigin(lv.value, origin);
    }
    for (const st of s.statics || []) recordValOrigin(st.value, origin);
    for (const obj of Object.values(s.heap || {})) {
      for (const field of obj.fields || []) recordValOrigin(field.value, origin);
      for (const el of obj.elements || []) recordValOrigin(el, origin);
      for (const ent of obj.entries || []) {
        recordValOrigin(ent.key, origin);
        recordValOrigin(ent.value, origin);
      }
    }
  }
  return { heap, heapOrder, string };
}

function parseIntLocal(val) {
  if (!val) return null;
  if (val.kind === 'primitive' && (val.type === 'int' || val.type === 'long' || val.type === 'short' || val.type === 'byte')) {
    const n = Number(String(val.display).replace(/L$/i, ''));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function parseComparableVal(val) {
  if (!val) return null;
  if (val.kind === 'primitive') {
    if (val.type === 'char') return String(val.display).slice(1, -1);
    const n = Number(String(val.display).replace(/L$/i, ''));
    return Number.isFinite(n) ? n : val.display;
  }
  if (val.kind === 'string') return val.raw ?? val.display;
  if (val.kind === 'boxed') {
    const n = Number(val.display);
    return Number.isFinite(n) ? n : val.display;
  }
  return null;
}

function extractBinarySearchContext(step) {
  if (!step?.frames?.length) return null;
  const frame = step.frames[step.frames.length - 1];
  const locals = frame.locals || [];
  if (locals.length === 0) return null;

  // Find an array or list variable in this frame
  const seqCandidates = locals
    .filter((lv) => lv.value?.kind === 'ref' && step.heap?.[lv.value.id])
    .map((lv) => ({ id: lv.value.id, name: lv.name, obj: step.heap[lv.value.id] }))
    .filter(({ obj }) => ((obj.kind === 'array' || obj.kind === 'list') && obj.type !== 'String[]') || (obj.kind === 'array' && obj.type === 'String[]' && obj.length > 0));

  // Prefer non-args arrays
  const seq = seqCandidates.find((c) => c.name !== 'args') || seqCandidates[0];
  if (!seq || !seq.obj.elements || seq.obj.elements.length === 0) return null;

  const byName = new Map(locals.map((lv) => [lv.name.toLowerCase(), lv]));
  const pickInt = (names) => {
    for (const n of names) {
      const lv = byName.get(n);
      if (lv) {
        const num = parseIntLocal(lv.value);
        if (num !== null) return { name: lv.name, val: num };
      }
    }
    return null;
  };
  const pickVar = (names) => {
    for (const n of names) {
      const lv = byName.get(n);
      if (lv) return lv;
    }
    return null;
  };

  const lowVar = pickInt(['left', 'low', 'lo', 'l', 'start', 'first', 'minidx']);
  const highVar = pickInt(['right', 'high', 'hi', 'r', 'end', 'last', 'maxidx']);
  if (!lowVar || !highVar) return null;

  const len = seq.obj.elements.length;
  if (lowVar.val < 0 || lowVar.val > len || highVar.val < -1 || highVar.val > len) return null;

  const midVar = pickInt(['mid', 'm', 'middle', 'mididx', 'guess']);
  const targetVar = pickVar(['target', 'key', 'search', 'find', 'x', 'val', 'item', 'goal']);

  // Guard against unrelated loops (require mid variable OR binary-search naming/midpoint math in code)
  const fileObj = getFile(findMatchingFile(frame.file, frame.file) || state.activeFile);
  const srcText = fileObj?.content || '';
  const looksLikeBinarySearch = Boolean(midVar)
    || /binary/i.test(frame.method || '')
    || /binary/i.test(srcText)
    || /\/\s*2\b|>>>\s*1\b/.test(srcText);
  if (!looksLikeBinarySearch) return null;

  return {
    arrId: String(seq.id),
    arrName: seq.name,
    elements: seq.obj.elements,
    low: lowVar.val,
    lowName: lowVar.name,
    high: highVar.val,
    highName: highVar.name,
    mid: midVar ? midVar.val : null,
    midName: midVar ? midVar.name : null,
    targetDisplay: targetVar ? formatValueShort(targetVar.value) : null,
    targetComp: targetVar ? parseComparableVal(targetVar.value) : null,
  };
}

function renderBinarySearch(prev, curr) {
  let ctx = extractBinarySearchContext(curr);
  let returnedResult = null;

  if (!ctx && prev && curr.returned?.length) {
    const prevCtx = extractBinarySearchContext(prev);
    const ret = curr.returned.find((r) => !r.isVoid);
    if (prevCtx && ret) {
      ctx = prevCtx;
      returnedResult = Number(ret.value);
    }
  }

  if (!ctx) {
    els.bsearchHero.innerHTML = '';
    return null;
  }

  const len = ctx.elements.length;
  const emptyWindow = ctx.low > ctx.high;
  const activeMid = (ctx.mid !== null && ctx.mid >= ctx.low && ctx.mid <= ctx.high && ctx.mid >= 0 && ctx.mid < len) || (returnedResult !== null && ctx.mid !== null && ctx.mid >= 0 && ctx.mid < len)
    ? ctx.mid
    : null;
  let midComp = null;
  let isMatch = false;

  if (activeMid !== null) {
    midComp = parseComparableVal(ctx.elements[activeMid]);
    if (ctx.targetComp !== null && midComp === ctx.targetComp) {
      isMatch = true;
    }
  }
  if (returnedResult !== null && Number.isFinite(returnedResult) && returnedResult >= 0 && returnedResult < len) {
    isMatch = true;
  }

  els.bsearchHero.innerHTML = '';

  // Floating mid pill above the active midpoint
  if (activeMid !== null) {
    const midBanner = document.createElement('div');
    midBanner.className = 'bsearch-mid-banner';
    const midDisp = formatValueShort(ctx.elements[activeMid]);
    midBanner.innerHTML = `
      <span class="bsearch-mid-pill">${escapeHtml(ctx.midName)} = ${activeMid} → ${escapeHtml(midDisp)}</span>
      <span class="bsearch-mid-arrow" aria-hidden="true">↓</span>
    `;
    els.bsearchHero.appendChild(midBanner);
  }

  // Row: "arr =" + Tiles with top indices and bottom left/right pointer tags
  const rowWrap = document.createElement('div');
  rowWrap.className = 'bsearch-row-wrap';

  const arrLabel = document.createElement('div');
  arrLabel.className = 'bsearch-arr-label';
  arrLabel.textContent = `${ctx.arrName} =`;
  rowWrap.appendChild(arrLabel);

  const cellsRow = document.createElement('div');
  cellsRow.className = 'bsearch-cells-row';

  for (let i = 0; i < len; i++) {
    const col = document.createElement('div');
    col.className = 'bsearch-col';

    const topIdx = document.createElement('div');
    topIdx.className = 'bsearch-top-idx';
    topIdx.textContent = String(i);
    col.appendChild(topIdx);

    const inRange = i >= ctx.low && i <= ctx.high;
    const tile = document.createElement('div');
    let cls = 'bsearch-tile';
    if ((isMatch && i === activeMid) || (returnedResult === i)) {
      cls += ' is-found';
    } else if (i === activeMid && inRange) {
      cls += ' is-mid';
    } else if (inRange) {
      cls += ' is-active-range';
    } else {
      cls += ' is-eliminated';
    }
    tile.className = cls;
    tile.textContent = formatValueShort(ctx.elements[i]);
    col.appendChild(tile);

    const ptrs = document.createElement('div');
    ptrs.className = 'bsearch-bottom-ptrs';
    if (i === ctx.low) {
      const lTag = document.createElement('span');
      lTag.className = 'ptr-tag is-left';
      lTag.textContent = `↑ ${ctx.lowName} = ${ctx.low}`;
      ptrs.appendChild(lTag);
    }
    if (i === ctx.high) {
      const rTag = document.createElement('span');
      rTag.className = 'ptr-tag is-right';
      rTag.textContent = `↑ ${ctx.highName} = ${ctx.high}`;
      ptrs.appendChild(rTag);
    }
    col.appendChild(ptrs);
    cellsRow.appendChild(col);
  }

  rowWrap.appendChild(cellsRow);
  els.bsearchHero.appendChild(rowWrap);

  // Comparison Bubble + Update Outcome Pill
  const cmpBox = document.createElement('div');
  cmpBox.className = 'bsearch-compare-box';

  if (returnedResult !== null && Number.isFinite(returnedResult)) {
    const outPill = document.createElement('div');
    outPill.className = `bsearch-outcome-pill${returnedResult < 0 ? ' is-miss' : ''}`;
    outPill.textContent = returnedResult >= 0
      ? `Found! Returned index ${returnedResult}`
      : `Not found — returned -1 (empty window)`;
    cmpBox.appendChild(outPill);
  } else if (emptyWindow) {
    const outPill = document.createElement('div');
    outPill.className = 'bsearch-outcome-pill is-miss';
    outPill.textContent = `Window empty (${ctx.lowName}=${ctx.low} > ${ctx.highName}=${ctx.high}) → target not found`;
    cmpBox.appendChild(outPill);
  } else if (activeMid !== null) {
    const midDisp = formatValueShort(ctx.elements[activeMid]);
    if (ctx.targetDisplay !== null) {
      const cmpPill = document.createElement('div');
      cmpPill.className = 'bsearch-cmp-pill';
      if (isMatch) {
        cmpPill.textContent = `${midDisp} == ${ctx.targetDisplay} ?`;
      } else if (typeof midComp === 'number' && typeof ctx.targetComp === 'number') {
        cmpPill.textContent = midComp < ctx.targetComp
          ? `${midDisp} < ${ctx.targetDisplay} ?`
          : `${midDisp} > ${ctx.targetDisplay} ?`;
      } else {
        cmpPill.textContent = `Compare ${midDisp} with ${ctx.targetDisplay}`;
      }
      cmpBox.appendChild(cmpPill);
    }

    const outPill = document.createElement('div');
    if (isMatch) {
      outPill.className = 'bsearch-outcome-pill';
      outPill.textContent = `Yes → Match found at index ${activeMid}!`;
    } else if (ctx.targetComp !== null && typeof midComp === 'number' && typeof ctx.targetComp === 'number') {
      if (midComp < ctx.targetComp) {
        outPill.className = 'bsearch-outcome-pill';
        outPill.textContent = `Yes → Update ${ctx.lowName} = ${ctx.midName} + 1 = ${activeMid + 1}`;
      } else {
        outPill.className = 'bsearch-outcome-pill is-right';
        outPill.textContent = `Search left half → Update ${ctx.highName} = ${ctx.midName} - 1 = ${activeMid - 1}`;
      }
    } else {
      outPill.className = 'bsearch-outcome-pill';
      outPill.textContent = `Checking window [${ctx.low}..${ctx.high}]`;
    }
    cmpBox.appendChild(outPill);
  } else {
    const outPill = document.createElement('div');
    outPill.className = 'bsearch-outcome-pill';
    outPill.textContent = `Active search window: [${ctx.low}..${ctx.high}]`;
    cmpBox.appendChild(outPill);
  }

  els.bsearchHero.appendChild(cmpBox);
  return ctx.arrId;
}

function renderMetaspace(prev, curr) {
  const classes = curr.classes || [];
  const statics = curr.statics || [];
  // Show Metaspace only when needed (static variables exist OR multiple classes are loaded)
  if (statics.length === 0 && classes.length <= 1) {
    els.metaspaceContainer.innerHTML = '';
    return false;
  }

  els.metaspaceCountBadge.textContent = String(classes.length);

  const prevClassNames = new Set((prev?.classes || []).map((c) => c.fullName || c.name));
  const prevStaticMap = new Map((prev?.statics || []).map((s) => [`${s.className}.${s.name}`, s.value]));

  const frag = document.createDocumentFragment();
  for (const cls of classes) {
    const clsStatics = statics.filter((s) => s.className === cls.name);
    if (clsStatics.length === 0 && classes.length <= 1) continue;

    const clsKey = cls.fullName || cls.name;
    const isNew = prev && !prevClassNames.has(clsKey);

    const card = document.createElement('div');
    card.className = `meta-card${isNew ? ' is-new' : ''}`;
    card.title = cls.methods?.length ? `Methods in Metaspace: ${cls.methods.join(', ')}` : 'Loaded in Metaspace';

    const header = document.createElement('div');
    header.className = 'meta-header';
    header.innerHTML = `
      <span class="meta-title">class ${escapeHtml(cls.name)}</span>
      <span class="heap-id-badge">${isNew ? 'LOADED' : 'Metaspace'}</span>
    `;
    card.appendChild(header);

    if (clsStatics.length > 0) {
      const grid = document.createElement('div');
      grid.className = 'vars-grid';
      for (const st of clsStatics) {
        const prevV = prevStaticMap.get(`${st.className}.${st.name}`);
        const changed = prevV && valueSignature(prevV) !== valueSignature(st.value);
        grid.appendChild(createVarBox({ name: `static ${st.name}`, type: st.type, value: st.value }, changed ? prevV : null, 'Metaspace'));
      }
      card.appendChild(grid);
    }

    frag.appendChild(card);
  }

  els.metaspaceContainer.innerHTML = '';
  els.metaspaceContainer.appendChild(frag);
  return true;
}

function renderStringPool(prev, curr) {
  const activeStrings = new Map();

  const collectStr = (val, userLabel) => {
    if (val?.kind === 'string' && val.id != null) {
      const k = String(val.id);
      if (!activeStrings.has(k)) {
        activeStrings.set(k, { id: k, display: val.display, users: [] });
      }
      activeStrings.get(k).users.push(userLabel);
    }
  };

  for (const f of curr.frames || []) {
    for (const lv of f.locals || []) {
      collectStr(lv.value, `${formatMethodLabel(f)} → ${lv.name}`);
    }
  }
  for (const st of curr.statics || []) {
    collectStr(st.value, `${st.className}.${st.name}`);
  }
  for (const [id, obj] of Object.entries(curr.heap || {})) {
    for (const field of obj.fields || []) {
      collectStr(field.value, `${obj.type}#${id}.${field.name}`);
    }
    (obj.elements || []).forEach((el, idx) => collectStr(el, `${obj.type}#${id}[${idx}]`));
    (obj.entries || []).forEach((ent) => {
      collectStr(ent.key, `${obj.type}#${id} key`);
      collectStr(ent.value, `${obj.type}#${id} val`);
    });
  }

  if (activeStrings.size === 0) {
    els.stringPoolContainer.innerHTML = '';
    return false;
  }

  els.stringCountBadge.textContent = String(activeStrings.size);

  const prevStrIds = new Set();
  if (prev) {
    const scanPrev = (v) => { if (v?.kind === 'string' && v.id != null) prevStrIds.add(String(v.id)); };
    for (const f of prev.frames || []) for (const lv of f.locals || []) scanPrev(lv.value);
    for (const st of prev.statics || []) scanPrev(st.value);
    for (const obj of Object.values(prev.heap || {})) {
      for (const field of obj.fields || []) scanPrev(field.value);
      for (const el of obj.elements || []) scanPrev(el);
      for (const ent of obj.entries || []) { scanPrev(ent.key); scanPrev(ent.value); }
    }
  }

  const frag = document.createDocumentFragment();
  for (const [id, info] of activeStrings.entries()) {
    const isNew = prev && !prevStrIds.has(id);
    const origin = state.allocOrigins.string.get(id);
    const card = document.createElement('div');
    card.className = `string-card${isNew ? ' is-new' : ''}`;
    card.dataset.stringId = id;
    card.title = `${origin?.file ? `Created at ${origin.file}:${origin.line} • ` : ''}Used by: ${info.users.join(', ')}`;
    card.innerHTML = `
      <span class="string-val">${escapeHtml(info.display)}</span>
      <span class="heap-id-badge">#${id}</span>
    `;
    frag.appendChild(card);
  }

  els.stringPoolContainer.innerHTML = '';
  els.stringPoolContainer.appendChild(frag);
  return true;
}

function highlightStringTarget(id, active) {
  const card = els.stringPoolContainer.querySelector(`[data-string-id="${id}"]`);
  if (card) card.classList.toggle('highlight-target', active);
}

function createVarBox(lv, prevVal, frameZone = 'Stack Frame') {
  const val = lv.value;
  const box = document.createElement('div');
  box.className = `var-box ${getTypeColorClass(val, lv.type)}${prevVal ? ' changed' : ''}`;

  const left = document.createElement('div');
  left.className = 'var-left';
  left.innerHTML = `<span class="var-name">${escapeHtml(lv.name)}</span><span class="var-type-tag">${escapeHtml(lv.type)}</span>`;
  box.appendChild(left);

  const right = document.createElement('div');
  right.className = 'var-right';

  const valDiv = document.createElement('div');
  valDiv.className = 'var-val';

  if (val?.kind === 'ref') {
    const cInfo = getObjectColorInfo(val.id);
    const anchor = document.createElement('span');
    anchor.className = 'ref-anchor';
    anchor.dataset.refSource = 'stack';
    anchor.dataset.refTarget = String(val.id);
    anchor.style.color = cInfo.color;
    anchor.innerHTML = `<span class="ref-dot"></span><span>${escapeHtml(val.type)}#${val.id}</span>`;
    anchor.addEventListener('mouseenter', () => highlightHeapTarget(val.id, true));
    anchor.addEventListener('mouseleave', () => highlightHeapTarget(val.id, false));
    valDiv.appendChild(anchor);
    box.style.setProperty('--ref-color', cInfo.color);
  } else if (val?.kind === 'string' && val.id != null) {
    valDiv.textContent = formatValueShort(val);
    box.addEventListener('mouseenter', () => highlightStringTarget(val.id, true));
    box.addEventListener('mouseleave', () => highlightStringTarget(val.id, false));
  } else {
    valDiv.textContent = formatValueShort(val);
  }
  right.appendChild(valDiv);

  if (prevVal) {
    const diff = document.createElement('span');
    diff.className = 'var-diff';
    diff.textContent = `was ${formatValueShort(prevVal)}`;
    right.appendChild(diff);
  }
  box.appendChild(right);
  return box;
}

function getTypeColorClass(val, typeName) {
  if (!val) return '';
  if (val.kind === 'ref') return 'type-ref';
  if (val.kind === 'string' || typeName === 'String' || typeName === 'char') return 'type-str';
  if (typeName === 'boolean' || typeName === 'Boolean') return 'type-bool';
  return 'type-num';
}

function collectIncomingPointers(curr) {
  const map = new Map(); // heapId -> string[]
  const add = (id, label) => {
    const key = String(id);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(label);
  };
  for (const f of curr.frames || []) {
    for (const lv of f.locals || []) {
      if (lv.value?.kind === 'ref') {
        add(lv.value.id, `${formatMethodLabel(f)} → ${lv.name}`);
      }
    }
  }
  for (const [id, obj] of Object.entries(curr.heap || {})) {
    for (const field of obj.fields || []) {
      if (field.value?.kind === 'ref') {
        add(field.value.id, `${obj.type}#${id}.${field.name}`);
      }
    }
    (obj.elements || []).forEach((el, idx) => {
      if (el?.kind === 'ref') {
        add(el.id, `${obj.type}#${id}[${idx}]`);
      }
    });
  }
  return map;
}

function renderHeapObjects(prev, curr, excludeId = null) {
  const heapEntries = Object.entries(curr.heap || {}).filter(([id, obj]) => {
    if (excludeId && id === String(excludeId)) return false;
    if (obj.kind === 'array' && obj.type === 'String[]' && obj.length === 0) {
      const topMain = curr.frames?.[0];
      const onlyArgs = topMain?.locals?.some((l) => l.name === 'args' && l.value?.id === Number(id));
      if (onlyArgs) return false;
    }
    return true;
  });

  if (heapEntries.length === 0) {
    els.heapContainer.innerHTML = '';
    return false;
  }

  els.heapCountBadge.textContent = String(heapEntries.length);

  const incomingMap = collectIncomingPointers(curr);
  const prevHeap = prev?.heap || {};
  const frag = document.createDocumentFragment();

  for (const [id, obj] of heapEntries) {
    const oldObj = prevHeap[id];
    const isNew = prev && !oldObj;

    const alloc = state.allocOrigins.heap.get(id);
    const ptrs = incomingMap.get(id) || [];
    const cInfo = getObjectColorInfo(id);

    const card = document.createElement('div');
    card.className = `heap-card${isNew ? ' is-new' : ''}`;
    card.dataset.heapId = id;
    card.style.setProperty('--obj-color', cInfo.color);
    card.title = [
      alloc?.file ? `Allocated in Heap at ${alloc.file}:${alloc.line} (${alloc.method}())` : 'Allocated in Heap Memory',
      ptrs.length ? `Pointed to by: ${ptrs.join(', ')}` : null,
    ].filter(Boolean).join(' • ');
    card.addEventListener('mouseenter', () => highlightHeapTarget(id, true));
    card.addEventListener('mouseleave', () => highlightHeapTarget(id, false));

    const header = document.createElement('div');
    header.className = 'heap-card-header';
    const allocBadge = isNew && alloc?.file ? `NEW • ${alloc.file}:${alloc.line}` : `#${id}`;
    const sharedPill = ptrs.length > 1 ? `<span class="shared-badge">Shared ×${ptrs.length}</span>` : '';
    header.innerHTML = `
      <span class="heap-type">${escapeHtml(obj.type)}${obj.length !== undefined ? ` (${obj.length})` : ''}${sharedPill}</span>
      <span class="heap-id-badge">${escapeHtml(allocBadge)}</span>
    `;
    card.appendChild(header);

    if (obj.kind === 'array' || obj.kind === 'list' || obj.kind === 'set') {
      const row = document.createElement('div');
      row.className = 'train-row';
      const elems = obj.elements || [];
      if (elems.length === 0) {
        row.innerHTML = '<span style="font-size:11.5px;color:var(--text-muted)">Empty (0 items)</span>';
      } else {
        elems.forEach((ev, idx) => {
          const oldEl = oldObj?.elements?.[idx];
          const changed = oldObj && (!oldEl || valueSignature(oldEl) !== valueSignature(ev));
          const car = document.createElement('div');
          car.className = `train-car${changed ? ' changed' : ''}`;

          const idxSpan = document.createElement('span');
          idxSpan.className = 'train-idx';
          idxSpan.textContent = obj.kind === 'set' ? 'item' : `[${idx}]`;
          car.appendChild(idxSpan);

          const valSpan = document.createElement('span');
          valSpan.className = 'train-val';
          if (ev?.kind === 'ref') {
            const rc = getObjectColorInfo(ev.id).color;
            valSpan.innerHTML = `<span class="ref-anchor" style="color:${rc}" data-ref-source="heap" data-ref-target="${ev.id}"><span class="ref-dot"></span>#${ev.id}</span>`;
          } else {
            valSpan.textContent = formatValueShort(ev);
          }
          car.appendChild(valSpan);
          row.appendChild(car);
        });
      }
      card.appendChild(row);
    } else if (obj.kind === 'map') {
      const table = document.createElement('div');
      table.className = 'map-table';
      const entries = obj.entries || [];
      if (entries.length === 0) {
        table.innerHTML = '<span style="font-size:11.5px;color:var(--text-muted)">Empty {}</span>';
      } else {
        for (const ent of entries) {
          const r = document.createElement('div');
          r.className = 'map-row';
          const kSpan = document.createElement('span');
          kSpan.className = 'map-key';
          kSpan.textContent = formatValueShort(ent.key);
          const arrow = document.createElement('span');
          arrow.textContent = '→';
          const vSpan = document.createElement('span');
          if (ent.value?.kind === 'ref') {
            const rc = getObjectColorInfo(ent.value.id).color;
            vSpan.innerHTML = `<span class="ref-anchor" style="color:${rc}" data-ref-source="heap" data-ref-target="${ent.value.id}"><span class="ref-dot"></span>${escapeHtml(ent.value.type)}#${ent.value.id}</span>`;
          } else {
            vSpan.textContent = formatValueShort(ent.value);
          }
          r.appendChild(kSpan);
          r.appendChild(arrow);
          r.appendChild(vSpan);
          table.appendChild(r);
        }
      }
      card.appendChild(table);
    } else {
      const list = document.createElement('div');
      list.className = 'fields-list';
      const fields = obj.fields || [];
      if (fields.length === 0) {
        list.innerHTML = '<span style="font-size:11.5px;color:var(--text-muted)">No instance fields</span>';
      } else {
        const oldFieldMap = oldObj?.fields ? new Map(oldObj.fields.map((f) => [f.name, f.value])) : null;
        for (const f of fields) {
          const ov = oldFieldMap ? oldFieldMap.get(f.name) : null;
          const changed = oldFieldMap && (!ov || valueSignature(ov) !== valueSignature(f.value));

          const row = document.createElement('div');
          row.className = `field-row${changed ? ' changed' : ''}`;

          const nameSpan = document.createElement('span');
          nameSpan.className = 'field-name';
          nameSpan.textContent = f.name;
          row.appendChild(nameSpan);

          const valSpan = document.createElement('span');
          if (f.value?.kind === 'ref') {
            const rc = getObjectColorInfo(f.value.id).color;
            valSpan.innerHTML = `<span class="ref-anchor" style="color:${rc}" data-ref-source="heap" data-ref-target="${f.value.id}"><span class="ref-dot"></span>${escapeHtml(f.value.type)}#${f.value.id}</span>`;
          } else {
            valSpan.textContent = formatValueShort(f.value);
          }
          row.appendChild(valSpan);
          list.appendChild(row);
        }
      }
      card.appendChild(list);
    }

    frag.appendChild(card);
  }

  els.heapContainer.innerHTML = '';
  els.heapContainer.appendChild(frag);

  els.heapContainer.querySelectorAll('.ref-anchor[data-ref-target]').forEach((anchor) => {
    const tid = anchor.dataset.refTarget;
    anchor.addEventListener('mouseenter', (e) => {
      e.stopPropagation();
      highlightHeapTarget(tid, true);
    });
    anchor.addEventListener('mouseleave', (e) => {
      e.stopPropagation();
      highlightHeapTarget(tid, false);
    });
  });
  return true;
}

function highlightHeapTarget(id, active) {
  const card = els.rightMemoryCol.querySelector(`[data-heap-id="${id}"]`);
  if (card) card.classList.toggle('highlight-target', active);

  const paths = els.arrowLayer.querySelectorAll('path');
  paths.forEach((p) => {
    if (!active) {
      p.classList.remove('dimmed', 'spotlight');
    } else if (p.dataset.targetId === String(id)) {
      p.classList.add('spotlight');
      p.classList.remove('dimmed');
    } else {
      p.classList.add('dimmed');
      p.classList.remove('spotlight');
    }
  });
}

// Clean SVG Bezier arrows routed through dedicated middle/right gutters so they never overlap text
function drawReferenceArrows(animateNew = false) {
  const wrap = els.memoryZoomWrap || els.memoryStage;
  const z = state.panelZoom.stage || 1;
  const wrapRect = wrap.getBoundingClientRect();
  if (wrapRect.width === 0 || wrapRect.height === 0) return;

  const svg = els.arrowLayer;
  const existingNew = new Set();
  if (!animateNew) {
    svg.querySelectorAll('path.is-new-arrow').forEach((p) => {
      if (p.dataset.refKey) existingNew.add(p.dataset.refKey);
    });
  }
  svg.querySelectorAll('path').forEach((p) => p.remove());

  svg.setAttribute('width', wrap.offsetWidth);
  svg.setAttribute('height', wrap.offsetHeight);

  const stackColEl = els.memoryStage.querySelector('.stack-column');
  const stackColRight = stackColEl
    ? (stackColEl.getBoundingClientRect().right - wrapRect.left) / z
    : 0;

  const sources = els.memoryStage.querySelectorAll('[data-ref-target]');

  let stackArrowIdx = 0;
  let heapArrowIdx = 0;
  const nextRefKeys = new Set();

  sources.forEach((srcEl) => {
    const targetId = srcEl.dataset.refTarget;
    const targetEl = els.rightMemoryCol.querySelector(`[data-heap-id="${targetId}"]`);
    if (!targetEl) return;

    const sRect = srcEl.getBoundingClientRect();
    const tRect = targetEl.getBoundingClientRect();
    const fromHeap = srcEl.dataset.refSource === 'heap';
    const cInfo = getObjectColorInfo(targetId);
    const refKey = `${fromHeap ? 'H' : 'S'}:${srcEl.textContent.trim()}->${targetId}`;
    nextRefKeys.add(refKey);
    const isNewArrow = animateNew ? !state.prevRefKeys.has(refKey) : existingNew.has(refKey);

    let d;
    if (fromHeap) {
      // Route along dedicated right gutter with per-object lane separation
      const x1 = (sRect.right - wrapRect.left) / z + 4;
      const y1 = (sRect.top + sRect.height / 2 - wrapRect.top) / z;
      const x2 = (tRect.right - wrapRect.left) / z + 2;
      const y2 = (tRect.top - wrapRect.top) / z + 16;
      const laneOffset = 12 + (heapArrowIdx % 5) * 6;
      const arcX = Math.max(x1, x2) + laneOffset;
      d = `M ${x1} ${y1} C ${arcX} ${y1}, ${arcX} ${y2}, ${x2} ${y2}`;
      heapArrowIdx++;
    } else {
      // Exit from the right edge of the var-box, travel through the open 44px middle channel
      const varBox = srcEl.closest('.var-box') || srcEl;
      const vRect = varBox.getBoundingClientRect();
      const x1 = (Math.max(vRect.right, sRect.right) - wrapRect.left) / z + 2;
      const y1 = (vRect.top + vRect.height / 2 - wrapRect.top) / z;
      const x2 = (tRect.left - wrapRect.left) / z - 2;
      const y2 = (tRect.top - wrapRect.top) / z + 16 + (stackArrowIdx % 4) * 6;
      const channelMid = Math.max(x1 + 10, stackColRight + 10 + (cInfo.palIdx % 4) * 7);
      d = `M ${x1} ${y1} C ${channelMid} ${y1}, ${x2 - 20} ${y2}, ${x2} ${y2}`;
      stackArrowIdx++;
    }

    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    path.dataset.targetId = targetId;
    path.dataset.refKey = refKey;
    path.style.stroke = cInfo.color;
    path.setAttribute('class', `ref-arrow-path ${fromHeap ? 'from-heap' : 'from-stack'}${isNewArrow ? ' is-new-arrow' : ''}`);
    path.setAttribute('marker-end', `url(#${cInfo.markerId})`);
    svg.appendChild(path);
  });

  if (animateNew) {
    state.prevRefKeys = nextRefKeys;
  }
}

function renderStackDetailView(prev, curr) {
  els.stackDetailView.innerHTML = '';
  const frames = curr.frames || [];
  if (frames.length === 0) {
    els.stackDetailView.innerHTML = '<div class="empty-hint">No active stack frames.</div>';
    return;
  }
  for (let i = frames.length - 1; i >= 0; i--) {
    const f = frames[i];
    const isTop = i === frames.length - 1;
    if (f.isUser === false) {
      const bridge = document.createElement('div');
      bridge.className = 'bridge-frame';
      bridge.textContent = `via ${formatMethodLabel(f)}`;
      els.stackDetailView.appendChild(bridge);
      continue;
    }
    const card = document.createElement('div');
    card.className = `frame-card ${isTop ? 'active-frame' : 'inactive-frame'}${state.inspectedFrameIdx === i ? ' inspected-frame' : ''}`;
    card.title = isTop ? 'Currently running frame' : 'Click to inspect caller line & variables';
    card.innerHTML = `
      <div class="frame-header">
        <span class="frame-title">${escapeHtml(formatMethodLabel(f))}</span>
        <span class="frame-loc">${escapeHtml(f.file || '')}:${f.line} • ${isTop ? 'Active' : 'Waiting'}</span>
      </div>
    `;
    card.addEventListener('click', () => {
      state.inspectedFrameIdx = isTop ? null : i;
      const mf = findMatchingFile(f.file, f.file);
      if (mf && mf !== state.activeFile) {
        state.activeFile = mf;
        renderFileTabs();
      }
      renderDebugCodeView(curr);
      renderStackDetailView(prev, curr);
      renderBottomDock(prev, curr);
    });
    const grid = document.createElement('div');
    grid.className = 'vars-grid';
    const locals = (f.locals || []).filter((lv) => !(lv.name === 'args' && lv.value?.kind === 'ref' && curr.heap?.[lv.value.id]?.length === 0));
    for (const lv of locals) {
      grid.appendChild(createVarBox(lv, null));
    }
    card.appendChild(grid);
    els.stackDetailView.appendChild(card);
  }
}

function renderBottomDock(prev, curr) {
  renderConsoleOutput();

  // 1. Call Stack Dock Card
  const frames = curr.frames || [];
  const userFrames = frames.map((f, idx) => ({ f, idx })).filter(({ f }) => f.isUser !== false);
  els.dockStackBadge.textContent = String(userFrames.length);
  els.dockStackList.innerHTML = '';

  if (userFrames.length === 0) {
    els.dockStackList.innerHTML = '<span class="dock-placeholder">No active stack frames.</span>';
  } else {
    for (let k = userFrames.length - 1; k >= 0; k--) {
      const { f, idx } = userFrames[k];
      const isTop = idx === frames.length - 1;
      const isInspected = state.inspectedFrameIdx === idx;

      const row = document.createElement('div');
      row.className = `dock-stack-row${isTop ? ' is-active' : ''}${isInspected ? ' is-inspected' : ''}`;
      row.title = isTop ? 'Currently running method' : 'Click to inspect caller line & variables';
      row.innerHTML = `
        <span class="dock-stack-name"><span class="dock-stack-dot"></span>${escapeHtml(formatMethodLabel(f))}</span>
        <span class="dock-stack-loc">${escapeHtml(f.file || '')}:${f.line}</span>
      `;
      row.addEventListener('click', () => {
        state.inspectedFrameIdx = isTop ? null : idx;
        const mf = findMatchingFile(f.file, f.file);
        if (mf && mf !== state.activeFile) {
          state.activeFile = mf;
          renderFileTabs();
        }
        renderDebugCodeView(curr);
        renderBottomDock(prev, curr);
      });
      els.dockStackList.appendChild(row);
    }
  }

  // 2. Variables Table Dock Card (shows inspected frame or top user frame)
  const targetIdx = state.inspectedFrameIdx !== null
    ? state.inspectedFrameIdx
    : (userFrames.length > 0 ? userFrames[userFrames.length - 1].idx : -1);
  const activeFrame = targetIdx >= 0 ? frames[targetIdx] : null;
  els.dockVarsFrame.textContent = activeFrame ? formatMethodLabel(activeFrame) : 'Active Frame';

  if (!activeFrame) {
    els.dockVarsWrap.innerHTML = '<span class="dock-placeholder">No variables in scope.</span>';
    return;
  }

  const locals = (activeFrame.locals || []).filter(
    (lv) => !(lv.name === 'args' && lv.value?.kind === 'ref' && curr.heap?.[lv.value.id]?.length === 0)
  );
  if (locals.length === 0) {
    els.dockVarsWrap.innerHTML = '<span class="dock-placeholder">No local variables declared in this frame yet.</span>';
    return;
  }

  const prevFrames = prev?.frames || [];
  const prevSameFrame = prevFrames[targetIdx]?.method === activeFrame.method ? prevFrames[targetIdx] : null;
  const prevMap = prevSameFrame ? new Map(prevSameFrame.locals.map((l) => [l.name, l.value])) : new Map();

  const table = document.createElement('table');
  table.className = 'vars-table';
  table.innerHTML = '<thead><tr><th>Variable</th><th>Value</th><th>Type</th></tr></thead>';
  const tbody = document.createElement('tbody');

  for (const lv of locals) {
    const oldVal = prevMap.get(lv.name);
    const changed = oldVal && valueSignature(oldVal) !== valueSignature(lv.value);
    const tr = document.createElement('tr');
    if (changed) tr.className = 'is-changed';

    const nameTd = document.createElement('td');
    nameTd.className = 'var-tbl-name';
    nameTd.textContent = lv.name;

    const valTd = document.createElement('td');
    valTd.textContent = formatDockValue(lv.value, curr.heap);
    if (lv.value?.kind === 'ref') {
      const refId = lv.value.id;
      const cInfo = getObjectColorInfo(refId);
      valTd.style.color = cInfo.color;
      valTd.style.fontWeight = '700';
      valTd.addEventListener('mouseenter', () => highlightHeapTarget(refId, true));
      valTd.addEventListener('mouseleave', () => highlightHeapTarget(refId, false));
    }
    if (changed) {
      const wasSpan = document.createElement('span');
      wasSpan.className = 'var-tbl-was';
      wasSpan.textContent = `(was ${formatValueShort(oldVal)})`;
      valTd.appendChild(wasSpan);
    }

    const typeTd = document.createElement('td');
    typeTd.className = 'var-tbl-type';
    typeTd.textContent = lv.type;

    tr.appendChild(nameTd);
    tr.appendChild(valTd);
    tr.appendChild(typeTd);
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  els.dockVarsWrap.innerHTML = '';
  els.dockVarsWrap.appendChild(table);
}

function formatDockValue(v, heap) {
  if (!v) return 'null';
  if (v.kind === 'ref') {
    const obj = heap?.[v.id];
    if (obj && (obj.kind === 'array' || obj.kind === 'list') && Array.isArray(obj.elements)) {
      const preview = obj.elements.slice(0, 12).map((el) => formatValueShort(el)).join(', ');
      return `[${preview}${obj.elements.length > 12 || obj.truncated ? ', ...' : ''}]`;
    }
    return `${v.type}#${v.id}`;
  }
  return v.display ?? 'null';
}

function openSearchModal() {
  els.searchModal.classList.remove('hidden');
  els.searchModalInput.value = '';
  renderSearchResults('');
  setTimeout(() => els.searchModalInput.focus(), 10);
}

function renderSearchResults(query) {
  const q = (query || '').trim().toLowerCase();
  const items = [];
  for (const ex of EXAMPLES) {
    items.push({ kind: 'Example', title: ex.title, sub: ex.description, action: () => {
      setWorkspaceMode('sandbox');
      els.exampleSelect.value = ex.id;
      loadExample(ex.id);
    } });
  }
  for (const l of LESSONS) {
    items.push({ kind: `Lesson ${l.number}`, title: l.title, sub: l.summary, action: () => {
      setWorkspaceMode('lessons');
      loadLesson(l.id);
    } });
  }
  const concepts = [
    { title: 'Call Stack & Frames', sub: 'How method calls push and pop frames' },
    { title: 'Heap Memory & Objects', sub: 'Where arrays and new objects live (#id arrows)' },
    { title: 'String Pool', sub: 'How Java reuses string literals cleanly' },
    { title: 'Metaspace & Static', sub: 'Loaded classes and shared static fields' },
  ];
  for (const c of concepts) {
    items.push({ kind: 'Concept', title: c.title, sub: c.sub, action: () => els.guideModal.classList.remove('hidden') });
  }

  const filtered = q
    ? items.filter((it) => it.title.toLowerCase().includes(q) || it.sub.toLowerCase().includes(q) || it.kind.toLowerCase().includes(q))
    : items.slice(0, 10);

  els.searchResults.innerHTML = '';
  for (const it of filtered) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'search-hit';
    btn.innerHTML = `
      <div><strong>${escapeHtml(it.title)}</strong><div style="font-size:11.5px;color:var(--text-muted)">${escapeHtml(it.sub)}</div></div>
      <span class="search-hit-kind">${escapeHtml(it.kind)}</span>
    `;
    btn.addEventListener('click', () => {
      els.searchModal.classList.add('hidden');
      it.action();
    });
    els.searchResults.appendChild(btn);
  }
}

function renderConsoleOutput() {
  const steps = state.trace.steps;
  let priorOut = '';
  let priorErr = '';
  for (let i = 0; i < state.stepIdx; i++) {
    if (steps[i].stdout) priorOut += steps[i].stdout;
    if (steps[i].stderr) priorErr += steps[i].stderr;
  }

  const curr = steps[state.stepIdx];
  const currOut = curr.stdout || '';
  const currErr = curr.stderr || '';

  let trailingOut = '';
  let trailingErr = '';
  if (state.stepIdx === steps.length - 1) {
    trailingOut = state.trace.trailingStdout || '';
    trailingErr = state.trace.trailingStderr || '';
  }

  const totalOut = priorOut + currOut + trailingOut;
  const totalErr = priorErr + currErr + trailingErr;

  if (!totalOut && !totalErr) {
    els.consoleStatus.textContent = '';
    els.copyOutputBtn.classList.add('hidden');
    els.consoleOutput.innerHTML = '<span class="dock-placeholder">No output yet at this step...</span>';
    return;
  }

  els.copyOutputBtn.classList.remove('hidden');
  els.consoleStatus.textContent = currOut || trailingOut ? 'Updated' : '';
  let html = escapeHtml(priorOut);
  if (currOut + trailingOut) {
    html += `<span class="console-new">${escapeHtml(currOut + trailingOut)}</span>`;
  }
  if (totalErr) {
    html += `<span class="console-err">${escapeHtml(totalErr)}</span>`;
  }
  els.consoleOutput.innerHTML = html;
  els.consoleOutput.scrollTop = els.consoleOutput.scrollHeight;
}

function formatMethodLabel(frame) {
  if (!frame) return '';
  const shortCls = (frame.className || '').split('.').pop();
  if (frame.method === '<init>') return `new ${shortCls}()`;
  if (frame.method && frame.method.startsWith('lambda$')) return `${shortCls}.lambda()`;
  return `${shortCls}.${frame.method}()`;
}

function formatValueShort(v) {
  if (!v) return 'null';
  if (v.kind === 'ref') return `${v.type}#${v.id}`;
  return v.display ?? 'null';
}

function valueSignature(v) {
  if (!v) return 'null';
  if (v.kind === 'ref') return `ref:${v.id}`;
  return `${v.kind}:${v.display}`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function applyAllPanelZooms() {
  for (const panel of Object.keys(DEFAULT_PANEL_ZOOM)) {
    applyPanelZoom(panel);
  }
}

function applyPanelZoom(panel) {
  const z = state.panelZoom[panel] || 1;
  const zStr = String(z);
  if (panel === 'code') {
    els.editorContainer.style.zoom = zStr;
    els.debugCodeView.style.zoom = zStr;
  } else if (panel === 'stage') {
    els.bsearchHero.style.zoom = zStr;
    if (els.memoryZoomWrap) els.memoryZoomWrap.style.zoom = zStr;
    els.stackDetailView.style.zoom = zStr;
    els.explainDetailView.style.zoom = zStr;
    requestAnimationFrame(() => drawReferenceArrows(false));
  } else if (panel === 'console') {
    els.consoleOutput.style.zoom = zStr;
  } else if (panel === 'stack') {
    els.dockStackList.style.zoom = zStr;
  } else if (panel === 'variables') {
    els.dockVarsWrap.style.zoom = zStr;
  }

  document.querySelectorAll(`.panel-zoom[data-panel="${panel}"]`).forEach((wrap) => {
    wrap.classList.toggle('is-zoomed', Math.abs(z - 1) > 0.01);
    const valBtn = wrap.querySelector('.pz-val');
    if (valBtn) valBtn.textContent = `${Math.round(z * 100)}%`;
  });
}

function adjustPanelZoom(panel, stepDir) {
  if (!panel || !(panel in DEFAULT_PANEL_ZOOM)) return;
  let next = stepDir === 0
    ? 1
    : Math.round(((state.panelZoom[panel] || 1) + stepDir * 0.1) * 10) / 10;
  next = Math.max(0.7, Math.min(1.6, next));
  if (next === state.panelZoom[panel]) return;
  state.panelZoom[panel] = next;
  savePanelZoom(state.panelZoom);
  applyPanelZoom(panel);
}

function bindPanelZoomControls() {
  document.querySelectorAll('.panel-zoom button').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const wrap = btn.closest('.panel-zoom');
      const panel = wrap?.dataset.panel;
      const dir = Number(btn.dataset.dir || 0);
      adjustPanelZoom(panel, dir);
    });
  });

  // Intercept Ctrl/Cmd + Wheel (including trackpad pinch-zoom) inside each window independently
  const wheelAccum = new Map();
  document.querySelectorAll('[data-zoom-panel]').forEach((section) => {
    const panel = section.dataset.panel || section.dataset.zoomPanel;
    section.addEventListener('wheel', (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      e.stopPropagation();
      const prev = wheelAccum.get(panel) || 0;
      const next = prev + e.deltaY;
      if (Math.abs(next) >= 18) {
        wheelAccum.set(panel, 0);
        adjustPanelZoom(panel, next < 0 ? 1 : -1);
      } else {
        wheelAccum.set(panel, next);
      }
    }, { passive: false });
  });
}

init();
