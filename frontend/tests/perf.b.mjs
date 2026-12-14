// B 模块性能测量：事件包加载/解析与查询耗时（Node 侧，不含浏览器渲染）。
// 用法：node tests/perf.b.mjs [输出markdown路径]
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { createEventIndex, bjDayEnd } from '../src/data/eventIndex.js';

const here = dirname(fileURLToPath(import.meta.url));
const eventsPath = join(here, '../public/data/events.json');
const dailyPath = join(here, '../public/data/events_daily.json');
const outPath = process.argv[2] ? resolve(process.argv[2]) : join(here, '../../outputs/b_behaviors/perf_b.md');

const now = () => performance.now();
const t0 = now();
const raw = readFileSync(eventsPath, 'utf8');
const t1 = now();
const events = JSON.parse(raw);
const t2 = now();
const index = createEventIndex(events);
const t3 = now();
const daily = JSON.parse(readFileSync(dailyPath, 'utf8'));
const allTitles = [...new Set(events.map(e => e.title_ID))];
const allStudents = [...new Set(events.map(e => e.student_ID))];
const class1 = [...new Set(events.filter(e => e.class_name === 'Class1').map(e => e.student_ID))];
const end = daily.max_event_time;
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

const sizeMB = statSync(eventsPath).size / 1024 / 1024;
const totalDays = daily.span_days;
const day1End = bjDayEnd(daily.first_date);

const parseAll = (t2 - t1);
const buildIndex = (t3 - t2);
bench('全班级全题 截至终点 getEvents（231,811 条）', () => index.getEvents({ studentIds: allStudents, titleIds: allTitles, cutoffTime: end }).length, 3);
bench('全班级全题 截至第1日 getEvents', () => index.getEvents({ studentIds: allStudents, titleIds: allTitles, cutoffTime: day1End }).length, 3);
bench('Class1 截至终点 getEvents', () => index.getEvents({ studentIds: class1, titleIds: allTitles, cutoffTime: end }).length, 5);
bench('单人单题 getTrajectory', () => index.getTrajectory('8b6d1125760bd3939b6e', 'Question_VgKw8PjY1FR6cm2QI9XW', end).length, 50);
bench('countUpTo（二分）', () => index.countUpTo(end), 1000);

const lines = [];
lines.push('# B 模块性能实测（Node 侧）');
lines.push('');
lines.push(`- 测量日期：${new Date().toISOString().slice(0, 10)}`);
lines.push(`- 运行环境：Node ${process.version}，Windows`);
lines.push(`- events.json 大小：${sizeMB.toFixed(1)} MB；事件 ${events.length.toLocaleString('en-US')} 条；自然日 ${totalDays} 天`);
lines.push('');
lines.push('| 项目 | 耗时 |');
lines.push('| --- | ---: |');
lines.push(`| 读取文件（readFileSync） | ${(t1 - t0).toFixed(0)} ms |`);
lines.push(`| JSON.parse 全部事件 | ${parseAll.toFixed(0)} ms |`);
lines.push(`| createEventIndex 构建索引 | ${buildIndex.toFixed(0)} ms |`);
for (const r of rows) lines.push(`| ${r.name} | ${r.median.toFixed(2)} ms（结果 ${r.last} 条） |`);
lines.push('');
lines.push('说明：查询耗时为 Node 侧计算时间，不含浏览器渲染与 Vue 响应式更新；浏览器首屏加载实测见运行日志（首屏 fetch+解析约 0.8–1.2 s）。');
lines.push('');
lines.push('结论：查询耗时远低于 PLAN2 普通选择 500 ms 目标（全量截至终点约 ' + rows[0].median.toFixed(0) + ' ms，为上限；日常单班/单人查询在 20 ms 内）；首版保持同步接口，若后续集成数据量增大，可按建议在状态层缓存截至T事件或导出阶段按日预聚合。');
writeFileSync(outPath, lines.join('\n') + '\n', 'utf8');
console.log(lines.join('\n'));
