import * as Dialog from '@radix-ui/react-dialog'
import { LazyMotion, useReducedMotion } from 'motion/react'
import * as m from 'motion/react-m'
import { useRef, type PropsWithChildren } from 'react'
import { X } from 'lucide-react'

const features=()=>import('../lib/motionFeatures').then(module=>module.default)
export function StudioDialog({title,description,onClose,children,className=''}:PropsWithChildren<{title:string;description:string;onClose():void;className?:string}>) {
  const reduced=useReducedMotion()
  const opener=useRef(document.activeElement instanceof HTMLElement?document.activeElement:null)
  return <Dialog.Root open onOpenChange={open=>{if(!open)onClose()}}><Dialog.Portal><Dialog.Overlay className="studio-overlay"/><Dialog.Content className={`studio-dialog ${className}`} aria-describedby="studio-description" onCloseAutoFocus={event=>{event.preventDefault();const previous=opener.current;if(!previous?.isConnected||document.querySelector('[role="dialog"]'))return;
    // Radix restores focus in a later timer. Respect an explicit action taken after closing.
    const active=document.activeElement;if(active&&active!==document.body&&active!==document.documentElement&&active!==previous)return;
    const details=previous.closest('details');const target=details&&!details.open?details.querySelector('summary'):previous;target?.focus()}}>
    <LazyMotion features={features} strict><m.div initial={reduced?false:{opacity:0,y:6}} animate={{opacity:1,y:0}} transition={{duration:.14}}>
      <header className="studio-dialog-header"><div><Dialog.Title>{title}</Dialog.Title><Dialog.Description id="studio-description">{description}</Dialog.Description></div><Dialog.Close className="icon-btn" aria-label={`Close ${title}`}><X size={18}/></Dialog.Close></header>{children}
    </m.div></LazyMotion>
  </Dialog.Content></Dialog.Portal></Dialog.Root>
}
