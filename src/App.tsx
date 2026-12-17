import { Bookcase } from './Bookcase'
import { SourceReader, type ReaderInlineAsk, type ReaderMoment } from './SourceReader'
import { explanationQuestion } from './reader-context.mjs'
import { buildCitationsFromSegments, pinBoundPages, readingPlan, sanitizeDetourOrigin, sanitizeTranscriptLine, type ReadingAskIntent, type ReadingDetourOrigin, type TranscriptLine } from './readingMode'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Confetti from 'react-confetti'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'
import { Tabs, TabsList, TabsTrigger } from './components/ui/tabs'
import { DefaultStylePanel, createShapeId, toRichText, useEditor, useValue, type Editor, type TLUiStylePanelProps } from 'tldraw'
import 'tldraw/tldraw.css'
import { latestConceptEvidence, listPapers, loadPaperBinary, loadKnowledgeGraph, loadLearningProfile, mergeTaughtKnowledge, paperCanvasPersistenceKey, readApiJson, recordPlanKnowledge, relevantKnowledge, saveLearningOutcome, saveLearningPlan, savePaper, updatePaperLessonFields, type ImportedPaper, type LearningEvidence } from './storage'
import { readPaperEvidence, readPaperPage, questionPages } from './paper-text.mjs'
import { applyDiagramPlan, applyTeachingBeat, buildCheckpointBrief, formatCheckpointBrief, getSelectionContext, getSelectionImage, getTeachingExecutionState, getWhiteboardContext, requestDiagramPlan, type DiagramBrief, type TeachingBeat, type TeachingPlan } from './lessonAgent'
import { askReadingTutor, buildCombinedLessonMaterial, extractTaughtKnowledge, formatCourseJobStage, mergeCourseJob, prefetchReadingStarter, readCourseJob, requestAdaptivePlan, requestAdaptiveRevision, requestDiagnosticTurn, requestFastPlan, shareDiagnosticWithPlanner, defaultLearningGoal, type DiagnosticTurn } from './learning'
import { AIMD, languageGuide, nextLevel, readLearnerSignal, type AimdSignal } from './aimd'
import { DiagnosticChat } from './DiagnosticChat'
import { finishPdfExtraction, type PdfExtraction } from './pdfImport'
import { importImageSource, importMediaSource, importTextSource } from './sourceImport'
import { placeOutsideImage, placeSourceImage } from './sourceImage'
import { LessonDock } from './LessonDock'
import { PaperLoader } from './PaperLoader'
import { Board } from './board/Board'
import { ProjectsPage } from './pages/ProjectsPage'
import { ProjectOverview } from './pages/ProjectOverview'
import { microphoneErrorMessage } from './micAccess'
import { COMPARE_GOAL, DEEP_GOAL, loadProjects, newProject, projectBoardKey, projectSynthesisKey, saveProjects, summarizeSource, synthesizeProject, type Project, isCurrentSummary } from './projects'
import { PersistentTldraw } from './persistentCanvas'
import './lessonWidgets'
import { lessonShapeUtils } from './lessonWidgets'
import { Wordmark } from './Logo'
import { AccountSettings } from './AccountSettings'
import { CommandPalette } from './CommandPalette'
import { CircleNotch, MagnifyingGlass, Plus, UploadSimple, X } from '@phosphor-icons/react'
import { Toaster } from 'sonner'
import type { User } from './AuthGate'
import type { HybridTutor, TutorCallbacks, TutorStatus } from './hybridTutor'

type ImportResult = Omit<ImportedPaper, 'id' | 'importedAt'>
type ApiImportResult = Omit<ImportResult, 'pdfData'> & { pdfBase64?: string; scannedPages?: number[] }
type IntakePanelProps = {
  busy: boolean
  progress: string
  error: string
  onFiles: (files: File[]) => void
  onUrl: (url: string) => void
  onTopic: (topic: string) => void
}

const CURRENT_PAPER_KEY = 'margin-library:current-paper'
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024
type View = 'projects' | 'overview' | 'board' | 'lesson' | 'reader'

function readRoute() {
  const parts = window.location.pathname.split('/').filter(Boolean)
  if (parts[0] === 'projects' && parts[1]) return {
    view: parts[2] === 'sources' ? 'overview' as View : parts[2] === 'read' ? 'reader' as View : parts[2] === 'lesson' ? 'lesson' as View : 'board' as View,
    projectId: parts[1], sourceId: ['lesson', 'read'].includes(parts[2]) ? parts[3] || null : null,
  }
  if (parts[0] === 'read') return { view: 'reader' as View, projectId: null, sourceId: parts[1] || null }
  if (parts[0] === 'lesson') return { view: 'lesson' as View, projectId: null, sourceId: parts[1] || null }
  return { view: 'projects' as View, projectId: null, sourceId: null }
}

function routePath(view: View, projectId: string | null, sourceId: string | null) {
  if (view === 'projects' || !projectId) return (view === 'lesson' || view === 'reader') && sourceId ? `/${view === 'reader' ? 'read' : 'lesson'}/${encodeURIComponent(sourceId)}` : '/projects'
  return `/projects/${encodeURIComponent(projectId)}${view === 'board' ? '' : view === 'overview' ? '/sources' : `/${view === 'reader' ? 'read' : 'lesson'}/${encodeURIComponent(sourceId || '')}`}`
}

/** Style controls appear only while something is selected or a drawing tool is active. */
function PaperStylePanel({ isMobile, styles }: TLUiStylePanelProps) {
  const editor = useEditor()
  const show = useValue('show style panel', () => editor.getSelectedShapeIds().length > 0 || !['select', 'hand', 'laser', 'zoom'].includes(editor.getCurrentToolId()), [editor])
  return isMobile || show ? <DefaultStylePanel isMobile={isMobile} styles={styles} /> : null
}

// Keep tldraw's main menu for exporting notes; hide page navigation, zoom, helpers, and debug panels.
const paperCanvasComponents = { StylePanel: PaperStylePanel, NavigationPanel: null, HelperButtons: null, DebugMenu: null, DebugPanel: null }

function IntakePanel({ busy, progress, error, onFiles, onUrl, onTopic }: IntakePanelProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [mode, setMode] = useState<'file' | 'link' | 'topic'>('file')
  const [url, setUrl] = useState('')
  const [topic, setTopic] = useState('')
  const [dragging, setDragging] = useState(false)

  return (
    <div className="intake-panel">
      <Tabs value={mode} onValueChange={value => setMode(value as 'file' | 'link' | 'topic')} className="intake-tabs">
        <TabsList aria-label="Choose learning material" className="intake-tabs-list">
          <TabsTrigger value="file" className="intake-tab">File</TabsTrigger>
          <TabsTrigger value="link" className="intake-tab">Link</TabsTrigger>
          <TabsTrigger value="topic" className="intake-tab">Topic</TabsTrigger>
        </TabsList>
      </Tabs>
      {mode === 'file' ? (
        <div className={`drop-zone ${dragging ? 'dragging' : ''}`} onDragEnter={event => { event.preventDefault(); setDragging(true) }} onDragOver={event => event.preventDefault()} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false) }} onDrop={event => { event.preventDefault(); setDragging(false); onFiles(Array.from(event.dataTransfer.files)) }}>
          <input ref={inputRef} className="file-input" type="file" accept=".pdf,.txt,.md,.markdown,.csv,.docx,.pptx,.xlsx,.ts,.tsx,.js,.jsx,.mjs,.py,.java,.go,.rs,.c,.h,.cpp,.cs,.rb,.php,.sh,.sql,.json,.yaml,.yml,.toml,.xml,image/*,audio/*,video/*" multiple aria-label="Choose learning material files" onChange={event => { if (event.currentTarget.files) onFiles(Array.from(event.currentTarget.files)); event.currentTarget.value = '' }} />
          <div className="upload-symbol" aria-hidden="true"><UploadSimple size={20} weight="duotone" /></div>
          <b>{dragging ? 'Drop files to import' : 'Drop learning material here'}</b>
          <span>or <button type="button" className="browse-link" onClick={() => inputRef.current?.click()}>choose files</button></span>
        </div>
      ) : mode === 'link' ? (
        <form className="url-form" onSubmit={event => { event.preventDefault(); onUrl(url) }}>
          <label htmlFor="paper-url-modal">Paste a public link</label>
          <div className="url-control"><Input id="paper-url-modal" type="url" autoComplete="url" inputMode="url" required placeholder="https://example.com/document.pdf" value={url} onChange={event => setUrl(event.target.value)} /><Button type="submit" size="icon-sm" disabled={busy || !url.trim()} aria-label="Add source"><Plus size={15} weight="bold" aria-hidden="true" /></Button></div>
        </form>
      ) : (
        <form className="url-form" onSubmit={event => { event.preventDefault(); onTopic(topic) }}>
          <label htmlFor="learning-topic">What do you want to understand?</label>
          <div className="url-control"><Input id="learning-topic" required maxLength={300} placeholder="e.g. how mRNA vaccines work" value={topic} onChange={event => setTopic(event.target.value)} /><Button type="submit" size="sm" className="url-submit-wide" disabled={busy || !topic.trim()}>Start</Button></div>
        </form>
      )}
      {busy && <div className="import-progress" role="status"><CircleNotch size={15} weight="bold" className="alm-spin" aria-hidden="true" /> {progress || 'Preparing material…'}</div>}
      {error && <div className="import-error" role="alert"><b>Could not import that source</b><span>{error}</span></div>}
    </div>
  )
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.'
}

async function readApiResult(response: Response | Promise<Response>, localPdf?: Blob): Promise<PdfExtraction> {
  const result = await readApiJson<ApiImportResult>(response, 'The import service')
  const { pdfBase64, scannedPages, ...paper } = result as ApiImportResult
  if (localPdf) return { ...paper, pdfData: localPdf, scannedPages }
  if (typeof pdfBase64 !== 'string') {
    if (paper.sourceKind && paper.sourceSegments) return { ...paper, scannedPages: [] }
    throw new Error('The import service returned no source data.')
  }
  const binary = atob(pdfBase64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return { ...paper, pdfData: new Blob([bytes], { type: 'application/pdf' }), scannedPages }
}

function initializePaperCanvas(editor: Editor, paper: ImportedPaper) {
  if (editor.getCurrentPageShapes().length) return
  editor.createShapes([
    { type: 'text', x: 0, y: 0, props: { richText: toRichText(paper.title), color: 'black', size: 'l', font: 'serif' } },
  ] as any)
  const bounds = editor.getCurrentPageBounds()
  if (bounds) editor.zoomToBounds(bounds, { targetZoom: 0.8, animation: { duration: 0 } })
}

export default function App({ user, onUserUpdated, onSignOut, notice }: { user: User; onUserUpdated: (user: User) => void; onSignOut: () => void; notice?: string }) {
  const editorRef = useRef<Editor | null>(null)
  const tutorDiagramBoundsRef = useRef<{ x: number; y: number; w: number; h: number } | null>(null)
  const [showReturnToTutor, setShowReturnToTutor] = useState(false)
  const modalRef = useRef<HTMLDialogElement>(null)
  const planRef = useRef<TeachingPlan | null>(null)
  const checkpointIndexRef = useRef(0)
  const tutorRef = useRef<HybridTutor | null>(null)
  const tutorStatusRef = useRef<TutorStatus>('idle')
  const boardGestureRef = useRef<{ editor: Editor; tutor: HybridTutor; beforeShapeIds: Set<string>; interruptedWhileTalking: boolean } | null>(null)
  const drawAbortRef = useRef<AbortController | null>(null)
  /** Diagrams draw in the background while beats run, so they get their own abort handle. */
  const diagramAbortRef = useRef<AbortController | null>(null)
  const askAbortRef = useRef<AbortController | null>(null)
  const agentCursorRef = useRef<HTMLDivElement>(null)
  const agentCursorPointRef = useRef<{ x: number; y: number } | null>(null)
  const agentCursorHideRef = useRef<number | undefined>(undefined)
  const selectionCleanupRef = useRef<(() => void) | null>(null)
  const [papers, setPapers] = useState<ImportedPaper[]>([])
  const [route] = useState(readRoute)
  const routeSourceId = useRef(route.sourceId)
  const [currentId, setCurrentId] = useState<string | null>(null)
  const [selectedSourceIds, setSelectedSourceIds] = useState<string[]>([])
  const [libraryReady, setLibraryReady] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [view, setView] = useState<View>(route.view)
  const [accountOpen, setAccountOpen] = useState(false)
  const [whiteboardReady, setWhiteboardReady] = useState(false)
  const [readerMoment, setReaderMoment] = useState<ReaderMoment | null>(null)
  const [handoffError, setHandoffError] = useState('')
  const navigationVersion = useRef(0)
  const processingMoment = useRef<ReaderMoment | null>(null)
  const readerAudio = useRef<AudioContext | null>(null)
  const pageContext = useRef({ view, currentId })
  pageContext.current = { view, currentId }
  const [projects, setProjects] = useState<Project[]>([])
  const projectsRef = useRef(projects)
  projectsRef.current = projects
  const [activeProjectId, setActiveProjectId] = useState<string | null>(route.projectId)
  const activeProject = projects.find(p => p.id === activeProjectId) || null
  const [pendingSummaries, setPendingSummaries] = useState<Set<string>>(new Set())
  const [analysisError, setAnalysisError] = useState<{ projectId: string; message: string } | null>(null)
  const [analysisRetry, setAnalysisRetry] = useState(0)
  const lessonEntryRef = useRef<{ primary: string; extra: string[]; goal: string } | null>(null)
  const [pendingGoal, setPendingGoal] = useState<{ goal: string; extra: string[] } | null>(null)
  const openAdd = useCallback(() => { setError(''); setAddOpen(true) }, [])
  const updateProjects = useCallback((update: (list: Project[]) => Project[]) => {
    const next = update(projectsRef.current)
    projectsRef.current = next
    setProjects(next)
    saveProjects(next).catch(reason => setError(errorMessage(reason)))
  }, [])
  const activeProjectIdRef = useRef(activeProjectId)
  activeProjectIdRef.current = activeProjectId
  const navigate = useCallback((next: View, projectId = activeProjectId, sourceId = currentId) => {
    navigationVersion.current += 1
    const path = routePath(next, projectId, sourceId)
    if (window.location.pathname !== path) window.history.pushState({}, '', path)
    routeSourceId.current = (next === 'lesson' || next === 'reader') ? sourceId : null
    setView(next)
    setActiveProjectId(projectId)
    if ((next === 'lesson' || next === 'reader') && sourceId) setCurrentId(sourceId)
  }, [activeProjectId, currentId])
  useEffect(() => {
    const onPopState = () => {
      navigationVersion.current += 1
      const next = readRoute()
      routeSourceId.current = next.sourceId
      setView(next.view)
      setActiveProjectId(next.projectId)
      setCurrentId(next.sourceId)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])
  const [returnView, setReturnView] = useState<View>('overview')
  const [projectsLoaded, setProjectsLoaded] = useState(false)
  const lessonGenRef = useRef(0)
  const startGuidedLesson = (extra: string[], goal: string) => {
    lessonGenRef.current += 1
    setSelectedSourceIds(extra)
    completionCelebratedRef.current = false
    setLessonComplete(false)
    planRef.current = null
    setPlan(null)
    checkpointIndexRef.current = 0
    setCheckpointIndex(0)
    tutorRef.current?.close()
    tutorRef.current = null
    transcriptRef.current = []
    setTranscript([])
    setTutorStatus('idle')
    setPendingGoal({ goal, extra })
  }
  const enterLesson = (primary: string, extra: string[], goal: string | null) => {
    completionCelebratedRef.current = false
    setLessonComplete(false)
    setReturnView(view === 'lesson' ? returnView : view)
    navigate('lesson', activeProjectId, primary)
    if (!goal) { setCurrentId(primary); return }
    if (primary === currentId) startGuidedLesson(extra, goal)
    else { lessonEntryRef.current = { primary, extra, goal }; setCurrentId(primary) }
  }
  const titleOf = (id: string) => papers.find(p => p.id === id)?.title || 'Source'
  const openLesson = (sourceId: string) => {
    if (papers.find(paper => paper.id === sourceId)?.documentRole === 'process') { setStatus('This process document guides lessons on content sources in the project.'); return }
    tutorRef.current?.pause()
    setWhiteboardReady(false)
    setReaderMoment(null)
    navigate('reader', activeProjectId, sourceId)
  }
  const openCompare = (a: string, b: string) => enterLesson(a, [b], COMPARE_GOAL(titleOf(a), titleOf(b)))
  const projectSources = activeProject ? activeProject.sourceIds.map(id => papers.find(p => p.id === id)).filter((p): p is ImportedPaper => Boolean(p)) : []
  const contentSources = projectSources.filter(paper => paper.documentRole !== 'process')
  const openDeep = () => {
    if (!activeProject || !contentSources.length) return
    const [first, ...rest] = contentSources.map(p => p.id)
    enterLesson(first, rest, DEEP_GOAL(activeProject.name))
  }
  const changeDocumentRole = (sourceId: string, documentRole: 'content' | 'process') => {
    const paper = papers.find(item => item.id === sourceId)
    if (!paper || (paper.documentRole || 'content') === documentRole) return
    const updated = { ...paper, documentRole }
    setPapers(items => items.map(item => item.id === sourceId ? updated : item))
    savePaper(updated).catch(() => setStatus('The document role changed, but it could not be saved.'))
  }
  const projectSummaries = useMemo(() => Object.fromEntries(Object.entries(activeProject?.summaries || {}).map(([id, s]) => [id, s.summary || s.tidbit])), [activeProject])
  const contentProject = activeProject ? { ...activeProject, sourceIds: contentSources.map(paper => paper.id), summaries: Object.fromEntries(contentSources.flatMap(paper => activeProject.summaries[paper.id] ? [[paper.id, activeProject.summaries[paper.id]]] : [])) } : null
  const projectSynthesisCurrent = !!contentProject && contentProject.synthesisFor === projectSynthesisKey(contentProject, papers)
  const projectAnalysisStatus = activeProject && contentSources.some(paper => !isCurrentSummary(activeProject.summaries[paper.id]))
    ? 'Reading sources…'
    : activeProject && contentSources.length > 1 && !projectSynthesisCurrent ? 'Finding connections…' : null
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const [planBusy, setPlanBusy] = useState(false)
  // Hybrid planning: after checkpoint 1 arrives, a background job plans checkpoints 2..N (server/deep-course).
  type CourseJob = { jobId: string; paperId: string; status: 'running' | 'done' | 'failed' }
  const courseJobRef = useRef<CourseJob | null>(null)
  const [courseJob, setCourseJob] = useState<CourseJob | null>(null)
  const trackCourseJob = useCallback((job: CourseJob | null) => { courseJobRef.current = job; setCourseJob(job) }, [])
  // Set when the learner clears the last checkpoint we have while the rest of the course is still being planned.
  const awaitingNextRef = useRef(false)
  // AIMD language level (1 everyday .. 10 technical), per learner and source; steers how technical the tutor speaks.
  const [languageLevel, setLanguageLevel] = useState<number>(AIMD.start)
  const languageLevelRef = useRef<number>(AIMD.start)
  // The diagnostic agent's conversation, shown while checkpoint 1 is planned.
  type DiagnosticChatState = { paperId: string; turns: DiagnosticTurn[]; busy: boolean; done: boolean; summary: string; error: string }
  const [diagnosticChat, setDiagnosticChat] = useState<DiagnosticChatState | null>(null)
  const diagnosticChatRef = useRef<DiagnosticChatState | null>(null)
  const updateDiagnosticChat = useCallback((next: DiagnosticChatState | null) => { diagnosticChatRef.current = next; setDiagnosticChat(next) }, [])
  // A finished diagnostic waiting for the background job id, so its findings still reach the planner.
  const diagnosticResultRef = useRef<{ paperId: string; summary: string } | null>(null)
  const lastLearnerLineRef = useRef('')
  const [plan, setPlan] = useState<TeachingPlan | null>(null)
  const [lessonComplete, setLessonComplete] = useState(false)
  const completionCelebratedRef = useRef(false)
  const [windowSize, setWindowSize] = useState({ width: window.innerWidth, height: window.innerHeight })
  useEffect(() => {
    const updateWindowSize = () => setWindowSize({ width: window.innerWidth, height: window.innerHeight })
    window.addEventListener('resize', updateWindowSize)
    return () => window.removeEventListener('resize', updateWindowSize)
  }, [])
  const [checkpointIndex, setCheckpointIndex] = useState(0)
  const [tutorStatus, setTutorStatus] = useState<TutorStatus>('idle')
  const [tutorMicMuted, setTutorMicMuted] = useState(true)
  const [tutorDetail, setTutorDetail] = useState('')
  const [transcript, setTranscript] = useState<TranscriptLine[]>([])
  const transcriptRef = useRef(transcript)
  const checkpointTranscriptStartRef = useRef(0)
  transcriptRef.current = transcript
  const [detourOrigin, setDetourOriginState] = useState<ReadingDetourOrigin | null>(null)
  const detourOriginRef = useRef<ReadingDetourOrigin | null>(null)
  const [readerRestore, setReaderRestore] = useState<{ sourceId: string; page: number; quote?: string } | null>(null)
  const [knowledgeGraph, setKnowledgeGraph] = useState<Awaited<ReturnType<typeof loadKnowledgeGraph>>>({ nodes: [], edges: [] })
  const knowledgeGraphRef = useRef(knowledgeGraph)
  knowledgeGraphRef.current = knowledgeGraph
  const [learnerEvidence, setLearnerEvidence] = useState<LearningEvidence[]>([])
  const learnerEvidenceRef = useRef(learnerEvidence)
  learnerEvidenceRef.current = learnerEvidence
  const learnerKnowledge = useMemo(() => latestConceptEvidence(learnerEvidence), [learnerEvidence])
  const [status, setStatus] = useState(notice || 'Your library is saved to your account')

  const positionAgentCursor = useCallback((point: { x: number; y: number }) => {
    const cursor = agentCursorRef.current
    const editor = editorRef.current
    if (!cursor || !editor) return
    const viewportPoint = editor.pageToViewport(point)
    cursor.style.transform = `translate(${viewportPoint.x - 3}px, ${viewportPoint.y - 1.5}px)`
  }, [])
  const showAgentCursor = useCallback((point: { x: number; y: number }) => {
    const cursor = agentCursorRef.current
    if (!cursor) return
    agentCursorPointRef.current = point
    window.clearTimeout(agentCursorHideRef.current)
    positionAgentCursor(point)
    cursor.classList.remove('is-leaving')
    cursor.hidden = false
  }, [positionAgentCursor])
  const hideAgentCursor = useCallback(() => {
    const cursor = agentCursorRef.current
    if (!cursor) return
    agentCursorPointRef.current = null
    cursor.classList.add('is-leaving')
    window.clearTimeout(agentCursorHideRef.current)
    agentCursorHideRef.current = window.setTimeout(() => { cursor.hidden = true }, 220)
  }, [])

  const currentMaterial = useMemo(() => {
    const primary = papers.find(paper => paper.id === currentId)
    if (!primary) return null
    return { primary, combined: buildCombinedLessonMaterial(primary, selectedSourceIds, papers) }
  }, [papers, currentId, selectedSourceIds])

  const currentPaper = useMemo(() => {
    if (!currentMaterial) return null
    const { primary, combined } = currentMaterial
    return {
      ...primary,
      sourceKind: combined.sourceKind,
      title: combined.title,
      pageCount: combined.pageCount,
      characterCount: combined.text.length,
      text: combined.text,
      sourceSegments: combined.sourceSegments,
    }
  }, [currentMaterial])
  const currentPaperRef = useRef(currentPaper)
  currentPaperRef.current = currentPaper
  const papersRef = useRef(papers)
  papersRef.current = papers
  const selectedSourceIdsRef = useRef(selectedSourceIds)
  selectedSourceIdsRef.current = selectedSourceIds
  const omittedSourcesRef = useRef(currentMaterial?.combined.omittedSources || [])
  omittedSourcesRef.current = currentMaterial?.combined.omittedSources || []

  const videoSegments = useMemo(() => currentPaper?.sourceSegments?.flatMap((segment, index) => {
    const source = papers.find(paper => paper.id === segment.sourceId)
    return source?.sourceKind === 'video' && segment.locator.kind === 'time-range'
      ? [{ pageNumber: index + 1, sourceTitle: source.title, text: segment.text, startSeconds: segment.locator.startSeconds, endSeconds: segment.locator.endSeconds }]
      : []
  }) || [], [currentPaper, papers])

  useEffect(() => {
    const applyMetadata = (items: ImportedPaper[]) => {
      setPapers(items)
      const rememberedId = localStorage.getItem(CURRENT_PAPER_KEY)
      const initialId = routeSourceId.current
      const initialPaperExists = Boolean(initialId && items.some(item => item.id === initialId))
      setCurrentId(initialId
        ? initialPaperExists ? initialId : null
        : items.some(item => item.id === rememberedId) ? rememberedId : items[0]?.id || null)
      // Keep the URL's source through StrictMode's second metadata load.
      setLibraryReady(true)
    }
    listPapers(applyMetadata).then(setPapers).catch(reason => {
      setError(errorMessage(reason))
      setLibraryReady(true)
    })
  }, [])

  useEffect(() => {
    if (!projectsLoaded || !libraryReady) return
    if (activeProjectId && !activeProject) {
      window.history.replaceState({}, '', '/projects')
      routeSourceId.current = null
      setView('projects')
      setActiveProjectId(null)
      setCurrentId(null)
      setStatus('That project is no longer available. Choose another project.')
    } else if ((view === 'lesson' || view === 'reader') && (routeSourceId.current || currentId) && !papers.some(paper => paper.id === (routeSourceId.current || currentId))) {
      const next: View = activeProject ? 'overview' : 'projects'
      window.history.replaceState({}, '', routePath(next, next === 'overview' ? activeProjectId : null, null))
      routeSourceId.current = null
      setView(next)
      setCurrentId(null)
      setStatus('That lesson is no longer available. Choose a source to continue.')
    }
  }, [activeProject, activeProjectId, currentId, libraryReady, papers, projectsLoaded, view])

  useEffect(() => {
    Promise.all([loadKnowledgeGraph(), loadLearningProfile()]).then(([graph, profile]) => {
      knowledgeGraphRef.current = graph
      setKnowledgeGraph(graph)
      learnerEvidenceRef.current = profile.evidence
      setLearnerEvidence(profile.evidence)
      const activePlan = planRef.current
      if (activePlan) tutorRef.current?.updateCheckpointBrief(buildCheckpointBrief(activePlan, checkpointIndexRef.current, graph, profile.evidence, currentPaper?.pageCount))
    }).catch(reason => setError(errorMessage(reason)))
  }, [])

  useEffect(() => {
    if (currentId) localStorage.setItem(CURRENT_PAPER_KEY, currentId)
    else localStorage.removeItem(CURRENT_PAPER_KEY)
    lessonGenRef.current += 1
    drawAbortRef.current?.abort(); diagramAbortRef.current?.abort()
    tutorRef.current?.close()
    tutorRef.current = null
    const saved = papers.find(paper => paper.id === currentId)?.lessonState
    const savedTranscript = Array.isArray(saved?.transcript)
      ? saved.transcript.map(sanitizeTranscriptLine).filter((line): line is TranscriptLine => Boolean(line)).slice(-8)
      : []
    const savedSourceIds = saved?.sourceIds?.filter(id => id !== currentId && papers.some(paper => paper.id === id)) || []
    const primaryPaper = papers.find(paper => paper.id === currentId)
    const combined = primaryPaper ? buildCombinedLessonMaterial(primaryPaper, savedSourceIds, papers) : null
    const omittedExtra = Boolean(combined?.omittedSources.some(item => item.id !== currentId && item.reason === 'omitted'))
    const missingLessonSource = Boolean(saved?.sourceIds?.some(id => !papers.some(paper => paper.id === id))) || !combined || omittedExtra
    setSelectedSourceIds(missingLessonSource ? [] : savedSourceIds)
    const restored = !missingLessonSource && saved?.plan.sessions.every(checkpoint => Array.isArray(checkpoint.sourcePages) && typeof checkpoint.pageFocus === 'string') ? saved : undefined
    const restoredIndex = restored ? Math.max(0, Math.min(restored.plan.sessions.length - 1, restored.checkpointIndex)) : 0
    const truncatedNotice = (combined?.omittedSources || []).some(item => item.reason === 'truncated') || (restored?.omittedSources || []).some(item => item.reason === 'truncated')
    planRef.current = restored?.plan || null
    checkpointIndexRef.current = restoredIndex
    setPlan(restored?.plan || null)
    setCheckpointIndex(restoredIndex)
    trackCourseJob(restored?.pendingJob?.jobId && restored.pendingJob.paperId === currentId ? { ...restored.pendingJob, status: 'running' } : null)
    transcriptRef.current = restored ? savedTranscript : []
    setTranscript(transcriptRef.current)
    detourOriginRef.current = restored ? sanitizeDetourOrigin(restored.detourOrigin) : null
    setDetourOriginState(detourOriginRef.current)
    setTutorStatus('idle')
    setTutorMicMuted(true)
    setTutorDetail(missingLessonSource
      ? (omittedExtra ? 'One of this lesson’s sources no longer fits within the 300-segment / 1.5M character limit. Rebuild the plan to continue.' : 'A source used by this saved lesson was removed. Rebuild the plan to continue.')
      : saved && !restored ? 'This lesson predates page-grounded teaching. Rebuild it to continue.'
      : truncatedNotice ? 'Note: Some segments were trimmed to fit the 300-segment / 1.5M character limit.' : '')
    const entry = lessonEntryRef.current
    if (entry && entry.primary === currentId) { lessonEntryRef.current = null; startGuidedLesson(entry.extra, entry.goal) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId])

  const persistLessonState = useCallback(async (nextPlan: TeachingPlan, nextCheckpoint: number, resetAssessments = false, targetPaper: ImportedPaper | null = currentPaperRef.current, nextTranscript = transcriptRef.current) => {
    if (!targetPaper) return
    const currentSourceIds = [targetPaper.id, ...selectedSourceIdsRef.current.filter(id => id !== targetPaper.id)]
    const cappedTranscript = nextTranscript.slice(-8).map(line => ({ ...line, text: line.text.slice(-4000) }))
    try {
      const updated = await updatePaperLessonFields(targetPaper.id, (existing, latestPaper) => {
        const activePlan = planRef.current || nextPlan
        const corpusChanged = Boolean(existing && JSON.stringify(existing.sourceIds || []) !== JSON.stringify(currentSourceIds))
        const base = (!existing || corpusChanged)
          ? { plan: activePlan, checkpointIndex: nextCheckpoint, sourceIds: currentSourceIds, ...(omittedSourcesRef.current.length ? { omittedSources: omittedSourcesRef.current } : {}) }
          : existing
        // Keep any newly merged multi-checkpoint plan already on disk instead of reverting to an older closure snapshot.
        const preserveExistingPlan = !corpusChanged && existing?.plan && activePlan && existing.plan.sessions.length > activePlan.sessions.length
        return {
          ...base,
          ...(preserveExistingPlan || (existing && !corpusChanged) ? {} : { plan: activePlan }),
          checkpointIndex: nextCheckpoint,
          transcript: cappedTranscript,
          detourOrigin: detourOriginRef.current ?? null,
          ...(resetAssessments && latestPaper.learningState ? {} : {}),
        }
      })
      setPapers(existing => existing.map(paper => paper.id === updated.id ? updated : paper))
    } catch {
      setStatus('The lesson is active, but its latest checkpoint could not be saved.')
    }
  }, [])

  useEffect(() => {
    const pauseWhenHidden = () => {
      if (document.hidden && tutorRef.current) {
        drawAbortRef.current?.abort(); diagramAbortRef.current?.abort()
        tutorRef.current.pause()
        setTutorDetail('Paused while this tab is hidden. Return here and press Resume to continue.')
      }
    }
    document.addEventListener('visibilitychange', pauseWhenHidden)
    return () => document.removeEventListener('visibilitychange', pauseWhenHidden)
  }, [])

  useEffect(() => () => {
    drawAbortRef.current?.abort(); diagramAbortRef.current?.abort()
    tutorRef.current?.close()
    selectionCleanupRef.current?.()
  }, [])

  useEffect(() => {
    const dialog = modalRef.current
    if (!dialog) return
    if (addOpen && !dialog.open) dialog.showModal()
    if (!addOpen && dialog.open) dialog.close()
  }, [addOpen])

  const saveImport = useCallback(async (result: ImportResult) => {
    let roleSummary: Awaited<ReturnType<typeof summarizeSource>> | undefined
    if (result.sourceKind !== 'topic' && result.text.trim()) {
      try { roleSummary = await summarizeSource({ ...result, id: '', importedAt: '' }) }
      catch { /* Classification is advisory; imports remain usable as content when the model is unavailable. */ }
    }
    const paper: ImportedPaper = { ...result, documentRole: roleSummary?.documentRole || 'content', id: crypto.randomUUID(), importedAt: new Date().toISOString() }
    await savePaper(paper)
    setPapers(existing => [paper, ...existing])
    const projectId = activeProjectIdRef.current
    if (projectId) updateProjects(list => list.map(p => p.id === projectId ? {
      ...p, sourceIds: [...new Set([...p.sourceIds, paper.id])],
      summaries: paper.documentRole === 'process' || !roleSummary ? p.summaries : { ...p.summaries, [paper.id]: roleSummary },
    } : p))
    setAnalysisError(null)
    setCurrentId(paper.id)
    setStatus(paper.sourceKind === 'topic' ? `Started a lesson on "${paper.title}"` : `Imported "${paper.title}" - ${paper.pageCount} segments`)
    setError('')
  }, [updateProjects])

  const createTopicLesson = useCallback(async (value: string) => {
    const topic = value.trim()
    if (!topic) return
    setBusy(true)
    setError('')
    try {
      await saveImport({
        title: topic, sourceUrl: '', pdfUrl: '', fileName: topic, pageCount: 1, characterCount: topic.length,
        text: `[Page 1 of 1]\nLearner topic: ${topic}`, sourceKind: 'topic',
        sourceSegments: [{ id: `topic:${crypto.randomUUID()}`, text: `Learner topic: ${topic}`, locator: { kind: 'section', heading: 'Learner topic' } }],
      })
      setAddOpen(false)
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setBusy(false)
    }
  }, [saveImport])

  const importFiles = useCallback(async (files: File[]) => {
    if (!files.length) return
    setBusy(true)
    setError('')
    let imported = 0
    const failures: string[] = []
    try {
      for (let index = 0; index < files.length; index++) {
        const file = files[index]
        setProgress(files.length > 1 ? `Reading file ${index + 1} of ${files.length}...` : 'Extracting source text...')
        if (file.size > MAX_UPLOAD_BYTES) {
          failures.push(`${file.name}: it exceeds the 25 MB limit.`)
          continue
        }
        try {
          const textSource = await importTextSource(file)
          if (textSource) {
            await saveImport(textSource)
            imported++
            continue
          }
          if (file.type.startsWith('image/')) setProgress(`Recognizing ${file.name} locally…`)
          const imageSource = await importImageSource(file)
          if (imageSource) {
            await saveImport(imageSource)
            imported++
            continue
          }
          const mediaSource = await importMediaSource(file, setProgress)
          if (mediaSource) {
            await saveImport(mediaSource)
            imported++
            continue
          }
          if (/\.(docx|pptx|xlsx)$/i.test(file.name)) {
            const form = new FormData()
            form.append('file', file)
            const extracted = await readApiJson<ApiImportResult>(fetch('/api/ingest/office', { method: 'POST', body: form }), 'The import service')
            await saveImport({ ...extracted, sourceData: file } as ImportResult)
            imported++
            continue
          }
          if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
            failures.push(`${file.name}: this format is not supported yet. Choose PDF, text, Markdown, CSV, Word, PowerPoint, Excel, an image, audio, or a code file.`)
            continue
          }
          const form = new FormData()
          form.append('file', file)
      const extraction = await readApiResult(fetch('/api/ingest', { method: 'POST', body: form }), file)
          const result = await finishPdfExtraction(extraction, setProgress)
          await saveImport({ ...result, fileName: file.name })
          imported++
        } catch (reason) {
          failures.push(`${file.name}: ${errorMessage(reason)}`)
        }
      }
      if (imported) setAddOpen(false)
      if (failures.length) setError(failures.slice(0, 3).join(' '))
      if (imported && !failures.length) setStatus(imported === 1 ? 'Material imported and saved on this device' : `${imported} materials imported and saved on this device`)
    } finally {
      setBusy(false)
      setProgress('')
    }
  }, [saveImport])

  const importUrl = useCallback(async (url: string) => {
    setBusy(true)
    setError('')
    setProgress('Fetching source text...')
    try {
      const extraction = await readApiResult(fetch('/api/ingest/web', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url }),
      }))
      const result = extraction.pdfData ? await finishPdfExtraction(extraction, setProgress) : extraction
      await saveImport(result)
      setAddOpen(false)
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setBusy(false)
      setProgress('')
    }
  }, [saveImport])

  const onCanvasDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setDragging(false)
    const files = Array.from(event.dataTransfer.files)
    if (files.length) { void importFiles(files); return }
  }

  const clearLessonBoard = useCallback(() => {
    drawAbortRef.current?.abort()
    diagramAbortRef.current?.abort()
    const editor = editorRef.current
    const shapes = editor?.getCurrentPageShapes()
    if (editor && shapes?.length) editor.deleteShapes(shapes.map(shape => shape.id))
  }, [])

  const drawDiagram = useCallback(async (diagramIndex: number, request = '', index = checkpointIndexRef.current) => {
    const editor = editorRef.current
    const activePlan = planRef.current
    if (!currentPaper || !editor || !activePlan) return 'No lesson is ready.'
    const checkpoint = activePlan.sessions[index]
    if (!checkpoint) return 'That checkpoint does not exist.'

    diagramAbortRef.current?.abort()
    const controller = new AbortController()
    diagramAbortRef.current = controller
    try {
      const preparedDiagram = checkpoint.diagrams[diagramIndex]
      const customRequest = request.trim().slice(0, 600)
      if (!preparedDiagram && !customRequest) return `Diagram ${diagramIndex + 1} does not exist in this checkpoint.`
      const diagram: DiagramBrief = customRequest
        ? { title: 'Learner requested visual', purpose: customRequest, kind: preparedDiagram?.kind ?? 'concept-map' }
        : preparedDiagram!
      const canvasDiagramIndex = customRequest ? checkpoint.diagrams.length : diagramIndex
      setTutorDetail(`Planning "${diagram.title}"...`)
      const diagramPlan = await requestDiagramPlan({ title: currentPaper.title, checkpoint, diagram, signal: controller.signal })
      setTutorDetail(`Drawing "${diagram.title}"...`)
      await applyDiagramPlan(editor, diagramPlan, {
        lessonId: currentPaper.id,
        checkpointIndex: index,
        diagramIndex: canvasDiagramIndex,
        diagramKind: diagram.kind,
        signal: controller.signal,
        onAction: setTutorDetail,
        onCursor: showAgentCursor,
        onBounds: bounds => {
          tutorDiagramBoundsRef.current = bounds
          const view = editor.getViewportPageBounds()
          setShowReturnToTutor(!(view.x <= bounds.x && view.y <= bounds.y && view.x + view.w >= bounds.x + bounds.w && view.y + view.h >= bounds.y + bounds.h))
        },
      })
      setTutorDetail(`"${diagram.title}" is ready.`)
      const nodeActions = diagramPlan.actions.filter((action): action is Extract<typeof action, { _type: 'create' }> => action._type === 'create')
      const textActions = diagramPlan.actions.filter((action): action is Extract<typeof action, { _type: 'text' }> => action._type === 'text')
      const nodes = new Map(nodeActions.map(action => [action.id, action.text]))
      const edges = diagramPlan.actions.filter((action): action is Extract<typeof action, { _type: 'connect' }> => action._type === 'connect')
      const arrows = diagramPlan.actions.flatMap((action, index) => action._type === 'arrow' ? [{ action, index }] : [])
      const relationships = [
        ...edges.map(edge => `${nodes.get(edge.fromId) || edge.fromId} --${edge.label}--> ${nodes.get(edge.toId) || edge.toId}`),
        ...arrows.map(({ action, index }) => {
          const source = diagramPlan.actions.slice(0, index).reverse().find((item): item is Extract<typeof item, { _type: 'text' }> => item._type === 'text')
          const destination = diagramPlan.actions.slice(index + 1).find((item): item is Extract<typeof item, { _type: 'text' }> => item._type === 'text')
          return `${source?.text || `point (${action.from.x}, ${action.from.y})`} --${action.label}--> ${destination?.text || `point (${action.to.x}, ${action.to.y})`}`
        }),
      ]
      const parts = [...nodes.values(), ...textActions.map(action => action.text)]
      if (parts.length || relationships.length) {
        const partList = [...new Set(parts)].join('; ')
        return `Completed "${diagram.title}". Diagram manifest: parts: ${partList || 'none'}. Directed relationships: ${relationships.join('; ') || 'none'}. Explain every listed part and relationship aloud in separate short teaching beats, including what each arrow connects and what its direction means, then briefly summarize the complete flow before continuing. Do not redraw the diagram.`
      }
      return `Completed "${diagram.title}".`
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === 'AbortError') return 'Drawing paused. Existing partial work remains on the canvas.'
      const message = errorMessage(reason)
      setTutorStatus('error')
      setTutorDetail(message)
      throw reason
    } finally {
      hideAgentCursor()
    }
  }, [currentPaper, hideAgentCursor, showAgentCursor])

  const returnToTutor = useCallback(() => {
    const editor = editorRef.current
    const bounds = tutorDiagramBoundsRef.current
    if (editor && bounds) editor.zoomToBounds(bounds, { animation: { duration: 350 }, inset: Math.min(280, editor.getViewportScreenBounds().h * 0.4), targetZoom: 0.8 })
  }, [])

  const presentTeachingBeat = useCallback(async (beat: TeachingBeat) => {
    const editor = editorRef.current
    if (!currentPaper || !editor) throw new Error('No source canvas is ready.')
    drawAbortRef.current?.abort()
    const controller = new AbortController()
    drawAbortRef.current = controller
    setTutorStatus('drawing')
    setTutorDetail(beat.context)
    try {
      return await applyTeachingBeat(editor, beat, {
        lessonId: currentPaper.id,
        checkpointIndex: checkpointIndexRef.current,
        signal: controller.signal,
        onAction: setTutorDetail,
        onCursor: showAgentCursor,
      })
    } finally {
      hideAgentCursor()
    }
  }, [currentPaper, hideAgentCursor, showAgentCursor])

  const showSourcePage = useCallback(async (pageNumber: number) => {
    const editor = editorRef.current
    if (!currentPaper || !editor) return { message: 'No source canvas is ready.' }
    const segment = currentPaper.sourceSegments?.[pageNumber - 1]
    let source = papers.find(paper => paper.id === segment?.sourceId) || currentPaper
    if ((source.sourceKind === 'pdf' && !source.pdfData) || (source.sourceKind === 'slides' && !source.sourceData)) {
      source = await loadPaperBinary(source.id)
      setPapers(items => items.map(paper => paper.id === source.id ? source : paper))
    }
    const sourceSegmentIndex = segment ? (source.sourceSegments || []).findIndex(item => item.id === segment.id) : pageNumber - 1
    if (source.sourceKind === 'image' && source.sourceData) {
      drawAbortRef.current?.abort(); diagramAbortRef.current?.abort()
      const controller = new AbortController()
      drawAbortRef.current = controller
      return placeSourceImage(editor, source.sourceData, source.id, source.title, checkpointIndexRef.current, controller.signal)
    }
    const sourceFrames = source.sourceFrames
    if (source.sourceKind === 'video' && sourceFrames?.length) {
      const sourceLocator = segment?.locator
      const frameSeconds = sourceLocator?.kind === 'time-range' ? sourceLocator.frameSeconds : undefined
      const frame = sourceFrames.reduce((closest, candidate) => Math.abs(candidate.timeSeconds - (frameSeconds || 0)) < Math.abs(closest.timeSeconds - (frameSeconds || 0)) ? candidate : closest)
      drawAbortRef.current?.abort(); diagramAbortRef.current?.abort()
      const controller = new AbortController()
      drawAbortRef.current = controller
      return placeSourceImage(editor, frame.data, source.id, `${source.title} · ${Math.round(frame.timeSeconds)} seconds`, checkpointIndexRef.current, controller.signal, `frame-${pageNumber}`)
    }
    if (source.sourceKind === 'slides' && source.sourceData && sourceSegmentIndex >= 0) {
      const form = new FormData()
      form.append('slide', String(sourceSegmentIndex + 1))
      form.append('file', source.sourceData, source.fileName)
      const { image } = await readApiJson<{ image: { mimeType: string; data: string } | null }>(fetch('/api/ingest/office/slide-image', { method: 'POST', body: form }), 'The PowerPoint importer')
      if (image) {
        const bytes = Uint8Array.from(atob(image.data), char => char.charCodeAt(0))
        drawAbortRef.current?.abort(); diagramAbortRef.current?.abort()
        const controller = new AbortController()
        drawAbortRef.current = controller
        return placeSourceImage(editor, new Blob([bytes], { type: image.mimeType }), source.id, `${source.title} · slide ${sourceSegmentIndex + 1}`, checkpointIndexRef.current, controller.signal, `slide-${sourceSegmentIndex + 1}`)
      }
    }
    if (!source.pdfData) return {
      message: 'This source has no saved visual preview. I can continue from its extracted text.',
      pageText: readPaperPage(currentPaper.text, pageNumber, currentPaper.pageCount),
    }
    drawAbortRef.current?.abort(); diagramAbortRef.current?.abort()
    const controller = new AbortController()
    drawAbortRef.current = controller
    const { placePdfPage } = await import('./pdfPages')
    const pdfPage = segment?.locator.kind === 'pdf-page' ? segment.locator.page : sourceSegmentIndex + 1
    return placePdfPage(editor, source.pdfData, source.id, pdfPage, checkpointIndexRef.current, controller.signal)
  }, [currentPaper, papers])

  const readSourcePage = useCallback((pageNumber: number) => currentPaper
    ? readPaperPage(currentPaper.text, pageNumber, currentPaper.pageCount)
    : 'No source is open.', [currentPaper])

  const showOutsideImage = useCallback(async (image: Blob, info: { id: string; title: string; sourceUrl: string; credit: string; license: string; licenseUrl: string }) => {
    const editor = editorRef.current
    if (!currentPaper || !editor) return 'No lesson canvas is ready.'
    const controller = new AbortController()
    drawAbortRef.current = controller
    const result = await placeOutsideImage(editor, image, info, checkpointIndexRef.current, controller.signal)
    return result.message
  }, [currentPaper])

  const persistTaughtCheckpoint = useCallback(async (paper: ImportedPaper, activePlan: TeachingPlan, index: number) => {
    const checkpoint = activePlan.sessions[index]
    const teacherTranscript = transcriptRef.current.slice(checkpointTranscriptStartRef.current).filter(line => line.role === 'Tutor').map(line => line.text).join('\n').slice(-12_000)
    if (!checkpoint || paper.sourceKind === 'topic' || !teacherTranscript.trim()) return
    const priorKnowledge = relevantKnowledge(knowledgeGraphRef.current, [paper.id, ...selectedSourceIds])
    const update = await extractTaughtKnowledge({ paperTitle: paper.title, pageCount: paper.pageCount, text: paper.text,
      checkpoint: { title: checkpoint.title, goal: checkpoint.goal, sourcePages: checkpoint.sourcePages }, teacherTranscript, priorKnowledge })
    if (currentId !== paper.id) return
    const { graph } = await saveLearningOutcome(paper.id, value => mergeTaughtKnowledge(value, update, {
      paperId: paper.id, paperTitle: paper.title, checkpoint: checkpoint.title, segments: paper.sourceSegments,
    }), state => state)
    if (currentId === paper.id) { knowledgeGraphRef.current = graph; setKnowledgeGraph(graph) }
  }, [currentId, selectedSourceIds])

  const moveCheckpoint = useCallback(async (direction: 'next' | 'previous') => {
    const activePlan = planRef.current
    if (!activePlan) return { message: 'No lesson is ready.' }
    // At the last checkpoint we have while the rest of the course is still being planned: wait, don't end the lesson.
    const job = courseJobRef.current
    if (direction === 'next' && checkpointIndexRef.current >= activePlan.sessions.length - 1 && job?.status === 'running' && job.paperId === currentPaper?.id) {
      if (currentPaper) {
        try { await persistTaughtCheckpoint(currentPaper, activePlan, checkpointIndexRef.current) }
        catch (reason) { setError(`Could not save this checkpoint's source knowledge: ${errorMessage(reason)}`) }
      }
      awaitingNextRef.current = true
      setStatus('Nice work. Your next checkpoint is being prepared...')
      setTutorDetail('The rest of the course is being planned from your sources; the next checkpoint opens as soon as it is ready.')
      return { message: 'The next checkpoint is still being prepared from the sources. Recap this checkpoint or answer the learner\'s questions; the next checkpoint opens automatically when it is ready.' }
    }
    const delta = direction === 'next' ? 1 : -1
    const next = Math.max(0, Math.min(activePlan.sessions.length - 1, checkpointIndexRef.current + delta))
    const finalCheckpoint = direction === 'next' && next === checkpointIndexRef.current && checkpointIndexRef.current === activePlan.sessions.length - 1
    if (finalCheckpoint && !completionCelebratedRef.current) {
      completionCelebratedRef.current = true
      setLessonComplete(true)
    } else if (direction === 'previous') setLessonComplete(false)
    if (direction === 'next' && currentPaper && (next > checkpointIndexRef.current || finalCheckpoint)) {
      try { await persistTaughtCheckpoint(currentPaper, activePlan, checkpointIndexRef.current) }
      catch (reason) { setError(`Could not save this checkpoint's source knowledge: ${errorMessage(reason)}`) }
    }
    drawAbortRef.current?.abort(); diagramAbortRef.current?.abort()
    checkpointIndexRef.current = next
    setCheckpointIndex(next)
    await persistLessonState(activePlan, next)
    checkpointTranscriptStartRef.current = transcriptRef.current.length
    const brief = buildCheckpointBrief(activePlan, next, knowledgeGraphRef.current, learnerEvidenceRef.current, currentPaper?.pageCount)
    return { message: formatCheckpointBrief(brief), brief }
  }, [currentPaper, persistLessonState, persistTaughtCheckpoint])

  // "Restart this concept" / "go back a step": wipe the tutor's marks for that concept (learner marks stay) and start it over.
  const restartConcept = useCallback(async (scope: 'current' | 'previous') => {
    const activePlan = planRef.current
    if (!activePlan || !currentPaper) return 'No lesson is ready.'
    drawAbortRef.current?.abort(); diagramAbortRef.current?.abort()
    const index = scope === 'previous' ? Math.max(0, checkpointIndexRef.current - 1) : checkpointIndexRef.current
    const editor = editorRef.current
    if (editor) {
      const erase = editor.getCurrentPageShapes().filter(shape => shape.meta?.owner === 'agent' && shape.meta?.lessonId === currentPaper.id && shape.meta?.checkpointId === String(index))
      if (erase.length) editor.deleteShapes(erase.map(shape => shape.id))
    }
    if (index !== checkpointIndexRef.current) {
      completionCelebratedRef.current = false
      setLessonComplete(false)
      checkpointIndexRef.current = index
      setCheckpointIndex(index)
      await persistLessonState(activePlan, index)
    }
    checkpointTranscriptStartRef.current = transcriptRef.current.length
    setStatus(scope === 'previous' ? 'Going back a step and starting that concept over.' : 'Starting this concept over.')
    return formatCheckpointBrief(buildCheckpointBrief(activePlan, index, knowledgeGraphRef.current, learnerEvidenceRef.current, currentPaper.pageCount))
  }, [currentPaper, persistLessonState])

  const selectCheckpoint = useCallback((index: number) => {
    const activePlan = planRef.current
    if (!activePlan) return
    const next = Math.max(0, Math.min(activePlan.sessions.length - 1, index))
    if (next === checkpointIndexRef.current) return
    completionCelebratedRef.current = false
    setLessonComplete(false)
    drawAbortRef.current?.abort(); diagramAbortRef.current?.abort()
    checkpointIndexRef.current = next
    checkpointTranscriptStartRef.current = transcriptRef.current.length
    setCheckpointIndex(next)
    void persistLessonState(activePlan, next)
    tutorRef.current?.continueFromCheckpointBrief(buildCheckpointBrief(activePlan, next, knowledgeGraph, learnerEvidence, currentPaper?.pageCount))
  }, [currentPaper, knowledgeGraph, learnerEvidence, persistLessonState])

  // ---------- AIMD language level and the diagnostic agent ----------
  const levelKey = useCallback((paperId: string) => `litterally:language-level:${user.id}:${paperId}`, [user.id])

  // Each source remembers the learner's level, so returning to it picks up where the language left off.
  useEffect(() => {
    if (!currentId) return
    let stored = Number.NaN
    try { stored = Number(localStorage.getItem(levelKey(currentId))) } catch { /* storage unavailable */ }
    const level = Number.isInteger(stored) && stored >= AIMD.min && stored <= AIMD.max ? stored : AIMD.start
    languageLevelRef.current = level
    setLanguageLevel(level)
    tutorRef.current?.setLanguageGuide(languageGuide(level))
  }, [currentId, levelKey])

  /** Additive increase when the learner keeps up, multiplicative decrease when they struggle. */
  const applyLanguageSignal = useCallback((signal: AimdSignal) => {
    const previous = languageLevelRef.current
    const next = nextLevel(previous, signal)
    if (next === previous) return
    languageLevelRef.current = next
    setLanguageLevel(next)
    if (currentId) { try { localStorage.setItem(levelKey(currentId), String(next)) } catch { /* storage unavailable */ } }
    tutorRef.current?.setLanguageGuide(languageGuide(next))
  }, [currentId, levelKey])
  const applyLanguageSignalRef = useRef(applyLanguageSignal)
  applyLanguageSignalRef.current = applyLanguageSignal

  /** Sends the diagnostic's findings to the background planner, or holds them until its job id arrives. */
  const shareDiagnostic = useCallback((paperId: string, summary: string) => {
    const job = courseJobRef.current
    if (job?.paperId === paperId && job.status === 'running') {
      diagnosticResultRef.current = null
      void shareDiagnosticWithPlanner(job.jobId, { languageLevel: languageLevelRef.current, diagnosticSummary: summary }).catch(() => { /* the plan still adapts live */ })
    } else diagnosticResultRef.current = { paperId, summary }
  }, [])

  const setLanguagePreference = useCallback((requested: number) => {
    const level = Math.min(AIMD.max, Math.max(AIMD.min, Math.round(requested)))
    languageLevelRef.current = level
    setLanguageLevel(level)
    if (currentId) { try { localStorage.setItem(levelKey(currentId), String(level)) } catch { /* storage unavailable */ } }
    tutorRef.current?.setLanguageGuide(languageGuide(level))
    const chat = diagnosticChatRef.current
    const job = courseJobRef.current
    if (chat && job?.paperId === chat.paperId && job.status === 'running') {
      void shareDiagnosticWithPlanner(job.jobId, { languageLevel: level, diagnosticSummary: chat.summary }).catch(() => { /* live tutor guidance still updates */ })
    }
  }, [currentId, levelKey])

  const answerDiagnostic = useCallback(async (text: string) => {
    const chat = diagnosticChatRef.current
    const paper = currentPaper
    if (!chat || chat.busy || chat.done || !paper || paper.id !== chat.paperId) return
    const turns: DiagnosticTurn[] = [...chat.turns, { role: 'learner', text }]
    updateDiagnosticChat({ ...chat, turns, busy: true, error: '' })
    try {
      const reply = await requestDiagnosticTurn({
        paperTitle: paper.title, sourceKind: paper.sourceKind, pageCount: paper.pageCount, text: paper.text,
        projectId: activeProjectIdRef.current, turns, languageGuide: languageGuide(languageLevelRef.current),
      })
      applyLanguageSignal(reply.lastAnswerSignal)
      const current = diagnosticChatRef.current
      if (!current || current.paperId !== paper.id) return
      if (reply.done) {
        updateDiagnosticChat({ ...current, turns, busy: false, done: true, summary: reply.summary })
        shareDiagnostic(paper.id, reply.summary)
      } else updateDiagnosticChat({ ...current, busy: false, turns: [...turns, { role: 'tutor', text: reply.question }] })
    } catch (reason) {
      const current = diagnosticChatRef.current
      if (current?.paperId === paper.id) updateDiagnosticChat({ ...current, turns: chat.turns, busy: false, error: `${errorMessage(reason)} Your answer was not sent; please try again.` })
    }
  }, [currentPaper, applyLanguageSignal, shareDiagnostic, updateDiagnosticChat])

  const startTutor = useCallback(async () => {
    if (!currentPaper) return
    const sessionPaperId = currentPaper.id
    const sessionGen = lessonGenRef.current
    const activePlan = planRef.current || readingPlan(currentPaper.title)
    if (!planRef.current) { planRef.current = activePlan; setPlan(activePlan); checkpointIndexRef.current = 0; setCheckpointIndex(0) }
    tutorRef.current?.close()
    tutorRef.current = null
    // The diagnostic has its own voice, microphone and hold-Space handler; running it alongside the live tutor
    // made the two talk over each other and fight for the mic. Closing it stops its speech and recording.
    if (diagnosticChatRef.current) updateDiagnosticChat(null)
    setTutorMicMuted(true)
    if (document.hidden) {
      setTutorStatus('paused')
      setTutorDetail('Return to this page before starting the voice tutor.')
      return
    }
    setTutorStatus('connecting')
    const savedTranscript = transcriptRef.current
    checkpointTranscriptStartRef.current = savedTranscript.length
    setTutorDetail('Connecting to the voice tutor...')
    const voiceAudioContext = readerAudio.current || new AudioContext()
    readerAudio.current = null
    void voiceAudioContext.resume()
    try {
      const [configResponse, { HybridTutor }] = await Promise.all([
        readApiJson<{ streaming?: boolean; bargeIn?: boolean }>(fetch('/api/voice/config'), 'The local voice settings service'),
        import('./hybridTutor'),
      ])
      const voiceConfig = configResponse
      const callbacks: TutorCallbacks = {
        clearBoard: clearLessonBoard,
        presentTeachingBeat,
        drawDiagram,
        showSourcePage,
        placeOutsideImage: showOutsideImage,
        readSourcePage,
        moveCheckpoint,
        restartConcept,
        getSelection: () => editorRef.current ? getSelectionContext(editorRef.current) : null,
        getSelectionImage: () => editorRef.current ? getSelectionImage(editorRef.current) : Promise.resolve(undefined),
        getWhiteboardContext: () => editorRef.current && currentPaper ? getWhiteboardContext(editorRef.current, currentPaper.id, checkpointIndexRef.current) : 'No canvas is ready.',
        getTeachingState: beatId => editorRef.current && currentPaper ? getTeachingExecutionState(editorRef.current, currentPaper.id, beatId) : { beatId, actions: [] },
        onStatus: (nextStatus, detail) => {
          tutorStatusRef.current = nextStatus
          setTutorStatus(nextStatus)
          if (detail !== undefined) setTutorDetail(detail)
        },
        onTranscript: lines => {
          if (lessonGenRef.current !== sessionGen || currentPaperRef.current?.id !== sessionPaperId) return
          transcriptRef.current = lines
          setTranscript(lines)
          const latestPlan = planRef.current
          const targetPaper = currentPaperRef.current
          if (latestPlan && targetPaper) {
            void persistLessonState(latestPlan, checkpointIndexRef.current, false, targetPaper, lines)
              .catch(reason => setTutorDetail(`Conversation could not be saved: ${errorMessage(reason)}`))
          }
          // Each new learner utterance is read for confusion or wanting more (cheap rules, no extra model call).
          const latest = [...lines].reverse().find(line => line.role === 'You')?.text || ''
          if (latest && latest !== lastLearnerLineRef.current) { lastLearnerLineRef.current = latest; applyLanguageSignalRef.current(readLearnerSignal(latest)) }
        },
        onInterrupt: () => { drawAbortRef.current?.abort(); diagramAbortRef.current?.abort() },
      }
      const tutor = new HybridTutor(callbacks, voiceAudioContext, { streaming: voiceConfig.streaming !== false, bargeIn: voiceConfig.bargeIn !== false })
      tutorRef.current = tutor
      tutor.setLanguageGuide(languageGuide(languageLevelRef.current))
      const index = checkpointIndexRef.current
      await tutor.connect(currentPaper.title, buildCheckpointBrief(activePlan, index, knowledgeGraph, learnerEvidence, currentPaper.pageCount), savedTranscript)
      return { tutor, error: null }
    } catch (reason) {
      void voiceAudioContext.close()
      const message = errorMessage(reason)
      tutorRef.current?.close()
      tutorRef.current = null
      setTutorStatus('error')
      setTutorDetail(microphoneErrorMessage(reason) || message)
      return { tutor: null, error: microphoneErrorMessage(reason) || message }
    }
  }, [currentPaper, drawDiagram, knowledgeGraph, learnerEvidence, moveCheckpoint, presentTeachingBeat, readSourcePage, restartConcept, showOutsideImage, showSourcePage, updateDiagnosticChat, clearLessonBoard, persistLessonState])

  const stopAsk = useCallback(() => {
    askAbortRef.current?.abort()
    askAbortRef.current = null
  }, [])

  const pauseTutor = useCallback(() => {
    drawAbortRef.current?.abort(); diagramAbortRef.current?.abort(); askAbortRef.current?.abort()
    tutorRef.current?.pause()
    setTutorMicMuted(true)
    setTutorDetail('Lesson paused. Your canvas and checkpoint are saved.')
  }, [])

  const startTutorPushToTalk = useCallback(() => {
    const tutor = tutorRef.current
    if (!tutor) return
    setTutorMicMuted(false)
    setTutorDetail('Listening while held. Release to send.')
    void tutor.setMicMuted(false).then(started => {
      if (!started && tutorRef.current === tutor) setTutorMicMuted(true)
    })
  }, [])

  const endTutorPushToTalk = useCallback(() => {
    setTutorMicMuted(true)
    void tutorRef.current?.setMicMuted(true)
  }, [])

  const persistDetourOrigin = useCallback((next: ReadingDetourOrigin | null) => {
    detourOriginRef.current = next
    setDetourOriginState(next)
    const activePlan = planRef.current
    const targetPaper = currentPaperRef.current
    if (activePlan && targetPaper) {
      void persistLessonState(activePlan, checkpointIndexRef.current, false, targetPaper, transcriptRef.current)
    }
  }, [persistLessonState])

  const resumeTutor = useCallback(() => {
    const activePlan = planRef.current
    if (!activePlan) return
    const index = checkpointIndexRef.current
    const checkpoint = activePlan.sessions[index]
    if (!tutorRef.current) { void startTutor(); return }
    tutorRef.current.syncTranscript(transcriptRef.current)
    tutorRef.current.resume(buildCheckpointBrief(activePlan, index, knowledgeGraph, learnerEvidence, currentPaper?.pageCount))
    setTutorDetail(`Resuming ${checkpoint.title}.`)
  }, [currentPaper, knowledgeGraph, learnerEvidence, startTutor])

  const stopTutor = useCallback(() => {
    drawAbortRef.current?.abort(); diagramAbortRef.current?.abort(); askAbortRef.current?.abort()
    tutorRef.current?.close()
    tutorRef.current = null
    setTutorMicMuted(true)
    setTutorStatus('stopped')
    setTutorDetail('Conversation stopped. Your checkpoint and canvas remain saved.')
  }, [])

  const askTutor = useCallback(async (
    question: string,
    selectionImage?: string,
    selectionContext?: ReturnType<typeof getSelectionContext>,
    options?: { targetPaper?: ImportedPaper; quote?: string; sourcePage?: number; intent?: ReadingAskIntent; practicePrompt?: string; practiceOrigin?: { sourceId?: string; page?: number; sourcePages?: number[]; quote?: string }; isDetour?: boolean },
  ): Promise<boolean> => {
    lastLearnerLineRef.current = question
    applyLanguageSignalRef.current(readLearnerSignal(question))
    const paper = options?.targetPaper || currentPaper
    if (!paper) throw new Error('Open a source before asking a question.')
    const sessionGen = lessonGenRef.current
    const activePlan = planRef.current || readingPlan(paper.title)
    if (!planRef.current) { planRef.current = activePlan; setPlan(activePlan); checkpointIndexRef.current = 0; setCheckpointIndex(0) }
    const base = activePlan.sessions[checkpointIndexRef.current]
    const checkpoint = { ...base, sourcePages: base.sourcePages }
    const activeVoice = pageContext.current.view === 'lesson' && tutorRef.current && ['listening', 'speaking', 'drawing'].includes(tutorStatus)
    const boundPages = options?.practiceOrigin?.sourcePages?.length
      ? options.practiceOrigin.sourcePages
      : (options?.practiceOrigin?.page ? [options.practiceOrigin.page] : undefined)
    const effectiveQuote = options?.practiceOrigin?.quote ?? options?.quote
    const effectiveSourcePage = options?.practiceOrigin?.page ?? options?.sourcePage
    if (activeVoice && (!options?.intent || options.intent === 'explain')) {
      tutorRef.current!.syncTranscript(transcriptRef.current.filter(line => !line.pending))
      tutorRef.current!.ask(question)
      return true
    }
    if (activeVoice && options?.intent === 'check_attempt' && options.practicePrompt) {
      tutorRef.current!.syncTranscript(transcriptRef.current.filter(line => !line.pending))
      const originEvidence = boundPages?.length
        ? readPaperEvidence(paper.text, boundPages.slice(0, 3), paper.pageCount, [options.practicePrompt, effectiveQuote || ''].filter(Boolean).join(' ')).map(item => item.text).join('\n\n')
        : ''
      const originNote = effectiveSourcePage || boundPages?.length
        ? ` (grounded in segment/page ${boundPages?.join(', ') || effectiveSourcePage}${effectiveQuote ? `; passage: "${effectiveQuote}"` : ''})`
        : ''
      tutorRef.current!.ask(`Here is my attempt at "${options.practicePrompt}"${originNote}: ${question}\nEvaluate it against that exact passage and name any misconception.${originEvidence ? `\n\nOriginal evidence:\n${originEvidence}` : ''}`)
      return true
    }
    askAbortRef.current?.abort()
    const controller = new AbortController()
    askAbortRef.current = controller
    const editor = pageContext.current.view === 'lesson' ? editorRef.current : null
    const selection = selectionContext || (editor ? getSelectionContext(editor) : null)
    const preferredPages = boundPages || (effectiveSourcePage ? [effectiveSourcePage] : base.sourcePages)
    const queryWithContext = [options?.practicePrompt || '', question, effectiveQuote || '', selection?.shapes.map(shape => shape.text).join(' ') || ''].filter(Boolean).join(' ')
    const matchedPages = questionPages(paper.text, queryWithContext, paper.pageCount, preferredPages)
    checkpoint.sourcePages = options?.intent === 'check_attempt'
      ? pinBoundPages(boundPages, matchedPages, paper.pageCount)
      : matchedPages

    const baseHistory = transcriptRef.current.filter(line => !line.pending)
    const learnerLine: TranscriptLine = {
      role: 'You',
      text: question,
      ...(effectiveQuote ? { quote: effectiveQuote.slice(0, 1200) } : {}),
      ...(effectiveSourcePage ? { sourcePage: effectiveSourcePage } : {}),
      ...(options?.isDetour ? { isDetour: true } : {}),
    }
    let pendingStage = effectiveSourcePage
      ? `Reading p. ${effectiveSourcePage}…`
      : (checkpoint.sourcePages[0] ? `Reading p. ${checkpoint.sourcePages[0]}…` : 'Thinking…')
    let streamingText = ''
    const pushOptimistic = () => {
      if (controller.signal.aborted || pageContext.current.currentId !== paper.id || lessonGenRef.current !== sessionGen) return
      const pendingLine: TranscriptLine = {
        role: 'Tutor',
        text: streamingText,
        pending: true,
        pendingStage,
        ...(options?.isDetour ? { isDetour: true } : {}),
      }
      const next = [...baseHistory, learnerLine, pendingLine].slice(-8)
      transcriptRef.current = next
      setTranscript(next)
    }
    pushOptimistic()

    let deltaTimer: number | undefined
    const scheduleDeltaFlush = () => {
      if (deltaTimer !== undefined) return
      deltaTimer = window.setTimeout(() => {
        deltaTimer = undefined
        pushOptimistic()
      }, 45)
    }

    const wantsBoardSketch = pageContext.current.view === 'lesson'
      && /\b(?:draw|diagram|visual(?:ize|ise|ization)?|sketch|illustrate)\b/i.test(question)
      && !/\b(?:table|compare|comparison|chart|bar|line|graph|timeline)\b/i.test(question)
    let parallelDiagramPromise: Promise<unknown> | null = null
    if (wantsBoardSketch) {
      parallelDiagramPromise = drawDiagram(
        0,
        `Illustrate this explanation: ${question}${effectiveQuote ? `\nFocused passage: ${effectiveQuote}` : ''}`,
      ).catch(() => undefined)
    }

    let result
    try {
      const markedImage = selectionImage || (selection && editor ? await getSelectionImage(editor).catch(() => undefined) : undefined)
      if (controller.signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError')
      result = await askReadingTutor({
        title: paper.title,
        question,
        checkpoint,
        paperEvidence: readPaperEvidence(paper.text, checkpoint.sourcePages, paper.pageCount, [queryWithContext, checkpoint.pageFocus].filter(Boolean).join(' ')),
        selection,
        selectionImage: markedImage,
        history: baseHistory,
        quote: effectiveQuote,
        sourcePage: effectiveSourcePage,
        intent: options?.intent,
        practicePrompt: options?.practicePrompt,
      }, {
        signal: controller.signal,
        onStage: stage => {
          pendingStage = stage
          pushOptimistic()
        },
        onDelta: partial => {
          streamingText = partial
          scheduleDeltaFlush()
        },
      })
    } catch (reason) {
      if (deltaTimer !== undefined) window.clearTimeout(deltaTimer)
      if (askAbortRef.current === controller) askAbortRef.current = null
      if ((reason as { name?: string } | null)?.name === 'AbortError') {
        if (parallelDiagramPromise) diagramAbortRef.current?.abort()
        if (pageContext.current.currentId === paper.id && lessonGenRef.current === sessionGen) {
          transcriptRef.current = baseHistory
          setTranscript(baseHistory)
        }
        return false
      }
      if (parallelDiagramPromise) diagramAbortRef.current?.abort()
      if (pageContext.current.currentId === paper.id && lessonGenRef.current === sessionGen) {
        transcriptRef.current = baseHistory
        setTranscript(baseHistory)
      }
      throw reason
    }
    if (deltaTimer !== undefined) window.clearTimeout(deltaTimer)
    if (askAbortRef.current === controller) askAbortRef.current = null
    if (pageContext.current.currentId !== paper.id || lessonGenRef.current !== sessionGen) return false
    if (typeof result.answer !== 'string' || !result.answer.trim()) {
      transcriptRef.current = baseHistory
      setTranscript(baseHistory)
      throw new Error('The tutor returned no answer.')
    }
    let tutorReply = result.answer.trim()
    let widgetRenderedOnCanvas = false
    if (result.canvasWidget && pageContext.current.view === 'lesson' && editorRef.current) {
      if (parallelDiagramPromise) diagramAbortRef.current?.abort()
      const widget = result.canvasWidget
      const actionId = `chat_${crypto.randomUUID().replaceAll('-', '')}`
      try {
        await presentTeachingBeat({
          beatId: actionId, context: `Adding ${widget.title} to the canvas.`, speech: `Here is the requested ${widget.kind}.`,
          pauseMs: 0, waitForLearner: true, placement: 'new-section', anchorBeatId: '',
          actions: [{ _type: 'widget', id: actionId, atMs: 0, x: 0, y: 0, w: 380, h: 220, ...widget }],
        })
      } catch (reason) {
        setTutorStatus('error')
        setTutorDetail(errorMessage(reason))
        throw reason
      }
      widgetRenderedOnCanvas = true
      setTutorStatus('idle')
      setTutorDetail('Canvas updated.')
      tutorReply = `Added “${widget.title}” to the canvas.`
    }
    const citations = buildCitationsFromSegments(result.citedPages, paper.sourceSegments, paper.id, paper.title)
    const tutorLine: TranscriptLine = {
      role: 'Tutor',
      text: tutorReply,
      citedPages: result.citedPages,
      ...(citations.length ? { citations } : {}),
      needsDrawing: result.needsDrawing,
      ...(result.missingPrerequisite ? { missingPrerequisite: result.missingPrerequisite } : {}),
      ...(result.practice ? {
        practice: {
          ...result.practice,
          originSourceId: paper.id,
          originPage: effectiveSourcePage || result.citedPages[0] || preferredPages[0],
          originSourcePages: result.citedPages.length ? result.citedPages : preferredPages.slice(0, 3),
          ...(effectiveQuote ? { originQuote: effectiveQuote.slice(0, 1200) } : {}),
        },
      } : {}),
      ...(result.canvasWidget && !widgetRenderedOnCanvas ? { widget: result.canvasWidget } : {}),
      ...(options?.isDetour ? { isDetour: true } : {}),
    }
    const lines = [...baseHistory, learnerLine, tutorLine].slice(-8)
    transcriptRef.current = lines
    setTranscript(lines)
    tutorRef.current?.syncTranscript(lines)
    void persistLessonState(planRef.current || activePlan, checkpointIndexRef.current, false, currentPaperRef.current || paper, lines)
      .catch(reason => setTutorDetail(`Conversation could not be saved: ${errorMessage(reason)}`))
    if (pageContext.current.view === 'lesson' && !result.canvasWidget && !parallelDiagramPromise && /\b(?:draw|diagram|visual(?:ize|ise|ization)?|sketch|illustrate)\b/i.test(question)) {
      void drawDiagram(0, `Illustrate this explanation: ${question}\n${result.answer}`).catch(() => undefined)
    }
    return true
  }, [currentPaper, tutorStatus, presentTeachingBeat, drawDiagram, persistLessonState])

  const prefetchStarter = useCallback((
    question: string,
    options?: { targetPaper?: ImportedPaper; quote?: string; sourcePage?: number; intent?: ReadingAskIntent },
  ) => {
    const paper = options?.targetPaper || currentPaper
    if (!paper || askAbortRef.current) return
    const activeVoice = pageContext.current.view === 'lesson' && tutorRef.current && ['listening', 'speaking', 'drawing'].includes(tutorStatus)
    if (activeVoice) return
    const activePlan = planRef.current || readingPlan(paper.title)
    const base = activePlan.sessions[checkpointIndexRef.current]
    const checkpoint = { ...base, sourcePages: base.sourcePages }
    const preferredPages = options?.sourcePage ? [options.sourcePage] : base.sourcePages
    const queryWithContext = [question, options?.quote || ''].filter(Boolean).join(' ')
    checkpoint.sourcePages = questionPages(paper.text, queryWithContext, paper.pageCount, preferredPages)
    prefetchReadingStarter({
      title: paper.title,
      question,
      checkpoint,
      paperEvidence: readPaperEvidence(paper.text, checkpoint.sourcePages, paper.pageCount, [queryWithContext, checkpoint.pageFocus].filter(Boolean).join(' ')),
      history: transcriptRef.current.filter(line => !line.pending),
      quote: options?.quote,
      sourcePage: options?.sourcePage,
      intent: options?.intent,
    })
  }, [currentPaper, tutorStatus])

  useEffect(() => {
    if (view !== 'lesson' || !whiteboardReady || !readerMoment || currentPaper?.id !== readerMoment.sourceId) return
    if (processingMoment.current === readerMoment) return
    processingMoment.current = readerMoment
    const moment = readerMoment
    setReaderMoment(null)
    const version = navigationVersion.current
    void (async () => {
      const editor = editorRef.current
      if (!editor) return
      if (!planRef.current) {
        const nextPlan = readingPlan(currentPaper.title)
        nextPlan.sessions[0].sourcePages = [moment.page]
        planRef.current = nextPlan; setPlan(nextPlan); checkpointIndexRef.current = 0; setCheckpointIndex(0)
      }
      let result: { imageUrl?: string; message: string }
      if (moment.snapshot) {
        const controller = new AbortController()
        drawAbortRef.current = controller
        result = await placeSourceImage(editor, moment.snapshot, currentPaper.id, `${currentPaper.title} at ${Math.floor(moment.seconds || 0)} seconds`, checkpointIndexRef.current, controller.signal, `reader-${Math.floor(moment.seconds || 0)}`)
      } else result = await showSourcePage(moment.page)
      if (editorRef.current !== editor || navigationVersion.current !== version) return
      if (!result.imageUrl) {
        const id = createShapeId(`reading-${currentPaper.id}-${moment.page}`)
        if (!editor.getShape(id)) editor.createShape({ id, type: 'text', x: 0, y: 160, meta: { owner: 'source', paperId: currentPaper.id, pageNumber: moment.page, checkpointId: String(checkpointIndexRef.current) }, props: { richText: toRichText(readPaperPage(currentPaper.text, moment.page, currentPaper.pageCount)), font: 'sans', size: 'l', w: Math.min(620, Math.max(280, editor.getViewportScreenBounds().w * 0.85)), autoSize: false } })
        editor.select(id)
        const bounds = editor.getShapePageBounds(id)
        if (bounds) editor.zoomToBounds(bounds, { targetZoom: 0.8 })
      }
      if (moment.widget) {
        const widgetActionId = `reader_widget_${crypto.randomUUID().replaceAll('-', '')}`
        await presentTeachingBeat({
          beatId: widgetActionId, context: `Showing "${moment.widget.title}" from the reader.`, speech: '', pauseMs: 0, waitForLearner: true, placement: 'new-section', anchorBeatId: '',
          actions: [{ _type: 'widget', id: widgetActionId, atMs: 0, x: 0, y: 0, w: 420, h: 260, ...moment.widget }],
        })
        if (navigationVersion.current !== version) return
      }
      setTutorDetail(moment.widget ? `Placed "${moment.widget.title}" on the whiteboard.` : 'Your source is on the whiteboard. Looking at this part together...')
      const selectionImage = await getSelectionImage(editor).catch(() => undefined)
      if (navigationVersion.current !== version) return
      let tutor = tutorRef.current
      if (tutor?.connected) {
        const activePlan = planRef.current!
        tutor.syncTranscript(transcriptRef.current)
        tutor.resume(buildCheckpointBrief(activePlan, checkpointIndexRef.current, knowledgeGraph, learnerEvidence, currentPaper.pageCount))
      } else {
        const connection = await startTutor()
        if (!connection?.tutor?.connected) throw new Error(connection?.error || 'Could not connect the voice tutor.')
        tutor = connection.tutor
      }
      if (navigationVersion.current !== version) { tutor.pause(); return }
      const widgetContext = moment.widget
        ? ` The data widget "${moment.widget.title}" (${JSON.stringify(moment.widget)}) is already placed on the canvas—walk through its values without recreating it.`
        : ''
      tutor.ask(explanationQuestion(currentPaper.title, moment.page, moment.quote, moment.seconds, moment.question) + ` Use page ${moment.page} as the source segment.${widgetContext}`, { imageUrl: selectionImage, explainOnBoard: !moment.widget })
      editor.selectNone()
    })().catch(reason => { if (navigationVersion.current === version) { setHandoffError(errorMessage(reason)); setTutorStatus('error'); setTutorDetail(errorMessage(reason)) } })
  }, [view, whiteboardReady, readerMoment, currentPaper, currentId, showSourcePage, presentTeachingBeat, startTutor, knowledgeGraph, learnerEvidence])

  const storeTeachingPlan = useCallback(async (paper: ImportedPaper, nextPlan: TeachingPlan, pendingJob: { jobId: string; paperId: string } | null = null) => {
    if (currentId !== paper.id) return
    completionCelebratedRef.current = false
    setLessonComplete(false)
    const { paper: updatedPaper, graph } = await saveLearningPlan(
      paper, nextPlan, graph => recordPlanKnowledge(graph, nextPlan, paper.id, paper.title, paper.sourceSegments), true, 0, [paper.id, ...selectedSourceIds.filter(id => id !== paper.id)], pendingJob, omittedSourcesRef.current,
    )
    if (currentId !== paper.id) return
    setPapers(items => items.map(item => item.id === updatedPaper.id ? updatedPaper : item))
    knowledgeGraphRef.current = graph
    setKnowledgeGraph(graph)
    planRef.current = nextPlan
    checkpointIndexRef.current = 0
    setPlan(nextPlan)
    setCheckpointIndex(0)
    transcriptRef.current = []
    setTranscript([])
    setTutorStatus('idle')
    setTutorDetail('Read at your own pace. Ask about a passage, or connect voice when you want to talk.')
    setStatus(`Teaching plan ready for "${paper.title}"`)
  }, [currentId, selectedSourceIds])

  const generateTeachingPlan = useCallback(async (goal?: string) => {
    if (!currentPaper) return
    const paper = currentPaper
    const omittedExtras = (currentMaterial?.combined.omittedSources || []).filter(item => item.id !== paper.id && item.reason === 'omitted')
    if (omittedExtras.length) {
      const names = omittedExtras.map(item => `"${item.title}"`).join(', ')
      const msg = `Cannot build a combined lesson: ${names} exceeded the 300-segment / 1.5M character limit and was excluded. Deselect extra sources or split large files.`
      setError(msg)
      setStatus(msg)
      setTutorDetail(msg)
      return
    }
    const truncatedNotice = (currentMaterial?.combined.omittedSources || []).some(item => item.reason === 'truncated')
    const sessionGen = lessonGenRef.current
    setPlanBusy(true)
    setError('')
    setStatus(truncatedNotice ? 'Some extra segments were trimmed to fit the 300-segment limit; planning lesson...' : 'The teaching agent is planning your lesson...')

    try {
      const learningGoal = paper.sourceKind === 'topic'
        ? `Understand what ${paper.title} is and how it works: its core ideas and mechanics, without tangents.`
        : goal?.trim() || defaultLearningGoal
      const priorKnowledge = relevantKnowledge(knowledgeGraph, [paper.id, ...selectedSourceIds])
      // Fast path: checkpoint 1 now; the agent team plans the rest in the background. Falls back to one full plan.
      let nextPlan: TeachingPlan
      let jobId = ''
      try {
        const fast = await requestFastPlan({
          paperTitle: paper.title, sourceKind: paper.sourceKind, pageCount: paper.pageCount, text: paper.text, learningGoal,
          projectId: activeProjectIdRef.current, knowledge: learnerKnowledge.slice(0, 100), evidence: learnerEvidence.slice(-20), priorKnowledge,
          languageLevel: languageLevelRef.current, force: Boolean(goal),
        })
        nextPlan = fast.plan
        jobId = fast.jobId || ''
      } catch {
        nextPlan = await requestAdaptivePlan({
          paperTitle: paper.title, sourceKind: paper.sourceKind, pageCount: paper.pageCount, text: paper.text,
          diagnostic: { goal: learningGoal, questions: [] }, answers: [],
          knowledge: learnerKnowledge.slice(0, 100), evidence: learnerEvidence.slice(-20), priorKnowledge,
        })
      }
      if (currentId !== paper.id || lessonGenRef.current !== sessionGen) return
      awaitingNextRef.current = false
      await storeTeachingPlan(paper, nextPlan, jobId ? { jobId, paperId: paper.id } : null)
      trackCourseJob(jobId ? { jobId, paperId: paper.id, status: 'running' } : null)
      // A diagnostic that finished before the job existed hands its findings over now.
      const finished = diagnosticResultRef.current
      if (jobId && finished?.paperId === paper.id) shareDiagnostic(paper.id, finished.summary)
      if (jobId) {
        setStatus(`Checkpoint 1 is ready. The rest of "${paper.title}" is being planned in the background.`)
        setTutorDetail('Checkpoint 1 is ready. The rest of the course is being planned in the background; start whenever you like.')
      }
    } catch (reason) {
      if (currentId !== paper.id || lessonGenRef.current !== sessionGen) return
      const message = errorMessage(reason)
      setError(message)
      setStatus(message)
      setTutorStatus('error')
      setTutorDetail(message)
    } finally {
      setPlanBusy(false)
    }
  }, [currentPaper, currentMaterial, currentId, selectedSourceIds, knowledgeGraph, learnerKnowledge, learnerEvidence, storeTeachingPlan, trackCourseJob, shareDiagnostic])

  // Compare and deep-dive lessons start planning on their own once the combined sources are in place.
  useEffect(() => {
    if (!pendingGoal || view !== 'lesson' || planBusy || !currentPaper) return
    if (selectedSourceIds.join('|') !== pendingGoal.extra.join('|')) return
    const goal = pendingGoal.goal
    setPendingGoal(null)
    void generateTeachingPlan(goal)
  }, [pendingGoal, selectedSourceIds, view, planBusy, currentPaper, generateTeachingPlan])

  useEffect(() => {
    loadProjects().then(list => { projectsRef.current = list; setProjects(list); setProjectsLoaded(true) }).catch(reason => { setError(errorMessage(reason)); setProjectsLoaded(true) })
  }, [])
  // First run with an existing library: gather it into a starter project so nothing looks lost.
  useEffect(() => {
    if (!projectsLoaded || !libraryReady || projectsRef.current.length || !papers.length) return
    updateProjects(() => [newProject('My library', 'Everything you imported before projects existed.', papers.map(p => p.id))])
  }, [projectsLoaded, libraryReady, papers, updateProjects])

  const summaryRequested = useRef(new Set<string>())
  useEffect(() => {
    if (!activeProject) return
    const projectId = activeProject.id
    for (const paper of projectSources) {
      if (paper.documentRole === 'process') continue
      const requestKey = `${projectId}:${paper.id}`
      if (isCurrentSummary(activeProject.summaries[paper.id]) || summaryRequested.current.has(requestKey)) continue
      summaryRequested.current.add(requestKey)
      setPendingSummaries(prev => new Set(prev).add(paper.id))
      summarizeSource(paper)
        .then(summary => updateProjects(list => list.map(p => p.id === projectId ? { ...p, summaries: { ...p.summaries, [paper.id]: summary } } : p)))
        .catch(reason => { summaryRequested.current.delete(requestKey); setAnalysisError({ projectId, message: errorMessage(reason) }) })
        .finally(() => setPendingSummaries(prev => { const next = new Set(prev); next.delete(paper.id); return next }))
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProject, papers, analysisRetry])

  const synthesisRequested = useRef(new Set<string>())
  useEffect(() => {
    if (!activeProject || contentSources.length < 2 || !contentSources.every(paper => isCurrentSummary(activeProject.summaries[paper.id]))) return
    const key = projectSynthesisKey(contentProject!, papers)
    const requestKey = `${activeProject.id}:${key}`
    if (activeProject.synthesisFor === key || synthesisRequested.current.has(requestKey)) return
    synthesisRequested.current.add(requestKey)
    synthesizeProject(contentProject!, contentSources)
      .then(synthesis => updateProjects(list => list.map(project => {
        if (project.id !== activeProject.id) return project
        // Recompute against current papers so a flip to process doesn't let an older synthesis overwrite a newer one.
        return projectSynthesisKey(project, papersRef.current) === key ? { ...project, synthesis, synthesisFor: key } : project
      })))
      .catch(reason => {
        const latest = projectsRef.current.find(p => p.id === activeProject.id)
        if (latest && projectSynthesisKey(latest, papersRef.current) === key) {
          setAnalysisError({ projectId: activeProject.id, message: errorMessage(reason) })
        }
      })
      .finally(() => synthesisRequested.current.delete(requestKey))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProject, papers, analysisRetry])


  /** Swaps in a plan that extends the current one, keeping the learner's place (or moving them on if they were waiting). */
  const applyExtendedPlan = useCallback(async (paper: ImportedPaper, nextPlan: TeachingPlan, advance: boolean) => {
    const index = checkpointIndexRef.current
    const nextIndex = Math.min(advance ? index + 1 : index, nextPlan.sessions.length - 1)
    const { paper: updated, graph } = await saveLearningPlan(
      paper, nextPlan, graph => recordPlanKnowledge(graph, nextPlan, paper.id, paper.title, paper.sourceSegments), false, nextIndex, [paper.id, ...selectedSourceIds.filter(id => id !== paper.id)], null,
    )
    if (currentId !== paper.id) return
    knowledgeGraphRef.current = graph
    setKnowledgeGraph(graph)
    setPapers(items => items.map(item => item.id === updated.id ? updated : item))
    planRef.current = nextPlan
    completionCelebratedRef.current = false
    setLessonComplete(false)
    setPlan(nextPlan)
    if (nextIndex !== index) checkpointTranscriptStartRef.current = transcriptRef.current.length
    checkpointIndexRef.current = nextIndex
    setCheckpointIndex(nextIndex)
    const brief = buildCheckpointBrief(nextPlan, nextIndex, graph, learnerEvidenceRef.current, paper.pageCount)
    if (advance) tutorRef.current?.continueFromCheckpointBrief(brief)
    else tutorRef.current?.updateCheckpointBrief(brief)
  }, [currentId, selectedSourceIds])

  /** Merges the background agents' checkpoints 2..N. Returns false when the plan changed mid-merge, so the caller retries. */
  const applyBackgroundPlan = useCallback(async (job: { jobId: string; paperId: string }) => {
    const paper = currentPaper
    const currentPlan = planRef.current
    if (!paper || paper.id !== job.paperId || !currentPlan) return true
    const advance = awaitingNextRef.current
    const merged = await mergeCourseJob(job.jobId, { currentPlan, completedCount: checkpointIndexRef.current + (advance ? 1 : 0), pageCount: paper.pageCount })
    if (planRef.current !== currentPlan || currentId !== paper.id) return false
    await applyExtendedPlan(paper, merged, advance)
    awaitingNextRef.current = false
    setStatus(advance ? 'Your next checkpoint is ready.' : `The rest of your course is ready: ${merged.sessions.length} checkpoints.`)
    setTutorDetail(advance ? 'The next checkpoint is open.' : `The rest of your course is ready: ${merged.sessions.length} checkpoints in all.`)
    return true
  }, [currentPaper, currentId, applyExtendedPlan])

  /** The background job failed or was lost (for example after a server restart): plan the rest with one revision call. */
  const planRestInForeground = useCallback(async (paperId: string) => {
    const paper = currentPaper
    const currentPlan = planRef.current
    if (!paper || paper.id !== paperId || !currentPlan) return
    const advance = awaitingNextRef.current
    const knowledge = knowledgeGraphRef.current
    try {
      const nextPlan = await requestAdaptiveRevision({
        paperTitle: paper.title, sourceKind: paper.sourceKind, pageCount: paper.pageCount, text: paper.text,
        currentPlan, completedCount: Math.min(currentPlan.sessions.length, Math.max(1, checkpointIndexRef.current + (advance ? 1 : 0))),
        knowledge: latestConceptEvidence(learnerEvidenceRef.current).slice(0, 100), evidence: learnerEvidenceRef.current.slice(-20),
        priorKnowledge: {
          ...relevantKnowledge(knowledge, [paper.id, ...selectedSourceIds]),
        },
      })
      if (planRef.current !== currentPlan) return
      await applyExtendedPlan(paper, nextPlan, advance)
      awaitingNextRef.current = false
      setStatus('The rest of your course is ready.')
    } catch (reason) {
      await updatePaperLessonFields(paper.id, cur => cur ? { ...cur, pendingJob: null } : cur).catch(() => undefined)
      setStatus(`The rest of the course could not be planned: ${errorMessage(reason)}`)
    }
  }, [currentPaper, applyExtendedPlan])

  // Poll the background planning job; merge its checkpoints in when done, or fall back if it failed or was lost.
  useEffect(() => {
    if (!courseJob || courseJob.status !== 'running') return
    if (courseJob.paperId !== currentId) { trackCourseJob(null); return }
    let stopped = false
    let timer = 0
    const finish = (status: 'done' | 'failed') => { if (!stopped) trackCourseJob({ ...courseJob, status }) }
    const tick = async () => {
      if (stopped) return
      try {
        const job = await readCourseJob(courseJob.jobId)
        if (stopped) return
        if (job.status === 'done') {
          try {
            if (await applyBackgroundPlan(courseJob)) { finish('done'); return }
          } catch (mergeError) {
            const statusCode = (mergeError as { status?: number })?.status
            const msg = errorMessage(mergeError)
            if (statusCode === 400 || statusCode === 422 || statusCode === 404 || /outside this|invalid|could not be merged|page count|completed checkpoint|400|422/i.test(msg)) {
              await planRestInForeground(courseJob.paperId)
              finish('failed')
              return
            }
          }
        } else if (job.status === 'failed') {
          await planRestInForeground(courseJob.paperId); finish('failed'); return
        } else {
          const message = formatCourseJobStage(job.stage, job.detail)
          setStatus(message)
          if (tutorStatusRef.current === 'idle') setTutorDetail(message)
        }
      } catch (reason) {
        if (/not found/i.test(errorMessage(reason))) { await planRestInForeground(courseJob.paperId); finish('failed'); return }
      }
      if (!stopped) timer = window.setTimeout(tick, 4000)
    }
    timer = window.setTimeout(tick, 4000)
    return () => { stopped = true; window.clearTimeout(timer) }
  }, [courseJob, currentId, applyBackgroundPlan, planRestInForeground, trackCourseJob])

  const refreshKnowledgeGraph = useCallback(() => {
    void loadKnowledgeGraph().then(graph => {
      knowledgeGraphRef.current = graph
      setKnowledgeGraph(graph)
    }).catch(() => setStatus('Could not refresh the knowledge graph.'))
  }, [])

  useEffect(() => {
    window.addEventListener('focus', refreshKnowledgeGraph)
    return () => {
      window.removeEventListener('focus', refreshKnowledgeGraph)
    }
  }, [refreshKnowledgeGraph])


  return (
    <main className="app-shell" data-view={view}>
      <header className="topbar">
        <nav className="crumbs" aria-label="Location">
          <button className="brand" onClick={() => navigate('projects', null)} aria-current={view === 'projects' ? 'page' : undefined}><Wordmark size={26} /></button>
          {view !== 'projects' && activeProject && <><span className="crumb-sep" aria-hidden="true">/</span><button className="crumb-link" onClick={() => navigate('board')} aria-current={view === 'board' ? 'page' : undefined}>{activeProject.name}</button></>}
          {view === 'board' && <><span className="crumb-sep" aria-hidden="true">/</span><span className="crumb-current" aria-current="page">Board</span></>}
          {view === 'lesson' && currentPaper && <><span className="crumb-sep" aria-hidden="true">/</span><span className="crumb-current" aria-current="page">{currentPaper.title}</span></>}
        </nav>
        {view === 'board' && <button className="deep-learn-top" onClick={openDeep} disabled={!contentSources.length} title={contentSources.length ? `Learn all ${contentSources.length} content ${contentSources.length === 1 ? 'source' : 'sources'} in this project, start to finish` : 'Add a content source to learn this project'}>Deep learn project</button>}
        <div className="top-actions">
          <Button size="sm" variant="outline" className="top-index-btn" onClick={() => setPaletteOpen(true)} aria-label="Open workspace index">
            <MagnifyingGlass size={15} weight="regular" aria-hidden="true" />
            <span>Index</span>
            <kbd className="alm-kbd">⌘K</kbd>
          </Button>
          {view === 'board' && <button className="board-role-tag add-sources-badge" onClick={() => navigate('overview')}>Add sources</button>}
          {view === 'overview' && <Button size="sm" variant="outline" onClick={() => navigate('board')}>Board</Button>}
          {view === 'lesson' && currentPaper && <Button size="sm" variant="outline" onClick={() => { tutorRef.current?.pause(); drawAbortRef.current?.abort(); setWhiteboardReady(false); navigate('reader') }}>Back to reading</Button>}
          {view === 'lesson' && activeProject && <Button size="sm" variant="outline" onClick={() => navigate('overview')}>Sources</Button>}
          <Button size="sm" variant="outline" title={`Signed in as ${user.email}`} onClick={() => setAccountOpen(true)}>Account</Button>
        </div>
      </header>

      <div className="workspace">
        <section className="canvas-column">
          {view === 'projects' ? <div className="bookcase-home"><Bookcase sources={papers.filter(paper => paper.documentRole !== 'process')} onOpen={openLesson} onAdd={openAdd} /><details className="bookcase-collections"><summary>Collections and project boards</summary><ProjectsPage
            projects={projects}
            papers={papers}
            loading={!projectsLoaded || !libraryReady}
            onOpen={id => navigate('overview', id)}
            onCreate={(name, description) => { const p = newProject(name, description); updateProjects(list => [p, ...list]); navigate('board', p.id) }}
            onDelete={project => { if (confirm(`Delete the project "${project.name}"? Its sources stay in your library.`)) updateProjects(list => list.filter(p => p.id !== project.id)) }}
          /></details></div> : view === 'overview' && activeProject ? <ProjectOverview
            project={activeProject}
            sources={projectSources}
            library={papers}
            pendingSummaries={pendingSummaries}
            onLearn={openLesson}
            onBoard={() => navigate('board')}
            onDeep={openDeep}
            onAdd={openAdd}
            onAttach={id => { setAnalysisError(null); updateProjects(list => list.map(p => p.id === activeProject.id ? { ...p, sourceIds: [...p.sourceIds, id] } : p)) }}
            onDetach={id => { setAnalysisError(null); updateProjects(list => list.map(p => p.id === activeProject.id ? { ...p, sourceIds: p.sourceIds.filter(s => s !== id) } : p)) }}
          /> : view === 'board' && activeProject ? (libraryReady && <Board
            key={activeProject.id} canvasKey={projectBoardKey(activeProject.id)} papers={projectSources} summaries={projectSummaries}
            synthesis={projectSynthesisCurrent ? activeProject.synthesis || null : null} hiddenConnectionPairs={activeProject.hiddenConnectionPairs || []}
            analysisStatus={projectAnalysisStatus} analysisError={analysisError?.projectId === activeProject.id ? analysisError.message : null}
            onRetry={() => { setAnalysisError(null); setAnalysisRetry(value => value + 1) }}
            onHideConnection={pair => updateProjects(list => list.map(project => project.id === activeProject.id ? { ...project, hiddenConnectionPairs: [...new Set([...(project.hiddenConnectionPairs || []), pair])] } : project))}
            onRestoreConnection={pair => updateProjects(list => list.map(project => project.id === activeProject.id ? { ...project, hiddenConnectionPairs: (project.hiddenConnectionPairs || []).filter(item => item !== pair) } : project))}
            onRestoreHiddenConnections={() => updateProjects(list => list.map(project => project.id === activeProject.id ? { ...project, hiddenConnectionPairs: [] } : project))}
            onOpen={openLesson} onCompare={openCompare} onAdd={openAdd}
            onChangeRole={changeDocumentRole}
          />)
          : view === 'reader' && papers.find(paper => paper.id === currentId) ? <SourceReader
            key={`${currentId}-${readerRestore?.sourceId === currentId ? `${readerRestore.page}-${Boolean(readerRestore.quote)}` : 'default'}`}
            source={papers.find(paper => paper.id === currentId)!}
            transcript={selectedSourceIds.length > 0 ? [] : transcript}
            detourOrigin={detourOrigin}
            initialRestore={readerRestore}
            onDetourChange={origin => persistDetourOrigin(origin)}
            onReturnFromDetour={origin => {
              persistDetourOrigin(null)
              setReaderRestore({ sourceId: origin.sourceId, page: origin.page, quote: origin.quote })
              if (origin.view === 'lesson') {
                if (typeof origin.checkpointIndex === 'number') selectCheckpoint(origin.checkpointIndex)
                navigate('lesson', activeProjectId, origin.sourceId)
              } else {
                navigate('reader', activeProjectId, origin.sourceId)
              }
            }}
            onOpenSourcePage={citation => {
              if (!citation.sourceId || !papers.some(p => p.id === citation.sourceId)) return
              setReaderRestore({ sourceId: citation.sourceId, page: citation.localPage })
              navigate('reader', activeProjectId, citation.sourceId)
            }}
            onAskInline={async (ask: ReaderInlineAsk) => {
            const target = papers.find(paper => paper.id === ask.sourceId)
            return askTutor(ask.question || '', undefined, undefined, {
              targetPaper: target,
              quote: ask.quote,
              sourcePage: ask.page,
              intent: ask.intent,
              practicePrompt: ask.practicePrompt,
              practiceOrigin: ask.practiceOrigin,
              isDetour: ask.isDetour,
            })
          }}
            onPrefetchInline={ask => {
              const target = papers.find(paper => paper.id === ask.sourceId)
              prefetchStarter(ask.question || '', { targetPaper: target, quote: ask.quote, sourcePage: ask.page, intent: ask.intent })
            }}
            onStopInline={stopAsk}
            onPrepareExplain={() => {
            if (!tutorRef.current?.connected) { void readerAudio.current?.close(); readerAudio.current = new AudioContext(); void readerAudio.current.resume() }
          }} onBack={() => navigate(activeProject ? 'overview' : 'projects')} onExplain={moment => {
            const corpusChanged = selectedSourceIds.length > 0 || moment.sourceId !== currentId
            if (corpusChanged) {
              stopAsk()
              tutorRef.current?.close()
              tutorRef.current = null
              lessonGenRef.current += 1
              planRef.current = null
              setPlan(null)
              transcriptRef.current = []
              setTranscript([])
              detourOriginRef.current = null
              setDetourOriginState(null)
              lastLearnerLineRef.current = ''
              trackCourseJob(null)
              awaitingNextRef.current = false
              if (selectedSourceIds.length > 0) {
                void updatePaperLessonFields(moment.sourceId, () => undefined)
                  .then(updated => setPapers(list => list.map(p => p.id === updated.id ? updated : p)))
                  .catch(() => undefined)
              }
            } else {
              tutorRef.current?.pause()
            }
            setWhiteboardReady(false)
            setSelectedSourceIds([])
            setHandoffError('')
            setTutorStatus('connecting')
            setTutorDetail('Bringing this part to the whiteboard...')
            setReaderMoment(moment)
            navigate('lesson', activeProjectId, moment.sourceId)
          }} />
          : view !== 'lesson' ? <ProjectsPage projects={projects} papers={papers} loading={!projectsLoaded || !libraryReady} onOpen={id => navigate('overview', id)} onCreate={(name, description) => { const p = newProject(name, description); updateProjects(list => [p, ...list]); navigate('board', p.id) }} onDelete={project => { if (confirm(`Delete the project "${project.name}"? Its sources stay in your library.`)) updateProjects(list => list.filter(p => p.id !== project.id)) }} /> : <>
          <div className={`canvas-area ${dragging ? 'canvas-dragging' : ''}`} onDragEnter={event => { event.preventDefault(); setDragging(true) }} onDragOver={event => event.preventDefault()} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false) }} onDrop={onCanvasDrop}>

            {libraryReady && <PersistentTldraw key={currentPaper?.id || 'blank'} components={paperCanvasComponents} shapeUtils={lessonShapeUtils} canvasKey={currentPaper ? paperCanvasPersistenceKey(currentPaper.id) : 'margin-paper-v2-empty'} onMount={editor => {
              selectionCleanupRef.current?.()
              editorRef.current = editor
              tutorDiagramBoundsRef.current = null
              setShowReturnToTutor(false)
              if (currentPaper) initializePaperCanvas(editor, currentPaper)
              setWhiteboardReady(true)
              const canvas = editor.getContainer().querySelector('.tl-canvas')
              const onPointerDown = () => {
                if (!['speaking', 'drawing', 'listening'].includes(tutorStatusRef.current) || boardGestureRef.current) return
                const tutor = tutorRef.current
                if (!tutor) return
                const interruptedWhileTalking = ['speaking', 'drawing'].includes(tutorStatusRef.current)
                boardGestureRef.current = { editor, tutor, beforeShapeIds: new Set(editor.getCurrentPageShapes().map(shape => shape.id)), interruptedWhileTalking }
                if (interruptedWhileTalking) tutor.interruptForBoardInteraction()
              }
              const onPointerUp = () => {
                const gesture = boardGestureRef.current
                if (!gesture || gesture.editor !== editor) return
                boardGestureRef.current = null
                window.setTimeout(() => {
                  if (editorRef.current !== editor || tutorRef.current !== gesture.tutor) return
                  const learnerAddedMark = editor.getCurrentPageShapes().some(shape => !gesture.beforeShapeIds.has(shape.id) && !shape.meta?.owner && ['draw', 'arrow', 'highlight'].includes(shape.type))
                  if (learnerAddedMark) gesture.tutor.askAboutSelection()
                  else if (gesture.interruptedWhileTalking) setTutorDetail('Take your time reading. Ask when you are ready.')
                  else if (editor.getSelectedShapeIds().length) gesture.tutor.askAboutSelection()
                }, 0)
              }
              canvas?.addEventListener('pointerdown', onPointerDown, true)
              window.addEventListener('pointerup', onPointerUp)
              window.addEventListener('pointercancel', onPointerUp)
              const stopSessionListener = editor.store.listen(() => {
                if (agentCursorPointRef.current) positionAgentCursor(agentCursorPointRef.current)
                const bounds = tutorDiagramBoundsRef.current
                if (bounds) {
                  const view = editor.getViewportPageBounds()
                  const visible = view.x <= bounds.x && view.y <= bounds.y && view.x + view.w >= bounds.x + bounds.w && view.y + view.h >= bounds.y + bounds.h
                  setShowReturnToTutor(!visible)
                }
              }, { scope: 'session' })
              return () => {
                stopSessionListener()
                canvas?.removeEventListener('pointerdown', onPointerDown, true)
                window.removeEventListener('pointerup', onPointerUp)
                window.removeEventListener('pointercancel', onPointerUp)
                if (boardGestureRef.current?.editor === editor) boardGestureRef.current = null
              }
            }} autoFocus />}
            <div ref={agentCursorRef} className="agent-cursor" aria-hidden="true" hidden>
              <svg viewBox="0 0 20 24" focusable="false"><path d="M2 1v19l5-5 4 8 3-1.5-4-8H17L2 1z" /></svg>
              <span>Tutor</span>
            </div>
            {dragging && <div className="canvas-drop-cover" aria-hidden="true"><span>Drop to import</span></div>}
            {planBusy && <PaperLoader compact={diagnosticChat?.paperId === currentId} label="Planning your lesson…" lines={[currentPaper?.title || 'Your lesson', ...((currentId && activeProject?.summaries[currentId]?.keyIdeas) || [])]} />}
            {currentPaper && diagnosticChat?.paperId === currentPaper.id && <DiagnosticChat
              title={currentPaper.title} turns={diagnosticChat.turns} busy={diagnosticChat.busy} done={diagnosticChat.done} summary={diagnosticChat.summary}
              error={diagnosticChat.error} level={languageLevel} onLevelChange={setLanguagePreference} planReady={!planBusy && Boolean(plan)}
              onAnswer={text => void answerDiagnostic(text)} onClose={() => updateDiagnosticChat(null)} onStart={() => void startTutor()}
            />}
            {!planBusy && tutorStatus === 'connecting' && <PaperLoader compact label="Getting ready…" />}
            {currentPaper && <LessonDock
              notice={handoffError && <div className="reader-handoff-error" role="alert"><p>{handoffError}</p><Button size="sm" onClick={() => { const moment = processingMoment.current; if (moment) { processingMoment.current = null; setHandoffError(''); setReaderMoment(moment) } }}>Try explanation again</Button></div>}
              plan={plan} planBusy={planBusy} checkpointIndex={checkpointIndex} status={tutorStatus} detail={tutorDetail || error}
              micMuted={tutorMicMuted} transcript={transcript} currentSourceId={currentPaper.id} detourOrigin={detourOrigin}
              onDetourChange={origin => persistDetourOrigin(origin)}
              onReturnFromDetour={origin => {
                persistDetourOrigin(null)
                if (origin.view === 'reader') {
                  setReaderRestore({ sourceId: origin.sourceId, page: origin.page, quote: origin.quote })
                  tutorRef.current?.pause(); drawAbortRef.current?.abort(); setWhiteboardReady(false)
                  navigate('reader', activeProjectId, origin.sourceId)
                } else {
                  if (typeof origin.checkpointIndex === 'number') selectCheckpoint(origin.checkpointIndex)
                  returnToTutor()
                }
              }}
              onSelectCitation={cite => { void showSourcePage(cite.page).then(result => setTutorDetail(result.message)) }}
              videoSegments={videoSegments} showReturnToTutor={showReturnToTutor} onReturnToTutor={returnToTutor}
              onBuild={() => void generateTeachingPlan()} onAsk={(question, options) => askTutor(question, undefined, undefined, options)} onPrefetchAsk={(question, options) => prefetchStarter(question, options)} onStopAsk={stopAsk} onStart={() => void startTutor()} onPause={pauseTutor} onResume={resumeTutor} onStop={stopTutor}
              onSelectCheckpoint={selectCheckpoint} onTalkStart={startTutorPushToTalk} onTalkEnd={endTutorPushToTalk}
              onShowVideoSegment={async pageNumber => { const result = await showSourcePage(pageNumber); setTutorDetail(result.message) }}
            />}
            {lessonComplete && <div className="lesson-completion" role="status" aria-live="polite">
              <Confetti width={windowSize.width} height={windowSize.height} numberOfPieces={220} recycle={false} colors={['#b51d62', '#26384d', '#eef1f5', '#2a6e4d', '#8e621f']} />
              <section className="lesson-completion-card">
                <strong>You’re done!</strong>
                <span>Do you have any questions?</span>
                <button onClick={() => setLessonComplete(false)}>Close</button>
              </section>
            </div>}
          </div>
          </>}
        </section>

      </div>

      <dialog ref={modalRef} className="ingest-dialog" onClose={() => setAddOpen(false)} onMouseDown={event => { if (event.target === modalRef.current) setAddOpen(false) }}>
        <div className="ingest-dialog-surface">
          <div className="dialog-head"><h2>Add material</h2><button className="dialog-close" onClick={() => setAddOpen(false)} aria-label="Close import dialog"><X size={16} weight="regular" aria-hidden="true" /></button></div>
          <IntakePanel busy={busy} progress={progress} error={error} onFiles={files => void importFiles(files)} onUrl={url => void importUrl(url)} onTopic={topic => void createTopicLesson(topic)} />
        </div>
      </dialog>
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        sources={papers.filter(p => p.documentRole !== 'process')}
        projects={projects}
        onOpenSource={openLesson}
        onOpenProject={id => navigate('overview', id)}
        onAddMaterial={openAdd}
        onOpenAccount={() => setAccountOpen(true)}
      />
      {accountOpen && <AccountSettings user={user} onUserUpdated={onUserUpdated} onSignOut={onSignOut} onClose={() => setAccountOpen(false)} />}
      <Toaster position="bottom-right" toastOptions={{ style: { background: 'var(--color-sheet)', border: '1px solid var(--color-rule-2)', color: 'var(--color-ink)', fontFamily: 'var(--font-display)', borderRadius: 'var(--radius-card)' } }} />
      <div className="status-live" role="status">{status}</div>
    </main>
  )
}
