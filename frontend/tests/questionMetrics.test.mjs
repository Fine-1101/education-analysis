// C 模块题目指标单元测试（DEVELOPMENT_PLAN §15 统一样例 + 边界场景）。
// 运行：node --test frontend/tests/questionMetrics.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  VALID_ANSWER_STATES,
  QuestionMetricsError,
  calculateQuestionMetrics,
  compareQuestionMetrics,
} from '../src/data/questionMetrics.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(readFileSync(join(here, '../../data/fixtures/workbench_v1.json'), 'utf8'));
const questions = fixture.questions;
const events = fixture.events;
const allStudents = fixture.students.map((s) => s.student_ID);
const allTitles = fixture.questions.map((q) => q.title_ID);
const END = 1693612800;

function run(scope) {
  return calculateQuestionMetrics({ questions, events, scope });
}
function metricOf(result, titleId) {
  return result.questionMetrics.find((item) => item.title_ID === titleId);
}
function pairOf(result, studentId, titleId) {
  return result.studentQuestionMetrics.find(
    (item) => item.student_ID === studentId && item.title_ID === titleId,
  );
}
function close(actual, expected, epsilon = 1e-12) {
  assert.ok(
    typeof actual === 'number' && Math.abs(actual - expected) <= epsilon,
    `期望 ${expected}，实际 ${actual}`,
  );
}

test('有效状态白名单为官方 12 种，不含未知占位', () => {
  assert.equal(VALID_ANSWER_STATES.length, 12);
  assert.ok(VALID_ANSWER_STATES.includes('Absolutely_Correct'));
  assert.ok(VALID_ANSWER_STATES.includes('Error9'));
  assert.ok(!VALID_ANSWER_STATES.includes('Unknown'));
});

test('§15.2 截止 1693526399：0 条事件，参与 0，得分率为 null 而不是 0', () => {
  const r = run({ studentIds: allStudents, titleIds: allTitles, cutoffTime: 1693526399 });
  assert.equal(r.quality.input_events, 4);
  assert.equal(r.quality.scope_events, 0);
  assert.equal(r.quality.valid_events, 0);
  assert.equal(r.quality.out_of_scope_events, 4);
  assert.equal(r.studentQuestionMetrics.length, 0);
  for (const titleId of allTitles) {
    const m = metricOf(r, titleId);
    assert.equal(m.participants, 0);
    assert.equal(m.submission_count, 0);
    assert.equal(m.first_accuracy, null);
    assert.equal(m.latest_accuracy, null);
    assert.equal(m.mean_latest_score_rate, null);
    assert.equal(m.mean_attempts, null);
  }
  assert.equal(r.summary.student_question_pairs, 0);
  assert.equal(r.summary.overall_first_accuracy, null);
  assert.equal(r.summary.overall_latest_accuracy, null);
  assert.equal(r.summary.mean_attempts_per_pair, null);
});

test('§15.2 截止 1693526400：只含第一条；s01 得分率 0，其余无数据', () => {
  const r = run({ studentIds: allStudents, titleIds: allTitles, cutoffTime: 1693526400 });
  assert.equal(r.quality.scope_events, 1);
  assert.equal(r.quality.valid_events, 1);
  const q01 = metricOf(r, 'q01');
  assert.equal(q01.participants, 1);
  assert.equal(q01.submission_count, 1);
  assert.equal(q01.first_accuracy, 0);
  assert.equal(q01.latest_accuracy, 0);
  assert.equal(q01.mean_latest_score_rate, 0);
  assert.equal(q01.mean_attempts, 1);
  const q02 = metricOf(r, 'q02');
  assert.equal(q02.participants, 0);
  assert.equal(q02.latest_accuracy, null);
  assert.equal(q02.mean_latest_score_rate, null);
  const pair = pairOf(r, 's01', 'q01');
  assert.equal(pair.attempts, 1);
  assert.equal(pair.first.event_id, 'fixture:1');
  assert.equal(pair.first.state, 'Error1');
  assert.equal(pair.first.score_rate, 0);
  assert.equal(pair.first.correct, false);
  assert.equal(pairOf(r, 's02', 'q02'), undefined);
  assert.equal(pairOf(r, 's03', 'q01'), undefined);
});

test('§15.2 截止 1693533600：3 条事件；最近作答为 Partially_Correct（得分 0.5，不计正确）', () => {
  const r = run({ studentIds: allStudents, titleIds: allTitles, cutoffTime: 1693533600 });
  assert.equal(r.quality.scope_events, 3);
  assert.equal(r.quality.valid_events, 3);
  assert.equal(r.quality.out_of_scope_events, 1);
  const s01 = pairOf(r, 's01', 'q01');
  assert.equal(s01.attempts, 2);
  assert.equal(s01.first.state, 'Error1');
  assert.equal(s01.first.score_rate, 0);
  assert.equal(s01.latest.event_id, 'fixture:2');
  assert.equal(s01.latest.state, 'Partially_Correct');
  assert.equal(s01.latest.score_rate, 0.5);
  assert.equal(s01.latest.correct, false);
  const q01 = metricOf(r, 'q01');
  assert.equal(q01.participants, 1);
  assert.equal(q01.submission_count, 2);
  assert.equal(q01.first_accuracy, 0);
  assert.equal(q01.latest_accuracy, 0);
  assert.equal(q01.mean_latest_score_rate, 0.5);
  assert.equal(q01.mean_attempts, 2);
  const q02 = metricOf(r, 'q02');
  assert.equal(q02.participants, 1);
  assert.equal(q02.first_accuracy, 1);
  assert.equal(q02.latest_accuracy, 1);
  assert.equal(q02.mean_latest_score_rate, 1);
  assert.equal(q02.mean_attempts, 1);
  // 历史时刻不得包含未来事件 fixture:4（1693612800）。
  assert.ok(s01.latest.time <= 1693533600);
});

test('§15.2 终点：2 个组合；组合等权首次正确率 0.5、最近正确率 1、平均尝试 2', () => {
  const r = run({ studentIds: allStudents, titleIds: allTitles, cutoffTime: END });
  assert.equal(r.quality.scope_events, 4);
  assert.equal(r.quality.valid_events, 4);
  assert.equal(r.studentQuestionMetrics.length, 2);
  assert.equal(r.summary.student_question_pairs, 2);
  assert.equal(r.summary.overall_first_accuracy, 0.5);
  assert.equal(r.summary.overall_latest_accuracy, 1);
  assert.equal(r.summary.overall_latest_score_rate, 1);
  assert.equal(r.summary.mean_attempts_per_pair, 2);
  const s01 = pairOf(r, 's01', 'q01');
  assert.equal(s01.attempts, 3);
  assert.equal(s01.first.event_id, 'fixture:1');
  assert.equal(s01.latest.event_id, 'fixture:4');
  assert.equal(s01.latest.correct, true);
  assert.equal(s01.latest.score_rate, 1);
  const s02 = pairOf(r, 's02', 'q02');
  assert.equal(s02.attempts, 1);
  assert.equal(s02.latest.correct, true);
  const q01 = metricOf(r, 'q01');
  assert.equal(q01.participants, 1);
  assert.equal(q01.submission_count, 3);
  assert.equal(q01.first_accuracy, 0);
  assert.equal(q01.latest_accuracy, 1);
  assert.equal(q01.mean_latest_score_rate, 1);
  assert.equal(q01.mean_attempts, 3);
});

test('§15.2 聚焦 k01（题集仅 q01）：3 条事件、参与 1、最近得分率 1；q02 事件出范围', () => {
  const r = run({ studentIds: allStudents, titleIds: ['q01'], cutoffTime: END });
  assert.equal(r.questionMetrics.length, 1);
  assert.equal(metricOf(r, 'q02'), undefined);
  assert.equal(r.quality.input_events, 4);
  assert.equal(r.quality.scope_events, 3);
  assert.equal(r.quality.valid_events, 3);
  assert.equal(r.quality.out_of_scope_events, 1);
  const q01 = metricOf(r, 'q01');
  assert.equal(q01.participants, 1);
  assert.equal(q01.submission_count, 3);
  assert.equal(q01.latest_accuracy, 1);
  assert.equal(q01.mean_latest_score_rate, 1);
});

test('§15.2 聚焦 k02（题集 q01+q02）：4 条事件、两题各有参与学生', () => {
  const r = run({ studentIds: allStudents, titleIds: ['q01', 'q02'], cutoffTime: END });
  assert.equal(r.quality.scope_events, 4);
  assert.equal(metricOf(r, 'q01').submission_count, 3);
  assert.equal(metricOf(r, 'q02').submission_count, 1);
  assert.equal(metricOf(r, 'q01').participants + metricOf(r, 'q02').participants, 2);
});

test('§15.2 只选 s03（Class2 无提交）：范围存在但事件 0 条，结果为 null', () => {
  const r = run({ studentIds: ['s03'], titleIds: allTitles, cutoffTime: END });
  assert.equal(r.quality.scope_events, 0);
  assert.equal(r.quality.out_of_scope_events, 4);
  assert.equal(r.studentQuestionMetrics.length, 0);
  for (const titleId of allTitles) {
    assert.equal(metricOf(r, titleId).participants, 0);
    assert.equal(metricOf(r, titleId).latest_accuracy, null);
  }
});

test('§15.2 临时选择 [] 不回退全部；题集 [] 返回空指标', () => {
  const noStudents = run({ studentIds: [], titleIds: allTitles, cutoffTime: END });
  assert.equal(noStudents.quality.scope_events, 0);
  assert.equal(noStudents.quality.out_of_scope_events, 4);
  assert.equal(noStudents.studentQuestionMetrics.length, 0);
  assert.equal(noStudents.questionMetrics.length, 2);
  assert.equal(metricOf(noStudents, 'q01').participants, 0);
  assert.equal(metricOf(noStudents, 'q01').mean_latest_score_rate, null);

  const noTitles = run({ studentIds: allStudents, titleIds: [], cutoffTime: END });
  assert.equal(noTitles.quality.scope_events, 0);
  assert.equal(noTitles.questionMetrics.length, 0);
  assert.equal(noTitles.studentQuestionMetrics.length, 0);
  assert.equal(noTitles.summary.overall_first_accuracy, null);
});

test('未知状态（null 或乱码）被排除并写入 excluded_records，不改变最近有效作答', () => {
  const evs = [
    ...events,
    {
      event_id: 'bad:1', student_ID: 's01', title_ID: 'q01', class_name: 'Class1',
      time: 1693700000, state: null, score: 0, source_file: 'bad', source_row: 1,
    },
    {
      event_id: 'bad:2', student_ID: 's02', title_ID: 'q02', class_name: 'Class1',
      time: 1693700001, state: '\ufffd\ufffd', score: 1, source_file: 'bad', source_row: 2,
    },
  ];
  const r = calculateQuestionMetrics({
    questions, events: evs, scope: { studentIds: allStudents, titleIds: allTitles, cutoffTime: 1693800000 },
  });
  assert.equal(r.quality.input_events, 6);
  assert.equal(r.quality.scope_events, 6);
  assert.equal(r.quality.valid_events, 4);
  assert.equal(r.quality.excluded_unknown_state, 2);
  assert.equal(r.quality.excluded_invalid, 0);
  assert.equal(r.excluded_records.length, 2);
  assert.deepEqual(r.excluded_records.map((item) => item.reason), ['unknown_state', 'unknown_state']);
  assert.deepEqual(r.excluded_records.map((item) => item.event_id), ['bad:1', 'bad:2']);
  assert.equal(pairOf(r, 's01', 'q01').latest.event_id, 'fixture:4');
  assert.equal(metricOf(r, 'q01').submission_count, 3);
  assert.equal(metricOf(r, 'q02').submission_count, 1);
});

test('非法时间与非法得分计入 excluded_invalid，不计入分母', () => {
  const evs = [
    ...events,
    { event_id: 'bad:time', student_ID: 's01', title_ID: 'q01', time: 'oops', state: 'Error1', score: 0, source_file: 'bad', source_row: 1 },
    { event_id: 'bad:score', student_ID: 's02', title_ID: 'q02', time: 1693700000, state: 'Error1', score: 99, source_file: 'bad', source_row: 2 },
    { event_id: 'bad:neg', student_ID: 's02', title_ID: 'q02', time: 1693700001, state: 'Error1', score: -1, source_file: 'bad', source_row: 3 },
  ];
  const r = calculateQuestionMetrics({
    questions, events: evs, scope: { studentIds: allStudents, titleIds: allTitles, cutoffTime: 1693800000 },
  });
  assert.equal(r.quality.valid_events, 4);
  assert.equal(r.quality.excluded_invalid, 3);
  assert.equal(r.quality.excluded_unknown_state, 0);
  assert.deepEqual(r.excluded_records.map((item) => item.reason), ['invalid_time', 'invalid_score', 'invalid_score']);
  assert.equal(metricOf(r, 'q01').submission_count, 3);
  assert.equal(metricOf(r, 'q02').submission_count, 1);
});

test('同刻多条：首次与最近都取最高分；并列最高分按来源文件/行号稳定取值', () => {
  const questions2 = [{ title_ID: 'qA', full_score: 2 }];
  const evs = [
    { event_id: 'e1', student_ID: 'u1', title_ID: 'qA', time: 100, state: 'Error1', score: 0, source_file: 'F1', source_row: 1 },
    { event_id: 'e2', student_ID: 'u1', title_ID: 'qA', time: 100, state: 'Partially_Correct', score: 1, source_file: 'F1', source_row: 2 },
    { event_id: 'e3', student_ID: 'u1', title_ID: 'qA', time: 200, state: 'Partially_Correct', score: 1, source_file: 'F1', source_row: 3 },
    { event_id: 'e4', student_ID: 'u1', title_ID: 'qA', time: 200, state: 'Absolutely_Correct', score: 2, source_file: 'F1', source_row: 4 },
  ];
  // 故意打乱输入顺序：同刻取最高分不依赖输入顺序。
  const r = calculateQuestionMetrics({
    questions: questions2,
    events: [evs[3], evs[0], evs[2], evs[1]],
    scope: { studentIds: ['u1'], titleIds: ['qA'], cutoffTime: 300 },
  });
  const pair = pairOf(r, 'u1', 'qA');
  assert.equal(pair.attempts, 4);
  assert.equal(pair.first.event_id, 'e2');
  assert.equal(pair.first.score_rate, 0.5);
  assert.equal(pair.latest.event_id, 'e4');
  assert.equal(pair.latest.score_rate, 1);
  assert.equal(pair.latest.correct, true);
  assert.equal(pair.tie_first, true);
  assert.equal(pair.tie_latest, true);
  assert.equal(r.quality.tie_first_pairs, 1);
  assert.equal(r.quality.tie_latest_pairs, 1);
  const m = metricOf(r, 'qA');
  assert.equal(m.participants, 1);
  assert.equal(m.submission_count, 4);
  assert.equal(m.first_accuracy, 0);
  assert.equal(m.latest_accuracy, 1);
  assert.equal(m.mean_latest_score_rate, 1);
  assert.equal(m.mean_attempts, 4);

  // 同刻同分但状态不同：按 (source_file, source_row) 升序取第一条，且与输入顺序无关。
  const tieEvents = [
    { event_id: 'z', student_ID: 'u1', title_ID: 'qA', time: 100, state: 'Partially_Correct', score: 2, source_file: 'B.csv', source_row: 1 },
    { event_id: 'a', student_ID: 'u1', title_ID: 'qA', time: 100, state: 'Absolutely_Correct', score: 2, source_file: 'A.csv', source_row: 9 },
  ];
  for (const order of [tieEvents, [...tieEvents].reverse()]) {
    const r2 = calculateQuestionMetrics({
      questions: questions2, events: order, scope: { studentIds: ['u1'], titleIds: ['qA'], cutoffTime: 300 },
    });
    const p2 = pairOf(r2, 'u1', 'qA');
    assert.equal(p2.first.event_id, 'a');
    assert.equal(p2.first.correct, true);
    assert.equal(p2.latest.event_id, 'a');
  }
});

test('无作答题目与无得分率不为 NaN/Infinity；不修改输入对象', () => {
  const snapshot = JSON.stringify({ questions, events });
  const evs = [
    ...events,
    { event_id: 'e:x', student_ID: 's03', title_ID: 'q01', time: 1693700000, state: 'Absolutely_Error', score: 0, source_file: 'F', source_row: 1 },
  ];
  const before = JSON.stringify({ questions, evs });
  const r = calculateQuestionMetrics({
    questions, events: evs, scope: { studentIds: allStudents, titleIds: allTitles, cutoffTime: 1693800000 },
  });
  assert.equal(JSON.stringify({ questions, events }), snapshot);
  assert.equal(JSON.stringify({ questions, evs }), before);
  assert.ok(Object.isFrozen(VALID_ANSWER_STATES));
  for (const m of r.questionMetrics) {
    for (const [key, value] of Object.entries(m)) {
      if (typeof value === 'number') assert.ok(Number.isFinite(value), `${key} 非有限数值`);
    }
  }
  const zero = metricOf(r, 'q01');
  assert.equal(typeof zero.latest_accuracy, 'number');
  assert.ok(zero.latest_accuracy >= 0 && zero.latest_accuracy <= 1);
});

test('错误输入抛出 QuestionMetricsError', () => {
  const valid = { questions, events, scope: { studentIds: [], titleIds: [], cutoffTime: END } };
  assert.throws(() => calculateQuestionMetrics(null), QuestionMetricsError);
  assert.throws(() => calculateQuestionMetrics({ ...valid, events: {} }), /events/);
  assert.throws(() => calculateQuestionMetrics({ ...valid, questions: 'x' }), /questions/);
  assert.throws(
    () => calculateQuestionMetrics({ ...valid, questions: [{ title_ID: 'q01', full_score: 0 }] }),
    /full_score/,
  );
  assert.throws(
    () => calculateQuestionMetrics({ ...valid, questions: [{ title_ID: 'q01', full_score: 1 }, { title_ID: 'q01', full_score: 1 }] }),
    /重复/,
  );
  assert.throws(() => calculateQuestionMetrics({ ...valid, scope: null }), /scope/);
  assert.throws(
    () => calculateQuestionMetrics({ ...valid, scope: { studentIds: null, titleIds: [], cutoffTime: END } }),
    /studentIds/,
  );
  assert.throws(
    () => calculateQuestionMetrics({ ...valid, scope: { studentIds: [], titleIds: ['q01'], cutoffTime: NaN } }),
    /cutoffTime/,
  );
});

test('compareQuestionMetrics：同一时刻同一题；一侧无数据时差值为 null', () => {
  const at = 1693533600;
  const r = compareQuestionMetrics({
    questions, events, titleIds: allTitles, cutoffTime: at, titleId: 'q01',
    leftStudentIds: ['s01'], rightStudentIds: ['s02'],
  });
  assert.equal(r.titleId, 'q01');
  assert.equal(r.left.student_count, 1);
  assert.equal(r.left.participants, 1);
  assert.equal(r.left.submission_count, 2);
  assert.equal(r.left.first_accuracy, 0);
  assert.equal(r.left.latest_accuracy, 0);
  assert.equal(r.left.mean_latest_score_rate, 0.5);
  assert.equal(r.left.mean_attempts, 2);
  assert.equal(r.left.covered_questions, 1);
  assert.equal(r.left.total_questions, 2);
  assert.equal(r.right.student_count, 1);
  assert.equal(r.right.participants, 0);
  assert.equal(r.right.first_accuracy, null);
  assert.equal(r.right.latest_accuracy, null);
  assert.equal(r.right.mean_latest_score_rate, null);
  assert.equal(r.right.mean_attempts, null);
  // s02 在 q01 上无作答，但在同题集的 q02 上有作答，因此覆盖题量为 1。
  assert.equal(r.right.covered_questions, 1);
  assert.equal(r.right.total_questions, 2);
  assert.equal(r.delta.participants, 1);
  assert.equal(r.delta.submission_count, 2);
  assert.equal(r.delta.first_accuracy, null);
  assert.equal(r.delta.latest_accuracy, null);
  assert.equal(r.delta.mean_latest_score_rate, null);
  assert.equal(r.delta.mean_attempts, null);
  assert.equal(r.overlap_count, 0);
  assert.equal(r.quality.left.valid_events, 2);
  assert.equal(r.quality.right.valid_events, 1);
});

test('compareQuestionMetrics：同群体对比带重叠人数；不同截止时刻结果不同', () => {
  const atEnd = END;
  const leftIds = ['s01', 's02'];
  const rightIds = ['s02'];
  const r = compareQuestionMetrics({
    questions, events, titleIds: allTitles, cutoffTime: atEnd, titleId: 'q02',
    leftStudentIds: leftIds, rightStudentIds: rightIds,
  });
  assert.equal(r.overlap_count, 1);
  assert.equal(r.left.student_count, 2);
  assert.equal(r.left.participants, 1);
  assert.equal(r.left.latest_accuracy, 1);
  assert.equal(r.right.participants, 1);
  assert.equal(r.right.latest_accuracy, 1);
  assert.equal(r.delta.latest_accuracy, 0);
  assert.equal(r.delta.mean_attempts, 0);

  // 同两群体在更早时刻：s02 的 q02 事件（1693533600）尚未发生 → 两侧都无数据。
  const early = compareQuestionMetrics({
    questions, events, titleIds: allTitles, cutoffTime: 1693530000, titleId: 'q02',
    leftStudentIds: leftIds, rightStudentIds: rightIds,
  });
  assert.equal(early.left.participants, 0);
  assert.equal(early.right.participants, 0);
  assert.equal(early.left.latest_accuracy, null);
  assert.equal(early.right.latest_accuracy, null);
});

test('compareQuestionMetrics：两侧均有数据时差值为左减右；题集外 titleId 报错', () => {
  const questions2 = [
    { title_ID: 'qA', full_score: 2 },
    { title_ID: 'qB', full_score: 1 },
  ];
  const evs = [
    { event_id: 'a1', student_ID: 'a', title_ID: 'qA', time: 100, state: 'Error1', score: 0, source_file: 'F', source_row: 1 },
    { event_id: 'a2', student_ID: 'a', title_ID: 'qA', time: 200, state: 'Absolutely_Correct', score: 2, source_file: 'F', source_row: 2 },
    { event_id: 'b1', student_ID: 'b', title_ID: 'qA', time: 100, state: 'Absolutely_Correct', score: 2, source_file: 'F', source_row: 3 },
  ];
  const r = compareQuestionMetrics({
    questions: questions2, events: evs, titleIds: ['qA', 'qB'], cutoffTime: 300, titleId: 'qA',
    leftStudentIds: ['a'], rightStudentIds: ['b'],
  });
  assert.equal(r.left.first_accuracy, 0);
  assert.equal(r.left.latest_accuracy, 1);
  assert.equal(r.left.mean_attempts, 2);
  assert.equal(r.right.first_accuracy, 1);
  assert.equal(r.right.latest_accuracy, 1);
  assert.equal(r.right.mean_attempts, 1);
  assert.equal(r.delta.first_accuracy, -1);
  assert.equal(r.delta.latest_accuracy, 0);
  assert.equal(r.delta.mean_latest_score_rate, 0);
  assert.equal(r.delta.mean_attempts, 1);
  assert.equal(r.delta.participants, 0);
  assert.equal(r.delta.submission_count, 1);
  assert.equal(r.left.covered_questions, 1);
  assert.equal(r.left.total_questions, 2);

  // 截止 150：a 只有错误作答，b 已正确 → 首次与最近正确率差值均为 -1。
  const at150 = compareQuestionMetrics({
    questions: questions2, events: evs, titleIds: ['qA', 'qB'], cutoffTime: 150, titleId: 'qA',
    leftStudentIds: ['a'], rightStudentIds: ['b'],
  });
  assert.equal(at150.left.latest_accuracy, 0);
  assert.equal(at150.right.latest_accuracy, 1);
  assert.equal(at150.delta.latest_accuracy, -1);
  assert.equal(at150.delta.mean_attempts, 0);

  assert.throws(
    () => compareQuestionMetrics({
      questions: questions2, events: evs, titleIds: ['qA'], cutoffTime: 300, titleId: 'qB',
      leftStudentIds: ['a'], rightStudentIds: ['b'],
    }),
    /题集/,
  );
  assert.throws(
    () => compareQuestionMetrics({
      questions: questions2, events: evs, titleIds: ['qA'], cutoffTime: 300, titleId: 'nope',
      leftStudentIds: ['a'], rightStudentIds: ['b'],
    }),
    /题目表/,
  );
});
