// B 模块事件索引测试（PLAN2 §15 统一样例 + 同刻/倒退/边界场景）。
// 运行：node --test frontend/tests
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  createEventIndex, bjDateOf, bjDayStart, bjDayEnd, bjDatesBetween,
  formatBjTime, isUnknownState, stateLabel,
} from '../src/data/eventIndex.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(readFileSync(join(here, '../../data/fixtures/workbench_v1.json'), 'utf8'));
const index = createEventIndex(fixture.events);
const allTitles = fixture.questions.map(q => q.title_ID);

test('统一样例 fixture:1 的时间为北京时间 2023-09-01 08:00:00', () => {
  assert.equal(bjDateOf(fixture.events[0].time), '2023-09-01');
  assert.equal(formatBjTime(fixture.events[0].time), '2023-09-01 08:00:00');
});

test('北京时间自然日边界：上一日结束 = 下一日 00:00:00 减 1', () => {
  // 1693526399 = 2023-08-31 23:59:59 UTC = 2023-09-01 07:59:59 北京时间；
  // 1693526400 = 2023-09-01 00:00:00 UTC = 2023-09-01 08:00:00 北京时间（样例第一条事件）。
  assert.equal(bjDateOf(1693526399), '2023-09-01');
  assert.equal(bjDateOf(1693526400), '2023-09-01');
  assert.equal(formatBjTime(1693526400), '2023-09-01 08:00:00');
  assert.equal(formatBjTime(1693526400, {withDate: false}), '08:00:00');
  // 北京时间 2023-08-31 的结束时刻 = 1693497599；1693497600 = 2023-09-01 00:00:00 北京时间
  assert.equal(bjDateOf(1693497599), '2023-08-31');
  assert.equal(bjDayEnd('2023-08-31'), 1693497599);
  assert.equal(bjDayStart('2023-09-01'), 1693497600);
  assert.equal(bjDayStart('2023-09-01') - 1, bjDayEnd('2023-08-31'));
  // 2023-09-01 结束时刻为 2023-09-02 00:00:00 北京时间减 1（= 2023-09-01 16:00:00 UTC = 1693583999）
  assert.equal(bjDayEnd('2023-09-01'), 1693583999);
  assert.equal(bjDateOf(1693583999), '2023-09-01');
  assert.equal(bjDateOf(1693584000), '2023-09-02');
  // 样例最后一条事件 1693612800 = 2023-09-02 08:00:00 北京时间
  assert.equal(formatBjTime(1693612800), '2023-09-02 08:00:00');
  // 日期区间含无事件日期
  assert.deepEqual(bjDatesBetween('2023-08-31', '2023-09-02'), ['2023-08-31', '2023-09-01', '2023-09-02']);
});

test('PLAN2 15.2：截止 1693526399 无事件', () => {
  assert.equal(index.getEvents({studentIds: ['s01', 's02', 's03'], titleIds: allTitles, cutoffTime: 1693526399}).length, 0);
  assert.equal(index.countUpTo(1693526399), 0);
});

test('PLAN2 15.2：截止 1693526400 只含第 1 条事件；学生与题集条件生效', () => {
  const r = index.getEvents({studentIds: ['s01', 's02', 's03'], titleIds: allTitles, cutoffTime: 1693526400});
  assert.deepEqual(r.map(e => e.event_id), ['fixture:1']);
  assert.equal(index.getEvents({studentIds: ['s02'], titleIds: allTitles, cutoffTime: 1693526400}).length, 0);
  assert.equal(index.getEvents({studentIds: ['s01'], titleIds: ['q02'], cutoffTime: 1693526400}).length, 0);
});

test('PLAN2 15.2：截止 1693533600 为 3 条；聚焦 k01（q01）为 3 条属于 s01', () => {
  const r = index.getEvents({studentIds: ['s01', 's02', 's03'], titleIds: allTitles, cutoffTime: 1693533600});
  assert.equal(r.length, 3);
  assert.deepEqual(r.map(e => e.event_id), ['fixture:1', 'fixture:2', 'fixture:3']);
  const k01 = index.getEvents({studentIds: ['s01', 's02', 's03'], titleIds: ['q01'], cutoffTime: 1693612800});
  assert.equal(k01.length, 3);
  assert.deepEqual(k01.map(e => e.event_id), ['fixture:1', 'fixture:2', 'fixture:4']);
  assert.deepEqual(index.getEvents({studentIds: ['s03'], titleIds: allTitles, cutoffTime: 1693612800}), []);
});

test('PLAN2 15.2：终点 4 条事件；s03 无事件；空题集/空学生集不回退全部', () => {
  const end = 1693612800;
  assert.equal(index.getEvents({studentIds: ['s01', 's02', 's03'], titleIds: allTitles, cutoffTime: end}).length, 4);
  assert.equal(index.getEvents({studentIds: ['s01', 's02', 's03'], titleIds: ['q02'], cutoffTime: end}).length, 1);
  assert.equal(index.getEvents({studentIds: ['s03'], titleIds: allTitles, cutoffTime: end}).length, 0);
  assert.equal(index.getEvents({studentIds: [], titleIds: allTitles, cutoffTime: end}).length, 0);
  assert.equal(index.getEvents({studentIds: ['s01'], titleIds: [], cutoffTime: end}).length, 0);
});

test('轨迹：s01/q01 在终点为 3 条，按 time 升序；中途截断', () => {
  const traj = index.getTrajectory('s01', 'q01', 1693612800);
  assert.deepEqual(traj.map(e => e.event_id), ['fixture:1', 'fixture:2', 'fixture:4']);
  assert.deepEqual(traj.map(e => e.time), [1693526400, 1693530000, 1693612800]);
  assert.deepEqual(index.getTrajectory('s01', 'q01', 1693530000).map(e => e.event_id), ['fixture:1', 'fixture:2']);
  assert.deepEqual(index.getTrajectory('s02', 'q02', 1693612800).map(e => e.event_id), ['fixture:3']);
  assert.deepEqual(index.getTrajectory('s03', 'q01', 1693612800), []);
  assert.deepEqual(index.getTrajectory('s01', 'q02', 1693612800), []);
});

test('轨迹与范围必须给出学生与题目（plAN2 §14：二者均非空）', () => {
  assert.throws(() => index.getTrajectory('', 'q01', 1693612800), /studentId/);
  assert.throws(() => index.getTrajectory('s01', '', 1693612800), /titleId/);
  assert.throws(() => index.getTrajectory('s01', 'q01', NaN), /cutoffTime/);
  assert.throws(() => index.getEvents({studentIds: null, titleIds: [], cutoffTime: 1}), /scope|Scope|studentIds|titleIds/i);
  assert.throws(() => index.getEvents({studentIds: [], titleIds: [], cutoffTime: undefined}), /cutoffTime/i);
});

test('前进再倒退到同一时刻结果一致', () => {
  const t = 1693533600;
  const scope = {studentIds: ['s01', 's02', 's03'], titleIds: allTitles, cutoffTime: t};
  const a = index.getEvents(scope).map(e => e.event_id);
  index.getEvents({...scope, cutoffTime: 1693650000});
  const b = index.getEvents({...scope, cutoffTime: t}).map(e => e.event_id);
  assert.deepEqual(a, b);
  assert.deepEqual(index.getTrajectory('s01', 'q01', t).map(e => e.event_id), index.getTrajectory('s01', 'q01', t).map(e => e.event_id));
});

test('同秒多条记录：并列保留，按 event_id 稳定排列，不按输入顺序', () => {
  const t = 1700000000;
  const mk = (id) => ({event_id: id, student_ID: 'sx', title_ID: 'qx', class_name: 'Class1', time: t, state: 'Error1', score: 0, source_file: 'f.csv', source_row: 1});
  // 故意打乱输入顺序
  const idx = createEventIndex([mk('f.csv:9'), mk('f.csv:3'), mk('f.csv:5')]);
  const r = idx.getTrajectory('sx', 'qx', t);
  assert.deepEqual(r.map(e => e.event_id), ['f.csv:3', 'f.csv:5', 'f.csv:9']);
  // 同秒 + 后一秒
  const idx2 = createEventIndex([mk('f.csv:8'), {...mk('f.csv:2'), time: t + 1}, mk('f.csv:4')]);
  assert.deepEqual(idx2.getTrajectory('sx', 'qx', t + 1).map(e => e.event_id), ['f.csv:4', 'f.csv:8', 'f.csv:2']);
  // 截止边界含同秒事件
  assert.equal(idx2.getTrajectory('sx', 'qx', t).length, 2);
  assert.equal(idx2.countUpTo(t), 2);
});

test('未知状态：官方 12 种之外（含乱码）标记为未知状态', () => {
  assert.equal(isUnknownState('Absolutely_Correct'), false);
  assert.equal(isUnknownState('Error9'), false);
  assert.equal(isUnknownState('\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD'), true);
  assert.equal(isUnknownState(null), true);
  assert.equal(stateLabel('Absolutely_Correct'), '完全正确');
  assert.equal(stateLabel('Error3'), '错误类型 3');
  assert.equal(stateLabel('\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD'), '未知状态（原值无法识别）');
  // B 查询不做 C 的状态过滤：未知状态事件照常返回
  const unk = {event_id: 'f.csv:1', student_ID: 'su', title_ID: 'qu', class_name: 'Class1', time: 100, state: '\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD', score: 0, source_file: 'f.csv', source_row: 1};
  const idx = createEventIndex([unk]);
  assert.equal(idx.getEvents({studentIds: ['su'], titleIds: ['qu'], cutoffTime: 100}).length, 1);
  assert.equal(idx.getTrajectory('su', 'qu', 100).length, 1);
});

test('标记的同刻事件可被识别（markSameTime 语义由组件按 time 判断）', () => {
  const t = 1700000000;
  const mk = (id, time) => ({event_id: id, student_ID: 'sx', title_ID: 'qx', class_name: 'Class1', time, state: 'Error1', score: 0, source_file: 'f.csv', source_row: 1});
  const events = createEventIndex([mk('f.csv:1', t), mk('f.csv:2', t), mk('f.csv:3', t + 5)]).getTrajectory('sx', 'qx', t + 5);
  const flags = events.map((e, i) => events.filter(x => x.time === e.time).length > 1);
  assert.deepEqual(flags, [true, true, false]);
});
