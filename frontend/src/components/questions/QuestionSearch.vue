<script setup>
import { computed, ref } from 'vue';
import { formatBjTime } from '../../data/eventIndex.js';

/**
 * C 模块：题目搜索、排序与定位。
 * - 输入静态题目列表 questions 与当前计算结果 metrics（calculateQuestionMetrics 的返回值或 questionMetrics 数组）。
 * - 列表显示短编号（仅显示）与完整 title_ID；点击行 emit('select-question', 完整 title_ID)，清除聚焦 emit(null)。
 */
const props = defineProps({
  questions: { type: Array, default: () => [] },
  metrics: { type: Object, default: null },
  focusedQuestionId: { type: String, default: null },
  isFullPeriod: { type: Boolean, default: false },
  scope: { type: Object, default: null },
});
const emit = defineEmits(['select-question']);

const SORT_OPTIONS = [
  { value: 'short_id', label: '短编号' },
  { value: 'participants', label: '参与人数' },
  { value: 'submission_count', label: '提交量' },
  { value: 'first_accuracy', label: '首次正确率' },
  { value: 'latest_accuracy', label: '最近/最终正确率' },
  { value: 'mean_latest_score_rate', label: '平均得分率' },
  { value: 'mean_attempts', label: '平均尝试次数' },
  { value: 'full_score', label: '满分' },
];

const keyword = ref('');
const sortKey = ref('short_id');
const sortDir = ref('asc');

const metricByTitle = computed(() => {
  const map = new Map();
  const list = Array.isArray(props.metrics) ? props.metrics : props.metrics?.questionMetrics;
  if (Array.isArray(list)) {
    for (const item of list) map.set(item.title_ID, item);
  }
  return map;
});

function compareIds(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sortValue(row, key) {
  if (key === 'short_id') return row.short_id || row.title_ID;
  if (key === 'full_score') return row.full_score;
  return row.metric ? row.metric[key] : null;
}

const rows = computed(() => {
  const query = keyword.value.trim().toLowerCase();
  const list = props.questions
    .filter(
      (item) =>
        !query ||
        item.title_ID.toLowerCase().includes(query) ||
        String(item.short_id || '').toLowerCase().includes(query),
    )
    .map((item) => ({ ...item, metric: metricByTitle.value.get(item.title_ID) || null }));
  const direction = sortDir.value === 'asc' ? 1 : -1;
  list.sort((left, right) => {
    const a = sortValue(left, sortKey.value);
    const b = sortValue(right, sortKey.value);
    const aMissing = a === null || a === undefined;
    const bMissing = b === null || b === undefined;
    if (aMissing || bMissing) {
      if (aMissing !== bMissing) return aMissing ? 1 : -1;
      return compareIds(left.title_ID, right.title_ID);
    }
    if (typeof a === 'number' && typeof b === 'number') {
      if (a !== b) return (a - b) * direction;
    } else {
      const compared = compareIds(String(a), String(b));
      if (compared !== 0) return compared * direction;
    }
    return compareIds(left.title_ID, right.title_ID);
  });
  return list;
});

const scopeLabel = computed(() => {
  if (!props.scope) return '';
  const cutoff = props.isFullPeriod
    ? '全周期终点（最终作答）'
    : `截至 ${formatBjTime(props.scope.cutoffTime)}（北京时间 · 最近作答）`;
  return `${props.scope.studentIds.length} 名学生 · ${props.scope.titleIds.length} 题 · ${cutoff}`;
});

function pct(value) {
  return value === null || value === undefined ? '无数据' : `${(value * 100).toFixed(2)}%`;
}
</script>

<template>
  <section class="question-search">
    <div class="question-search__controls">
      <input
        v-model="keyword"
        class="question-search__input"
        type="search"
        placeholder="搜索短编号（如 Q01）或完整 title_ID"
        aria-label="搜索题目"
      />
      <select v-model="sortKey" class="question-search__sort" aria-label="排序字段">
        <option v-for="option in SORT_OPTIONS" :key="option.value" :value="option.value">
          {{ option.label }}
        </option>
      </select>
      <button
        type="button"
        class="question-search__dir"
        :aria-label="sortDir === 'asc' ? '切换为降序' : '切换为升序'"
        @click="sortDir = sortDir === 'asc' ? 'desc' : 'asc'"
      >
        {{ sortDir === 'asc' ? '升序 ↑' : '降序 ↓' }}
      </button>
      <button
        v-if="focusedQuestionId"
        type="button"
        class="question-search__clear"
        @click="emit('select-question', null)"
      >
        取消聚焦
      </button>
    </div>
    <p class="question-search__meta">
      共 {{ questions.length }} 题，当前匹配 {{ rows.length }} 题。
      <template v-if="scopeLabel">{{ scopeLabel }}。</template>
      短编号仅用于显示，点击与联动一律传完整 title_ID。
    </p>
    <div class="question-search__list" role="list">
      <button
        v-for="row in rows"
        :key="row.title_ID"
        type="button"
        role="listitem"
        class="question-search__row"
        :class="{ 'is-focused': row.title_ID === focusedQuestionId }"
        :data-title-id="row.title_ID"
        :aria-pressed="row.title_ID === focusedQuestionId"
        @click="emit('select-question', row.title_ID)"
      >
        <span class="question-search__short">{{ row.short_id }}</span>
        <span class="question-search__id">{{ row.title_ID }}</span>
        <span class="question-search__tags">
          <span>满分 {{ row.full_score }}</span>
          <span>参与 {{ row.metric ? row.metric.participants : '—' }}</span>
          <span>首次 {{ pct(row.metric?.first_accuracy) }}</span>
          <span>{{ isFullPeriod ? '最终' : '最近' }} {{ pct(row.metric?.latest_accuracy) }}</span>
          <span>平均得分率 {{ pct(row.metric?.mean_latest_score_rate) }}</span>
          <span
            v-if="row.candidate_review?.flagged"
            class="question-search__review"
            :title="row.candidate_review.criteria.join('、')"
          >
            候选需复核 {{ row.candidate_review.hit_count }} 项
          </span>
        </span>
      </button>
      <p v-if="!rows.length" class="question-search__empty">没有匹配的题目。</p>
    </div>
  </section>
</template>

<style scoped>
.question-search__controls {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
.question-search__input {
  flex: 1 1 180px;
  min-width: 0;
  padding: 7px 10px;
  font-size: 12px;
}
.question-search__sort,
.question-search__dir,
.question-search__clear {
  padding: 7px 10px;
  font-size: 12px;
}
.question-search__meta {
  margin: 8px 0;
  font-size: 11px;
  color: #5b7083;
}
.question-search__list {
  max-height: 300px;
  overflow: auto;
  border: 1px solid #e3e9ef;
  border-radius: 8px;
  background: #fafcfd;
}
.question-search__row {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr);
  gap: 2px 8px;
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-bottom: 1px solid #eef2f6;
  border-radius: 0;
  background: transparent;
  text-align: left;
  font-size: 11px;
}
.question-search__row:hover {
  background: #eef7f6;
}
.question-search__row.is-focused {
  background: #dff1ef;
  box-shadow: inset 3px 0 0 #168a88;
}
.question-search__short {
  grid-row: span 2;
  font-weight: 700;
  color: #168a88;
  font-size: 13px;
}
.question-search__id {
  color: #142e43;
  overflow-wrap: anywhere;
}
.question-search__tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  color: #475569;
}
.question-search__review {
  color: #9a5b13;
}
.question-search__empty {
  margin: 0;
  padding: 12px;
  font-size: 12px;
  color: #677b8f;
}
</style>
