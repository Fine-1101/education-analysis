import {reactive, computed} from 'vue';
export function createWorkbench(students) {
  const initial = {classSelection:'all', selectedStudentIds:null, focusedKnowledgeId:null,
    focusedQuestionId:null, cutoffTime:null, metric:'mean_score_rate', detailTarget:null, playing:false};
  const state = reactive({...initial});
  const history = reactive([]);
  const cohorts = reactive([]);
  const clone = value => JSON.parse(JSON.stringify(value));
  function change(patch) { history.push(clone(state)); Object.assign(state,patch,{playing:false}); }
  function undo() { if(history.length) Object.assign(state,history.pop(),{playing:false}); }
  function reset() { change(clone(initial)); }
  function setClass(value) { change({classSelection:value,selectedStudentIds:null,detailTarget:null}); }
  const scopeStudents = computed(()=>students.filter(s => (state.classSelection==='all'||s.class_name===state.classSelection)
    && (state.selectedStudentIds===null||state.selectedStudentIds.includes(s.student_ID))));
  function save(name) { cohorts.push({id:crypto.randomUUID(),name,studentIds:scopeStudents.value.map(s=>s.student_ID),classSelection:state.classSelection}); }
  return {state,history,cohorts,change,undo,reset,setClass,scopeStudents,save};
}
