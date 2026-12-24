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
