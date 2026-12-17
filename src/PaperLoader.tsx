import { CircleNotch } from '@phosphor-icons/react'

export function PaperLoader({ label = 'Preparing your lesson…', compact = false, lines = [] }: { label?: string; compact?: boolean; lines?: string[] }) {
  const previewLines = lines.map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 4)
  return (
    <div className={`paper-loader ${compact ? 'is-compact' : ''}`} role="status" aria-live="polite">
      <div className="paper-loader-sheet">
        <div className="paper-loader-head">
          <CircleNotch size={16} weight="bold" className="alm-spin" aria-hidden="true" />
          <p className="paper-loader-label">{label}</p>
        </div>
        {previewLines.length > 0 && (
          <ul className="paper-loader-index">
            {previewLines.map((line, index) => (
              <li key={`${index}-${line}`}>
                <span className="num">0{index + 1}</span>
                <span>{line}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
