'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');

async function runWorkflow(client) {
  const {page,go} = client;
  const click = async s=>{
    const anchor=await page.locator(s).getAttribute('href');
    await page.click(s);
    if (anchor?.startsWith('#')) await page.waitForSelector(anchor+':visible');
  };
  const text = s=>page.innerText(s);
  const select = (s,v)=>page.selectOption(s,v);
  const shot = async key=>{
    if (process.env.GUIDE_SHOT) {
      await page.evaluate(()=>window.scrollTo(0,0));
      await client.shot(path.resolve('.work',key+'.png'));
    }
  };
  const download = async s=>{
    const [file]=await Promise.all([page.waitForEvent('download'), click(s)]);
    const stream=await file.createReadStream();
    const chunks=[];
    for await (const chunk of stream) chunks.push(chunk);
    return Buffer.concat(chunks).toString('utf8');
  };
  const load = async state=>{
    await page.setInputFiles('#stateFile',{name:'progress.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify(state))});
  };
  page.on('dialog',dialog=>dialog.accept());
  await page.setViewportSize({width:1280,height:960});
  await go('index.html#projects');
  await page.reload();
  await click('nav a[href="#connect"]');
  assert.match(await text('#connectionResult'),/미확인 3건.*설치 버전/);
  await page.locator('#connection input').first().check();
  assert.match(await text('#connectionResult'),/미확인 2건.*작업 공간 ID/);
  await click('nav a[href="#execute"]');
  await click('#execute form button');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'request');
  await page.fill('#request','TEST-003');
  await click('#execute form button');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'original');
  await page.fill('#original','입력 확인');
  await page.fill('#criteria','승인 근거\n\n  승인 근거 ');
  await click('#execute form button');
  assert.match(await text('#error'),/1행과 3행이 중복/);
  assert.equal(await page.getAttribute('#criteria','aria-invalid'),'true');
  assert(await page.isHidden('#preview'));
  await page.fill('#criteria','승인 근거\n적용 상태');
  assert.equal(await page.getAttribute('#criteria','aria-invalid'),null);
  assert(await page.isVisible('#preview'));
  await page.fill('#criteria','\n승인 근거\n\n  '+'승인 근거'.normalize('NFD'));
  await click('#execute form button');
  assert.match(await text('#error'),/2행과 4행이 중복/);
  assert.equal(await page.evaluate(()=>document.activeElement.id),'criteria');
  const draft=JSON.parse(await download('#save'));
  assert.equal(draft.session,null);
  await load(draft);
  await page.waitForFunction(()=>document.getElementById('notice').textContent.includes('불러왔습니다'));
  assert.match(await text('#hint'),/2행과 4행이 중복/);
  assert(await page.isHidden('#preview'));
  await go('index.html#projects');
  await page.reload();
  await click('[data-open="1"]');
  assert.match(await text('#setup .role-panel:visible'),/Contract.*초기 설정/);
  await click('nav a[href="#commands"]');
  assert.match(await text('#commands .role-panel:visible'),/Contract/);
  await click('#commands [data-role="0"]');
  assert.match(await text('#commands .role-panel:visible'),/Planning/);
  await click('nav a[href="#pilot"]');
  await click('#judge');
  assert(await page.isHidden('#useSample'));
  async function launch(second) {
    await page.locator('#quiz select').first().selectOption('PASS');
    await page.locator('#quiz select').last().selectOption(second);
    await click('#judge');
    await shot('pilot');
    await click('#useSample');
    await page.waitForSelector('#output:visible');
    assert.match(await text('#output'),/인수 조건/);
    assert.match(await download('#download'),/READ-00/);
    await shot('execute');
    await click('#start');
    await page.waitForSelector('#prefill');
    await click('#advance');
    assert.match(await text('#decision'),/근거/);
    await click('#prefill');
    await click('#advance');
    assert.match(await text('#taskText'),/Contract/);
    await click('#prefill');
  }
  await launch('PASS');
  await shot('review');
  assert.match(await download('#taskDownload'),/RUN-001/);
  await click('#advance');
  await click('#advance');
  assert.match(await text('#decision'),/근거/);
  await page.fill('#note','대조 근거 추가 필요');
  await select('#verdict','FAIL');
  await click('#advance');
  assert.match(await text('#state'),/반려/);
  const rejected=JSON.parse(await download('#save'));
  await page.reload();
  await load(rejected);
  await page.waitForSelector('#session:visible');
  assert.match(await text('#state'),/반려/);
  assert.equal(await page.inputValue('#note'),'대조 근거 추가 필요');
  assert.equal(await page.inputValue('#verdict'),'FAIL');
  await page.locator('#timeline button').nth(1).click();
  await page.locator('#record textarea').first().fill('원문 1문단에서 실행 명령을 다시 확인함');
  const editing=JSON.parse(await download('#save'));
  await page.reload();
  await load(editing);
  await page.waitForSelector('#session:visible');
  assert.equal(await page.locator('#record textarea').first().inputValue(),'원문 1문단에서 실행 명령을 다시 확인함');
  await click('#advance');
  assert.equal(await page.inputValue('#verdict'),'NOT_RUN');
  await page.fill('#note','원문과 각 문단을 다시 대조했습니다.');
  await select('#verdict','PASS');
  await click('#advance');
  assert.match(await text('#state'),/검증 완료/);
  assert.match(await download('#reportDownload'),/원문과 각 문단/);
  const saved=JSON.parse(await download('#save'));
  assert.equal(saved.session.done,true);
  await page.reload();
  await load(saved);
  await page.waitForSelector('#session:visible');
  assert.doesNotMatch(await text('#state'),/검증 완료/);
  assert.match(await page.inputValue('#note'),/각 문단/);
  assert.equal(await page.inputValue('#verdict'),'NOT_RUN');
  await select('#verdict','PASS');
  await click('#advance');
  assert.match(await text('#state'),/검증 완료/);
  await load({...saved,step:'../invalid'});
  await page.waitForFunction(()=>document.getElementById('notice').textContent.includes('실패'));
  assert.match(await text('#state'),/검증 완료/);
  for (const [changed,reason] of [
    [{...saved,version:999},'저장 버전'],
    [{...saved,profile:['wrong']},'역할 구성'],
    [{...saved,session:false},'회차 기록'],
    [{...saved,session:{...saved.session,round:'RUN-002'}},'회차 정보'],
    [{...saved,session:{...saved.session,text:'PRIVATE-MISMATCH'}},'요청문과 입력'],
  ]) {
    await load(changed);
    await page.waitForFunction(reason=>document.getElementById('notice').textContent.includes(reason),reason);
    assert.doesNotMatch(await text('#notice'),/PRIVATE-MISMATCH/);
    assert.match(await text('#state'),/검증 완료/);
    assert.equal(await page.inputValue('#verdict'),'PASS');
  }
  await page.setInputFiles('#stateFile',{name:'broken.json',mimeType:'application/json',buffer:Buffer.from('{')});
  await page.waitForFunction(()=>document.getElementById('notice').textContent.includes('JSON을 읽을 수 없습니다'));
  assert.match(await text('#state'),/검증 완료/);
  await click('nav a[href="#execute"]');
  await page.fill('#original','새 원문 PRIVATE-RECHECK');
  assert.match(await text('#output'),/PRIVATE-RECHECK/);
  await click('nav a[href="#resume"]');
  assert.match(await text('#state'),/STALE/);
  assert(await page.isDisabled('#advance'));
  await click('#again');
  assert.equal(await page.inputValue('#previous'),'RUN-001');
  await click('#start');
  await page.waitForSelector('#session:visible');
  assert.match(await text('#sessionTitle'),/RUN-002/);
  assert.match(await text('#history'),/RUN-001/);
  await click('nav a[href="#pilot"]');
  await page.locator('#samples button').last().click();
  await launch('FAIL');
  await page.locator('#record select').last().selectOption('PASS');
  await click('#advance');
  assert.match(await text('#decision'),/다른 PASS/);
  await page.locator('#record select').last().selectOption('FAIL');
  await click('#advance');
  assert.match(await text('#decision'),/완료 보류.*\n.*FAIL/);
  assert(await page.isDisabled('#advance'));
  await shot('blocked');
  await click('#session a[href="#manual"]');
  assert.match(await text('#manualText'),/실행 보류/);
  await select('#recovery',{index:2});
  await page.fill('#recoveryNote','PRIVATE-RECOVERY 종료 확인');
  assert.match(await download('#manualDownload'),/기대 결과 · FAIL/);
  await page.emulateMedia({media:'print'});
  assert.doesNotMatch(await text('body'), /PRIVATE-RECOVERY|PRIVATE-RECHECK/);
  assert.equal(await page.locator('#commands .role-panel:visible').count(),2);
  await page.emulateMedia({media:'screen'});
  console.log('실습·인계·검증·저장/복원·회차·복구 PASS');
}
module.exports=runWorkflow;
