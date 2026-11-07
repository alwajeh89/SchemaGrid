import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import type { SchemaProject, Table } from '../src/models/schema'
import { loadExample, rendered } from './helpers/diagram'

const provenance={jsonPath:'$',ruleId:'USER_CREATED',reason:'Explicit test model.',explanation:'Manual routing regression fixture.',confidence:'high' as const,warnings:[],alternatives:[],confirmed:true}
function table(name:string,x:number,y:number):Table { return {id:name,name,position:{x,y},columns:['id','parent_id','name'].map((column,index)=>({id:`${name}_${column}`,name:column,dataType:'integer',nullable:false,unique:index===0,primaryKey:index===0,provenance})),indexes:[],provenance} }
function project(cage=false):SchemaProject {
  const timestamp='2026-10-14T00:00:00Z'
  return {format:'schemagrid-project',formatVersion:1,id:cage?'drag-cage':'drag-pair',name:'Drag repair',jsonInput:'{}',dialect:'postgresql',snapshots:[],updatedAt:timestamp,diagram:{layoutDirection:'balanced',nodeSpacing:88,edgeClearance:24,relationshipLabels:true,grid:true},schema:{version:1,id:'drag-model',name:'Drag model',metadata:{createdAt:timestamp,updatedAt:timestamp,sourceHash:'drag'},warnings:[],tables:cage?[table('source',1200,600),table('target',1550,400),table('left',64,400),table('right',736,400),table('above',400,232),table('below',400,568)]:[table('source',0,0),table('target',500,0)],relationships:[{id:'fk',name:'fk_source_target',sourceTableId:'source',sourceColumnId:'source_parent_id',targetTableId:'target',targetColumnId:'target_id',cardinality:'one-to-many',provenance}]}}
}
async function start(page:Page) { await page.goto('/');await page.getByRole('button',{name:/start designing/i}).click() }
async function importFixture(page:Page,fixture:SchemaProject) { await page.getByLabel('Import project file').setInputFiles({name:'drag.schemagrid.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(fixture))});await expect(page.locator('.layout-progress')).toHaveCount(0);await expect(page.locator('.table-node')).toHaveCount(fixture.schema.tables.length);await page.getByRole('button',{name:'Reset view',exact:true}).click();await page.waitForTimeout(300) }
async function exported(page:Page) {
  const menu=page.locator('.export-menu');if(!(await menu.evaluate(element=>element.hasAttribute('open'))))await menu.locator('summary').click()
  const pending=page.waitForEvent('download');await page.getByRole('button',{name:/Project JSON/}).click();const download=await pending
  const result=JSON.parse(await readFile((await download.path())!,'utf8')) as SchemaProject
  await menu.locator('summary').click();return result
}
async function beginMove(page:Page,id:string,desired:{x:number;y:number}) {
  const points=await page.evaluate(({id,desired})=>{
    const node=document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!
    const heading=node.querySelector('.table-node-head')!.getBoundingClientRect();const position=new DOMMatrix(node.style.transform);const zoom=new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')!).transform).a
    const start={x:heading.x+heading.width/2,y:heading.y+heading.height/2}
    return {start,end:{x:start.x+(desired.x-position.e)*zoom,y:start.y+(desired.y-position.f)*zoom}}
  },{id,desired})
  await page.mouse.move(points.start.x,points.start.y);await page.mouse.down();await page.mouse.move(points.end.x,points.end.y,{steps:18})
  // Auto-pan changes screen coordinates during a long gesture. Keep the intended model-space drop fixed.
  let pointer=points.end
  for(let attempt=0;attempt<4;attempt++) {
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
    const correction=await page.evaluate(({id,desired,pointer})=>{const node=document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;const position=new DOMMatrix(node.style.transform);const zoom=new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')!).transform).a;return {distance:Math.hypot(position.e-desired.x,position.f-desired.y),x:pointer.x+(desired.x-position.e)*zoom,y:pointer.y+(desired.y-position.f)*zoom}},{id,desired,pointer})
    if(correction.distance<1)break
    await page.mouse.move(correction.x,correction.y,{steps:4})
    pointer=correction
  }
}
async function geometry(page:Page) {
  return page.evaluate(()=>{
    const nodes=[...document.querySelectorAll('.react-flow__node')].map(node=>node.getBoundingClientRect());let overlaps=0;let intersections=0
    for(let a=0;a<nodes.length;a++)for(let b=a+1;b<nodes.length;b++)if(nodes[a].left<nodes[b].right-2&&nodes[b].left<nodes[a].right-2&&nodes[a].top<nodes[b].bottom-2&&nodes[b].top<nodes[a].bottom-2)overlaps++
    for(const path of document.querySelectorAll<SVGPathElement>('.relationship-path')){const length=path.getTotalLength();const matrix=path.getScreenCTM();if(!matrix)continue;for(let i=1;i<Math.ceil(length/3);i++){const point=path.getPointAtLength(i*3).matrixTransform(matrix);if(nodes.some(node=>point.x>node.left+2&&point.x<node.right-2&&point.y>node.top+2&&point.y<node.bottom-2)){intersections++;break}}}
    return {overlaps,intersections}
  })
}

test('generation, navigation and restoration do not show a drag warning and controls have safe areas',async({page})=>{
  test.setTimeout(60_000);await page.setViewportSize({width:1600,height:1000});await start(page);await loadExample(page,'commerce')
  // Ready when the layout has finished and the canvas matches the store; on the dev server the first
  // load also fetches Monaco's JSON language chunk (measured at 5 s under load) on the same thread.
  await rendered(page);await expect(page.locator('.table-node')).toHaveCount(6);await expect(page.locator('.relationship-path')).toHaveCount(5)
  await expect(page.locator('.drag-warning,.routing-notice')).toHaveCount(0);expect(await geometry(page)).toEqual({overlaps:0,intersections:0})
  const safeAreas=await page.evaluate(()=>{const canvas=document.querySelector('.flow-wrap .react-flow')!.getBoundingClientRect();const toolbar=document.querySelector('.diagram-toolbar')!.getBoundingClientRect();const controls=document.querySelector('.canvas-navigation')!.getBoundingClientRect();const selected=document.querySelector('.table-node.selected')!.getBoundingClientRect();return {toolbar:toolbar.bottom<=canvas.top,controls:controls.top>=canvas.bottom,selected:selected.top>=canvas.top&&selected.bottom<=canvas.bottom}})
  expect(safeAreas).toEqual({toolbar:true,controls:true,selected:true})
  await page.getByRole('button',{name:'Zoom in',exact:true}).click();await page.getByRole('button',{name:'Zoom out',exact:true}).click();await expect(page.locator('.drag-warning')).toHaveCount(0)
  const canvas=await page.locator('.react-flow__pane').boundingBox();expect(canvas).not.toBeNull()
  await page.mouse.move(canvas!.x+25,canvas!.y+25);await page.mouse.down();await page.mouse.move(canvas!.x+60,canvas!.y+55,{steps:6});await page.mouse.up()
  await expect(page.locator('.drag-warning')).toHaveCount(0);await page.getByRole('button',{name:'Reset view',exact:true}).click();await page.waitForTimeout(300)
  await page.screenshot({path:'test-results/repair-generation.png',fullPage:true,animations:'disabled'})
  await expect(page.locator('.save-indicator')).toHaveText('Saved locally');await page.reload();await expect(page.locator('.relationship-path')).toHaveCount(5);await expect(page.locator('.drag-warning,.routing-notice')).toHaveCount(0)
})

test('overlapping drops highlight collisions and snap only the dragged table without a warning',async({page})=>{
  await page.setViewportSize({width:1600,height:1000});await start(page);const fixture=project();await importFixture(page,fixture)
  const beforePath=await page.locator('.relationship-path').getAttribute('d')
  await beginMove(page,'source',{x:500,y:0});await expect(page.locator('.table-node.collision')).toHaveCount(2);await expect(page.locator('.drag-warning')).toHaveCount(0)
  await page.screenshot({path:'test-results/repair-drag-collision.png',fullPage:true,animations:'disabled'});await page.mouse.up()
  await expect(page.locator('.table-node.collision')).toHaveCount(0);await expect(page.locator('.drag-warning')).toHaveCount(0)
  await expect(page.locator('.relationship-path')).toHaveCount(1);await expect.poll(()=>page.locator('.relationship-path').getAttribute('d')).not.toBe(beforePath)
  expect(await geometry(page)).toEqual({overlaps:0,intersections:0});const result=await exported(page)
  expect(result.schema.tables[1]).toEqual(fixture.schema.tables[1]);expect(result.schema.tables[0].position).not.toEqual({x:500,y:0})
  await page.screenshot({path:'test-results/repair-drag-snapped.png',fullPage:true,animations:'disabled'})
  await page.getByRole('button',{name:'Undo',exact:true}).click();expect((await exported(page)).schema.tables.map(table=>table.position)).toEqual(fixture.schema.tables.map(table=>table.position))
})

test('only unresolved manual moves offer local repair, undo and dismissal; Auto Layout completes repair',async({page})=>{
  test.setTimeout(90_000);await page.setViewportSize({width:1600,height:1000});await start(page);const fixture=project(true);await importFixture(page,fixture)
  await expect(page.locator('.drag-warning')).toHaveCount(0);const original=(await exported(page)).schema
  await beginMove(page,'source',{x:400,y:400});await expect(page.locator('.drag-warning')).toHaveCount(0);await page.mouse.up()
  await expect(page.getByLabel('Move conflict')).toBeVisible()
  await page.getByRole('button',{name:'Undo Move',exact:true}).click();await expect(page.locator('.drag-warning')).toHaveCount(0)
  expect((await exported(page)).schema.tables.map(table=>table.position)).toEqual(original.tables.map(table=>table.position))
  await beginMove(page,'source',{x:400,y:400});await page.mouse.up();await expect(page.getByLabel('Move conflict')).toBeVisible();await page.screenshot({path:'test-results/repair-unresolved-move.png',fullPage:true,animations:'disabled'})
  await page.getByRole('button',{name:'Fix Automatically',exact:true}).click();await expect(page.locator('.drag-warning')).toHaveCount(0);await expect(page.locator('.relationship-path')).toHaveCount(1)
  const fixed=await exported(page);expect(fixed.schema.tables.slice(1)).toEqual(original.tables.slice(1));expect(fixed.schema.relationships).toEqual(original.relationships);expect(await geometry(page)).toEqual({overlaps:0,intersections:0})
  await page.screenshot({path:'test-results/repair-local-fix.png',fullPage:true,animations:'disabled'})
  // Return to the original source location, then exercise dismiss and complete Auto Layout repair.
  await page.getByRole('button',{name:'Undo',exact:true}).click();await expect(page.locator('.drag-warning')).toHaveCount(0)
  await page.getByRole('button',{name:'Reset view',exact:true}).click();await page.waitForTimeout(300)
  await page.getByLabel('Search tables').fill('source');await page.getByLabel('Search tables').press('Enter');await page.getByRole('button',{name:'Clear table focus',exact:true}).click();await page.getByRole('button',{name:'Reset view',exact:true}).click();await page.waitForTimeout(300)
  await beginMove(page,'source',{x:1200,y:600});await page.mouse.up();await page.getByRole('button',{name:'Reset view',exact:true}).click();await page.waitForTimeout(300)
  await beginMove(page,'source',{x:400,y:400});await page.mouse.up();await expect(page.getByLabel('Move conflict')).toBeVisible();await page.getByRole('button',{name:'Dismiss',exact:true}).click();await expect(page.locator('.drag-warning')).toHaveCount(0)
  await page.getByLabel('Diagram display settings').click();await page.getByLabel('Routing diagnostics').click();await expect(page.locator('.diagram-diagnostics')).toContainText('Blocked connections');await page.getByLabel('Diagram display settings').click()
  await page.getByRole('button',{name:'Auto layout',exact:true}).click();await expect(page.locator('.toast')).toContainText('Balanced layout applied.');await expect(page.locator('.relationship-path')).toHaveCount(1)
  await expect(page.locator('.drag-warning')).toHaveCount(0);expect(await geometry(page)).toEqual({overlaps:0,intersections:0})
})
