<script setup>
// B 模块：时间轴与回放控件（PLAN2 §4.3–§4.6、§14）。
// props：minTime、maxTime、cutoffTime、playing；emit：set-cutoff(number)、set-playing(boolean)。
// 第一版按北京时间自然日回放：拖动步长为一个自然日，cutoff 取该日结束时刻（下一日 00:00:00 减 1）。
// 播放每帧只发出 set-cutoff；暂停/回到开始发出 set-playing(false)，由 A 统一更新状态并处理撤销边界。
//
// 播放循环的“当前日期”用组件内部游标 currentStart 维护（随 props.cutoffTime 同步）：
// 两帧之间若外部（用户拖动或改变分析范围）把截止时刻改到别处，则识别为一次新的拖动，
// 停止播放并按外部位置同步游标，而不是用过期游标继续推进后干扰用户的拖动。
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { DAY_SECONDS, bjDateOf } from '../../data/eventIndex.js';

const props = defineProps({
  minTime: { type: Number, required: true },
  maxTime: { type: Number, required: true },
  cutoffTime: { type: Number, required: true },
  playing: { type: Boolean, default: false },
  dayCount: { type: Number, default: 0 },
});

const emit = defineEmits(['set-cutoff', 'set-playing']);

const SPEEDS = [
  { seconds: 3, label: '1×（3秒/天）' },
  { seconds: 1.5, label: '2×（1.5秒/天）' },
  { seconds: 0.5, label: '6×（0.5秒/天）' },
  { seconds: 0.05, label: '快进演示（0.05秒/天）' },
];
// v-model 选择的是 SPEEDS 的下标，避免把浮点秒数当作 select 的 value。
const speedIndex = ref(0);
const speed = computed(() => SPEEDS[speedIndex.value]?.seconds ?? SPEEDS[0].seconds);
const dragging = ref(false);

/** 时刻所在北京时间自然日的 00:00:00（Unix 秒）。 */
function bjDayStartOf(t) {
  const n = Number(t);
  if (!Number.isFinite(n)) return 0;
  return Math.floor((n + 8 * 3600) / DAY_SECONDS) * DAY_SECONDS - 8 * 3600;
}

const minSafe = computed(() => bjDayStartOf(props.minTime));
const maxSafe = computed(() => bjDayStartOf(props.maxTime));
const totalDays = computed(() => Math.max(1, Math.round((maxSafe.value - minSafe.value) / DAY_SECONDS) + 1));

/** 把任意时刻对齐到北京时间自然日结束时刻；早于第一天的事件时间归入第一天。 */
function normalizeToDayEnd(t) {
  const dayStart = bjDayStartOf(t);
  const clamped = Math.min(Math.max(dayStart, minSafe.value), maxSafe.value);
  return clamped + DAY_SECONDS - 1;
}

/** 外部截止时刻所在的自然日开始时刻（裁剪到回放范围内）。 */
const syncedStart = computed(() => {
  const c = Number(props.cutoffTime);
  if (!Number.isFinite(c)) return minSafe.value;
  return Math.min(Math.max(bjDayStartOf(c), minSafe.value), maxSafe.value);
});

// 组件内部游标：播放时由 advanceOneDay 推进；props.cutoffTime 变化时同步。
const currentStart = ref(syncedStart.value);
// 最近一次由本组件发出的 cutoff（用于识别“这是播放/拖动自身引起的 props 变化”）。
let lastEmitted = null;
// 播放会话：从开始播放到暂停/终点为一“段”，该段内的播放帧不产生撤销项。
let sessionActive = false;

watch(
  () => props.cutoffTime,
  (c) => {
    const external = c !== lastEmitted;
    lastEmitted = null;
    const frameStart = currentStart.value; // 播放帧推进前组件自己的游标
    currentStart.value = syncedStart.value;
    if (external) {
      // 外部改变了时间（拖动、撤销、重置、分析范围改变等）→ 按契约暂停播放；
      // 即使 A 侧此刻是播放帧的瞬时 playing=false，也要结束会话、停止计时器。
      finishSession();
      if (props.playing) emit('set-playing', false);
    } else if (sessionActive && syncedStart.value !== frameStart) {
      // 播放帧自身引起的 props 变化：同步游标时不要先跳到旧的 props 位置，保持帧推进后的游标。
      currentStart.value = frameStart;
    }
  },
);
watch(
  () => [props.minTime, props.maxTime],
  () => {
    currentStart.value = syncedStart.value;
  },
);

const cutoffDay = computed(() => bjDateOf(currentStart.value));
const minDate = computed(() => bjDateOf(minSafe.value));
const maxDate = computed(() => bjDateOf(maxSafe.value));
const currentIndex = computed(() => Math.round((currentStart.value - minSafe.value) / DAY_SECONDS) + 1);
const atEnd = computed(() => currentIndex.value >= totalDays.value);
const atStart = computed(() => currentIndex.value <= 1);

function requestCutoff(t) {
  const value = normalizeToDayEnd(Number(t));
  if (!Number.isFinite(value)) return;
  lastEmitted = value;
  emit('set-cutoff', value);
}

function sliderInput(event) {
  const n = Math.max(1, Math.min(totalDays.value, Number(event.target.value) || 1));
  // 一次拖动 = 一次用户操作：随后的播放帧不补写撤销项（拖动结束由 App 调用 endTransient）。
  finishSession();
  emit('set-playing', false);
  currentStart.value = minSafe.value + (n - 1) * DAY_SECONDS;
  requestCutoff(currentStart.value + DAY_SECONDS - 1);
}

function step(delta) {
  const next = Math.min(totalDays.value, Math.max(1, currentIndex.value + delta));
  finishSession();
  currentStart.value = minSafe.value + (next - 1) * DAY_SECONDS;
  requestCutoff(currentStart.value + DAY_SECONDS - 1);
  emit('set-playing', false);
}

function onPointerDown() {
  dragging.value = true;
  finishSession();
  emit('set-playing', false);
}
function onPointerUp() {
  dragging.value = false;
}

// ---- 播放循环：只推进时间，不产生撤销记录；终点自动停止 ----
let timer = null;
function stopTimer() {
  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
}
function startTimer() {
  stopTimer();
  // 用“下一帧时间”递归 setTimeout，每帧都取最新的速度值。
  const tick = () => {
    timer = null;
    if (!props.playing) return;
    advanceOneDay();
    // 注意：播放帧推进后 state.playing 会被置 false（setCutoff 暂停），随后时间轴自己
    // 会在下一拍把 playing 置回 true（恢复播放）；因此这里只看是否还有下一日，不看 props.playing。
    if (currentStart.value < maxSafe.value) {
      timer = setTimeout(tick, speed.value * 1000);
    }
  };
  timer = setTimeout(tick, speed.value * 1000);
}
function advanceOneDay() {
  if (currentStart.value >= maxSafe.value) {
    finishSession();
    emit('set-playing', false);
    return;
  }
  currentStart.value = Math.min(maxSafe.value, currentStart.value + DAY_SECONDS);
  requestCutoff(currentStart.value + DAY_SECONDS - 1);
  if (currentStart.value >= maxSafe.value) {
    // 到达终点：结束播放会话，停止计时并请求暂停。
    finishSession();
    emit('set-playing', false);
  }
}
watch(
  () => props.playing,
  (on) => {
    if (on) {
      // 已有一段播放会话在进行（播放帧把 playing 置 false 后 A 又把它置回 true）：
      // 不重置游标，也不重建计时器。
      if (sessionActive) return;
      sessionActive = true;
      currentStart.value = syncedStart.value;
      if (currentStart.value >= maxSafe.value) {
        sessionActive = false;
        stopTimer();
        emit('set-playing', false);
        return;
      }
      startTimer();
    }
    // playing=false：播放帧发出的瞬时值（下一拍 A 会按恢复播放置回 true）或真实暂停；
    // 真实暂停由暂停按钮、终点、外来时间变化、范围变化等显式调用 finishSession() 处理。
  },
  { immediate: true },
);

/** 结束一段播放会话（暂停、到达终点、被外部打断）。 */
function finishSession() {
  sessionActive = false;
  stopTimer();
}
watch(speed, () => {
  if (props.playing) startTimer();
});
onBeforeUnmount(() => {
  sessionActive = false;
  stopTimer();
});

// 供 App 判断本次 set-cutoff 是否属于播放会话（播放帧不补写撤销项）。
defineExpose({ isSessionActive: () => sessionActive });

function playOrPause() {
  if (props.playing) {
    finishSession();
    emit('set-playing', false);
    return;
  }
  if (currentStart.value >= maxSafe.value) {
    // 已在终点（全周期末时刻）：先把截止时刻对齐到第一天结束，再开始播放（回到开始并播放）。
    currentStart.value = minSafe.value;
    requestCutoff(minSafe.value + DAY_SECONDS - 1);
  }
  emit('set-playing', true);
}
function toStart() {
  finishSession();
  emit('set-playing', false);
  currentStart.value = minSafe.value;
  requestCutoff(minSafe.value + DAY_SECONDS - 1);
}
function toEnd() {
  finishSession();
  emit('set-playing', false);
  currentStart.value = maxSafe.value;
  requestCutoff(maxSafe.value + DAY_SECONDS - 1);
}
</script>

<template>
  <section class="timeline" aria-label="时间轴与回放">
    <div class="timeline__controls">
      <button type="button" @click="toStart" :disabled="atStart">回到开始</button>
      <button type="button" :disabled="atEnd && !playing" @click="playOrPause">
        {{ playing ? '暂停' : '播放' }}
      </button>
      <button type="button" @click="toEnd" :disabled="atEnd">跳到终点</button>
      <button type="button" @click="step(-1)" :disabled="atStart">上一天</button>
      <button type="button" @click="step(1)" :disabled="atEnd">下一天</button>
      <label class="timeline__speed">
        速度
        <select v-model.number="speedIndex" :disabled="playing">
          <option v-for="(s, i) in SPEEDS" :key="s.seconds" :value="i">{{ s.label }}</option>
        </select>
      </label>
    </div>
    <div class="timeline__track">
      <span>{{ minDate }}</span>
      <input
        type="range"
        :min="1"
        :max="totalDays"
        :value="currentIndex"
        step="1"
        :aria-label="'回放日期（北京时间自然日）'"
        @pointerdown="onPointerDown"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @input="sliderInput"
      />
      <span>{{ maxDate }}</span>
    </div>
    <p class="timeline__readout">
      当前回放日（北京时间）：<strong>{{ cutoffDay }}</strong>
      <span class="timeline__sep">·</span>
      截至日结束 23:59:59 的累计结果
      <span class="timeline__sep">·</span>
      {{ cutoffDay }} 共 {{ dayCount ?? '—' }} 条提交
      <span v-if="atEnd" class="timeline__tag">已到终点</span>
      <span v-if="playing" class="timeline__tag timeline__tag--play">播放中</span>
    </p>
    <p class="timeline__note">
      按北京时间自然日回放：每一日展示截至该日结束（含边界）的累计结果；无事件日期仍可播放，表示当日无新增提交，不代表没有学习。
      拖动时间会自动暂停播放，并清除未来日期的提交记录。
    </p>
  </section>
</template>

<style scoped>
.timeline { background: #fff; border-radius: 10px; padding: 14px 20px; margin: 0 28px 18px; }
.timeline__controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.timeline__speed { margin-left: auto; font-size: 12px; display: flex; gap: 6px; align-items: center; }
.timeline__speed select { padding: 6px 8px; }
.timeline__track { display: flex; gap: 10px; align-items: center; margin-top: 10px; font-size: 12px; font-variant-numeric: tabular-nums; }
.timeline__track input[type='range'] { flex: 1; padding: 0; accent-color: #168a88; }
.timeline__readout { margin: 8px 0 4px; font-size: 13px; }
.timeline__sep { margin: 0 6px; color: #b6c3cf; }
.timeline__tag { margin-left: 8px; padding: 1px 6px; border-radius: 4px; font-size: 11px; background: #e2e8f0; color: #475569; }
.timeline__tag--play { background: #c7f0ee; color: #0f5f5d; }
.timeline__note { margin: 4px 0 0; font-size: 11px; color: #677b8f; }
</style>
