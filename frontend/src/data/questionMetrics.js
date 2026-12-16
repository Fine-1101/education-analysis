/**
 * C 模块题目动态指标计算。
 *
 * 输入：
 *   questions：题目静态数组 [{ title_ID, full_score, ... }]（来自 c_questions.json）
 *   events：B 事件索引查询得到的事件数组（本模块不读取文件，也不调用 getEvents）
 *   scope：{ studentIds, titleIds, cutoffTime }
 *
 * 本模块为纯函数：不依赖 Vue、ECharts、浏览器 API、文件或全局状态，
 * 不修改输入对象。
 *
 * 口径（DEVELOPMENT_PLAN §13.3）：
 * - 只统计官方 12 种有效 state；未知状态（null、乱码等）排除并计入 excluded_records；
 * - 正确仅指 Absolutely_Correct；Partially_Correct 得部分分，不计为完全正确；
 * - 首次 = 最早时刻（同刻取最高分）的作答；最近 = 最晚时刻（同刻取最高分）的作答；
 * - 同刻并列最高分时，按 source_file、source_row、event_id 升序取第一条以保证可复现；
 * - 正确的分母为“学生×题目”组合数（participants），无数据输出 null，禁止 NaN/Infinity；
 * - submission_count 为 C 口径有效事件数（比 B 的行为事件数少未知状态记录）。
 */

export const VALID_ANSWER_STATES = Object.freeze([
  'Absolutely_Correct',
  'Partially_Correct',
  'Absolutely_Error',
  'Error1',
  'Error2',
  'Error3',
  'Error4',
  'Error5',
  'Error6',
  'Error7',
  'Error8',
  'Error9',
]);

export const CORRECT_STATE = 'Absolutely_Correct';
const VALID_ANSWER_STATE_SET = new Set(VALID_ANSWER_STATES);

export class QuestionMetricsError extends Error {
  constructor(message) {
    super(message);
    this.name = 'QuestionMetricsError';
  }
}

function fail(message) {
  throw new QuestionMetricsError(message);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function compareIds(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function normalizeIdSet(value, field) {
  if (!Array.isArray(value)) {
    fail(`${field} 必须为数组`);
  }
  const result = new Set();
  for (const item of value) {
    if (typeof item !== 'string' || item.trim() === '') {
      fail(`${field} 中存在非法 ID：${String(item)}`);
    }
    result.add(item);
  }
  return result;
}

function normalizeQuestions(value) {
  if (!Array.isArray(value)) {
    fail('questions 必须为数组');
  }
  const fullScores = new Map();
  for (const item of value) {
    if (!isRecord(item)) {
      fail('questions 中存在非法项');
    }
    const titleId = item.title_ID;
    if (typeof titleId !== 'string' || titleId.trim() === '') {
      fail(`questions 中存在非法 title_ID：${String(titleId)}`);
    }
    if (fullScores.has(titleId)) {
      fail(`questions 中题目重复：${titleId}`);
    }
    const fullScore = item.full_score;
    if (typeof fullScore !== 'number' || !Number.isFinite(fullScore) || fullScore <= 0) {
      fail(`${titleId} 的 full_score 必须为有限正数`);
    }
    fullScores.set(titleId, fullScore);
  }
  return fullScores;
}

function normalizeCutoff(value, field) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail(`${field} 必须为有限 Unix 秒数`);
  }
  return value;
}

/** 同刻多条有效提交的确定性取法：得分高者优先，再按来源文件、来源行、事件ID升序。 */
function preferCandidate(candidate, current) {
  if (candidate.score !== current.score) return candidate.score > current.score;
  if (candidate.source_file !== current.source_file) {
    return candidate.source_file < current.source_file;
  }
  if (candidate.source_row !== current.source_row) {
    return candidate.source_row < current.source_row;
  }
  if (candidate.event_id !== current.event_id) {
    return candidate.event_id < current.event_id;
  }
  return false;
}

function publicRecord(entry) {
  return {
    event_id: entry.event_id,
    time: entry.time,
    state: entry.state,
    score: entry.score,
    score_rate: entry.score_rate,
    correct: entry.correct,
    source_file: entry.source_file,
    source_row: entry.source_row,
  };
}

function assertQualityInvariants(quality) {
  if (quality.input_events !== quality.scope_events + quality.out_of_scope_events) {
    fail('事件质量计数不一致：input_events != scope_events + out_of_scope_events');
  }
  if (
    quality.scope_events !==
    quality.valid_events + quality.excluded_unknown_state + quality.excluded_invalid
  ) {
    fail('事件质量计数不一致：scope_events != valid_events + excluded_unknown_state + excluded_invalid');
  }
  if (quality.valid_events < quality.student_question_pairs) {
    fail('事件质量计数不一致：valid_events < student_question_pairs');
  }
}

/**
 * 核心聚合：遍历一次事件，产出题目指标、学生×题目明细、质量计数与差异说明记录。
 */
function aggregate(fullScores, events, studentIds, titleIds, cutoffTime) {
  const quality = {
    input_events: events.length,
    scope_events: 0,
    valid_events: 0,
    excluded_unknown_state: 0,
    excluded_invalid: 0,
    out_of_scope_events: 0,
    student_question_pairs: 0,
    tie_first_pairs: 0,
    tie_latest_pairs: 0,
  };
  const excludedRecords = [];
  const pairs = new Map();

  for (const event of events) {
    if (!isRecord(event)) {
      quality.out_of_scope_events += 1;
      continue;
    }

    const studentId = event.student_ID;
    const titleId = event.title_ID;
    if (
      typeof studentId !== 'string' ||
      !studentIds.has(studentId) ||
      typeof titleId !== 'string' ||
      !titleIds.has(titleId)
    ) {
      quality.out_of_scope_events += 1;
      continue;
    }

    const time = event.time;
    const timeIsValid = typeof time === 'number' && Number.isFinite(time);

    // 学生、题目在范围内：只有合法且超时的事件才属于 out_of_scope。
    if (timeIsValid && time > cutoffTime) {
      quality.out_of_scope_events += 1;
      continue;
    }

    // 学生、题目在范围内后，非法 time 仍计入 scope_events 并随后计入 excluded_invalid。
    quality.scope_events += 1;
    const baseExcluded = {
      event_id: typeof event.event_id === 'string' ? event.event_id : null,
      student_ID: studentId,
      title_ID: titleId,
      time: timeIsValid ? time : null,
      state: typeof event.state === 'string' ? event.state : null,
      score:
        typeof event.score === 'number' && Number.isFinite(event.score) ? event.score : null,
    };

    if (!timeIsValid) {
      quality.excluded_invalid += 1;
      excludedRecords.push({ ...baseExcluded, reason: 'invalid_time' });
      continue;
    }

    const state = event.state;
    if (typeof state !== 'string' || !VALID_ANSWER_STATE_SET.has(state)) {
      quality.excluded_unknown_state += 1;
      excludedRecords.push({ ...baseExcluded, reason: 'unknown_state' });
      continue;
    }

    const fullScore = fullScores.get(titleId);
    if (fullScore === undefined) {
      quality.excluded_invalid += 1;
      excludedRecords.push({ ...baseExcluded, reason: 'unknown_title' });
      continue;
    }

    const score = event.score;
    if (
      typeof score !== 'number' ||
      !Number.isFinite(score) ||
      score < 0 ||
      score > fullScore
    ) {
      quality.excluded_invalid += 1;
      excludedRecords.push({ ...baseExcluded, reason: 'invalid_score' });
      continue;
    }

    quality.valid_events += 1;
    const candidate = {
      time,
      state,
      score,
      score_rate: score / fullScore,
      correct: state === CORRECT_STATE,
      event_id: typeof event.event_id === 'string' ? event.event_id : '',
      source_file: typeof event.source_file === 'string' ? event.source_file : '',
      source_row:
        typeof event.source_row === 'number' && Number.isFinite(event.source_row)
          ? event.source_row
          : 0,
    };

    const key = `${studentId}\u0000${titleId}`;
    let pair = pairs.get(key);
    if (!pair) {
      pair = {
        student_ID: studentId,
        title_ID: titleId,
        attempts: 0,
        first: null,
        firstTieCount: 0,
        latest: null,
        latestTieCount: 0,
      };
      pairs.set(key, pair);
    }

    pair.attempts += 1;
    if (pair.first === null || time < pair.first.time) {
      pair.first = candidate;
      pair.firstTieCount = 1;
    } else if (time === pair.first.time) {
      pair.firstTieCount += 1;
      if (preferCandidate(candidate, pair.first)) {
        pair.first = candidate;
      }
    }
    if (pair.latest === null || time > pair.latest.time) {
      pair.latest = candidate;
      pair.latestTieCount = 1;
    } else if (time === pair.latest.time) {
      pair.latestTieCount += 1;
      if (preferCandidate(candidate, pair.latest)) {
        pair.latest = candidate;
      }
    }
  }

  const pairList = [...pairs.values()].sort(
    (left, right) =>
      compareIds(left.student_ID, right.student_ID) ||
      compareIds(left.title_ID, right.title_ID),
  );

  const studentQuestionMetrics = [];
  const byTitle = new Map();
  let overallFirstCorrect = 0;
  let overallLatestCorrect = 0;
  let overallLatestRateSum = 0;
  let overallAttempts = 0;

  for (const pair of pairList) {
    const tieFirst = pair.firstTieCount > 1;
    const tieLatest = pair.latestTieCount > 1;
    if (tieFirst) quality.tie_first_pairs += 1;
    if (tieLatest) quality.tie_latest_pairs += 1;

    const record = {
      student_ID: pair.student_ID,
      title_ID: pair.title_ID,
      attempts: pair.attempts,
      first: publicRecord(pair.first),
      latest: publicRecord(pair.latest),
      tie_first: tieFirst,
      tie_latest: tieLatest,
    };
    studentQuestionMetrics.push(record);
    if (!byTitle.has(pair.title_ID)) {
      byTitle.set(pair.title_ID, []);
    }
    byTitle.get(pair.title_ID).push(record);

    if (pair.first.correct) overallFirstCorrect += 1;
    if (pair.latest.correct) overallLatestCorrect += 1;
    overallLatestRateSum += pair.latest.score_rate;
    overallAttempts += pair.attempts;
  }

  quality.student_question_pairs = studentQuestionMetrics.length;

  const scopeTitleIds = [...titleIds].filter((titleId) => fullScores.has(titleId)).sort(compareIds);
  const questionMetrics = [];
  for (const titleId of scopeTitleIds) {
    const list = byTitle.get(titleId) || [];
    const participants = list.length;
    let firstCorrect = 0;
    let latestCorrect = 0;
    let latestRateSum = 0;
    let submissions = 0;
    for (const record of list) {
      if (record.first.correct) firstCorrect += 1;
      if (record.latest.correct) latestCorrect += 1;
      latestRateSum += record.latest.score_rate;
      submissions += record.attempts;
    }
    questionMetrics.push({
      title_ID: titleId,
      participants,
      submission_count: submissions,
      first_accuracy: participants > 0 ? firstCorrect / participants : null,
      latest_accuracy: participants > 0 ? latestCorrect / participants : null,
      mean_latest_score_rate: participants > 0 ? latestRateSum / participants : null,
      mean_attempts: participants > 0 ? submissions / participants : null,
    });
  }

  const pairCount = studentQuestionMetrics.length;
  const summary = {
    student_question_pairs: pairCount,
    valid_events: overallAttempts,
    overall_first_accuracy: pairCount > 0 ? overallFirstCorrect / pairCount : null,
    overall_latest_accuracy: pairCount > 0 ? overallLatestCorrect / pairCount : null,
    overall_latest_score_rate: pairCount > 0 ? overallLatestRateSum / pairCount : null,
    mean_attempts_per_pair: pairCount > 0 ? overallAttempts / pairCount : null,
  };

  assertQualityInvariants(quality);

  return {
    questionMetrics,
    studentQuestionMetrics,
    quality,
    summary,
    sample_records: studentQuestionMetrics.slice(0, 3),
    excluded_records: excludedRecords,
  };
}

/**
 * 计算指定 Scope 下的题目指标。
 *
 * 返回：
 * {
 *   questionMetrics: [{
 *     title_ID, participants, submission_count,
 *     first_accuracy, latest_accuracy, mean_latest_score_rate, mean_attempts
 *   }],
 *   studentQuestionMetrics: [{
 *     student_ID, title_ID, attempts,
 *     first: { event_id, time, state, score, score_rate, correct, source_file, source_row },
 *     latest: { ... },
 *     tie_first, tie_latest
 *   }],
 *   quality: {
 *     input_events, scope_events, valid_events, excluded_unknown_state,
 *     excluded_invalid, out_of_scope_events, student_question_pairs,
 *     tie_first_pairs, tie_latest_pairs
 *   },
 *   summary: {
 *     student_question_pairs, valid_events, overall_first_accuracy,
 *     overall_latest_accuracy, overall_latest_score_rate, mean_attempts_per_pair
 *   },
 *   sample_records: 前 3 个学生×题目组合的首次/最近作答摘要（按 student_ID、title_ID 升序）,
 *   excluded_records: 范围内被排除的事件及原因（unknown_state/invalid_time/invalid_score/unknown_title）
 * }
 *
 * 无有效分母时比例与均值为 null；不得把无数据当作 0。
 */
export function calculateQuestionMetrics(input) {
  if (!isRecord(input)) {
    fail('输入必须为对象');
  }
  const fullScores = normalizeQuestions(input.questions);
  if (!Array.isArray(input.events)) {
    fail('events 必须为数组');
  }
  if (!isRecord(input.scope)) {
    fail('scope 必须为对象');
  }
  const studentIds = normalizeIdSet(input.scope.studentIds, 'scope.studentIds');
  const titleIds = normalizeIdSet(input.scope.titleIds, 'scope.titleIds');
  const cutoffTime = normalizeCutoff(input.scope.cutoffTime, 'scope.cutoffTime');

  return aggregate(fullScores, input.events, studentIds, titleIds, cutoffTime);
}

function diffOrNull(left, right) {
  return left === null || right === null ? null : left - right;
}

/**
 * 两个固定群体在同一截止时刻、同一题集、同一题目上的对比。
 *
 * 输入：
 *   { questions, events, titleIds, cutoffTime, titleId, leftStudentIds, rightStudentIds }
 *   events 需覆盖两群体的并集（可用 B 的 getEvents 取 union 学生的截至事件）。
 *
 * 返回：
 *   {
 *     titleId,
 *     left:  { ...该题 questionMetrics 字段, student_count, covered_questions, total_questions },
 *     right: { ... },
 *     delta: { participants, submission_count, first_accuracy, latest_accuracy,
 *              mean_latest_score_rate, mean_attempts },   // A - B；一侧无数据时为 null
 *     overlap_count,                                      // 两群体重叠学生数
 *     quality: { left, right }
 *   }
 */
export function compareQuestionMetrics(input) {
  if (!isRecord(input)) {
    fail('输入必须为对象');
  }
  const fullScores = normalizeQuestions(input.questions);
  if (!Array.isArray(input.events)) {
    fail('events 必须为数组');
  }
  const leftStudentIds = normalizeIdSet(input.leftStudentIds, 'leftStudentIds');
  const rightStudentIds = normalizeIdSet(input.rightStudentIds, 'rightStudentIds');
  const titleIds = normalizeIdSet(input.titleIds, 'titleIds');
  const cutoffTime = normalizeCutoff(input.cutoffTime, 'cutoffTime');
  const titleId = input.titleId;
  if (typeof titleId !== 'string' || titleId.trim() === '') {
    fail('titleId 必须为非空字符串');
  }
  if (!fullScores.has(titleId)) {
    fail(`titleId 不在题目表中：${titleId}`);
  }
  if (!titleIds.has(titleId)) {
    fail(`titleId 不在当前题集中：${titleId}`);
  }

  const leftResult = aggregate(fullScores, input.events, leftStudentIds, titleIds, cutoffTime);
  const rightResult = aggregate(fullScores, input.events, rightStudentIds, titleIds, cutoffTime);

  const pickMetric = (result) => {
    const metric = result.questionMetrics.find((item) => item.title_ID === titleId);
    if (metric) return metric;
    return {
      title_ID: titleId,
      participants: 0,
      submission_count: 0,
      first_accuracy: null,
      latest_accuracy: null,
      mean_latest_score_rate: null,
      mean_attempts: null,
    };
  };
  const coveredQuestions = (result) =>
    result.questionMetrics.filter((item) => item.participants > 0).length;

  const leftMetric = pickMetric(leftResult);
  const rightMetric = pickMetric(rightResult);
  const totalQuestions = leftResult.questionMetrics.length;
  const left = {
    ...leftMetric,
    student_count: leftStudentIds.size,
    covered_questions: coveredQuestions(leftResult),
    total_questions: totalQuestions,
  };
  const right = {
    ...rightMetric,
    student_count: rightStudentIds.size,
    covered_questions: coveredQuestions(rightResult),
    total_questions: totalQuestions,
  };

  let overlapCount = 0;
  for (const id of leftStudentIds) {
    if (rightStudentIds.has(id)) overlapCount += 1;
  }

  return {
    titleId,
    left,
    right,
    delta: {
      participants: left.participants - right.participants,
      submission_count: left.submission_count - right.submission_count,
      first_accuracy: diffOrNull(left.first_accuracy, right.first_accuracy),
      latest_accuracy: diffOrNull(left.latest_accuracy, right.latest_accuracy),
      mean_latest_score_rate: diffOrNull(left.mean_latest_score_rate, right.mean_latest_score_rate),
      mean_attempts: diffOrNull(left.mean_attempts, right.mean_attempts),
    },
    overlap_count: overlapCount,
    quality: { left: leftResult.quality, right: rightResult.quality },
  };
}
