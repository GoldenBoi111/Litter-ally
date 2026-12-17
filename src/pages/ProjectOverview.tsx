import { Bookcase } from '../Bookcase'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import type { ImportedPaper } from '@/storage'
import type { Project } from '@/projects'

export function ProjectOverview({ project, sources, library, pendingSummaries, onLearn, onBoard, onDeep, onAdd, onAttach, onDetach }: {
  project: Project
  sources: ImportedPaper[]
  library: ImportedPaper[]
  pendingSummaries: Set<string>
  onLearn: (sourceId: string) => void
  onBoard: () => void
  onDeep: () => void
  onAdd: () => void
  onAttach: (sourceId: string) => void
  onDetach: (sourceId: string) => void
}) {
  const [picking, setPicking] = useState(false)
  const others = library.filter(p => !project.sourceIds.includes(p.id))
  const contentSources = sources.filter(source => source.documentRole !== 'process')
  const sourceIds = new Set(contentSources.map(source => source.id))
  const reviewed = new Set((project.reviewedSourceIds || []).filter(id => sourceIds.has(id)))
  void pendingSummaries
  return (
    <div className="page overview-page">
      <header className="page-head">
        <div className="page-head-copy">
          <h1>{project.name}</h1>
          {project.description && <p className="page-head-desc">{project.description}</p>}
          <p className="review-progress" role="status">
            <span className="num">{reviewed.size} / {contentSources.length}</span> content {contentSources.length === 1 ? 'source' : 'sources'} deeply reviewed
          </p>
        </div>
        <div className="row">
          <Button onClick={onBoard} disabled={!sources.length}>Open collection board</Button>
          <Button onClick={onDeep} disabled={!contentSources.length} variant="outline">Build a guided outline</Button>
          {others.length > 0 && <Button onClick={() => setPicking(v => !v)} variant="ghost">{picking ? 'Done' : 'Add from library'}</Button>}
        </div>
      </header>

      {picking && (
        <section className="desk-card picker" aria-label="Attach existing library sources">
          <h2>Attach existing sources</h2>
          <ul>
            {others.map(p => (
              <li key={p.id}>
                <span className="kind num">{p.sourceKind || 'pdf'}</span>
                <span className="picker-title">{p.title}</span>
                <Button size="sm" variant="outline" onClick={() => onAttach(p.id)}>Add</Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!sources.length && <p className="empty">No sources in this collection yet. Add material to start mapping ideas.</p>}

      <Bookcase title="Collection sources" sources={contentSources} onOpen={onLearn} onAdd={onAdd} />

      {sources.length > 0 && (
        <details className="bookcase-collections">
          <summary>Manage attached sources</summary>
          <ul className="reader-source-list">
            {sources.map(source => (
              <li key={source.id}>
                <span>{source.title}</span>
                <Button size="sm" variant="ghost" onClick={() => onDetach(source.id)}>Remove from collection</Button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
