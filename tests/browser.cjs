'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const state = JSON.parse(fs.readFileSync(path.join(process.env.LOCALAPPDATA,
  'AgentBrowserRuntime', 'state.json'), 'utf8'));
const runtime = require(path.join(state.release, 'automation-client.cjs'));
const steps = ['projects','connect','setup','commands','pilot','execute','resume','manual'];
const root = path.resolve(__dirname, '../docs');

async function test() {
  const client = await runtime.open(root);
  const {page, context, go, errors} = client;
  const unexpected = [];
  try {
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.hostname === '127.0.0.1' && !url.search && /\/(index\.html|assets\/(guide\.svg|app\.js|style\.css))$/.test(url.pathname))
        return route.continue();
      unexpected.push(url.href);
      return route.abort();
    });
    page.setDefaultTimeout(4000);
    const visible = async key => {
      await page.locator('#'+key).waitFor({state:'visible'});
      assert.equal(await page.locator('section:visible').count(), 1);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    };
    const fill = async () => {
      await page.fill('#request','READ-004');
      await page.fill('#original','<img src=x onerror=alert(1)> PRIVATE-FORM');
      await page.click('form button');
      assert.match(await page.innerText('#output'), /<img src=x/);
      assert.equal(await page.locator('#output *').count(),0);
      assert(!page.url().includes('PRIVATE-FORM'));
    };
    await go('index.html');
    await context.grantPermissions(['clipboard-read','clipboard-write'], {origin:new URL(page.url()).origin});
    if (process.argv.includes('--variant')) {
      assert.equal(await page.locator('aside>a').count(),0);
      assert.equal(await page.locator('a[href*="examples/platform"]').count(),0);
      await page.click('nav a[href="#execute"]');
      await fill();
      assert.match(await page.innerText('#output'),/새 검토자.*second \(guide\)/);
      assert.deepEqual(unexpected,[]);
      assert.deepEqual(errors,[]);
      console.log('AC-10 변경 사본 요청문 PASS');
      return;
    }
    for (const width of [1440,1280,1100,1024]) {
      await page.setViewportSize({width,height:960});
      await go('index.html#projects');
      await page.reload();
      await visible('projects');
      assert(await page.locator('.hero img').evaluate(img => img.complete && img.naturalWidth > 0));
      assert.doesNotMatch(await page.innerText('body'),/NOTICE-001|user-web|notification-api/);
      if (process.env.GUIDE_SHOT) await client.shot(path.resolve('.work',width+'.png'));
      await page.click('.hero a');
      await visible('pilot');
      await page.goBack();
      await visible('projects');
      for (const step of steps.slice(1)) {
        await page.click('#next');
        await visible(step);
      }
      await page.click('#prev');
      await visible('resume');
      for (const [hash,key] of [['orchestration','connect'],['example','pilot'],['commands','commands']]) {
        await go('index.html#'+hash);
        await visible(key);
      }
      const first = page.locator('#commands .copy').first();
      await first.click();
      await page.waitForFunction(() => document.querySelector('#commands .copy').textContent === '복사됨');
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()),await page.locator('#commands pre').first().textContent());
      await page.evaluate(() => Object.defineProperty(navigator,'clipboard',{value:null, configurable:true}));
      await first.click();
      assert.equal(await page.evaluate(() => getSelection().toString()),await page.locator('#commands pre').first().textContent());
      await page.evaluate(() => delete navigator.clipboard);
      await go('index.html#execute');
      await visible('execute');
      assert.deepEqual(await page.locator('#mode option').evaluateAll(list => list.map(o=>o.value)),['VERIFY_ONLY','PLAN_ONLY']);
      for (const [id,round] of [['../BAD',''],['READ-004','../RUN-001'],['READ-004','RUN-000']]) {
        await page.fill('#request',id);
        await page.fill('#previous',round);
        await page.click('form button');
        assert.match(await page.innerText('#error'), round ? /이전 회차/ : /요청 ID/);
        assert(await page.isHidden('#preview'));
      }
      await page.fill('#previous','RUN-001');
      await fill();
      assert.match(await page.innerText('#output'),/VERIFY_ONLY.*게시 금지/);
      await page.click('#preview .copy');
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()),await page.textContent('#output'));
      for (const assign of ['MANUAL','HYBRID']) {
        await page.selectOption('#assignment', assign);
        await page.click('form button');
        assert.match(await page.innerText('#error'),/담당/);
        await page.locator('#targets input').last().check();
        await page.click('form button');
        assert.doesNotMatch(await page.innerText('#output'), /Planning/);
      }
      await page.selectOption('#scope',{index:2});
      await page.selectOption('#mode','PLAN_ONLY');
      assert.equal(await page.inputValue('#scope'),'문서');
      assert.equal(await page.inputValue('#assignment'),'AUTO');
      assert(await page.isHidden('#preview'));
      await page.click('form button');
      assert.match(await page.innerText('#output'),/계획과 초안/);
      await page.emulateMedia({media:'print'});
      assert.equal(await page.locator('section:visible').count(),8);
      assert.doesNotMatch(await page.innerText('body'),/PRIVATE-FORM|NOTICE-001|notification-api/);
      const pdf = await page.pdf({format:'A4'});
      assert.equal(pdf.subarray(0,4).toString(),'%PDF');
      await page.emulateMedia({media:'screen'});
      console.log('AC-09',width,'PASS');
    }
    await require('./workflow.cjs')(client);
    await go('examples/platform/index.html#pilot');
    await visible('pilot');
    assert.match(await page.innerText('#pilot'), /NOTICE-001/);
    for (const [index,allowed] of [[0,false],[1,false],[2,true]]) {
      await page.locator('#samples button').nth(index).click();
      const fields=page.locator('#quiz select');
      await fields.nth(0).selectOption('허용');
      for (const i of [1,2]) await fields.nth(i).selectOption(allowed?'허용':'차단');
      await page.click('#judge');
      assert(await page.isVisible('#useSample'));
    }
    await page.click('nav a[href="#execute"]');
    await visible('execute');
    assert.equal(await page.locator('#mode option').count(),9);
    await page.selectOption('#scope',{label:'화면'});
    assert.match(await page.innerText('#targets'),/user-web/);
    assert.doesNotMatch(await page.innerText('#targets'),/notice-api/);
    await page.selectOption('#scope',{label:'요청서'});
    assert.doesNotMatch(await page.innerText('#targets'),/user-web/);
    await page.selectOption('#mode','PUBLISH_ONLY');
    await page.fill('#request','TEST-003');
    await page.fill('#original','공개 요청');
    for (const dest of ['', '문서 PUB-01']) {
      await page.fill('#destination',dest);
      await page.click('form button');
      assert.match(await page.innerText('#error'),/승인/);
      assert.equal(await page.evaluate(()=>document.activeElement.id),dest ? 'approval' : 'destination');
      assert(await page.isHidden('#preview'));
    }
    await page.fill('#approval','공개 승인 기록');
    await page.click('form button');
    assert.match(await page.innerText('#output'),/PUB-01/);
    await page.selectOption('#mode','CONTRACT_ONLY');
    await page.click('form button');
    assert.doesNotMatch(await page.innerText('#output'),/PUB-01|user-web/);
    assert.deepEqual(unexpected,[]);
    assert.deepEqual(errors,[]);
    console.log('AC-08,12 선택 프로필과 외부 요청 0건 PASS');
  } finally {
    await client.close();
  }
}
test().catch(error=>{console.error(error);process.exitCode=1});
