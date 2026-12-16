<script setup>
import { computed } from 'vue';

/**
 * C 模块：两固定群体同题指标对比（DEVELOPMENT_PLAN §5.6、§14 CohortCompare 的题目侧补充）。
 * props：
 *   compare      compareQuestionMetrics 的结果（App 可把群体名称合并进 left.name / right.name）
 *   question     当前对比题目静态信息（c_questions.json 的题目项）
 *   isFullPeriod 是否全周期终点，决定“最近/最终”措辞
 */
const props = defineProps({
  compare: { type: Object, default: null },
  question: { type: Object, default: null },
  isFullPeriod: { type: Boolean, default: false },
});

const latestLabel = computed(() =>
  props.isFullPeriod ? '最终正确率' : '最近作答正确率',
);
const meanRateLabel = computed(() =>
  props.isFullPeriod ? '最终平均得分率' : '最近平均得分率',
);

function pct(value) {
  return value === null || value === undefined ? '无数据' : `${(value * 100).toFixed(2)}%`;
}
function int(value) {
  return value === null || value === undefined ? '无数据' : Number(value).toLocaleString('en-US');
}
function dec(value) {
  return value === null || value === undefined ? '无数据' : Number(value).toFixed(2);
}
function noDataDelta(value) {
  return value === null || value === undefined ? '不计算（一侧无数据）' : null;
}
function signedInt(value) {
  if (noDataDelta(value)) return noDataDelta(value);
  return (value > 0 ? '+' : '') + value.toLocaleString('en-US');
}
function signedDecimal(value) {
  if (noDataDelta(value)) return noDataDelta(value);
  return (value > 0 ? '+' : '') + value.toFixed(2);
}
function signedRate(value) {
  if (noDataDelta(value)) return noDataDelta(value);
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}${(Math.abs(value) * 100).toFixed(2)} 个百分点`;
}

const rows = computed(() => {
  const c = props.compare;
  if (!c) return [];
  const l = c.left;
  const r = c.right;
  const d = c.delta;
  return [
    {
      key: 'student_count',
      label: '群体人数',
      left: int(l.student_count),
      right: int(r.student_count),
      delta: '—',
    },
    {
      key: 'participants',
      label: '参与人数（样本量）',
      left: int(l.participants),
      right: int(r.participants),
      delta: signedInt(d.participants),
    },
    {
      key: 'submission_count',
      label: '提交量（C 有效状态）',
      left: int(l.submission_count),
      right: int(r.submission_count),
      delta: signedInt(d.submission_count),
    },
    {
      key: 'covered_questions',
      label: '覆盖题量 / 题集题量',
      left: `${l.covered_questions} / ${l.total_questions}`,
      right: `${r.covered_questions} / ${r.total_questions}`,
      delta: '—',
    },
    {
      key: 'first_accuracy',
      label: '首次正确率',
      left: pct(l.first_accuracy),
      right: pct(r.first_accuracy),
      delta: signedRate(d.first_accuracy),
    },
    {
      key: 'latest_accuracy',
      label: latestLabel.value,
      left: pct(l.latest_accuracy),
      right: pct(r.latest_accuracy),
      delta: signedRate(d.latest_accuracy),
    },
    {
      key: 'mean_latest_score_rate',
      label: meanRateLabel.value,
      left: pct(l.mean_latest_score_rate),
      right: pct(r.mean_latest_score_rate),
      delta: signedRate(d.mean_latest_score_rate),
    },
    {
      key: 'mean_attempts',
      label: '平均尝试次数',
      left: dec(l.mean_attempts),
      right: dec(r.mean_attempts),
      delta: signedDecimal(d.mean_attempts),
    },
  ];
});

const leftName = computed(() => props.compare?.left?.name || '群体 A');
const rightName = computed(() => props.compare?.right?.name || '群体 B');
</script>

<template>
  <section v-if="!compare" class="question-compare question-compare--empty">
    <p>选择两个固定群体与题目后，在此显示同题指标及样本量对比。</p>
  </section>
  <section v-else class="question-compare" :data-title-id="compare.titleId">
    <header class="question-compare__head">
      <span v-if="question?.short_id" class="question-compare__short">{{ question.short_id }}</span>
      <span class="question-compare__id">{{ compare.titleId }}</span>
      <small>
        {{ isFullPeriod ? '全周期终点' : '同一历史截止时刻' }} · 同一题集 · 同一题目口径
        <template v-if="question?.full_score"> · 满分 {{ question.full_score }} 分</template>
      </small>
    </header>
    <table class="question-compare__table">
      <thead>
        <tr>
          <th>指标</th>
          <th>{{ leftName }}</th>
          <th>{{ rightName }}</th>
          <th>差值 A−B</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.key" :data-row="row.key">
          <td>{{ row.label }}</td>
          <td class="question-compare__left">{{ row.left }}</td>
          <td class="question-compare__right">{{ row.right }}</td>
          <td class="question-compare__delta">{{ row.delta }}</td>
        </tr>
      </tbody>
    </table>
    <p class="question-compare__note">
      重叠 {{ compare.overlap_count }} 人（两群体可重叠，不是独立实验组）。同一截止时刻、同一题集、同一题目口径；一侧无数据时不计算差值。样本量见“参与人数”，覆盖面见“覆盖题量”。
    </p>
  </section>
</template>

<style scoped>
.question-compare {
  margin-top: 12px;
  padding: 10px;
  background: #f6f9fb;
  border: 1px solid #e3e9ef;
  border-radius: 8px;
}
.question-compare--empty {
  font-size: 12px;
  color: #677b8f;
}
.question-compare__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
}
.question-compare__short {
  padding: 1px 5px;
  border-radius: 4px;
  background: #168a88;
  color: #fff;
  font-size: 10px;
  font-weight: 700;
}
.question-compare__id {
  font-size: 11px;
  color: #142e43;
  overflow-wrap: anywhere;
}
.question-compare__head small {
  font-size: 10px;
  color: #5b7083;
  opacity: 1;
}
.question-compare__table {
  margin-top: 8px;
  font-size: 10px;
}
.question-compare__table th,
.question-compare__table td {
  padding: 4px 5px;
  vertical-align: top;
  overflow-wrap: anywhere;
}
.question-compare__table th:nth-child(1),
.question-compare__table td:nth-child(1) {
  width: 32%;
  color: #475569;
}
.question-compare__delta {
  color: #142e43;
  font-weight: 600;
}
.question-compare__note {
  margin: 6px 0 0;
  font-size: 10px;
  line-height: 1.5;
  color: #5b7083;
}
</style>
