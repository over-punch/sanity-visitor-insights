// Tests for the derived business metrics, without rendering a panel.
import { describe, expect, it } from 'vitest'
import { averageOrderValue, revenueCoversEveryOrder, visitorsPerOrder } from './metrics'
import { ok } from '../types'

/** A minimal overview payload with only the fields these metrics read. */
const data = (overrides: Record<string, unknown> = {}) => ({
	revenue: ok(1000), orders: ok(10), ordersWithTotal: 8, vercelVisitors: ok(2500), ...overrides,
}) as never

describe('derived business metrics', () => {
	it('averages revenue over the orders that carry an amount, and says so', () => {
		const average = averageOrderValue(data())
		expect(average.status).toBe('partial')
		expect(average.status !== 'unavailable' && average.value).toBe(125)
	})

	it('divides visitors by orders, and refuses with no orders', () => {
		expect(visitorsPerOrder(data())).toEqual(ok(250))
		expect(visitorsPerOrder(data({ orders: ok(0) })).status).toBe('unavailable')
	})

	it('draws revenue only when every counted order has a total', () => {
		expect(revenueCoversEveryOrder(data())).toBe(false)
		expect(revenueCoversEveryOrder(data({ ordersWithTotal: 10 }))).toBe(true)
	})
})
