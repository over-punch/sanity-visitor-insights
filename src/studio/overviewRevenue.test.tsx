// Tests that Overview compares revenue only across windows with similar amount coverage, and says why otherwise (UX A4, A8).
import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import React from 'react'
import { UI } from '@overpunch/sanity-ui-compat'
import { ok, partial, unavailable } from '../types'
import { revenueComparability } from '../core/metrics'

vi.mock('sanity', () => ({
	useClient: () => ({ config: () => ({ token: 'test-token' }) }),
	definePlugin: (definition: unknown) => definition,
}))
import { OverviewPanel } from './panels'
import { Delta, MetricFigure } from './Figure'

const ThemeProvider = (UI as Record<string, unknown>).ThemeProvider as React.ComponentType<{ theme: unknown; children: React.ReactNode }>
// eslint-disable-next-line @typescript-eslint/no-var-requires
const theme = (require('@sanity/ui/theme') as { buildTheme: () => unknown }).buildTheme()

/** Render inside a theme. */
function render(element: React.ReactElement): string {
	return renderToStaticMarkup(<ThemeProvider theme={theme}>{element}</ThemeProvider>)
}

/** A measurement-health payload with the given orders and revenue. */
function health(orders: number, withTotal: number, revenue: number) {
	return {
		ga4Pageviews: ok(475), vercelPageviews: ok(2356), shortfallRatio: 0.3,
		ga4Sessions: ok(357), orders: ok(orders), consentRate: unavailable('not_instrumented'),
		vercelVisitors: ok(1580), ordersWithTotal: withTotal, vercelDailyUnavailable: false,
		revenue: withTotal < orders ? partial(revenue, '', `Covers ${withTotal} of ${orders} counted orders — the rest carry no amount, so real revenue is higher.`) : ok(revenue),
		currency: 'USD', orderStatuses: {},
		audience: ok(4000), audienceGrowth: unavailable('not_applicable'), campaigns: [],
		capture: { estimates: [], rate: null, low: null, high: null, discrepancy: null },
		estimatedSessions: unavailable('not_applicable'), interpretation: 'x',
		crossSource: [], timelineEvents: [],
	}
}

describe('revenue comparability', () => {
	it('refuses a comparison when the windows record amounts on very different shares of orders', () => {
		// Darden, "Last year": 25 of 26 now, 4 of 19 a year ago.
		const verdict = revenueComparability(health(26, 25, 18900) as never, health(19, 4, 6237) as never)
		expect(verdict.comparable).toBe(false)
		expect(verdict.nowCover).toBe('25 of 26 orders')
		expect(verdict.thenCover).toBe('4 of 19 orders')
	})

	it('allows it when coverage is similar, or unknown on one side', () => {
		expect(revenueComparability(health(26, 25, 18900) as never, health(20, 19, 9000) as never).comparable).toBe(true)
		expect(revenueComparability(health(26, 25, 18900) as never, { orders: ok(20), ordersWithTotal: null } as never).comparable).toBe(true)
	})
})

describe('Overview with a year-ago window that records few amounts', () => {
	const html = () => render(<OverviewPanel data={health(26, 25, 18900) as never} previous={health(19, 4, 6237) as never} />)

	it('does not say revenue went up, and says why it is not compared', () => {
		expect(html()).toContain('Not compared with the earlier window')
		expect(html()).toContain('25 of 26 orders')
		expect(html()).toContain('4 of 19 orders')
		expect(html()).not.toMatch(/Revenue up/)
		expect(html()).not.toContain('from US$6,237')
	})

	it('still compares orders, which are exact', () => {
		expect(html()).toMatch(/Orders/)
	})
})

describe('the revenue figure says what it covers, visibly', () => {
	it('badges a gap in amounts as "Some orders only" and prints the note', () => {
		const html = render(<MetricFigure metric={partial(18900, '', 'Covers 25 of 26 counted orders — the rest carry no amount, so real revenue is higher.')} label="Revenue" unit="money" currency="USD" />)
		expect(html).toContain('Some orders only')
		expect(html).not.toContain('From ')
		expect(html).toMatch(/aria-hidden="true"[^>]*><span>Covers 25 of 26 counted orders/)
	})

	it('says what there are too few of when it withholds a percentage', () => {
		const html = render(<Delta current={18900} previous={6237} unit="money" currency="USD" previousBasis={19} basisNoun="orders" />)
		expect(html).toContain('19 orders then, too few for a percentage')
	})
})
