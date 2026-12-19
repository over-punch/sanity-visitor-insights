// Tests for the Analytics first-visit guide: it describes the real tabs in order, shows once per browser, and stays hidden when storage is blocked.
import { afterEach, describe, expect, it } from 'vitest'
import { FIRST_VISIT_KEY, GUIDE_ENTRIES, isFirstVisit, rememberVisit } from './FirstVisitGuide'
import { PANELS } from './VisitorInsightsTool'

/** A minimal window.localStorage for the node test environment. */
function installStorage(store: Map<string, string>, blocked = false): void {
	const storage = {
		getItem: (key: string) => {
			if (blocked) throw new Error('Blocked')
			return store.get(key) ?? null
		},
		setItem: (key: string, value: string) => {
			if (blocked) throw new Error('Blocked')
			store.set(key, value)
		},
	}
	;(globalThis as unknown as { window: unknown }).window = { localStorage: storage }
}

afterEach(() => {
	delete (globalThis as unknown as { window?: unknown }).window
})

describe('First-visit guide', () => {
	it('describes exactly the tabs the tool has, in the same order', () => {
		expect(PANELS.length).toBeGreaterThan(2)
		expect(GUIDE_ENTRIES.map((e) => e.id)).toEqual(PANELS.map((p) => p.id))
	})

	it('records the visit so it does not show again', () => {
		const store = new Map<string, string>()
		installStorage(store)
		rememberVisit()
		expect(isFirstVisit()).toBe(false)
	})

	it('shows on a first visit and not once the key is set', () => {
		const store = new Map<string, string>()
		installStorage(store)
		expect(isFirstVisit()).toBe(true)
		store.set(FIRST_VISIT_KEY, '1')
		expect(isFirstVisit()).toBe(false)
	})

	it('stays hidden when storage is blocked', () => {
		installStorage(new Map(), true)
		expect(isFirstVisit()).toBe(false)
	})
})
