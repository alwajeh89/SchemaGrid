import * as Dialog from '@radix-ui/react-dialog'
import type { PropsWithChildren } from 'react'
import { PANEL_LIMITS, type Panels } from '../stores/usePreferences'

export type PanelAxis = 'source'|'inspector'|'sql'

export function PanelSeparator({axis,value,max,onDrag,onStep}:{axis:PanelAxis;value:number;max?:number;onDrag(position:number):void;onStep(delta:number):void}) {
  const horizontal = axis === 'sql'
  const key: keyof Pick<Panels,'sourceWidth'|'inspectorWidth'|'sqlHeight'> = horizontal ? 'sqlHeight' : axis === 'source' ? 'sourceWidth' : 'inspectorWidth'
  return <div className={`${axis}-resizer`} role="separator" tabIndex={0} aria-label={`Resize ${axis==='source'?'JSON':horizontal?'SQL':'inspector'} panel`}
    aria-orientation={horizontal?'horizontal':'vertical'} aria-valuenow={value} aria-valuemin={PANEL_LIMITS[key][0]} aria-valuemax={max??PANEL_LIMITS[key][1]}
    onPointerDown={event=>{event.preventDefault();onDrag(horizontal?event.clientY:event.clientX)}}
    onKeyDown={event=>{
      const keys = horizontal ? ['ArrowDown','ArrowUp'] : axis === 'source' ? ['ArrowLeft','ArrowRight'] : ['ArrowRight','ArrowLeft']
      if (!keys.includes(event.key)) return
      event.preventDefault(); onStep(event.key===keys[1]?20:-20)
    }}/>
}

export function PanelDrawer({side,open,onClose,children}:{side:'source'|'inspector';open:boolean;onClose():void}&PropsWithChildren) {
  return <Dialog.Root open={open} onOpenChange={value=>{if(!value)onClose()}}><Dialog.Portal>
    <Dialog.Overlay className="workspace-drawer-scrim"/>
    <Dialog.Content className={`workspace-drawer drawer-${side}`} aria-describedby={undefined} onCloseAutoFocus={event=>{
      event.preventDefault()
      document.querySelector<HTMLButtonElement>(`[aria-label="${side==='source'?'Toggle JSON source':'Toggle inspector'}"]`)?.focus()
    }}>
      <Dialog.Title className="sr-only">{side==='source'?'Edit JSON':'Inspect selection'}</Dialog.Title>{children}
    </Dialog.Content>
  </Dialog.Portal></Dialog.Root>
}
