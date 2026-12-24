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
