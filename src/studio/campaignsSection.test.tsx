// Tests for the Campaigns section: silent on old routes, suggestions labelled and kept out of totals, a missing page flagged.
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import React from 'react'
import { UI } from '@overpunch/sanity-ui-compat'
import { CampaignsSection } from './CampaignsSection'
import type { CampaignRow, CampaignsData } from '../reportData'

const ThemeProvider = (UI as Record<string, unknown>).ThemeProvider as React.ComponentType<{ theme: unknown; children: React.ReactNode }>
// eslint-disable-next-line @typescript-eslint/no-var-requires
const theme = (require('@sanity/ui/theme') as { buildTheme: () => unknown }).buildTheme()

/** Render inside a theme. */
function render(element: React.ReactElement): string {
	return renderToStaticMarkup(<ThemeProvider theme={theme}>{element}</ThemeProvider>)
}

/** A campaign row with sensible defaults. */
function campaign(overrides: Partial<CampaignRow> = {}): CampaignRow {
	return {
		campaign: 'adobe-max-2026', sources: ['adobe-max'], mediums: ['qr'], sessions: 412, checkouts: 9, purchases: 0,
		daily: [0, 4, 9, 2], landingPage: '/adobe-max', landingMissing: false, sourcesKnown: true,
		suggested: [{ source: 'max.adobe.com', sessions: 23, checkouts: 0, purchases: 0 }],
		...overrides,
	}
}

const data = (rows: CampaignRow[]): CampaignsData => ({ rows, truncated: false, withheld: false })

describe('CampaignsSection', () => {
	it('renders nothing for a route too old to send campaigns', () => {
		expect(render(<CampaignsSection data={undefined} />)).toBe('')
	})

	it('says GA4 did not answer rather than claiming there were no campaigns', () => {
		expect(render(<CampaignsSection data={null} />)).toContain('would not report campaigns')
		expect(render(<CampaignsSection data={data([])} />)).toContain('No visits came through a tagged link')
	})

	it('labels each suggestion and keeps it out of the campaign\'s own figure', () => {
		const html = render(<CampaignsSection data={data([campaign()])} />)
		expect(html).toContain('max.adobe.com')
		expect(html).toContain('Suggested')
		expect(html).toContain('>412<')
		expect(html).not.toContain('>435<')
	})

	it('prints a lossy zero as a dash, not a measured zero', () => {
		const html = render(<CampaignsSection data={data([campaign({ suggested: [] })])} />)
		// Purchases was 0: shown as a dash.
		expect(html).toMatch(/>9<[\s\S]*>—</)
		expect(html).not.toMatch(/>0</)
	})

	it('flags a missing landing page and names it', () => {
		const html = render(<CampaignsSection data={data([campaign({ campaign: 'mahl-bookend', landingPage: '/merch/mahl-bookend', landingMissing: true })])} />)
		expect(html).toContain('Page missing')
		expect(html).toContain('/merch/mahl-bookend</code>, which doesn')
	})

	it('says when it does not know where a campaign ran', () => {
		const html = render(<CampaignsSection data={data([campaign({ campaign: 'banner-2', sourcesKnown: false, suggested: [] })])} />)
		expect(html).toContain('know where this ran')
	})

	it('reads the medium in staff words', () => {
		expect(render(<CampaignsSection data={data([campaign()])} />)).toContain('QR code')
	})
})
