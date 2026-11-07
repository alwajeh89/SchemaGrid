export interface ClipRect {x:number;y:number;width:number;height:number;radius?:number}
export type DrawCommand =
  | ({kind:'rect';fill:string;stroke?:string}&ClipRect&{clip?:ClipRect})
  | {kind:'path';d:string;color:string;width?:number;lineCap?:CanvasLineCap;lineJoin?:CanvasLineJoin}
  | {kind:'text';x:number;y:number;text:string;font:string;color:string;align?:CanvasTextAlign;clip?:ClipRect}
  | {kind:'circle';cx:number;cy:number;r:number;fill:string}
export interface RasterTask {commands:DrawCommand[];width:number;height:number;bounds:ClipRect}
export function drawCommand(context:CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D,command:DrawCommand) {
  const rectPath=(rect:ClipRect)=>{context.beginPath();if(rect.radius)context.roundRect(rect.x,rect.y,rect.width,rect.height,rect.radius);else context.rect(rect.x,rect.y,rect.width,rect.height)}
  context.save()
  if('clip' in command&&command.clip){rectPath(command.clip);context.clip()}
  if(command.kind==='rect'){rectPath(command);context.fillStyle=command.fill;context.fill();if(command.stroke){context.strokeStyle=command.stroke;context.lineWidth=1;context.stroke()}}
  else if(command.kind==='path'){context.strokeStyle=command.color;context.lineWidth=command.width??1.5;if(command.lineCap)context.lineCap=command.lineCap;if(command.lineJoin)context.lineJoin=command.lineJoin;context.stroke(new Path2D(command.d))}
  else if(command.kind==='circle'){context.beginPath();context.arc(command.cx,command.cy,command.r,0,Math.PI*2);context.fillStyle=command.fill;context.fill()}
  else {context.font=command.font;context.fillStyle=command.color;context.textAlign=command.align??'start';context.fillText(command.text,command.x,command.y)}
  context.restore()
}
