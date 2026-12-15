/**
 * D 模块知识地图的基础视觉与布局配置。
 *
 * 本文件只定义节点、边、状态和布局参数，不包含任何具体得分率数值。
 * 后续 KnowledgeMap.vue 可以在此基础上叠加 metric 颜色/大小映射。
 * 颜色沿用 A 模块 style.css 的青绿、深蓝、浅灰体系。
 */

export const nodeTypeConfig = Object.freeze({
  main: Object.freeze({
    label: '主知识点',
    size: 46,
    symbol: 'circle',
    color: '#168a88',
    borderColor: '#0f6f6d',
    borderWidth: 2,
  }),
  sub: Object.freeze({
    label: '子知识点',
    size: 28,
    symbol: 'circle',
    color: '#7fb8b6',
    borderColor: '#4f8f8c',
    borderWidth: 1.5,
  }),
  question: Object.freeze({
    label: '题目',
    size: 14,
    symbol: 'circle',
    color: '#b9c7d4',
    borderColor: '#8fa2b4',
    borderWidth: 1,
  }),
});

export const edgeTypeConfig = Object.freeze({
  parent: Object.freeze({
    label: '父子知识点',
    color: '#8fa2b4',
    width: 1.4,
    opacity: 0.55,
    curveness: 0.12,
    lineStyle: 'solid',
  }),
  'question-knowledge': Object.freeze({
    label: '题目归属',
    color: '#c2ced9',
    width: 0.8,
    opacity: 0.35,
    curveness: 0,
    lineStyle: 'solid',
  }),
});

export const stateConfig = Object.freeze({
  selected: Object.freeze({
    borderColor: '#d97706',
    borderWidth: 3,
    opacity: 1,
  }),
  focused: Object.freeze({
    borderColor: '#0f766e',
    borderWidth: 2.5,
    opacity: 1,
  }),
  dimmed: Object.freeze({
    opacity: 0.15,
  }),
  noData: Object.freeze({
    color: '#cbd5e1',
    borderColor: '#b6c2cf',
    opacity: 0.6,
  }),
});

/**
 * 布局参数：
 * - mainRadius：8 个主知识点所在圆环半径，决定主知识点间距；
 * - subRadius：子知识点所在圆环半径；
 * - subSpread：同一父节点下多个子知识点的角度展开范围（弧度）；
 * - questionRadius：题目节点所在圆环半径，决定题目间距；
 * - minNodeDistance：题目环的最小节点间距，用于按题目数量自动扩大半径；
 * - padding：留给画布边缘的视觉留白，供后续 ECharts 适配。
 */
export const layoutConfig = Object.freeze({
  center: Object.freeze({ x: 0, y: 0 }),
  mainRadius: 220,
  subRadius: 340,
  questionRadius: 520,
  mainStartAngle: -Math.PI / 2,
  subSpread: 0.5,
  questionStartAngle: -Math.PI / 2,
  minNodeDistance: 28,
  padding: 40,
});

export const metricConfig = Object.freeze({
  mean_score_rate: Object.freeze({
    label: '平均得分率',
    format: 'percent',
    type: 'color',
    min: 0,
    max: 1,
    colorStops: Object.freeze([
      Object.freeze({ value: 0, color: '#c94c4c' }),
      Object.freeze({ value: 0.5, color: '#e9b44c' }),
      Object.freeze({ value: 1, color: '#168a88' }),
    ]),
  }),
  question_count: Object.freeze({
    label: '覆盖题量',
    format: 'integer',
    type: 'size',
    min: 0,
    max: 12,
    scale: 'linear',
    noDataSize: 24,
    sizeRange: Object.freeze({ min: 24, max: 64 }),
  }),
  participants: Object.freeze({
    label: '参与人数',
    format: 'integer',
    type: 'size',
    min: 0,
    max: 1364,
    scale: 'sqrt',
    noDataSize: 24,
    sizeRange: Object.freeze({ min: 24, max: 64 }),
  }),
});

export const noDataLabel = '无数据';
export const noDataValueLabel = '暂无数据';

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function parseHexColor(hex) {
  const value = String(hex).replace('#', '');
  const expanded =
    value.length === 3
      ? value
          .split('')
          .map((char) => char + char)
          .join('')
      : value;
  return {
    r: parseInt(expanded.slice(0, 2), 16),
    g: parseInt(expanded.slice(2, 4), 16),
    b: parseInt(expanded.slice(4, 6), 16),
  };
}

function toHexColor({ r, g, b }) {
  return `#${[r, g, b]
    .map((channel) => Math.round(channel).toString(16).padStart(2, '0'))
    .join('')}`;
}

export function isValidMetricValue(metricKey, value) {
  const config = metricConfig[metricKey];
  if (!config) {
    return false;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return false;
  }
  if (metricKey === 'mean_score_rate') {
    return value >= config.min && value <= config.max;
  }
  if (metricKey === 'question_count' || metricKey === 'participants') {
    return value >= config.min;
  }
  return false;
}

export function getMetricColor(metricKey, value) {
  const config = metricConfig[metricKey] || metricConfig.mean_score_rate;
  if (!Array.isArray(config.colorStops) || config.colorStops.length === 0) {
    return nodeTypeConfig.main.color;
  }
  const clamped = clamp(value, config.min, config.max);
  const stops = config.colorStops;
  if (clamped <= stops[0].value) {
    return stops[0].color;
  }
  if (clamped >= stops[stops.length - 1].value) {
    return stops[stops.length - 1].color;
  }
  for (let index = 0; index < stops.length - 1; index += 1) {
    const start = stops[index];
    const end = stops[index + 1];
    if (clamped >= start.value && clamped <= end.value) {
      const ratio = (clamped - start.value) / (end.value - start.value);
      const startColor = parseHexColor(start.color);
      const endColor = parseHexColor(end.color);
      return toHexColor({
        r: startColor.r + (endColor.r - startColor.r) * ratio,
        g: startColor.g + (endColor.g - startColor.g) * ratio,
        b: startColor.b + (endColor.b - startColor.b) * ratio,
      });
    }
  }
  return stops[stops.length - 1].color;
}

export function getMetricSize(metricKey, value) {
  const config = metricConfig[metricKey];
  if (!config || config.type !== 'size') {
    return nodeTypeConfig.main.size;
  }
  if (!isValidMetricValue(metricKey, value)) {
    return config.noDataSize;
  }
  const normalized = clamp((value - config.min) / (config.max - config.min), 0, 1);
  const scaled =
    config.scale === 'sqrt' ? Math.sqrt(normalized) : normalized;
  return (
    config.sizeRange.min +
    scaled * (config.sizeRange.max - config.sizeRange.min)
  );
}

export function formatMetricValue(metricKey, value) {
  const config = metricConfig[metricKey];
  if (!config || !isValidMetricValue(metricKey, value)) {
    return noDataValueLabel;
  }
  if (config.format === 'percent') {
    return `${(value * 100).toFixed(2)}%`;
  }
  if (config.format === 'integer') {
    return `${Math.round(value)}`;
  }
  return String(value);
}

export function getMetricVisual(metricKey, metricEntry, level = 'main') {
  const config = metricConfig[metricKey] || metricConfig.mean_score_rate;
  const canonicalKey = metricConfig[metricKey]
    ? metricKey
    : 'mean_score_rate';
  const typeConfig = nodeTypeConfig[level] || nodeTypeConfig.main;
  const value = metricEntry ? metricEntry[canonicalKey] : null;
  const hasData = isValidMetricValue(canonicalKey, value);

  if (!hasData) {
    return {
      hasData: false,
      value,
      color: stateConfig.noData.color,
      borderColor: stateConfig.noData.borderColor,
      borderWidth: typeConfig.borderWidth,
      opacity: stateConfig.noData.opacity,
      size: config.type === 'size' ? config.noDataSize : typeConfig.size,
    };
  }

  return {
    hasData: true,
    value,
    color:
      config.type === 'color'
        ? getMetricColor(canonicalKey, value)
        : typeConfig.color,
    borderColor: typeConfig.borderColor,
    borderWidth: typeConfig.borderWidth,
    opacity: 1,
    size:
      config.type === 'size'
        ? getMetricSize(canonicalKey, value)
        : typeConfig.size,
  };
}
