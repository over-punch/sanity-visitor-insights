// Tests for the Analytics first-visit guide: it points only at real tabs in their order, shows once per browser, and stays hidden when storage is blocked.
import { afterEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { FIRST_VISIT_KEY, GUIDE_ENTRIES, isFirstVisit } from './FirstVisitGuide'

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
		const source = readFileSync(new URL('./VisitorInsightsTool.tsx', import.meta.url), 'utf8')
		const block = source.slice(source.indexOf('const PANELS'), source.indexOf(']', source.indexOf('const PANELS')))
		const tabIds = [...block.matchAll(/id: '([^']+)'/g)].map((m) => m[1])
		expect(tabIds.length).toBeGreaterThan(2)
		expect(GUIDE_ENTRIES.map((e) => e.id)).toEqual(tabIds)
	})

	it('is mounted above the tabs and opens the picked tab', () => {
		const source = readFileSync(new URL('./VisitorInsightsTool.tsx', import.meta.url), 'utf8')
		const guide = source.indexOf('<FirstVisitGuide onOpen={setActivePanel} />')
		expect(guide).toBeGreaterThan(-1)
		expect(guide).toBeLessThan(source.indexOf('<PanelTabs value={activePanel}'))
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
