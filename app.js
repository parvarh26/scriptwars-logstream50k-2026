import { LOG_LEVELS, generateInitialLogs, startLogStream } from './generator.js';
import {
  MAX_DOM_POOL,
  ROW_HEIGHT,
  compileSearchMatcher,
  computeMatchScrollTop,
  getVisibleRange,
} from './log-engine.js';

const INITIAL_COUNT = 50000;
const STREAM_RATE = 25;
const SPARK_BUCKETS = 24;

const els = {
  totalLogsVal: document.getElementById('totalLogsVal'),
  filteredLogsVal: document.getElementById('filteredLogsVal'),
  domNodesVal: document.getElementById('domNodesVal'),
  sparklineCanvas: document.getElementById('sparklineCanvas'),
  levelButtons: Array.from(document.querySelectorAll('.level-btn')),
  searchInput: document.getElementById('searchInput'),
  regexToggleBtn: document.getElementById('regexToggleBtn'),
  regexErrorText: document.getElementById('regexErrorText'),
  matchCountText: document.getElementById('matchCountText'),
  prevMatchBtn: document.getElementById('prevMatchBtn'),
  nextMatchBtn: document.getElementById('nextMatchBtn'),
  streamStatusPill: document.getElementById('streamStatusPill'),
  streamToggleBtn: document.getElementById('streamToggleBtn'),
  logViewport: document.getElementById('logViewport'),
  logSpacer: document.getElementById('logSpacer'),
  logContent: document.getElementById('logContent'),
  jumpLatestBtn: document.getElementById('jumpLatestBtn'),
};

const sparkCtx = els.sparklineCanvas.getContext('2d');

const state = {
  allLogs: [],
  filteredIndices: [],
  matchFilteredPositions: [],
  activeMatchCursor: -1,
  enabledLevels: new Set(LOG_LEVELS),
  searchQuery: '',
  isRegex: false,
  matcher: compileSearchMatcher('', false),
  paused: false,
  autoScroll: true,
  programmaticTargetTop: null,
  lastScrollTop: 0,
  rafRenderPending: false,
  streamHandle: null,
  rowPool: [],
  activePoolCount: 0,
  sparkBins: Array(SPARK_BUCKETS).fill(0),
  sparkTickCount: 0,
  sparkTimer: null,
};

/**
 * Pre-allocates a fixed DOM pool of MAX_DOM_POOL (60) .log-row elements once.
 * Because nodes are strictly reused via this pool, document.querySelectorAll('.log-row').length
 * is guaranteed <= 60 regardless of log count or browser zoom level.
 */
function buildRowPool() {
  const frag = document.createDocumentFragment();
  for (let i = 0; i < MAX_DOM_POOL; i++) {
    const row = document.createElement('div');
    row.className = 'log-row';
    row.hidden = true;

    const idSpan = document.createElement('span');
    idSpan.className = 'log-id';

    const timeSpan = document.createElement('span');
    timeSpan.className = 'log-time';

    const lvlSpan = document.createElement('span');
    lvlSpan.className = 'log-level';

    const svcSpan = document.createElement('span');
    svcSpan.className = 'log-service';

    const msgSpan = document.createElement('span');
    msgSpan.className = 'log-msg';

    row.append(idSpan, timeSpan, lvlSpan, svcSpan, msgSpan);
    frag.appendChild(row);
    state.rowPool.push({
      row,
      idSpan,
      timeSpan,
      lvlSpan,
      svcSpan,
      msgSpan,
    });
  }
  els.logContent.appendChild(frag);
}

/**
 * Renders plain text safely with optional <mark> highlights (zero innerHTML / XSS safe).
 */
function renderSafeHighlighted(targetEl, text, matcher) {
  if (!matcher.active) {
    targetEl.textContent = text;
    return;
  }
  const ranges = matcher.findRanges(text);
  if (ranges.length === 0) {
    targetEl.textContent = text;
    return;
  }

  targetEl.textContent = '';
  const frag = document.createDocumentFragment();
  let cursor = 0;
  for (const [start, end] of ranges) {
    if (start > cursor) {
      frag.appendChild(document.createTextNode(text.slice(cursor, start)));
    }
    const mark = document.createElement('mark');
    mark.textContent = text.slice(start, end);
    frag.appendChild(mark);
    cursor = end;
  }
  if (cursor < text.length) {
    frag.appendChild(document.createTextNode(text.slice(cursor)));
  }
  targetEl.appendChild(frag);
}

function isLogSearchMatch(log) {
  if (!state.matcher.active) return false;
  return state.matcher.test(log.service) || state.matcher.test(log.message);
}

function rebuildFilteredAndMatches() {
  const filtered = [];
  const matches = [];
  const total = state.allLogs.length;

  for (let i = 0; i < total; i++) {
    const log = state.allLogs[i];
    if (!state.enabledLevels.has(log.level)) continue;
    const fIdx = filtered.length;
    filtered.push(i);
    if (isLogSearchMatch(log)) {
      matches.push(fIdx);
    }
  }

  state.filteredIndices = filtered;
  state.matchFilteredPositions = matches;
  state.activeMatchCursor = -1;
}

function updateStatsUI() {
  els.totalLogsVal.textContent = state.allLogs.length.toLocaleString();
  els.filteredLogsVal.textContent = state.filteredIndices.length.toLocaleString();
  els.domNodesVal.textContent = `${state.activePoolCount} / ${state.rowPool.length}`;

  if (!state.matcher.active) {
    els.matchCountText.textContent = '0 matches';
    els.prevMatchBtn.disabled = true;
    els.nextMatchBtn.disabled = true;
  } else {
    const totalMatches = state.matchFilteredPositions.length;
    if (totalMatches === 0) {
      els.matchCountText.textContent = '0 matches';
    } else if (state.activeMatchCursor >= 0) {
      els.matchCountText.textContent = `${state.activeMatchCursor + 1} / ${totalMatches}`;
    } else {
      els.matchCountText.textContent = `${totalMatches} matches`;
    }
    const hasMatches = totalMatches > 0;
    els.prevMatchBtn.disabled = !hasMatches;
    els.nextMatchBtn.disabled = !hasMatches;
  }

  els.jumpLatestBtn.hidden = state.autoScroll;
}

function drawSparkline() {
  if (!sparkCtx) return;
  const w = els.sparklineCanvas.width;
  const h = els.sparklineCanvas.height;
  sparkCtx.clearRect(0, 0, w, h);

  const bins = state.sparkBins;
  const maxVal = Math.max(4, ...bins);
  const barW = Math.max(2, Math.floor(w / bins.length) - 1);

  for (let i = 0; i < bins.length; i++) {
    const barH = Math.max(2, Math.round((bins[i] / maxVal) * (h - 4)));
    const x = i * (barW + 1);
    const y = h - barH;
    sparkCtx.fillStyle = bins[i] >= maxVal * 0.65 ? '#ef4444' : '#f59e0b';
    sparkCtx.fillRect(x, y, barW, barH);
  }
}

function renderViewport() {
  state.rafRenderPending = false;
  const totalFiltered = state.filteredIndices.length;
  els.logSpacer.style.height = `${totalFiltered * ROW_HEIGHT}px`;

  if (state.autoScroll) {
    const maxScroll = Math.max(0, totalFiltered * ROW_HEIGHT - els.logViewport.clientHeight);
    if (Math.abs(els.logViewport.scrollTop - maxScroll) > 1) {
      els.logViewport.scrollTop = maxScroll;
      state.programmaticTargetTop = els.logViewport.scrollTop;
      state.lastScrollTop = els.logViewport.scrollTop;
    }
  }

  const range = getVisibleRange(
    els.logViewport.scrollTop,
    els.logViewport.clientHeight || 480,
    ROW_HEIGHT,
    totalFiltered,
  );

  els.logContent.style.transform = `translate3d(0, ${range.offsetY}px, 0)`;

  const activeTargetFilteredIdx =
    state.activeMatchCursor >= 0
      ? state.matchFilteredPositions[state.activeMatchCursor]
      : -1;

  const sliceLen = Math.min(MAX_DOM_POOL, range.end - range.start);
  state.activePoolCount = sliceLen;

  for (let slot = 0; slot < MAX_DOM_POOL; slot++) {
    const poolItem = state.rowPool[slot];
    if (slot >= sliceLen) {
      poolItem.row.hidden = true;
      continue;
    }

    const filteredIdx = range.start + slot;
    const masterIdx = state.filteredIndices[filteredIdx];
    const log = state.allLogs[masterIdx];

    poolItem.row.hidden = false;
    poolItem.row.dataset.index = String(filteredIdx);
    poolItem.idSpan.textContent = `#${log.id}`;
    poolItem.timeSpan.textContent = log.time;
    poolItem.lvlSpan.textContent = log.level;
    poolItem.lvlSpan.className = `log-level lvl-${log.level}`;

    renderSafeHighlighted(poolItem.svcSpan, log.service, state.matcher);
    renderSafeHighlighted(poolItem.msgSpan, log.message, state.matcher);

    const matched = isLogSearchMatch(log);
    poolItem.row.classList.toggle('is-match', matched);
    poolItem.row.classList.toggle('is-active-match', filteredIdx === activeTargetFilteredIdx);
  }

  updateStatsUI();
}

function scheduleRender() {
  if (state.rafRenderPending) return;
  state.rafRenderPending = true;
  window.requestAnimationFrame(renderViewport);
}

function appendStreamLog(log) {
  if (state.paused) return;
  const masterIdx = state.allLogs.length;
  state.allLogs.push(log);

  if (log.level === 'ERROR' || log.level === 'WARN') {
    state.sparkTickCount += 1;
  }

  if (state.enabledLevels.has(log.level)) {
    const fIdx = state.filteredIndices.length;
    state.filteredIndices.push(masterIdx);
    if (isLogSearchMatch(log)) {
      state.matchFilteredPositions.push(fIdx);
      if (state.activeMatchCursor === -1) {
        state.activeMatchCursor = 0;
      }
    }
  }

  scheduleRender();
}

function jumpToMatch(direction) {
  const matches = state.matchFilteredPositions;
  if (matches.length === 0) return;

  if (state.activeMatchCursor < 0) {
    state.activeMatchCursor = direction > 0 ? 0 : matches.length - 1;
  } else {
    state.activeMatchCursor =
      (state.activeMatchCursor + direction + matches.length) % matches.length;
  }

  const targetFilteredIdx = matches[state.activeMatchCursor];
  const top = computeMatchScrollTop(
    targetFilteredIdx,
    ROW_HEIGHT,
    els.logViewport.clientHeight || 480,
    state.filteredIndices.length,
  );

  // Pause sticky auto-scroll while inspecting a historical search match
  state.autoScroll = false;
  els.logViewport.scrollTop = top;
  state.programmaticTargetTop = els.logViewport.scrollTop;
  state.lastScrollTop = els.logViewport.scrollTop;
  renderViewport();
}

function jumpToLatest() {
  state.autoScroll = true;
  const maxScroll = Math.max(0, state.filteredIndices.length * ROW_HEIGHT - els.logViewport.clientHeight);
  els.logViewport.scrollTop = maxScroll;
  state.programmaticTargetTop = els.logViewport.scrollTop;
  state.lastScrollTop = els.logViewport.scrollTop;
  renderViewport();
}

function refreshSearch() {
  state.searchQuery = els.searchInput.value;
  state.matcher = compileSearchMatcher(state.searchQuery, state.isRegex);

  if (state.matcher.error) {
    els.regexErrorText.hidden = false;
    els.regexErrorText.textContent = `Regex error: ${state.matcher.error}`;
  } else {
    els.regexErrorText.hidden = true;
    els.regexErrorText.textContent = '';
  }

  rebuildFilteredAndMatches();
  renderViewport();
}

function toggleStream() {
  state.paused = !state.paused;
  els.streamToggleBtn.setAttribute('aria-pressed', String(state.paused));
  els.streamToggleBtn.textContent = state.paused ? 'Resume Stream' : 'Pause Stream';
  els.streamStatusPill.classList.toggle('is-paused', state.paused);
  els.streamStatusPill.textContent = state.paused ? 'PAUSED' : `LIVE ${STREAM_RATE}/s`;

  if (state.paused && state.streamHandle) {
    state.streamHandle.stop();
    state.streamHandle = null;
    renderViewport();
  } else if (!state.paused && !state.streamHandle) {
    state.streamHandle = startLogStream({
      startSeq: state.allLogs.length,
      ratePerSec: STREAM_RATE,
      onLog: appendStreamLog,
    });
  }
}

function bindEvents() {
  els.logViewport.addEventListener('scroll', () => {
    const currentTop = els.logViewport.scrollTop;
    if (
      state.programmaticTargetTop !== null &&
      Math.abs(currentTop - state.programmaticTargetTop) <= 4
    ) {
      state.programmaticTargetTop = null;
      state.lastScrollTop = currentTop;
      scheduleRender();
      return;
    }

    state.programmaticTargetTop = null;
    const distanceFromBottom =
      els.logViewport.scrollHeight - (currentTop + els.logViewport.clientHeight);

    if (currentTop < state.lastScrollTop - 1 || distanceFromBottom > ROW_HEIGHT * 1.5) {
      state.autoScroll = false;
    } else if (distanceFromBottom <= ROW_HEIGHT * 1.5) {
      state.autoScroll = true;
    }

    state.lastScrollTop = currentTop;
    els.jumpLatestBtn.hidden = state.autoScroll;
    scheduleRender();
  });

  window.addEventListener('resize', scheduleRender);

  els.levelButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const level = btn.dataset.level;
      if (!level) return;
      if (state.enabledLevels.has(level)) {
        state.enabledLevels.delete(level);
        btn.classList.remove('is-active');
        btn.setAttribute('aria-pressed', 'false');
      } else {
        state.enabledLevels.add(level);
        btn.classList.add('is-active');
        btn.setAttribute('aria-pressed', 'true');
      }
      rebuildFilteredAndMatches();
      renderViewport();
    });
  });

  els.searchInput.addEventListener('input', refreshSearch);
  els.searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      jumpToMatch(event.shiftKey ? -1 : 1);
    }
  });

  els.regexToggleBtn.addEventListener('click', () => {
    state.isRegex = !state.isRegex;
    els.regexToggleBtn.classList.toggle('is-active', state.isRegex);
    els.regexToggleBtn.setAttribute('aria-pressed', String(state.isRegex));
    refreshSearch();
  });

  els.nextMatchBtn.addEventListener('click', () => jumpToMatch(1));
  els.prevMatchBtn.addEventListener('click', () => jumpToMatch(-1));
  els.streamToggleBtn.addEventListener('click', toggleStream);
  els.jumpLatestBtn.addEventListener('click', jumpToLatest);

  const cleanup = () => {
    if (state.streamHandle) {
      state.streamHandle.stop();
      state.streamHandle = null;
    }
    window.clearInterval(state.sparkTimer);
  };

  window.addEventListener('beforeunload', cleanup);
  window.addEventListener('pagehide', cleanup);
}

function init() {
  buildRowPool();
  state.allLogs = generateInitialLogs(INITIAL_COUNT);
  rebuildFilteredAndMatches();
  bindEvents();

  // Seed sparkline bins with historical cadence sample
  for (let i = 0; i < SPARK_BUCKETS; i++) {
    state.sparkBins[i] = 4 + (i % 5);
  }
  drawSparkline();

  state.sparkTimer = window.setInterval(() => {
    state.sparkBins.shift();
    state.sparkBins.push(state.sparkTickCount);
    state.sparkTickCount = 0;
    drawSparkline();
  }, 500);

  renderViewport();
  state.streamHandle = startLogStream({
    startSeq: INITIAL_COUNT,
    ratePerSec: STREAM_RATE,
    onLog: appendStreamLog,
  });
}

init();
