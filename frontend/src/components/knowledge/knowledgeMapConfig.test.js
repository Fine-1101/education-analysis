import test from 'node:test';
import assert from 'node:assert/strict';

import {
  nodeTypeConfig,
  edgeTypeConfig,
  stateConfig,
  layoutConfig,
  metricConfig,
  noDataLabel,
  noDataValueLabel,
  getMetricColor,
  getMetricSize,
  getMetricVisual,
  formatMetricValue,
} from './knowledgeMapConfig.js';

test('节点类型、大小和基础颜色配置完整', () => {
  for (const type of ['main', 'sub', 'question']) {
    const config = nodeTypeConfig[type];
    assert.ok(config, `缺少节点类型 ${type}`);
    assert.equal(typeof config.label, 'string');
    assert.equal(typeof config.size, 'number');
    assert.ok(config.size > 0);
    assert.equal(typeof config.color, 'string');
    assert.equal(typeof config.borderColor, 'string');
  }

  assert.ok(nodeTypeConfig.main.size > nodeTypeConfig.sub.size);
  assert.ok(nodeTypeConfig.sub.size > nodeTypeConfig.question.size);
});

test('边类型、线宽、透明度和颜色配置完整', () => {
  for (const type of ['parent', 'question-knowledge']) {
    const config = edgeTypeConfig[type];
    assert.ok(config, `缺少边类型 ${type}`);
    assert.equal(typeof config.label, 'string');
    assert.equal(typeof config.color, 'string');
    assert.equal(typeof config.width, 'number');
    assert.equal(typeof config.opacity, 'number');
    assert.ok(config.width > 0);
    assert.ok(config.opacity >= 0 && config.opacity <= 1);
  }
});

test('选中、聚焦、淡化和无数据状态配置完整', () => {
  for (const state of ['selected', 'focused', 'dimmed', 'noData']) {
    assert.ok(stateConfig[state], `缺少状态 ${state}`);
  }
  assert.equal(typeof stateConfig.selected.borderColor, 'string');
  assert.equal(typeof stateConfig.focused.borderColor, 'string');
  assert.ok(stateConfig.dimmed.opacity < 1);
  assert.equal(typeof stateConfig.noData.color, 'string');
  assert.equal(noDataLabel, '无数据');
});

test('布局参数完整且为正数', () => {
  for (const key of [
    'mainRadius',
    'subRadius',
    'questionRadius',
    'minNodeDistance',
    'padding',
  ]) {
    assert.equal(typeof layoutConfig[key], 'number', `布局参数 ${key} 缺失`);
    assert.ok(layoutConfig[key] > 0, `布局参数 ${key} 必须为正数`);
  }
  assert.equal(typeof layoutConfig.center.x, 'number');
  assert.equal(typeof layoutConfig.center.y, 'number');
  assert.ok(layoutConfig.subSpread > 0);
  assert.ok(layoutConfig.mainRadius < layoutConfig.subRadius);
  assert.ok(layoutConfig.subRadius < layoutConfig.questionRadius);
});

test('指标配置包含标签、格式和视觉参数，不包含具体数据值', () => {
  for (const key of ['mean_score_rate', 'question_count', 'participants']) {
    const config = metricConfig[key];
    assert.ok(config, `缺少指标配置 ${key}`);
    assert.equal(typeof config.label, 'string');
    assert.equal(typeof config.format, 'string');
    assert.equal('value' in config, false);
    assert.equal('mean' in config, false);
  }
  assert.equal(metricConfig.mean_score_rate.type, 'color');
  assert.equal(metricConfig.question_count.type, 'size');
  assert.equal(metricConfig.participants.type, 'size');
});

test('平均得分率颜色：低值和高值可区分，0 不是无数据', () => {
  const low = getMetricColor('mean_score_rate', 0);
  const mid = getMetricColor('mean_score_rate', 0.5);
  const high = getMetricColor('mean_score_rate', 1);
  assert.notEqual(low, high);
  assert.notEqual(low, mid);
  assert.notEqual(mid, high);

  const zeroVisual = getMetricVisual(
    'mean_score_rate',
    { mean_score_rate: 0 },
    'main',
  );
  assert.equal(zeroVisual.hasData, true);
  assert.equal(zeroVisual.color, low);
  assert.equal(zeroVisual.color, getMetricColor('mean_score_rate', 0));

  const nullVisual = getMetricVisual(
    'mean_score_rate',
    { mean_score_rate: null },
    'main',
  );
  assert.equal(nullVisual.hasData, false);
  assert.equal(nullVisual.color, stateConfig.noData.color);
  assert.notEqual(nullVisual.color, zeroVisual.color);
});

test('题量大小：单调递增、带上下限，0 题是有效数据', () => {
  const zero = getMetricSize('question_count', 0);
  const one = getMetricSize('question_count', 1);
  const six = getMetricSize('question_count', 6);
  const twelve = getMetricSize('question_count', 12);
  const clamped = getMetricSize('question_count', 99);

  assert.ok(zero >= 24 && zero <= 64);
  assert.ok(one < six);
  assert.ok(six < twelve);
  assert.equal(clamped, twelve);
  assert.equal(
    getMetricVisual('question_count', { question_count: 0 }, 'main').hasData,
    true,
  );
  assert.equal(
    getMetricVisual('question_count', { question_count: null }, 'main').hasData,
    false,
  );
  assert.equal(
    getMetricVisual('question_count', { question_count: -1 }, 'main').hasData,
    false,
  );
});

test('参与人数大小：单调递增、带上下限，0 人是有效数据', () => {
  const zero = getMetricSize('participants', 0);
  const some = getMetricSize('participants', 100);
  const many = getMetricSize('participants', 1364);
  const clamped = getMetricSize('participants', 999999);

  assert.ok(zero >= 24 && zero <= 64);
  assert.ok(zero < some);
  assert.ok(some < many);
  assert.equal(clamped, many);
  assert.equal(
    getMetricVisual('participants', { participants: 0 }, 'main').hasData,
    true,
  );
  assert.equal(
    getMetricVisual('participants', { participants: undefined }, 'main').hasData,
    false,
  );
});

test('主知识点和子知识点均支持指标视觉，题目节点在组件中保持基础样式', () => {
  const mainVisual = getMetricVisual(
    'mean_score_rate',
    { mean_score_rate: 0.8 },
    'main',
  );
  const subVisual = getMetricVisual(
    'mean_score_rate',
    { mean_score_rate: 0.8 },
    'sub',
  );
  assert.equal(mainVisual.hasData, true);
  assert.equal(subVisual.hasData, true);
  assert.equal(mainVisual.size, nodeTypeConfig.main.size);
  assert.equal(subVisual.size, nodeTypeConfig.sub.size);
  assert.equal(nodeTypeConfig.question.color, '#b9c7d4');
  assert.equal(nodeTypeConfig.question.size, 14);
});

test('指标格式：百分比、整数、暂无数据', () => {
  assert.equal(formatMetricValue('mean_score_rate', 0.75), '75.00%');
  assert.equal(formatMetricValue('mean_score_rate', 0), '0.00%');
  assert.equal(formatMetricValue('mean_score_rate', null), noDataValueLabel);
  assert.equal(formatMetricValue('question_count', 0), '0');
  assert.equal(formatMetricValue('question_count', 12), '12');
  assert.equal(formatMetricValue('participants', 0), '0');
  assert.equal(formatMetricValue('participants', 1364), '1364');
  assert.equal(formatMetricValue('participants', undefined), noDataValueLabel);
  assert.equal(
    formatMetricValue('mean_score_rate', Number.NaN),
    noDataValueLabel,
  );
});
