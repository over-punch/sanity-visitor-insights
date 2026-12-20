// Tests for a Studio meeting a website route on another Analytics version, and for the tab-switch crash (UX A1).
/**
 * The 0.81 Studio against a 0.79 website.
 *
 * Staff saw "This panel could not be drawn — Cannot read properties of undefined (reading 'status')"
 * on Typeface interest. The 0.79 payload turned out to carry every field the panel reads (the
 * fixture below is the shape the published 0.79.0 handler returns). The crash was the Studio's own:
 * for one render after a tab switch the fetch state still held the PREVIOUS tab's answer, and
 * Typeface interest drew Acquisition's rows. These tests pin both halves: an older payload renders,
 * and no tab ever draws another report's data.
 */

import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import React from 'react'
import { UI } from '@overpunch/sanity-ui-compat'
import { ok, partial, unavailable } from '../types'
import { CONTRACT_VERSION } from '../types'

vi.mock('sanity', () => ({
	useClient: () => ({ config: () => ({ token: 'test-token' }) }),
	definePlugin: (definition: unknown) => definition,
}))
import { PanelBoundary, ReadyReport } from './VisitorInsightsTool'
import { TypefaceInterestPanel } from './panels'
import { MetricFigure } from './Figure'
import { contractSkew, envelopeFor } from './useReport'
import { metricSortValue } from '../core/metrics'

const ThemeProvider = (UI as Record<string, unknown>).ThemeProvider as React.ComponentType<{
	theme: unknown
	children: React.ReactNode
}>
// eslint-disable-next-line @typescript-eslint/no-var-requires
const theme = (require('@sanity/ui/theme') as { buildTheme: () => unknown }).buildTheme()

/** Render inside a theme, failing loudly on empty output. */
function render(element: React.ReactElement): string {
	const html = renderToStaticMarkup(<ThemeProvider theme={theme}>{element}</ThemeProvider>)
	expect(html.length).toBeGreaterThan(0)
	return html
}

/** What the published 0.79.0 handler returns for typeface-interest: no contractVersion. */
const TYPEFACE_079 = {
	report: 'typeface-interest',
	range: { key: 'month', start: '2026-11-21', end: '2026-12-20', timezone: 'America/New_York' },
	sources: { ga4: { status: 'ok' }, vercel: { status: 'ok' }, sanity: { status: 'ok' }, mailchimp: { status: 'ok' } },
	notices: [],
	data: {
		licences: [{ type: 'Desktop', tier: '1-5', term: 'Perpetual', tierValue: 1, orders: 1, revenue: 120 }],
		rows: [
			{
				typeface: 'Gamay',
				viewed: ok(300),
				tested: unavailable('not_instrumented'),
				bought: ok(1),
				revenue: unavailable('not_instrumented', 'No order for this family carried a total'),
				testRate: null,
				buyRate: 0.0033,
			},
			{
				typeface: 'Jubilat',
				viewed: ok(120),
				tested: unavailable('not_instrumented'),
				bought: ok(1),
				revenue: partial(120, '', 'Covers only the orders that carry an amount; 1 in this range do not.'),
				testRate: null,
				buyRate: 0.0083,
			},
		],
		interpretationNote: 'Aggregate interest per family, not individual journeys.',
		rowsWithheld: false,
		rowsTruncated: false,
		revenueIsApportioned: true,
		unattributedRevenue: 0,
		ordersMissingTotal: 1,
		currency: 'USD',
	},
}

/** Acquisition's answer, which the state still holds for one render after switching tabs. */
const ACQUISITION = {
	...TYPEFACE_079,
	report: 'acquisition',
	data: { rows: [{ source: 'google', medium: 'organic', sessions: ok(329), engagementRate: 0.77 }], rowsWithheld: false },
}

/** Props every ReadyReport needs. */
const props = {
	apiBaseUrl: 'https://x.test',
	range: 'month' as const,
	custom: { start: '2026-11-21', end: '2026-12-20' },
	revalidationError: null,
	diagnostics: { status: 'idle' } as never,
}

describe('a 0.79 website route', () => {
	it('draws Typeface interest from the 0.79 payload', () => {
		const html = render(<ReadyReport envelope={TYPEFACE_079 as never} tabId="typeface-interest" {...props} />)
		expect(html).toContain('Gamay')
		expect(html).toContain('Jubilat')
		expect(html).not.toContain('NaN')
		expect(html).not.toContain('undefined')
	})

	it('reads a route that sends no contract version as older', () => {
		expect(contractSkew(TYPEFACE_079 as { contractVersion?: unknown })).toBe('older')
		expect(contractSkew({ contractVersion: CONTRACT_VERSION - 1 })).toBe('older')
		expect(contractSkew({ contractVersion: CONTRACT_VERSION })).toBeNull()
		expect(contractSkew({ contractVersion: CONTRACT_VERSION + 1 })).toBe('newer')
		expect(contractSkew(null)).toBe('older')
	})

	it('treats any figure the route did not send as one that appears after the next update', () => {
		// A row from a route older still: no tested, no revenue.
		const html = render(
			<TypefaceInterestPanel
				data={{ ...TYPEFACE_079.data, rows: [{ typeface: 'Omnes', viewed: ok(80), bought: ok(2) }] } as never}
			/>,
		)
		expect(html).toContain('Omnes')
		expect(html).toContain('older version of Analytics')
		expect(html).not.toContain('NaN')
	})

	it('renders an absent metric as a dash with the reason, never as a crash or a zero', () => {
		const html = render(<MetricFigure metric={undefined} label="Revenue" />)
		expect(html).toContain('—')
		expect(html).toContain('Appears after the website is next updated')
		expect(html).not.toMatch(/>0</)
		expect(metricSortValue(undefined)).toBeNull()
	})
})

describe('a tab never draws another report', () => {
	it('shows Loading rather than drawing Acquisition rows on Typeface interest', () => {
		// This is the exact crash staff saw. Before the guard it threw
		// "Cannot read properties of undefined (reading 'status')".
		const html = render(<ReadyReport envelope={ACQUISITION as never} tabId="typeface-interest" {...props} />)
		expect(html).toContain('Loading')
		expect(html).not.toContain('google')
	})

	it('hands a panel only the answer to its own report', () => {
		const ready = { status: 'ready' as const, envelope: ACQUISITION as never }
		expect(envelopeFor(ready, 'typeface-interest')).toBeNull()
		expect(envelopeFor(ready, 'acquisition')).toBe(ACQUISITION)
		expect(envelopeFor({ status: 'loading' }, 'acquisition')).toBeNull()
	})
})

describe('the card shown when a tab cannot be drawn', () => {
	/** Renders the boundary's fallback directly; static rendering cannot catch a thrown child. */
	function fallback(label?: string): string {
		const boundary = new PanelBoundary({ children: null, resetKey: 'typeface-interest', label })
		boundary.state = { error: new Error("Cannot read properties of undefined (reading 'status')"), shownFor: 'typeface-interest' }
		return render(boundary.render() as React.ReactElement)
	}

	it('speaks to staff, names the tab, and folds the technical message', () => {
		const html = fallback('Typeface interest')
		expect(html).toContain('Typeface interest can')
		expect(html).toContain('The other tabs still work')
		expect(html).toContain('web developer')
		expect(html).toContain('<summary')
		expect(html).toContain('Technical details')
		// None of the advice that did not work, and no developer vocabulary.
		expect(html).not.toMatch(/API route|redeploy|Switch tabs/i)
	})

	it('is announced to screen readers', () => {
		expect(fallback()).toContain('role="alert"')
	})

	it('clears when the tab, report or range changes', () => {
		const derive = (PanelBoundary as unknown as {
			getDerivedStateFromProps: (p: { resetKey: string }, s: { error: Error | null; shownFor: string }) => unknown
		}).getDerivedStateFromProps
		expect(derive({ resetKey: 'journey|journey|month' }, { error: new Error('x'), shownFor: 'typeface-interest|typeface-interest|month' }))
			.toEqual({ error: null, shownFor: 'journey|journey|month' })
	})
})

describe('"Some figures are missing" follows what happened, not only the configuration (UX A10)', () => {
	it('shows when a figure did not answer even though every source is configured', async () => {
		const { SourceStatusRow } = await import('./VisitorInsightsTool')
		const quiet = renderToStaticMarkup(<ThemeProvider theme={theme}><SourceStatusRow sources={{ ga4: { status: 'ok' } }} /></ThemeProvider>)
		expect(quiet).not.toContain('Some figures are missing')
		const failed = render(<SourceStatusRow sources={{ ga4: { status: 'ok' } }} didNotAnswer />)
		expect(failed).toContain('Some figures are missing')
		expect(failed).toContain('did not answer this time')
	})

	it('prints the reason under a missing headline figure, not only in a tooltip', () => {
		const html = render(<MetricFigure metric={{ status: 'unavailable', reason: 'not_applicable' }} label="Revenue" />)
		expect(html).toMatch(/aria-hidden="true"[^>]*><span>Not recorded on this site/)
	})
})
