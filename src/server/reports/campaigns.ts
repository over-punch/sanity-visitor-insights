/**
 * The campaign queries behind the Acquisition tab's Campaigns section.
 *
 * Its own queries rather than the acquisition rows, because those are the top 25 sources by
 * sessions — and the untagged traffic a campaign is compared against is exactly the small referrers
 * that fall outside a top 25.
 *
 * Sessions, the daily series and landing pages go in one batch with session metrics only. Checkouts
 * and purchases go in a separate request: GA4 rejects a whole request, and a whole batch, over one
 * metric it does not accept, so a failure there costs those two columns rather than the section.
 */

import { settle, unwrap } from '../settle'
import { daysBetween, shiftDays } from '../../core/ranges'
import { buildCampaigns, taggedCampaign, type CampaignRow, type CampaignTrafficRow } from '../../core/campaigns'
import { fetchWithTimeout } from '../fetchWithTimeout'
import type { CampaignsData } from '../../reportData'
import type { DateRange } from '../../types'
import type { Ga4Client } from '../ga4'
import type { SiteAnalyticsConfig } from '../../core/siteConfig'

/** Rows asked for per query. Untagged referrers are the long tail, so this is deliberately generous. */
const ROW_LIMIT = 5000

/** Campaigns whose landing page is checked, busiest first. Each check is one request to the site. */
const MAX_LANDING_CHECKS = 10

/** How long one landing-page check may take, in milliseconds. */
const LANDING_CHECK_TIMEOUT_MS = 4000

/** Days in a range beyond which no daily series is drawn — a year of points is already a smear. */
const MAX_DAILY_POINTS = 400

/** Inputs for the campaign queries. */
export interface CampaignsInput {
	config: SiteAnalyticsConfig
	range: DateRange
	ga4: Ga4Client
	notices?: string[]
	/**
	 * Returns a URL's HTTP status, or null when it could not be reached. Injected so tests never
	 * touch the network; defaults to a HEAD request that follows redirects.
	 */
	checkUrl?: (url: string) => Promise<number | null>
}

/**
 * The default landing-page check: a HEAD request, following redirects, with a short timeout.
 *
 * @param url - the page to check
 */
async function headStatus(url: string): Promise<number | null> {
	try {
		const response = await fetchWithTimeout(url, { method: 'HEAD', redirect: 'follow' }, LANDING_CHECK_TIMEOUT_MS)
		return response.status
	} catch {
		return null
	}
}

/** The join key for one campaign × source × medium row, on GA4's raw values. */
function trafficKey(dimensions: string[]): string {
	return dimensions.slice(0, 3).map((d) => d ?? '').join('\u0000')
}

/** A finite count or zero. */
function count(value: number | undefined): number {
	return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0
}

/**
 * Run the campaign queries and build the section's data.
 *
 * Never throws: a failed query becomes a notice and a null, so the rest of Acquisition is unaffected.
 *
 * @param input - the site config, range and GA4 client
 */
export async function campaigns(input: CampaignsInput): Promise<CampaignsData | null> {
	const { config, range, ga4, notices } = input
	const checkUrl = input.checkUrl ?? headStatus
	const dateRanges = [{ startDate: range.start, endDate: range.end }]
	const trafficDimensions = [{ name: 'sessionCampaignName' }, { name: 'sessionSource' }, { name: 'sessionMedium' }]

	const conversionsPending = settle(ga4.runReport({
		dimensions: trafficDimensions,
		metrics: [{ name: 'checkouts' }, { name: 'ecommercePurchases' }],
		dateRanges,
		limit: ROW_LIMIT,
	}))

	let traffic, daily, landing
	try {
		[traffic, daily, landing] = await ga4.batchRunReports([
			{ dimensions: trafficDimensions, metrics: [{ name: 'sessions' }], dateRanges, orderBys: [{ metric: { metricName: 'sessions' }, desc: true }], limit: ROW_LIMIT },
			{ dimensions: [{ name: 'date' }, { name: 'sessionCampaignName' }], metrics: [{ name: 'sessions' }], dateRanges, limit: ROW_LIMIT },
			{ dimensions: [{ name: 'sessionCampaignName' }, { name: 'landingPage' }], metrics: [{ name: 'sessions' }], dateRanges, orderBys: [{ metric: { metricName: 'sessions' }, desc: true }], limit: ROW_LIMIT },
		])
	} catch (error) {
		console.warn('Visitor insights: campaign query failed:', error instanceof Error ? error.message : 'unknown error')
		notices?.push('Google Analytics would not report campaigns this time, so the Campaigns section is empty.')
		return null
	}
	if (!traffic) return null

	// Checkouts and purchases per traffic row, or null for every row when that query failed.
	let conversions: Map<string, { checkouts: number; purchases: number }> | null = null
	try {
		const report = await unwrap(conversionsPending)
		conversions = new Map()
		for (const row of report.rows) {
			conversions.set(trafficKey(row.dimensions), { checkouts: count(row.metrics[0]), purchases: count(row.metrics[1]) })
		}
	} catch (error) {
		console.warn('Visitor insights: campaign conversions query failed:', error instanceof Error ? error.message : 'unknown error')
		notices?.push('Google Analytics would not report checkouts and purchases by campaign this time.')
	}

	const trafficRows: CampaignTrafficRow[] = traffic.rows.map((row) => {
		const joined = conversions?.get(trafficKey(row.dimensions))
		return {
			campaign: row.dimensions[0] ?? '',
			source: row.dimensions[1] ?? '',
			medium: row.dimensions[2] ?? '',
			sessions: count(row.metrics[0]),
			// A row the conversions query did not return had none, so it is a zero — but only when
			// that query answered at all.
			checkouts: conversions === null ? null : joined?.checkouts ?? 0,
			purchases: conversions === null ? null : joined?.purchases ?? 0,
		}
	})

	const rows: CampaignRow[] = buildCampaigns(trafficRows, config.campaignSources ?? {})
	const byName = new Map(rows.map((row) => [row.campaign, row]))

	// Sessions per day, oldest first, zero-filled across the whole range.
	const days = daysBetween(range.start, range.end)
	if (daily && days > 0 && days <= MAX_DAILY_POINTS) {
		const index = new Map<string, number>()
		for (let i = 0; i < days; i++) index.set(shiftDays(range.start, i).replace(/-/g, ''), i)
		for (const row of rows) row.daily = new Array(days).fill(0)
		for (const row of daily.rows) {
			const target = byName.get(taggedCampaign(row.dimensions[1]) ?? '')
			const at = index.get(row.dimensions[0] ?? '')
			if (target?.daily && at !== undefined) target.daily[at] = (target.daily[at] ?? 0) + count(row.metrics[0])
		}
	}

	// The page most of each campaign's sessions started on. Rows arrive busiest first.
	if (landing) {
		for (const row of landing.rows) {
			const target = byName.get(taggedCampaign(row.dimensions[0]) ?? '')
			const page = (row.dimensions[1] ?? '').trim()
			if (target && target.landingPage === null && page.startsWith('/')) target.landingPage = page
		}
	}

	// Whether that page exists. A printed QR code pointing at a missing page is the most actionable
	// thing this section can say, and nothing else in the tool would notice it.
	const host = config.ga4?.hostnames?.[0]
	if (host) {
		await Promise.all(rows.filter((row) => row.landingPage).slice(0, MAX_LANDING_CHECKS).map(async (row) => {
			const status = await checkUrl(`https://${host}${row.landingPage}`)
			row.landingMissing = status === 404 || status === 410
		}))
	}

	return {
		rows,
		truncated: traffic.rowCount > traffic.rows.length,
		withheld: traffic.thresholded,
	}
}
