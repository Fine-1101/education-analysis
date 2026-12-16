// C 模块真实数据验收测试：用 Python 独立复算（verify_expected.json）核对前端纯函数。
// 运行：node --test frontend/tests/questionMetrics.realdata.test.mjs
// 前置：frontend/public/data/{events,a_students,c_questions}.json 已生成，
//       且已运行 python scripts/verify_c_web.py 生成 verify_expected.json。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { calculateQuestionMetrics } from '../src/data/questionMetrics.js';

const here = dirname(fileURLToPath(import.meta.url));
const readJson = (relative) => JSON.parse(readFileSync(join(here, relative), 'utf8'));

const events = readJson('../public/data/events.json');
const students = readJson('../public/data/a_students.json').students;
const questions = readJson('../public/data/c_questions.json').questions;
const daily = readJson('../public/data/events_daily.json');
const expected = readJson('../../outputs/c_questions/web/verify_expected.json');
const allStudentIds = students.map((item) => item.student_ID);
const allTitleIds = questions.map((item) => item.title_ID);

function scopeStudentsOf(spec) {
  if (spec.studentScope === 'all') return allStudentIds;
  if (spec.studentScope.startsWith('class:')) {
    const className = spec.studentScope.slice('class:'.length);
    return students.filter((item) => item.class_name === className).map((item) => item.student_ID);
  }
  if (spec.studentScope.startsWith('student:')) {
    return [spec.studentScope.slice('student:'.length)];
  }
  throw new Error(`未知的 studentScope：${spec.studentScope}`);
}

const numText = (value) => (Number.isInteger(value) ? String(value) : String(value));
function pairDigest(studentQuestionMetrics) {
  const lines = studentQuestionMetrics.map((item) =>
    [
      item.student_ID,
      item.title_ID,
      String(item.attempts),
      numText(item.first.time),
      item.first.state,
      numText(item.first.score),
      numText(item.latest.time),
      item.latest.state,
      numText(item.latest.score),
    ].join('\t'),
  );
  if (lines.length === 0) return '';
  return createHash('sha256').update(lines.join('\n'), 'utf8').digest('hex');
}

function assertClose(actual, wanted, label) {
  if (wanted === null) {
    assert.equal(actual, null, `${label} 应为 null`);
    return;
  }
  assert.equal(typeof actual, 'number', `${label} 应为数值`);
  assert.ok(
    Math.abs(actual - wanted) <= 1e-9,
    `${label} 期望 ${wanted}，实际 ${actual}`,
  );
}

test('全周期终点与 v1 契约基准：231,811 输入事件中 6 条未知状态被 C 排除', () => {
  const fullAll = expected.cases.find((item) => item.id === 'full_all');
  assert.ok(fullAll);
  assert.equal(fullAll.cutoffTime, daily.max_event_time);
  const result = calculateQuestionMetrics({
    questions,
    events,
    scope: { studentIds: allStudentIds, titleIds: allTitleIds, cutoffTime: fullAll.cutoffTime },
  });
  assert.equal(result.quality.input_events, 231811);
  assert.equal(result.quality.scope_events, 231811);
  assert.equal(result.quality.valid_events, 231805);
  assert.equal(result.quality.excluded_unknown_state, 6);
  assert.equal(result.quality.excluded_invalid, 0);
  assert.equal(result.quality.out_of_scope_events, 0);
  assert.equal(result.quality.student_question_pairs, 50482);
  assert.equal(result.studentQuestionMetrics.length, 50482);
  assert.equal(result.questionMetrics.length, 38);
  assert.equal(result.excluded_records.length, 6);
  assert.ok(result.excluded_records.every((item) => item.reason === 'unknown_state'));
  assert.equal(result.summary.student_question_pairs, 50482);
  assertClose(result.summary.overall_first_accuracy, 0.3715581791529654, '总体首次正确率');
  assertClose(result.summary.overall_latest_accuracy, 0.738223525216909, '总体最终正确率');
  assertClose(result.summary.overall_latest_score_rate, 0.7638976929070428, '总体最终平均得分率');
  assertClose(result.summary.mean_attempts_per_pair, 4.591834713363179, '每组合平均尝试次数');
});

for (const testCase of expected.cases) {
  test(`Python 复算核对 · ${testCase.id}（${testCase.description}）`, () => {
    const studentIds = scopeStudentsOf(testCase);
    const started = performance.now();
    const result = calculateQuestionMetrics({
      questions,
      events,
      scope: {
        studentIds,
        titleIds: testCase.titleIds ?? allTitleIds,
        cutoffTime: testCase.cutoffTime,
      },
    });
    const elapsed = performance.now() - started;
    const wanted = testCase.expected;

    assert.deepEqual(result.quality, wanted.quality, 'quality 计数应与 Python 完全一致');
    assert.equal(result.summary.student_question_pairs, wanted.summary.student_question_pairs);
    assert.equal(result.summary.valid_events, wanted.summary.valid_events);
    assertClose(result.summary.overall_first_accuracy, wanted.summary.overall_first_accuracy, 'overall_first_accuracy');
    assertClose(result.summary.overall_latest_accuracy, wanted.summary.overall_latest_accuracy, 'overall_latest_accuracy');
    assertClose(
      result.summary.overall_latest_score_rate,
      wanted.summary.overall_latest_score_rate,
      'overall_latest_score_rate',
    );
    assertClose(result.summary.mean_attempts_per_pair, wanted.summary.mean_attempts_per_pair, 'mean_attempts_per_pair');

    assert.equal(result.questionMetrics.length, wanted.questionMetrics.length, '题目数');
    for (let index = 0; index < wanted.questionMetrics.length; index += 1) {
      const actual = result.questionMetrics[index];
      const target = wanted.questionMetrics[index];
      assert.equal(actual.title_ID, target.title_ID, `第 ${index} 题 title_ID`);
      assert.equal(actual.participants, target.participants, `${target.title_ID} participants`);
      assert.equal(actual.submission_count, target.submission_count, `${target.title_ID} submission_count`);
      for (const field of ['first_accuracy', 'latest_accuracy', 'mean_latest_score_rate', 'mean_attempts']) {
        assertClose(actual[field], target[field], `${target.title_ID}.${field}`);
      }
    }

    assert.equal(pairDigest(result.studentQuestionMetrics), wanted.pair_digest, '全部学生×题目组合摘要');

    assert.deepEqual(result.sample_records, wanted.sample_records, 'sample_records 前 3 个组合');

    if (testCase.id === 'full_all' || testCase.id === 'history_2023_12_31') {
      console.log(`  [${testCase.id}] ${studentIds.length} 名学生 / ${result.quality.valid_events} 条有效事件，耗时 ${elapsed.toFixed(1)} ms`);
    }
  });
}

test('历史截止日严格不含未来事件：逐日回溯结果一致', () => {
  const cutoff = expected.cases.find((item) => item.id === 'history_2023_11_15').cutoffTime;
  const early = calculateQuestionMetrics({
    questions,
    events: events.filter((event) => event.time <= cutoff),
    scope: { studentIds: allStudentIds, titleIds: allTitleIds, cutoffTime: cutoff },
  });
  const late = calculateQuestionMetrics({
    questions,
    events,
    scope: { studentIds: allStudentIds, titleIds: allTitleIds, cutoffTime: cutoff },
  });
  assert.equal(early.quality.valid_events, late.quality.valid_events);
  assert.equal(late.quality.out_of_scope_events, 231811 - late.quality.scope_events);
  assert.deepEqual(early.summary, late.summary);
  assert.deepEqual(early.questionMetrics, late.questionMetrics);
  assert.ok(
    late.studentQuestionMetrics.every(
      (item) => item.first.time <= cutoff && item.latest.time <= cutoff,
    ),
    '首次与最近作答都不得晚于截止时刻',
  );
});

test('范围联动：Class1 更早截止日的结果与全周期不同；空题集返回无数据', () => {
  const class1 = students.filter((item) => item.class_name === 'Class1').map((item) => item.student_ID);
  const history = calculateQuestionMetrics({
    questions,
    events,
    scope: {
      studentIds: class1,
      titleIds: allTitleIds,
      cutoffTime: 1697644799,
    },
  });
  const full = calculateQuestionMetrics({
    questions,
    events,
    scope: { studentIds: class1, titleIds: allTitleIds, cutoffTime: daily.max_event_time },
  });
  assert.equal(history.summary.student_question_pairs, 1181);
  assert.equal(full.summary.student_question_pairs, 3572);
  assert.ok(full.summary.overall_latest_accuracy > history.summary.overall_latest_accuracy);

  const empty = calculateQuestionMetrics({
    questions,
    events,
    scope: { studentIds: class1, titleIds: [], cutoffTime: daily.max_event_time },
  });
  assert.equal(empty.questionMetrics.length, 0);
  assert.equal(empty.studentQuestionMetrics.length, 0);
  assert.equal(empty.summary.overall_first_accuracy, null);
  assert.equal(empty.quality.valid_events, 0);
});
