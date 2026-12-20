// Tests that probable referral spam stays out of Acquisition's table, total and change, and can be put back (UX A2).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import React from 'react'
import { UI } from '@overpunch/sanity-ui-compat'

vi.mock('sanity', () => ({
	useClient: () => ({ config: () => ({ token: 'test-token' }) }),
	definePlugin: (definition: unknown) => definition,
}))
import { AcquisitionPanel } from './panels'
import { RESTORED_SOURCES_KEY } from './spamRestore'

const ThemeProvider = (UI as Record<string, unknown>).ThemeProvider as React.ComponentType<{ theme: unknown; children: React.ReactNode }>
// eslint-disable-next-line @typescript-eslint/no-var-requires
const theme = (require('@sanity/ui/theme') as { buildTheme: () => unknown }).buildTheme()

/** Render inside a theme. */
function render(element: React.ReactElement): string {
	return renderToStaticMarkup(<ThemeProvider theme={theme}>{element}</ThemeProvider>)
}

/** One source row. */
function row(source: string, channel: string, campaign: string | null, sessions: number, engagementRate: number) {
	return { source, channel, medium: channel === 'Referral' ? 'referral' : 'organic', campaign, sessions, engagedSessions: Math.round(sessions * engagementRate), engagementRate, designIndustry: false, unattributed: false }
}

/** Darden's December window: spam on top, real traffic fell. */
const current = {
	rows: [
		row('trafficheap.com', 'Referral', 'trafficheap.com', 502, 1),
		row('google', 'Organic Search', null, 329, 0.77),
		row('fontsinuse.com', 'Referral', null, 114, 0.67),
	],
	totalSessions: 1418,
	designIndustryShare: null,
	unattributedShare: null,
	rowsWithheld: false,
	rowsTruncated: false,
}
const previous = { ...current, rows: [row('google', 'Organic Search', null, 400, 0.75)], totalSessions: 1022 }

afterEach(() => {
	delete (globalThis as { window?: unknown }).window
})

describe('Acquisition leaves probable spam out', () => {
	it('subtracts it from the sessions total and the change', () => {
		const html = render(<AcquisitionPanel data={current as never} previous={previous as never} />)
		// 1,418 − 502 = 916, against 1,022: a fall, not "+39%".
		expect(html).toContain('916')
		expect(html).not.toContain('1,418')
		expect(html).not.toContain('+39%')
		expect(html).toContain('Leaves out 502 sessions')
	})

	it('lists it under Probably spam, unlinked, with a way to put it back', () => {
		const html = render(<AcquisitionPanel data={current as never} previous={previous as never} />)
		expect(html).toContain('Probably spam')
		expect(html).toContain('Count trafficheap.com again')
		expect(html).not.toContain('href="https://trafficheap.com"')
		// Real referrers stay in the table, linked.
		expect(html).toContain('href="https://fontsinuse.com"')
	})

	it('counts a source again once staff have put it back in this browser', () => {
		const store = new Map<string, string>([[RESTORED_SOURCES_KEY, JSON.stringify(['trafficheap.com'])]])
		;(globalThis as { window?: unknown }).window = {
			localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) } },
		}
		const html = render(<AcquisitionPanel data={current as never} previous={previous as never} />)
		expect(html).toContain('1,418')
		expect(html).not.toContain('Leaves out')
		expect(html).toContain('Leave trafficheap.com out again')
	})
})
