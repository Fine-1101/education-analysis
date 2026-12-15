<script setup>
import { computed } from 'vue';

import {
  formatMetricValue,
  isValidMetricValue,
  metricConfig,
  noDataValueLabel,
  nodeTypeConfig,
} from './knowledgeMapConfig.js';

const props = defineProps({
  knowledgeId: {
    type: String,
    default: null,
  },
  scope: {
    type: Object,
    default: null,
  },
  metrics: {
    type: Object,
    default: null,
  },
  relatedQuestions: {
    type: Array,
    default: () => [],
  },
});

const emit = defineEmits(['select-question', 'select-student']);

const activeKnowledgeId = computed(() => {
  const value = props.knowledgeId;
  return typeof value === 'string' && value.trim() !== '' ? value : null;
});

function isValidNonNegativeNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function formatInteger(value) {
  return isValidNonNegativeNumber(value)
    ? `${Math.round(value)}`
    : noDataValueLabel;
}

function formatFullScore(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? String(value)
    : noDataValueLabel;
}

const resolvedMetrics = computed(() => {
  const knowledgeId = activeKnowledgeId.value;
  const source = props.metrics;
  if (!knowledgeId || !source || typeof source !== 'object') {
    return null;
  }

  if (Array.isArray(source.knowledgeMetrics)) {
    return {
      metric:
        source.knowledgeMetrics.find(
          (item) => item && item.knowledge_id === knowledgeId,
        ) || null,
      metadata: source,
      studentMetrics: Array.isArray(source.studentMetrics)
        ? source.studentMetrics
        : null,
    };
  }

  if (source.knowledge_id && source.knowledge_id !== knowledgeId) {
    return null;
  }

  return {
    metric: source,
    metadata: source,
    studentMetrics: Array.isArray(source.studentMetrics)
      ? source.studentMetrics
      : null,
  };
});

const knowledgeLevel = computed(() => {
  if (!resolvedMetrics.value) {
    return null;
  }
  const candidates = [
    resolvedMetrics.value.metric,
    resolvedMetrics.value.metadata,
    props.metrics,
  ];
  for (const candidate of candidates) {
    if (candidate?.level === 'main' || candidate?.level === 'sub') {
      return candidate.level;
    }
  }
  return null;
});

const parentKnowledgeId = computed(() => {
  if (!resolvedMetrics.value) {
    return null;
  }
  const candidates = [
    resolvedMetrics.value.metric,
    resolvedMetrics.value.metadata,
    props.metrics,
  ];
  for (const candidate of candidates) {
    const value = candidate?.parent_id ?? candidate?.parentId;
    if (typeof value === 'string' && value.trim() !== '') {
      return value;
    }
  }
  return null;
});

const levelLabel = computed(() => {
  if (knowledgeLevel.value === 'main') {
    return nodeTypeConfig.main.label;
  }
  if (knowledgeLevel.value === 'sub') {
    return nodeTypeConfig.sub.label;
  }
  return '层级未提供';
});

const showParentKnowledge = computed(
  () =>
    knowledgeLevel.value === 'sub' ||
    (knowledgeLevel.value === null && parentKnowledgeId.value !== null),
);

const scopeRows = computed(() => {
  const scope = props.scope;
  if (!scope || typeof scope !== 'object') {
    return [
      { label: '学生范围', value: '未提供' },
      { label: '题目范围', value: '未提供' },
      { label: '截止时刻', value: '未提供' },
    ];
  }
  return [
    {
      label: '学生范围',
      value: Array.isArray(scope.studentIds)
        ? `${scope.studentIds.length} 人`
        : '未提供',
    },
    {
      label: '题目范围',
      value: Array.isArray(scope.titleIds)
        ? `${scope.titleIds.length} 题`
        : '未提供',
    },
    {
      label: '截止时刻',
      value:
        typeof scope.cutoffTime === 'number' &&
        Number.isFinite(scope.cutoffTime)
          ? `${scope.cutoffTime}（Unix 秒）`
          : '未提供',
    },
  ];
});

const metricCards = computed(() => {
  const metric = resolvedMetrics.value?.metric || null;
  const meanValue = metric?.mean_score_rate;
  const questionCount = metric?.question_count;
  const participants = metric?.participants;
  const ambiguousPairs = metric?.ambiguous_pairs;

  return [
    {
      key: 'mean_score_rate',
      label: metricConfig.mean_score_rate.label,
      value: formatMetricValue('mean_score_rate', meanValue),
      hasData: isValidMetricValue('mean_score_rate', meanValue),
    },
    {
      key: 'question_count',
      label: metricConfig.question_count.label,
      value: formatMetricValue('question_count', questionCount),
      hasData: isValidMetricValue('question_count', questionCount),
    },
    {
      key: 'participants',
      label: metricConfig.participants.label,
      value: formatMetricValue('participants', participants),
      hasData: isValidMetricValue('participants', participants),
    },
    {
      key: 'ambiguous_pairs',
      label: '歧义作答对',
      value: formatInteger(ambiguousPairs),
      hasData: isValidNonNegativeNumber(ambiguousPairs),
    },
  ];
});

const questionRows = computed(() => {
  if (!Array.isArray(props.relatedQuestions)) {
    return [];
  }
  const rows = [];
  const seen = new Set();
  for (const item of props.relatedQuestions) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const titleId =
      typeof item.title_ID === 'string'
        ? item.title_ID
        : typeof item.titleId === 'string'
          ? item.titleId
          : null;
    if (!titleId || seen.has(titleId)) {
      continue;
    }
    seen.add(titleId);
    const fullScore =
      typeof item.full_score === 'number'
        ? item.full_score
        : typeof item.fullScore === 'number'
          ? item.fullScore
          : null;
    rows.push({
      title_ID: titleId,
      fullScoreLabel: formatFullScore(fullScore),
    });
  }
  return rows;
});

const hasStudentMetrics = computed(() =>
  Array.isArray(resolvedMetrics.value?.studentMetrics),
);

const studentEntries = computed(() => {
  const knowledgeId = activeKnowledgeId.value;
  const list = resolvedMetrics.value?.studentMetrics;
  if (!knowledgeId || !Array.isArray(list)) {
    return null;
  }
  const rows = new Map();
  for (const item of list) {
    if (!item || item.knowledge_id !== knowledgeId) {
      continue;
    }
    if (typeof item.student_ID !== 'string' || item.student_ID.trim() === '') {
      continue;
    }
    if (!rows.has(item.student_ID)) {
      rows.set(item.student_ID, item);
    }
  }
  return rows;
});

const studentRows = computed(() => {
  if (!studentEntries.value) {
    return [];
  }
  return [...studentEntries.value.values()].sort((left, right) =>
    left.student_ID.localeCompare(right.student_ID),
  );
});

const participantStudents = computed(() =>
  studentRows.value.filter((student) =>
    isValidMetricValue('mean_score_rate', student.score_rate),
  ),
);

// score_rate === null 只表示未形成有效最终得分数据：
// 可能没有提交，也可能提交过但事件无效，或同刻冲突导致组合被排除。
// 因此不能把这类学生表述为“从未参与”。当前 knowledgeMetrics.js 会为
// Scope 内每个学生生成一条学生-知识点记录；若传入的是全量 studentMetrics，
// 本计数等于 Scope 人数减去有有效得分数据的学生数。
const noValidScoreStudentCount = computed(
  () =>
    studentRows.value.filter(
      (student) => student.score_rate === null,
    ).length,
);

function formatStudentAttempts(value) {
  return formatInteger(value);
}
</script>

<template>
  <section
    v-if="!activeKnowledgeId"
    class="knowledge-detail knowledge-detail--empty"
    aria-live="polite"
  >
    <h3>知识点详情</h3>
    <p>请从知识地图中选择一个知识点查看详情。</p>
  </section>

  <section v-else class="knowledge-detail">
    <header class="knowledge-detail__header">
      <div class="knowledge-detail__heading">
        <p class="knowledge-detail__eyebrow">知识点详情</p>
        <h3 class="knowledge-detail__id">{{ activeKnowledgeId }}</h3>
      </div>
      <span class="knowledge-detail__badge">{{ levelLabel }}</span>
    </header>

    <p v-if="showParentKnowledge" class="knowledge-detail__parent">
      所属主知识点：<code>{{ parentKnowledgeId || '未提供' }}</code>
    </p>

    <section class="knowledge-detail__section">
      <h4>当前范围</h4>
      <dl class="knowledge-detail__scope">
        <div v-for="row in scopeRows" :key="row.label">
          <dt>{{ row.label }}</dt>
          <dd>{{ row.value }}</dd>
        </div>
      </dl>
    </section>

    <section class="knowledge-detail__section">
      <h4>核心指标</h4>
      <div class="knowledge-detail__metrics">
        <article
          v-for="card in metricCards"
          :key="card.key"
          class="knowledge-detail__metric"
          :class="{ 'is-empty': !card.hasData }"
        >
          <span class="knowledge-detail__metric-label">{{ card.label }}</span>
          <strong class="knowledge-detail__metric-value">{{ card.value }}</strong>
        </article>
      </div>
    </section>

    <section class="knowledge-detail__section">
      <h4>关联题目 <small>{{ questionRows.length }}</small></h4>
      <p v-if="!questionRows.length" class="knowledge-detail__muted">
        暂无关联题目。
      </p>
      <div v-else class="knowledge-detail__list">
        <button
          v-for="question in questionRows"
          :key="question.title_ID"
          type="button"
          class="knowledge-detail__item"
          @click="emit('select-question', question.title_ID)"
        >
          <span class="knowledge-detail__item-id">{{ question.title_ID }}</span>
          <span class="knowledge-detail__item-meta">
            满分：{{ question.fullScoreLabel }}
          </span>
        </button>
      </div>
    </section>

    <section class="knowledge-detail__section">
      <h4>学生信息</h4>
      <p v-if="!hasStudentMetrics" class="knowledge-detail__muted">
        当前接口未提供学生级明细。
      </p>
      <template v-else>
        <p v-if="!participantStudents.length" class="knowledge-detail__muted">
          当前知识点暂无形成有效得分数据的学生。
        </p>
        <div v-else class="knowledge-detail__list knowledge-detail__students">
          <button
            v-for="student in participantStudents"
            :key="student.student_ID"
            type="button"
            class="knowledge-detail__item"
            @click="emit('select-student', student.student_ID)"
          >
            <span class="knowledge-detail__item-id">{{ student.student_ID }}</span>
            <span class="knowledge-detail__item-meta">
              得分率：{{ formatMetricValue('mean_score_rate', student.score_rate) }}
            </span>
            <span class="knowledge-detail__item-meta">
              作答题量：{{ formatStudentAttempts(student.attempted_questions) }}
            </span>
          </button>
        </div>
        <p
          v-if="noValidScoreStudentCount > 0"
          class="knowledge-detail__muted knowledge-detail__note"
        >
          另有 {{ noValidScoreStudentCount }} 名学生未形成有效得分数据（不计为 0 分）。
        </p>
      </template>
    </section>
  </section>
</template>

<style scoped>
.knowledge-detail {
  width: 100%;
  min-width: 0;
  padding: 16px;
  color: #213449;
  background: #ffffff;
  border: 1px solid #e3e9ef;
  border-radius: 10px;
}

.knowledge-detail--empty {
  color: #677b8f;
  background: #f4f7fa;
  border-style: dashed;
}

.knowledge-detail--empty h3 {
  margin: 0 0 8px;
}

.knowledge-detail--empty p {
  margin: 0;
  line-height: 1.6;
}

.knowledge-detail__header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 10px;
}

.knowledge-detail__heading {
  min-width: 0;
}

.knowledge-detail__eyebrow {
  margin: 0 0 4px;
  color: #687c90;
  font-size: 11px;
  letter-spacing: 0.04em;
}

.knowledge-detail__id {
  margin: 0;
  font-size: 18px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.knowledge-detail__badge {
  flex: 0 0 auto;
  padding: 3px 8px;
  color: #0f6f6d;
  background: #e8f4f3;
  border: 1px solid #b9dedb;
  border-radius: 999px;
  font-size: 11px;
  white-space: nowrap;
}

.knowledge-detail__parent {
  margin: 0 0 12px;
  color: #687c90;
  font-size: 12px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.knowledge-detail__parent code {
  color: #213449;
  font-family: inherit;
  overflow-wrap: anywhere;
}

.knowledge-detail__section {
  margin-top: 16px;
}

.knowledge-detail__section h4 {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin: 0 0 8px;
  font-size: 13px;
}

.knowledge-detail__section h4 small {
  color: #687c90;
  font-weight: 400;
}

.knowledge-detail__scope {
  display: grid;
  gap: 6px;
  margin: 0;
  font-size: 12px;
}

.knowledge-detail__scope > div {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  padding-bottom: 5px;
  border-bottom: 1px solid #edf2f6;
}

.knowledge-detail__scope dt {
  color: #687c90;
}

.knowledge-detail__scope dd {
  margin: 0;
  text-align: right;
  overflow-wrap: anywhere;
}

.knowledge-detail__metrics {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(105px, 1fr));
  gap: 8px;
}

.knowledge-detail__metric {
  min-width: 0;
  padding: 10px;
  background: #f7f9fb;
  border: 1px solid #e3e9ef;
  border-radius: 8px;
}

.knowledge-detail__metric-label {
  display: block;
  color: #687c90;
  font-size: 11px;
}

.knowledge-detail__metric-value {
  display: block;
  margin-top: 4px;
  color: #168a88;
  font-size: 18px;
  line-height: 1.25;
  overflow-wrap: anywhere;
}

.knowledge-detail__metric.is-empty .knowledge-detail__metric-value {
  color: #7a8d9e;
  font-size: 13px;
  font-weight: 500;
}

.knowledge-detail__list {
  display: grid;
  gap: 6px;
  max-height: 260px;
  overflow: auto;
  padding-right: 2px;
}

.knowledge-detail__item {
  display: flex;
  flex-direction: column;
  gap: 3px;
  width: 100%;
  padding: 8px 10px;
  color: #213449;
  text-align: left;
  background: #f7f9fb;
  border: 1px solid #e3e9ef;
  border-radius: 6px;
  cursor: pointer;
}

.knowledge-detail__item:hover {
  border-color: #168a88;
}

.knowledge-detail__item-id {
  font-size: 12px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.knowledge-detail__item-meta {
  color: #687c90;
  font-size: 11px;
  line-height: 1.4;
}

.knowledge-detail__muted {
  margin: 0;
  color: #7a8d9e;
  font-size: 12px;
  line-height: 1.6;
}

.knowledge-detail__note {
  margin-top: 6px;
}
</style>
