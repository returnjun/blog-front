import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {join} from 'node:path';
const {BLOG_PREVIEW_URL: base, STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password, PLAYWRIGHT_PATH, BROWSER_EXECUTABLE, QA_OUT, STUDIO_EDITOR_ISOLATED} = process.env;
if (base !== 'http://127.0.0.1:15173' || username !== 'editor-qa' || !password || STUDIO_EDITOR_ISOLATED !== 'yes') throw Error('仅允许独立验收环境');
const {chromium} = createRequire(import.meta.url)(PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({executablePath:BROWSER_EXECUTABLE});
try {
  const ctx = await browser.newContext({baseURL:base,locale:'zh-CN',viewport:{width:1440,height:900}});
  const guest = await browser.newContext({baseURL:base});
  const errors = [];
  ctx.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
  const call = async (path, opts={}) => {
    const r = await ctx.request.fetch('/api/v1/admin'+path,{headers:{'X-Blog-Request':'1'},...opts});
    const body = await r.json();
    assert.equal(r.status(),200,body.info);
    return body.data;
  };
  const post = (path,data) => call(path,{method:'POST',data});
  assert.equal((await post('/session',{username,password})).username,username);
  const a = await post('/articles',{title:'并发保存测试',bodyMarkdown:'原始正文',visibility:'PUBLIC',articleType:'TECH'});
  const path = '/articles/'+a.id;
  const published = await post(path+'/publish',{version:a.version});
  const pic = await call('/media',{method:'POST',multipart:{file:{name:'未发表的照片.webp',mimeType:'image/webp',buffer:await (await ctx.request.get('/assets/stamps.webp')).body()}}});
  const visibility = async () => (await guest.request.get('/media/'+pic.id)).status();
  assert.equal(await visibility(),404);
  const [editor,other] = await Promise.all([ctx.newPage(),ctx.newPage()]);
  for(const p of [editor,other]){
    p.setDefaultTimeout(9000);
    await p.goto('/admin'+path);
    await p.locator('[name=title]').waitFor();
  }
  const save = async p => {
    const [r] = await Promise.all([p.waitForResponse(r=>r.request().method()==='PUT' && r.url().endsWith('/admin'+path)),p.getByRole('button',{name:'保存修改',exact:true}).click()]);
    return r.status();
  };
  await other.locator('[name=title]').fill('新版本');
  assert.equal(await save(other),200);
  const withPicture='原始正文\n\n![配图](/media/'+pic.id+'#image)';
  const addImage = async p => {
    await p.getByRole('button',{name:'Markdown 源码'}).click();
    await p.locator('textarea[name=bodyMarkdown]').fill(withPicture);
    const [status] = await Promise.all([save(p), p.locator('.sf-dialog .sf-confirm').click()]);
    return status;
  };
  assert.equal(await addImage(editor),409);
  const after=await call(path);
  assert.equal(after.version,published.version+1);
  assert.equal(after.bodyMarkdown,'原始正文');
  assert.equal(after.title,'新版本');
  await editor.getByText(/核对服务器版本 \d+/).waitFor();
  if(QA_OUT) await editor.screenshot({path:join(QA_OUT,'media-conflict.png')});
  const status = await visibility();
  console.log('文章',a.id,'媒体',pic.id,'过期版本保存 409，游客读取',status);
  assert.equal(status,404);
  assert.equal(await addImage(other),200);
  assert.equal(await visibility(),200);
  assert.equal((await call(path)).bodyMarkdown,withPicture);
  // 新稿发布：取消授权时保留私密；再次确认时只提交一次发布请求。
  const cover = await call('/media',{method:'POST',multipart:{file:{name:'草稿封面.webp',mimeType:'image/webp',
    buffer:await (await ctx.request.get('/assets/stamps.webp')).body()}}});
  const draft = await post('/articles',{title:'谨慎发布',bodyMarkdown:'草稿封面与配图',visibility:'PUBLIC',
    articleType:'DIARY',coverMediaId:cover.id});
  const issue = ctx.pages()[1];
  await issue.goto('/admin/articles/'+draft.id);
  const publish = issue.getByRole('button',{name:'发布',exact:true});
  const writes = [];
  issue.on('request',r=>{
    if (r.method() !== 'GET' && r.url().includes('/admin/')) writes.push(new URL(r.url()).pathname);
  });
  await publish.click();
  await issue.locator('.sf-dialog .sf-cancel').click();
  await issue.getByText('已取消本次操作。').waitFor();
  assert.equal((await guest.request.get('/media/'+cover.id)).status(),404);
  assert.deepEqual(writes,[]);
  const endpoint = '/api/v1/admin/articles/'+draft.id+'/publish';
  await publish.click();
  const [res] = await Promise.all([issue.waitForResponse(r=>r.url().endsWith(endpoint)),issue.locator('.sf-dialog .sf-confirm').click()]);
  assert.equal(res.status(),200);
  assert.deepEqual(res.request().postDataJSON().publicMedia,[cover.id]);
  assert.deepEqual(writes,[endpoint]);
  assert.equal((await guest.request.get('/media/'+cover.id)).status(),200);
  assert.equal((await guest.request.get('/api/v1/articles/'+draft.slug)).status(),200);
  console.log('草稿',draft.id,'封面',cover.id,'取消时 404，确认发布一次，游客读取 200');
  assert.deepEqual(errors,[]);
  console.log('新版本保存 200，游客读取 200');
} finally { await browser.close(); }
