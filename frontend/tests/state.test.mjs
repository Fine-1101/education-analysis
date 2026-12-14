// 共享状态与 B 接口的协作测试（PLAN2 §7、§13.2、§14）。
// 需要先执行 npm install 并运行 python scripts/build_web_data.py。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createWorkbench } from '../src/state.js';
import { createEventIndex, bjDateOf, bjDayEnd } from '../src/data/eventIndex.js';

const here = dirname(fileURLToPath(import.meta.url));
const publicData = join(here, '../public/data');
const studentsJson = JSON.parse(readFileSync(join(publicData, 'a_students.json'), 'utf8'));
const events = JSON.parse(readFileSync(join(publicData, 'events.json'), 'utf8'));
const daily = JSON.parse(readFileSync(join(publicData, 'events_daily.json'), 'utf8'));
const index = createEventIndex(events);
const ALL_TITLES = [...new Set(events.map(e => e.title_ID))];
const FULL_END = daily.max_event_time;

function makeModel() {
  return createWorkbench(studentsJson.students, {metricsRange: FULL_END});
}

test('数据规模：事件 231811 条、学生 1364 人、日索引最大截止 = 事件最大时间', () => {
  assert.equal(events.length, 231811);
  assert.equal(index.size, 231811);
  assert.equal(studentsJson.students.length, 1364);
  assert.equal(daily.max_event_time, FULL_END);
  assert.equal(daily.min_event_time, index.minTime);
  assert.equal(daily.max_event_time, index.maxTime);
  assert.equal(daily.day_count, daily.days.length);
  assert.equal(daily.span_days, daily.day_count + daily.days_without_events);
});

test('截至T绝不包含未来事件（全量按日核对 min/max 边界）', () => {
  for (const d of daily.days) {
    assert.equal(index.countUpTo(d.end_time) >= index.countUpTo(d.start_time - 1), true);
    const next = daily.days.find(x => x.start_time > d.start_time);
    const atEnd = index.countUpTo(d.end_time);
    if (next) assert.equal(atEnd, index.countUpTo(next.start_time - 1));
  }
  // 第一日前一帧为 0；最后一日终点为全部事件
  assert.equal(index.countUpTo(daily.min_event_time - 1), 0);
  assert.equal(index.countUpTo(daily.max_event_time), 231811);
});

test('日索引事件数之和 = 总事件数', () => {
  const sum = daily.days.reduce((n, d) => n + d.event_count, 0);
  assert.equal(sum, events.length);
  assert.equal(daily.days_without_events, daily.span_days - daily.day_count);
});

test('回放状态：setCutoff(transient) 播放帧不新增撤销项；一次拖动结束只产生一个历史项', () => {
  const m = makeModel();
  // 模拟从第一天（当日结束，规范：起始时无记录）开始播放：先拖动到第一天并结束。
  const firstEnd = bjDayEnd(daily.first_date);
  m.setCutoff(firstEnd, false); // 一次用户拖动：一个历史项
  const historyBefore = m.history.length;
  m.setPlaying(true);
  assert.equal(m.state.playing, true);
  const second = bjDayEnd(bjDateOf(firstEnd + 86400));
  const third = bjDayEnd(bjDateOf(firstEnd + 2 * 86400));
  m.setCutoff(second, true);
  m.setCutoff(third, true);
  assert.equal(m.history.length, historyBefore, '播放帧不应新增撤销项');
  assert.equal(m.state.playing, true, '播放帧不打断正在进行的播放（播放控制由时间轴负责）');
  m.setPlaying(false);
  assert.equal(m.state.playing, false);
  assert.equal(m.history.length, historyBefore + 1, '一次拖动/播放结束只产生一个撤销项');
  // 撤销恢复上一用户操作及截止时刻，并暂停播放（撤销回到拖动到 firstEnd 的那次操作）
  m.undo();
  assert.equal(m.state.cutoffTime, firstEnd);
  assert.equal(m.state.playing, false);
  assert.equal(m.history.length, historyBefore);
  // 再撤销回到拖到第一天之前（全周期终点）
  m.undo();
  assert.equal(m.state.cutoffTime, FULL_END);
  assert.equal(m.history.length, historyBefore - 1);
  // 非播放帧（用户拖动）：setCutoff 非 transient 仍暂停并新增一个历史项
  const h2 = m.history.length;
  m.setPlaying(true);
  m.setCutoff(bjDayEnd(bjDateOf(firstEnd + 86400)), false);
  assert.equal(m.state.playing, false);
  assert.equal(m.history.length, h2 + 1);
});

test('撤销在拖动中（未结束）能恢复到拖动前状态', () => {
  const m = makeModel();
  const target = bjDayEnd(daily.first_date);
  m.setCutoff(target, true);
  m.setCutoff(bjDayEnd(bjDateOf(target + 86400)), true);
  m.undo();
  assert.equal(m.state.cutoffTime, FULL_END);
  assert.equal(m.history.length, 0);
});

test('倒退到同一时刻结果一致（前进再倒退）', () => {
  const m = makeModel();
  const day = daily.days[Math.min(10, daily.days.length - 1)];
  const t = day.end_time;
  const scope = {studentIds: m.scopeStudents.value.map(s => s.student_ID), titleIds: ALL_TITLES, cutoffTime: t};
  const a = index.getEvents(scope).map(e => e.event_id);
  m.setCutoff(daily.max_event_time, true);
  m.setCutoff(t, true);
  const b = index.getEvents({...scope, cutoffTime: m.state.cutoffTime}).map(e => e.event_id);
  assert.deepEqual(a, b);
  assert.equal(m.state.cutoffTime, t);
});

test('拖动或改变分析范围时暂停播放；播放中改班级自动暂停', () => {
  const m = makeModel();
  m.setPlaying(true);
  m.setClass('Class1');
  assert.equal(m.state.playing, false);
  m.setPlaying(true);
  m.change({selectedStudentIds: [studentsJson.students[0].student_ID]});
  assert.equal(m.state.playing, false);
});

test('classSelection 变化的范围：Class1 截至终点的提交次数与事件查询一致', () => {
  const m = makeModel();
  m.setClass('Class1');
  const ids = m.scopeStudents.value.map(s => s.student_ID);
  const ev = index.getEvents({studentIds: ids, titleIds: ALL_TITLES, cutoffTime: FULL_END});
  const counts = new Map();
  for (const e of ev) counts.set(e.student_ID, (counts.get(e.student_ID) || 0) + 1);
  const sub = ids.reduce((n, id) => n + (counts.get(id) || 0), 0);
  const perClass = events.filter(e => e.class_name === 'Class1').length;
  assert.equal(sub, perClass);
});

test('时间轴终点：setCutoff 超过全周期终点会被截断为终点；终点时 setPlaying(true) 不生效', () => {
  const m = makeModel();
  m.setCutoff(FULL_END + 999999, true);
  assert.equal(m.state.cutoffTime, FULL_END);
  m.setPlaying(true);
  assert.equal(m.state.playing, false);
});

test('重置恢复全周期终点、默认指标与无临时选择；群体单独删除', () => {
  const m = makeModel();
  m.setCutoff(bjDayEnd(daily.days[1].date), true);
  m.setClass('Class2');
  m.save('群体X');
  m.reset();
  assert.equal(m.state.cutoffTime, FULL_END);
  assert.equal(m.state.classSelection, 'all');
  assert.equal(m.state.selectedStudentIds, null);
  assert.equal(m.cohorts.length, 1);
});
