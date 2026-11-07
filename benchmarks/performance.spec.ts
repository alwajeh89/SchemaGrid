import { test, expect } from '@playwright/test'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { stressProject } from '../e2e/fixtures/stress'

test('records real browser stress benchmarks',async({page})=>{
  const baseline=process.env.EXPORT_BASELINE==='1';const ui=process.env.UI_BENCHMARK==='1';const rows:object[]=[]
  page.on('framenavigated',frame=>{if(frame===page.mainFrame())console.log('Benchmark navigation:',frame.url())})
  if(baseline&&!((await readFile('src/features/erd-editor/exportDiagram.ts','utf8')).includes('html-to-image')))throw new Error('The baseline was captured before implementation. Refusing to overwrite it with measurements of the repaired exporter.')
  await page.setViewportSize({width:1600,height:1000});await page.goto('/');await page.getByRole('button',{name:/start designing/i}).click()
  for(const count of [10,25,50,100]) {
    const project=stressProject(count);const start=Date.now()
    await page.getByLabel('Import project file').setInputFiles({name:'stress.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))})
    await expect(page.locator('.table-node')).toHaveCount(count,{timeout:60000})
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
    const initialRenderMs=Date.now()-start
    const cpu=await page.evaluate(async(project)=>{
      const routingPath='/src/features/erd-editor/routing.ts';const layoutPath='/src/features/erd-editor/layout.ts';const geometryPath='/src/features/erd-editor/geometry.ts';const inferencePath='/src/features/schema-inference/infer.ts';const sqlPath='/src/features/sql-generator/generate.ts';const analyzePath='/src/features/analyzer/analyze.ts';const comparePath='/src/features/compare/compare.ts'
      const visualsPath='/src/features/erd-editor/diagramVisuals.ts',persistencePath='/src/features/project-manager/persistence.ts'
      const [router,layout,geometry,inference,sql,analyze,compare,visuals]=await Promise.all([routingPath,layoutPath,geometryPath,inferencePath,sqlPath,analyzePath,comparePath,visualsPath].map(path=>import(path)))
      const time=(callback:()=>unknown)=>{const start=performance.now();callback();return +(performance.now()-start).toFixed(1)}
      const before=performance.now();const arranged=await layout.layoutSchema(project.schema,'balanced',88);const layoutMs=+(performance.now()-before).toFixed(1)
      let routing:ReturnType<typeof router.prepareSchemaRouting>;const routingMs=time(()=>{routing=router.prepareSchemaRouting(arranged.tables,arranged.relationships,'balanced',24)})
      let geometryResult:ReturnType<typeof geometry.inspectGeometry>;const diagnosticsMs=time(()=>{geometryResult=geometry.inspectGeometry(arranged,routing,'AUTO_LAYOUT',24)})
      let relationshipVisuals:ReturnType<typeof visuals.prepareRelationshipVisuals>
      const presentationMs=time(()=>{relationshipVisuals=visuals.prepareRelationshipVisuals(arranged,routing)})
      const presentations=[...relationshipVisuals!.values()]
      const presentationGeometry={visibleLabels:presentations.filter(visual=>visual.label).length,relationships:arranged.relationships.length,suppressedMarkers:presentations.reduce((sum,visual)=>sum+Number(visual.sourceMarker.suppressed)+Number(visual.targetMarker.suppressed),0),crowdedMarkers:presentations.reduce((sum,visual)=>sum+Number(visual.sourceMarker.crowded)+Number(visual.targetMarker.crowded),0),crossoverGaps:presentations.reduce((sum,visual)=>sum+visual.crossings.length,0),markerProtectionGaps:presentations.reduce((sum,visual)=>sum+visual.markerCrossings.length,0)}
      const moved=arranged.tables.at(-1),position={x:moved.position.x+20,y:moved.position.y+10}
      let preview:ReturnType<typeof geometry.previewDragRouting>
      const previewMs=time(()=>{preview=geometry.previewDragRouting(arranged,routing,moved.id,position,{direction:'balanced',spacing:88,clearance:24})})
      const previewSchema={...arranged,tables:arranged.tables.map((table:typeof moved)=>table.id===moved.id?{...table,position}:table)}
      const previewPresentationMs=time(()=>visuals.prepareRelationshipVisuals(previewSchema,preview))
      // Make room on the imported (manual) positions, as the toolbar command runs it.
      const constrainedBefore=router.prepareSchemaRouting(project.schema.tables,project.schema.relationships,'balanced',24).constrained.length
      let roomy:ReturnType<typeof geometry.makeRoomForCrowdedFields>;const makeRoomMs=time(()=>{roomy=geometry.makeRoomForCrowdedFields(project.schema,{direction:'balanced',spacing:88,clearance:24},'PROGRAMMATIC_UPDATE')})
      const makeRoom={ms:makeRoomMs,constrainedBefore,constrainedAfter:roomy!.routing.constrained.length}
      // Project save/load: file serialization, validated parsing, and the IndexedDB round trip.
      const persistence=await import(persistencePath);const savedProject={...project,schema:arranged};let text=''
      const serializeMs=time(()=>{text=persistence.serializeProject(savedProject)});const deserializeMs=time(()=>persistence.deserializeProject(text))
      let ioStart=performance.now();await persistence.saveProject(savedProject);const idbSaveMs=+(performance.now()-ioStart).toFixed(1)
      ioStart=performance.now();const listed=await persistence.listProjects();const idbLoadMs=+(performance.now()-ioStart).toFixed(1)
      if(!listed.some((item:{id:string})=>item.id===savedProject.id))throw new Error('The saved project was not read back.')
      const projectIo={bytes:text.length,serializeMs,deserializeMs,idbSaveMs,idbLoadMs}
      const input=Object.fromEntries(project.schema.tables.map(table=>[table.name,[Object.fromEntries(table.columns.map(column=>[column.name,column.dataType==='integer'?1:'sample']))]]))
      return {layoutMs,routingMs,diagnosticsMs,previewMs,presentationMs,previewPresentationMs,makeRoom,projectIo,presentationGeometry,inferenceMs:time(()=>inference.inferSchema(input,'stress')),sqlMs:time(()=>sql.generateSql(arranged,'postgresql')),analysisMs:time(()=>analyze.analyzeSchema(arranged)),compareMs:time(()=>compare.compareSchemas(arranged,arranged)),historyCloneMs:time(()=>structuredClone(arranged)),geometry:geometryResult!}
    },project)
    const layoutStart=Date.now();await page.getByRole('button',{name:'Auto layout',exact:true}).click();await expect(page.getByRole('button',{name:'Auto layout',exact:true})).toBeEnabled({timeout:60000});const automaticLayoutMs=Date.now()-layoutStart
    const exportResults:Record<string,unknown>={}
    for(const format of ['svg','png'] as const) {
      const estimate=await page.evaluate(()=>{const nodes=[...document.querySelectorAll<HTMLElement>('.react-flow__node')];const rectangles=nodes.map(node=>{const position=new DOMMatrix(node.style.transform);return {x:position.e,y:position.f,width:node.offsetWidth,height:node.offsetHeight}});const width=Math.min(6000,Math.max(720,Math.ceil(Math.max(...rectangles.map(r=>r.x+r.width))-Math.min(...rectangles.map(r=>r.x))+180)));const height=Math.min(6000,Math.max(480,Math.ceil(Math.max(...rectangles.map(r=>r.y+r.height))-Math.min(...rectangles.map(r=>r.y))+180)));return {width:width*2,height:height*2,estimatedWorkingMB:width*height*4*4*3/1024/1024}})
      if(baseline&&format==='png'&&estimate.estimatedWorkingMB>192){exportResults.png={skipped:'Unsafe baseline bitmap allocation exceeds 192 MiB estimate',...estimate};continue}
      await page.evaluate(()=>{const windowState=window as unknown as {stressMonitor:{previous:number;maxGap:number;ticks:number;longTasks:number[];timer:number;observer:PerformanceObserver}};const state={previous:performance.now(),maxGap:0,ticks:0,longTasks:[] as number[],timer:0,observer:new PerformanceObserver(entries=>state.longTasks.push(...entries.getEntries().map(entry=>entry.duration)))};state.observer.observe({type:'longtask',buffered:false});state.timer=window.setInterval(()=>{const now=performance.now();state.maxGap=Math.max(state.maxGap,now-state.previous);state.previous=now;state.ticks++},16);windowState.stressMonitor=state})
      const pending=page.waitForEvent('download',{timeout:60000});const started=Date.now()
      await page.getByLabel('Export diagram',{exact:true}).click();await page.getByRole('button',{name:format==='svg'?/SVG · full diagram/:/PNG · full diagram/,exact:false}).click()
      if(!baseline&&format==='png') {await expect(page.getByRole('button',{name:/PNG · full diagram/})).toBeEnabled({timeout:30000});if(await page.getByRole('button',{name:/Export lower-resolution PNG/}).isVisible())await page.getByRole('button',{name:/Export lower-resolution PNG/}).click()}
      const download=await pending;const file=await download.path();const contents=await readFile(file!);const bytes=contents.length;const exportMs=Date.now()-started
      const monitor=await page.evaluate(()=>{const state=(window as unknown as {stressMonitor:{maxGap:number;ticks:number;longTasks:number[];timer:number;observer:PerformanceObserver}}).stressMonitor;clearInterval(state.timer);state.observer.disconnect();return {maxHeartbeatGapMs:+state.maxGap.toFixed(1),heartbeatTicks:state.ticks,longTasks:state.longTasks.map(value=>+value.toFixed(1)),jsHeapMB:(performance as unknown as {memory?:{usedJSHeapSize:number}}).memory?+((performance as unknown as {memory:{usedJSHeapSize:number}}).memory.usedJSHeapSize/1024/1024).toFixed(1):null}})
      let validation:object|undefined
      if(!baseline&&format==='svg'){validation=await page.evaluate(text=>{const doc=new DOMParser().parseFromString(text,'image/svg+xml');return {valid:!doc.querySelector('parsererror'),tables:doc.querySelectorAll('[data-table-id]').length,fields:doc.querySelectorAll('[data-column-id]').length,relationships:doc.querySelectorAll('[data-route]').length,foreignObjects:doc.querySelectorAll('foreignObject,image').length}},contents.toString('utf8'));expect(validation).toEqual({valid:true,tables:count,fields:count*8,relationships:project.schema.relationships.length,foreignObjects:0})}
      if(format==='png'){expect(contents.subarray(0,8).toString('hex')).toBe('89504e470d0a1a0a');const dimensions=await page.evaluate(async(base64)=>{const bytes=Uint8Array.from(atob(base64),char=>char.charCodeAt(0));const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/png'}));const dimensions={width:bitmap.width,height:bitmap.height};bitmap.close();return dimensions},contents.toString('base64'));validation={decoded:true,...dimensions};expect(dimensions).toEqual({width:contents.readUInt32BE(16),height:contents.readUInt32BE(20)})}
      exportResults[format]={ms:exportMs,bytes,...monitor,validation,baselinePngEstimate:format==='png'?estimate:undefined}
      // Close the menu if it remained open; avoid carrying open menus into the next action.
      const summary=page.getByLabel('Export diagram',{exact:true});if(await summary.evaluate(element=>element.parentElement!.hasAttribute('open')))await summary.click()
    }
    const themeSwitches=ui?await page.evaluate(async()=>{const preferencePath='/src/stores/usePreferences.ts',storePath='/src/stores/useAppStore.ts';const [{usePreferences},{useAppStore}]=await Promise.all([import(preferencePath),import(storePath)]);const initial=useAppStore.getState();const values=[];for(const theme of ['midnight-blue','light-studio','developer-studio','graphite-pro']){const start=performance.now();usePreferences.getState().setTheme(theme);const synchronousMs=performance.now()-start;await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));values.push({theme,synchronousMs:+synchronousMs.toFixed(1),twoFramesMs:+(performance.now()-start).toFixed(1)});const state=useAppStore.getState();if(state.schema!==initial.schema||state.diagram!==initial.diagram||state.past!==initial.past||state.future!==initial.future)throw new Error('Theme changed canonical diagram state.')}return values}):undefined
    const row={tables:count,fields:count*8,relationships:project.schema.relationships.length,initialRenderMs,automaticLayoutMs,...cpu,exports:exportResults,themeSwitches};rows.push(row);console.log(JSON.stringify(row))
  }
  // Writing inside the Vite workspace can trigger worker hot reload; persist only after measurement.
  await mkdir('docs/benchmarks',{recursive:true});await writeFile(`docs/benchmarks/${process.env.BENCHMARK_NAME?process.env.BENCHMARK_NAME:baseline?'before':process.env.ERD_ENGINE_BASELINE==='1'?'erd-engine-2-before':process.env.ERD_ENGINE_BENCHMARK==='1'?'erd-engine-2-after':process.env.SMART_BUNDLE_BENCHMARK==='1'?'smart-bundling-after':process.env.ENDPOINT_ALLOCATION_BENCHMARK==='1'?'endpoint-allocation-after':process.env.HIGH_DEGREE_BENCHMARK==='1'?'high-degree-after':process.env.RELATIONSHIP_BENCHMARK==='1'?'relationship-after':ui?'ui-after':'after'}.json`,JSON.stringify({recordedAt:new Date().toISOString(),browser:process.env.PW_CHANNEL?`Chrome (${process.env.PW_CHANNEL} channel)`:'Chromium',mode:'Vite development server',rows},null,2))
})
