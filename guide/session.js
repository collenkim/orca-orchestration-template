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
  const prior = [fields.previous,latest(fields.request),
    current?.fields.request===fields.request ? current.round : ''].sort().at(-1);
  const round = nextRound(prior);
  const member = action => profile.roles.find(r=>r.id===sequence[action]).name;
  const others = targets.filter(t=>t.id!==sequence.prepare);
  const owners = others.length ? others : targets;
  const tasks = [
    {type:'prepare',label:'요청 정리',name:member('prepare'),target:targets.map(t=>t.text).join('\n')},
    ...owners.map(t=>({type:'review',label:'담당 검토',name:t.name,target:t.text,alias:t.alias})),
    {type:'verify',label:'별도 검증',name:member('verify'),target:'원문과 모든 담당의 결과'}
  ];
  const records = tasks.map(task=>({
    note:'', confirmed:false, verdict:'NOT_RUN',
    rows:task.type==='review' ? checks.map(()=>({status:'NOT_RUN',evidence:''})) : []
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
function missing(record) {
  return record.rows.flatMap((row,i)=>row.status==='PASS' && row.evidence.trim() ?
    [] : [current.checks[i]+' · '+(row.evidence.trim()?row.status:'근거 필요 ('+row.status+')')]);
}
function pending() {
  return current.records.slice(0,-1).flatMap((r,i)=>{
    const problems = missing(r);
    if (!r.confirmed) problems.push(i===0?'범위 미확인':'보고 미완료');
    return problems.map(p=>current.tasks[i].name+' · '+p);
  });
}
function stateLabel() {
  if (current.stale) return 'STALE · 입력 변경';
  if (current.done) return '모의 검증 완료';
  if (current.records.at(-1).verdict==='FAIL') return '독립 검증 반려';
  if (current.records.some(r=>r.confirmed && missing(r).length)) return '검증 보류';
  return '진행 중';
}
function recordText(i) {
  const r = current.records[i], t = current.tasks[i];
  return [t.name+' · '+t.label+' · '+(r.confirmed?'기록 완료':'미확인'),t.target,
    t.type==='verify' ? '독립 판정 · '+r.verdict : '',
    ...r.rows.map((row,j)=>current.checks[j]+' · '+row.status+' · '+(row.evidence || '근거 없음')),r.note
  ].filter(Boolean).join('\n');
}
function reportText() {
  return ['# 브라우저 모의 기록 · '+current.round+' · '+stateLabel(),current.text,
    ...current.tasks.map((_,i)=>recordText(i)),...pending()].join('\n\n');
}
function taskText(i) {
  const task = current.tasks[i];
  const instruction = {
    prepare:'원문과 대상, 인수 조건을 대조하고 허용 범위와 제외 조건을 정리하세요.',
    review:'허용된 대상에서 각 인수 조건을 확인하고 상태와 근거를 반환하세요.',
    verify:'새 대화에서 원문과 증거를 별도로 대조하고 미해결 항목을 기록하세요.'
  }[task.type];
  const prior = task.type==='verify' ? current.tasks.slice(0,-1).map((_,j)=>recordText(j)).join('\n\n')
    : i ? current.records[0].note : '첫 단계';
  return format(data.dispatch,{id:current.fields.request, round:current.round, step:task.label,
    role:task.name, target:task.target, instruction, prior}) + '\n\n' + current.text;
}
function showTask(i) {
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
  $('state').classList.toggle('warning',stale || stateLabel().includes('보류') || records.at(-1).verdict==='FAIL');
  $('timeline').replaceChildren(...tasks.map((t,j)=>{
    const mark = records[j].confirmed ? (missing(records[j]).length ? ' !' : ' ✓') : '';
    const button = el('button',(j+1)+' · '+t.name+' '+(t.alias || t.label)+mark);
    button.setAttribute('aria-pressed',i===j);
    button.disabled = j>0 && !records[0].confirmed;
    button.onclick = () => showTask(j);
    return button;
  }));
  $('owner').textContent = task.name+' · '+(task.alias || current.round);
  $('taskLabel').textContent = task.label+' 요청문';
  $('taskText').textContent = taskText(i);
  $('frozen').textContent = current.text;
  const box = $('record');
  box.replaceChildren();
  const review = task.type==='review', verify = task.type==='verify';
  box.append(el('h2',review?'검사 결과와 증거':verify?'독립 검증 기록':'범위 확인'));
  const sample = samples[current.fields.linked];
  if (sample && !verify && !stale && !done) {
    const fill = el('button',review?'표본 결과와 근거 채우기':'표본 범위 채우기');
    fill.id = 'prefill';
    fill.onclick = () => {
      change();
      if (review) r.rows = sample.checks.map(c=>({status:c.status,evidence:c.reason}));
      else r.note = sample.title+' · '+current.checks.join(', ')+' 확인 · 원본 변경 0건';
      renderSession();
    };
    box.append(fill);
  }
  const unresolved = verify ? pending() : [];
  function change() {
    clearRecovery();
    r.confirmed = false;
    if (!i) records.forEach(entry=>entry.confirmed=false);
    if (!verify) {
      if (records.at(-1).verdict==='FAIL') records.at(-1).note='';
      records.at(-1).confirmed = false;
      records.at(-1).verdict = 'NOT_RUN';
    }
    $('decision').textContent = '기록이 변경되었습니다. 다시 확인하세요.';
    $('state').textContent = stateLabel();
    all('#timeline button').forEach((b,j)=>{
      if (!records[j].confirmed) b.textContent=b.textContent.replace(/ [✓!]$/,'');
      b.disabled=j>0 && !records[0].confirmed;
    });
  }
  if (review) {
    r.rows.forEach((row,j)=>{
      const label = el('label',current.checks[j]);
      const select = el('select');
      statuses.forEach(s=>select.add(new Option(s,s)));
      select.value = row.status;
      select.onchange = () => {row.status=select.value; change();};
      const reason = el('textarea');
      reason.setAttribute('aria-label',current.checks[j]+' 근거');
      reason.placeholder = '문단, 로그 위치 또는 미실행 사유';
      reason.rows=2;
      reason.value=row.evidence;
      reason.oninput = () => {row.evidence=reason.value; change();};
      label.append(select);
      box.append(label,reason);
    });
  } else {
    if (verify && !unresolved.length) {
      const verdict = el('label','독립 판정');
      const select = el('select');
      select.id='verdict';
      select.add(new Option('판정을 선택하세요','NOT_RUN'));
      select.add(new Option('PASS · 원문과 일치','PASS'));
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
    const label = el('label',verify?'원문과 별도로 대조한 증거 및 결론':'검토할 대상과 허용 범위');
    const note = el('textarea');
    note.id='note';
    note.rows=4;
    note.value=r.note;
    note.oninput=()=>{r.note=note.value; change();};
    label.append(note);
    box.append(label);
  }
  if (stale || done) box.querySelectorAll('textarea,select,button').forEach(n=>n.disabled=true);
  const decision = $('decision');
  decision.textContent = stale ? '입력이 변경되었습니다. 6단계에서 새 회차를 시작하세요.' :
    done ? '모의 검증을 완료했습니다. 실제 연동과 새 세션 여부는 별도 확인이 필요합니다.' :
    unresolved.length ? '완료 보류\n'+unresolved.join('\n') :
    review && r.confirmed ? '보고 완료\n'+(missing(r).join('\n') || '전체 PASS') :
    verify && r.verdict==='FAIL' && r.confirmed ? '반려 기록을 남겼습니다. 위 담당 탭에서 결과를 다시 검토하세요.' :
    verify ? '새 대화에서 별도로 대조한 뒤 근거를 적으세요.' : '';
  decision.classList.toggle('warning',Boolean(unresolved.length) || stale || r.verdict==='FAIL');
  const advance = $('advance');
  advance.disabled = stale || done || Boolean(unresolved.length);
  if (verify && unresolved.length && !stale) {
    const fix = el('button','미해결 담당으로 이동 →');
    fix.id = 'fix';
    fix.onclick = ()=>showTask(records.slice(0,-1).findIndex(rec=>!rec.confirmed || missing(rec).length));
    decision.append(el('br'),fix);
  }
  advance.textContent = verify ? (r.verdict==='FAIL'?'반려 기록':'대조 확인 및 완료') : review ? '보고 기록 및 다음 단계' : '범위 확정 및 인계';
  advance.onclick = () => {
    if (stale || done || (verify && pending().length)) return;
    if (review ? r.rows.some(row=>!row.evidence.trim()) : !r.note.trim()) {
      decision.textContent = '필수 항목에 근거나 사유를 입력하세요.';
      return;
    }
    if (review && sample && r.rows.some((row,j)=>row.status==='PASS' && sample.checks[j].status!=='PASS')) {
      decision.textContent = '표본 근거와 다른 PASS 판정입니다. 해당 항목을 다시 검토하세요.';
      return;
    }
    if (verify && r.verdict==='NOT_RUN') {
      decision.textContent='독립 판정을 선택하세요.';
      return;
    }
    r.confirmed=true;
    if (verify) {
      current.done=r.verdict==='PASS';
      if (!current.done) {
        historyLog.push({id:current.fields.request,round:current.round,text:reportText()});
      }
    }
    showTask(verify?i:i+1);
  };
}
$('again').onclick = () => {
  const fields = current.stale ? draft() : current.fields;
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
    else text += '\n수동 검토 · 같은 검사 기준을 적용하세요.\n'+taskText(current.index)+'\n\n미해결\n'+pending().join('\n');
  }
  $('manualText').textContent = [text,value('recovery'),note].join('\n');
}
$('recovery').onchange = $('recoveryNote').oninput = recovery;
$('manualDownload').onclick = () => download('handoff.md',$('manualText').textContent);
