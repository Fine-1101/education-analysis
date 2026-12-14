import { reactive, computed, watch } from 'vue';
import { DAY_SECONDS } from './data/eventIndex.js';

/** 把任意数值时刻对齐到北京时间自然日的最后一秒（当日 23:59:59）。 */
function alignToBjDayEnd(t) {
  const n = Number(t);
  return Math.floor((n + 8 * 3600) / DAY_SECONDS) * DAY_SECONDS - 8 * 3600 + DAY_SECONDS - 1;
}

/**
 * 工作台共享状态（A 维护）。
 * 新增（B 接入）：
 * - initial.cutoffTime 为全周期终点（事件最大时间戳），metricsRange 记录全周期终点，cutoffTime===metricsRange 表示全周期；
 * - setCutoff(t, {transient}) 执行时间拖动/播放推进；transient=true 时不写撤销记录（播放帧不产生撤销项），
 *   拖动结束时由调用方调用 endTransient() 补写一条撤销记录；
 * - playing 只由 setPlaying 改变；任何其他 change() 都会暂停播放；
 * - undo() 恢复上一用户操作及截止时刻并暂停播放，同时丢弃未提交的瞬时拖动记录。
 */
export function createWorkbench(students, options = {}) {
  const metricsRange = options.metricsRange ?? null;
  const initial = {classSelection:'all', selectedStudentIds:null, focusedKnowledgeId:null,
    focusedQuestionId:null, cutoffTime:metricsRange, metric:'mean_score_rate', detailTarget:null, playing:false,
    selectedEventId:null, trajectoryTarget:null};
  const state = reactive({...initial});
  const history = reactive([]);
  const cohorts = reactive([]);
  const clone = value => JSON.parse(JSON.stringify(value));
  let beforeTransient = null;

  function change(patch) {
    endTransient();
    history.push(clone(state));
    Object.assign(state,patch,{playing:false});
  }
  function endTransient() {
    // 一次拖动（或一段连续播放）只在结束时产生一个撤销项。
    if (beforeTransient) { history.push(beforeTransient); beforeTransient = null; }
  }
  function setCutoff(value, transient = false) {
    let next = alignToBjDayEnd(value);
    if (metricsRange !== null && next > metricsRange) next = metricsRange;
    if (next === state.cutoffTime) return false;
    if (transient) {
      // 播放帧或一次拖动中的帧：不新增撤销项，也不打断正在进行的播放（播放控制由时间轴负责）。
      if (!beforeTransient) beforeTransient = clone(state);
    } else {
      endTransient();
      history.push(clone(state));
    }
    state.cutoffTime = next;
    if (!transient) state.playing = false;
    return true;
  }
  /** 选中的事件不在给定事件集合中时取消选中（截止时刻变化后未来事件已从结果中排除）。 */
  function clearEventSelectionIfAbsent(visibleIds) {
    if (state.selectedEventId && !visibleIds.includes(state.selectedEventId)) {
      state.selectedEventId = null;
    }
  }
  function setPlaying(flag) {
    if (flag) {
      // 已在终点（全周期末时刻）时不能开始播放；时间轴组件会在播放开始时先把截止时刻退到第一天。
      if (!(state.cutoffTime < metricsRange)) return;
      if (!beforeTransient) beforeTransient = clone(state);
      state.playing = true;
    } else {
      state.playing = false;
      endTransient();
    }
  }
  function undo() {
    if (beforeTransient) {
      // 拖动中仍有一次未提交的瞬时变化：撤销回到拖动前状态，不弹出更早的历史。
      Object.assign(state, beforeTransient, {playing: false});
      beforeTransient = null;
      return;
    }
    state.playing = false;
    if(history.length) Object.assign(state,history.pop(),{playing:false});
  }
  function reset() { beforeTransient = null; change(clone(initial)); }
  function setClass(value) { change({classSelection:value,selectedStudentIds:null,detailTarget:null,selectedEventId:null}); }
  const scopeStudents = computed(()=>students.filter(s => (state.classSelection==='all'||s.class_name===state.classSelection)
    && (state.selectedStudentIds===null||state.selectedStudentIds.includes(s.student_ID))));
  function save(name) { cohorts.push({id:crypto.randomUUID(),name,studentIds:scopeStudents.value.map(s=>s.student_ID),classSelection:state.classSelection}); }
  // 播放过程中如果用户改变学生范围/班级等，按全局契约暂停播放。
  // flush:'sync' 使暂停在状态改变的同一次更新内生效（时间轴据此结束播放会话）。
  watch(() => [state.classSelection, state.selectedStudentIds, state.focusedKnowledgeId, state.focusedQuestionId], () => {
    if (state.playing) setPlaying(false);
  }, {deep: true, flush: 'sync'});
  return {state,history,cohorts,change,undo,reset,setClass,scopeStudents,save,setCutoff,setPlaying,endTransient,clearEventSelectionIfAbsent,metricsRange};
}
