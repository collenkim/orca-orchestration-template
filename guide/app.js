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
  const missing = all('#connection input:not(:checked)').length;
  $('connectionResult').textContent = missing ? '미확인 ' + missing + '건 · 자동 배정 보류'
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
  return profile.roles.filter(role => role.modes.includes(mode) &&
      (mode!=='VERIFY_ONLY' || role.verifyScopes.includes(scope)))
    .flatMap(role => role.targets.map(t => ({
      id: role.id, name:role.name, alias:t.alias,
      text:role.description + ' / ' + t.alias + ' (' + t.path + ')'
    })));
}
function resetTargets() {
  $('targets').replaceChildren();
  const auto = value('assignment') === 'AUTO';
  choices(value('mode'),value('scope')).forEach((target,i) => {
    const label = el('label');
    const check = el('input');
    check.type = 'checkbox';
    check.value = String(i);
    check.disabled = check.checked = auto;
    label.append(check,document.createTextNode(target.text));
    $('targets').append(label);
  });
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
  $('destination').value = $('approval').value = '';
  resetTargets();
}
function draft() {
  return {...Object.fromEntries(fieldIds.map(id=>[id,value(id)])), linked,
    picked:all('#targets input:checked').map(c=>Number(c.value))};
}
function restore(fields) {
  $('mode').value = fields.mode;
  resetMode();
  for (const id of fieldIds) $(id).value = fields[id];
  resetTargets();
  all('#targets input').forEach((c,i)=>c.checked=fields.picked.includes(i));
  linked = fields.linked;
  preview();
}
function conditions(item) {
  return item.checks.map(c=>c.name).join('\n');
}
function compose(d) {
  const {mode,assignment,scope,previous,request:id} = d;
  const matches = (pattern,text) => new RegExp('^(?:'+pattern+')$').test(text);
  if (!matches(data.idPattern,id)) throw Error('요청 ID는 READ-003처럼 대문자·숫자와 하이픈으로 입력하세요.');
  if (previous && !matches(data.roundPattern,previous)) throw Error('이전 회차는 RUN-001부터 RUN-999까지입니다.');
  if (!d.original || !d.exclude || !d.stop || !d.criteria) throw Error('원문, 인수 조건, 제외 조건과 종료점을 입력하세요.');
  if (!Object.hasOwn(flow.modes,mode) || !Object.hasOwn(flow.assignment,assignment)
    || !flow.scopes.includes(scope)) throw Error('지원하지 않는 선택입니다.');
  const available = choices(mode,scope);
  const targets = assignment === 'AUTO' ? available : d.picked.map(i=>available[i]);
  if (!targets.length || !targets.every(Boolean)) throw Error('담당과 대상을 선택하세요.');
  const checks = d.criteria.split('\n').map(s=>s.trim()).filter(Boolean);
  if (new Set(checks).size !== checks.length) throw Error('인수 조건을 중복 없이 입력하세요.');
  let publish = '게시 금지';
  if (mode === 'PUBLISH_ONLY') {
    if (scope !== '게시본' || !d.destination || !d.approval) throw Error('게시 대상과 승인 근거가 필요합니다.');
    publish = d.destination + ' / 근거 ' + d.approval;
  }
  const fields = {
    id, previous:previous || '첫 회차', text:d.original, mode:mode + ' · ' + flow.modes[mode],
    assignment:assignment + ' · ' + flow.assignment[assignment], scope,
    targets:targets.map(t=>t.text).join('\n- '), exclude:d.exclude, stop:d.stop, publish
  };
  const text = format(data.template,fields) + '\n\n## 인수 조건\n- ' + checks.join('\n- ');
  return {text,targets,checks};
}
function clearPreview() {
  $('preview').hidden = true;
  $('output').textContent = $('error').textContent = '';
  $('hint').hidden = false;
  document.querySelector('#preview .copy').textContent = '복사';
}
function preview(strict=false) {
  clearPreview();
  try {
    const d = draft();
    $('output').textContent = compose(d).text;
    $('preview').hidden = false;
    $('hint').hidden = true;
    $('startNote').textContent = d.assignment==='AUTO' ?
      '허용 대상 안에서 분담을 제안합니다. 직접 고르려면 MANUAL로 바꾸세요.' : '선택한 대상만 검토합니다.';
  } catch (error) {
    $('hint').textContent = error.message;
    if (strict) $('error').textContent = error.message;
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
    if (['assignment','scope'].includes(event.target.id)) resetTargets();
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
  preview();
  location.hash = 'execute';
};
$('download').onclick = () => download(value('request')+'.md',$('output').textContent);
