<script setup>
import {ref,computed,reactive,onMounted,watch} from 'vue';
import {createWorkbench} from './state';
import {createEventIndex, formatBjTime, bjDateOf} from './data/eventIndex.js';
import Timeline from './components/timeline/Timeline.vue';
import SubmissionTrajectory from './components/trajectory/SubmissionTrajectory.vue';
const students=ref([]), model=ref(null), query=ref(''), name=ref(''), left=ref(''),right=ref(''), error=ref('');
const start=ref(null), box=ref(null);
// B 模块：事件索引与日索引（只读查询接口由 data/eventIndex.js 提供）。
const index=ref(null), daily=ref(null);
const trajectoryPick=reactive({student_ID:'', title_ID:''});
const allTitles=ref([]);
const timelineRef=ref(null);

onMounted(async()=>{
  try {
    const r=await fetch('/data/a_students.json');if(!r.ok)throw Error('请先运行 scripts/build_web_data.py');
    students.value=(await r.json()).students;
    const [evRes, dailyRes]=await Promise.all([fetch('/data/events.json'),fetch('/data/events_daily.json')]);
    if(!evRes.ok||!dailyRes.ok)throw Error('缺少 B 事件数据：请先运行 python scripts/build_web_data.py');
    const rawEvents=await evRes.json();
    const evList=Array.isArray(rawEvents)?rawEvents:rawEvents.events;
    index.value=createEventIndex(evList);
    daily.value=await dailyRes.json();
    allTitles.value=[...new Set(evList.map(e=>e.title_ID))].sort();
    model.value=createWorkbench(students.value,{metricsRange:daily.value.max_event_time});
  } catch(e){error.value=e.message;}
});
const classes=computed(()=>[...new Set(students.value.map(s=>s.class_name))].sort((a,b)=>Number(a.slice(5))-Number(b.slice(5))));
const base=computed(()=>students.value.filter(s=>model.value.state.classSelection==='all'||s.class_name===model.value.state.classSelection));
const filtered=computed(()=>base.value.filter(s=>s.student_ID.includes(query.value)));
const selected=computed(()=>model.value?.scopeStudents||[]);
// 当前截止时刻：数值为某北京时间自然日结束时刻；全周期时等于事件最大时间戳。
const cutoffTime=computed(()=>model.value?.state.cutoffTime??daily.value?.max_event_time??0);
const fullEnd=computed(()=>daily.value?.max_event_time??0);
// Scope：学生集合由 A 的班级+框选决定；未聚焦知识点时题集为全部 38 题。[] 表示空，不回退全部。
const scope=computed(()=>({studentIds:selected.value.map(s=>s.student_ID),titleIds:allTitles.value,cutoffTime:cutoffTime.value}));
const cutoffEvents=computed(()=>index.value?index.value.getEvents(scope.value):[]);
const statsByStudent=computed(()=>{
  const map=new Map();
  for(const e of cutoffEvents.value){
    const cur=map.get(e.student_ID)||{submission_count:0,attempted:new Set()};
    cur.submission_count+=1;cur.attempted.add(e.title_ID);map.set(e.student_ID,cur);
  }
  return map;
});
// 当前范围：已框选时用框选学生集体，否则用班级学生（未框选表示该班级全部学生）。
const activeIds=computed(()=>{
  const s=selected.value.map(x=>x.student_ID);
  return s.length?s:base.value.map(x=>x.student_ID);
});
const stats=computed(()=>{
  let sub=0;
  for(const id of activeIds.value) sub+=(statsByStudent.value.get(id)?.submission_count)||0;
  return {n:activeIds.value.length,sub};
});
const cutoffDay=computed(()=>Number.isFinite(cutoffTime.value)?bjDateOf(cutoffTime.value):'—');
const dayCount=computed(()=>{
  if(!daily.value)return 0;
  return daily.value.days.find(x=>x.date===cutoffDay.value)?.event_count||0;
});
function onSetCutoff(t){
  const before = model.value.state.cutoffTime;
  const wasPlaying = model.value.state.playing;
  const tl = timelineRef.value;
  const inSession = !!tl && tl.isSessionActive() && wasPlaying && t > before;
  model.value.setCutoff(t,true);
  // 播放帧（正在播放且时间前进）不暂停；用户拖动或时间倒退时暂停播放（PLAN2 §4 数据规则）。
  if(wasPlaying && !(t > before)) model.value.setPlaying(false);
  // 拖动过程中的帧、或播放会话结束后的帧：补写撤销项，使一次拖动/一段播放只对应一个撤销项。
  if(!inSession){
    model.value.endTransient();
  }
}
function onSetPlaying(flag){
  if(!flag){ model.value.setPlaying(false); return; }
  if(model.value.state.cutoffTime>=fullEnd.value){ model.value.setPlaying(false); return; }
  model.value.setPlaying(true);
}
// 轨迹：studentId 与 titleId 均非空时才挂载（来自 C 的 open-trajectory 或下方选择器）。
const trajectoryTarget=computed(()=>model.value?.state.trajectoryTarget);
const trajectoryEvents=computed(()=>{
  const t=trajectoryTarget.value;
  if(!t||!t.student_ID||!t.title_ID||!index.value)return [];
  return index.value.getTrajectory(t.student_ID,t.title_ID,cutoffTime.value);
});
function onSelectEvent(id){
  // select-event 只展示该事件字段，不改变整个工作台时间；也不应让“撤销”撤销事件选择之类的视图操作。
  model.value.state.selectedEventId=id;
}
// 截止时刻或轨迹变化后，选中的事件已不在当前可见轨迹中 → 取消选中（未来记录不再保留选中）。
watch(()=>trajectoryEvents.value.map(e=>e.event_id).join('|'),()=>{
  const id=model.value?.state.selectedEventId;
  if(id && !trajectoryEvents.value.some(e=>e.event_id===id)) model.value.state.selectedEventId=null;
});
// 以下为原有 A 模块交互（框选、群体、对比等）。
const maxX=computed(()=>Math.max(1,...base.value.map(s=>s.submission_count)));
const x=s=>35+s.submission_count/maxX.value*700, y=s=>285-s.mean_score_rate*250;
function pos(e){const rect=e.currentTarget.getBoundingClientRect();return {x:(e.clientX-rect.left)*770/rect.width,y:(e.clientY-rect.top)*320/rect.height};}
function down(e){e.currentTarget.setPointerCapture(e.pointerId);start.value=pos(e);box.value=null;}
function move(e){if(!start.value)return;const p=pos(e);box.value={x:Math.min(p.x,start.value.x),y:Math.min(p.y,start.value.y),w:Math.abs(p.x-start.value.x),h:Math.abs(p.y-start.value.y)};}
function up(){if(box.value&&box.value.w>3&&box.value.h>3){const b=box.value;model.value.change({selectedStudentIds:base.value.filter(s=>s.mean_score_rate!==null&&x(s)>=b.x&&x(s)<=b.x+b.w&&y(s)>=b.y&&y(s)<=b.y+b.h).map(s=>s.student_ID)});}start.value=null;box.value=null;}
function statsOf(ids){const list=ids?students.value.filter(s=>ids.includes(s.student_ID)):selected.value;const scored=list.filter(s=>s.mean_score_rate!==null);return {n:list.length,sub:list.reduce((n,s)=>n+s.submission_count,0),rate:scored.length?scored.reduce((n,s)=>n+s.mean_score_rate,0)/scored.length:null};}
const a=computed(()=>model.value?.cohorts.find(c=>c.id===left.value));const b=computed(()=>model.value?.cohorts.find(c=>c.id===right.value));
const overlap=computed(()=>a.value&&b.value?a.value.studentIds.filter(id=>b.value.studentIds.includes(id)).length:0);
const person=computed(()=>students.value.find(s=>s.student_ID===model.value?.state.detailTarget?.id));
const percent=v=>v===null||v===undefined?'无数据':(v*100).toFixed(2)+'%';
function save(){if(name.value.trim()){model.value.save(name.value.trim());name.value='';}}
function openTrajectory(){if(trajectoryPick.student_ID&&trajectoryPick.title_ID)model.value.change({trajectoryTarget:{student_ID:trajectoryPick.student_ID,title_ID:trajectoryPick.title_ID}});}
// 播放中改变分析范围（班级、框选学生、知识点/题目聚焦）时暂停播放（PLAN2 §4 数据规则）。
watch(()=>[model.value?.state.classSelection,model.value?.state.selectedStudentIds,model.value?.state.focusedKnowledgeId,model.value?.state.focusedQuestionId],()=>{
  if(model.value?.state.playing) model.value.setPlaying(false);
},{deep:true});
</script>
<template>
<div v-if="!model" class="loading">{{error||'正在加载学生数据与事件…'}}</div>
<div v-else>
 <header class="app-header"><div><small>LEARNING EXPLORER / A MODULE + B MODULE</small><h1>学迹 · 学习探索工作台</h1></div><div class="tools"><select :value="model.state.classSelection" @change="model.setClass($event.target.value)"><option value="all">全部班级</option><option v-for="c in classes" :key="c">{{c}}</option></select><button :disabled="!model.history.length" @click="model.undo">撤销</button><button @click="model.reset">重置</button></div></header>
 <p class="notice">当前范围：{{cutoffTime<fullEnd?'截至 '+formatBjTime(cutoffTime)+'（北京时间）':'全周期终点 '+formatBjTime(cutoffTime)}}；{{model.state.playing?'回放播放中':'未播放'}}。知识地图与题目详情接入等待 C/D 提供数据。</p>
 <p v-if="model.state.playing" class="notice">播放中：更改班级或框选范围会自动暂停回放。</p>
 <section class="metrics"><article><small>分析学生</small><strong>{{stats.n}}</strong></article><article><small>截至当前时刻的提交次数</small><strong>{{stats.sub.toLocaleString()}}</strong></article><article><small>当前截止日</small><strong>{{cutoffDay}}</strong></article><article><small>当日提交</small><strong>{{dayCount}}</strong></article></section>
 <Timeline
   ref="timelineRef"
   :min-time="daily.min_event_time" :max-time="daily.max_event_time"
   :cutoff-time="cutoffTime" :playing="model.state.playing" :day-count="dayCount"
   @set-cutoff="onSetCutoff" @set-playing="onSetPlaying" />
 <main><aside><h2>学生与群体</h2><input v-model="query" placeholder="搜索完整或部分匿名编号"><button @click="model.change({selectedStudentIds:null})">清除框选</button><p>{{filtered.length}} 名学生 · 点击查看详情</p><div class="list"><button v-for="s in filtered" :key="s.student_ID" @click="model.change({detailTarget:{type:'student',id:s.student_ID}})">{{s.student_ID}}<small>{{s.class_name}} · {{percent(s.mean_score_rate)}}</small></button></div><h3>固定当前群体</h3><input v-model="name" placeholder="群体名称" @keyup.enter="save"><button :disabled="!name.trim()" @click="save">保存 {{stats.n}} 人</button><div v-for="c in model.cohorts" :key="c.id" class="cohort"><span>{{c.name}} · {{c.studentIds.length}}人</span><button @click="model.cohorts.splice(model.cohorts.indexOf(c),1);if(left===c.id)left='';if(right===c.id)right=''">删除</button></div><small>群体保存于当前会话；重置保留，刷新清空。</small></aside>
 <section class="canvas"><h2>从学生群体开始探索</h2><p>在散点区域按住并拖动框选学生。横轴为提交次数，纵轴为最终平均得分率。</p><svg viewBox="0 0 770 320" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="start=null;box=null"><path d="M35 30V285H735" fill="none" stroke="#8fa2b4"/><text x="4" y="40">100%</text><text x="8" y="285">0%</text><text x="35" y="310">0</text><text x="690" y="310">{{maxX}}次</text><circle v-for="s in base.filter(s=>s.mean_score_rate!==null)" :key="s.student_ID" :cx="x(s)" :cy="y(s)" r="3.5" :fill="model.state.selectedStudentIds===null||model.state.selectedStudentIds.includes(s.student_ID)?'#168a88':'#d7e0e8'" opacity=".65"><title>{{s.student_ID}} · {{s.submission_count}}次 · {{percent(s.mean_score_rate)}}</title></circle><rect v-if="box" :x="box.x" :y="box.y" :width="box.w" :height="box.h" fill="#168a8830" stroke="#168a88"/></svg><p>无得分学生不绘制为零分，可在左侧搜索选择。空框选表示0人，不自动回退全部。</p><section class="slot"><h3>知识地图接入区 · D</h3><p>将接收当前学生ID集合、题目范围和截止时刻，节点选择通过共享状态联动。</p></section><h2>固定群体对比</h2><div class="tools"><select v-model="left"><option value="">选择群体 A</option><option v-for="c in model.cohorts" :value="c.id" :key="c.id">{{c.name}}</option></select><select v-model="right"><option value="">选择群体 B</option><option v-for="c in model.cohorts" :value="c.id" :key="c.id">{{c.name}}</option></select></div><template v-if="a&&b"><table><thead><tr><th>指标</th><th>{{a.name}}</th><th>{{b.name}}</th></tr></thead><tbody><tr><td>人数</td><td>{{statsOf(a.studentIds).n}}</td><td>{{statsOf(b.studentIds).n}}</td></tr><tr><td>平均得分率</td><td>{{percent(statsOf(a.studentIds).rate)}}</td><td>{{percent(statsOf(b.studentIds).rate)}}</td></tr></tbody></table><p>重叠 {{overlap}} 人 · 同一全周期口径，未控制题目覆盖差异。</p></template></section>
 <aside><h2>当前详情</h2><template v-if="person"><h3>{{person.class_name}}</h3><p class="id">{{person.student_ID}}</p><p>年龄：{{person.age}}岁</p><p>提交：{{person.submission_count}}次</p><p>作答题量：{{person.attempted_questions}}</p><p>最终得分率：{{percent(person.mean_score_rate)}}</p><button @click="model.change({selectedStudentIds:[person.student_ID]})">仅分析此学生</button></template><p v-else>点击左侧学生查看详情。</p><section class="slot">C：题目详情接入区（题目详情选择学生后通过 open-trajectory 调用下方轨迹）</section>
   <template v-if="trajectoryTarget&&trajectoryTarget.student_ID&&trajectoryTarget.title_ID">
     <SubmissionTrajectory
       :student-id="trajectoryTarget.student_ID" :title-id="trajectoryTarget.title_ID"
       :cutoff-time="cutoffTime" :events="trajectoryEvents" @select-event="onSelectEvent" />
   </template>
   <p v-else class="notice">B：学生单题轨迹（需在题目详情中选择学生后显示；也可在下方选择学生与题目预览）。</p>
   <div class="trajectory-pick">
     <select v-model="trajectoryPick.student_ID"><option value="">选择学生</option><option v-for="s in students" :key="s.student_ID" :value="s.student_ID">{{s.student_ID}}</option></select>
     <select v-model="trajectoryPick.title_ID"><option value="">选择题目</option><option v-for="t in allTitles" :key="t" :value="t">{{t}}</option></select>
     <button :disabled="!trajectoryPick.student_ID||!trajectoryPick.title_ID" @click="openTrajectory">查看轨迹</button>
   </div>
 </aside></main>
 <footer>分析路径：{{model.state.classSelection==='all'?'全部班级':model.state.classSelection}} → {{model.state.selectedStudentIds===null?'未框选':stats.n+'名选中学生'}} → {{cutoffTime<fullEnd?'截至 '+formatBjTime(cutoffTime):'全周期终点'}} <span>拖动时间轴回放到某一日；播放中改范围会自动暂停</span></footer>
</div>
</template>

<style scoped>
.trajectory-pick { display: grid; gap: 6px; margin-top: 10px; }
.trajectory-pick select { width: 100%; min-width: 0; font-size: 11px; padding: 6px; }
.trajectory-pick button { font-size: 12px; padding: 7px 10px; }
:deep(.trajectory) { background: #f6f9fb; border: 1px solid #e3e9ef; border-radius: 8px; padding: 10px; margin-top: 12px; overflow: hidden; }
:deep(.trajectory__list) { max-height: 220px; }
:deep(.trajectory__head) { display: block; }
:deep(.trajectory__head h3) { color: #142e43; font-size: 16px; margin: 0 0 6px; white-space: nowrap; }
:deep(.trajectory__head p) { margin: 2px 0; font-size: 11px; color: #475569; overflow-wrap: anywhere; }
</style>
