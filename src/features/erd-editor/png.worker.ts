import { drawCommand, type RasterTask } from './rasterScene'
const scope=self as unknown as {onmessage:((event:MessageEvent<RasterTask>)=>void)|null;postMessage(data:unknown):void}
scope.onmessage=async({data})=>{
  let canvas:OffscreenCanvas|undefined
  try {
    canvas=new OffscreenCanvas(data.width,data.height);const context=canvas.getContext('2d');if(!context)throw new Error('The worker could not allocate the PNG canvas. Try vector SVG.')
    context.setTransform(data.width/data.bounds.width,0,0,data.height/data.bounds.height,-data.bounds.x*data.width/data.bounds.width,-data.bounds.y*data.height/data.bounds.height)
    for(const command of data.commands)drawCommand(context,command)
    scope.postMessage({phase:'encoding'});const blob=await canvas.convertToBlob({type:'image/png'});scope.postMessage({blob})
  } catch(error){scope.postMessage({error:error instanceof Error?error.message:'PNG worker rendering failed. Try vector SVG.'})}
  finally{if(canvas){canvas.width=0;canvas.height=0}}
}
