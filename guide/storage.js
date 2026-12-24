function download(name,text) {
  const link = el('a');
  const url = URL.createObjectURL(new Blob([text],{type:name.endsWith('.json') ?
    'application/json' : 'text/markdown;charset=utf-8'}));
  link.href=url;
  link.download=name;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function snapshot() {
  return {version:2,profile:profile.roles.map(r=>r.id),step:sections.find(s=>!s.hidden).id,
    fields:draft(),sampleIndex,roleIndex,historyLog,
    picks:all('#quiz select').map(s=>s.value),judged:!$('useSample').hidden,
    connection:all('#connection input').map(c=>c.checked),
    recovery:$('recovery').selectedIndex,note:value('recoveryNote'),
    session:current && {fields:current.fields,round:current.round,text:current.text,
      index:current.index,records:current.records,stale:current.stale,done:current.done}};
}
$('save').onclick=()=>{
  download('orca-progress.json',JSON.stringify(snapshot(),null,2));
  $('notice').textContent='진행 파일에 요청과 증거가 포함됩니다. 비공개로 보관하세요.';
};
$('load').onclick=()=>$('stateFile').click();
class ProgressError extends Error {}
function requireValid(ok, message='진행 파일의 항목과 저장 형식을 확인하세요.') {
  if (!ok) throw new ProgressError(message);
}
const position = (i,items)=>Number.isInteger(i) && i>=0 && i<items.length;
function checkFields(d) {
  requireValid(fieldIds.every(k=>typeof d[k]==='string') && Object.hasOwn(flow.modes,d.mode)
    && flow.endpoints[d.mode].includes(d.endpoint) && Object.hasOwn(flow.assignment,d.assignment) && flow.scopes.includes(d.scope));
  const available = choices(d.mode,d.scope);
  requireValid(available.length && Array.isArray(d.picked) &&
    d.picked.every((v,i)=>position(v,available) && (!i || v>d.picked[i-1])) &&
    Array.isArray(d.plan?.owners) && d.plan.owners.every(k=>typeof k==='string') &&
    Array.isArray(d.plan.limits) && d.plan.limits.every(l=>[l.key,l.files,l.after].every(k=>typeof k==='string')));
  if (d.linked!==-1) {
    requireValid(position(d.linked,samples) && d.mode==='VERIFY_ONLY' && d.assignment==='AUTO'
      && d.scope===flow.scopes.find(s=>choices(d.mode,s).length)
      && samples[d.linked].text===d.original && conditions(samples[d.linked])===d.criteria);
  }
}
function parseProgress(saved) {
  if (saved?.version===1 || (saved?.version===2 && saved.fields?.mode==='PLAN_ONLY' && saved.fields.endpoint==='FINAL')) {
    // 이전 형식에는 담당별 검사와 선행 조건이 없다. 과거 증거는 열람만 허용한다.
    const old=saved.session;
    requireValid(Array.isArray(saved.historyLog) && saved.fields);
    if (old) {
      requireValid(typeof old.text==='string' && Array.isArray(old.records));
      saved.historyLog.push({id:old.fields.request,round:old.round,
        text:'STALE · 이전 버전 기록\n'+old.text+'\n'+JSON.stringify(old.records,null,2)});
      if (saved.fields.request===old.fields.request) saved.fields.previous=old.round;
    }
    Object.assign(saved.fields,{endpoint:flow.defaults[saved.fields.mode],planReview:'',approval:'',publishHash:'',publishPath:'',
      picked:[],linked:-1,plan:{owners:[],limits:[]}});
    Object.assign(saved,{version:2,session:null,step:'execute',recovery:0,note:'',migrated:true});
  }
  requireValid(saved?.version===2,'저장 버전이 맞지 않습니다. 이 안내서에서 저장한 진행 JSON을 선택하세요.');
  requireValid(JSON.stringify(saved.profile)===JSON.stringify(profile.roles.map(r=>r.id)),
    '역할 구성이 다릅니다. 파일을 저장한 프로필의 안내서에서 여세요.');
  requireValid(sections.some(s=>s.id===saved.step) && position(saved.sampleIndex,samples)
    && position(saved.roleIndex,profile.roles) && position(saved.recovery,$('recovery').options)
    && typeof saved.note==='string' && Array.isArray(saved.connection)
    && saved.connection.length===all('#connection input').length && saved.connection.every(c=>typeof c==='boolean'));
  checkFields(saved.fields);
  const checks = samples[saved.sampleIndex].checks;
  requireValid(Array.isArray(saved.picks) && saved.picks.length===checks.length &&
    saved.picks.every((answer,i)=> (checks[i].answer ? ['','허용','차단'] : ['','PASS','FAIL']).includes(answer)));
  requireValid(Array.isArray(saved.historyLog) && saved.historyLog.every(h=>
    typeof h.text==='string' && new RegExp('^'+data.idPattern+'$').test(h.id)
    && new RegExp('^'+data.roundPattern+'$').test(h.round)));
  const s = saved.session;
  if (s===null) return null;
  requireValid(s && typeof s==='object' && !Array.isArray(s),
    '회차 기록을 읽을 수 없습니다. 진행 저장으로 내려받은 원본 파일을 선택하세요.');
  checkFields(s.fields);
  const fresh = createSession(s.fields);
  requireValid(s.round===nextRound(s.fields.previous),'회차 정보가 맞지 않습니다. 이전에 저장한 진행 파일을 확인하세요.');
  requireValid(fresh.text===s.text,'저장된 요청문과 입력이 다릅니다. 저장 당시의 안내서와 원래 진행 파일을 확인하세요.');
  requireValid(position(s.index,fresh.tasks) && typeof s.stale==='boolean' && typeof s.done==='boolean'
    && Array.isArray(s.records) && s.records.length===fresh.tasks.length);
  const sample = samples[s.fields.linked];
  s.records.forEach((r,i)=>{
    requireValid(['PASS','FAIL','NOT_RUN'].includes(r.verdict));
    requireValid(typeof r.note==='string' && typeof r.confirmed==='boolean' && Array.isArray(r.rows)
      && r.rows.length===fresh.records[i].rows.length && (!r.confirmed || r.rows.length || r.note.trim()));
    r.rows.forEach((row,j)=>requireValid(statuses.includes(row.status) && typeof row.evidence==='string'
      && (!r.confirmed || (row.evidence.trim() && (!sample || row.status!=='PASS' || sample.checks[fresh.tasks[i].ids[j]].status==='PASS')))));
  });
  const restored={...fresh,records:s.records};
  requireValid(!locked(restored,s.index) && s.records.every((r,i)=>!locked(restored,i) ||
    (!r.confirmed && r.rows.every(row=>row.status!=='PASS'))), '선행 검토와 담당 기록이 맞지 않습니다.');
  // 불러온 완료 표시는 그대로 신뢰하지 않고 최종 대조를 다시 요구한다.
  fresh.records=s.records;
  fresh.records.at(-1).confirmed=false;
  if (fresh.records.at(-1).verdict==='PASS') fresh.records.at(-1).verdict='NOT_RUN';
  fresh.index=s.index;
  fresh.round=s.round;
  fresh.stale=s.stale || JSON.stringify(saved.fields)!==JSON.stringify(s.fields);
  return fresh;
}
$('stateFile').onchange=async event=>{
  const file = event.target.files[0];
  event.target.value='';
  if (!file) return;
  try {
    const saved=JSON.parse(await file.text());
    const session=parseProgress(saved);
    if ((current || value('original') || historyLog.length) &&
        !confirm('현재 탭의 진행 내용을 선택한 파일로 바꿀까요?')) return;
    current=session;
    historyLog=saved.historyLog;
    restore(saved.fields);
    $('dirty').hidden=!current?.stale;
    selectRole(saved.roleIndex);
    sample(saved.sampleIndex);
    all('#quiz select').forEach((s,i)=>s.value=saved.picks[i]);
    if (saved.judged) $('judge').click();
    all('#connection input').forEach((c,i)=>c.checked=saved.connection[i]);
    $('connection').onchange();
    $('recovery').selectedIndex=saved.recovery;
    $('recoveryNote').value=saved.note;
    history.pushState(null,'','#'+saved.step);
    navigate();
    $('notice').textContent=saved.migrated ? '이전 버전 기록은 STALE로 보관했습니다. 담당과 승인 범위를 다시 선택하세요.' :
      '진행 파일을 불러왔습니다. 완료 전 증거를 다시 대조하세요.';
  } catch (error) {
    const help = error instanceof ProgressError ? error.message : error instanceof SyntaxError ?
      'JSON을 읽을 수 없습니다. 회차 보고서 대신 진행 저장으로 내려받은 파일을 선택하세요.' :
      '입력 항목과 저장된 판정을 확인하고 원래 진행 파일로 다시 시도하세요.';
    $('notice').textContent='불러오기 실패 · '+help;
  }
};

addEventListener('hashchange',()=>{$('notice').textContent=''; navigate();});
addEventListener('load',()=>requestAnimationFrame(navigate));
selectRole(0);
sample(0);
$('mode').value='VERIFY_ONLY';
resetMode();
$('connection').onchange();
navigate();
