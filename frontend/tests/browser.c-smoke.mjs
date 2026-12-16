// C 模块浏览器交互冒烟测试（需要前端 dev/preview 服务 + puppeteer-core + Edge/Chrome）。
// 用法：node --test tests/browser.c-smoke.mjs
// 环境变量：WORKBENCH_URL（默认 http://localhost:5173/）、EDGE_PATH、C_SCREENSHOT_DIR。
// 期望值来源：真实 events.json / a_students.json / c_questions.json 与 Python 独立复算的 verify_expected.json。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const URL = process.env.WORKBENCH_URL || 'http://localhost:5173/';
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const SHOTS = resolve(process.env.C_SCREENSHOT_DIR || join(here, '../../outputs/c_questions/web/screenshots'));
const SKIP = !existsSync(EDGE);

const daily = JSON.parse(readFileSync(join(here, '../public/data/events_daily.json'), 'utf8'));
const events = JSON.parse(readFileSync(join(here, '../public/data/events.json'), 'utf8'));
const students = JSON.parse(readFileSync(join(here, '../public/data/a_students.json'), 'utf8')).students;
const cq = JSON.parse(readFileSync(join(here, '../public/data/c_questions.json'), 'utf8'));
const questions = cq.questions;
const expected = JSON.parse(readFileSync(join(here, '../../outputs/c_questions/web/verify_expected.json'), 'utf8'));
const fullCase = expected.cases.find((c) => c.id === 'full_all');
const fullByTitle = new Map(fullCase.expected.questionMetrics.map((m) => [m.title_ID, m]));

const FULL_END = daily.max_event_time;
const VALID_STATES = new Set([
  'Absolutely_Correct', 'Partially_Correct', 'Absolutely_Error',
  'Error1', 'Error2', 'Error3', 'Error4', 'Error5', 'Error6', 'Error7', 'Error8', 'Error9',
]);
const Q01 = questions.find((q) => q.short_id === 'Q01').title_ID;
const Q03 = questions.find((q) => q.short_id === 'Q03').title_ID;
const Q20 = questions.find((q) => q.short_id === 'Q20').title_ID;
const Q32 = questions.find((q) => q.short_id === 'Q32').title_ID;
const HISTORY_DATE = '2023-10-18';
const HISTORY_DAY_INDEX = daily.days.findIndex((d) => d.date === HISTORY_DATE) + 1;
const HISTORY_CUTOFF = daily.days[HISTORY_DAY_INDEX - 1].end_time;
const Q01_HISTORY = expected.cases.find((c) => c.id === 'history_2023_10_18_class1').expected.questionMetrics
  .find((m) => m.title_ID === Q01);

const pct = (v) => (v === null || v === undefined ? '无数据' : `${(v * 100).toFixed(2)}%`);
const int = (v) => (v === null || v === undefined ? '无数据' : Number(v).toLocaleString('en-US'));
const dec = (v) => (v === null || v === undefined ? '无数据' : Number(v).toFixed(2));

function stateLabel(state) {
  if (state === 'Absolutely_Correct') return '完全正确';
  if (state === 'Partially_Correct') return '部分正确';
  if (state === 'Absolutely_Error') return '完全错误';
  const m = /^Error(\d+)$/.exec(state);
  if (m) return `错误类型 ${m[1]}`;
  return '未知状态';
}

function idsOfClass(className) {
  return students.filter((s) => s.class_name === className).map((s) => s.student_ID);
}

// 独立于前端模块的简单复算：仅用于生成浏览器断言期望值。
function aggregate(studentIds, titleId, cutoff) {
  const idSet = new Set(studentIds);
  const fullScore = questions.find((q) => q.title_ID === titleId).full_score;
  const pairs = new Map();
  for (const e of events) {
    if (e.title_ID !== titleId || e.time > cutoff || !idSet.has(e.student_ID) || !VALID_STATES.has(e.state)) continue;
    let p = pairs.get(e.student_ID);
    if (!p) { p = { attempts: 0, first: null, last: null }; pairs.set(e.student_ID, p); }
    p.attempts += 1;
    if (!p.first || e.time < p.first.time || (e.time === p.first.time && e.score > p.first.score)) p.first = e;
    if (!p.last || e.time > p.last.time || (e.time === p.last.time && e.score > p.last.score)) p.last = e;
  }
  let submissionCount = 0;
  let firstCorrect = 0;
  let latestCorrect = 0;
  let latestRateSum = 0;
  let attemptSum = 0;
  const pairInfo = new Map();
  for (const [sid, p] of pairs) {
    submissionCount += p.attempts;
    if (p.first.state === 'Absolutely_Correct') firstCorrect += 1;
    if (p.last.state === 'Absolutely_Correct') latestCorrect += 1;
    latestRateSum += p.last.score / fullScore;
    attemptSum += p.attempts;
    pairInfo.set(sid, { attempts: p.attempts, first: p.first, last: p.last });
  }
  const n = pairs.size;
  return {
    participants: n,
    submission_count: submissionCount,
    full_score: fullScore,
    first_accuracy: n ? firstCorrect / n : null,
    latest_accuracy: n ? latestCorrect / n : null,
    mean_latest_score_rate: n ? latestRateSum / n : null,
    mean_attempts: n ? attemptSum / n : null,
    pairs: pairInfo,
  };
}

function coveredTitles(studentIds, cutoff) {
  const idSet = new Set(studentIds);
  const titles = new Set();
  for (const e of events) {
    if (e.time <= cutoff && idSet.has(e.student_ID) && VALID_STATES.has(e.state) && fullByTitle.has(e.title_ID)) {
      titles.add(e.title_ID);
    }
  }
  return titles.size;
}

function expectedTrajectory(studentId, titleId, cutoff = Infinity) {
  return events
    .filter((e) => e.student_ID === studentId && e.title_ID === titleId && e.time <= cutoff)
    .sort((a, b) => (a.time - b.time) || (a.event_id < b.event_id ? -1 : a.event_id > b.event_id ? 1 : 0));
}

function expectedOrder(key, dir) {
  const sign = dir === 'asc' ? 1 : -1;
  const list = questions.map((q) => ({
    title_ID: q.title_ID,
    value:
      key === 'short_id' ? q.short_id
        : key === 'full_score' ? q.full_score
          : fullByTitle.get(q.title_ID)?.[key] ?? null,
  }));
  list.sort((a, b) => {
    const am = a.value === null || a.value === undefined;
    const bm = b.value === null || b.value === undefined;
    if (am || bm) {
      if (am !== bm) return am ? 1 : -1;
      return a.title_ID < b.title_ID ? -1 : a.title_ID > b.title_ID ? 1 : 0;
    }
    if (typeof a.value === 'number' && typeof b.value === 'number') {
      if (a.value !== b.value) return (a.value - b.value) * sign;
    } else {
      const c = a.value < b.value ? -1 : a.value > b.value ? 1 : 0;
      if (c !== 0) return c * sign;
    }
    return a.title_ID < b.title_ID ? -1 : a.title_ID > b.title_ID ? 1 : 0;
  });
  return list.map((x) => x.title_ID);
}

let puppeteer, browser, page;
before(async () => {
  if (SKIP) return;
  mkdirSync(SHOTS, { recursive: true });
  puppeteer = (await import('puppeteer-core')).default;
  browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: ['--no-first-run', '--disable-gpu', '--window-size=1500,1000'],
    defaultViewport: { width: 1500, height: 1000 },
  });
  page = await browser.newPage();
  page.on('pageerror', (e) => console.error('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => document.querySelector('.timeline input[type="range"]'), { timeout: 120000 });
  await page.waitForFunction(() => document.querySelector('.metrics strong')?.textContent.trim() === '1364', { timeout: 120000 });
  await page.waitForFunction(() => document.querySelectorAll('.question-search__row').length === 38, { timeout: 120000 });
});
after(async () => { if (browser) await browser.close(); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function text(sel) {
  return page.$eval(sel, (el) => el.textContent.replace(/\s+/g, ' ').trim());
}
async function waitForText(sel, needle, timeout = 15000) {
  await page.waitForFunction(
    (s, t) => {
      const el = document.querySelector(s);
      return !!el && el.textContent.replace(/\s+/g, ' ').includes(t);
    },
    { timeout },
    sel, needle,
  );
}
async function setSlider(dayIndex) {
  await page.$eval('.timeline input[type="range"]', (el, v) => {
    el.value = String(v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, dayIndex);
  await sleep(350);
}
async function clickButton(containerSel, label) {
  await page.evaluate((containerSel, label) => {
    const b = [...document.querySelectorAll(`${containerSel} button`)].find((x) => x.textContent.trim() === label);
    if (!b) throw new Error(`找不到按钮 ${label}`);
    b.click();
  }, containerSel, label);
}
async function resetAll() {
  await clickButton('.app-header .tools', '重置');
  await page.waitForFunction(
    () => document.querySelector('.notice')?.textContent.includes('全周期终点')
      && document.querySelector('.metrics article strong')?.textContent.trim() === '1364',
    { timeout: 15000 },
  );
  await sleep(150);
}
async function setInput(selector, value) {
  await page.$eval(selector, (el, v) => {
    el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
  await sleep(120);
}
async function setNativeSelect(selector, value) {
  await page.$eval(selector, (el, v) => {
    el.value = v;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
  await sleep(150);
}
async function setSort(key, dir) {
  await setNativeSelect('.question-search__sort', key);
  const label = await text('.question-search__dir');
  const isDesc = label.includes('降序');
  if ((dir === 'desc') !== isDesc) {
    await page.click('.question-search__dir');
    await sleep(120);
  }
}
async function searchRows() {
  return page.$$eval('.question-search__row', (els) => els.map((e) => e.dataset.titleId));
}
async function clickRow(titleId) {
  await page.evaluate((id) => {
    const b = document.querySelector(`.question-search__row[data-title-id="${id}"]`);
    if (!b) throw new Error(`找不到题目行 ${id}`);
    b.click();
  }, titleId);
  await page.waitForSelector(`.question-detail[data-title-id="${titleId}"]`, { timeout: 10000 });
  await sleep(120);
}
async function metricCards() {
  return page.$$eval('.question-detail__card', (els) => Object.fromEntries(
    els.map((e) => [e.dataset.metric, {
      label: e.querySelector('small').textContent.trim(),
      value: e.querySelector('strong').textContent.trim(),
    }]),
  ));
}
async function compareRows() {
  return page.$$eval('.question-compare tr[data-row]', (rows) => Object.fromEntries(
    rows.map((tr) => [tr.dataset.row, [...tr.querySelectorAll('td')].map((td) => td.textContent.trim())]),
  ));
}
async function selectCohort(slotLabel, cohortName) {
  await page.evaluate((slot, name) => {
    const selects = [...document.querySelectorAll('section.canvas select')];
    const sel = selects.find((s) => s.options.length && s.options[0].textContent.trim() === slot);
    if (!sel) throw new Error(`找不到群体下拉框 ${slot}`);
    const opt = [...sel.options].find((o) => o.textContent.trim() === name);
    if (!opt) throw new Error(`找不到群体 ${name}`);
    sel.value = opt.value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }, slotLabel, cohortName);
  await sleep(250);
}
async function saveCohort(name) {
  await setInput('aside input[placeholder="群体名称"]', name);
  await page.waitForFunction(() => {
    const b = [...document.querySelectorAll('aside button')].find((x) => x.textContent.trim().startsWith('保存 '));
    return !!b && !b.disabled;
  }, { timeout: 5000 });
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('aside button')].find((x) => x.textContent.trim().startsWith('保存 '));
    b.click();
  });
  await page.waitForFunction(
    (n) => [...document.querySelectorAll('.cohort')].some((el) => el.textContent.includes(n)),
    { timeout: 5000 },
    name,
  );
  await sleep(100);
}
async function deleteAllCohorts() {
  for (let i = 0; i < 10; i += 1) {
    const count = await page.$$eval('.cohort', (els) => els.length);
    if (!count) break;
    await page.evaluate(() => document.querySelector('.cohort button').click());
    await sleep(150);
  }
  await page.waitForFunction(() => !document.querySelector('.cohort'), { timeout: 5000 });
  await sleep(150);
}

function assertCompareTable(rows, left, right, leftCovered, rightCovered, leftCount, rightCount, isFull) {
  const latestLabel = isFull ? '最终正确率' : '最近作答正确率';
  const rateLabel = isFull ? '最终平均得分率' : '最近平均得分率';
  assert.deepEqual(Object.keys(rows), [
    'student_count', 'participants', 'submission_count', 'covered_questions',
    'first_accuracy', 'latest_accuracy', 'mean_latest_score_rate', 'mean_attempts',
  ]);
  assert.deepEqual(rows.student_count, ['群体人数', String(leftCount), String(rightCount), '—']);
  assert.deepEqual(rows.participants, ['参与人数（样本量）', int(left.participants), int(right.participants), rows.participants[3]]);
  assert.deepEqual(rows.submission_count, ['提交量（C 有效状态）', int(left.submission_count), int(right.submission_count), rows.submission_count[3]]);
  assert.deepEqual(rows.covered_questions, ['覆盖题量 / 题集题量', `${leftCovered} / 38`, `${rightCovered} / 38`, '—']);
  assert.deepEqual(rows.first_accuracy.slice(0, 3), ['首次正确率', pct(left.first_accuracy), pct(right.first_accuracy)]);
  assert.deepEqual(rows.latest_accuracy.slice(0, 3), [latestLabel, pct(left.latest_accuracy), pct(right.latest_accuracy)]);
  assert.deepEqual(rows.mean_latest_score_rate.slice(0, 3), [rateLabel, pct(left.mean_latest_score_rate), pct(right.mean_latest_score_rate)]);
  assert.deepEqual(rows.mean_attempts.slice(0, 3), ['平均尝试次数', dec(left.mean_attempts), dec(right.mean_attempts)]);

  const checkIntDelta = (prev, next, nextKey) => {
    assert.equal(nextKey, (prev - next > 0 ? '+' : '') + (prev - next).toLocaleString('en-US'));
  };
  checkIntDelta(left.participants, right.participants, rows.participants[3]);
  checkIntDelta(left.submission_count, right.submission_count, rows.submission_count[3]);

  const checkFloatDelta = (l, r, textValue, scale, unit) => {
    if (l === null || r === null) {
      assert.equal(textValue, '不计算（一侧无数据）');
      return;
    }
    const re = unit === 'pp' ? /^([+-]?)(\d+\.\d{2}) 个百分点$/ : /^([+-]?)(\d+\.\d{2})$/;
    const m = re.exec(textValue);
    assert.ok(m, `差值格式不符：${textValue}`);
    const shown = (m[1] === '-' ? -1 : 1) * Number(m[2]);
    const raw = (l - r) * scale;
    assert.ok(Math.abs(shown - raw) <= 0.011, `显示差值 ${shown} 应接近复算差值 ${raw}`);
  };
  checkFloatDelta(left.first_accuracy, right.first_accuracy, rows.first_accuracy[3], 100, 'pp');
  checkFloatDelta(left.latest_accuracy, right.latest_accuracy, rows.latest_accuracy[3], 100, 'pp');
  checkFloatDelta(left.mean_latest_score_rate, right.mean_latest_score_rate, rows.mean_latest_score_rate[3], 100, 'pp');
  checkFloatDelta(left.mean_attempts, right.mean_attempts, rows.mean_attempts[3], 1, 'dec');
}

test('初始加载：38 题列表、全周期措辞、未聚焦时详情占位、对比区占位', async () => {
  if (SKIP) return;
  const rows = await searchRows();
  assert.equal(rows.length, 38);
  assert.equal(rows[0], Q01);
  assert.equal(rows[37], questions.find((q) => q.short_id === 'Q38').title_ID);
  const q01Row = await text(`.question-search__row[data-title-id="${Q01}"]`);
  assert.ok(q01Row.includes('Q01'));
  assert.ok(q01Row.includes(Q01));
  assert.ok(q01Row.includes('满分 2'));
  assert.ok(q01Row.includes('参与 1360'));
  assert.ok(q01Row.includes('首次 20.29%'));
  assert.ok(q01Row.includes('最终 69.85%'));
  assert.ok(q01Row.includes('平均得分率 79.01%'));
  assert.ok(q01Row.includes('候选需复核 4 项'));
  const q20Row = await text(`.question-search__row[data-title-id="${Q20}"]`);
  assert.ok(q20Row.includes('Q20'));
  assert.ok(q20Row.includes('最终 72.35%'));
  assert.ok(!q20Row.includes('候选需复核'));
  const meta = await text('.question-search__meta');
  assert.ok(meta.includes('共 38 题，当前匹配 38 题'));
  assert.ok(meta.includes('1364 名学生 · 38 题 · 全周期终点（最终作答）'));
  assert.ok(meta.includes('短编号仅用于显示，点击与联动一律传完整 title_ID'));
  assert.equal(await page.$$eval('.question-detail', (els) => els.length), 0);
  assert.match(await text('aside .slot'), /C 题目详情/);
  assert.ok((await text('footer')).includes('未聚焦题目'));
  assert.equal(await page.$$eval('.compare-c', (els) => els.length), 0, '未固定两个群体时不显示对比区');
  await page.screenshot({ path: join(SHOTS, '01-初始全周期题目搜索.png'), fullPage: true });
});

test('题目搜索与排序：短编号/完整 title_ID/无匹配、各排序字段与升降序', async () => {
  if (SKIP) return;
  await setInput('.question-search__input', 'Q32');
  assert.deepEqual(await searchRows(), [Q32]);
  const q32Row = await text(`.question-search__row[data-title-id="${Q32}"]`);
  assert.ok(q32Row.includes('Q32'));
  assert.ok(q32Row.includes('满分 1'));
  assert.ok(q32Row.includes('参与 1359'));
  assert.ok(q32Row.includes('首次 17.00%'));
  assert.ok(q32Row.includes('最终 68.06%'));
  assert.ok(q32Row.includes('平均得分率 68.06%'));
  assert.ok(q32Row.includes('候选需复核 4 项'));
  assert.ok((await text('.question-search__meta')).includes('当前匹配 1 题'));

  await setInput('.question-search__input', Q20);
  assert.deepEqual(await searchRows(), [Q20]);
  const q20Row = await text(`.question-search__row[data-title-id="${Q20}"]`);
  assert.ok(q20Row.includes('Q20'));
  assert.ok(q20Row.includes('首次 35.54%'));
  assert.ok(q20Row.includes('最终 72.35%'));
  assert.ok(!q20Row.includes('候选需复核'));

  await setInput('.question-search__input', 'zzz');
  assert.deepEqual(await searchRows(), []);
  assert.match(await text('.question-search__empty'), /没有匹配的题目/);

  await setInput('.question-search__input', '');
  assert.equal((await searchRows()).length, 38);

  await setSort('latest_accuracy', 'asc');
  assert.deepEqual(await searchRows(), expectedOrder('latest_accuracy', 'asc'));
  assert.equal((await searchRows())[0], Q32, '最近/最终正确率最低的 Q32 应排第一');
  await setSort('latest_accuracy', 'desc');
  assert.deepEqual(await searchRows(), expectedOrder('latest_accuracy', 'desc'));
  await page.screenshot({ path: join(SHOTS, '02-题目搜索与排序.png'), fullPage: true });
  await setSort('first_accuracy', 'asc');
  assert.deepEqual(await searchRows(), expectedOrder('first_accuracy', 'asc'));
  await setSort('participants', 'desc');
  assert.deepEqual(await searchRows(), expectedOrder('participants', 'desc'));
  await setSort('submission_count', 'desc');
  assert.deepEqual(await searchRows(), expectedOrder('submission_count', 'desc'));
  await setSort('mean_attempts', 'desc');
  assert.deepEqual(await searchRows(), expectedOrder('mean_attempts', 'desc'));
  await setSort('mean_latest_score_rate', 'desc');
  assert.deepEqual(await searchRows(), expectedOrder('mean_latest_score_rate', 'desc'));
  await setSort('full_score', 'desc');
  assert.deepEqual(await searchRows(), expectedOrder('full_score', 'desc'));
  await setSort('short_id', 'asc');
  assert.deepEqual(await searchRows(), expectedOrder('short_id', 'asc'));
});

test('点击题目同页展开详情：指标、候选复核、知识点、学生明细与未知状态口径对账', async () => {
  if (SKIP) return;
  const urlBefore = page.url();
  await clickRow(Q01);
  assert.equal(page.url(), urlBefore, '点击题目不应跳转到独立页面');
  assert.equal(await text('.question-detail__short'), 'Q01');
  assert.equal(await text('.question-detail__id'), Q01);
  const meta = await text('.question-detail__meta');
  assert.ok(meta.includes('满分 2 分'));
  assert.ok(meta.includes('范围：1364 名学生 · 题集 38 题 · 全周期终点 2024-01-25 12:58:46（北京时间）'));
  const review = await text('.question-detail__review');
  assert.ok(review.includes('候选需复核：命中 4 项判据'));
  assert.ok(review.includes('低最终正确率'));
  assert.ok(review.includes('仅为需复核对象，不直接称为不合理题目'));
  const knowledge = await page.$$eval('.question-detail__knowledge-btn', (els) => els.map((e) => e.dataset.knowledgeId));
  assert.deepEqual(knowledge, ['t5V9e', 't5V9e_e1k6cixp']);

  const m = fullByTitle.get(Q01);
  const cards = await metricCards();
  assert.deepEqual(cards.participants, { label: '参与人数', value: int(m.participants) });
  assert.equal(cards.participants.value, '1,360');
  assert.deepEqual(cards.submission_count, { label: '提交量（C 有效状态）', value: int(m.submission_count) });
  assert.equal(cards.submission_count.value, '12,004');
  assert.deepEqual(cards.first_accuracy, { label: '首次正确率', value: pct(m.first_accuracy) });
  assert.equal(cards.first_accuracy.value, '20.29%');
  assert.deepEqual(cards.latest_accuracy, { label: '最终正确率', value: pct(m.latest_accuracy) });
  assert.equal(cards.latest_accuracy.value, '69.85%');
  assert.deepEqual(cards.mean_latest_score_rate, { label: '最终平均得分率', value: pct(m.mean_latest_score_rate) });
  assert.equal(cards.mean_latest_score_rate.value, '79.01%');
  assert.deepEqual(cards.mean_attempts, { label: '平均尝试次数', value: dec(m.mean_attempts) });
  assert.equal(cards.mean_attempts.value, '8.83');

  const note = await text('.question-detail__note');
  assert.ok(note.includes('全周期终点称“最终作答”'));
  assert.ok(note.includes('正确仅指 Absolutely_Correct'));
  assert.ok(note.includes('Partially_Correct 计得分但不计完全正确'));
  assert.ok(note.includes('未知状态已排除'));
  const quality = await text('.question-detail__quality');
  assert.ok(quality.includes('本范围输入事件 231,811 条，有效 231,805 条，排除未知状态 6 条'));
  assert.ok(quality.includes('B 行为事件含未知状态，C 指标排除后计数少于 B 属于口径差异'));

  assert.ok((await text('.question-detail__subtitle')).includes('学生作答明细（1360 人）'));
  assert.equal(await page.$$eval('.question-detail__student', (els) => els.length), 30);
  const more = await text('.question-detail__more');
  assert.ok(more.includes('显示全部 1360 人（当前显示前 30 人）'));
  const nodata = await text('.question-detail__nodata');
  assert.ok(nodata.includes('范围内另有 4 名学生无有效作答（显示无数据，不计 0 分）'));
  await page.evaluate(() => document.querySelector('.question-detail__nodata-toggle').click());
  await page.waitForSelector('.question-detail__nodata-list li', { timeout: 5000 });
  const nodataIds = await page.$$eval('.question-detail__nodata-list li', (els) => els.map((e) => e.dataset.nodataStudent));
  assert.equal(nodataIds.length, 4);
  const q01Attempted = new Set(events.filter((e) => e.title_ID === Q01 && VALID_STATES.has(e.state)).map((e) => e.student_ID));
  for (const id of nodataIds) {
    assert.ok(!q01Attempted.has(id), `${id} 应在 Q01 上无有效作答`);
  }

  const q01Row = await text(`.question-search__row[data-title-id="${Q01}"]`);
  assert.ok(q01Row.includes('Q01'));
  assert.equal(await page.$eval(`.question-search__row[data-title-id="${Q01}"]`, (el) => el.getAttribute('aria-pressed')), 'true');
  assert.equal(await page.$eval(`.question-search__row[data-title-id="${Q01}"]`, (el) => el.classList.contains('is-focused')), true);
  assert.equal(await page.$eval(`.question-search__row[data-title-id="${Q20}"]`, (el) => el.classList.contains('is-focused')), false);
  assert.equal(await text('.question-search__clear'), '取消聚焦');
  const searchMeta = await text('.question-search__meta');
  assert.ok(searchMeta.includes('1364 名学生 · 38 题'), '聚焦题目不应隐式缩小题目分母');
  const footer = await text('footer');
  assert.ok(footer.includes(`Q01（${Q01}）`));
  assert.ok(footer.includes('全周期终点'));
  await page.screenshot({ path: join(SHOTS, '03-题目详情与口径对账.png'), fullPage: true });
});

test('题目详情选择学生与 B 轨迹联动：同一完整 title_ID、同一截止时刻', async () => {
  if (SKIP) return;
  await resetAll();
  assert.equal(await page.$$eval('.question-detail', (els) => els.length), 0, '重置后应取消聚焦');
  await clickRow(Q01);
  const agg = aggregate(students.map((s) => s.student_ID), Q01, FULL_END);
  assert.equal(agg.participants, 1360);
  const firstStudent = [...agg.pairs.keys()].sort()[0];
  const firstArticle = await page.$eval('.question-detail__student', (el) => el.dataset.studentId);
  assert.equal(firstArticle, firstStudent);
  const p = agg.pairs.get(firstStudent);
  const fullScore = agg.full_score;
  const rowText = await text(`.question-detail__student[data-student-id="${firstStudent}"]`);
  assert.ok(rowText.includes(`尝试 ${p.attempts} 次`));
  assert.ok(rowText.includes(`最近 ${stateLabel(p.last.state)} ${pct(p.last.score / fullScore)}`));
  assert.ok(rowText.includes(`首次 ${stateLabel(p.first.state)} ${pct(p.first.score / fullScore)}`));

  await page.evaluate((sid) => {
    document.querySelector(`.question-detail__student[data-student-id="${sid}"] .question-detail__student-btn`).click();
  }, firstStudent);
  await page.waitForFunction((sid) => document.querySelector('.id')?.textContent.trim() === sid, { timeout: 5000 }, firstStudent);

  await page.evaluate((sid) => {
    document.querySelector(`.question-detail__student[data-student-id="${sid}"] .question-detail__trajectory-btn`).click();
  }, firstStudent);
  await page.waitForSelector('.trajectory', { timeout: 10000 });
  await sleep(150);
  const trajMeta = await page.$$eval('.trajectory__meta', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
  assert.ok(trajMeta.some((t) => t.includes(firstStudent)));
  assert.ok(trajMeta.some((t) => t.includes(Q01)));
  assert.ok(trajMeta.some((t) => t.includes('截至 2024-01-25 12:58:46（北京时间）')));
  const expectedRows = expectedTrajectory(firstStudent, Q01);
  const trajRows = await page.$$eval('.trajectory__row', (els) => els.length);
  assert.equal(trajRows, expectedRows.length);
  assert.ok(expectedRows.length >= 1);
  const firstTrajRow = await text('.trajectory__row');
  assert.ok(firstTrajRow.includes(`${expectedRows[0].score} 分`));
  await page.evaluate(() => {
    const rows = document.querySelectorAll('.trajectory__row');
    rows[rows.length - 1].click();
  });
  await page.waitForSelector('.trajectory__detail', { timeout: 5000 });
  assert.ok((await text('.trajectory__detail')).includes(expectedRows[expectedRows.length - 1].event_id));
  await page.screenshot({ path: join(SHOTS, '04-题目详情学生轨迹联动.png'), fullPage: true });
});

test('历史截止时刻：最近作答措辞、Class1 数值复算、轨迹截断与无数据展示', async () => {
  if (SKIP) return;
  await resetAll();
  await clickRow(Q01);
  await page.select('.app-header select', 'Class1');
  await waitForText('.question-detail__meta', '范围：96 名学生 · 题集 38 题');
  const class1Ids = idsOfClass('Class1');
  const fullAgg = aggregate(class1Ids, Q01, FULL_END);
  let cards = await metricCards();
  assert.equal(cards.participants.value, int(fullAgg.participants));
  assert.equal(cards.participants.value, '96');
  assert.equal(cards.submission_count.value, '1,035');
  assert.equal(cards.first_accuracy.value, pct(fullAgg.first_accuracy));
  assert.equal(cards.latest_accuracy.label, '最终正确率');
  assert.equal(cards.latest_accuracy.value, pct(fullAgg.latest_accuracy));
  assert.equal(cards.latest_accuracy.value, '71.88%');
  assert.equal(cards.mean_latest_score_rate.label, '最终平均得分率');
  assert.equal(cards.mean_latest_score_rate.value, pct(fullAgg.mean_latest_score_rate));
  assert.equal(cards.mean_latest_score_rate.value, '82.29%');
  assert.equal(cards.mean_attempts.value, dec(fullAgg.mean_attempts));
  assert.equal(cards.mean_attempts.value, '10.78');

  await setSlider(HISTORY_DAY_INDEX);
  await waitForText('.question-detail__meta', '截至 2023-10-18 23:59:59（北京时间）');
  const histAgg = aggregate(class1Ids, Q01, HISTORY_CUTOFF);
  assert.equal(histAgg.participants, Q01_HISTORY.participants);
  assert.equal(histAgg.first_accuracy, Q01_HISTORY.first_accuracy);
  assert.equal(histAgg.latest_accuracy, Q01_HISTORY.latest_accuracy);
  cards = await metricCards();
  assert.equal(cards.participants.value, String(Q01_HISTORY.participants));
  assert.equal(cards.participants.value, '71');
  assert.equal(cards.submission_count.value, int(Q01_HISTORY.submission_count));
  assert.equal(cards.submission_count.value, '543');
  assert.equal(cards.first_accuracy.value, pct(Q01_HISTORY.first_accuracy));
  assert.equal(cards.first_accuracy.value, '15.49%');
  assert.equal(cards.latest_accuracy.label, '最近作答正确率');
  assert.equal(cards.latest_accuracy.value, pct(Q01_HISTORY.latest_accuracy));
  assert.equal(cards.latest_accuracy.value, '45.07%');
  assert.equal(cards.mean_latest_score_rate.label, '最近平均得分率');
  assert.equal(cards.mean_latest_score_rate.value, pct(Q01_HISTORY.mean_latest_score_rate));
  assert.equal(cards.mean_latest_score_rate.value, '59.86%');
  assert.equal(cards.mean_attempts.value, dec(Q01_HISTORY.mean_attempts));
  assert.equal(cards.mean_attempts.value, '7.65');
  const note = await text('.question-detail__note');
  assert.ok(note.includes('历史时刻称“截至当前时刻最近作答”'));
  assert.ok(!note.includes('全周期终点称“最终作答”'));
  const q01Row = await text(`.question-search__row[data-title-id="${Q01}"]`);
  assert.ok(q01Row.includes('最近 45.07%'));
  assert.ok(q01Row.includes('首次 15.49%'));
  const searchMeta = await text('.question-search__meta');
  assert.ok(searchMeta.includes('96 名学生 · 38 题 · 截至 2023-10-18 23:59:59（北京时间 · 最近作答）'));
  const notice = await text('.notice');
  assert.ok(notice.includes('截至 2023-10-18 23:59:59'));
  assert.ok((await text('footer')).includes('截至 2023-10-18 23:59:59'));

  const firstStudent = [...histAgg.pairs.keys()].sort()[0];
  const histArticle = await page.$eval('.question-detail__student', (el) => el.dataset.studentId);
  assert.equal(histArticle, firstStudent);
  const hp = histAgg.pairs.get(firstStudent);
  const histRowText = await text(`.question-detail__student[data-student-id="${firstStudent}"]`);
  assert.ok(histRowText.includes(`尝试 ${hp.attempts} 次`));
  assert.ok(histRowText.includes(`最近 ${stateLabel(hp.last.state)} ${pct(hp.last.score / histAgg.full_score)}`));
  await page.evaluate((sid) => {
    document.querySelector(`.question-detail__student[data-student-id="${sid}"] .question-detail__trajectory-btn`).click();
  }, firstStudent);
  await page.waitForSelector('.trajectory', { timeout: 10000 });
  await sleep(150);
  const expectedHistRows = expectedTrajectory(firstStudent, Q01, HISTORY_CUTOFF);
  assert.equal(await page.$$eval('.trajectory__row', (els) => els.length), expectedHistRows.length);
  assert.ok(histRowText.includes(`尝试 ${hp.attempts} 次`));
  assert.ok(expectedHistRows.length <= expectedTrajectory(firstStudent, Q01).length);
  assert.ok((await text('.trajectory__head')).includes('截至 2023-10-18 23:59:59（北京时间）'));
  await page.screenshot({ path: join(SHOTS, '05-历史截止最近作答.png'), fullPage: true });

  await setSlider(1);
  await waitForText('.question-detail__meta', '截至 2023-08-31 23:59:59（北京时间）');
  cards = await metricCards();
  assert.equal(cards.participants.value, '0');
  assert.equal(cards.submission_count.value, '0');
  for (const key of ['first_accuracy', 'latest_accuracy', 'mean_latest_score_rate', 'mean_attempts']) {
    assert.equal(cards[key].value, '无数据', `${key} 在分母为 0 时应显示无数据`);
  }
  assert.equal(cards.latest_accuracy.label, '最近作答正确率');
  assert.equal(cards.mean_latest_score_rate.label, '最近平均得分率');
  assert.ok((await text('.question-detail__empty-list')).includes('当前范围内没有学生在该题上有有效作答，指标显示无数据（不计 0 分）'));
  assert.ok((await text('.question-detail__nodata')).includes('范围内另有 96 名学生无有效作答（显示无数据，不计 0 分）'));
  const day1Row = await text(`.question-search__row[data-title-id="${Q01}"]`);
  assert.ok(day1Row.includes('参与 0'));
  assert.ok(day1Row.includes('首次 无数据'));
  assert.ok(day1Row.includes('最近 无数据'));
  assert.ok(day1Row.includes('平均得分率 无数据'));
  await page.evaluate(() => document.querySelector('.question-detail__nodata-toggle').click());
  await page.waitForSelector('.question-detail__nodata-list li', { timeout: 5000 });
  assert.equal(await page.$$eval('.question-detail__nodata-list li', (els) => els.length), 96);
  const firstNoData = await page.$eval('.question-detail__nodata-list li', (el) => el.dataset.nodataStudent);
  assert.ok(students.some((s) => s.student_ID === firstNoData && s.class_name === 'Class1'));
  await page.evaluate(() => document.querySelector('.question-detail__nodata-list li .question-detail__trajectory-btn').click());
  await page.waitForSelector('.trajectory__empty', { timeout: 5000 });
  assert.ok((await text('.trajectory__empty')).includes('该学生在此时刻前没有这道题的提交记录（无数据，不是 0 分）'));
  assert.equal(await page.$$eval('.trajectory__row', (els) => els.length), 0);
  await page.screenshot({ path: join(SHOTS, '06-历史无数据展示.png'), fullPage: true });
  await resetAll();
});

test('两固定群体同题对比：样本量、同题指标、历史截止与一侧无数据', async () => {
  if (SKIP) return;
  await resetAll();
  const class1Ids = idsOfClass('Class1');
  const class2Ids = idsOfClass('Class2');
  const class11Ids = idsOfClass('Class11');
  await page.select('.app-header select', 'Class1');
  await saveCohort('一班群体');
  await page.select('.app-header select', 'Class2');
  await saveCohort('二班群体');
  await page.select('.app-header select', 'Class11');
  await saveCohort('十一班群体');
  await page.select('.app-header select', 'all');
  await sleep(150);
  assert.equal(await page.$$eval('.cohort', (els) => els.length), 3);

  await selectCohort('选择群体 A', '一班群体');
  await selectCohort('选择群体 B', '二班群体');
  await page.waitForFunction(() => document.querySelector('.question-compare:not(.question-compare--empty)'), { timeout: 5000 });
  await setNativeSelect('.compare-c select', Q01);
  await page.waitForSelector(`.question-compare[data-title-id="${Q01}"]`, { timeout: 5000 });
  await sleep(150);

  const head = await text('.question-compare__head');
  assert.ok(head.includes('Q01'));
  assert.ok(head.includes(Q01));
  assert.ok(head.includes('全周期终点 · 同一题集 · 同一题目口径'));
  assert.ok(head.includes('满分 2 分'));
  const leftFull = aggregate(class1Ids, Q01, FULL_END);
  const rightFull = aggregate(class2Ids, Q01, FULL_END);
  assertCompareTable(
    await compareRows(), leftFull, rightFull,
    coveredTitles(class1Ids, FULL_END), coveredTitles(class2Ids, FULL_END),
    class1Ids.length, class2Ids.length, true,
  );
  assert.deepEqual((await compareRows()).participants, ['参与人数（样本量）', '96', '92', '+4']);
  assert.deepEqual((await compareRows()).submission_count, ['提交量（C 有效状态）', '1,035', '701', '+334']);
  const note = await text('.question-compare__note');
  assert.ok(note.includes('重叠 0 人（两群体可重叠，不是独立实验组）'));
  assert.ok(note.includes('同一截止时刻、同一题集、同一题目口径；一侧无数据时不计算差值'));
  await page.screenshot({ path: join(SHOTS, '07-同题群体对比.png'), fullPage: true });

  await setNativeSelect('.compare-c select', Q32);
  await page.waitForSelector(`.question-compare[data-title-id="${Q32}"]`, { timeout: 5000 });
  await sleep(150);
  assertCompareTable(
    await compareRows(),
    aggregate(class1Ids, Q32, FULL_END), aggregate(class2Ids, Q32, FULL_END),
    coveredTitles(class1Ids, FULL_END), coveredTitles(class2Ids, FULL_END),
    class1Ids.length, class2Ids.length, true,
  );
  assert.ok((await text('.question-compare__head')).includes('Q32'));
  assert.ok((await text('.question-compare__head')).includes(Q32));

  await setNativeSelect('.compare-c select', Q01);
  await page.waitForSelector(`.question-compare[data-title-id="${Q01}"]`, { timeout: 5000 });
  await setSlider(HISTORY_DAY_INDEX);
  await waitForText('.question-compare__head small', '同一历史截止时刻');
  const rowsHist = await compareRows();
  const leftHist = aggregate(class1Ids, Q01, HISTORY_CUTOFF);
  const rightHist = aggregate(class2Ids, Q01, HISTORY_CUTOFF);
  assertCompareTable(
    rowsHist, leftHist, rightHist,
    coveredTitles(class1Ids, HISTORY_CUTOFF), coveredTitles(class2Ids, HISTORY_CUTOFF),
    class1Ids.length, class2Ids.length, false,
  );
  assert.equal(rowsHist.latest_accuracy[0], '最近作答正确率');
  assert.equal(rowsHist.mean_latest_score_rate[0], '最近平均得分率');
  assert.equal(rowsHist.latest_accuracy[1], '45.07%');
  assert.equal(rowsHist.latest_accuracy[2], '45.83%');
  assert.equal(rowsHist.participants[1], '71');
  assert.equal(rowsHist.participants[2], '72');
  await page.screenshot({ path: join(SHOTS, '08-历史截止同题对比.png'), fullPage: true });

  await setSlider(1);
  await selectCohort('选择群体 B', '十一班群体');
  await page.waitForFunction(
    (id) => document.querySelector('.question-compare')?.dataset.titleId === id
      && document.querySelector('.question-compare tr[data-row="participants"] td:nth-child(3)')?.textContent.trim() === '16',
    { timeout: 10000 },
    Q01,
  );
  const leftDay1 = aggregate(class1Ids, Q01, daily.days[0].end_time);
  const rightDay1 = aggregate(class11Ids, Q01, daily.days[0].end_time);
  assert.equal(leftDay1.participants, 0);
  assert.equal(rightDay1.participants, 16);
  const rowsDay1 = await compareRows();
  assertCompareTable(
    rowsDay1, leftDay1, rightDay1,
    coveredTitles(class1Ids, daily.days[0].end_time), coveredTitles(class11Ids, daily.days[0].end_time),
    class1Ids.length, class11Ids.length, false,
  );
  assert.deepEqual(rowsDay1.participants, ['参与人数（样本量）', '0', '16', '-16']);
  assert.deepEqual(rowsDay1.submission_count.slice(0, 3), ['提交量（C 有效状态）', '0', int(rightDay1.submission_count)]);
  assert.deepEqual(rowsDay1.latest_accuracy.slice(1), ['无数据', pct(rightDay1.latest_accuracy), '不计算（一侧无数据）']);
  assert.deepEqual(rowsDay1.first_accuracy.slice(1), ['无数据', pct(rightDay1.first_accuracy), '不计算（一侧无数据）']);
  assert.deepEqual(rowsDay1.mean_attempts.slice(1), ['无数据', dec(rightDay1.mean_attempts), '不计算（一侧无数据）']);

  await setSlider(daily.span_days);
  await deleteAllCohorts();
  await page.waitForFunction(() => !document.querySelector('.compare-c'), { timeout: 5000 });
  assert.ok((await text('.notice')).includes('全周期终点'));
});

test('撤销与重置：聚焦题目只撤销聚焦，不改变截止时刻与题目分母', async () => {
  if (SKIP) return;
  await resetAll();
  assert.equal(await page.$$eval('.question-detail', (els) => els.length), 0);
  await clickRow(Q01);
  await sleep(150);
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('.app-header .tools button')].find((x) => x.textContent.trim() === '撤销');
    if (b.disabled) throw new Error('聚焦题目后撤销应可用');
    b.click();
  });
  await page.waitForFunction(() => !document.querySelector('.question-detail'), { timeout: 5000 });
  assert.ok((await text('footer')).includes('未聚焦题目'));
  assert.equal(await page.$eval(`.question-search__row[data-title-id="${Q01}"]`, (el) => el.getAttribute('aria-pressed')), 'false');
  assert.ok((await text('.notice')).includes('全周期终点'));
  assert.equal(await text('.metrics article:nth-child(2) strong'), '231,811');

  await clickRow(Q01);
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('.app-header .tools button')].find((x) => x.textContent.trim() === '重置');
    b.click();
  });
  await page.waitForFunction(() => !document.querySelector('.question-detail'), { timeout: 5000 });
  assert.ok((await text('footer')).includes('未聚焦题目'));
  assert.ok((await text('.notice')).includes('全周期终点'));
  assert.equal(await text('.metrics article:nth-child(2) strong'), '231,811');
  assert.equal(await page.$$eval('.question-search__row', (els) => els.length), 38);
  await page.screenshot({ path: join(SHOTS, '09-撤销与重置.png'), fullPage: true });
});
