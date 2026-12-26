// Tests for campaign grouping and source matching: suggestions are found, labelled apart, and never counted as the campaign.
import { describe, expect, it } from 'vitest'
import { validateSiteConfig } from './siteConfig'
import { MAX_SUGGESTIONS, buildCampaigns, hostsForTokens, matchesHost, taggedCampaign, type CampaignTrafficRow } from './campaigns'

/** A traffic row with conversions zeroed unless given. */
function traffic(campaign: string, source: string, sessions: number, extra: Partial<CampaignTrafficRow> = {}): CampaignTrafficRow {
	return { campaign, source, medium: extra.medium ?? '(none)', sessions, checkouts: 0, purchases: 0, ...extra }
}

describe('campaignSources config', () => {
	it('reports a URL given where a bare host is needed, since it would match nothing', () => {
		const problems = validateSiteConfig({ campaignSources: { 'banner-2': ['https://typeroom.eu/'], joyce: ['joyce.example.com'] } })
		expect(problems.filter((p) => p.field.startsWith('campaignSources'))).toEqual([
			{ field: 'campaignSources.banner-2', message: 'Must be a bare hostname, not a URL: https://typeroom.eu/' },
		])
	})
})

describe('taggedCampaign', () => {
	it('treats GA4\'s placeholders as no campaign', () => {
		for (const raw of ['(not set)', '(direct)', '(organic)', '(referral)', '', '  ']) expect(taggedCampaign(raw)).toBeNull()
		expect(taggedCampaign(' mahl-bookend ')).toBe('mahl-bookend')
	})
})

describe('hostsForTokens', () => {
	it('finds a hint by exact tag and by tag prefix, not by substring', () => {
		expect(hostsForTokens(['fiu'])).toEqual(['fontsinuse.com'])
		// A campaign named for a year still finds its source.
		expect(hostsForTokens(['adobe-max-2026'])).toContain('adobe.com')
		// "fiu" inside another word is not Fonts In Use.
		expect(hostsForTokens(['fiumicino'])).toEqual([])
	})

	it('uses a source that is already a host directly', () => {
		expect(hostsForTokens(['spring-launch', 'typespiration.com'])).toEqual(['typespiration.com'])
	})

	it('adds the site\'s own sources to the shipped ones', () => {
		expect(hostsForTokens(['banner-2'])).toEqual([])
		expect(hostsForTokens(['banner-2'], { 'banner-2': ['typeroom.eu'] })).toEqual(['typeroom.eu'])
		expect(hostsForTokens(['fiu'], { fiu: ['fontsinuse.de'] }).sort()).toEqual(['fontsinuse.com', 'fontsinuse.de'])
	})
})

describe('matchesHost', () => {
	it('covers subdomains but not lookalikes', () => {
		expect(matchesHost('max.adobe.com', 'adobe.com')).toBe(true)
		expect(matchesHost('ADOBE.COM', 'adobe.com')).toBe(true)
		expect(matchesHost('notadobe.com', 'adobe.com')).toBe(false)
	})
})

describe('buildCampaigns', () => {
	const rows: CampaignTrafficRow[] = [
		traffic('adobe-max-2026', 'adobe-max', 300, { medium: 'qr', checkouts: 4, purchases: 1 }),
		traffic('adobe-max-2026', 'adobe-max', 100, { medium: 'email' }),
		traffic('(not set)', 'max.adobe.com', 40, { checkouts: 1 }),
		traffic('(not set)', 'adobe.com', 20),
		traffic('(referral)', 'adobe.com', 5),
		traffic('(not set)', 'google', 900),
		traffic('(not set)', 'fontsinuse.com', 70),
		traffic('banner-2', 'banner-2', 50, { medium: 'redirect' }),
	]

	it('groups tagged sessions by campaign, busiest first', () => {
		const built = buildCampaigns(rows)
		expect(built.map((c) => c.campaign)).toEqual(['adobe-max-2026', 'banner-2'])
		expect(built[0]?.sessions).toBe(400)
		expect(built[0]?.checkouts).toBe(4)
		expect(built[0]?.mediums).toEqual(['qr', 'email'])
	})

	it('suggests untagged traffic from where the campaign ran, merged per host', () => {
		const [max] = buildCampaigns(rows)
		expect(max?.suggested).toEqual([
			{ source: 'max.adobe.com', sessions: 40, checkouts: 1, purchases: 0 },
			// The (not set) and (referral) rows for adobe.com are the same untagged source.
			{ source: 'adobe.com', sessions: 25, checkouts: 0, purchases: 0 },
		])
	})

	it('never adds a suggestion to the campaign\'s own count', () => {
		const [max] = buildCampaigns(rows)
		expect(max?.sessions).toBe(400)
	})

	it('does not suggest a source the campaign has no tie to', () => {
		const [max] = buildCampaigns(rows)
		expect(max?.suggested.map((s) => s.source)).not.toContain('fontsinuse.com')
	})

	it('says when it does not know where a campaign ran, rather than finding nothing', () => {
		const banner = buildCampaigns(rows).find((c) => c.campaign === 'banner-2')
		expect(banner?.sourcesKnown).toBe(false)
		expect(banner?.suggested).toEqual([])
		const known = buildCampaigns(rows, { 'banner-2': ['fontsinuse.com'] }).find((c) => c.campaign === 'banner-2')
		expect(known?.sourcesKnown).toBe(true)
		expect(known?.suggested.map((s) => s.source)).toEqual(['fontsinuse.com'])
	})

	it('keeps conversions unavailable rather than summing a partial figure', () => {
		const built = buildCampaigns([
			traffic('fiu', 'fiu', 10, { checkouts: null, purchases: null }),
			traffic('fiu', 'fiu', 5),
		])
		expect(built[0]?.checkouts).toBeNull()
		expect(built[0]?.purchases).toBeNull()
	})

	it('lists at most a handful of suggestions', () => {
		const many = Array.from({ length: MAX_SUGGESTIONS + 3 }, (_, i) => traffic('(not set)', `s${i}.adobe.com`, i + 1))
		const [max] = buildCampaigns([traffic('adobe-max', 'adobe-max', 10), ...many])
		expect(max?.suggested).toHaveLength(MAX_SUGGESTIONS)
		expect(max?.suggested[0]?.sessions).toBe(MAX_SUGGESTIONS + 3)
	})
})
