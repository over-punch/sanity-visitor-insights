// Order counters run against REAL order-shaped documents through groq-js, not pre-shaped rows.
import { evaluate, parse } from 'groq-js'
import { describe, expect, it } from 'vitest'
import { countOrders, countOrdersByTypeface, orderQueryOptions, typefaceTitleProjection, type SanityQueryClient } from './orders'

/**
 * A Sanity client that evaluates each query with groq-js over an in-memory dataset.
 *
 * Every other order test hands the counter rows already in the shape its projection promises,
 * which is how `typefaces[]->` shipped: the fake returned `{ title }` objects, so the test passed
 * while every real order, whose lines are objects holding a reference, resolved to nothing.
 */
function datasetClient(dataset: unknown[]): SanityQueryClient {
	return {
		async fetch<T>(query: string, params?: Record<string, unknown>): Promise<T> {
			const tree = parse(query, { params })
			const value = await evaluate(tree, { dataset, params })
			return (await value.get()) as T
		},
	}
}

/** Two typefaces and three orders shaped like Darden/TDF/MCKL order documents. */
const DATASET = [
	{ _id: 'tf-omnes', _type: 'typeface', title: 'Omnes' },
	{ _id: 'tf-freight', _type: 'typeface', title: 'Freight' },
	{
		_id: 'o1', _type: 'order', _createdAt: '2026-08-21T12:00:00Z',
		orderStatus: { status: 'verified' }, amountCharged: 30000, tax: 5000, refunded: 0, currency: 'usd',
		typefaces: [
			{ _key: 'a', typeface: { _type: 'reference', _ref: 'tf-omnes' }, fonts: [], licenseDesktop: { value: 1 } },
			{ _key: 'b', typeface: { _type: 'reference', _ref: 'tf-freight' }, fonts: [], licenseWeb: { value: 2 } },
		],
	},
	{
		_id: 'o2', _type: 'order', _createdAt: '2026-08-22T12:00:00Z',
		orderStatus: { status: 'verified' }, amountCharged: 10000, refunded: 2000, currency: 'USD',
		typefaces: [{ _key: 'a', typeface: { _type: 'reference', _ref: 'tf-omnes' } }],
	},
	{
		_id: 'o3', _type: 'order', _createdAt: '2026-08-23T12:00:00Z',
		orderStatus: { status: 'failed' }, amountCharged: 99900, currency: 'USD',
		typefaces: [{ _key: 'a', typeface: { _type: 'reference', _ref: 'tf-freight' } }],
	},
	{
		_id: 'o4', _type: 'order', _createdAt: '2026-08-24T12:00:00Z',
		orderStatus: { status: 'verified' }, amountCharged: 50000, currency: 'EUR',
		typefaces: [{ _key: 'a', typeface: { _type: 'reference', _ref: 'tf-freight' } }],
	},
]

const RANGE = { start: '2026-08-20', end: '2026-08-26', timezone: 'UTC' }

describe('order counters against real order documents', () => {
	it('resolves an object-shaped order line through its typeface reference', async () => {
		const counts = await countOrdersByTypeface(
			datasetClient(DATASET),
			orderQueryOptions({ documentType: 'order', statusField: 'orderStatus.status', countedStatuses: ['verified'] }, RANGE),
			'typefaces',
		)
		// o1 (Omnes + Freight), o2 (Omnes), o4 (Freight); o3 failed and is not counted.
		expect(counts?.byTypeface).toEqual({ Omnes: 2, Freight: 2 })
		expect(counts?.orders).toBe(3)
	})

	it('still resolves a bare reference array when typefaceRefPath is null', async () => {
		const dataset = [
			{ _id: 'tf-omnes', _type: 'typeface', title: 'Omnes' },
			{ _id: 'o1', _type: 'order', _createdAt: '2026-08-21T12:00:00Z', typefaces: [{ _type: 'reference', _ref: 'tf-omnes' }] },
		]
		const counts = await countOrdersByTypeface(
			datasetClient(dataset),
			orderQueryOptions({ documentType: 'order', typefaceRefPath: null }, RANGE),
			'typefaces',
		)
		expect(counts?.byTypeface).toEqual({ Omnes: 1 })
	})

	it('nets tax and refunds and keeps other currencies out of revenue', async () => {
		const counts = await countOrders(
			datasetClient(DATASET),
			orderQueryOptions({
				documentType: 'order', statusField: 'orderStatus.status', countedStatuses: ['verified'],
				totalField: 'amountCharged', totalInMinorUnits: true, taxField: 'tax', refundedField: 'refunded',
				currencyField: 'currency', currency: 'USD',
			}, RANGE),
		)
		// o1: 300 − 50 tax = 250; o2: 100 − 20 refunded = 80; o4 is EUR and stays out.
		expect(counts.total).toBe(3)
		expect(counts.revenue).toBe(330)
		expect(counts.ordersOtherCurrency).toBe(1)
		expect(counts.byStatus).toEqual({ verified: 3, failed: 1 })
	})

	it('reports gross revenue when no tax or refund field is named', async () => {
		const counts = await countOrders(
			datasetClient(DATASET),
			orderQueryOptions({ documentType: 'order', statusField: 'orderStatus.status', countedStatuses: ['verified'], totalField: 'amountCharged', totalInMinorUnits: true }, RANGE),
		)
		expect(counts.revenue).toBe(900)
		expect(counts.ordersOtherCurrency).toBe(0)
	})

	it('reads every order as (no status) when a nested status is left at the default field', async () => {
		const counts = await countOrders(datasetClient(DATASET), orderQueryOptions({ documentType: 'order' }, RANGE))
		expect(Object.keys(counts.byStatus)).toEqual(['(no status)'])
	})

	it('builds the line projection from the configured path', () => {
		expect(typefaceTitleProjection('typefaces', undefined)).toBe('typefaces[]{ "title": typeface->title }')
		expect(typefaceTitleProjection('lines', 'family')).toBe('lines[]{ "title": family->title }')
		expect(typefaceTitleProjection('typefaces', null)).toBe('typefaces[]->{ title }')
	})
})

describe('licence tiers on a site with its own tier field names', () => {
	it('reads tiers through a configured shape', async () => {
		const { countLicenceTiers } = await import('./orders')
		const docs = [{
			_id: 'o1', _type: 'order', _createdAt: '2026-08-21T10:00:00Z', total: 100,
			lines: [{ desktop: { rung: 2, name: '6–15 users', years: 1, yearsName: '1 year' } }],
		}]
		const client = datasetClient(docs)
		const rows = await countLicenceTiers(client, orderQueryOptions({ documentType: 'order', totalField: 'total' }, RANGE), 'lines', { desktop: 'Desktop' }, { value: 'rung', label: 'name', termValue: 'years', termLabel: 'yearsName' })
		expect(rows).toEqual([expect.objectContaining({ type: 'Desktop', tier: '6–15 users', term: '1 year', tierValue: 2, orders: 1 })])
	})
})
