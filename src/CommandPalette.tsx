import { useEffect } from 'react'
import { Command } from 'cmdk'
import { BookOpen, FolderOpen, MagnifyingGlass, Plus, UserCircle } from '@phosphor-icons/react'
import { AnimatePresence, motion } from 'motion/react'
import type { Project } from './projects'
import type { ImportedPaper } from './storage'

export function CommandPalette({
  open,
  onOpenChange,
  sources,
  projects,
  onOpenSource,
  onOpenProject,
  onAddMaterial,
  onOpenAccount,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  sources: ImportedPaper[]
  projects: Project[]
  onOpenSource: (id: string) => void
  onOpenProject: (id: string) => void
  onAddMaterial: () => void
  onOpenAccount: () => void
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        onOpenChange(!open)
      } else if (event.key === 'Escape' && open) {
        onOpenChange(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onOpenChange])

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="alm-cmd-backdrop"
          role="presentation"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onMouseDown={event => { if (event.target === event.currentTarget) onOpenChange(false) }}
        >
          <motion.div
            initial={{ opacity: 0, y: -8, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.99 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            style={{ width: 'min(560px, 100%)' }}
          >
            <Command className="alm-cmd" label="Workspace index">
              <div className="alm-cmd-input-row">
                <MagnifyingGlass size={16} weight="regular" aria-hidden="true" />
                <Command.Input autoFocus placeholder="Jump to any source, collection, or command…" aria-label="Search workspace index" />
                <kbd className="alm-kbd">Esc</kbd>
              </div>
              <Command.List className="alm-cmd-list">
                <Command.Empty className="alm-cmd-empty">Nothing matches that query.</Command.Empty>

                <Command.Group heading="Desk actions" className="alm-cmd-group">
                  <Command.Item className="alm-cmd-item" onSelect={() => { onOpenChange(false); onAddMaterial() }}>
                    <Plus size={15} weight="bold" aria-hidden="true" />
                    <span>Add source or topic</span>
                  </Command.Item>
                  <Command.Item className="alm-cmd-item" onSelect={() => { onOpenChange(false); onOpenAccount() }}>
                    <UserCircle size={16} weight="regular" aria-hidden="true" />
                    <span>Account settings</span>
                  </Command.Item>
                </Command.Group>

                {sources.length > 0 && (
                  <Command.Group heading="Reading room" className="alm-cmd-group">
                    {sources.map(source => (
                      <Command.Item
                        key={source.id}
                        className="alm-cmd-item"
                        value={`${source.title} ${source.sourceKind || 'pdf'}`}
                        onSelect={() => { onOpenChange(false); onOpenSource(source.id) }}
                      >
                        <BookOpen size={15} weight="duotone" aria-hidden="true" />
                        <span className="alm-cmd-title">{source.title}</span>
                        <span className="alm-cmd-meta num">{source.pageCount} {source.sourceKind === 'pdf' || !source.sourceKind ? 'pp.' : 'sec.'}</span>
                      </Command.Item>
                    ))}
                  </Command.Group>
                )}

                {projects.length > 0 && (
                  <Command.Group heading="Collections" className="alm-cmd-group">
                    {projects.map(project => (
                      <Command.Item
                        key={project.id}
                        className="alm-cmd-item"
                        value={`project ${project.name} ${project.description}`}
                        onSelect={() => { onOpenChange(false); onOpenProject(project.id) }}
                      >
                        <FolderOpen size={15} weight="duotone" aria-hidden="true" />
                        <span className="alm-cmd-title">{project.name}</span>
                        <span className="alm-cmd-meta num">{project.sourceIds.length} {project.sourceIds.length === 1 ? 'source' : 'sources'}</span>
                      </Command.Item>
                    ))}
                  </Command.Group>
                )}
              </Command.List>
            </Command>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
