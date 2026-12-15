import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  calculateKnowledgeMetrics,
  KnowledgeMetricsError,
  VALID_ANSWER_STATES,
} from './knowledgeMetrics.js';

const fixture = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../../data/fixtures/workbench_v1.json', import.meta.url)),
    'utf8',
  ),
);

const ALL_STUDENTS = fixture.students.map((student) => student.student_ID);
const ALL_TITLES = fixture.questions.map((question) => question.title_ID);

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function makeInput(overrides = {}) {
  const scopeOverrides = overrides.scope || {};
  return {
    knowledge: fixture.knowledge,
    questions: fixture.questions,
    question_knowledge: fixture.question_knowledge,
    events: fixture.events,
    scope: {
      studentIds: ALL_STUDENTS,
      titleIds: ALL_TITLES,
      cutoffTime: 1693612800,
      ...scopeOverrides,
    },
    metric: 'mean_score_rate',
    ...Object.fromEntries(
      Object.entries(overrides).filter(([key]) => key !== 'scope'),
    ),
  };
}

function knowledgeMetric(result, knowledgeId) {
  return result.knowledgeMetrics.find(
    (item) => item.knowledge_id === knowledgeId,
  );
}

function studentMetric(result, studentId, knowledgeId) {
  return result.studentMetrics.find(
    (item) =>
      item.student_ID === studentId && item.knowledge_id === knowledgeId,
  );
}

function questionMetric(result, studentId, titleId) {
  return result.studentQuestionMetrics.find(
    (item) => item.student_ID === studentId && item.title_ID === titleId,
  );
}

function testEvent(overrides = {}) {
  return {
    event_id: 'test:event',
    student_ID: 's01',
    title_ID: 'q01',
    class_name: 'Class1',
    time: 1693530000,
    state: 'Absolutely_Correct',
    score: 2,
    source_file: 'test',
    source_row: 1,
    ...overrides,
  };
}

function assertQualityInvariants(quality) {
  assert.equal(
    quality.input_events,
    quality.scope_events + quality.out_of_scope_events,
  );
  assert.equal(
    quality.scope_events,
    quality.valid_events + quality.invalid_events,
  );
}

test('fixture 知识点数量与题量：k01=1、k02=2、sk01=1、sk02=2', () => {
  const result = calculateKnowledgeMetrics(makeInput());

  assert.equal(result.metric, 'mean_score_rate');
  assert.equal(result.knowledgeMetrics.length, 4);
  assert.equal(knowledgeMetric(result, 'k01').question_count, 1);
  assert.equal(knowledgeMetric(result, 'k02').question_count, 2);
  assert.equal(knowledgeMetric(result, 'sk01').question_count, 1);
  assert.equal(knowledgeMetric(result, 'sk02').question_count, 2);
});

test('cutoff 1693526399：0 条事件、participants=0、mean_score_rate=null', () => {
  const result = calculateKnowledgeMetrics(
    makeInput({ scope: { cutoffTime: 1693526399 } }),
  );

  assert.deepEqual(result.quality, {
    input_events: 4,
    scope_events: 0,
    valid_events: 0,
    invalid_events: 0,
    ambiguous_pairs: 0,
    final_attempt_pairs: 0,
    out_of_scope_events: 4,
  });

  for (const metric of result.knowledgeMetrics) {
    assert.equal(metric.participants, 0);
    assert.equal(metric.mean_score_rate, null);
  }

  assert.equal(studentMetric(result, 's03', 'k02').score_rate, null);
  assert.equal(studentMetric(result, 's03', 'k02').attempted_questions, 0);
});

test('cutoff 1693526400：只包含第一条事件，s01 得分为 0，不是 null', () => {
  const result = calculateKnowledgeMetrics(
    makeInput({ scope: { cutoffTime: 1693526400 } }),
  );

  assert.equal(result.quality.scope_events, 1);
  assert.equal(result.quality.valid_events, 1);
  assert.equal(result.quality.final_attempt_pairs, 1);

  const k01 = knowledgeMetric(result, 'k01');
  assert.equal(k01.participants, 1);
  assert.equal(k01.mean_score_rate, 0);

  const s01 = studentMetric(result, 's01', 'k01');
  assert.equal(s01.attempted_questions, 1);
  assert.equal(s01.score_rate, 0);

  assert.equal(studentMetric(result, 's02', 'k01').score_rate, null);
  assert.equal(studentMetric(result, 's03', 'k01').score_rate, null);
});

test('cutoff 1693533600：s01=0.5、s02=1、s03=null，k02 学生等权均值 0.75', () => {
  const result = calculateKnowledgeMetrics(
    makeInput({ scope: { cutoffTime: 1693533600 } }),
  );

  assert.equal(result.quality.scope_events, 3);
  assert.equal(result.quality.valid_events, 3);
  assert.equal(result.quality.final_attempt_pairs, 2);

  assert.equal(studentMetric(result, 's01', 'k02').score_rate, 0.5);
  assert.equal(studentMetric(result, 's02', 'k02').score_rate, 1);
  assert.equal(studentMetric(result, 's03', 'k02').score_rate, null);

  assert.equal(knowledgeMetric(result, 'k01').mean_score_rate, 0.5);
  assert.equal(knowledgeMetric(result, 'k02').mean_score_rate, 0.75);

  assert.equal(questionMetric(result, 's01', 'q01').attempts, 2);
  assert.equal(questionMetric(result, 's02', 'q02').attempts, 1);
});

test('事件数组倒序时仍按 time 取最近有效作答，不使用最后一条数组记录', () => {
  const events = clone(fixture.events).reverse();
  const result = calculateKnowledgeMetrics(
    makeInput({ events, scope: { cutoffTime: 1693533600 } }),
  );

  assert.equal(result.quality.scope_events, 3);
  assert.equal(result.quality.valid_events, 3);
  assert.equal(result.quality.final_attempt_pairs, 2);
  assert.equal(studentMetric(result, 's01', 'k02').score_rate, 0.5);
  assert.equal(studentMetric(result, 's02', 'k02').score_rate, 1);
  assert.equal(knowledgeMetric(result, 'k02').mean_score_rate, 0.75);
  assert.equal(questionMetric(result, 's01', 'q01').attempts, 2);
});

test('终点 1693612800：s01 在 q01 尝试 3 次、最终 1；s02 在 q02 尝试 1 次', () => {
  const result = calculateKnowledgeMetrics(makeInput());

  assert.equal(result.quality.input_events, 4);
  assert.equal(result.quality.scope_events, 4);
  assert.equal(result.quality.valid_events, 4);
  assert.equal(result.quality.invalid_events, 0);
  assert.equal(result.quality.ambiguous_pairs, 0);
  assert.equal(result.quality.final_attempt_pairs, 2);

  assert.equal(questionMetric(result, 's01', 'q01').attempts, 3);
  assert.equal(questionMetric(result, 's01', 'q01').score_rate, 1);
  assert.equal(questionMetric(result, 's02', 'q02').attempts, 1);
  assert.equal(questionMetric(result, 's02', 'q02').score_rate, 1);

  assert.equal(knowledgeMetric(result, 'k01').participants, 1);
  assert.equal(knowledgeMetric(result, 'k01').mean_score_rate, 1);
  assert.equal(knowledgeMetric(result, 'k02').participants, 2);
  assert.equal(knowledgeMetric(result, 'k02').mean_score_rate, 1);

  assert.equal(studentMetric(result, 's03', 'k02').score_rate, null);
});

test('studentIds=[]：不自动回退全部学生', () => {
  const result = calculateKnowledgeMetrics(
    makeInput({ scope: { studentIds: [] } }),
  );

  assert.equal(result.studentMetrics.length, 0);
  assert.equal(result.studentQuestionMetrics.length, 0);
  assert.equal(result.quality.scope_events, 0);
  assert.equal(result.quality.out_of_scope_events, 4);

  for (const metric of result.knowledgeMetrics) {
    assert.equal(metric.participants, 0);
    assert.equal(metric.mean_score_rate, null);
  }
  assert.equal(knowledgeMetric(result, 'k01').question_count, 1);
});

test('titleIds=[]：不自动回退全部题目，题量为 0', () => {
  const result = calculateKnowledgeMetrics(
    makeInput({ scope: { titleIds: [] } }),
  );

  assert.equal(result.studentQuestionMetrics.length, 0);
  assert.equal(result.quality.scope_events, 0);
  assert.equal(result.quality.out_of_scope_events, 4);

  for (const metric of result.knowledgeMetrics) {
    assert.equal(metric.question_count, 0);
    assert.equal(metric.participants, 0);
    assert.equal(metric.mean_score_rate, null);
  }
  assert.equal(result.studentMetrics.length, 12);
  assert.ok(result.studentMetrics.every((item) => item.score_rate === null));
});

test('学生不在 Scope 内：s02 只看到自己的数据', () => {
  const result = calculateKnowledgeMetrics(
    makeInput({ scope: { studentIds: ['s02'] } }),
  );

  assert.equal(result.quality.scope_events, 1);
  assert.equal(result.quality.valid_events, 1);
  assert.equal(result.studentMetrics.length, 4);
  assert.equal(knowledgeMetric(result, 'k01').participants, 0);
  assert.equal(knowledgeMetric(result, 'k01').mean_score_rate, null);
  assert.equal(knowledgeMetric(result, 'k02').participants, 1);
  assert.equal(knowledgeMetric(result, 'k02').mean_score_rate, 1);
  assert.equal(studentMetric(result, 's02', 'k01').score_rate, null);
});

test('题目不在 Scope 内：titleIds=[q01]，k02 题量降为 1', () => {
  const result = calculateKnowledgeMetrics(
    makeInput({ scope: { titleIds: ['q01'] } }),
  );

  assert.equal(result.quality.scope_events, 3);
  assert.equal(result.quality.out_of_scope_events, 1);
  assert.equal(knowledgeMetric(result, 'k01').question_count, 1);
  assert.equal(knowledgeMetric(result, 'k02').question_count, 1);
  assert.equal(knowledgeMetric(result, 'k02').participants, 1);
  assert.equal(knowledgeMetric(result, 'k02').mean_score_rate, 1);
  assert.equal(studentMetric(result, 's02', 'k02').score_rate, null);
});

test('未知 state 被排除，且不改变此前有效最终作答', () => {
  const events = clone(fixture.events);
  events.push(
    testEvent({
      time: 1693531000,
      state: 'Unknown_State',
      score: 2,
    }),
  );

  const result = calculateKnowledgeMetrics(
    makeInput({ events, scope: { cutoffTime: 1693533600 } }),
  );

  assert.equal(result.quality.input_events, 5);
  assert.equal(result.quality.scope_events, 4);
  assert.equal(result.quality.valid_events, 3);
  assert.equal(result.quality.invalid_events, 1);
  assert.equal(knowledgeMetric(result, 'k01').mean_score_rate, 0.5);
  assert.equal(studentMetric(result, 's01', 'k01').score_rate, 0.5);
});

test('非法 score（超过满分）被排除，缺失 score 不当作 0', () => {
  const tooHigh = clone(fixture.events);
  tooHigh.push(
    testEvent({ time: 1693531000, state: 'Absolutely_Correct', score: 3 }),
  );
  const tooHighResult = calculateKnowledgeMetrics(
    makeInput({ events: tooHigh, scope: { cutoffTime: 1693533600 } }),
  );
  assert.equal(tooHighResult.quality.invalid_events, 1);
  assert.equal(knowledgeMetric(tooHighResult, 'k01').mean_score_rate, 0.5);

  const missing = clone(fixture.events);
  const missingEvent = testEvent({
    time: 1693531000,
    state: 'Absolutely_Correct',
  });
  delete missingEvent.score;
  missing.push(missingEvent);
  const missingResult = calculateKnowledgeMetrics(
    makeInput({ events: missing, scope: { cutoffTime: 1693533600 } }),
  );
  assert.equal(missingResult.quality.invalid_events, 1);
  assert.equal(knowledgeMetric(missingResult, 'k01').mean_score_rate, 0.5);
});

test('非法 time 被排除，不参与最终作答', () => {
  const events = clone(fixture.events);
  events.push(
    testEvent({ time: 'not-a-number', state: 'Absolutely_Correct', score: 2 }),
  );

  const result = calculateKnowledgeMetrics(
    makeInput({ events, scope: { cutoffTime: 1693533600 } }),
  );

  assert.equal(result.quality.scope_events, 4);
  assert.equal(result.quality.valid_events, 3);
  assert.equal(result.quality.invalid_events, 1);
  assert.equal(knowledgeMetric(result, 'k01').mean_score_rate, 0.5);
  assertQualityInvariants(result.quality);
});

test('范围内 time 为字符串：计入 scope/invalid，不计入 out_of_scope', () => {
  const base = calculateKnowledgeMetrics(
    makeInput({ scope: { cutoffTime: 1693533600 } }),
  );
  const events = clone(fixture.events);
  events.push(testEvent({ time: 'bad-time' }));

  const result = calculateKnowledgeMetrics(
    makeInput({ events, scope: { cutoffTime: 1693533600 } }),
  );

  assert.equal(result.quality.input_events, base.quality.input_events + 1);
  assert.equal(result.quality.scope_events, base.quality.scope_events + 1);
  assert.equal(result.quality.invalid_events, base.quality.invalid_events + 1);
  assert.equal(
    result.quality.out_of_scope_events,
    base.quality.out_of_scope_events,
  );
  assertQualityInvariants(result.quality);
});

test('范围内 time 为 null：计入 scope/invalid，不计入 out_of_scope', () => {
  const base = calculateKnowledgeMetrics(
    makeInput({ scope: { cutoffTime: 1693533600 } }),
  );
  const events = clone(fixture.events);
  events.push(testEvent({ time: null }));

  const result = calculateKnowledgeMetrics(
    makeInput({ events, scope: { cutoffTime: 1693533600 } }),
  );

  assert.equal(result.quality.input_events, base.quality.input_events + 1);
  assert.equal(result.quality.scope_events, base.quality.scope_events + 1);
  assert.equal(result.quality.invalid_events, base.quality.invalid_events + 1);
  assert.equal(
    result.quality.out_of_scope_events,
    base.quality.out_of_scope_events,
  );
  assertQualityInvariants(result.quality);
});

test('范围内合法 time 但超过 cutoff：只计入 out_of_scope', () => {
  const base = calculateKnowledgeMetrics(
    makeInput({ scope: { cutoffTime: 1693533600 } }),
  );
  const events = clone(fixture.events);
  events.push(testEvent({ time: 1693533601 }));

  const result = calculateKnowledgeMetrics(
    makeInput({ events, scope: { cutoffTime: 1693533600 } }),
  );

  assert.equal(result.quality.input_events, base.quality.input_events + 1);
  assert.equal(result.quality.scope_events, base.quality.scope_events);
  assert.equal(result.quality.invalid_events, base.quality.invalid_events);
  assert.equal(
    result.quality.out_of_scope_events,
    base.quality.out_of_scope_events + 1,
  );
  assertQualityInvariants(result.quality);
});

test('混合事件：Scope 外学生/题目、超时、非法 time/score 的两个统计等式成立', () => {
  const events = clone(fixture.events);

  // Scope 外学生（时间在截止时刻内，确保只因学生被排除）
  events.push(
    testEvent({
      student_ID: 'sXX',
      title_ID: 'q01',
      time: 1693530000,
    }),
  );
  // Scope 外题目（时间在截止时刻内，确保只因题目被排除）
  events.push(
    testEvent({
      student_ID: 's01',
      title_ID: 'qXX',
      time: 1693530000,
    }),
  );
  // 学生、题目在范围内，但合法 time 超过终点
  events.push(
    testEvent({
      student_ID: 's02',
      title_ID: 'q02',
      time: 1693612801,
    }),
  );
  // 学生、题目在范围内，但 time 非法
  events.push(
    testEvent({
      time: 'bad-time',
    }),
  );
  // 学生、题目在范围内，但 score 超过满分 2（时间在截止时刻内）
  events.push(
    testEvent({
      time: 1693530000,
      score: 3,
    }),
  );

  const result = calculateKnowledgeMetrics(
    makeInput({ events, scope: { cutoffTime: 1693533600 } }),
  );

  // 截止 1693533600：fixture 第4条(1693612800)与新增超时事件均排除。
  assert.deepEqual(result.quality, {
    input_events: 9,
    scope_events: 5,
    valid_events: 3,
    invalid_events: 2,
    ambiguous_pairs: 0,
    final_attempt_pairs: 2,
    out_of_scope_events: 4,
  });
  assertQualityInvariants(result.quality);
});

test('同刻相同得分率：保留一条代表记录，不产生 ambiguous', () => {
  const events = clone(fixture.events);
  events.push(
    testEvent({
      time: 1693530000,
      state: 'Partially_Correct',
      score: 1,
    }),
  );

  const result = calculateKnowledgeMetrics(
    makeInput({ events, scope: { cutoffTime: 1693533600 } }),
  );

  assert.equal(result.quality.ambiguous_pairs, 0);
  assert.equal(result.quality.final_attempt_pairs, 2);
  assert.equal(result.quality.valid_events, 4);
  assert.equal(questionMetric(result, 's01', 'q01').attempts, 3);
  assert.equal(questionMetric(result, 's01', 'q01').score_rate, 0.5);
  assert.equal(knowledgeMetric(result, 'k01').mean_score_rate, 0.5);
});

test('同刻不同得分率：排除整个组合并计入 ambiguous_pairs', () => {
  const events = clone(fixture.events);
  events.push(
    testEvent({
      time: 1693530000,
      state: 'Absolutely_Correct',
      score: 2,
    }),
  );

  const result = calculateKnowledgeMetrics(
    makeInput({ events, scope: { cutoffTime: 1693533600 } }),
  );

  assert.equal(result.quality.ambiguous_pairs, 1);
  assert.equal(result.quality.final_attempt_pairs, 1);
  assert.equal(knowledgeMetric(result, 'k01').ambiguous_pairs, 1);
  assert.equal(knowledgeMetric(result, 'k01').participants, 0);
  assert.equal(knowledgeMetric(result, 'k01').mean_score_rate, null);
  assert.equal(knowledgeMetric(result, 'k02').ambiguous_pairs, 1);
  assert.equal(knowledgeMetric(result, 'k02').participants, 1);
  assert.equal(knowledgeMetric(result, 'k02').mean_score_rate, 1);

  const ambiguous = questionMetric(result, 's01', 'q01');
  assert.equal(ambiguous.ambiguous, true);
  assert.equal(ambiguous.score_rate, null);
  assert.equal(ambiguous.attempts, 3);
});

test('共享题目 q01 同时在 k01、k02、sk01、sk02 中计算，节点不重复', () => {
  const result = calculateKnowledgeMetrics(makeInput());

  assert.equal(knowledgeMetric(result, 'k01').question_count, 1);
  assert.equal(knowledgeMetric(result, 'k02').question_count, 2);
  assert.equal(knowledgeMetric(result, 'sk01').question_count, 1);
  assert.equal(knowledgeMetric(result, 'sk02').question_count, 2);

  assert.equal(studentMetric(result, 's01', 'k01').score_rate, 1);
  assert.equal(studentMetric(result, 's01', 'k02').score_rate, 1);
  assert.equal(studentMetric(result, 's01', 'sk01').score_rate, 1);
  assert.equal(studentMetric(result, 's01', 'sk02').score_rate, 1);
});

test('输入对象和事件数组不被修改', () => {
  const input = makeInput();
  const before = JSON.stringify(input);
  calculateKnowledgeMetrics(input);
  assert.equal(JSON.stringify(input), before);
});

test('Scope / metric 参数校验', () => {
  assert.ok(VALID_ANSWER_STATES.includes('Absolutely_Correct'));
  assert.equal(VALID_ANSWER_STATES.length, 12);

  assert.throws(
    () => calculateKnowledgeMetrics(makeInput({ scope: { studentIds: 'all' } })),
    KnowledgeMetricsError,
  );
  assert.throws(
    () => calculateKnowledgeMetrics(makeInput({ scope: { titleIds: null } })),
    KnowledgeMetricsError,
  );
  assert.throws(
    () => calculateKnowledgeMetrics(makeInput({ scope: { cutoffTime: '1693533600' } })),
    KnowledgeMetricsError,
  );
  assert.throws(
    () => calculateKnowledgeMetrics(makeInput({ metric: 'unknown_metric' })),
    KnowledgeMetricsError,
  );

  const result = calculateKnowledgeMetrics(makeInput({ metric: 'question_count' }));
  assert.equal(result.metric, 'question_count');
  assert.ok(result.knowledgeMetrics.every((item) => 'mean_score_rate' in item));
});
