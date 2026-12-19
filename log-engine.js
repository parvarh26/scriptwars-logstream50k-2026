export const ROW_HEIGHT = 32;
export const MAX_DOM_POOL = 60;
export const DEFAULT_OVERSCAN = 5;

/**
 * Computes the virtualized window slice bounded strictly by maxPool (<= 60).
 * If zoom-out makes viewportHeight / rowHeight exceed maxPool, it clamps the window
 * directly around the visible top row so rendered DOM nodes never exceed 60.
 */
export function getVisibleRange(
  scrollTop,
  viewportHeight,
  rowHeight,
  totalCount,
  overscan = DEFAULT_OVERSCAN,
  maxPool = MAX_DOM_POOL,
) {
  if (totalCount <= 0) {
    return { start: 0, end: 0, offsetY: 0 };
  }

  const firstVisible = Math.max(0, Math.floor(scrollTop / rowHeight));
  const visibleRows = Math.max(1, Math.ceil(viewportHeight / rowHeight));

  if (visibleRows >= maxPool) {
    const start = Math.min(firstVisible, Math.max(0, totalCount - maxPool));
    const end = Math.min(totalCount, start + maxPool);
    return { start, end, offsetY: start * rowHeight };
  }

  const effectiveOverscan = Math.min(overscan, Math.floor((maxPool - visibleRows) / 2));
  const start = Math.max(0, firstVisible - effectiveOverscan);
  const windowSize = Math.min(maxPool, visibleRows + effectiveOverscan * 2);
  const end = Math.min(totalCount, start + windowSize);

  return {
    start,
    end,
    offsetY: start * rowHeight,
  };
}

/**
 * Compiles either a plain case-insensitive substring matcher or a Regex matcher.
 */
export function compileSearchMatcher(query, isRegex) {
  const trimmed = query.trim();
  if (!trimmed) {
    return { active: false, error: null, test: () => false, findRanges: () => [] };
  }

  if (isRegex) {
    try {
      const re = new RegExp(trimmed, 'i');
      const globalRe = new RegExp(trimmed, 'gi');
      return {
        active: true,
        error: null,
        test(text) {
          re.lastIndex = 0;
          return re.test(text);
        },
        findRanges(text) {
          const ranges = [];
          globalRe.lastIndex = 0;
          let m;
          let safety = 0;
          while ((m = globalRe.exec(text)) !== null && safety < 32) {
            safety += 1;
            if (m[0].length === 0) {
              globalRe.lastIndex += 1;
              continue;
            }
            ranges.push([m.index, m.index + m[0].length]);
          }
          return ranges;
        },
      };
    } catch (err) {
      return {
        active: false,
        error: err?.message || 'Invalid regular expression',
        test: () => false,
        findRanges: () => [],
      };
    }
  }

  const needle = trimmed.toLowerCase();
  const len = needle.length;
  return {
    active: true,
    error: null,
    test(text) {
      return text.toLowerCase().includes(needle);
    },
    findRanges(text) {
      const lower = text.toLowerCase();
      const ranges = [];
      let idx = 0;
      while (ranges.length < 32) {
        const hit = lower.indexOf(needle, idx);
        if (hit === -1) break;
        ranges.push([hit, hit + len]);
        idx = hit + len;
      }
      return ranges;
    },
  };
}

/**
 * Checks whether a single log matches both the active severity filter and search matcher.
 */
export function matchesLogRow(log, enabledLevels, searchMatcher) {
  if (!enabledLevels.has(log.level)) return false;
  if (!searchMatcher.active) return true;
  const hay = `${log.service} ${log.message}`;
  return searchMatcher.test(hay);
}

/**
 * Computes exact scrollTop inside the filtered list so a target match centers cleanly.
 */
export function computeMatchScrollTop(filteredIndex, rowHeight, viewportHeight, totalFiltered) {
  const maxScroll = Math.max(0, totalFiltered * rowHeight - viewportHeight);
  const rawTop = filteredIndex * rowHeight - Math.floor(viewportHeight / 2) + Math.floor(rowHeight / 2);
  return Math.max(0, Math.min(maxScroll, rawTop));
}
