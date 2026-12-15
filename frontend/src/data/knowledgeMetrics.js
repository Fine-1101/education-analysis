/**
 * D 模块知识点动态指标计算。
 *
 * 输入：
 *   knowledge / questions / question_knowledge：D 静态图数据
 *   events：B 提供的事件数组（本模块不读取文件，也不调用 getEvents）
 *   scope：{ studentIds, titleIds, cutoffTime }
 *   metric：mean_score_rate / question_count / participants
 *
 * 本模块为纯函数：不依赖 Vue、ECharts、浏览器 API、文件或全局状态，
 * 不修改输入对象。
 *
 * 有效作答状态沿用 D/C 已确认的 12 个官方状态：
 * Absolutely_Correct、Partially_Correct、Absolutely_Error、Error1-Error9。
 * 注意：现有 D 离线统计脚本 prepare_valid_records 只用 score/time/full_score
 * 判有效，metric_definitions.md 也说明离线统计不按 state 过滤；本动态模块
 * 按阶段3-3要求剔除未知 state，避免自行编造状态白名单。
 */

import { buildKnowledgeGraph } from '../components/knowledge/knowledgeGraph.js';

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

const VALID_ANSWER_STATE_SET = new Set(VALID_ANSWER_STATES);

export const SUPPORTED_METRICS = Object.freeze([
  'mean_score_rate',
  'question_count',
  'participants',
]);

const SUPPORTED_METRIC_SET = new Set(SUPPORTED_METRICS);

export class KnowledgeMetricsError extends Error {
  constructor(message) {
    super(message);
    this.name = 'KnowledgeMetricsError';
  }
}

function fail(message) {
  throw new KnowledgeMetricsError(message);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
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

function validateInput(input) {
  if (!isRecord(input)) {
    fail('输入必须为对象');
  }
  if (!Array.isArray(input.events)) {
    fail('events 必须为数组');
  }
  if (!isRecord(input.scope)) {
    fail('scope 必须为对象');
  }

  const studentIds = normalizeIdSet(input.scope.studentIds, 'scope.studentIds');
  const titleIds = normalizeIdSet(input.scope.titleIds, 'scope.titleIds');
  const cutoffTime = input.scope.cutoffTime;

  if (typeof cutoffTime !== 'number' || !Number.isFinite(cutoffTime)) {
    fail('scope.cutoffTime 必须为有限 Unix 秒数');
  }

  const metric = input.metric ?? 'mean_score_rate';
  if (typeof metric !== 'string' || !SUPPORTED_METRIC_SET.has(metric)) {
    fail(`不支持的 metric：${String(metric)}`);
  }

  // 复用图模型的字段、外键、父子关系和唯一性校验。
  const graph = buildKnowledgeGraph({
    knowledge: input.knowledge,
    questions: input.questions,
    question_knowledge: input.question_knowledge,
  });

  return {
    graph,
    events: input.events,
    studentIds,
    titleIds,
    cutoffTime,
    metric,
  };
}

function makePairKey(studentId, titleId) {
  return `${studentId}\u0000${titleId}`;
}

function addToMapSet(map, key, value) {
  if (!map.has(key)) {
    map.set(key, new Set());
  }
  map.get(key).add(value);
}

function assertQualityInvariants(quality) {
  if (quality.input_events !== quality.scope_events + quality.out_of_scope_events) {
    fail(
      '事件质量计数不一致：input_events != scope_events + out_of_scope_events',
    );
  }
  if (quality.scope_events !== quality.valid_events + quality.invalid_events) {
    fail('事件质量计数不一致：scope_events != valid_events + invalid_events');
  }
}

/**
 * 过滤并按学生-题目组合整理有效事件。
 *
 * 质量摘要定义：
 * - input_events：输入事件总数；
 * - scope_events：学生、题目均在 Scope 内，且未被合法 time > cutoff 排除的事件；
 *   非法 time 仍计入本字段，并随后计入 invalid_events；
 * - valid_events：scope_events 中 state/time/score/full_score 均合法的事件；
 * - invalid_events：scope_events 中 state/time/score/full_score 任一非法的事件；
 * - out_of_scope_events：被学生、题目或合法超时事件排除的事件；
 * - ambiguous_pairs：同刻同组合出现不同得分率而整组排除的组合数；
 * - final_attempt_pairs：最终保留的有效学生-题目组合数。
 */
function collectEvents(graph, events, studentIds, titleIds, cutoffTime) {
  const fullScores = new Map();
  for (const node of graph.nodes) {
    if (node.type === 'question') {
      fullScores.set(node.titleId, node.fullScore);
    }
  }

  const quality = {
    input_events: events.length,
    scope_events: 0,
    valid_events: 0,
    invalid_events: 0,
    ambiguous_pairs: 0,
    final_attempt_pairs: 0,
    out_of_scope_events: 0,
  };

  const groups = new Map();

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

    // 学生、题目在范围内后，非法 time 仍计入 scope_events 并计入 invalid_events。
    quality.scope_events += 1;
    if (!timeIsValid) {
      quality.invalid_events += 1;
      continue;
    }

    const state = event.state;
    const score = event.score;
    const fullScore = fullScores.get(titleId);
    const validState =
      typeof state === 'string' && VALID_ANSWER_STATE_SET.has(state);
    const validScore =
      typeof score === 'number' &&
      Number.isFinite(score) &&
      score >= 0 &&
      typeof fullScore === 'number' &&
      Number.isFinite(fullScore) &&
      fullScore > 0 &&
      score <= fullScore;

    if (!validState || !validScore) {
      quality.invalid_events += 1;
      continue;
    }

    quality.valid_events += 1;
    const scoreRate = score / fullScore;
    const key = makePairKey(studentId, titleId);
    let group = groups.get(key);
    if (!group) {
      group = {
        studentId,
        titleId,
        attempts: 0,
        maxTime: null,
        latest: [],
      };
      groups.set(key, group);
    }

    group.attempts += 1;
    if (group.maxTime === null || time > group.maxTime) {
      group.maxTime = time;
      group.latest = [{ scoreRate }];
    } else if (time === group.maxTime) {
      group.latest.push({ scoreRate });
    }
  }

  const finals = new Map();
  const ambiguousKeys = new Set();
  const ambiguousByTitle = new Map();

  for (const [key, group] of groups) {
    const latestRates = new Set(group.latest.map((item) => item.scoreRate));
    if (latestRates.size > 1) {
      ambiguousKeys.add(key);
      addToMapSet(ambiguousByTitle, group.titleId, group.studentId);
      continue;
    }

    finals.set(key, {
      studentId: group.studentId,
      titleId: group.titleId,
      scoreRate: group.latest[0].scoreRate,
      time: group.maxTime,
    });
  }

  quality.ambiguous_pairs = ambiguousKeys.size;
  quality.final_attempt_pairs = finals.size;

  const finalsByTitle = new Map();
  for (const final of finals.values()) {
    if (!finalsByTitle.has(final.titleId)) {
      finalsByTitle.set(final.titleId, new Map());
    }
    finalsByTitle.get(final.titleId).set(final.studentId, final.scoreRate);
  }

  const studentQuestionMetrics = [...groups.entries()]
    .map(([key, group]) => {
      const final = finals.get(key);
      return {
        student_ID: group.studentId,
        title_ID: group.titleId,
        attempts: group.attempts,
        score_rate: final ? final.scoreRate : null,
        ambiguous: ambiguousKeys.has(key),
      };
    })
    .sort(
      (left, right) =>
        left.student_ID.localeCompare(right.student_ID) ||
        left.title_ID.localeCompare(right.title_ID),
    );

  assertQualityInvariants(quality);

  return {
    quality,
    finals,
    finalsByTitle,
    ambiguousByTitle,
    studentQuestionMetrics,
  };
}

/**
 * 计算指定 Scope 下的知识点指标。
 *
 * 返回：
 * {
 *   metric,
 *   knowledgeMetrics: [{
 *     knowledge_id, question_count, participants, mean_score_rate, ambiguous_pairs
 *   }],
 *   studentMetrics: [{
 *     student_ID, knowledge_id, attempted_questions, score_rate
 *   }],
 *   studentQuestionMetrics: [{
 *     student_ID, title_ID, attempts, score_rate, ambiguous
 *   }],
 *   quality: {
 *     input_events, scope_events, valid_events, invalid_events,
 *     ambiguous_pairs, final_attempt_pairs, out_of_scope_events
 *   }
 * }
 *
 * metric 仅作为调用意图回显；knowledgeMetrics 始终同时包含三个指标。
 */
export function calculateKnowledgeMetrics(input) {
  const parsed = validateInput(input);
  const { graph, studentIds, titleIds, cutoffTime } = parsed;

  const eventResult = collectEvents(
    graph,
    parsed.events,
    studentIds,
    titleIds,
    cutoffTime,
  );
  const { quality, finalsByTitle, ambiguousByTitle, studentQuestionMetrics } =
    eventResult;

  const knowledgeNodes = graph.nodes.filter(
    (node) => node.type === 'main' || node.type === 'sub',
  );
  const studentIdsSorted = [...studentIds].sort();
  const knowledgeMetrics = [];
  const studentMetrics = [];

  for (const knowledgeNode of knowledgeNodes) {
    const directTitleIds =
      graph.index.directQuestionIdsByKnowledgeId.get(knowledgeNode.knowledgeId) ||
      [];
    const knowledgeTitleIds = [
      ...new Set(directTitleIds.filter((titleId) => titleIds.has(titleId))),
    ].sort();

    const perStudent = new Map();

    for (const titleId of knowledgeTitleIds) {
      const titleFinals = finalsByTitle.get(titleId);
      if (!titleFinals) {
        continue;
      }
      for (const [studentId, scoreRate] of titleFinals) {
        if (!studentIds.has(studentId)) {
          continue;
        }
        let entry = perStudent.get(studentId);
        if (!entry) {
          entry = { sum: 0, count: 0 };
          perStudent.set(studentId, entry);
        }
        entry.sum += scoreRate;
        entry.count += 1;
      }
    }

    let ambiguousPairs = 0;
    for (const titleId of knowledgeTitleIds) {
      const students = ambiguousByTitle.get(titleId);
      if (students) {
        ambiguousPairs += students.size;
      }
    }

    const participants = perStudent.size;
    let meanScoreRate = null;
    if (participants > 0) {
      let sum = 0;
      for (const entry of perStudent.values()) {
        sum += entry.sum / entry.count;
      }
      meanScoreRate = sum / participants;
    }

    knowledgeMetrics.push({
      knowledge_id: knowledgeNode.knowledgeId,
      question_count: knowledgeTitleIds.length,
      participants,
      mean_score_rate: meanScoreRate,
      ambiguous_pairs: ambiguousPairs,
    });

    for (const studentId of studentIdsSorted) {
      const entry = perStudent.get(studentId);
      studentMetrics.push({
        student_ID: studentId,
        knowledge_id: knowledgeNode.knowledgeId,
        attempted_questions: entry ? entry.count : 0,
        score_rate: entry ? entry.sum / entry.count : null,
      });
    }
  }

  return {
    metric: parsed.metric,
    knowledgeMetrics,
    studentMetrics,
    studentQuestionMetrics,
    quality,
  };
}
