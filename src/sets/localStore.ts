import type { LabelSet, SetStore } from './sets'

const SETS_KEY = 'scan-code.sets'

export const localSetStore: SetStore = {
  load() {
    try {
      const raw = localStorage.getItem(SETS_KEY)
      return raw ? (JSON.parse(raw) as LabelSet[]) : []
    } catch {
      return []
    }
  },
  save(sets) {
    localStorage.setItem(SETS_KEY, JSON.stringify(sets))
  },
}
