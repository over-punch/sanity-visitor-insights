// Tests that the Purchased rung states it is under-recorded, beside the rung, with the real order count (UX A3).
import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import React from 'react'
import { UI } from '@overpunch/sanity-ui-compat'
import { ok } from '../types'

vi.mock('sanity', () => ({
	useClient: () => ({ config: () => ({ token: 'test-token' }) }),
	definePlugin: (definition: unknown) => definition,
}))
import { ReadyReport } from './VisitorInsightsTool'
import { JourneyPanel } from './panels'
import { segmentSummary } from './Figure'

const ThemeProvider = (UI as Record<string, unknown>).ThemeProvider as React.ComponentType<{ theme: unknown; children: React.ReactNode }>
// eslint-disable-next-line @typescript-eslint/no-var-requires
const theme = (require('@sanity/ui/theme') as { buildTheme: () => unknown }).buildTheme()

/** Render inside a theme. */
function render(element: React.ReactElement): string {
	return renderToStaticMarkup(<ThemeProvider theme={theme}>{element}</ThemeProvider>)
}

/** One funnel step. */
const step = (key: string, label: string, event: string, value: number, conversion: number | null) =>
	({ key, label, event, count: ok(value), conversionFromPrevious: conversion })

const NOTE = 'Purchases on this site are recorded by the server after payment, so most cannot be linked to the visit that made them. The Purchased step therefore reads lower than your real orders; the Overview tab has the true order count.'

/** Darden's month: 19 began checkout, Google Analytics saw 1 purchase, 26 real orders. */
const data = {
	steps: [
		step('landed', 'Landed', 'page_view', 1044, null),
		step('began_checkout', 'Began checkout', 'begin_checkout', 19, 0.02),
		step('purchased', 'Purchased', 'purchase', 1, 0.05),
	],
	segments: [],
	outcomes: [],
	measurement: 'sequence',
	approximate: false,
	approximationNote: 'Each step counts visitors who reached it.',
	purchaseNote: NOTE,
	ordersInRange: 26,
}

describe('the Purchased rung when purchases are recorded by the server', () => {
	it('shows the order book count and the reason beside the rung', () => {
		const html = render(<JourneyPanel data={data as never} />)
		expect(html).toContain('1 seen by Google Analytics · 26 orders in your order book')
		expect(html).toContain('not people abandoning checkout')
	})

	it('draws no drop-off into it', () => {
		const html = render(<JourneyPanel data={data as never} />)
		// 19 → 1 would otherwise read "−18 did not continue".
		expect(html).not.toMatch(/18[^0-9][^<]*(did not|stopped|fewer)/)
	})

	it('lifts the note out of the notices on an older route, and does not repeat it', () => {
		const envelope = {
			report: 'journey',
			range: { start: '2026-11-21', end: '2026-12-20', timezone: 'UTC' },
			sources: {},
			notices: [NOTE, 'Another note.'],
			data: { ...data, purchaseNote: undefined, ordersInRange: undefined },
		}
		const html = render(
			<ReadyReport envelope={envelope as never} tabId="journey" apiBaseUrl="https://x.test" range="month"
				custom={{ start: '', end: '' }} revalidationError={null} diagnostics={{ status: 'idle' } as never} />,
		)
		expect(html).toContain('not people abandoning checkout')
		expect(html.split('recorded by the server').length - 1).toBe(0)
		expect(html).toContain('Another note.')
	})
})

describe('the device split in words', () => {
	it('names each device share for screen readers and colour-blind readers', () => {
		expect(segmentSummary({ value: 100, segments: [{ key: 'desktop', label: 'Desktop', value: 62 }, { key: 'mobile', label: 'Mobile', value: 37 }] }))
			.toBe(', Desktop 62%, Mobile 37%')
		expect(segmentSummary({ value: 100 })).toBe('')
	})
})
