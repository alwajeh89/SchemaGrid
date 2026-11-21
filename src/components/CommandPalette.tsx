import { Command } from 'cmdk'
import { ArrowDownToLine, CornerDownLeft, Folder, Frame, Monitor, PanelsTopLeft, Search } from 'lucide-react'
import { StudioDialog } from './StudioDialog'

export interface StudioCommand {
  id: string
  label: string
  group: string
  disabled?: boolean
  run(): void
}

const groupIcons = { Workspace: PanelsTopLeft, Projects: Folder, Diagram: Frame, Export: ArrowDownToLine, Appearance: Monitor }

export function CommandPalette({ commands, onClose }: { commands: StudioCommand[]; onClose(): void }) {
  const groups = [...new Set(commands.map(command => command.group))]
  return <StudioDialog title="Command palette" description="Find and run a workspace action." onClose={onClose} className="command-dialog">
    <Command label="Search commands" loop>
      <div className="command-search"><Search size={18}/><Command.Input autoFocus placeholder="Search commands…"/><kbd>Esc</kbd></div>
      <Command.List>
        <Command.Empty>No matching commands.</Command.Empty>
        {groups.map(group => {
          const Icon = groupIcons[group as keyof typeof groupIcons] ?? PanelsTopLeft
          return <Command.Group key={group} heading={group}>
            {commands.filter(command => command.group === group).map(command =>
              <Command.Item key={command.id} value={command.label} aria-label={command.label} disabled={command.disabled}
                onSelect={() => { onClose(); command.run() }}>
                <Icon size={15} aria-hidden="true"/><span>{command.label}</span>
                {command.disabled ? <small>Unavailable</small> : <CornerDownLeft size={13} className="command-enter" aria-hidden="true"/>}
              </Command.Item>
            )}
          </Command.Group>
        })}
      </Command.List>
      <footer className="command-footer"><span><kbd>↑</kbd> <kbd>↓</kbd> Navigate</span><span><kbd>↵</kbd> Run command</span></footer>
    </Command>
  </StudioDialog>
}
