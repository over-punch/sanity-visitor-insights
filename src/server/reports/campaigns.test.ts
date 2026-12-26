// Tests for the campaign queries: what is asked of GA4, how failures degrade, the daily series and the missing-page check.
import { describe, expect, it } from 'vitest'
import { createFakeGa4Client, makeGa4Report } from '../../testing/fakes'
import type { Ga4ReportRequest } from '../ga4'
import type { DateRange } from '../../types'
import type { SiteAnalyticsConfig } from '../../core/siteConfig'
import { campaigns } from './campaigns'
import { acquisition } from './acquisition'

const range: DateRange = { key: 'custom', start: '2026-10-01', end: '2026-10-05', timezone: 'UTC' }

const config = {
	siteId: 'test',
	label: 'Test',
	ga4: { propertyId: '1', timezone: 'UTC', hostnames: ['www.example.com'] },
	vercel: null,
	orders: { documentType: 'order', typefacesField: null },
	eventCutovers: {},
} as unknown as SiteAnalyticsConfig

/** The dimension names of a request, joined, so a fake can tell the queries apart. */
const dims = (request: Ga4ReportRequest) => (request.dimensions ?? []).map((d) => d.name).join(',')
const metrics = (request: Ga4ReportRequest) => (request.metrics ?? []).map((m) => m.name).join(',')

/** A fake GA4 answering each campaign query with a small, realistic set of rows. */
function ga4(options: { failConversions?: boolean; failBatch?: boolean } = {}) {
	return createFakeGa4Client({
		single: (request) => {
			if (metrics(request) === 'checkouts,ecommercePurchases') {
				if (options.failConversions) throw new Error('400 metric')
				return makeGa4Report([{ dimensions: ['mahl-bookend', 'mahl-bookend', 'qr'], metrics: [2, 1] }])
			}
			if (dims(request) === 'date,sessionCampaignName') {
				return makeGa4Report([
					{ dimensions: ['20261001', 'mahl-bookend'], metrics: [3] },
					{ dimensions: ['20261004', 'mahl-bookend'], metrics: [5] },
					{ dimensions: ['20261004', '(not set)'], metrics: [99] },
				])
			}
			if (dims(request) === 'sessionCampaignName,landingPage') {
				return makeGa4Report([
					{ dimensions: ['mahl-bookend', '/merch/mahl-bookend'], metrics: [8] },
					{ dimensions: ['mahl-bookend', '/'], metrics: [1] },
				])
			}
			if (dims(request) === 'sessionCampaignName,sessionSource,sessionMedium') {
				return makeGa4Report([
					{ dimensions: ['mahl-bookend', 'mahl-bookend', 'qr'], metrics: [8] },
					{ dimensions: ['(not set)', 'google', 'organic'], metrics: [500] },
				])
			}
			return makeGa4Report([])
		},
		...(options.failBatch ? { batch: () => { throw new Error('quota') } } : {}),
	})
}

describe('campaigns', () => {
	it('builds each campaign with its conversions, daily series and landing page', async () => {
		const data = await campaigns({ config, range, ga4: ga4(), checkUrl: async () => 200 })
		expect(data?.rows).toHaveLength(1)
		const [row] = data!.rows
		expect(row).toMatchObject({ campaign: 'mahl-bookend', sessions: 8, checkouts: 2, purchases: 1, landingPage: '/merch/mahl-bookend', landingMissing: false })
		// Zero-filled across the five days; the untagged row never lands on a campaign.
		expect(row?.daily).toEqual([3, 0, 0, 5, 0])
	})

	it('flags a landing page that answers 404, and checks it on the site\'s own host', async () => {
		const asked: string[] = []
		const data = await campaigns({ config, range, ga4: ga4(), checkUrl: async (url) => { asked.push(url); return 404 } })
		expect(asked).toEqual(['https://www.example.com/merch/mahl-bookend'])
		expect(data?.rows[0]?.landingMissing).toBe(true)
	})

	it('does not call an unreachable page missing', async () => {
		const data = await campaigns({ config, range, ga4: ga4(), checkUrl: async () => null })
		expect(data?.rows[0]?.landingMissing).toBe(false)
	})

	it('loses only checkouts and purchases when that query fails', async () => {
		const notices: string[] = []
		const data = await campaigns({ config, range, ga4: ga4({ failConversions: true }), notices, checkUrl: async () => 200 })
		expect(data?.rows[0]?.sessions).toBe(8)
		expect(data?.rows[0]?.checkouts).toBeNull()
		expect(data?.rows[0]?.purchases).toBeNull()
		expect(notices.join(' ')).toMatch(/checkouts and purchases by campaign/)
	})

	it('returns null with a notice when GA4 will not answer, rather than reporting no campaigns', async () => {
		const notices: string[] = []
		const data = await campaigns({ config, range, ga4: ga4({ failBatch: true }), notices, checkUrl: async () => 200 })
		expect(data).toBeNull()
		expect(notices.join(' ')).toMatch(/would not report campaigns/)
	})

	it('leaves the rest of Acquisition intact when the campaign queries fail', async () => {
		const data = await acquisition({ config, range, ga4: ga4({ failBatch: true }), checkUrl: async () => 200 })
		expect(data.campaigns).toBeNull()
		expect(data.totalSessions).toBeGreaterThanOrEqual(0)
	})
})
