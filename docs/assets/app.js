'use strict';
const $ = id => document.getElementById(id);
const all = selector => [...document.querySelectorAll(selector)];
const data = JSON.parse($('data').textContent);
const {flow, profile, sequence, samples} = data;
const sections = all('section');
const links = all('nav a');
const value = id => $(id).value.trim();
const el = (name, text = '') => {
  const element = document.createElement(name);
  element.textContent = text;
  return element;
};
const format = (text, fields) => text.replace(/\{(\w+)\}/g, (_, key) => fields[key]);
const statuses = ['NOT_RUN','PASS','FAIL','STALE'];
let sampleIndex = 0;
let linked = -1;
let current = null;
let historyLog = [];
let roleIndex = 0;

function navigate() {
  const hash = location.hash.slice(1);
  const key = hash === 'orchestration' ? 'connect' : hash === 'example' ? 'pilot' : hash;
  const index = Math.max(0, sections.findIndex(s => s.id === key));
  sections.forEach((section, i) => {
    section.hidden = i !== index;
    links[i].setAttribute('aria-current', i === index ? 'step' : 'false');
  });
  $('meter').value = index + 1;
  $('progress').textContent = (index+1) + ' / ' + sections.length;
  for (const [id,i] of [['prev',index-1],['next',index===7?5:index+1]]) {
    const a = $(id);
    a.hidden = !links[i];
    if (links[i]) {
      a.href = links[i].hash;
      const title = links[i].lastChild.textContent;
      a.textContent = id === 'prev' ? '← ' + title : title + ' →';
    }
  }
  if (key === 'manual') recovery();
  if (key === 'resume') renderSession();
  window.scrollTo(0, 0);
}
function selectRole(i) {
  roleIndex = i;
  all('[data-role]').forEach(b => b.setAttribute('aria-pressed',Number(b.dataset.role)===i));
  all('[data-panel]').forEach(panel => panel.hidden = Number(panel.dataset.panel)!==i);
}
all('[data-open]').forEach(b => b.onclick = () => {
  selectRole(Number(b.dataset.open));
  location.hash = 'setup';
});
all('[data-role]').forEach(b => b.onclick = () => selectRole(Number(b.dataset.role)));
$('own').onclick = () => location.hash = 'execute';
$('print').onclick = () => window.print();
$('connection').onchange = () => {
  const missing = all('#connection input:not(:checked)');
  $('connectionResult').textContent = missing.length ? '미확인 ' + missing.length + '건 · 자동 배정 보류 · 다음 확인 — ' + missing[0].parentElement.textContent.trim()
    : '사용자 점검 완료 · 실제 연결과 실행 승인은 별도로 확인하세요.';
};

for (const button of all('.copy')) {
  button.onclick = async () => {
    const source = button.previousElementSibling;
    try {
      await navigator.clipboard.writeText(source.textContent);
      button.textContent = '복사됨';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(source);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      button.textContent = '직접 복사 (Ctrl+C)';
    }
  };
}
function sample(i) {
  sampleIndex = i;
  const item = samples[i];
  $('sampleTitle').textContent = item.title;
  $('sampleText').textContent = item.source || item.text;
  $('feedback').replaceChildren();
  $('useSample').hidden = true;
  $('samples').replaceChildren(...samples.map((s,n) => {
    const b = el('button',s.title);
    b.setAttribute('aria-pressed',n===i);
    b.onclick = () => sample(n);
    return b;
  }));
  $('quiz').replaceChildren(...item.checks.map(check => {
    const row = el('label',check.name);
    const select = el('select');
    select.add(new Option('판정 선택',''));
    const choices = check.answer ? ['허용','차단'] : ['PASS','FAIL'];
    choices.forEach(key=>select.add(new Option(key,key)));
    row.append(select);
    return row;
  }));
}
$('quiz').onchange = () => {
  $('feedback').replaceChildren();
  $('useSample').hidden = true;
};
$('judge').onclick = () => {
  const picks = all('#quiz select');
  const item = samples[sampleIndex];
  const ok = item.checks.every((c,i) => (c.answer || c.status) === picks[i].value);
  $('feedback').replaceChildren(el('strong',ok ? '판정 일치' : '다시 확인하세요.'));
  item.checks.forEach((c,i) => {
    $('feedback').append(el('p',c.name + ' · ' + ((c.answer || c.status)===picks[i].value ?
      c.status + ' · ' + c.reason : '판정 불일치 · ' + c.reason)));
  });
  $('useSample').hidden = !ok;
};

const form = document.querySelector('form');
const fieldIds = all('form [id]').filter(e=>e.matches('input,select,textarea')).map(e=>e.id);
const options = (key, values) => {
  for (const [id, label] of Object.entries(values)) {
    $(key).add(new Option(id + ' · ' + label, id));
  }
};
options('mode',flow.modes);
options('assignment',flow.assignment);

function choices(mode,scope) {
  const list = profile.roles.filter(role => role.modes.includes(mode) &&
      (mode!=='VERIFY_ONLY' || role.verifyScopes.includes(scope)))
    .flatMap(role => role.targets.map(t => ({
      id: role.id, name:role.name, alias:t.alias, key:role.id+'/'+t.alias,
      text:role.description + ' / ' + t.alias + ' (' + t.path + ')'
    })));
  const workers=list.filter(t=>t.id!==sequence.prepare);
  return workers.length ? workers : list;
}
function resetTargets() {
  $('targets').replaceChildren();
  const auto = value('assignment') === 'AUTO';
  const available=choices(value('mode'),value('scope'));
  available.forEach((target,i) => {
    const label = el('label');
    const check = el('input');
    check.type = 'checkbox';
    check.value = String(i);
    check.checked = auto && (available.length===1 || mentions(target.alias));
    label.append(check,document.createTextNode(target.text));
    $('targets').append(label);
  });
  renderPlan();
}
const chosenEnds = {};
const endHelp = {
  PLAN:'초안만 작성합니다. 담당 검토와 발행을 진행하지 않습니다.',
  REVIEWED:'계획을 별도 대화에서 대조한 뒤 멈춥니다.',
  ISSUED:'계획 검토 후 발행 승인과 요청서만 기록합니다. 담당 작업을 시작하지 않습니다.',
  VERIFIED:'검증 보고서와 증거를 대조합니다. 최종 검토는 진행하지 않습니다.',
  PUBLISHED:'승인된 게시 결과와 실제 경로 대조까지 기록합니다.',
  FINAL:'필수 검사 통과와 사용자 승인 후 별도 세션에서 최종 검토합니다.'
};
function selectEnd() {
  const end=value('endpoint');
  chosenEnds[value('mode')]=end;
  $('endHelp').textContent=endHelp[end];
  $('stop').value=flow.labels[end]+'까지';
}
function resetMode() {
  $('assignment').value = 'AUTO';
  $('scope').replaceChildren();
  const publishing = value('mode') === 'PUBLISH_ONLY';
  for (const scope of flow.scopes) {
    if ((!publishing || scope==='게시본') && choices(value('mode'),scope).length)
      $('scope').add(new Option(scope,scope));
  }
  $('publication').hidden = !publishing;
  const mode=value('mode');
  $('endpoint').replaceChildren(...flow.endpoints[mode].map(k=>new Option(k+' · '+flow.labels[k],k)));
  $('endpoint').value=chosenEnds[mode] || flow.defaults[mode];
  selectEnd();
  $('destination').value = $('approval').value = $('publishPath').value = $('publishHash').value = '';
  resetTargets();
}
function draft() {
  // 인수 조건은 빈 줄을 보존해야 저장 후에도 입력창과 오류의 행 번호가 일치한다.
  const fields = Object.fromEntries(fieldIds.map(id=>[id,id==='criteria' ? $(id).value : value(id)]));
  return {...fields, linked, plan:readPlan(),
    picked:all('#targets input:checked').map(c=>Number(c.value))};
}
function restore(fields) {
  $('mode').value = fields.mode;
  resetMode();
  for (const id of fieldIds) $(id).value = fields[id];
  selectEnd();
  $('stop').value=fields.stop;
  resetTargets();
  all('#targets input').forEach((c,i)=>c.checked=fields.picked.includes(i));
  renderPlan(fields.plan);
  $('planReview').value=fields.planReview;
  linked = fields.linked;
  preview();
}
function conditions(item) {
  return item.checks.map(c=>c.name).join('\n');
}
function invalidField(field, message) {
  throw Object.assign(new Error(message), {field});
}
function compose(d) {
  const {mode,assignment,scope,previous,request:id} = d;
  const matches = (pattern,text) => new RegExp('^(?:'+pattern+')$').test(text);
  if (!matches(data.idPattern,id)) invalidField('request','요청 ID는 READ-003처럼 대문자·숫자와 하이픈으로 입력하세요.');
  if (previous && !matches(data.roundPattern,previous)) invalidField('previous','이전 회차는 RUN-001부터 RUN-999까지입니다.');
  for (const [field,label] of [['original','요청 원문'],['criteria','인수 조건'],['exclude','제외 조건'],['stop','종료점']]) {
    if (!d[field].trim()) invalidField(field,label+' 항목을 입력하세요.');
  }
  if (!Object.hasOwn(flow.modes,mode) || !Object.hasOwn(flow.assignment,assignment)
    || !flow.scopes.includes(scope)) throw Error('지원하지 않는 선택입니다.');
  const available = choices(mode,scope);
  const targets = d.picked.map(i=>available[i]);
  if ((!targets.length && assignment!=='AUTO') || !targets.every(Boolean)) invalidField('assignment','담당과 대상을 선택하세요. 역할과 대상에서 하나 이상 체크하세요.');
  const seen = new Map(), checks = [];
  d.criteria.split('\n').forEach((line,i) => {
    const check = line.trim();
    if (!check) return;
    const key = check.normalize('NFC');
    if (seen.has(key)) invalidField('criteria','인수 조건 '+seen.get(key)+'행과 '+(i+1)+'행이 중복됩니다. 한 항목만 남기세요.');
    seen.set(key,i+1);
    checks.push(check);
  });
  let publish = '게시 금지';
  if (mode === 'PUBLISH_ONLY') {
    if (scope !== '게시본') invalidField('scope','검증 범위에서 게시본을 선택하세요.');
    if (!d.destination) invalidField('destination','게시 승인 기록에 적힌 대상과 게시 ID를 입력하세요.');
    if (!d.approval) invalidField('approval','게시 승인 근거를 입력하세요.');
    publish = d.destination + ' / 근거 ' + d.approval+' / 경로 '+(d.publishPath||'미확정')+' / SHA-256 '+(d.publishHash||'미확정');
  }
  const fields = {
    id, previous:previous || '첫 회차', text:d.original, mode:mode + ' · ' + flow.modes[mode],
    assignment:assignment + ' · ' + flow.assignment[assignment],
    scope:mode==='VERIFY_ONLY' ? scope+' · '+flow.verification_types[scope] : scope,
    targets:targets.map(t=>t.text).join('\n- ') || '미확정 · 직접 영향 대상 선택 필요\n후보 · '+available.map(t=>t.text).join('\n'), exclude:d.exclude, stop:d.endpoint+' · '+d.stop, publish
  };
  const text = format(data.template,fields) + '\n\n## 인수 조건\n- ' + checks.map((c,j)=>checkLabel(j,c)).join('\n- ') + planText(d,targets,checks);
  return {text,targets,checks};
}
function clearPreview() {
  for (const field of all('#execute [aria-invalid]')) {
    field.removeAttribute('aria-invalid');
    field.removeAttribute('aria-describedby');
  }
  $('preview').hidden = true;
  $('output').textContent = $('error').textContent = '';
  $('hint').hidden = false;
  document.querySelector('#preview .copy').textContent = '복사';
}
function preview(strict=false) {
  clearPreview();
  try {
    const d = draft();
    const {text,targets,checks}=compose(d);
    $('output').textContent = text;
    $('preview').hidden = false;
    $('hint').hidden = true;
    const issue=planIssue(d,targets,checks);
    $('start').disabled=Boolean(issue);
    $('download').disabled=Boolean(issue);
    document.querySelector('#preview .copy').disabled=Boolean(issue);
    $('startNote').textContent = issue || '선택한 대상만 검토합니다. 실제 발행에는 별도 승인이 필요합니다.';
  } catch (error) {
    $('hint').textContent = error.message;
    if (strict) {
      $('error').textContent = error.message;
      if (error.field) {
        const field = $(error.field);
        field.setAttribute('aria-invalid','true');
        field.setAttribute('aria-describedby','error');
        field.focus();
      }
    }
  }
}
function edited(event) {
  if (current && !current.stale) {
    clearRecovery();
    current.stale = true;
    current.done = false;
    $('dirty').hidden = false;
  }
  if (['mode','scope','original','criteria','assignment','targets'].includes(event.target.id)
      || event.target.type==='checkbox') linked = -1;
  if (event.target.id==='mode') {
    resetMode();
    clearPreview();
    $('hint').textContent = '모드가 바뀌었습니다. 담당 범위를 확인한 뒤 요청문을 확인하세요.';
  } else {
    if (event.target.id==='endpoint') selectEnd();
    if (['assignment','scope'].includes(event.target.id) ||
        (event.target.id==='original' && value('assignment')==='AUTO')) resetTargets();
    else if (event.target.type==='checkbox' || event.target.id==='criteria') renderPlan(readPlan());
    if (event.target.id!=='planReview') $('planReview').value='';
    preview();
  }
}
form.addEventListener('input',edited);
form.onsubmit = e => {e.preventDefault(); preview(true);};
$('useSample').onclick = () => {
  if ((value('original') || current) && !confirm('현재 기록을 저장하셨나요? 표본으로 새 요청을 작성합니다.')) return;
  archive();
  form.reset();
  $('mode').value = 'VERIFY_ONLY';
  resetMode();
  linked = sampleIndex;
  const item = samples[linked];
  $('request').value = item.id;
  $('original').value = item.text;
  $('criteria').value = conditions(item);
  $('previous').value = latest(item.id);
  resetTargets();
  preview();
  location.hash = 'execute';
};
$('download').onclick = () => download(value('request')+'.md',$('output').textContent);
// 저장 파일과 화면 모두 같은 담당/검사 매핑으로 인계서를 다시 만든다.
function mentions(alias) {
  return value('original').toLowerCase().split(/[^a-z0-9_.-]+/).includes(alias.toLowerCase());
}
const checkLabel=(j,c)=>'AC-'+String(j+1).padStart(2,'0')+' / CHECK-'+String(j+1).padStart(2,'0')+' · '+c;
const needsPlan=()=>profile.roles.length>2 || profile.roles.some(r=>r.targets.length>1);
function readPlan() {
  return {
    owners:all('#mapping select').map(s=>s.value),
    limits:all('#limits fieldset').map(f=>({
      key:f.dataset.key, files:f.querySelector('textarea').value.trim(), after:f.querySelector('select').value
    }))
  };
}
function renderPlan(saved) {
  $('planReview').value='';
  const available=choices(value('mode'),value('scope'));
  const targets=all('#targets input:checked').map(c=>available[Number(c.value)]);
  $('mapping').replaceChildren();
  $('limits').replaceChildren();
  $('planBox').hidden=!needsPlan() || !targets.length;
  if ($('planBox').hidden) return;
  function select(label,items,empty,selected) {
    const node=el('label',label), field=el('select');
    field.add(new Option(empty,''));
    items.forEach(t=>field.add(new Option(t.name+' · '+t.alias,t.key)));
    field.value=selected || '';
    node.append(field);
    return node;
  }
  $('criteria').value.split('\n').map(x=>x.trim()).filter(Boolean).forEach((c,j)=>{
    $('mapping').append(select(checkLabel(j,c),targets,'담당 선택',saved?.owners[j] ||
      (targets.length===1 ? targets[0].key : '')));
  });
  targets.forEach((t,i)=>{
    const group=el('fieldset');
    group.dataset.key=t.key;
    const label=el('label',t.name+' · '+t.alias+' 대상 파일과 선행 근거');
    const files=el('textarea');
    files.rows=2;
    files.placeholder='허용 상대 파일 또는 읽기 전용 참조, 필요한 게시 ID와 경로';
    const prior=saved?.limits.find(l=>l.key===t.key);
    files.value=prior?.files || '';
    label.append(files);
    group.append(label,select('선행 검토',targets.slice(0,i),'없음 · 독립 진행',prior?.after));
    $('limits').append(group);
  });
}
function planIssue(d,targets,checks) {
  if (!targets.length) return '직접 영향이 있는 후보를 하나 이상 선택하세요. AUTO는 원문의 저장소 별칭으로 후보를 제안합니다.';
  if (!flow.endpoints[d.mode].includes(d.endpoint)) return '이 모드의 종료점을 다시 선택하세요.';
  if (d.mode==='PUBLISH_ONLY' && (!d.publishPath.trim() || !/^[a-f0-9]{64}$/i.test(d.publishHash)))
    return '게시 경로와 승인 지문 64자리를 확인하세요.';
  if (!needsPlan()) return d.plan.owners.length || d.plan.limits.length ? '기본 표본의 담당 설정 오류' : '';
  const {owners,limits}=d.plan;
  if (checks.length!==owners.length || owners.some(k=>!targets.some(t=>t.key===k)) ||
      targets.some(t=>!owners.includes(t.key))) return '각 검사에 담당 한 곳을 지정하고 불필요한 대상은 해제하세요.';
  if (limits.length!==targets.length || limits.some((l,i)=>l.key!==targets[i].key || !l.files.trim() ||
      (l.after && !targets.slice(0,i).some(t=>t.key===l.after)))) return '담당별 파일과 선행 검토를 확인하세요.';
  return (['PLAN','REVIEWED'].includes(d.endpoint) || d.mode==='VERIFY_ONLY' || d.planReview.trim()) ? '' : '원문과 계획을 독립적으로 대조한 근거를 적으세요.';
}
function planText(d,targets,checks) {
  if (!needsPlan() || !targets.length) return '';
  return '\n\n## 담당별 계획\n'+targets.map((t,i)=>{
    const l=d.plan.limits[i];
    return [t.key, checks.flatMap((c,j)=>d.plan.owners[j]===t.key?[checkLabel(j,c)]:[]).join(', ')||'검사 미정',
      l?.files||'범위 미정','선행 '+(l?.after||'없음')].join(' · ');
  }).join('\n')+'\n계획 검토 근거 · '+(d.planReview||'미확인');
}
function latest(id) {
  return historyLog.filter(item=>item.id===id).map(item=>item.round).sort().at(-1) || '';
}
function nextRound(prior) {
  const n = prior ? Number(prior.slice(4))+1 : 1;
  if (n>999) throw Error('회차 한도에 도달했습니다. 새 요청 ID를 사용하세요.');
  return 'RUN-' + String(n).padStart(3,'0');
}
function clearRecovery() {
  $('recovery').selectedIndex=0;
  $('recoveryNote').value='';
}
function archive() {
  clearRecovery();
  if (current) {
    historyLog.push({id:current.fields.request,round:current.round,text:reportText()});
    current = null;
  }
  $('dirty').hidden = true;
}
function createSession(fields) {
  const {targets,checks,text} = compose(fields);
  const round = nextRound(fields.previous);
  const member = action => profile.roles.find(r=>r.id===sequence[action]).name;
  const issue=planIssue(fields,targets,checks);
  if (issue) throw Error(issue);
  const owners = targets.map((t,i)=>{
    const limit=fields.plan.limits[i];
    const ids=checks.flatMap((c,j)=>!needsPlan() || fields.plan.owners[j]===t.key ? [j] : []);
    return {type:'review',label:'담당 검토',name:t.name,target:t.text,alias:t.alias,
      ids, key:t.key, files:limit?.files || '', after:limit?.after || ''};
  });
  const early=['PLAN','REVIEWED','ISSUED'].includes(fields.endpoint);
  const tasks = [
    {type:'prepare',label:'요청 정리',name:member('prepare'),target:targets.map(t=>t.text).join('\n')},
    ...(early ? [] : owners),
    ...(fields.endpoint==='PLAN' ? [] : [{
      type:'verify',label:flow.labels[fields.endpoint],name:member('verify'),
      target:early ? '원문과 계획 · 담당 실행 제외' : '원문과 모든 담당의 결과'
    }])
  ];
  const records = tasks.map(task=>({
    note:'', confirmed:false, verdict:'NOT_RUN',
    rows:task.type==='review' ? task.ids.map(()=>({status:'NOT_RUN',evidence:''})) : []
  }));
  return {fields,round,checks,text,tasks,records,index:0,done:false,stale:false};
}
$('start').onclick = () => {
  try {
    if (current && !current.stale) {
      location.hash = 'resume';
      return;
    }
    const d = draft();
    const last = [latest(d.request),current?.fields.request===d.request ? current.round : ''].sort().at(-1);
    if (last && d.previous < last) {
      $('previous').value = last;
      preview();
      $('startNote').textContent = '이전 기록을 보존하기 위해 마지막 회차를 반영했습니다. 확인 후 다시 시작하세요.';
      return;
    }
    const session = createSession(d);
    archive();
    current = session;
    location.hash = 'resume';
  } catch (error) { $('error').textContent = error.message; }
};
function checkName(task,j) {
  const id=task.ids[j];
  return checkLabel(id,current.checks[id]);
}
function discrepancy() {
  return current.fields.mode==='VERIFY_ONLY' && current.fields.endpoint==='VERIFIED';
}
function dependencies(session,i) {
  const key=session.tasks[i].after;
  if (!key) return '';
  const j=session.tasks.findIndex(t=>t.key===key);
  const r=session.records[j];
  return !r.confirmed || r.rows.some(row=>row.status!=='PASS' || !row.evidence.trim()) ||
    dependencies(session,j) ? key : '';
}
function locked(session,i) {
  return i>0 && (!session.records[0].confirmed || Boolean(dependencies(session,i)));
}
function missing(record) {
  const task=current.tasks[current.records.indexOf(record)];
  return record.rows.flatMap((row,i)=>(row.status==='PASS' || (discrepancy() && row.status==='FAIL')) && row.evidence.trim() ?
    [] : [checkName(task,i)+' · '+(row.evidence.trim()?row.status:'근거 필요 ('+row.status+')')]);
}
function firstProblem() {
  return current.tasks.findIndex((task,i)=>{
    if (task.type!=='review' || locked(current,i)) return false;
    const r=current.records[i];
    return !r.confirmed || missing(r).length ||
      (r.rows.some(row=>row.status==='FAIL') && current.tasks.some(t=>t.after===task.key));
  });
}
function pending() {
  return current.records.slice(0,-1).flatMap((r,i)=>{
    const problems = missing(r);
    const before=dependencies(current,i);
    if (before) problems.push('선행 검토 대기 · '+before);
    if (!r.confirmed) problems.push(i===0?'범위 미확인':'보고 미완료');
    return problems.map(p=>(current.tasks[i].key || current.tasks[i].name)+' · '+p);
  });
}
function hasFailure() {
  return current.records.some(r=>r.rows.some(row=>row.status==='FAIL'));
}
function stateLabel() {
  if (current.stale) return 'STALE · 입력 변경';
  if (current.done) return discrepancy() && hasFailure() ?
    'COMPLETE_WITH_DISCREPANCY · 불일치 발견 · 후속 인계 보류' : '모의 검증 완료 · '+current.fields.endpoint+' · COMPLETE';
  if (current.records.at(-1).verdict==='FAIL') return '독립 검증 반려';
  if (current.records.some(r=>r.confirmed && missing(r).length)) return '검증 보류';
  return '진행 중';
}
function recordText(i) {
  const r = current.records[i], t = current.tasks[i];
  return [t.name+' · '+t.label+' · '+(r.confirmed?'기록 완료':'미확인'),t.target,
    t.type==='verify' ? '독립 판정 · '+r.verdict : '',
    ...r.rows.map((row,j)=>checkName(t,j)+' · '+row.status+' · '+(row.evidence || '근거 없음')),r.note
  ].filter(Boolean).join('\n');
}
function reportText() {
  return ['# 브라우저 모의 기록 · '+current.round+' · '+stateLabel(),current.text,
    ...current.tasks.map((_,i)=>recordText(i)),...pending()].join('\n\n');
}
function taskText(i) {
  const task = current.tasks[i];
  const instruction = {
    prepare:'원문과 대상, 인수 조건을 대조하고 허용 범위와 제외 조건을 정리하세요. '+endHelp[current.fields.endpoint],
    review:'허용된 대상에서 각 인수 조건을 확인하고 상태와 근거를 반환하세요.',
    verify:endHelp[current.fields.endpoint]+' 원문과 증거를 대조하고 미해결 항목을 기록하세요.'
  }[task.type];
  const prior = task.type==='verify' ? '기대값과 반례 고정 후 회차 보고서에서 직접 대조'
    : i ? current.records[0].note : '첫 단계';
  const assignment = task.type==='review' ? [
    '원문 · '+current.fields.original, '모드 · '+current.fields.mode+' · '+flow.modes[current.fields.mode],
    current.fields.mode==='VERIFY_ONLY' ? flow.verification_types[current.fields.scope] : '',
    '범위 · '+(task.files || task.target), '제외 · '+current.fields.exclude,
    '종료 · '+current.fields.endpoint+' · '+current.fields.stop,
    task.after ? '선행 증거\n'+recordText(current.tasks.findIndex(t=>t.key===task.after)) : '',
    current.fields.mode==='PUBLISH_ONLY' ? [current.fields.destination,current.fields.approval,
      current.fields.publishPath,current.fields.publishHash].join(' · ') : '게시 금지',
    ...task.ids.map((_,j)=>checkName(task,j)), '실제 발행과 작업은 승인 범위에 한합니다.'
  ].filter(Boolean).join('\n') : current.text;
  return format(data.dispatch,{id:current.fields.request, round:current.round, step:task.label,
    role:task.name, target:task.target, instruction, prior}) + '\n\n' + assignment;
}
function showTask(i) {
  if (!current.tasks[i] || locked(current,i)) return;
  if (i!==current.index) clearRecovery();
  current.index = i;
  renderSession();
}
function renderSession() {
  $('empty').hidden = Boolean(current);
  $('session').hidden = !current;
  $('history').replaceChildren(...historyLog.map(item=>{
    const details = el('details');
    details.append(el('summary',item.id+' · '+item.round+' 이전 기록'),el('pre',item.text));
    return details;
  }));
  if (!current) return;
  const {index:i,tasks,records,stale,done} = current;
  const task = tasks[i], r = records[i];
  $('sessionTitle').textContent = current.fields.request+' / '+current.round+' · 브라우저 모의 기록';
  $('state').textContent = stateLabel();
  $('state').classList.toggle('warning',stale || hasFailure() || stateLabel().includes('보류') || records.at(-1).verdict==='FAIL');
  $('timeline').replaceChildren(...tasks.map((t,j)=>{
    const mark = records[j].confirmed ? (missing(records[j]).length ? ' !' : ' ✓') : '';
    const button = el('button',(j+1)+' · '+t.name+' '+(t.alias || t.label)+mark);
    button.setAttribute('aria-pressed',i===j);
    button.disabled = locked(current,j);
    if (dependencies(current,j)) button.textContent+=' · 선행 대기';
    button.onclick = () => showTask(j);
    return button;
  }));
  $('owner').textContent = task.name+' · '+(task.alias || current.round);
  $('taskLabel').textContent = task.label+' 요청문';
  const hold = stale || (task.type==='verify' && pending().length>0);
  $('taskText').textContent = hold ? '인계 보류 · 현재 회차의 미해결 항목을 먼저 확인하세요.' : taskText(i);
  $('taskDownload').disabled=hold;
  $('frozen').textContent = current.text;
  const box = $('record');
  box.replaceChildren();
  const review = task.type==='review', verify = task.type==='verify';
  const end=current.fields.endpoint;
  box.append(el('h2',review?'검사 결과와 증거':verify?task.label+' 기록':end==='PLAN'?'계획 초안':'범위 확인'));
  const sample = samples[current.fields.linked];
  if (sample && !verify && !stale && !done) {
    const fill = el('button',review?'표본 결과와 근거 채우기':'표본 범위 채우기');
    fill.id = 'prefill';
    fill.onclick = () => {
      change();
      if (review) r.rows = task.ids.map(j=>({status:sample.checks[j].status,evidence:sample.checks[j].reason}));
      else r.note = sample.title+' · '+current.checks.join(', ')+' 확인 · 원본 변경 0건';
      renderSession();
    };
    box.append(fill);
  }
  const unresolved = verify ? pending() : [];
  function change() {
    clearRecovery();
    if (!verify && r.confirmed) {
      historyLog.push({id:current.fields.request,round:current.round,text:reportText()});
      const affected=new Set([task.key]);
      for (const [j,entry] of records.entries()) {
        if (j<=i || (i && !affected.has(tasks[j].after))) continue;
        affected.add(tasks[j].key);
        entry.confirmed=false;
        entry.note='';
        entry.rows=entry.rows.map(()=>({status:'STALE',evidence:''}));
      }
    }
    r.confirmed = false;
    if (!verify) {
      records.at(-1).note='';
      records.at(-1).confirmed = false;
      records.at(-1).verdict = 'NOT_RUN';
    }
    $('decision').textContent = '기록이 변경되었습니다. 다시 확인하세요.';
    $('state').textContent = stateLabel();
    all('#timeline button').forEach((b,j)=>{
      if (!records[j].confirmed) b.textContent=b.textContent.replace(/ [✓!]$/,'');
      b.disabled=locked(current,j);
    });
  }
  if (review) {
    r.rows.forEach((row,j)=>{
      const label = el('label',checkName(task,j));
      const select = el('select');
      statuses.forEach(s=>select.add(new Option(s,s)));
      select.value = row.status;
      select.onchange = () => {change(); row.status=select.value;};
      const reason = el('textarea');
      reason.setAttribute('aria-label',checkName(task,j)+' 근거');
      reason.placeholder = '문단, 로그 위치 또는 미실행 사유';
      reason.rows=2;
      reason.value=row.evidence;
      reason.oninput = () => {change(); row.evidence=reason.value;};
      label.append(select);
      box.append(label,reason);
    });
  } else {
    if (verify && !unresolved.length) {
      const verdict = el('label','독립 판정');
      const select = el('select');
      select.id='verdict';
      select.add(new Option('판정을 선택하세요','NOT_RUN'));
      select.add(new Option(discrepancy() && hasFailure() ? 'PASS · 불일치 보고 내용 대조 완료' : 'PASS · 원문과 일치','PASS'));
      select.add(new Option('FAIL · 반려 후 재검토','FAIL'));
      select.value=r.verdict;
      select.onchange=()=>{
        if (r.verdict==='FAIL') r.note=note.value='';
        r.verdict=select.value;
        change();
        advance.textContent=r.verdict==='FAIL'?'반려 기록':'대조 확인 및 완료';
      };
      verdict.append(select);
      box.append(verdict);
    }
    const prompts={ISSUED:'사용자 ISSUE 승인 근거와 발행 요청서',REVIEWED:'독립 계획 검토 근거와 결론',
      VERIFIED:'회수한 검증 보고서와 증거',PUBLISHED:'게시 ID·지문·실제 경로 대조 결과',FINAL:'별도 검토 승인과 독립 판정 근거'};
    const label = el('label',verify?prompts[end]:'검토할 대상과 허용 범위');
    const note = el('textarea');
    note.id='note';
    note.rows=4;
    note.value=r.note;
    note.oninput=()=>{change(); r.note=note.value;};
    label.append(note);
    box.append(label);
  }
  if (stale || done) box.querySelectorAll('textarea,select,button').forEach(n=>n.disabled=true);
  const decision = $('decision');
  decision.textContent = stale ? '입력이 변경되었습니다. 6단계에서 새 회차를 시작하세요.' :
    done ? '모의 검증을 완료했습니다. 실제 연동과 새 세션 여부는 별도 확인이 필요합니다.' :
    unresolved.length ? '완료 보류\n'+unresolved.join('\n') :
    review && r.confirmed ? '보고 완료\n'+(missing(r).join('\n') || (r.rows.some(row=>row.status==='FAIL')?'FAIL · 불일치 발견':'전체 PASS')) :
    verify && r.verdict==='FAIL' && r.confirmed ? '반려 기록을 남겼습니다. 위 담당 탭에서 결과를 다시 검토하세요.' :
    verify ? '새 대화에서 별도로 대조한 뒤 근거를 적으세요.' : '';
  decision.classList.toggle('warning',Boolean(unresolved.length) || stale || r.verdict==='FAIL');
  const advance = $('advance');
  advance.disabled = stale || done || Boolean(unresolved.length);
  if (verify && unresolved.length && !stale) {
    const fix = el('button','미해결 담당으로 이동 →');
    fix.id = 'fix';
    fix.disabled=firstProblem()<0;
    fix.onclick = ()=>showTask(firstProblem());
    decision.append(el('br'),fix);
  }
  advance.textContent = end==='PLAN' ? '초안 기록 및 종료' : verify ? (r.verdict==='FAIL'?'반려 기록':'대조 확인 및 완료') : review ? '보고 기록 및 다음 단계' : '범위 확정 및 인계';
  advance.onclick = () => {
    if (stale || done || (verify && pending().length)) return;
    if (review ? r.rows.some(row=>!row.evidence.trim()) : !r.note.trim()) {
      decision.textContent = '필수 항목에 근거나 사유를 입력하세요.';
      return;
    }
    if (review && sample && r.rows.some((row,j)=>row.status==='PASS' && sample.checks[task.ids[j]].status!=='PASS')) {
      decision.textContent = '표본 근거와 다른 PASS 판정입니다. 해당 항목을 다시 검토하세요.';
      return;
    }
    if (verify && r.verdict==='NOT_RUN') {
      decision.textContent='독립 판정을 선택하세요.';
      return;
    }
    r.confirmed=true;
    if (verify || end==='PLAN') {
      current.done=end==='PLAN' || r.verdict==='PASS';
      if (!current.done) {
        historyLog.push({id:current.fields.request,round:current.round,text:reportText()});
      }
    }
    const next=tasks.findIndex((t,j)=>j>0 && t.type==='review' && !records[j].confirmed && !locked(current,j));
    showTask(verify?i:next>0?next:tasks.length-1);
  };
}
$('again').onclick = () => {
  const fields = current.stale ? draft() : {...current.fields};
  fields.planReview='';
  fields.approval='';
  if (fields.request===current.fields.request) fields.previous=current.round;
  archive();
  restore(fields);
  location.hash='execute';
};
$('taskDownload').onclick=()=>download(current.fields.request+'-'+current.round+'-step-'+(current.index+1)+'.md',taskText(current.index));
$('reportDownload').onclick=()=>download(current.fields.request+'-'+current.round+'.md',reportText());

function recovery() {
  const note = value('recoveryNote');
  const status = $('recovery').selectedIndex;
  let text = current ? current.fields.request+' · '+current.round+' · '+stateLabel() : '6단계에서 요청을 먼저 시작하세요.';
  if (status!==2 || !note) text += '\n추가 실행 보류 · 기존 담당과 배정 상태, 잠금 소유자를 조회하고 종료 근거를 확인해 주세요.';
  else if (current) {
    if (current.done || current.stale) text += '\n기존 회차는 재배정하지 마세요. 새 회차가 필요하면 7단계에서 이어가세요.';
    else if (current.tasks[current.index].type==='verify' && pending().length)
      text+='\n최종 인계 보류 · 원 담당자에게 재검토 요청\n'+pending().join('\n');
    else text += '\n수동 검토 · 같은 검사 기준을 적용하세요.\n'+taskText(current.index)+'\n\n미해결\n'+pending().join('\n');
  }
  $('manualText').textContent = [text,value('recovery'),note].join('\n');
}
$('recovery').onchange = $('recoveryNote').oninput = recovery;
$('manualDownload').onclick = () => download('handoff.md',$('manualText').textContent);
// 내장 자료와 화면이 함께 틀린 표본도 독립된 기준으로 대조한다.
function auditVisibility(source) {
  const host=$('visiblePolicy');
  const records=JSON.parse($('embeddedPolicy').textContent);
  const issues=[];
  if (JSON.stringify(records)!==JSON.stringify(source)) issues.push('OBS-1 · 내장 자료 불일치');
  const content=node=>[...node.childNodes].filter(n=>n.nodeType===1 || n.textContent.trim());
  const nodes=content(host);
  if (nodes.length!==source.length) issues.push('V-1 · 절 경계 불일치');
  for (const [i,item] of source.entries()) {
    const block=nodes[i];
    if (block?.dataset?.policy!==item.id || content(block).length!==2) {
      issues.push(item.id+' · 절 구조 불일치');
      continue;
    }
    for (const [n,key,tag] of [[0,'title','H3'],[1,'text','P']]) {
      const part=content(block)[n];
      if (part.nodeName!==tag || part.textContent!==item[key]) {
        issues.push('OBS-1 · '+item.id+' '+key+' 원문 불일치');
        continue;
      }
      for (const node of [part,...part.querySelectorAll('*')]) {
        const style=getComputedStyle(node);
        const rect=node.getBoundingClientRect();
        if (!node.checkVisibility({opacityProperty:true,visibilityProperty:true}) ||
            !rect.width || !rect.height || parseFloat(style.fontSize)===0 ||
            style.color==='rgba(0, 0, 0, 0)' || rect.right<=0 || rect.left>=innerWidth) {
          issues.push('V-1 · '+item.id+' '+key+' 표시 누락');
          break;
        }
      }
    }
  }
  return issues;
}
function visibilitySample() {
  const items=structuredClone(data.visibility);
  const mode=value('visibilityCase');
  if (mode==='both') items[1].text+=' 해제 후에도 계속 읽을 수 있습니다.';
  $('embeddedPolicy').textContent=JSON.stringify(items);
  const host=$('visiblePolicy');
  host.replaceChildren(...items.map(item=>{
    const block=el('div');
    block.dataset.policy=item.id;
    block.append(el('h3',item.title),el('p',item.text));
    return block;
  }));
  if (mode==='hidden') host.lastChild.querySelector('p').classList.add('concealed');
  if (mode==='extra') host.append(el('p','승인을 받지 않아도 됩니다.'));
  $('visibilityResult').textContent='';
}
$('visibilityCase').onchange=visibilitySample;
$('inspectVisibility').onclick=()=>{
  const issues=auditVisibility(data.visibility);
  $('visibilityResult').textContent=[innerWidth+'px',...(issues.length ? ['FAIL',...issues] : ['PASS · 두 절의 원문과 표시 일치'])].join(' · ');
};
visibilitySample();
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
