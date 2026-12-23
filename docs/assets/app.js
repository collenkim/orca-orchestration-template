'use strict';
const byId = id => document.getElementById(id);
const data = JSON.parse(byId('data').textContent);
const {flow, profile} = data;
const sections = [...document.querySelectorAll('section')];
const links = [...document.querySelectorAll('nav a')];

function navigate() {
  const hash = location.hash.slice(1);
  const key = hash === 'orchestration' ? 'connect' : hash === 'example' ? 'pilot' : hash;
  const index = Math.max(0, sections.findIndex(s => s.id === key));
  sections.forEach((section, i) => {
    section.hidden = i !== index;
    links[i].setAttribute('aria-current', i === index ? 'step' : 'false');
  });
  byId('progress').textContent = (index + 1) + ' / ' + sections.length;
  for (const [id, i] of [['prev', index-1], ['next', index+1]]) {
    const a = byId(id);
    a.hidden = !links[i];
    if (links[i]) {
      a.href = links[i].hash;
      a.textContent = id === 'prev' ? '← 이전' : '다음 단계 →';
    }
  }
  window.scrollTo(0, 0);
}
addEventListener('hashchange', navigate);
addEventListener('load', () => requestAnimationFrame(navigate));
navigate();
byId('print').onclick = () => window.print();

for (const button of document.querySelectorAll('.copy')) {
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

const form = document.querySelector('form');
const value = key => byId(key).value.trim();
const options = (key, values) => {
  for (const [id, label] of Object.entries(values)) {
    byId(key).add(new Option(id === label ? label : id + ' · ' + label, id));
  }
};
options('mode', flow.modes);
options('assignment', flow.assignment);
function choices() {
  return profile.roles.filter(role => role.modes.includes(value('mode')))
    .flatMap(role => role.targets.map(t => role.description + ' / ' + t.alias + ' (' + t.path + ')'));
}
function invalidate() {
  byId('preview').hidden = true;
  byId('output').textContent = byId('error').textContent = '';
  document.querySelector('#preview .copy').textContent = '복사';
}
function resetTargets() {
  invalidate();
  byId('targets').replaceChildren();
  const auto = value('assignment') === 'AUTO';
  choices().forEach((target, i) => {
    const label = document.createElement('label');
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.value = String(i);
    check.disabled = check.checked = auto;
    label.append(check, document.createTextNode(target));
    byId('targets').append(label);
  });
}
function resetMode() {
  byId('assignment').value = 'AUTO';
  byId('scope').replaceChildren();
  const publishing = value('mode') === 'PUBLISH_ONLY';
  for (const scope of publishing ? ['게시본'] : flow.scopes) byId('scope').add(new Option(scope, scope));
  byId('publication').hidden = !publishing;
  byId('destination').value = byId('approval').value = '';
  resetTargets();
}
byId('mode').value = 'VERIFY_ONLY';
resetMode();
form.addEventListener('input', invalidate);
byId('mode').onchange = resetMode;
byId('assignment').onchange = resetTargets;

function compose() {
  const mode = value('mode'), assign = value('assignment'), scope = value('scope');
  const id = value('request'), previous = value('previous');
  const matches = (pattern, text) => new RegExp('^(?:' + pattern + ')$').test(text);
  if (!matches(data.idPattern, id)) throw Error('요청 ID는 READ-003처럼 대문자·숫자와 하이픈으로 입력하세요.');
  if (previous && !matches(data.roundPattern, previous)) throw Error('이전 회차는 RUN-001부터 RUN-999까지입니다.');
  if (!value('original') || !value('exclude') || !value('stop')) throw Error('원문, 제외 조건과 종료점을 입력하세요.');
  if (!Object.hasOwn(flow.modes, mode) || !Object.hasOwn(flow.assignment, assign)
      || !flow.scopes.includes(scope)) throw Error('지원하지 않는 선택입니다.');
  const available = choices();
  const picked = [...document.querySelectorAll('#targets input:checked')].map(c => available[Number(c.value)]);
  const targets = assign === 'AUTO' ? available : picked;
  if (!targets.length || !targets.every(Boolean)) throw Error('담당과 대상을 선택하세요.');
  let publish = '게시 금지';
  if (mode === 'PUBLISH_ONLY') {
    if (scope !== '게시본' || !value('destination') || !value('approval')) throw Error('게시 대상과 승인 근거가 필요합니다.');
    publish = value('destination') + ' / 근거 ' + value('approval');
  }
  const fields = {
    id, previous: previous || '첫 회차', text: value('original'), mode: mode + ' · ' + flow.modes[mode],
    assignment: assign + ' · ' + flow.assignment[assign], scope, targets: targets.join('\n- '),
    exclude: value('exclude'), stop: value('stop'), publish
  };
  return data.template.replace(/\{(\w+)\}/g, (_, key) => fields[key]);
}
form.onsubmit = event => {
  event.preventDefault();
  invalidate();
  try {
    byId('output').textContent = compose();
    byId('preview').hidden = false;
  } catch (error) {
    byId('error').textContent = error.message;
  }
};
