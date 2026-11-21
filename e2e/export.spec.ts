import { test, expect, type Page } from '@playwright/test'
import { readFile, copyFile } from 'node:fs/promises'
import { stressProject } from './fixtures/stress'

async function setup(page:Page,count=10) {await page.setViewportSize({width:1600,height:1000});await page.emulateMedia({colorScheme:'dark'});await page.goto('/');await page.getByRole('button',{name:/start designing/i}).click();const project=stressProject(count);await page.getByLabel('Import project file').setInputFiles({name:'export.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});await expect(page.locator('.table-node')).toHaveCount(count);await expect(page.locator('.layout-progress')).toHaveCount(0);return project}
async function state(page:Page){return page.evaluate(async()=>{const path='/src/stores/useAppStore.ts';const {useAppStore}=await import(path);const current=useAppStore.getState();return {schema:current.schema,diagram:current.diagram,projectId:current.projectId,past:current.past,future:current.future}})}
async function openMenu(page:Page){const summary=page.getByLabel('Export diagram',{exact:true});if(!await summary.evaluate(element=>element.parentElement!.hasAttribute('open')))await summary.click()}
async function download(page:Page,format:'png'|'svg'){await openMenu(page);const pending=page.waitForEvent('download');await page.getByRole('button',{name:format==='png'?/PNG · full diagram/:/SVG · full diagram/}).click();const result=await pending;return {file:(await result.path())!,name:result.suggestedFilename()}}
async function decodePng(page:Page,buffer:Buffer){expect(buffer.subarray(0,8).toString('hex')).toBe('89504e470d0a1a0a');const width=buffer.readUInt32BE(16);const height=buffer.readUInt32BE(20);const pixels=await page.evaluate(async(base64)=>{const bytes=Uint8Array.from(atob(base64),char=>char.charCodeAt(0));const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/png'}));const canvas=document.createElement('canvas');canvas.width=Math.min(720,bitmap.width);canvas.height=Math.min(180,bitmap.height);const context=canvas.getContext('2d')!;context.drawImage(bitmap,0,0,canvas.width,canvas.height);const rgba=context.getImageData(0,0,canvas.width,canvas.height).data;const colors=new Set<string>();for(let i=0;i<rgba.length;i+=4)colors.add(`${rgba[i]}:${rgba[i+1]}:${rgba[i+2]}:${rgba[i+3]}`);const result={width:bitmap.width,height:bitmap.height,colors:colors.size};bitmap.close();canvas.width=0;canvas.height=0;return result},buffer.toString('base64'));expect(pixels.width).toBe(width);expect(pixels.height).toBe(height);expect(pixels.colors).toBeGreaterThan(30);return {width,height}}

test('repeated PNG and genuine SVG exports preserve the complete model and remain usable',async({page})=>{
  test.setTimeout(90_000);const project=await setup(page);const before=await state(page);const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message))
  for(let repeat=0;repeat<2;repeat++){
    if(repeat===1){await page.getByRole('button',{name:'Appearance settings',exact:true}).click();await page.getByRole('radio',{name:'Light Studio',exact:true}).click();await page.getByRole('button',{name:'Close Appearance settings'}).click();await expect(page.locator('html')).not.toHaveClass(/dark/)}
    const png=await download(page,'png');const dimensions=await decodePng(page,await readFile(png.file));expect(dimensions.width*dimensions.height).toBeLessThanOrEqual(16_000_000)
    await copyFile(png.file,'test-results/export-complete.png')
    await page.evaluate(async()=>{const path='/src/stores/useAppStore.ts';const {useAppStore}=await import(path);if(useAppStore.getState().diagramExportBusy)throw new Error('Export did not release the busy flag.')})
    const svg=await download(page,'svg');const text=await readFile(svg.file,'utf8');const parsed=await page.evaluate(text=>{const doc=new DOMParser().parseFromString(text,'image/svg+xml');return {error:!!doc.querySelector('parsererror'),tables:doc.querySelectorAll('[data-table-id]').length,columns:doc.querySelectorAll('[data-column-id]').length,edges:doc.querySelectorAll('[data-route]').length,foreignObjects:doc.querySelectorAll('foreignObject,image').length,width:Number(doc.documentElement.getAttribute('width')),height:Number(doc.documentElement.getAttribute('height')),names:[...doc.querySelectorAll('[data-table-name]')].map(node=>node.getAttribute('data-table-name'))}},text)
    await copyFile(svg.file,'test-results/export-complete.svg')
    expect(parsed).toMatchObject({error:false,tables:10,columns:80,edges:17,foreignObjects:0});expect(parsed.names).toEqual(project.schema.tables.map(table=>table.name));expect(dimensions).toEqual({width:parsed.width*2,height:parsed.height*2});expect(text).not.toContain('diagram-toolbar')
    const samples=await page.evaluate(async({base64,svg,tables})=>{
      const bytes=Uint8Array.from(atob(base64),char=>char.charCodeAt(0));const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/png'}));const box=new DOMParser().parseFromString(svg,'image/svg+xml').documentElement.getAttribute('viewBox')!.split(' ').map(Number)
      const canvas=document.createElement('canvas');canvas.width=1;canvas.height=1;const context=canvas.getContext('2d')!
      const pixel=(x:number,y:number)=>{context.clearRect(0,0,1,1);context.drawImage(bitmap,Math.round((x-box[0])*2),Math.round((y-box[1])*2),1,1,0,0,1,1);return [...context.getImageData(0,0,1,1).data]}
      const samples=tables.map(table=>({header:pixel(table.position.x+200,table.position.y+6),lastField:pixel(table.position.x+200,table.position.y+44+(table.columns.length-1)*32+6)}));bitmap.close();canvas.width=0;canvas.height=0;return samples
    },{base64:(await readFile(png.file)).toString('base64'),svg:text,tables:project.schema.tables})
    expect(samples).toEqual(project.schema.tables.map(()=>({header:repeat===0?[32,32,35,255]:[244,244,245,255],lastField:repeat===0?[20,20,22,255]:[255,255,255,255]})))
    await page.getByLabel('Search tables').fill('entity_9');await expect(page.getByLabel('Search tables')).toHaveValue('entity_9');await page.getByLabel('Search tables').fill('')
  }
  expect(await state(page)).toEqual(before);expect(errors).toEqual([]);await expect(page.getByLabel('Diagram export status')).toHaveCount(0)
})

test('oversized PNG requires explicit resolution choice and vector SVG remains complete',async({page})=>{
  await setup(page,2);const project=stressProject(2);project.schema.relationships=[];project.schema.tables[1].position={x:18000,y:0}
  await page.getByLabel('Import project file').setInputFiles({name:'oversized.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});await expect(page.locator('.layout-progress')).toHaveCount(0);const before=await state(page)
  await openMenu(page);await page.getByRole('button',{name:/PNG · full diagram/}).click();await expect(page.getByLabel('Diagram export status')).toContainText('working memory')
  const button=page.getByRole('button',{name:/Export lower-resolution PNG/});await expect(button).toBeVisible();expect(await button.innerText()).toMatch(/× · \d+ × \d+/)
  const pending=page.waitForEvent('download');await button.click();const dimensions=await decodePng(page,await readFile((await (await pending).path())!));expect(dimensions.width).toBeLessThanOrEqual(8192)
  const svg=await download(page,'svg');expect(await readFile(svg.file,'utf8')).toContain('entity_1');expect(await state(page)).toEqual(before)
})

test('encoding errors and cancellation release export resources and allow recovery',async({page})=>{
  await setup(page,5);const before=await state(page)
  const downloads:string[]=[];page.on('download',download=>downloads.push(download.suggestedFilename()))
  await page.evaluate(()=>{Object.defineProperty(window,'OffscreenCanvas',{value:undefined,configurable:true});const proto=HTMLCanvasElement.prototype as typeof HTMLCanvasElement.prototype&{originalToBlob:typeof HTMLCanvasElement.prototype.toBlob};proto.originalToBlob=proto.toBlob;proto.toBlob=function(callback){setTimeout(()=>callback(null),400)}})
  await openMenu(page);await page.getByRole('button',{name:/PNG · full diagram/}).click();await expect(page.getByLabel('Diagram export status')).toBeVisible();await expect(page.getByRole('button',{name:/PNG · full diagram/})).toBeDisabled()
  await page.evaluate(()=>{window.dispatchEvent(new CustomEvent('schemagrid:export-diagram',{detail:'png'}));window.dispatchEvent(new CustomEvent('schemagrid:export-diagram',{detail:'svg'}))})
  await page.getByLabel('Search tables').fill('responsive');await expect(page.getByLabel('Search tables')).toHaveValue('responsive');await page.getByLabel('Search tables').fill('')
  await expect(page.getByLabel('Diagram export status')).toContainText('could not encode');await expect(page.getByRole('button',{name:/PNG · full diagram/})).toBeEnabled()
  await page.evaluate(()=>{const proto=HTMLCanvasElement.prototype as typeof HTMLCanvasElement.prototype&{originalToBlob:typeof HTMLCanvasElement.prototype.toBlob};proto.toBlob=proto.originalToBlob})
  const recovered=await download(page,'png');await decodePng(page,await readFile(recovered.file))
  await page.evaluate(()=>{const proto=HTMLCanvasElement.prototype as typeof HTMLCanvasElement.prototype&{originalToBlob:typeof HTMLCanvasElement.prototype.toBlob};proto.toBlob=function(callback){setTimeout(()=>this.originalToBlob(callback,'image/png'),700)}})
  await openMenu(page);await page.getByRole('button',{name:/PNG · full diagram/}).click();await page.getByRole('button',{name:'Cancel export',exact:true}).click();await expect(page.getByLabel('Diagram export status')).toHaveCount(0)
  await page.evaluate(()=>{const proto=HTMLCanvasElement.prototype as typeof HTMLCanvasElement.prototype&{originalToBlob:typeof HTMLCanvasElement.prototype.toBlob};proto.toBlob=proto.originalToBlob})
  await download(page,'svg');expect(await state(page)).toEqual(before);expect(downloads).toHaveLength(2)
})
