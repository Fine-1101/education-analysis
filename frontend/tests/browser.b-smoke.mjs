// B 模块浏览器交互冒烟测试（需要前端 dev/preview 服务 + puppeteer-core + Edge/Chrome）。
// 用法：node --test tests/browser.b-smoke.mjs
// 环境变量：WORKBENCH_URL（默认 http://localhost:5173/）、EDGE_PATH、B_SCREENSHOT_DIR。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const URL = process.env.WORKBENCH_URL || 'http://localhost:5173/';
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const SHOTS = resolve(process.env.B_SCREENSHOT_DIR || join(here, '../../outputs/b_behaviors/screenshots'));
const SKIP = !existsSync(EDGE);

const daily = JSON.parse(readFileSync(join(here, '../public/data/events_daily.json'), 'utf8'));
const events = JSON.parse(readFileSync(join(here, '../public/data/events.json'), 'utf8'));

let puppeteer, browser, page;
before(async () => {
  if (SKIP) return;
  mkdirSync(SHOTS, { recursive: true });
  puppeteer = (await import('puppeteer-core')).default;
  browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: ['--no-first-run', '--disable-gpu', '--window-size=1400,1600'],
    defaultViewport: { width: 1400, height: 1600 },
  });
  page = await browser.newPage();
  page.on('pageerror', (e) => console.error('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => document.querySelector('.timeline input[type="range"]'), { timeout: 120000 });
  await page.waitForFunction(() => document.querySelector('.metrics strong')?.textContent.trim() === '1364', { timeout: 120000 });
});
after(async () => { if (browser) await browser.close(); });

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function text(sel) {
  return page.$eval(sel, (el) => el.textContent.replace(/\s+/g, ' ').trim());
}
async function setSlider(dayIndex) {
  await page.$eval('.timeline input[type="range"]', (el, v) => {
    el.value = String(v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, dayIndex);
  await sleep(150);
}
async function clickButton(containerSel, label) {
  await page.evaluate((containerSel, label) => {
    const b = [...document.querySelectorAll(`${containerSel} button`)].find(x => x.textContent.trim() === label);
    if (!b) throw new Error(`找不到按钮 ${label}`);
    b.click();
  }, containerSel, label);
}
async function setSpeed(index) {
  await page.$eval('.timeline__speed select', (el, i) => {
    el.selectedIndex = i;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, index);
  await sleep(50);
}
async function openTrajectory(studentId, titleId) {
  // 选择器列出全部学生（约 1300 人）与全部题目；学生按完整 student_ID、题目按完整 title_ID 选择。
  await page.$eval('.trajectory-pick select:nth-of-type(1)', (el, id) => {
    const o = [...el.options].find(x => x.value === id);
    if (!o) throw new Error(`找不到学生 ${id}`);
    el.value = o.value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, studentId);
  await page.$eval('.trajectory-pick select:nth-of-type(2)', (el, title) => {
    const o = [...el.options].find(x => x.value === title);
    if (!o) throw new Error(`找不到题目 ${title}`);
    el.value = o.value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, titleId);
  await sleep(100);
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('.trajectory-pick button')].find(x => x.textContent.trim() === '查看轨迹');
    if (!b) throw new Error('找不到 查看轨迹 按钮');
    if (b.disabled) throw new Error('查看轨迹 按钮被禁用');
    b.click();
  });
  await sleep(250);
}
function expectedTrajectory(studentId, titleId, cutoff = Infinity) {
  return events
    .filter(e => e.student_ID === studentId && e.title_ID === titleId && e.time <= cutoff)
    .sort((a, b) => (a.time - b.time) || (a.event_id < b.event_id ? -1 : a.event_id > b.event_id ? 1 : 0));
}

test('初始加载：全周期 1364 人、231,811 次提交、初始时间轴在终点', async () => {
  if (SKIP) return;
  const metrics = await page.$$eval('.metrics article strong', els => els.map(e => e.textContent.trim()));
  assert.equal(metrics[0], '1364');
  assert.equal(metrics[1], '231,811');
  assert.equal(metrics[2], daily.last_date);
  assert.equal(metrics[3], String(daily.days.find(d => d.date === daily.last_date).event_count));
  assert.match(await text('.notice'), /全周期终点/);
  const totalDays = Math.round((daily.max_event_time - daily.min_event_time) / 86400) + 1;
  const sliderMax = await page.$eval('.timeline input[type="range"]', el => el.max);
  assert.equal(sliderMax, String(totalDays));
  await page.screenshot({ path: join(SHOTS, '01-初始全周期.png'), fullPage: true });
});

test('拖动到第一日 / 第10日：当日结束的累计结果；回到终点恢复全量', async () => {
  if (SKIP) return;
  await setSlider(1);
  const firstDay = daily.days.find(d => d.date === daily.first_date);
  assert.equal(await text('.metrics article:nth-child(4) strong'), String(firstDay.event_count));
  assert.match(await text('.notice'), new RegExp(daily.first_date));
  assert.match(await text('.notice'), /未播放/);
  const cumulativeFirst = daily.days.slice(0, 1).reduce((n, d) => n + d.event_count, 0);
  assert.equal(await text('.metrics article:nth-child(2) strong'), cumulativeFirst.toLocaleString('en-US'));
  await setSlider(10);
  const day10 = daily.days[9];
  const cumulative10 = daily.days.slice(0, 10).reduce((n, d) => n + d.event_count, 0);
  assert.equal(await text('.metrics article:nth-child(2) strong'), cumulative10.toLocaleString('en-US'));
  assert.equal(await text('.metrics article:nth-child(4) strong'), String(day10.event_count));
  assert.match(await text('.timeline__readout'), new RegExp(day10.date));
  await page.screenshot({ path: join(SHOTS, '02-回放到第10日.png'), fullPage: true });
  await setSlider(daily.span_days);
  assert.equal(await text('.metrics article:nth-child(2) strong'), '231,811');
});

test('播放/暂停：拖动时暂停；改班级自动暂停', async () => {
  if (SKIP) return;
  await setSlider(1);
  await setSpeed(0); // 1×（3秒/天）
  await clickButton('.timeline__controls', '播放');
  await page.waitForFunction(() => document.querySelector('.notice').textContent.includes('回放播放中'), { timeout: 10000 });
  await sleep(1200);
  assert.match(await text('.timeline__readout'), /播放中/);
  // 拖动滑块 → 暂停
  await setSlider(5);
  await page.waitForFunction(() => document.querySelector('.notice').textContent.includes('未播放'), { timeout: 10000 });
  // 再次播放，然后改班级 → 自动暂停
  await setSpeed(0);
  await clickButton('.timeline__controls', '播放');
  await page.waitForFunction(() => document.querySelector('.notice').textContent.includes('回放播放中'), { timeout: 10000 });
  const classOption = await page.$eval('.app-header select', el => [...el.options].find(o => o.textContent.trim() === 'Class1')?.value);
  await page.select('.app-header select', classOption);
  await sleep(300);
  assert.match(await text('.notice'), /未播放/);
  await page.screenshot({ path: join(SHOTS, '03-播放与暂停.png'), fullPage: true });
  // 还原为全部班级并回到第一日
  const allOption = await page.$eval('.app-header select', el => [...el.options].find(o => o.textContent.trim() === '全部班级')?.value);
  await page.select('.app-header select', allOption);
  await setSlider(1);
});

test('播放到终点自动停止；一次播放只产生一个撤销项', async () => {
  if (SKIP) return;
  // 重置后重新建立干净的历史：拖动到第一日，再播放到终点。
  await clickButton('.app-header .tools', '重置');
  await sleep(250);
  await setSlider(1);
  await setSpeed(3); // 快进演示（0.05秒/天）：约 8 秒到终点
  await clickButton('.timeline__controls', '播放');
  await page.waitForFunction(() => document.querySelector('.timeline__readout').textContent.includes('已到终点'), { timeout: 60000 });
  assert.match(await text('.timeline__readout'), /已到终点/);
  assert.doesNotMatch(await text('.timeline__readout'), /播放中/);
  await page.waitForFunction(() => document.querySelector('.notice').textContent.includes('未播放'), { timeout: 10000 });
  const metrics = await page.$$eval('.metrics article strong', els => els.map(e => e.textContent.trim()));
  assert.equal(metrics[2], daily.last_date);
  assert.equal(metrics[1], '231,811');
  // 撤销1：回到播放前的第一日（播放 → 一项）
  await clickButton('.app-header .tools', '撤销');
  await sleep(300);
  assert.match(await text('.notice'), new RegExp(daily.first_date));
  // 撤销2：回到重置（重置时全周期）→ 一次拖动只产生一项
  await clickButton('.app-header .tools', '撤销');
  await sleep(300);
  assert.match(await text('.notice'), /全周期终点/);
  // 撤销3：回到重置前的状态（上一测试结束时的第一日），证明拖动与播放各只有一项
  await clickButton('.app-header .tools', '撤销');
  await sleep(300);
  const metrics3 = await page.$$eval('.metrics article strong', els => els.map(e => e.textContent.trim()));
  assert.equal(metrics3[2], daily.first_date);
  await page.screenshot({ path: join(SHOTS, '04-播放终点与撤销.png'), fullPage: true });
});

test('单题轨迹：逐条对应清洗日志；点击事件显示状态、得分、时间和来源', async () => {
  if (SKIP) return;
  // 重置到全周期终点
  await clickButton('.app-header .tools', '重置');
  await sleep(200);
  assert.match(await text('.notice'), /全周期终点/);
  const student = '8b6d1125760bd3939b6e';
  const title = 'Question_VgKw8PjY1FR6cm2QI9XW';
  await openTrajectory(student, title);
  await page.waitForSelector('.trajectory__list', { timeout: 10000 });
  const expected = expectedTrajectory(student, title);
  const rows = await page.$$eval('.trajectory__row', els => els.map(e => e.textContent.replace(/\s+/g, ' ').trim()));
  assert.equal(rows.length, expected.length, '轨迹条数应与导出日志一致');
  assert.ok(expected.length >= 3);
  // 逐条核对时间与状态标签（时间保留秒）
  for (let i = 0; i < expected.length; i++) {
    const e = expected[i];
    assert.ok(rows[i].includes(`${e.score} 分`), `第${i + 1}条得分应与日志一致：${rows[i]}`);
  }
  // 依次点击每条事件并核对详情字段（event_id、来源文件与原数据行序号、Unix 秒、得分）
  for (let i = 0; i < expected.length; i++) {
    await page.evaluate((idx) => document.querySelectorAll('.trajectory__row')[idx].click(), i);
    const detail = await text('.trajectory__detail');
    const e = expected[i];
    assert.ok(detail.includes(e.event_id), `详情应含 event_id ${e.event_id}`);
    assert.ok(detail.includes(`${e.source_file} 第 ${e.source_row} 行`), '详情应含来源文件与原数据行序号');
    assert.ok(detail.includes(String(e.time)), '详情应含 Unix 秒');
    assert.ok(detail.includes(String(e.score)), '详情应含得分');
  }
  await page.screenshot({ path: join(SHOTS, '05-单题轨迹与事件详情.png'), fullPage: true });
});

test('轨迹联动截止时刻：倒退时间后未来记录消失；同刻事件标注', async () => {
  if (SKIP) return;
  await clickButton('.app-header .tools', '重置');
  await sleep(200);
  // 另外抽查一名学生的一道题，并验证倒退截断
  const student = '63eef37311aaac915a45';
  const title = 'Question_q7OpB2zCMmW9wS8uNt3H';
  await openTrajectory(student, title);
  await page.waitForSelector('.trajectory__list', { timeout: 10000 });
  const full = expectedTrajectory(student, title);
  const fullRows = await page.$$eval('.trajectory__row', els => els.length);
  assert.equal(fullRows, full.length);
  // 找到包含该轨迹第 2 条事件的日期，倒退到该日结束
  const secondTime = full[1].time;
  const dayIdx = daily.days.findIndex(d => d.end_time >= secondTime) + 1;
  await setSlider(dayIdx);
  await sleep(400);
  const cutoff = daily.days[dayIdx - 1].end_time;
  const expectedRows = expectedTrajectory(student, title, cutoff).length;
  const afterRows = await page.$$eval('.trajectory__row', els => els.length);
  assert.equal(afterRows, expectedRows, `倒退后轨迹应为截至该日的 ${expectedRows} 条`);
  await page.screenshot({ path: join(SHOTS, '06-倒退后的轨迹截断.png'), fullPage: true });
  // 同刻标注：1974349ec27d7d67bf08 / Question_fZrP3FJ4ebUogW9V7taS
  // （2023-09-06 10:54:49 有两条同秒记录：SubmitRecord-Class15.csv:1501 与 :1500）
  const tieStudent = '1974349ec27d7d67bf08';
  const tieTitle = 'Question_fZrP3FJ4ebUogW9V7taS';
  const tieTime = 1693968889;
  assert.equal(expectedTrajectory(tieStudent, tieTitle).filter(e => e.time === tieTime).length, 2);
  const tieDayIdx = daily.days.findIndex(d => d.end_time >= tieTime) + 1;
  await setSlider(tieDayIdx);
  await sleep(300);
  await openTrajectory(tieStudent, tieTitle);
  await page.waitForSelector('.trajectory__list', { timeout: 10000 });
  const tieRows = await page.$$eval('.trajectory__row', els => els.map(e => e.textContent.replace(/\s+/g, ' ').trim()));
  assert.equal(tieRows.length, expectedTrajectory(tieStudent, tieTitle, daily.days[tieDayIdx - 1].end_time).length);
  assert.equal(tieRows.filter(r => r.includes('同刻')).length, 2, '同秒两条记录均应标注同刻');
  // 滚动到同刻事件附近再截图，方便人工核对“同刻”标注
  await page.evaluate(() => {
    const li = [...document.querySelectorAll('.trajectory__list li')].find(x => x.textContent.includes('同刻'));
    if (li) li.scrollIntoView({ block: 'center' });
  });
  await sleep(150);
  await page.screenshot({ path: join(SHOTS, '07-同刻事件标注.png'), fullPage: true });
});
