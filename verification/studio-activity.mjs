import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
const { BLOG_PREVIEW_URL: base, STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password, QA_OUT } = process.env;
if (!base || !username || !password) throw Error('请提供本机验收站点与测试账号');
assert.equal(new URL(base).hostname, '127.0.0.1');
const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE});
try {
  const context = await browser.newContext({baseURL:base, viewport:{width:1536,height:860}, locale:'zh-CN',timezoneId:'Asia/Shanghai'});
  const page = await context.newPage();
  const api = '/api/v1/admin/activity';
  assert.equal((await context.request.get(api)).status(),401);
  const errors = [];
  page.on('pageerror', e=>errors.push(e.message));
  const snap = async name => {
    if (QA_OUT) await page.screenshot({path:join(QA_OUT,'activity-'+name+'.png'),animations:'disabled', fullPage:true});
  };
  const endpoint = url=>page.waitForResponse(r=>r.url()===new URL(url,base).href);
  const initial = endpoint(api);
  await page.goto('/admin/');
  await page.getByLabel('站主账号').fill(username);
  await page.getByLabel('密码',{exact:true}).fill(password);
  await page.getByRole('button',{name:'登录写作台'}).click();
  const response=await initial;
  assert.equal(response.status(),200);
  const {data,code}=await response.json();
  assert.equal(code,'0000');
  const panel=page.locator('.st-activity');
  const cells=panel.locator('.st-heat-cell');
  await cells.first().waitFor();
  assert.equal(await cells.count(),365);
  assert.equal(await cells.first().getAttribute('data-date'),data.startDate);
  assert.equal(await cells.last().getAttribute('data-date'),data.today);
  const total=panel.locator('.st-heat-total');
  const dayCounts=()=>total.locator('strong').allTextContents();
  assert.deepEqual(await dayCounts(),[String(data.total),String(data.activeDays)]);
  assert.equal(await panel.locator('.st-heat-cell:not([data-level="0"])').count(),data.days.length);
  await page.getByRole('radio',{name:'雪天',exact:true}).check();
  await page.waitForFunction(()=>document.querySelectorAll('.st-count strong').length===4 &&
    [...document.querySelectorAll('.st-count strong')].every(e=>/^\d+$/.test(e.textContent)));
  const checkWidth=async width=>{
    await page.setViewportSize({width,height:900});
    const size=await panel.evaluate(el=>{
      const body=el.querySelector('.st-heat-viewport');
      const drafts=document.querySelector('[aria-labelledby="recent-drafts"]').getBoundingClientRect();
      const finished=document.querySelector('[aria-labelledby="recent-finished"]').getBoundingClientRect();
      const card=el.getBoundingClientRect();
      return {screen:document.documentElement.scrollWidth,top:card.y-drafts.bottom,
        left:card.left-drafts.left, bottom:Math.round(card.bottom-finished.bottom),
        w:Math.round(card.width),h:Math.round(card.height),extra:body.scrollWidth-body.clientWidth};
    });
    console.log(width,size);
    assert.equal(size.screen,width);
    assert(size.top>0 && size.top<=24 && Math.abs(size.left)<1);
    if(size.w>460)assert(size.extra<=1);
    const latest=await cells.last().boundingBox();
    const chart=await panel.locator('.st-heat-viewport').boundingBox();
    assert(latest.x>=chart.x-1 && latest.x+latest.width<=chart.x+chart.width+1, '窄屏可见本期最后一天');
  };
  await checkWidth(1536);
  await snap('snow');
  if (data.days.length) {
    const target=data.days.at(-1);
    const active=panel.locator('[data-date="'+target.date+'"]');
    await active.hover();
    assert((await total.innerText()).includes(target.count+' 次操作'));
    await active.click();
    for (const a of target.actions) {
      const line=panel.locator('.st-activity-items li').filter({hasText:a.label});
      assert.equal(await line.locator('b').innerText(),a.count+' 次');
    }
    await snap('detail');
    await active.press('Escape');
    assert(await panel.locator('.st-heat-detail').isHidden());
    await active.press('Home');
    assert(await cells.first().evaluate(b=>document.activeElement===b));
    await cells.first().press('ArrowRight');
    assert(await cells.nth(7).evaluate(b=>document.activeElement===b));
  }
  await page.mouse.move(5,5);
  const year=data.today.slice(0,4);
  const result=endpoint(api+'?year='+year);
  await panel.getByLabel('记录年份').selectOption(year);
  const current=(await (await result).json()).data;
  await panel.locator('[data-date="'+year+'-01-01"]').waitFor();
  await panel.getByLabel('操作类型').selectOption('ARTICLE_');
  const listed=current.days.flatMap(d=>d.actions.filter(a=>a.code.startsWith('ARTICLE_')));
  assert.equal((await dayCounts())[0],String(listed.reduce((x,a)=>x+a.count,0)));
  await page.getByRole('radio',{name:'晴天',exact:true}).check();
  await snap('sun');
  for(const w of [1220,1024,860,768,390,320]) {
    await checkWidth(w);
    if(w===390)await snap('mobile');
  }
  assert.deepEqual(errors,[]);
  console.log('工作台热力图通过',data.startDate,data.endDate,data.total,data.activeDays);
}finally{await browser.close()}
