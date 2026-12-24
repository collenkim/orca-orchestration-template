'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');

async function test() {
  const state=JSON.parse(fs.readFileSync(path.join(process.env.LOCALAPPDATA,'AgentBrowserRuntime','state.json'),'utf8'));
  const runtime=require(path.join(state.release,'automation-client.cjs'));
  const client=await runtime.open(path.resolve(__dirname,'../docs'));
  const {page:p,go,errors}=client;
  p.setDefaultTimeout(4000);
  const tab=i=>p.locator('#timeline button').nth(i);
  const advance=()=>p.click('#advance');
  async function review(status,reason) {
    await p.selectOption('#record select',status);
    await p.fill('#record textarea',reason);
    await advance();
  }
  async function begin(note) {
    await p.click('#start');
    await p.fill('#note',note);
    await advance();
  }
  try {
    await go('examples/platform/index.html#execute');
    const endpoints = {
      PLAN_ONLY:['PLAN','REVIEWED'],VERIFY_ONLY:['VERIFIED','FINAL'],
      PUBLISH_ONLY:['PUBLISHED','FINAL'],IMPLEMENT_ONLY:['REVIEWED','ISSUED','VERIFIED','FINAL']
    };
    for(const [mode,values] of Object.entries(endpoints)){
      await p.selectOption('#mode',mode);
      assert.deepEqual(await p.locator('#endpoint option').evaluateAll(nodes=>nodes.map(n=>n.value)),values);
      assert.equal(await p.inputValue('#endpoint'),{PLAN_ONLY:'REVIEWED',VERIFY_ONLY:'FINAL',
        PUBLISH_ONLY:'PUBLISHED',IMPLEMENT_ONLY:'VERIFIED'}[mode]);
    }
    await go('index.html#execute');
    await p.selectOption('#mode','PLAN_ONLY');
    await p.selectOption('#endpoint','PLAN');
    await p.fill('#request','PLAN-001');
    await p.fill('#original','draft');
    await begin('draft only');
    assert.equal(await p.locator('#timeline button').count(),1);
    assert.match(await p.innerText('#state'),/PLAN · COMPLETE/);
    await p.reload();
    await go('index.html#execute');
    await p.fill('#request','READ-012');
    await p.fill('#original','검토');
    await p.fill('#criteria','필수 조건');
    await begin('file A');
    await review('PASS','file A evidence');
    await tab(0).click();
    await p.fill('#note','file B');
    await advance();
    assert.equal(await p.inputValue('#record select'),'STALE');
    assert.equal(await p.inputValue('#record textarea'),'');
    assert.match(await p.textContent('#history'),/file A evidence/);
    await advance();
    assert.match(await p.innerText('#decision'),/근거/);
    await p.reload();
    await go('index.html#execute');
    await p.fill('#request','READ-013');
    await p.fill('#original','검토');
    await p.fill('#criteria','문서 검사');
    await p.selectOption('#endpoint','VERIFIED');
    await begin('변경 없음');
    await review('FAIL','문단 누락');
    await p.selectOption('#verdict','PASS');
    await p.fill('#note','누락 근거 대조 완료');
    await advance();
    assert.match(await p.innerText('#state'),/COMPLETE_WITH_DISCREPANCY/);
    const legacy=await p.evaluate(()=>snapshot());
    legacy.version=1;
    p.once('dialog',dialog=>dialog.accept());
    await p.setInputFiles('#stateFile',{name:'v1.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify(legacy))});
    await p.waitForSelector('#execute:visible');
    assert.equal(await p.inputValue('#previous'),'RUN-001');
    assert.equal(await p.locator('#targets input:checked').count(),0);
    assert(await p.isDisabled('#start'));
    assert.match(await p.innerText('#notice'),/STALE/);
    await go('examples/platform/index.html#execute');
    await p.selectOption('#mode','IMPLEMENT_ONLY');
    await p.fill('#request','FLOW-001');
    await p.fill('#original','user-web 검토');
    await p.fill('#criteria','첫 검사\n둘째 검사\n셋째 검사');
    assert.equal(await p.locator('#targets input:checked').count(),1);
    assert(await p.isDisabled('#start'));
    await p.locator('#targets input').nth(1).check();
    await p.locator('#targets input').nth(2).check();
    for(let i=0;i<3;i++) {
      await p.locator('#mapping select').nth(i).selectOption({index:i+1});
      await p.locator('#limits textarea').nth(i).fill('spec'+i+'.md');
    }
    await p.locator('#limits select').nth(1).selectOption({index:1});
    await p.fill('#planReview','독립 검토 및 승인 확인');
    await begin('범위 확인');
    assert.equal(await p.locator('#timeline button').count(),5);
    assert.equal(await p.locator('#record select').count(),1);
    assert.doesNotMatch(await p.innerText('#taskText'),/둘째 검사/);
    assert(await tab(2).isDisabled());
    await review('FAIL','첫 검사 불일치');
    assert.match(await p.innerText('#owner'),/api-gateway/);
    await review('PASS','독립 범위 완료');
    assert(await p.isDisabled('#advance'));
    assert(await p.isDisabled('#taskDownload'));
    await p.click('#fix');
    await review('PASS','첫 검사 보완');
    assert.match(await p.innerText('#owner'),/admin-web/);
    assert.match(await p.innerText('#taskText'),/첫 검사 보완/);
    await review('PASS','선행 작업 대조');
    await tab(1).click();
    await review('FAIL','입력 변경');
    assert(await tab(2).isDisabled());
    await tab(3).click();
    assert.equal(await p.inputValue('#record select'),'PASS');
    await tab(1).click();
    await review('PASS','재검사');
    assert.equal(await p.inputValue('#record select'),'STALE');
    assert.equal(await p.inputValue('#record textarea'),'');
    const saved=await p.evaluate(()=>snapshot());
    p.once('dialog',dialog=>dialog.accept());
    await p.setInputFiles('#stateFile',{name:'v2.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify(saved))});
    await p.waitForFunction(()=>document.getElementById('notice').textContent.includes('불러왔습니다'));
    assert.equal(await p.inputValue('#record select'),'STALE');
    await p.reload();
    await go('examples/platform/index.html#execute');
    await p.selectOption('#scope','문서와 화면 비교');
    await p.selectOption('#endpoint','VERIFIED');
    await p.fill('#request','DOC-001');
    await p.fill('#original','reference 문서와 화면 대조');
    await p.fill('#criteria','문서 조건\n화면 조건');
    for(let i=0;i<2;i++) {
      await p.locator('#mapping select').nth(i).selectOption({index:i+1});
      await p.locator('#limits textarea').nth(i).fill('reference.md');
    }
    await p.locator('#limits select').nth(1).selectOption({index:1});
    await p.fill('#planReview','독립 검토 근거');
    await begin('공유 원본 검토');
    await review('FAIL','문서 불일치');
    assert(await p.isDisabled('#advance'));
    await p.click('#fix');
    assert.match(await p.innerText('#owner'),/Contract/);
    assert.deepEqual(errors,[]);
    console.log('범위 변경·불일치 보고·담당 배정·부분 재검증 PASS');
  } finally {await client.close();}
}
test().catch(err=>{console.error(err);process.exitCode=1;});
