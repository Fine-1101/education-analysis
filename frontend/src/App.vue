<script setup>
import {ref,computed,onMounted} from 'vue';
import {createWorkbench} from './state';
const students=ref([]), model=ref(null), query=ref(''), name=ref(''), left=ref(''),right=ref(''), error=ref('');
const start=ref(null), box=ref(null);
onMounted(async()=>{try {const r=await fetch('/data/a_students.json');if(!r.ok)throw Error('请先运行 scripts/export_a_web.py');students.value=(await r.json()).students;model.value=createWorkbench(students.value);}catch(e){error.value=e.message;}});
const classes=computed(()=>[...new Set(students.value.map(s=>s.class_name))].sort((a,b)=>Number(a.slice(5))-Number(b.slice(5))));
const base=computed(()=>students.value.filter(s=>model.value.state.classSelection==='all'||s.class_name===model.value.state.classSelection));
const filtered=computed(()=>base.value.filter(s=>s.student_ID.includes(query.value)));
const selected=computed(()=>model.value?.scopeStudents||[]);
const maxX=computed(()=>Math.max(1,...base.value.map(s=>s.submission_count)));
const x=s=>35+s.submission_count/maxX.value*700, y=s=>285-s.mean_score_rate*250;
function pos(e){const rect=e.currentTarget.getBoundingClientRect();return {x:(e.clientX-rect.left)*770/rect.width,y:(e.clientY-rect.top)*320/rect.height};}
function down(e){e.currentTarget.setPointerCapture(e.pointerId);start.value=pos(e);box.value=null;}
function move(e){if(!start.value)return;const p=pos(e);box.value={x:Math.min(p.x,start.value.x),y:Math.min(p.y,start.value.y),w:Math.abs(p.x-start.value.x),h:Math.abs(p.y-start.value.y)};}
function up(){if(box.value&&box.value.w>3&&box.value.h>3){const b=box.value;model.value.change({selectedStudentIds:base.value.filter(s=>s.mean_score_rate!==null&&x(s)>=b.x&&x(s)<=b.x+b.w&&y(s)>=b.y&&y(s)<=b.y+b.h).map(s=>s.student_ID)});}start.value=null;box.value=null;}
function stats(ids){const list=ids?students.value.filter(s=>ids.includes(s.student_ID)):selected.value;const scored=list.filter(s=>s.mean_score_rate!==null);return {n:list.length,sub:list.reduce((n,s)=>n+s.submission_count,0),rate:scored.length?scored.reduce((n,s)=>n+s.mean_score_rate,0)/scored.length:null};}
const summary=computed(()=>stats());
const a=computed(()=>model.value?.cohorts.find(c=>c.id===left.value));const b=computed(()=>model.value?.cohorts.find(c=>c.id===right.value));
const overlap=computed(()=>a.value&&b.value?a.value.studentIds.filter(id=>b.value.studentIds.includes(id)).length:0);
const person=computed(()=>students.value.find(s=>s.student_ID===model.value?.state.detailTarget?.id));
const percent=v=>v===null?'无数据':(v*100).toFixed(2)+'%';
function save(){if(name.value.trim()){model.value.save(name.value.trim());name.value='';}}
</script>
<template>
<div v-if="!model" class="loading">{{error||'正在加载学生数据…'}}</div>
<div v-else>
 <header><div><small>LEARNING EXPLORER / A MODULE</small><h1>学迹 · 学习探索工作台</h1></div><div class="tools"><select :value="model.state.classSelection" @change="model.setClass($event.target.value)"><option value="all">全部班级</option><option v-for="c in classes" :key="c">{{c}}</option></select><button :disabled="!model.history.length" @click="model.undo">撤销</button><button @click="model.reset">重置</button></div></header>
 <p class="notice">当前使用真实数据的全周期基准。历史时间回放、知识地图和题目轨迹等待 B/C/D 接入，当前不提供虚假的历史结果。</p>
 <section class="metrics"><article><small>选中学生</small><strong>{{summary.n}}</strong></article><article><small>提交次数</small><strong>{{summary.sub.toLocaleString()}}</strong></article><article><small>学生等权得分率</small><strong>{{percent(summary.rate)}}</strong></article><article><small>统计范围</small><strong>全周期</strong></article></section>
 <main><aside><h2>学生与群体</h2><input v-model="query" placeholder="搜索完整或部分匿名编号"><button @click="model.change({selectedStudentIds:null})">清除框选</button><p>{{filtered.length}} 名学生 · 点击查看详情</p><div class="list"><button v-for="s in filtered" :key="s.student_ID" @click="model.change({detailTarget:{type:'student',id:s.student_ID}})">{{s.student_ID}}<small>{{s.class_name}} · {{percent(s.mean_score_rate)}}</small></button></div><h3>固定当前群体</h3><input v-model="name" placeholder="群体名称" @keyup.enter="save"><button :disabled="!name.trim()" @click="save">保存 {{summary.n}} 人</button><div v-for="c in model.cohorts" :key="c.id" class="cohort"><span>{{c.name}} · {{c.studentIds.length}}人</span><button @click="model.cohorts.splice(model.cohorts.indexOf(c),1);if(left===c.id)left='';if(right===c.id)right=''">删除</button></div><small>群体保存于当前会话；重置保留，刷新清空。</small></aside>
 <section class="canvas"><h2>从学生群体开始探索</h2><p>在散点区域按住并拖动框选学生。横轴为提交次数，纵轴为最终平均得分率。</p><svg viewBox="0 0 770 320" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="start=null;box=null"><path d="M35 30V285H735" fill="none" stroke="#8fa2b4"/><text x="4" y="40">100%</text><text x="8" y="285">0%</text><text x="35" y="310">0</text><text x="690" y="310">{{maxX}}次</text><circle v-for="s in base.filter(s=>s.mean_score_rate!==null)" :key="s.student_ID" :cx="x(s)" :cy="y(s)" r="3.5" :fill="model.state.selectedStudentIds===null||model.state.selectedStudentIds.includes(s.student_ID)?'#168a88':'#d7e0e8'" opacity=".65"><title>{{s.student_ID}} · {{s.submission_count}}次 · {{percent(s.mean_score_rate)}}</title></circle><rect v-if="box" :x="box.x" :y="box.y" :width="box.w" :height="box.h" fill="#168a8830" stroke="#168a88"/></svg><p>无得分学生不绘制为零分，可在左侧搜索选择。空框选表示0人，不自动回退全部。</p><section class="slot"><h3>知识地图接入区 · D</h3><p>将接收当前学生ID集合、题目范围和截止时刻，节点选择通过共享状态联动。</p></section><h2>固定群体对比</h2><div class="tools"><select v-model="left"><option value="">选择群体 A</option><option v-for="c in model.cohorts" :value="c.id" :key="c.id">{{c.name}}</option></select><select v-model="right"><option value="">选择群体 B</option><option v-for="c in model.cohorts" :value="c.id" :key="c.id">{{c.name}}</option></select></div><template v-if="a&&b"><table><thead><tr><th>指标</th><th>{{a.name}}</th><th>{{b.name}}</th></tr></thead><tbody><tr><td>人数</td><td>{{stats(a.studentIds).n}}</td><td>{{stats(b.studentIds).n}}</td></tr><tr><td>平均得分率</td><td>{{percent(stats(a.studentIds).rate)}}</td><td>{{percent(stats(b.studentIds).rate)}}</td></tr></tbody></table><p>重叠 {{overlap}} 人 · 同一全周期口径，未控制题目覆盖差异。</p></template></section>
 <aside><h2>当前详情</h2><template v-if="person"><h3>{{person.class_name}}</h3><p class="id">{{person.student_ID}}</p><p>年龄：{{person.age}}岁</p><p>提交：{{person.submission_count}}次</p><p>作答题量：{{person.attempted_questions}}</p><p>最终得分率：{{percent(person.mean_score_rate)}}</p><button @click="model.change({selectedStudentIds:[person.student_ID]})">仅分析此学生</button></template><p v-else>点击左侧学生查看详情。</p><section class="slot">C：题目详情接入区<br>B：学生单题轨迹接入区</section></aside></main>
 <footer>分析路径：{{model.state.classSelection==='all'?'全部班级':model.state.classSelection}} → {{model.state.selectedStudentIds===null?'未框选':summary.n+'名选中学生'}} → 全周期终点 <span>时间轴等待 B 接入</span></footer>
</div>
</template>
