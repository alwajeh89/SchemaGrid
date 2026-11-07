import { Command } from 'cmdk'
import { Search } from 'lucide-react'
import { StudioDialog } from './StudioDialog'
export interface StudioCommand {id:string;label:string;group:string;disabled?:boolean;run():void}
export function CommandPalette({commands,onClose}:{commands:StudioCommand[];onClose():void}) {
  return <StudioDialog title="Command palette" description="Find a workspace action. Use arrow keys to navigate and Enter to run." onClose={onClose} className="command-dialog">
    <Command label="Search commands" loop><div className="command-search"><Search size={18}/><Command.Input autoFocus placeholder="Search commands…"/><kbd>Esc</kbd></div><Command.List><Command.Empty>No matching commands.</Command.Empty>{[...new Set(commands.map(command=>command.group))].map(group=><Command.Group key={group} heading={group}>{commands.filter(command=>command.group===group).map(command=><Command.Item key={command.id} value={command.label} aria-label={command.label} disabled={command.disabled} onSelect={()=>{onClose();command.run()}}><span>{command.label}</span>{command.disabled&&<small>Unavailable</small>}</Command.Item>)}</Command.Group>)}</Command.List><footer className="command-footer"><span>↑ ↓ Navigate</span><span>↵ Run command</span><span>Ctrl / ⌘ K</span></footer></Command>
  </StudioDialog>
}
