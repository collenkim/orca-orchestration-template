'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

// 합성 주문 정책 한 건을 새 브라우저 컨텍스트에서 인계하고 반려 기록을 다시 읽는다.
module.exports = async function policyHandoff({source, criteria, consumption, independentCheck}) {
  const state = JSON.parse(fs.readFileSync(path.join(process.env.LOCALAPPDATA,
    'AgentBrowserRuntime', 'state.json'), 'utf8'));
  const runtime = require(path.join(state.release, 'automation-client.cjs'));
  const client = await runtime.open(path.resolve(__dirname, '../docs'));
  const {page, context, go, errors} = client;
  const checks = criteria.map(c => c.id + ' ' + c.description);
  const note = '거부 시 주문 상태 보존 근거 재확인 요청 · ' + consumption;
  const download = async selector => {
    const [file] = await Promise.all([page.waitForEvent('download'), page.click(selector)]);
    const chunks = [];
    for await (const part of await file.createReadStream()) chunks.push(part);
    return Buffer.concat(chunks).toString('utf8');
  };
  try {
    const unexpected = [];
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.hostname === '127.0.0.1' && !url.search &&
          /\/(index\.html|assets\/(guide\.svg|app\.js|style\.css))$/.test(url.pathname)) return route.continue();
      unexpected.push(url.href);
      return route.abort();
    });
    page.setDefaultTimeout(5000);
    await go('index.html#execute');
    assert.deepEqual(unexpected, []);
    await page.selectOption('#mode', 'VERIFY_ONLY');
    await page.fill('#request', 'ORDER-001');
    await page.fill('#original', source);
    await page.fill('#criteria', checks.join('\n'));
    await page.click('#start');
    await page.fill('#note', '주문 취소 권한과 거부 시 상태 보존만 확인 · ' + consumption);
    await page.click('#advance');
    const handoff = await download('#taskDownload');
    assert.ok(handoff.includes(source) && handoff.includes(consumption));
    for (const check of checks) assert.ok(handoff.includes(check));
    const rows = page.locator('#record textarea');
    assert.equal(await rows.count(), 2);
    const evidence = ['TC-1 본인 취소', 'TC-2 타인 거부와 상태 보존'].map(label => label + ' · ' + independentCheck);
    for (let i = 0; i < checks.length; i++) {
      await page.locator('#record select').nth(i).selectOption('PASS');
      await rows.nth(i).fill(evidence[i]);
    }
    await page.click('#advance');
    await page.selectOption('#verdict', 'FAIL');
    await page.fill('#note', note);
    await page.click('#advance');
    assert.match(await page.innerText('#state'), /반려/);
    const saved = JSON.parse(await download('#save'));
    assert.equal(saved.session.done, false);
    assert.deepEqual(saved.session.records[1].rows.map(row => row.evidence), evidence);
    await page.reload();
    await page.setInputFiles('#stateFile', {name:'order.json', mimeType:'application/json',
      buffer: Buffer.from(JSON.stringify(saved))});
    await page.waitForSelector('#session:visible');
    assert.match(await page.innerText('#state'), /반려/);
    assert.equal(await page.inputValue('#verdict'), 'FAIL');
    assert.equal(await page.inputValue('#note'), note);
    await page.click('#session details:has(#frozen) summary');
    assert.equal(await page.textContent('#frozen'), saved.session.text);
    assert.ok(saved.session.text.includes(source));
    await page.locator('#timeline button').nth(1).click();
    assert.equal(await download('#taskDownload'), handoff);
    for (let i = 0; i < checks.length; i++) assert.equal(await rows.nth(i).inputValue(), evidence[i]);
    await rows.last().fill(evidence[1] + ' · 상태 비교 보완');
    await page.click('#advance');
    assert.equal(await page.inputValue('#verdict'), 'NOT_RUN');
    assert.equal(await page.inputValue('#note'), '');
    assert.deepEqual(unexpected, []);
    assert.deepEqual(errors, []);
  } finally {
    await client.close();
  }
};
