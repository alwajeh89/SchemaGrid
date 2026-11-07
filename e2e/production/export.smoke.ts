import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { stressProject } from '../fixtures/stress'
import { organizationScreenshotProject } from '../fixtures/highDegree'

async function projectState(page:Page){const menu=page.locator('.export-menu');await menu.locator('summary').click();const pending=page.waitForEvent('download');await menu.getByRole('button',{name:/Project JSON/}).click();const data=JSON.parse(await readFile((await (await pending).path())!,'utf8'));await menu.locator('summary').click();return {id:data.id,schema:data.schema,diagram:data.diagram}}

test('built app draws every hub relationship individually, makes room locally and exports them all',async({page})=>{
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));await page.route('https://**',route=>route.abort())
  await page.setViewportSize({width:1600,height:1000});await page.goto('/');await page.getByRole('button',{name:/start designing/i}).click()
  await page.getByLabel('Import project file').setInputFiles({name:'hub.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(organizationScreenshotProject(5,92)))})
  await expect(page.locator('.relationship-path')).toHaveCount(5);await expect(page.locator('.layout-progress')).toHaveCount(0)
  await page.getByLabel('Search tables').fill('organization');await page.getByLabel('Search tables').press('Enter');await page.waitForTimeout(280)
  await expect(page.locator('.connection-bundle, .bundle-panel')).toHaveCount(0)
  const before=await projectState(page)
  const notice=page.getByRole('status',{name:'Crowded relationships'});await expect(notice).toBeVisible();await notice.getByRole('button',{name:'Make room'}).click();await expect(notice).toHaveCount(0)
  const after=await projectState(page);expect(after.schema.relationships).toEqual(before.schema.relationships);expect(after.schema.tables[0].position).toEqual(before.schema.tables[0].position)
  for(const format of ['svg','png'] as const){
    const menu=page.locator('.diagram-export');await menu.locator('summary').click();const pending=page.waitForEvent('download');await menu.getByRole('button',{name:format==='png'?/PNG · full diagram/:/SVG · full diagram/}).click()
    const download=await pending;await download.saveAs(`test-results/production/hub-individual.${format}`)
    const bytes=await readFile((await download.path())!);await menu.locator('summary').click()
    if(format==='svg'){
      const svg=bytes.toString('utf8');expect(svg.match(/data-relationship-id=/g)).toHaveLength(5);expect(svg).toContain('data-relationship-count="5"');expect(svg.match(/data-marker="true" d="M/g)).toHaveLength(5)
      expect(svg).not.toMatch(/data-connection-bundle|data-bundle-mode/)
    }else await page.evaluate(async base64=>{const bitmap=await createImageBitmap(new Blob([Uint8Array.from(atob(base64),char=>char.charCodeAt(0))],{type:'image/png'}));if(bitmap.width<1||bitmap.height<1)throw new Error('Empty PNG');bitmap.close()},bytes.toString('base64'))
  }
  expect(await projectState(page)).toEqual(after)
  await page.screenshot({path:'test-results/production/hub-individual.png',animations:'disabled'})
  expect(errors).toEqual([])
})
test('built production worker exports valid complete PNG/SVG and releases resources',async({page})=>{
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(message.type()==='error')errors.push(message.text())})
  // The complete built workspace must operate without its previous CDN dependency.
  await page.route('https://**',route=>route.abort())
  const external:string[]=[];page.on('request',request=>{if(request.url().startsWith('https://'))external.push(request.url())})
  await page.setViewportSize({width:1600,height:1000});await page.goto('/');await page.getByRole('button',{name:/start designing/i}).click();const project=stressProject(5)
  await page.getByLabel('Import project file').setInputFiles({name:'production.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});await expect(page.locator('.table-node')).toHaveCount(5)
  await expect(page.locator('.json-panel .monaco-editor')).toBeVisible({timeout:30000});await page.getByRole('button',{name:'Toggle SQL output'}).click();await expect(page.locator('.sql-editor .monaco-editor')).toBeVisible({timeout:30000})
  await page.locator('.json-panel .monaco-editor').evaluate(node=>node.setAttribute('data-preserved','yes'))
  await page.locator('.json-panel textarea').first().focus();await page.keyboard.press('Control+k');await page.getByRole('combobox',{name:'Search commands'}).fill('Switch to Midnight Blue');await page.keyboard.press('Enter');await expect(page.locator('html')).toHaveAttribute('data-theme','midnight-blue');await expect(page.locator('.json-panel .monaco-editor')).toHaveAttribute('data-preserved','yes')
  const before=await projectState(page)
  await page.evaluate(()=>{
    const audit={started:0,terminated:0,liveImageUrls:new Set<string>()};(window as unknown as {exportAudit:typeof audit}).exportAudit=audit
    const NativeWorker=Worker;window.Worker=class extends NativeWorker{private png:boolean;constructor(url:string|URL,options?:WorkerOptions){super(url,options);this.png=String(url).includes('diagram-export.worker');if(this.png)audit.started++}terminate(){if(this.png)audit.terminated++;super.terminate()}}
    const create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL);URL.createObjectURL=blob=>{const url=create(blob);if(blob instanceof Blob&&blob.type.startsWith('image/'))audit.liveImageUrls.add(url);return url};URL.revokeObjectURL=url=>{audit.liveImageUrls.delete(url);revoke(url)}
  })
  let pngDimensions:{width:number;height:number}|undefined
  for(const format of ['png','svg'] as const){const menu=page.locator('.diagram-export');await menu.locator('summary').click();const pending=page.waitForEvent('download');await menu.getByRole('button',{name:format==='png'?/PNG · full diagram/:/SVG · full diagram/}).click();const download=await pending;const contents=await readFile((await download.path())!);await download.saveAs(`test-results/production/built-erd.${format}`)
    if(format==='png'){expect(contents.subarray(0,8).toString('hex')).toBe('89504e470d0a1a0a');pngDimensions=await page.evaluate(async(base64)=>{const bytes=Uint8Array.from(atob(base64),char=>char.charCodeAt(0));const image=await createImageBitmap(new Blob([bytes],{type:'image/png'}));const dimensions={width:image.width,height:image.height};image.close();return dimensions},contents.toString('base64'))}
    else {const document=await page.evaluate(text=>{const doc=new DOMParser().parseFromString(text,'image/svg+xml');return {tables:doc.querySelectorAll('[data-table-id]').length,fields:doc.querySelectorAll('[data-column-id]').length,relationships:doc.querySelectorAll('[data-route]').length,error:!!doc.querySelector('parsererror'),foreignObjects:doc.querySelectorAll('foreignObject,image').length,width:Number(doc.documentElement.getAttribute('width')),height:Number(doc.documentElement.getAttribute('height'))}},contents.toString('utf8'));expect(document).toMatchObject({tables:5,fields:40,relationships:7,error:false,foreignObjects:0});expect(pngDimensions).toEqual({width:document.width*2,height:document.height*2})}
    await expect(menu.getByRole('button',{name:/PNG · full diagram/})).toBeEnabled();await menu.locator('summary').click()
  }
  expect(await projectState(page)).toEqual(before)
  const audit=await page.evaluate(()=>{const audit=(window as unknown as {exportAudit:{started:number;terminated:number;liveImageUrls:Set<string>}}).exportAudit;return {started:audit.started,terminated:audit.terminated,liveUrls:audit.liveImageUrls.size}});expect(audit).toEqual({started:2,terminated:2,liveUrls:0})
  expect(external).toEqual([])
  expect(errors).toEqual([])
})
