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
  const [preview, setPreview] = useState<{ src: string; w: number; h: number } | null>(null)
  const [sets, setSets] = useState<LabelSet[]>(() => localSetStore.load())
  const [setName, setSetName] = useState('')
  const [sessionPickerOpen, setSessionPickerOpen] = useState(false)
  const importInputRef = useRef<HTMLInputElement>(null)
  const sessionBarRef = useRef<HTMLDivElement>(null)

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
    if (!preview) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setPreview(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [preview])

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
    <div className="min-h-svh bg-zinc-100 text-zinc-900">
      <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white/92 backdrop-blur">
        {/* Row 1 — what this tool is, and the one action that runs it. */}
        <div className="mx-auto flex w-full flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-2.5 sm:px-8">
          <div className="flex min-w-0 items-baseline gap-3">
            <h1 className="text-lg font-semibold tracking-tight text-zinc-900 sm:text-xl">Code Label Tool</h1>
            <p className="hidden truncate text-[13px] text-zinc-500 sm:block">
              Type a payload, generate, scan off the screen.
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <span className="hidden text-[13px] tabular-nums text-zinc-500 sm:block">
              {state.rows.length} {state.rows.length === 1 ? 'label' : 'labels'}
            </span>
            <button
              type="button"
              disabled={busy}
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

      <main className="mx-auto grid w-full grid-cols-[repeat(auto-fill,minmax(min(100%,32rem),1fr))] gap-5 px-5 py-6 pb-20 sm:px-8 sm:py-8 min-[1600px]:grid-cols-[repeat(3,minmax(32rem,1fr))]">
        {state.rows.map((row, index) => {
          const native = NATIVE[row.type]
          return (
            <article
              key={row.id}
              className="flex min-w-0 items-stretch gap-2 rounded-xl border border-zinc-200 bg-white p-2 shadow-sm"
            >
              <div className="flex w-48 shrink-0 flex-col gap-1.5 sm:w-52">
                <select
                  aria-label="type"
                  className="w-full rounded-md border border-zinc-300 bg-white px-1.5 py-1 text-xs"
                  value={row.type}
                  onChange={(e) =>
                    apply({ type: 'CHANGE_TYPE', id: row.id, codeType: e.target.value as CodeType })
                  }
                >
                  {TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label} ({t.hint})
                    </option>
                  ))}
                </select>

                <textarea
                  aria-label="data"
                  rows={2}
                  placeholder="Payload"
                  className="h-14 w-full resize-none rounded-md border border-zinc-300 px-2 py-1 font-mono leading-3 outline-none focus:border-zinc-500"
                  style={{ fontSize: '12px', lineHeight: '15px' }}
                  value={row.data}
                  onChange={(e) =>
                    apply({ type: 'CHANGE_DATA', id: row.id, data: e.target.value })
                  }
                />

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    className="ui-generate w-full rounded-md border border-zinc-300 bg-white px-2 py-0.5 text-xs font-medium hover:bg-zinc-50 disabled:opacity-50"
                    onClick={() => apply({ type: 'GENERATE_ONE', id: row.id })}
                  >
                    Generate
                  </button>
                </div>
              </div>

              <div className="relative min-h-0 min-w-64 flex-1 self-stretch">
                <div
                  className={`absolute inset-0 flex items-center justify-center overflow-hidden rounded-lg border bg-white ${row.error
                    ? 'border-red-200 bg-red-50'
                    : row.stale
                      ? 'border-amber-200'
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
                    className="absolute top-1.5 right-1.5 z-10 flex h-7 w-7 items-center justify-center rounded-md border border-red-200 bg-white/90 text-red-600 shadow-sm hover:bg-red-50 disabled:opacity-30"
                    disabled={state.rows.length === 1}
                    aria-label="delete row"
                    onClick={() => apply({ type: 'DELETE_ROW', id: row.id })}
                  >
                    <span className="text-base leading-none">×</span>
                  </button>
                  {row.image && !row.error ? (
                    <button
                      type="button"
                      aria-label="expand preview"
                      className="absolute bottom-1.5 right-1.5 z-10 flex h-7 w-7 items-center justify-center rounded-md border border-zinc-200 bg-white/90 text-zinc-600 shadow-sm hover:bg-white"
                      onClick={() => setPreview({ src: row.image!, w: native.w, h: native.h })}
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden="true">
                        <polyline points="15 3 21 3 21 9" />
                        <polyline points="9 21 3 21 3 15" />
                        <line x1="21" y1="3" x2="14" y2="10" />
                        <line x1="3" y1="21" x2="10" y2="14" />
                      </svg>
                    </button>
                  ) : null}
                  {row.error ? (
                    <span className="px-3 text-center text-xs font-medium text-red-600">Invalid Code</span>
                  ) : row.image ? (
                    <img
                      src={row.image}
                      alt=""
                      className={`max-h-full max-w-[85%] object-contain ${row.stale ? 'opacity-45' : ''}`}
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
          className="ui-add group flex min-h-[7.75rem] min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-zinc-300 bg-white/70 p-2 text-zinc-500 transition hover:border-zinc-400 hover:bg-white hover:text-zinc-800 hover:shadow-sm"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => apply({ type: 'ADD_ROW' })}
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-full border border-zinc-300 text-xl leading-none transition group-hover:border-zinc-400 group-hover:bg-zinc-50 group-hover:text-zinc-800">
            +
          </span>
          <span className="text-xs font-medium tracking-wide">Add label</span>
        </button>
      </main>

      {preview ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/60 p-6"
          onClick={() => setPreview(null)}
        >
          <div
            className="relative flex max-h-[92svh] max-w-[92vw] items-center justify-center rounded-2xl bg-white p-8 pt-12 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="absolute top-3 right-3 rounded-md border border-zinc-200 bg-white px-2 py-1 text-xs text-zinc-600 hover:bg-zinc-50"
              onClick={() => setPreview(null)}
            >
              Close
            </button>
            <img
              src={preview.src}
              alt=""
              className="h-auto w-auto object-contain"
              style={{
                width: `min(80vw, calc(80svh * ${preview.w} / ${preview.h}))`,
                height: `min(80svh, calc(80vw * ${preview.h} / ${preview.w}))`,
                imageRendering: 'pixelated',
              }}
            />
          </div>
        </div>
      ) : null}
    </div>
  )
}
