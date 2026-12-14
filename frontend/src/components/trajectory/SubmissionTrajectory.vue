<script setup>
// B 模块：学生单题提交轨迹（PLAN2 §4.5、§14）。
// props：studentId、titleId、cutoffTime、events（已按 time 升序）。
// emit：select-event(event_id)；只展示该事件字段，不改变整个工作台时间。
import { computed, ref, watch } from 'vue';
import { formatBjTime, isUnknownState, stateLabel } from '../../data/eventIndex.js';

const props = defineProps({
  studentId: { type: String, required: true },
  titleId: { type: String, required: true },
  cutoffTime: { type: Number, required: true },
  events: { type: Array, required: true },
});

const emit = defineEmits(['select-event']);
const selectedId = ref(null);

const list = computed(() => {
  const arr = props.events || [];
  // 同刻事件沿用查询顺序（time, event_id），只标注并列，不伪造真实先后。
  return arr.map((e, i) => {
    const prev = arr[i - 1];
    const next = arr[i + 1];
    const sameGroup = (!!prev && prev.time === e.time) || (!!next && next.time === e.time);
    return { ...e, ord: i + 1, sameTime: sameGroup };
  });
});

const selected = computed(() => list.value.find((e) => e.event_id === selectedId.value) || null);
const hasSameTime = computed(() => list.value.some((e) => e.sameTime));

function select(e) {
  selectedId.value = e.event_id;
  emit('select-event', e.event_id);
}

function resetSelection() {
  selectedId.value = null;
}

watch(() => [props.studentId, props.titleId, props.cutoffTime], () => {
  // 切换学生/题目或时间变化后，旧选中事件不再属于当前轨迹视图。
  if (selectedId.value && !list.value.some((e) => e.event_id === selectedId.value)) {
    selectedId.value = null;
  }
});
</script>

<template>
  <section class="trajectory" aria-label="学生单题提交轨迹">
    <header class="trajectory__head">
      <h3>提交轨迹</h3>
      <p class="trajectory__meta">学生 <code>{{ studentId }}</code></p>
      <p class="trajectory__meta">题目 <code>{{ titleId }}</code></p>
      <p class="trajectory__meta">截至 {{ formatBjTime(cutoffTime) }}（北京时间）</p>
    </header>

    <p v-if="!list.length" class="trajectory__empty">该学生在此时刻前没有这道题的提交记录（无数据，不是 0 分）。</p>

    <ol v-else class="trajectory__list">
      <li
        v-for="e in list"
        :key="e.event_id"
        :class="{ 'is-selected': e.event_id === selectedId, 'is-unknown': isUnknownState(e.state) }"
      >
        <button type="button" class="trajectory__row" :aria-pressed="e.event_id === selectedId" @click="select(e)">
          <span class="trajectory__ord">{{ e.ord }}</span>
          <span class="trajectory__time">{{ formatBjTime(e.time) }}</span>
          <span class="trajectory__state">{{ stateLabel(e.state) }}</span>
          <span class="trajectory__score">{{ e.score === null || e.score === undefined ? '—' : e.score + ' 分' }}</span>
          <span v-if="e.sameTime" class="trajectory__tie" title="同一秒有多条记录，仅并列展示，不代表真实先后">同刻</span>
          <span v-if="isUnknownState(e.state)" class="trajectory__tie trajectory__tie--unknown">未知状态</span>
        </button>
      </li>
    </ol>

    <p v-if="hasSameTime" class="trajectory__note">
      标注“同刻”的事件发生在同一秒，多条记录并列展示；排列顺序只按网页追溯标识稳定排列，不代表真实先后。
    </p>

    <dl v-if="selected" class="trajectory__detail">
      <dt>状态</dt>
      <dd>
        {{ stateLabel(selected.state) }}
        <code v-if="selected.state">{{ selected.state }}</code>
        <span v-if="isUnknownState(selected.state)" class="trajectory__tie trajectory__tie--unknown">未知状态</span>
      </dd>
      <dt>得分</dt>
      <dd>{{ selected.score === null || selected.score === undefined ? '—' : selected.score }}</dd>
      <dt>时间</dt>
      <dd>{{ formatBjTime(selected.time) }}（北京时间，Unix {{ selected.time }}）</dd>
      <dt>来源</dt>
      <dd>{{ selected.source_file }} 第 {{ selected.source_row }} 行（event_id：{{ selected.event_id }}）</dd>
      <dt>班级</dt>
      <dd>{{ selected.class_name }}</dd>
    </dl>
    <p v-else-if="list.length" class="trajectory__hint">点击任意事件可查看状态、得分、时间和来源。</p>
  </section>
</template>

<style scoped>
.trajectory { border-top: 1px solid #e3e9ef; margin-top: 16px; padding-top: 12px; }
.trajectory__head h3 { margin: 0 0 4px; font-size: 15px; }
.trajectory__meta { margin: 2px 0; font-size: 11px; color: #677b8f; overflow-wrap: anywhere; }
.trajectory__meta code { font-size: 11px; color: #213449; }
.trajectory__empty, .trajectory__hint, .trajectory__note { color: #677b8f; font-size: 12px; }
.trajectory__note { margin: 6px 0; }
.trajectory__list { list-style: none; padding: 0; margin: 8px 0; max-height: 260px; overflow: auto; border: 1px solid #e3e9ef; border-radius: 6px; }
.trajectory__list li { border-bottom: 1px solid #eef2f6; }
.trajectory__list li:last-child { border-bottom: none; }
.trajectory__list li.is-selected { background: #e6f4f3; }
.trajectory__list li.is-unknown .trajectory__state { color: #b45309; }
.trajectory__row { display: flex; gap: 4px 6px; align-items: center; width: 100%; text-align: left; border: none; background: transparent; padding: 6px 8px; font-size: 11px; flex-wrap: wrap; line-height: 1.5; }
.trajectory__row:hover { background: #f4f9f9; }
.trajectory__ord { display: inline-flex; width: 16px; height: 16px; align-items: center; justify-content: center; border-radius: 50%; background: #168a88; color: #fff; font-size: 10px; flex: none; }
.trajectory__time { font-variant-numeric: tabular-nums; white-space: nowrap; }
.trajectory__state { flex: 1; min-width: 56px; }
.trajectory__score { font-variant-numeric: tabular-nums; white-space: nowrap; }
.trajectory__tie { background: #fde68a; color: #7c4a03; border-radius: 4px; padding: 1px 5px; font-size: 10px; white-space: nowrap; }
.trajectory__tie--unknown { background: #fecaca; color: #991b1b; }
.trajectory__detail { display: grid; grid-template-columns: 42px 1fr; gap: 4px 6px; font-size: 11px; margin: 10px 0 0; }
.trajectory__detail dt { color: #677b8f; }
.trajectory__detail dd { margin: 0; overflow-wrap: anywhere; min-width: 0; }
.trajectory__detail code { font-size: 10px; color: #475569; }
</style>
