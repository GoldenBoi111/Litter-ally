import { Button } from './components/ui/button'
import type { ImportedPaper } from './storage'

export function Bookcase({ sources, onOpen, onAdd, title = 'Your bookcase' }: { sources: ImportedPaper[]; onOpen: (id: string) => void; onAdd: () => void; title?: string }) {
  return <section className="bookcase" aria-label={title}>
    <header className="bookcase-heading"><div><h1>{title}</h1></div><Button onClick={onAdd}>Add to bookcase</Button></header>
    {sources.length ? <ul className="bookcase-shelf">{sources.map(source => <li key={source.id}>
      <button className={`book-cover book-cover-${[...source.id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 4}`} onClick={() => onOpen(source.id)} aria-label={`Open ${source.title}`} title={source.title}>
        <span className="book-cover-kind">{source.sourceKind === 'video' ? 'Watch' : source.sourceKind === 'audio' ? 'Listen' : 'Read'}</span>
        <strong>{source.title}</strong><span className="book-cover-rule" aria-hidden="true" /><span className="book-cover-foot">{source.sourceKind === 'video' ? 'Video' : `${source.pageCount} ${source.sourceKind === 'pdf' || !source.sourceKind ? source.pageCount === 1 ? 'page' : 'pages' : source.pageCount === 1 ? 'section' : 'sections'}`}</span>
      </button>
    </li>)}</ul> : <div className="bookcase-empty"><Button variant="outline" onClick={onAdd}>Add your first source</Button></div>}
  </section>
}
