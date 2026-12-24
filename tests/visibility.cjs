'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const state=JSON.parse(fs.readFileSync(path.join(process.env.LOCALAPPDATA,'AgentBrowserRuntime','state.json'),'utf8'));
const runtime=require(path.join(state.release,'automation-client.cjs'));
const source=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../examples/visibility/policy.json'),'utf8'));

async function run(){
  const client=await runtime.open(path.resolve(__dirname,'../docs'));
  try {
    const {page,go,errors}=client;
    page.setDefaultTimeout(5000);
    await go('index.html#pilot');
    for(const width of [1440,1280,1100,1024]){
      await page.setViewportSize({width,height:960});
      await page.selectOption('#visibilityCase','normal');
      await page.click('#inspectVisibility');
      assert.match(await page.innerText('#visibilityResult'),/PASS/);
      const results=await page.evaluate(expected=>{
        const actual=[];
        for(const i of [0,1]) {
          for(const name of ['normal','both','before','after','duplicate','missing','change','title','body','parent','inline','css','other']){
            visibilitySample();
            const host=document.getElementById('visiblePolicy'), block=host.children[i];
            const p=block.lastChild, title=block.firstChild;
            const embedded=document.getElementById('embeddedPolicy');
            const records=JSON.parse(embedded.textContent);
            if(name==='before') block.before(p.cloneNode(true));
            if(name==='after') block.after(p.cloneNode(true));
            if(name==='duplicate') block.after(block.cloneNode(true));
            if(name==='missing') block.remove();
            if(name==='both'||name==='change'){
              records[i].text=p.textContent=name==='both'?p.textContent+' 허용을 취소합니다.':'조건이 달라졌습니다.';
              embedded.textContent=JSON.stringify(records);
            }
            if(name==='title')title.hidden=true;
            if(name==='body')p.hidden=true;
            if(name==='parent')block.hidden=true;
            if(name==='inline')p.style.display='none';
            if(name==='css')title.classList.add('concealed');
            if(name==='other')document.getElementById('visibilityResult').textContent='범위 밖';
            actual.push({i,name,issues:auditVisibility(expected)});
          }
        }
        visibilitySample();
        return actual;
      },source);
      for (const {i,name,issues} of results) {
        const why=width+'px · '+source[i].id+' · '+name+' · '+issues.join(', ');
        if (name==='normal'||name==='other') assert.deepEqual(issues,[],why);
        else if (['both','change'].includes(name)) {
          assert(issues.some(x=>x.includes('내장 자료')),why);
          assert(issues.some(x=>x.includes('원문 불일치')),why);
        } else if(['title','body','inline','css','parent'].includes(name))
          assert(issues.some(x=>x.includes('표시 누락')),why);
        else assert(issues.some(x=>x.includes('경계')),why);
      }
      console.log(width+'px · OBS-1 · V-1',results.length,'PASS');
    }
    assert.deepEqual(errors,[]);
  } finally {await client.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1});
