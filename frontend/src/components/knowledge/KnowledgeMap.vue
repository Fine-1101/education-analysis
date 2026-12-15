<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import * as echarts from 'echarts';

import { buildKnowledgeGraph, getExpandedView } from './knowledgeGraph.js';
import {
  edgeTypeConfig,
  formatMetricValue,
  getMetricSize,
  getMetricVisual,
  layoutConfig,
  metricConfig,
  noDataValueLabel,
  nodeTypeConfig,
  stateConfig,
} from './knowledgeMapConfig.js';

const props = defineProps({
  knowledge: {
    type: Array,
    default: () => [],
  },
  questions: {
    type: Array,
    default: () => [],
  },
  question_knowledge: {
    type: Array,
    default: () => [],
  },
  knowledgeMetrics: {
    type: Array,
    default: () => [],
  },
  questionMetrics: {
    type: Array,
    default: () => [],
  },
  focusedKnowledgeId: {
    type: String,
    default: null,
  },
  focusedQuestionId: {
    type: String,
    default: null,
  },
  metric: {
    type: String,
    default: 'mean_score_rate',
  },
});

const emit = defineEmits(['select-knowledge', 'select-question']);

const expandedKnowledgeIds = ref([]);
const chartElement = ref(null);
const model = computed(() => {
  try {
    const graph = buildKnowledgeGraph({
      knowledge: props.knowledge,
      questions: props.questions,
      question_knowledge: props.question_knowledge,
    });
    return { graph, error: '' };
  } catch (error) {
    return { graph: null, error: error?.message || '知识地图数据无效' };
  }
});

const errorMessage = computed(() => model.value.error);

const metricEntries = computed(() => {
  const source = Array.isArray(props.knowledgeMetrics)
    ? props.knowledgeMetrics
    : [];
  const entries = new Map();
  for (const entry of source) {
    if (entry && typeof entry.knowledge_id === 'string') {
      entries.set(entry.knowledge_id, entry);
    }
  }
  return entries;
});

const activeMetricKey = computed(() =>
  metricConfig[props.metric] ? props.metric : 'mean_score_rate',
);
const activeMetricConfig = computed(() => metricConfig[activeMetricKey.value]);

const legendGradient = computed(() => {
  const config = activeMetricConfig.value;
  if (config.type !== 'color') {
    return '';
  }
  return `linear-gradient(90deg, ${config.colorStops
    .map((stop) => `${stop.color} ${stop.value * 100}%`)
    .join(', ')})`;
});

const legendSizeTicks = computed(() => {
  const config = activeMetricConfig.value;
  if (config.type !== 'size') {
    return [];
  }
  const metricKey = activeMetricKey.value;
  const values = [config.min, (config.min + config.max) / 2, config.max];
  return values.map((value) => ({
    value,
    label: formatMetricValue(metricKey, value),
    size: getMetricSize(metricKey, value),
  }));
});

let chart = null;
let resizeObserver = null;
let resizeFallback = null;

function formatTooltip(params) {
  const data = params?.data;
  if (!data || !data.nodeType) {
    return '';
  }

  if (data.nodeType === 'question') {
    const lines = ['题目', `题目ID：${data.titleId}`];
    if (Number.isFinite(data.fullScore)) {
      lines.push(`满分：${data.fullScore}`);
    }
    return lines.join('<br/>');
  }

  const metricKey = activeMetricKey.value;
  const metricEntry = metricEntries.value.get(data.knowledgeId);
  const levelLabel =
    nodeTypeConfig[data.nodeType]?.label || data.nodeType;
  return [
    `知识点ID：${data.knowledgeId}`,
    `层级：${levelLabel}`,
    `当前指标：${metricConfig[metricKey].label}`,
    `当前值：${formatMetricValue(metricKey, metricEntry?.[metricKey])}`,
    `覆盖题量：${formatMetricValue('question_count', metricEntry?.question_count)}`,
    `参与人数：${formatMetricValue('participants', metricEntry?.participants)}`,
  ].join('<br/>');
}

function createOption(graph) {
  const view = getExpandedView(graph, expandedKnowledgeIds.value);
  const metricKey = activeMetricKey.value;
  const nodes = view.nodes.map((node) => {
    const typeConfig = nodeTypeConfig[node.type] || nodeTypeConfig.main;
    const isQuestion = node.type === 'question';
    const metricEntry = isQuestion
      ? null
      : metricEntries.value.get(node.knowledgeId);
    const visual = isQuestion
      ? {
          color: typeConfig.color,
          borderColor: typeConfig.borderColor,
          borderWidth: typeConfig.borderWidth,
          opacity: 1,
          size: typeConfig.size,
        }
      : getMetricVisual(metricKey, metricEntry, node.type);
    const focused =
      (isQuestion
        ? node.titleId === props.focusedQuestionId
        : node.knowledgeId === props.focusedKnowledgeId);
    const itemStyle = {
      color: visual.color,
      borderColor: visual.borderColor,
      borderWidth: visual.borderWidth,
      opacity: visual.opacity,
    };
    if (focused) {
      itemStyle.borderColor = stateConfig.selected.borderColor;
      itemStyle.borderWidth = stateConfig.selected.borderWidth;
      itemStyle.opacity = stateConfig.selected.opacity;
      itemStyle.shadowBlur = 8;
      itemStyle.shadowColor = `${stateConfig.selected.borderColor}80`;
    }

    return {
      id: node.id,
      name: node.label,
      x: node.position.x,
      y: node.position.y,
      symbol: typeConfig.symbol,
      symbolSize: visual.size,
      itemStyle,
      label: {
        show: true,
        silent: true,
        position: 'top',
        distance: isQuestion ? 4 : 8,
        color: isQuestion ? '#687c90' : '#213449',
        fontSize: isQuestion ? 10 : 12,
        fontWeight: isQuestion ? 400 : 600,
        formatter: '{b}',
      },
      nodeType: node.type,
      knowledgeId: node.knowledgeId ?? null,
      titleId: node.titleId ?? null,
      fullScore: node.fullScore ?? null,
    };
  });

  const links = view.edges.map((edge) => {
    const style =
      edge.type === 'parent'
        ? edgeTypeConfig.parent
        : edgeTypeConfig['question-knowledge'];
    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      edgeType: edge.type,
      lineStyle: {
        color: style.color,
        width: style.width,
        opacity: style.opacity,
        curveness: style.curveness,
        type: style.lineStyle,
      },
    };
  });

  return {
    animation: false,
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'item',
      confine: true,
      backgroundColor: '#ffffff',
      borderColor: '#d6e0e8',
      borderWidth: 1,
      textStyle: { color: '#213449', fontSize: 12 },
      formatter: formatTooltip,
    },
    series: [
      {
        type: 'graph',
        layout: 'none',
        // 为顶部节点标签预留空间；节点坐标仍使用图模型返回值。
        left: 'center',
        top: layoutConfig.padding + 24,
        bottom: layoutConfig.padding / 2,
        roam: true,
        zoom: 1,
        scaleLimit: { min: 0.5, max: 3 },
        draggable: false,
        edgeSymbol: ['none', 'none'],
        data: nodes,
        links,
      },
    ],
  };
}

function toggleExpandedKnowledge(knowledgeId) {
  const next = new Set(expandedKnowledgeIds.value);
  if (next.has(knowledgeId)) {
    next.delete(knowledgeId);
  } else {
    next.add(knowledgeId);
  }
  expandedKnowledgeIds.value = [...next];
}

function handleChartClick(params) {
  if (!params || !params.data || !params.data.nodeType) {
    return;
  }
  const data = params.data;
  if (data.nodeType === 'main') {
    toggleExpandedKnowledge(data.knowledgeId);
    emit('select-knowledge', data.knowledgeId);
    return;
  }
  if (data.nodeType === 'sub') {
    emit('select-knowledge', data.knowledgeId);
    return;
  }
  if (data.nodeType === 'question') {
    emit('select-question', data.titleId);
  }
}

function disposeChart() {
  if (resizeObserver) {
    resizeObserver.disconnect();
    resizeObserver = null;
  }
  if (resizeFallback) {
    window.removeEventListener('resize', resizeFallback);
    resizeFallback = null;
  }
  if (chart) {
    chart.off('click', handleChartClick);
    chart.dispose();
    chart = null;
  }
}

function renderChart() {
  if (!chart) {
    return;
  }
  if (!model.value.graph) {
    chart.clear();
    return;
  }
  chart.setOption(createOption(model.value.graph), true);
}

function initChart() {
  if (!chartElement.value) {
    return;
  }
  disposeChart();
  chart = echarts.init(chartElement.value);
  chart.on('click', handleChartClick);
  renderChart();

  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(() => {
      if (chart) {
        chart.resize();
      }
    });
    resizeObserver.observe(chartElement.value);
  } else {
    resizeFallback = () => {
      if (chart) {
        chart.resize();
      }
    };
    window.addEventListener('resize', resizeFallback);
  }
}

onMounted(initChart);
watch(
  [
    model,
    expandedKnowledgeIds,
    metricEntries,
    activeMetricKey,
    () => props.focusedKnowledgeId,
    () => props.focusedQuestionId,
  ],
  renderChart,
);
onBeforeUnmount(disposeChart);
</script>

<template>
  <div class="knowledge-map">
    <div
      ref="chartElement"
      class="knowledge-map__canvas"
      role="img"
      aria-label="知识点地图"
    />
    <div class="knowledge-map__legend" role="note" aria-label="指标图例">
      <span class="knowledge-map__legend-title">
        {{ activeMetricConfig.label }}
      </span>
      <template v-if="activeMetricConfig.type === 'color'">
        <div class="knowledge-map__legend-color">
          <span
            class="knowledge-map__legend-gradient"
            :style="{ background: legendGradient }"
          />
          <span class="knowledge-map__legend-ticks">
            <span>0%</span><span>50%</span><span>100%</span>
          </span>
        </div>
      </template>
      <template v-else>
        <div class="knowledge-map__legend-sizes">
          <span
            v-for="tick in legendSizeTicks"
            :key="tick.value"
            class="knowledge-map__legend-size"
          >
            <span
              class="knowledge-map__legend-dot"
              :style="{ width: `${tick.size}px`, height: `${tick.size}px` }"
            />
            <span>{{ tick.label }}</span>
          </span>
        </div>
      </template>
      <span class="knowledge-map__legend-nodata">
        <span class="knowledge-map__legend-nodata-dot" />
        {{ noDataValueLabel }}
      </span>
    </div>
    <p v-if="errorMessage" class="knowledge-map__error">{{ errorMessage }}</p>
  </div>
</template>

<style scoped>
.knowledge-map {
  width: 100%;
  height: 100%;
  min-height: 360px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.knowledge-map__canvas {
  width: 100%;
  flex: 1 1 auto;
  min-height: 300px;
}

.knowledge-map__legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 14px;
  color: #213449;
  font-size: 12px;
  line-height: 1.2;
}

.knowledge-map__legend-title {
  font-weight: 600;
}

.knowledge-map__legend-color {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.knowledge-map__legend-gradient {
  width: 112px;
  height: 10px;
  border: 1px solid #ced9e3;
  border-radius: 2px;
}

.knowledge-map__legend-ticks {
  display: flex;
  justify-content: space-between;
  width: 112px;
  color: #687c90;
  font-size: 10px;
}

.knowledge-map__legend-sizes {
  display: flex;
  align-items: center;
  gap: 10px;
}

.knowledge-map__legend-size {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #687c90;
  font-size: 10px;
}

.knowledge-map__legend-dot {
  display: inline-block;
  flex: 0 0 auto;
  border-radius: 50%;
  background: #168a88;
  border: 1px solid #0f6f6d;
}

.knowledge-map__legend-nodata {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #687c90;
}

.knowledge-map__legend-nodata-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: #cbd5e1;
  border: 1px solid #b6c2cf;
}

.knowledge-map__error {
  margin: 0;
  color: #b42318;
  font-size: 12px;
}
</style>
