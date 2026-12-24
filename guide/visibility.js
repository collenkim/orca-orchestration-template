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
