// B 模块只读事件查询接口（PLAN2 §13.2、§14）。
// getEvents(scope) / getTrajectory(studentId, titleId, cutoffTime) 为同步查询；
// 事件按 time 升序、同刻按 event_id 升序排列，不把文件行号当作真实先后。
// 时间按北京时间（Asia/Shanghai，UTC+8 固定偏移，无夏令时）处理，不使用浏览器本地时区。

export const TZ_OFFSET_SECONDS = 8 * 3600;
export const DAY_SECONDS = 86400;

/** 把 Unix 秒转为北京时间自然日 YYYY-MM-DD。 */
export function bjDateOf(timeSec) {
  const shifted = new Date((Math.trunc(timeSec) + TZ_OFFSET_SECONDS) * 1000);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}

function pad(n) {
  return String(n).padStart(2, '0');
}

/** 北京时间自然日 00:00:00 的 Unix 秒。 */
export function bjDayStart(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 1000 - TZ_OFFSET_SECONDS;
}

/** 北京时间自然日结束（当日 23:59:59，含边界）的 Unix 秒：下一日 00:00:00 减 1。 */
export function bjDayEnd(dateStr) {
  return bjDayStart(dateStr) + DAY_SECONDS - 1;
}

/** 两个北京时间日期之间（含两端）的全部日期。 */
export function bjDatesBetween(firstDate, lastDate) {
  const out = [];
  if (!firstDate || !lastDate) return out;
  const start = bjDayStart(firstDate);
  const end = bjDayStart(lastDate);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) return out;
  for (let t = start; t <= end; t += DAY_SECONDS) out.push(bjDateOf(t));
  return out;
}

/** 北京时间显示；秒级时间精度。 */
export function formatBjTime(timeSec, { withDate = true, withSeconds = true } = {}) {
  if (timeSec === null || timeSec === undefined || Number.isNaN(Number(timeSec))) return '—';
  const shifted = new Date((Math.trunc(Number(timeSec)) + TZ_OFFSET_SECONDS) * 1000);
  const date = `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
  const time = `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}${withSeconds ? ':' + pad(shifted.getUTCSeconds()) : ''}`;
  return withDate ? `${date} ${time}` : time;
}

function compareEvents(a, b) {
  if (a.time !== b.time) return a.time - b.time;
  const x = String(a.event_id);
  const y = String(b.event_id);
  return x < y ? -1 : x > y ? 1 : 0;
}

/**
 * 事件索引：从已导出的事件数组构建按时间、学生、题目的查询结构。
 * 事件元素不被修改；查询结果是新数组（元素按只读方式使用）。
 */
export function createEventIndex(events) {
  if (!Array.isArray(events)) throw new TypeError('createEventIndex 需要事件数组');
  const list = events.slice();
  let sorted = true;
  for (let i = 1; i < list.length; i++) {
    if (compareEvents(list[i - 1], list[i]) > 0) {
      sorted = false;
      break;
    }
  }
  if (!sorted) list.sort(compareEvents);

  const byStudent = new Map();
  const byTitle = new Map();
  const byPair = new Map();
  const times = new Float64Array(list.length);
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    times[i] = e.time;
    if (!byStudent.has(e.student_ID)) byStudent.set(e.student_ID, []);
    byStudent.get(e.student_ID).push(e);
    if (!byTitle.has(e.title_ID)) byTitle.set(e.title_ID, []);
    byTitle.get(e.title_ID).push(e);
    const pairKey = `${e.student_ID}\u0000${e.title_ID}`;
    if (!byPair.has(pairKey)) byPair.set(pairKey, []);
    byPair.get(pairKey).push(e);
  }

  /** <= cutoffTime 的事件条数（二分查找，O(log n)）。 */
  function countUpTo(cutoffTime) {
    const limit = Number(cutoffTime);
    if (Number.isNaN(limit)) return 0;
    let lo = 0;
    let hi = times.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] <= limit) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  const minTime = times.length ? times[0] : null;
  const maxTime = times.length ? times[times.length - 1] : null;

  /** 按 Scope 三个条件取交集：学生集合、题集、截止时刻（含边界）。[] 明确表示空，不表示全部。 */
  function getEvents(scope) {
    if (!scope || typeof scope !== 'object') throw new TypeError('getEvents 需要 Scope 对象');
    const { studentIds, titleIds, cutoffTime } = scope;
    if (!Array.isArray(studentIds) || !Array.isArray(titleIds)) {
      throw new TypeError('Scope.studentIds 与 Scope.titleIds 必须是数组');
    }
    if (typeof cutoffTime !== 'number' || Number.isNaN(cutoffTime)) {
      throw new TypeError('Scope.cutoffTime 必须是数值');
    }
    if (studentIds.length === 0 || titleIds.length === 0) return [];
    if (countUpTo(cutoffTime) === 0) return [];

    const studentSet = new Set(studentIds);
    const titleSet = new Set(titleIds);
    const out = [];
    // 以较小的维度取候选桶，再在桶内按二分截断到 cutoffTime。
    if (studentSet.size <= titleSet.size) {
      for (const id of studentSet) {
        const arr = byStudent.get(id);
        if (!arr) continue;
        for (const e of arr) {
          if (e.time > cutoffTime) break;
          if (titleSet.has(e.title_ID)) out.push(e);
        }
      }
    } else {
      for (const id of titleSet) {
        const arr = byTitle.get(id);
        if (!arr) continue;
        for (const e of arr) {
          if (e.time > cutoffTime) break;
          if (studentSet.has(e.student_ID)) out.push(e);
        }
      }
    }
    if (out.length > 1) out.sort(compareEvents);
    return out;
  }

  /** 单人单题截至 cutoffTime 的轨迹：按 time 升序，同刻按 event_id 稳定排列。 */
  function getTrajectory(studentId, titleId, cutoffTime) {
    if (typeof studentId !== 'string' || typeof titleId !== 'string' || !studentId || !titleId) {
      throw new TypeError('getTrajectory 必须同时给定 studentId 与 titleId');
    }
    if (typeof cutoffTime !== 'number' || Number.isNaN(cutoffTime)) {
      throw new TypeError('getTrajectory 的 cutoffTime 必须是数值');
    }
    const arr = byPair.get(`${studentId}\u0000${titleId}`);
    if (!arr) return [];
    const out = [];
    for (const e of arr) {
      if (e.time > cutoffTime) break;
      out.push(e);
    }
    return out;
  }

  /** 在某截止时刻有事件的学生/题目集合（用于显示可回溯对象）。 */
  function studentsWithEvents(cutoffTime) {
    const out = new Set();
    for (const e of list) {
      if (e.time > cutoffTime) break;
      out.add(e.student_ID);
    }
    return out;
  }

  return {
    size: list.length,
    minTime,
    maxTime,
    getEvents,
    getTrajectory,
    countUpTo,
    studentsWithEvents,
    allEvents: () => list.slice(),
  };
}

/** 已知状态集合（C 的有效状态筛选使用；B 的 getEvents 不做此过滤）。 */
export const KNOWN_STATES = new Set([
  'Absolutely_Correct', 'Partially_Correct', 'Absolutely_Error',
  ...Array.from({ length: 9 }, (_, i) => `Error${i + 1}`),
]);

/** 判断状态是否为未知状态（官方 12 种之外或 null）。 */
export function isUnknownState(state) {
  return state === null || state === undefined || !KNOWN_STATES.has(state);
}

/** 状态中文名；未知状态明确标记。 */
export function stateLabel(state) {
  if (state === null || state === undefined) return '未知状态（空值）';
  if (state === 'Absolutely_Correct') return '完全正确';
  if (state === 'Partially_Correct') return '部分正确';
  if (state === 'Absolutely_Error') return '完全错误';
  const m = /^Error(\d+)$/.exec(state);
  if (m) return `错误类型 ${m[1]}`;
  return '未知状态（原值无法识别）';
}
