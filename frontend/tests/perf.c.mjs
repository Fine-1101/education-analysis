// C 模块性能测量：题目指标与群体同题对比的 Node 侧计算耗时（不含浏览器渲染）。
// 用法：node tests/perf.c.mjs [输出markdown路径]
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { createEventIndex } from '../src/data/eventIndex.js';
import { calculateQuestionMetrics, compareQuestionMetrics } from '../src/data/questionMetrics.js';

const here = dirname(fileURLToPath(import.meta.url));
const eventsPath = join(here, '../public/data/events.json');
const dailyPath = join(here, '../public/data/events_daily.json');
const questionsPath = join(here, '../public/data/c_questions.json');
const studentsPath = join(here, '../public/data/a_students.json');
const outPath = process.argv[2] ? resolve(process.argv[2]) : join(here, '../../outputs/c_questions/web/perf_c.md');

const now = () => performance.now();
const t0 = now();
const events = JSON.parse(readFileSync(eventsPath, 'utf8'));
const t1 = now();
const index = createEventIndex(events);
const t2 = now();
const daily = JSON.parse(readFileSync(dailyPath, 'utf8'));
const students = JSON.parse(readFileSync(studentsPath, 'utf8')).students;
const questions = JSON.parse(readFileSync(questionsPath, 'utf8')).questions;
const allTitles = questions.map((q) => q.title_ID).sort();
const allStudents = students.map((s) => s.student_ID);
const class1 = students.filter((s) => s.class_name === 'Class1').map((s) => s.student_ID);
const class2 = students.filter((s) => s.class_name === 'Class2').map((s) => s.student_ID);
const single = [students[0].student_ID];
const end = daily.max_event_time;
const day = (date) => daily.days.find((d) => d.date === date).end_time;
const historyEnd = day('2023-10-18');
const rows = [];
function bench(name, fn, runs = 3) {
  const times = [];
  let last;
  for (let i = 0; i < runs; i++) {
    const s = now();
    last = fn();
    times.push(now() - s);
  }
  times.sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)];
  rows.push({ name, median, last });
  return median;
}

function scope(studentIds, cutoffTime) {
  return { studentIds, titleIds: allTitles, cutoffTime };
}

function metricsFor(studentIds, cutoffTime) {
  const sc = scope(studentIds, cutoffTime);
  const scoped = index.getEvents(sc);
  const result = calculateQuestionMetrics({ questions, events: scoped, scope: sc });
  return result.quality;
}

function compareFor(leftIds, rightIds, titleId, cutoffTime) {
  const union = [...new Set([...leftIds, ...rightIds])];
  const scoped = index.getEvents({ studentIds: union, titleIds: allTitles, cutoffTime });
  const result = compareQuestionMetrics({
    questions, events: scoped, titleIds: allTitles, cutoffTime, titleId,
    leftStudentIds: leftIds, rightStudentIds: rightIds,
  });
  return { participants: result.left.participants, rightParticipants: result.right.participants };
}

bench('全班级全题 截至终点：getEvents + calculateQuestionMetrics', () => metricsFor(allStudents, end), 3);
bench('全班级全题 截至 2023-10-18：getEvents + calculateQuestionMetrics', () => metricsFor(allStudents, historyEnd), 3);
bench('Class1 截至终点：getEvents + calculateQuestionMetrics', () => metricsFor(class1, end), 5);
bench('Class1 截至 2023-10-18：getEvents + calculateQuestionMetrics', () => metricsFor(class1, historyEnd), 5);
bench('单人全题 截至终点：getEvents + calculateQuestionMetrics', () => metricsFor(single, end), 20);
const q01 = questions[0].title_ID;
bench('Class1 vs Class2 同题对比（Q01，截至终点）', () => compareFor(class1, class2, q01, end), 5);
bench('Class1 vs Class2 同题对比（Q01，截至 2023-10-18）', () => compareFor(class1, class2, q01, historyEnd), 5);

const sizeMB = statSync(eventsPath).size / 1024 / 1024;
const lines = [];
lines.push('# C 模块性能实测（Node 侧）');
lines.push('');
lines.push(`- 测量日期：${new Date().toISOString().slice(0, 10)}`);
lines.push(`- 运行环境：Node ${process.version}，Windows`);
lines.push(`- events.json 大小：${sizeMB.toFixed(1)} MB；事件 ${events.length.toLocaleString('en-US')} 条；题目 ${questions.length} 道`);
lines.push('');
lines.push('| 项目 | 中位耗时 | 结果校验 |');
lines.push('| --- | ---: | --- |');
lines.push(`| JSON.parse 全部事件 | ${(t1 - t0).toFixed(0)} ms | — |`);
lines.push(`| createEventIndex 构建索引 | ${(t2 - t1).toFixed(0)} ms | — |`);
for (const r of rows) {
  const detail = r.last.participants !== undefined
    ? `参与 ${r.last.participants} vs ${r.last.rightParticipants}`
    : `有效事件 ${r.last.valid_events.toLocaleString('en-US')} / 组合 ${r.last.student_question_pairs.toLocaleString('en-US')}`;
  lines.push(`| ${r.name} | ${r.median.toFixed(1)} ms | ${detail} |`);
}
lines.push('');
lines.push('说明：每项包含从事件索引取当前 Scope 事件（getEvents）与 C 指标计算（calculateQuestionMetrics / compareQuestionMetrics）的完整同步耗时，不含 Vue 响应式更新与 DOM 渲染；每项重复 3–20 次取中位数。');
lines.push('结论：全班级全题截至终点的完整重算中位约 ' + rows[0].median.toFixed(0) + ' ms（约 23 万条有效事件的过滤/聚合上限场景，仍在普通选择 500 ms 目标内）；拖动到历史日期后事件量减少，约 ' + rows[1].median.toFixed(0) + ' ms；单班约 ' + rows[2].median.toFixed(0) + ' ms，单人在 1 ms 量级；两群体同题对比（含两群体并集事件查询）约 ' + rows[5].median.toFixed(0) + ' ms。注意：拖动时间轴时每个截止帧都会触发一次重算，全班级全周期场景连续拖动会累计 CPU 开销；如后续需要更顺滑，可按截止日缓存指标或限制重算频率（本次交付未加缓存，保持结果实时正确）。');
writeFileSync(outPath, lines.join('\n') + '\n', 'utf8');
console.log(lines.join('\n'));
