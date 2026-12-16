<script setup>
import { computed, ref, watch } from 'vue';
import { formatBjTime, stateLabel } from '../../data/eventIndex.js';

/**
 * C 模块：单题详情与作答比较（DEVELOPMENT_PLAN §14 组件契约）。
 *
 * props：
 *   titleId   完整 title_ID（非空时由 App 挂载本组件）
 *   scope     统一分析范围 { studentIds, titleIds, cutoffTime }
 *   question  静态题目信息（c_questions.json 的题目项：full_score、知识点关系、候选需复核标记）
 *   metrics   calculateQuestionMetrics 的完整结果（或单题指标对象）
 *   isFullPeriod  是否全周期终点：决定“最近作答/最终作答”的措辞（附加可选 prop）
 * emit：
 *   select-student(student_ID)             选中学生（由 A 更新详情目标）
 *   select-knowledge(knowledge_id)         选择知识点（由 D/A 更新聚焦知识点）
 *   open-trajectory({student_ID, title_ID}) 调用 B 的轨迹组件查看该生该题提交过程
 */
const props = defineProps({
  titleId: { type: String, default: '' },
  scope: { type: Object, default: () => ({ studentIds: [], titleIds: [], cutoffTime: 0 }) },
  question: { type: Object, default: null },
  metrics: { type: Object, default: null },
  isFullPeriod: { type: Boolean, default: false },
});
const emit = defineEmits(['select-student', 'select-knowledge', 'open-trajectory']);

const STUDENT_PAGE_SIZE = 30;

const studentQuery = ref('');
const showAllStudents = ref(false);
const showNoData = ref(false);

watch(
  () => props.titleId,
  () => {
    studentQuery.value = '';
    showAllStudents.value = false;
    showNoData.value = false;
  },
);

const metricResult = computed(() =>
  props.metrics && Array.isArray(props.metrics.questionMetrics) ? props.metrics : null,
);

const metric = computed(() => {
  const list = Array.isArray(props.metrics)
    ? props.metrics
    : props.metrics?.questionMetrics;
  if (Array.isArray(list)) {
    return list.find((item) => item.title_ID === props.titleId) || null;
  }
  if (props.metrics && props.metrics.title_ID === props.titleId) return props.metrics;
  return null;
});

const scopeStudentIds = computed(() =>
  Array.isArray(props.scope?.studentIds) ? props.scope.studentIds : [],
);
const scopeTitleCount = computed(() =>
  Array.isArray(props.scope?.titleIds) ? props.scope.titleIds.length : 0,
);

const latestNoun = computed(() => (props.isFullPeriod ? '最终作答' : '最近作答'));
const latestAccuracyLabel = computed(() =>
  props.isFullPeriod ? '最终正确率' : '最近作答正确率',
);
const meanRateLabel = computed(() =>
  props.isFullPeriod ? '最终平均得分率' : '最近平均得分率',
);
const rangeLabel = computed(() => {
  if (props.isFullPeriod) {
    return `全周期终点 ${formatBjTime(props.scope?.cutoffTime)}（北京时间）`;
  }
  return `截至 ${formatBjTime(props.scope?.cutoffTime)}（北京时间）`;
});

function pct(value) {
  return value === null || value === undefined ? '无数据' : `${(value * 100).toFixed(2)}%`;
}
function fixed(value, digits = 2) {
  return value === null || value === undefined ? '无数据' : Number(value).toFixed(digits);
}
function count(value) {
  return value === null || value === undefined ? '无数据' : Number(value).toLocaleString('en-US');
}

const cards = computed(() => {
  const m = metric.value;
  return [
    { key: 'participants', label: '参与人数', value: m ? count(m.participants) : '无数据' },
    { key: 'submission_count', label: '提交量（C 有效状态）', value: m ? count(m.submission_count) : '无数据' },
    { key: 'first_accuracy', label: '首次正确率', value: m ? pct(m.first_accuracy) : '无数据' },
    { key: 'latest_accuracy', label: latestAccuracyLabel.value, value: m ? pct(m.latest_accuracy) : '无数据' },
    { key: 'mean_latest_score_rate', label: meanRateLabel.value, value: m ? pct(m.mean_latest_score_rate) : '无数据' },
    { key: 'mean_attempts', label: '平均尝试次数', value: m ? fixed(m.mean_attempts) : '无数据' },
  ];
});

const studentRows = computed(() => {
  const pairs = metricResult.value?.studentQuestionMetrics;
  if (!Array.isArray(pairs)) return [];
  return pairs.filter((item) => item.title_ID === props.titleId);
});

const filteredStudents = computed(() => {
  const query = studentQuery.value.trim().toLowerCase();
  if (!query) return studentRows.value;
  return studentRows.value.filter((item) => item.student_ID.toLowerCase().includes(query));
});

const visibleStudents = computed(() =>
  showAllStudents.value
    ? filteredStudents.value
    : filteredStudents.value.slice(0, STUDENT_PAGE_SIZE),
);

const attemptedIds = computed(() => new Set(studentRows.value.map((item) => item.student_ID)));
const noDataIds = computed(() =>
  scopeStudentIds.value.filter((id) => !attemptedIds.value.has(id)),
);

const scopeQuality = computed(() => metricResult.value?.quality || null);
const excludedForTitle = computed(() => {
  const list = metricResult.value?.excluded_records;
  if (!Array.isArray(list)) return [];
  return list.filter((item) => item.title_ID === props.titleId);
});
const excludedUnknownForTitle = computed(
  () => excludedForTitle.value.filter((item) => item.reason === 'unknown_state').length,
);

const knowledgeGroups = computed(() => {
  if (!props.question) return [];
  const groups = [];
  if (Array.isArray(props.question.main_knowledge_ids) && props.question.main_knowledge_ids.length) {
    groups.push({ level: '主知识点', ids: props.question.main_knowledge_ids });
  }
  if (Array.isArray(props.question.sub_knowledge_ids) && props.question.sub_knowledge_ids.length) {
    groups.push({ level: '子知识点', ids: props.question.sub_knowledge_ids });
  }
  return groups;
});

function openTrajectory(studentId) {
  emit('open-trajectory', { student_ID: studentId, title_ID: props.titleId });
}
</script>

<template>
  <section v-if="!titleId" class="question-detail question-detail--empty">
    <p>点击题目或在题目搜索中定位后，在此展开题目详情。</p>
  </section>
  <section v-else class="question-detail" :data-title-id="titleId">
    <header class="question-detail__head">
      <span class="question-detail__short">{{ question?.short_id || '题目' }}</span>
      <h3>题目详情</h3>
    </header>
    <p class="question-detail__id">{{ titleId }}</p>
    <p class="question-detail__meta">
      <span>满分 {{ question?.full_score ?? '—' }} 分</span>
      <span>范围：{{ scopeStudentIds.length }} 名学生 · 题集 {{ scopeTitleCount }} 题 · {{ rangeLabel }}</span>
    </p>
    <p v-if="question?.candidate_review?.flagged" class="question-detail__review">
      候选需复核：命中 {{ question.candidate_review.hit_count }} 项判据（{{ question.candidate_review.criteria.join('、') }}）。仅为需复核对象，不直接称为不合理题目。
    </p>
    <div v-if="knowledgeGroups.length" class="question-detail__knowledge">
      <div v-for="group in knowledgeGroups" :key="group.level" class="question-detail__knowledge-row">
        <span>{{ group.level }}</span>
        <button
          v-for="knowledgeId in group.ids"
          :key="knowledgeId"
          type="button"
          class="question-detail__knowledge-btn"
          :data-knowledge-id="knowledgeId"
          @click="emit('select-knowledge', knowledgeId)"
        >
          {{ knowledgeId }}
        </button>
      </div>
    </div>

    <div class="question-detail__cards">
      <article
        v-for="card in cards"
        :key="card.key"
        class="question-detail__card"
        :data-metric="card.key"
      >
        <small>{{ card.label }}</small>
        <strong>{{ card.value }}</strong>
      </article>
    </div>
    <p class="question-detail__note">
      口径：该时刻每生每题取最近有效作答，首次=最早时刻有效作答、{{ latestNoun }}=最晚时刻有效作答，同刻取最高分。正确仅指 Absolutely_Correct；Partially_Correct 计得分但不计完全正确；未知状态已排除。
      {{ isFullPeriod ? '全周期终点称“最终作答”。' : '历史时刻称“截至当前时刻最近作答”。' }}
    </p>
    <p v-if="scopeQuality" class="question-detail__quality">
      口径对账：本范围输入事件 {{ count(scopeQuality.input_events) }} 条，有效 {{ count(scopeQuality.valid_events) }} 条，排除未知状态 {{ scopeQuality.excluded_unknown_state }} 条<template v-if="scopeQuality.excluded_invalid">、其他非法 {{ scopeQuality.excluded_invalid }} 条</template>。
      <template v-if="excludedForTitle.length">本题范围内排除记录 {{ excludedForTitle.length }} 条（未知状态 {{ excludedUnknownForTitle }} 条）。</template>
      B 行为事件含未知状态，C 指标排除后计数少于 B 属于口径差异。
    </p>

    <h4 class="question-detail__subtitle">学生作答明细（{{ studentRows.length }} 人）</h4>
    <input
      v-model="studentQuery"
      class="question-detail__student-search"
      type="search"
      placeholder="按匿名学生编号筛选"
      aria-label="筛选学生"
    />
    <p v-if="studentQuery.trim()" class="question-detail__meta">
      匹配 {{ filteredStudents.length }} 人
    </p>
    <p v-if="!metricResult" class="question-detail__meta">
      未提供学生×题目明细（仅显示题目汇总指标）。
    </p>
    <div v-else-if="!studentRows.length" class="question-detail__empty-list">
      当前范围内没有学生在该题上有有效作答，指标显示无数据（不计 0 分）。
    </div>
    <div v-else class="question-detail__students">
      <article
        v-for="row in visibleStudents"
        :key="row.student_ID"
        class="question-detail__student"
        :data-student-id="row.student_ID"
      >
        <div class="question-detail__student-info">
          <button
            type="button"
            class="question-detail__student-btn"
            @click="emit('select-student', row.student_ID)"
          >
            {{ row.student_ID }}
          </button>
          <small>
            尝试 {{ row.attempts }} 次 · 最近 {{ stateLabel(row.latest.state) }} {{ pct(row.latest.score_rate) }} · 首次 {{ stateLabel(row.first.state) }} {{ pct(row.first.score_rate) }}<template v-if="row.tie_latest || row.tie_first"> · 同刻</template>
          </small>
        </div>
        <button
          type="button"
          class="question-detail__trajectory-btn"
          @click="openTrajectory(row.student_ID)"
        >
          查看轨迹
        </button>
      </article>
      <button
        v-if="!showAllStudents && filteredStudents.length > STUDENT_PAGE_SIZE"
        type="button"
        class="question-detail__more"
        @click="showAllStudents = true"
      >
        显示全部 {{ filteredStudents.length }} 人（当前显示前 {{ STUDENT_PAGE_SIZE }} 人）
      </button>
    </div>

    <p v-if="noDataIds.length" class="question-detail__nodata">
      范围内另有 {{ noDataIds.length }} 名学生无有效作答（显示无数据，不计 0 分）。
      <button
        type="button"
        class="question-detail__nodata-toggle"
        @click="showNoData = !showNoData"
      >
        {{ showNoData ? '收起名单' : '查看名单' }}
      </button>
    </p>
    <ul v-if="showNoData && noDataIds.length" class="question-detail__nodata-list">
      <li v-for="id in noDataIds" :key="id" :data-nodata-student="id">
        <button
          type="button"
          class="question-detail__student-btn"
          @click="emit('select-student', id)"
        >
          {{ id }}
        </button>
        <button
          type="button"
          class="question-detail__trajectory-btn"
          @click="openTrajectory(id)"
        >
          查看轨迹
        </button>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.question-detail {
  margin-top: 12px;
  padding: 12px;
  background: #f6f9fb;
  border: 1px solid #e3e9ef;
  border-radius: 8px;
}
.question-detail--empty {
  font-size: 12px;
  color: #677b8f;
}
.question-detail__head {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.question-detail__head h3 {
  margin: 0;
  font-size: 16px;
  color: #142e43;
}
.question-detail__short {
  padding: 2px 6px;
  border-radius: 4px;
  background: #168a88;
  color: #fff;
  font-size: 11px;
  font-weight: 700;
}
.question-detail__id {
  margin: 6px 0;
  font-size: 11px;
  color: #334155;
  overflow-wrap: anywhere;
}
.question-detail__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  margin: 4px 0;
  font-size: 11px;
  color: #475569;
}
.question-detail__review {
  margin: 6px 0;
  padding: 6px 8px;
  border-radius: 6px;
  background: #fff7e8;
  color: #8a5a12;
  font-size: 11px;
}
.question-detail__knowledge {
  margin: 8px 0;
  display: grid;
  gap: 4px;
}
.question-detail__knowledge-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: #475569;
}
.question-detail__knowledge-btn {
  padding: 3px 7px;
  font-size: 11px;
  border-radius: 4px;
}
.question-detail__cards {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
  margin-top: 10px;
}
.question-detail__card {
  padding: 8px;
  background: #fff;
  border: 1px solid #e3e9ef;
  border-radius: 6px;
}
.question-detail__card small {
  display: block;
  font-size: 10px;
  color: #5b7083;
  opacity: 1;
}
.question-detail__card strong {
  display: block;
  margin-top: 3px;
  font-size: 14px;
  color: #142e43;
  overflow-wrap: anywhere;
}
.question-detail__note,
.question-detail__quality {
  margin: 8px 0 0;
  font-size: 10px;
  line-height: 1.5;
  color: #5b7083;
}
.question-detail__subtitle {
  margin: 12px 0 6px;
  font-size: 12px;
  color: #142e43;
}
.question-detail__student-search {
  width: 100%;
  padding: 6px 8px;
  font-size: 11px;
}
.question-detail__students {
  margin-top: 6px;
  max-height: 260px;
  overflow: auto;
  border: 1px solid #e3e9ef;
  border-radius: 6px;
  background: #fff;
}
.question-detail__student {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 6px 8px;
  border-bottom: 1px solid #eef2f6;
}
.question-detail__student-info {
  min-width: 0;
}
.question-detail__student-btn {
  padding: 2px 4px;
  border: 0;
  background: transparent;
  color: #168a88;
  font-size: 10px;
  text-align: left;
  overflow-wrap: anywhere;
}
.question-detail__student-info small {
  display: block;
  font-size: 10px;
  color: #475569;
  opacity: 1;
}
.question-detail__trajectory-btn {
  flex: 0 0 auto;
  padding: 3px 6px;
  font-size: 10px;
}
.question-detail__more {
  width: 100%;
  padding: 6px;
  border: 0;
  font-size: 11px;
}
.question-detail__empty-list {
  margin-top: 6px;
  padding: 8px;
  font-size: 11px;
  color: #677b8f;
  background: #fff;
  border: 1px solid #e3e9ef;
  border-radius: 6px;
}
.question-detail__nodata {
  margin: 8px 0 0;
  font-size: 11px;
  color: #5b7083;
}
.question-detail__nodata-toggle {
  padding: 2px 6px;
  font-size: 10px;
}
.question-detail__nodata-list {
  margin: 6px 0 0;
  padding: 0;
  list-style: none;
  max-height: 180px;
  overflow: auto;
  background: #fff;
  border: 1px solid #e3e9ef;
  border-radius: 6px;
}
.question-detail__nodata-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 4px 8px;
  border-bottom: 1px solid #eef2f6;
}
</style>
