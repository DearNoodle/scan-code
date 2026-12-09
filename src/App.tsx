import { useEffect, useRef, useState } from 'react'
import {
  createInitialState,
  sessionReducer,
  type CodeType,
  type SessionState,
} from './session/session'
import { encode } from './encoder/bwip'
import { deleteSet, loadSet, saveSet, type LabelSet } from './sets/sets'
import { localSetStore } from './sets/localStore'

const TYPES: { value: CodeType; label: string; hint: string }[] = [
  { value: '2', label: 'Code 39', hint: '2' },
  { value: '4', label: 'Code 128', hint: '4' },
  { value: '11', label: 'QR Code', hint: '11' },
  { value: '12', label: 'PDF417', hint: '12' },
  { value: '13', label: 'Data Matrix', hint: '13' },
]

const NATIVE: Record<CodeType, { w: number; h: number }> = {
  '2': { w: 480, h: 160 },
  '4': { w: 480, h: 160 },
  '11': { w: 320, h: 320 },
  '12': { w: 480, h: 200 },
  '13': { w: 320, h: 320 },
}

export default function App() {
  const [state, setState] = useState<SessionState>(() => createInitialState())
  const [busy, setBusy] = useState(false)
  const [previewIndex, setPreviewIndex] = useState<number | null>(null)
  const [editingRowId, setEditingRowId] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [sets, setSets] = useState<LabelSet[]>(() => localSetStore.load())
  const [setName, setSetName] = useState('')
  const [sessionPickerOpen, setSessionPickerOpen] = useState(false)
  const importInputRef = useRef<HTMLInputElement>(null)
  const sessionBarRef = useRef<HTMLDivElement>(null)
  const toastTimerRef = useRef<number | null>(null)

  const readyRows = state.rows.filter((r) => r.image && !r.error)
  const activePreview = previewIndex !== null ? readyRows[previewIndex] ?? null : null
  const editingRow = editingRowId ? state.rows.find((r) => r.id === editingRowId) ?? null : null

  function showToast(message: string) {
    setToast(message)
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2000)
  }

  function copyPayload(text: string) {
    if (!text) return
    void navigator.clipboard?.writeText(text).then(() => {
      showToast('Payload copied')
    })
  }

  function downloadPng(src: string, index: number, data: string) {
    const link = document.createElement('a')
    link.href = src
    const safe = data.trim().slice(0, 24).replace(/[^a-zA-Z0-9_-]+/g, '-') || `label-${index + 1}`
    link.download = `${safe}.png`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    showToast('Downloaded PNG')
  }

  // The name is the document's identity: a set with this name is what Save
  // would overwrite and what Delete would remove, so both are derived from it
  // instead of kept in a separate hidden selection.
  const trimmedName = setName.trim()
  const targetSet = trimmedName ? sets.find((set) => set.name === trimmedName) : undefined
  const isSaved =
    !!targetSet &&
    targetSet.rows.length === state.rows.length &&
    targetSet.rows.every((row, i) => row.type === state.rows[i].type && row.data === state.rows[i].data)

  // The editor state is in memory only. Nothing here writes to storage; the only
  // ways session data reaches storage are the Save button (persistNamed) and the
  // Delete button (deleteSet).
  function apply(event: Parameters<typeof sessionReducer>[1]) {
    const next = sessionReducer(state, event, encode)
    if (next instanceof Promise) {
      setBusy(true)
      void next.then((s) => {
        setState(s)
        setBusy(false)
      })
    } else {
      setState(next)
    }
  }

  useEffect(() => {
    if (!editingRowId) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setEditingRowId(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editingRowId])

  useEffect(() => {
    if (previewIndex === null) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setPreviewIndex(null)
      else if (e.key === 'ArrowRight') {
        setPreviewIndex((i) => (i !== null && i < readyRows.length - 1 ? i + 1 : i))
      } else if (e.key === 'ArrowLeft') {
        setPreviewIndex((i) => (i !== null && i > 0 ? i - 1 : i))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [previewIndex, readyRows.length])

  useEffect(() => {
    if (!sessionPickerOpen) return
    function onDown(e: MouseEvent) {
      if (sessionBarRef.current && !sessionBarRef.current.contains(e.target as Node)) {
        setSessionPickerOpen(false)
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setSessionPickerOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [sessionPickerOpen])

  function stampName(): string {
    const now = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
  }

  function persistNamed() {
    const name = trimmedName || stampName()
    setSets(saveSet(localSetStore, { name, session: state }))
    // Show the name that was actually stored, so a timestamped save is not
    // left looking like an unsaved draft.
    setSetName(name)
  }

  function selectSession(id: string) {
    const opened = sets.find((set) => set.id === id)
    if (!opened) return
    // Opening the session already on screen would only throw away generated
    // images, so leave it alone; opening it while edited reverts to the save.
    if (opened.name === trimmedName && isSaved) {
      setSessionPickerOpen(false)
      return
    }
    const loaded = loadSet(localSetStore, id)
    if (!loaded.rows.length) return
    setState(loaded)
    setSetName(opened.name)
    setSessionPickerOpen(false)
  }

  function deleteSession() {
    if (!targetSet) return
    setSets(deleteSet(localSetStore, targetSet.id))
    setSetName('')
  }

  function exportSession() {
    const data = JSON.stringify(state, null, 2)
    const blob = new Blob([data], { type: 'application/json' })
    const stamp = stampName().replace(/[: ]/g, '-')
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    const named = setName.trim()
    const base = named
      ? named.replace(/[\\/:*?"<>|]+/g, '-')
      : 'Default-Session'
    link.download = `${base}-${stamp}.json`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
  }

  function importSession(file: File) {
    void file.text().then((contents) => {
      const imported = JSON.parse(contents) as SessionState
      const validType = (t: unknown) => TYPES.some((opt) => opt.value === t)
      if (
        !Array.isArray(imported.rows) ||
        !imported.rows.length ||
        imported.rows.some((r) =>
          !r || typeof r.data !== 'string' ||
          !validType(r.type) ||
          typeof r.id !== 'string'
        )
      ) throw new Error('Invalid session')
      setState(imported)
      // Importing only loads into the editor; it is not a save. Use Save to keep it.
      const name = file.name.replace(/\.json$/i, '').trim() || stampName()
      setSetName(name)
    }).catch(() => alert('That file does not contain a valid session.'))
  }

  return (
    <div className="min-h-svh bg-slate-50 text-zinc-950">
      <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white/95 backdrop-blur">
        {/* Row 1 — what this tool is, and the one action that runs it. */}
        <div className="mx-auto flex w-full flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-2.5 sm:px-8">
          <div className="flex min-w-0 items-baseline gap-3">
            <h1 className="text-lg font-semibold tracking-tight text-zinc-950 sm:text-xl">Code Label Tool</h1>
          </div>
          <div className="flex items-center gap-2">
            <span className="hidden text-[13px] tabular-nums text-zinc-500 sm:block">
              {state.rows.length} {state.rows.length === 1 ? 'label' : 'labels'}
            </span>
            <button
              type="button"
              className="h-8 rounded-md border border-zinc-300 bg-white px-3 text-[13px] font-medium text-zinc-900 hover:bg-zinc-50"
              onClick={() => apply({ type: 'ADD_ROW' })}
            >
              + Add label
            </button>
            <button
              type="button"
              disabled={busy}
              title="Generate all labels (Ctrl+Shift+Enter)"
              className="ui-primary h-8 rounded-md px-3.5 text-[13px] font-medium text-white disabled:opacity-50"
              onClick={() => apply({ type: 'GENERATE_ALL' })}
            >
              {busy ? 'Generating…' : 'Generate all'}
            </button>
            <button
              type="button"
              className="h-8 rounded-md px-3 text-[13px] font-medium text-red-600 hover:bg-red-50 hover:text-red-700"
              title="Remove every label and start over from one empty QR row"
              onClick={() => apply({ type: 'DELETE_ALL' })}
            >
              Clear labels
            </button>
          </div>
        </div>

        {/* Row 2 — the document bar: what is open, whether it is saved, and
            every way to open, keep, or move it. */}
        <div className="border-t border-zinc-200 bg-zinc-50">
          <div className="mx-auto flex w-full flex-wrap items-center gap-x-3 gap-y-2 px-5 py-2 sm:px-8">
            <span className="eyebrow">Session</span>

            {/* What is open right now. */}
            <div ref={sessionBarRef} className="relative flex shrink-0 items-center">
              <div className="seg">
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={sessionPickerOpen}
                  title={sets.length ? `Open a saved session (${sets.length})` : 'No saved sessions yet'}
                  onClick={() => setSessionPickerOpen((open) => !open)}
                >
                  Open
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="ml-1 h-3.5 w-3.5" aria-hidden="true">
                    <polyline points="6 9 12 15 18 9" />
                  </svg>
                  {sets.length > 0 ? (
                    <span className="ml-1 text-[11px] tabular-nums text-zinc-500">{sets.length}</span>
                  ) : null}
                </button>
                <input
                  aria-label="session name"
                  placeholder="Name this session"
                  value={setName}
                  onChange={(e) => setSetName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') persistNamed() }}
                />
                {trimmedName ? (
                  <button
                    type="button"
                    aria-label="Clear session name"
                    title="Clear the session name"
                    className="seg-icon"
                    onClick={() => setSetName('')}
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" className="h-3.5 w-3.5" aria-hidden="true">
                      <line x1="18" y1="6" x2="6" y2="18" />
                      <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                  </button>
                ) : null}
              </div>
              {sessionPickerOpen && (
                <div className="absolute top-full left-0 z-40 mt-1 max-h-56 w-72 overflow-y-auto rounded-lg border border-zinc-300 bg-white py-1 shadow-lg">
                  {sets.length ? sets.map((set) => (
                    <button
                      key={set.id}
                      type="button"
                      className={`block w-full truncate px-3 py-1.5 text-left text-[13px] hover:bg-zinc-100 ${set.name === trimmedName ? 'font-medium text-zinc-900' : 'text-zinc-700'}`}
                      onClick={() => selectSession(set.id)}
                    >
                      {set.name} <span className="text-zinc-400">({set.rows.length})</span>
                    </button>
                  )) : <span className="block px-3 py-1.5 text-[13px] text-zinc-500">No saved sessions yet</span>}
                </div>
              )}
            </div>

            {/* Whether the open document matches what is saved, then the commit. */}
            <div className="seg shrink-0">
              <span
                className={`seg-status ${isSaved ? 'is-saved' : 'is-dirty'}`}
                title={
                  isSaved
                    ? `Every label here matches the saved session “${trimmedName}”.`
                    : targetSet
                      ? `“${trimmedName}” is saved, but these labels have changed since.`
                      : 'Not saved yet. Save will create a new session.'
                }
              >
                {isSaved ? 'Saved' : 'Unsaved'}
              </span>
              <button
                type="button"
                className="seg-save"
                title={targetSet ? `Overwrite “${targetSet.name}” with these labels` : 'Save these labels as a new session'}
                onClick={persistNamed}
              >
                {targetSet ? 'Update' : 'Save'}
              </button>
              <button
                type="button"
                className="seg-danger"
                disabled={!targetSet}
                title={targetSet ? `Delete “${targetSet.name}” from saved sessions. The labels stay in the editor.` : 'Nothing is saved under this name yet'}
                onClick={deleteSession}
              >
                Delete
              </button>
            </div>

            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) importSession(file)
                e.target.value = ''
              }}
            />

            {/* Moving the document in and out of the browser as a file. */}
            <div className="seg ml-auto shrink-0">
              <button type="button" title="Load a session from a JSON file" onClick={() => importInputRef.current?.click()}>
                Import…
              </button>
              <button type="button" title="Download these labels as a JSON file" onClick={exportSession}>
                Export…
              </button>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto grid w-full auto-rows-fr grid-cols-[repeat(auto-fill,minmax(min(100%,32rem),1fr))] gap-5 px-5 py-6 pb-20 sm:px-8 sm:py-8 min-[1600px]:grid-cols-[repeat(3,minmax(32rem,1fr))]">
        {state.rows.map((row, index) => {
          const readyIdx = readyRows.findIndex((r) => r.id === row.id)
          return (
            <article
              key={row.id}
              className="flex min-h-[9.5rem] min-w-0 items-stretch gap-2.5 rounded-xl border border-zinc-200/90 bg-white p-2.5 shadow-sm transition-shadow hover:shadow-md"
            >
              <div className="flex w-48 shrink-0 flex-col gap-1.5 sm:w-52">
                <select
                  aria-label="type"
                  className="w-full rounded-md border border-zinc-300 bg-white px-1.5 py-1 text-xs font-medium text-zinc-900"
                  value={row.type}
                  onChange={(e) => {
                    const codeType = e.target.value as CodeType
                    const updated = sessionReducer(state, { type: 'CHANGE_TYPE', id: row.id, codeType }, encode)
                    if (updated instanceof Promise) return
                    if (!row.image || !row.data.trim()) {
                      setState(updated)
                      return
                    }
                    setState(updated)
                    const next = sessionReducer(updated, { type: 'GENERATE_ONE', id: row.id }, encode)
                    if (next instanceof Promise) {
                      setBusy(true)
                      void next.then((s) => {
                        setState(s)
                        setBusy(false)
                      })
                    } else {
                      setState(next)
                    }
                  }}
                >
                  {TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label} ({t.hint})
                    </option>
                  ))}
                </select>

                <div className="flex h-14 overflow-hidden rounded-md border border-zinc-300 bg-white focus-within:border-zinc-900">
                  <textarea
                    aria-label="data"
                    rows={2}
                    placeholder="Enter Barcode Value"
                    className="h-full min-w-0 flex-1 resize-none border-0 bg-transparent px-2 py-1 font-mono leading-3 shadow-none outline-none focus:ring-0"
                    style={{ fontSize: '12px', lineHeight: '15px' }}
                    value={row.data}
                    onChange={(e) =>
                      apply({ type: 'CHANGE_DATA', id: row.id, data: e.target.value })
                    }
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                        e.preventDefault()
                        if (e.shiftKey) apply({ type: 'GENERATE_ALL' })
                        else apply({ type: 'GENERATE_ONE', id: row.id })
                      }
                    }}
                  />
                  {row.data.length > 0 ? (
                    <div className="flex w-6 shrink-0 flex-col items-center justify-between border-l border-zinc-100 bg-zinc-50/70 py-1">
                      <button
                        type="button"
                        aria-label="expand payload"
                        title="View or edit full payload"
                        className="flex h-5 w-5 items-center justify-center rounded text-zinc-400 hover:bg-zinc-200/70 hover:text-zinc-800"
                        onClick={() => setEditingRowId(row.id)}
                      >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-3 w-3" aria-hidden="true">
                          <polyline points="15 3 21 3 21 9" />
                          <polyline points="9 21 3 21 3 15" />
                          <line x1="21" y1="3" x2="14" y2="10" />
                          <line x1="3" y1="21" x2="10" y2="14" />
                        </svg>
                      </button>
                      <span className="font-mono text-[9px] leading-none tabular-nums text-zinc-400">
                        {row.data.length}
                      </span>
                    </div>
                  ) : null}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    title="Generate this label (Ctrl+Enter)"
                    className="ui-generate flex-1 rounded-md border border-zinc-900 bg-white px-2 py-1 text-xs font-medium hover:bg-zinc-50 disabled:opacity-50"
                    onClick={() => apply({ type: 'GENERATE_ONE', id: row.id })}
                  >
                    Generate
                  </button>
                  <button
                    type="button"
                    disabled={!row.data}
                    title="Copy payload to clipboard"
                    aria-label="copy payload"
                    className="rounded-md border border-zinc-200 bg-white px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900 disabled:opacity-35"
                    onClick={() => copyPayload(row.data)}
                  >
                    Copy
                  </button>
                </div>
              </div>

              <div className="relative min-h-0 min-w-64 flex-1 self-stretch">
                <div
                  className={`absolute inset-0 flex items-center justify-center overflow-hidden rounded-lg border bg-white ${row.error
                    ? 'border-red-200 bg-red-50'
                    : row.stale
                      ? 'border-amber-300'
                      : 'border-zinc-200'
                    }`}
                >
                  <span
                    className="absolute top-1.5 left-1.5 z-10 flex h-7 w-7 items-center justify-center rounded-md border border-zinc-900 bg-white font-mono text-xs font-semibold tabular-nums text-zinc-900 shadow-sm"
                    title={`Scan ${index + 1} of ${state.rows.length}`}
                  >
                    {index + 1}
                  </span>
                  <button
                    type="button"
                    className="absolute top-1.5 right-1.5 z-10 flex h-7 w-7 items-center justify-center rounded-md border border-red-200 bg-white/95 text-red-600 shadow-sm hover:bg-red-50 disabled:opacity-30"
                    disabled={state.rows.length === 1}
                    aria-label="delete row"
                    onClick={() => apply({ type: 'DELETE_ROW', id: row.id })}
                  >
                    <span className="text-base leading-none">×</span>
                  </button>
                  {row.image && !row.error ? (
                    <div className="absolute right-1.5 bottom-1.5 z-10 flex items-center gap-1">
                      <button
                        type="button"
                        aria-label="download png"
                        title="Download PNG"
                        className="flex h-7 w-7 items-center justify-center rounded-md border border-zinc-200 bg-white/95 text-zinc-600 shadow-sm hover:bg-white hover:text-zinc-900"
                        onClick={() => downloadPng(row.image!, index, row.data)}
                      >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden="true">
                          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                          <polyline points="7 10 12 15 17 10" />
                          <line x1="12" y1="15" x2="12" y2="3" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        aria-label="expand preview"
                        title="Open in Scan Mode"
                        className="flex h-7 w-7 items-center justify-center rounded-md border border-zinc-200 bg-white/95 text-zinc-600 shadow-sm hover:bg-white hover:text-zinc-900"
                        onClick={() => setPreviewIndex(readyIdx >= 0 ? readyIdx : 0)}
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden="true">
                          <polyline points="15 3 21 3 21 9" />
                          <polyline points="9 21 3 21 3 15" />
                          <line x1="21" y1="3" x2="14" y2="10" />
                          <line x1="3" y1="21" x2="10" y2="14" />
                        </svg>
                      </button>
                    </div>
                  ) : null}
                  {row.error ? (
                    <span className="px-3 text-center text-xs font-medium text-red-600">Invalid Code</span>
                  ) : row.image ? (
                    <img
                      src={row.image}
                      alt=""
                      className={`barcode-crisp max-h-[88%] max-w-[85%] object-contain ${row.stale ? 'opacity-40' : ''}`}
                    />
                  ) : (
                    <span className="px-3 text-center text-xs text-zinc-400">Empty slot</span>
                  )}
                </div>
              </div>
            </article>
          )
        })}
        <button
          type="button"
          tabIndex={-1}
          className="ui-add group flex h-full min-h-[9.5rem] min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-zinc-300 bg-white/70 p-2 text-zinc-500 transition hover:border-zinc-400 hover:bg-white hover:text-zinc-800 hover:shadow-sm"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => apply({ type: 'ADD_ROW' })}
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-full border border-zinc-300 text-xl leading-none transition group-hover:border-zinc-400 group-hover:bg-zinc-50 group-hover:text-zinc-800">
            +
          </span>
          <span className="text-xs font-medium tracking-wide">Add label</span>
        </button>
      </main>

      {activePreview && previewIndex !== null ? (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-white"
          role="dialog"
          aria-modal="true"
          aria-label="Scan Mode"
        >
          <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-3 sm:px-8">
            <div className="flex items-center gap-3">
              <span className="rounded-md border border-zinc-900 bg-zinc-900 px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-white">
                {previewIndex + 1} / {readyRows.length}
              </span>
              <span className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">
                {TYPES.find((t) => t.value === activePreview.type)?.label}
              </span>
              <span className="hidden max-w-md truncate font-mono text-xs text-zinc-700 sm:inline">
                {activePreview.data}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                onClick={() => copyPayload(activePreview.data)}
              >
                Copy
              </button>
              <button
                type="button"
                className="rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                onClick={() => downloadPng(activePreview.image!, previewIndex, activePreview.data)}
              >
                Download PNG
              </button>
              <button
                type="button"
                className="rounded-md border border-zinc-900 bg-zinc-900 px-3 py-1 text-xs font-medium text-white hover:bg-zinc-800"
                onClick={() => setPreviewIndex(null)}
              >
                Close (Esc)
              </button>
            </div>
          </div>

          <div className="relative flex flex-1 items-center justify-center bg-white p-8 sm:p-14">
            <button
              type="button"
              disabled={previewIndex === 0}
              aria-label="Previous label"
              title="Previous (←)"
              className="absolute left-4 z-10 flex h-11 w-11 items-center justify-center rounded-full border border-zinc-200 bg-white text-zinc-700 shadow-sm hover:bg-zinc-50 disabled:opacity-25 sm:left-8"
              onClick={() => setPreviewIndex((i) => (i !== null && i > 0 ? i - 1 : i))}
            >
              ←
            </button>

            <img
              src={activePreview.image!}
              alt=""
              className="barcode-crisp h-auto w-auto object-contain"
              style={{
                width: `min(72vw, calc(72svh * ${NATIVE[activePreview.type].w} / ${NATIVE[activePreview.type].h}))`,
                height: `min(72svh, calc(72vw * ${NATIVE[activePreview.type].h} / ${NATIVE[activePreview.type].w}))`,
              }}
            />

            <button
              type="button"
              disabled={previewIndex >= readyRows.length - 1}
              aria-label="Next label"
              title="Next (→)"
              className="absolute right-4 z-10 flex h-11 w-11 items-center justify-center rounded-full border border-zinc-200 bg-white text-zinc-700 shadow-sm hover:bg-zinc-50 disabled:opacity-25 sm:right-8"
              onClick={() => setPreviewIndex((i) => (i !== null && i < readyRows.length - 1 ? i + 1 : i))}
            >
              →
            </button>
          </div>
        </div>
      ) : null}

      {editingRow ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/50 p-4 sm:p-6"
          onClick={() => setEditingRowId(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Edit payload"
            className="flex w-full max-w-2xl flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-zinc-900">Payload</h2>
                <span className="rounded bg-zinc-100 px-2 py-0.5 font-mono text-xs text-zinc-600">
                  {TYPES.find((t) => t.value === editingRow.type)?.label}
                </span>
                <span className="font-mono text-xs tabular-nums text-zinc-400">
                  {editingRow.data.length} chars
                </span>
              </div>
              <button
                type="button"
                className="rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-50"
                onClick={() => setEditingRowId(null)}
              >
                Close (Esc)
              </button>
            </div>
            <textarea
              autoFocus
              rows={8}
              className="w-full resize-y rounded-lg border border-zinc-300 bg-white p-3 font-mono text-xs leading-relaxed text-zinc-900 outline-none focus:border-zinc-900"
              value={editingRow.data}
              onChange={(e) =>
                apply({ type: 'CHANGE_DATA', id: editingRow.id, data: e.target.value })
              }
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={!editingRow.data}
                className="rounded-md border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
                onClick={() => copyPayload(editingRow.data)}
              >
                Copy
              </button>
              <button
                type="button"
                disabled={busy}
                className="ui-primary rounded-md px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                onClick={() => {
                  apply({ type: 'GENERATE_ONE', id: editingRow.id })
                  setEditingRowId(null)
                }}
              >
                Generate &amp; Close
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {toast ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed right-5 bottom-5 z-50 rounded-lg border border-zinc-900 bg-zinc-900 px-3.5 py-2 text-xs font-medium text-white shadow-lg"
        >
          {toast}
        </div>
      ) : null}
    </div>
  )
}
