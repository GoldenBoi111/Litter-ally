import { ArrowUpRight, Plus, Trash } from '@phosphor-icons/react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { projectSynthesisKey, type Project } from '@/projects'
import type { ImportedPaper } from '@/storage'

const PREVIEW_POINTS = [{ x: 24, y: 28 }, { x: 73, y: 23 }, { x: 33, y: 72 }, { x: 77, y: 73 }]

function ProjectPreview({ project, papers }: { project: Project; papers: ImportedPaper[] }) {
  const links = project.synthesisFor === projectSynthesisKey(project, papers) ? project.synthesis?.connections || [] : []
  const ids = [...new Set([...links.flatMap(link => [link.leftId, link.rightId]), ...project.sourceIds])]
    .filter(id => project.sourceIds.includes(id)).slice(0, PREVIEW_POINTS.length)
  const visibleLinks = links.filter(link => ids.includes(link.leftId) && ids.includes(link.rightId)).slice(0, 6)
  return (
    <div className="project-preview" aria-hidden="true">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {visibleLinks.map(link => {
          const a = PREVIEW_POINTS[ids.indexOf(link.leftId)], b = PREVIEW_POINTS[ids.indexOf(link.rightId)]
          return <path key={`${link.leftId}:${link.rightId}`} d={`M ${a.x} ${a.y} Q ${(a.x + b.x) / 2} ${(a.y + b.y) / 2 + 9} ${b.x} ${b.y}`} />
        })}
      </svg>
      {ids.map((id, index) => (
        <span key={id} className="project-preview-note" style={{ left: `${PREVIEW_POINTS[index].x}%`, top: `${PREVIEW_POINTS[index].y}%` }}>
          <i aria-hidden="true" />
          <span>{papers.find(paper => paper.id === id)?.title || `Source ${index + 1}`}</span>
        </span>
      ))}
      {!ids.length && <p className="project-preview-empty">Add sources to map links.</p>}
      {project.sourceIds.length > ids.length && <span className="project-preview-more num">+{project.sourceIds.length - ids.length}</span>}
    </div>
  )
}

function ProjectFacts({ project, papers }: { project: Project; papers: ImportedPaper[] }) {
  const contentIds = project.sourceIds.filter(id => papers.find(p => p.id === id)?.documentRole !== 'process')
  const sources = contentIds.length
  const links = project.synthesisFor === projectSynthesisKey(project, papers) ? project.synthesis?.connections.length : null
  const reviewed = (project.reviewedSourceIds || []).filter(id => project.sourceIds.includes(id)).length
  return (
    <dl className="project-facts">
      <div><dt>Sources</dt><dd className="num">{sources}</dd></div>
      {sources > 1 && <div><dt>Links</dt><dd className="num">{links === null ? 'Pending' : links}</dd></div>}
      {sources > 0 && <div><dt>Reviewed</dt><dd className="num">{reviewed}</dd></div>}
    </dl>
  )
}

export function ProjectsPage({ projects, papers, loading = false, onOpen, onCreate, onDelete }: {
  projects: Project[]
  papers: ImportedPaper[]
  loading?: boolean
  onOpen: (id: string) => void
  onCreate: (name: string, description: string) => void
  onDelete: (project: Project) => void
}) {
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const submit = () => {
    if (!name.trim()) return
    onCreate(name, description)
    setName(''); setDescription(''); setCreating(false)
  }
  const [featured, ...others] = [...projects].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  return (
    <div className="page projects-page">
      <div className="projects-inner">
        <header className="projects-header">
          <div>
            <h2>Collections</h2>
            <p className="projects-subhead">Group related sources onto a shared synthesis board ({projects.length} {projects.length === 1 ? 'board' : 'boards'}).</p>
          </div>
          {!creating && !loading && projects.length > 0 && (
            <Button variant="outline" onClick={() => setCreating(true)}>
              <Plus size={15} weight="bold" aria-hidden="true" />
              <span>New collection</span>
            </Button>
          )}
        </header>

        {creating && (
          <form className="projects-create" onSubmit={event => { event.preventDefault(); submit() }}>
            <div className="projects-create-head"><h3>Create a collection</h3></div>
            <label>Collection name<input autoFocus value={name} onChange={event => setName(event.target.value)} placeholder="e.g. Climate economics" maxLength={120} /></label>
            <label>Focus or question <span>(optional)</span><textarea value={description} onChange={event => setDescription(event.target.value)} rows={2} maxLength={400} placeholder="A question or goal this collection investigates" /></label>
            <div className="projects-create-actions">
              <Button type="submit" disabled={!name.trim()}>Create collection</Button>
              <Button type="button" variant="ghost" onClick={() => setCreating(false)}>Cancel</Button>
            </div>
          </form>
        )}

        {loading ? <p className="projects-loading" role="status">Loading collections…</p> : featured ? (
          <>
            <section className="projects-section" aria-labelledby="projects-continue-heading">
              <div className="projects-section-heading">
                <h3 id="projects-continue-heading">Latest board</h3>
              </div>
              <article className="project-feature">
                <div className="project-feature-copy">
                  <h4>{featured.name}</h4>
                  <p className="project-description">{featured.description || 'Your sources and their synthesis links live together here.'}</p>
                  <ProjectFacts project={featured} papers={papers} />
                  <div className="project-actions">
                    <Button onClick={() => onOpen(featured.id)}>
                      <span>Open board</span>
                      <ArrowUpRight size={15} weight="bold" aria-hidden="true" />
                    </Button>
                    <button type="button" className="project-remove" onClick={() => onDelete(featured)} aria-label={`Delete ${featured.name}`}>Delete</button>
                  </div>
                </div>
                <ProjectPreview project={featured} papers={papers} />
              </article>
            </section>
            {others.length > 0 && (
              <section className="projects-section" aria-labelledby="projects-all-heading">
                <div className="projects-section-heading">
                  <h3 id="projects-all-heading">All boards</h3>
                  <span className="num">{others.length}</span>
                </div>
                <ul className="projects-list">
                  {others.map(project => (
                    <li key={project.id} className="project-list-item">
                      <button type="button" className="project-list-open" onClick={() => onOpen(project.id)} aria-label={`Open board ${project.name}`}>
                        <span className="project-list-copy">
                          <strong>{project.name}</strong>
                          <small>{project.description || 'Open this board to explore its sources.'}</small>
                        </span>
                        <ProjectFacts project={project} papers={papers} />
                        <ArrowUpRight size={15} weight="bold" className="project-list-arrow" aria-hidden="true" />
                      </button>
                      <button type="button" className="project-list-delete" onClick={() => onDelete(project)} aria-label={`Delete ${project.name}`} title="Delete collection; sources remain in library">
                        <Trash size={15} weight="regular" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        ) : !creating && (
          <section className="projects-first">
            <div>
              <h3>Start a collection</h3>
              <p>Create a collection board, attach related material, and compare their claims side by side.</p>
              <Button variant="outline" onClick={() => setCreating(true)}>
                <Plus size={15} weight="bold" aria-hidden="true" />
                <span>New collection</span>
              </Button>
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
