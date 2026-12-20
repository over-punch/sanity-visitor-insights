// Remembers, per browser, which flagged traffic sources staff have put back into the figures (UX A2).
import { useCallback, useState } from 'react'
import { spamKey } from '../core/spam'

/** localStorage key holding a JSON array of restored source keys (lower-cased hosts). */
export const RESTORED_SOURCES_KEY = 'visitorInsights.restoredSources'

/**
 * Read the restored sources, or an empty set where storage is unavailable or unreadable.
 * Never throws: private browsing and server rendering both lack a usable localStorage.
 */
export function readRestoredSources(): Set<string> {
	try {
		if (typeof window === 'undefined' || !window.localStorage) return new Set()
		const raw = window.localStorage.getItem(RESTORED_SOURCES_KEY)
		const parsed = raw ? (JSON.parse(raw) as unknown) : []
		return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [])
	} catch {
		return new Set()
	}
}

/**
 * Store the restored sources. Best effort: a browser that refuses storage keeps the choice for
 * this visit only.
 *
 * @param restored - the full set to store
 */
export function writeRestoredSources(restored: ReadonlySet<string>): void {
	try {
		if (typeof window === 'undefined' || !window.localStorage) return
		window.localStorage.setItem(RESTORED_SOURCES_KEY, JSON.stringify([...restored]))
	} catch {
		// Storage full or refused; the in-memory set still applies.
	}
}

/**
 * The restored sources, plus functions to put one back or leave it out again.
 */
export function useRestoredSources(): {
	restored: ReadonlySet<string>
	restore: (source: string) => void
	exclude: (source: string) => void
} {
	const [restored, setRestored] = useState<Set<string>>(() => readRestoredSources())
	const restore = useCallback((source: string) => {
		setRestored((current) => {
			const next = new Set(current)
			next.add(spamKey(source))
			writeRestoredSources(next)
			return next
		})
	}, [])
	const exclude = useCallback((source: string) => {
		setRestored((current) => {
			const next = new Set(current)
			next.delete(spamKey(source))
			writeRestoredSources(next)
			return next
		})
	}, [])
	return { restored, restore, exclude }
}
