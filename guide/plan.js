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
