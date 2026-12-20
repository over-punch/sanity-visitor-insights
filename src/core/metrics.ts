// Business figures derived from report data — revenue cover, average order, visitors per order — kept out of the view files.
/**
 * Derived business metrics.
 *
 * These lived in panels.tsx beside the JSX, so a figure the Overview printed could only be tested by
 * rendering a panel, and the server's narrative could not reuse it. They are pure functions of the
 * report data and belong with the other core rules.
 */

import { ok, partial, unavailable, type MetricValue } from '../types'
import type { EmailCampaign, MeasurementHealthData } from '../reportData'

/**
 * Sortable value for a metric, or null when there is nothing to sort on.
 *
 * An unavailable metric is not a zero — sorting it as one would put "never measured" at the bottom
 * of an ascending column beside genuine zeros, which is the confusion MetricValue exists to prevent.
 * SortableTable sinks nulls in both directions instead.
 */
export function metricSortValue(metric: MetricValue | undefined): number | null {
	if (!metric || metric.status === 'unavailable') return null
	return Number.isFinite(metric.value) ? metric.value : null
}

/**
 * Read a metric field that may not exist in the response at all.
 *
 * The Studio bundle and the site's API route deploy on separate rails, so a Studio can be several
 * versions ahead of the route it calls — Darden's Studio was on 0.13.1 while its production route
 * still resolved 0.6.x. Every field added since then arrives as `undefined`, and reading `.status`
 * on it threw inside a sort comparator, which meant the panel rendered nothing at all rather than
 * rendering without one column.
 *
 * Array fields were already guarded with `?? []`. Metric fields were not, and this is the guard
 * they needed.
 *
 * @param metric - the possibly-absent field
 * @param detail - what to say when it is absent
 */
export function metricOr(metric: MetricValue | undefined, detail: string): MetricValue {
	if (metric) return metric
	return { status: 'unavailable', reason: 'route_outdated', detail }
}

/** What an absent field means: the route predates the field, not the site lacking the data. */
// Phrased for the reader, who does not deploy anything. The action belongs to whoever maintains
// the site, and naming it as theirs rather than issuing it as an instruction is the difference
// between information and a task nobody in the room can do.
export const OLDER_ROUTE = 'Your website is running an older version of Analytics than this Studio.'

/**
 * A usable number, or null.
 *
 * Narrower than a `!== null` check, which lets `undefined` through — and `undefined` is exactly
 * what an older API route sends for a field added since it was deployed. `formatPercent(undefined)`
 * then renders "NaN%" in the largest type on the panel.
 */
export function finiteOrNull(value: number | null | undefined): number | null {
	return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * Whether every counted order carries an amount, so a daily revenue series is safe to draw.
 *
 * The server fills a day's revenue as `revenueByDate[date] ?? 0`, which is right when every order
 * has a total and a catastrophe when they do not: a day with a real sale and no recorded amount
 * becomes a MEASURED ZERO, and the timeline draws the tick that means "we looked, and nothing
 * happened" on a day something did. At Darden that is 58 of 69 days.
 *
 * So the revenue row is drawn only when the two counts agree. Orders are exact regardless, which is
 * why they are now always drawn instead.
 *
 * @param data - the measurement-health payload
 */
export function revenueCoversEveryOrder(data: MeasurementHealthData): boolean {
	const counted = metricSortValue(data.orders)
	const withTotal = finiteOrNull(data.ordersWithTotal)
	if (counted === null || withTotal === null) return false
	return counted === withTotal
}

/**
 * How far two revenue figures may differ in coverage — the share of counted orders carrying an
 * amount — before comparing them says more about the record-keeping than the takings. 0–1.
 */
export const MAX_COVERAGE_GAP = 0.1

/** Whether two windows' revenue can be compared, and how much of each window's orders it covers. */
export interface RevenueComparability {
	comparable: boolean
	/** "25 of 26 orders" for this window, or null when unknown. */
	nowCover: string | null
	/** The same for the comparison window. */
	thenCover: string | null
}

/**
 * Whether this window's revenue can be compared with the comparison window's.
 *
 * Revenue sums only the orders that carry an amount. At Darden most older orders predate the
 * amount field, so a "Last year" window covers a small share of its orders while this one covers
 * nearly all of them — and "Revenue up" in the largest type on the default tab was mostly "more
 * orders now record an amount". Comparable only when both windows' coverage is known and within
 * MAX_COVERAGE_GAP of each other. Unknown coverage on either side (an older route) is not refused:
 * there is nothing to say it differs, and the partial badge still says what each figure covers.
 *
 * @param now - this window's payload
 * @param then - the comparison window's payload
 * @param formatCount - how to print the counts
 */
export function revenueComparability(
	now: Pick<MeasurementHealthData, 'orders' | 'ordersWithTotal'>,
	then: Pick<MeasurementHealthData, 'orders' | 'ordersWithTotal'> | undefined,
	formatCount: (value: number) => string = (value) => String(value),
): RevenueComparability {
	const cover = (data: Pick<MeasurementHealthData, 'orders' | 'ordersWithTotal'> | undefined) => {
		const counted = metricSortValue(data?.orders)
		const withTotal = finiteOrNull(data?.ordersWithTotal)
		if (counted === null || withTotal === null || counted <= 0) return null
		return { share: Math.min(1, withTotal / counted), text: `${formatCount(withTotal)} of ${formatCount(counted)} orders` }
	}
	const a = cover(now)
	const b = cover(then)
	if (!a || !b) return { comparable: true, nowCover: a?.text ?? null, thenCover: b?.text ?? null }
	return { comparable: Math.abs(a.share - b.share) <= MAX_COVERAGE_GAP, nowCover: a.text, thenCover: b.text }
}

/**
 * What a campaign's following days took, per thousand addresses it went to.
 *
 * Per thousand rather than per send because a foundry mails thousands against a handful of orders:
 * divided per send the figure is fractions of a cent and every campaign renders as the same zero.
 *
 * Null — never zero — when there is no revenue figure, no send count, or the window has not run,
 * so an unmeasured campaign is not ranked below one that genuinely sold nothing.
 *
 * @param campaign - one send, already carrying its following-days figures
 */
export function revenuePerThousandSent(campaign: EmailCampaign): number | null {
	if (campaign.revenueAfter === null || campaign.revenueAfter === undefined) return null
	if (!Number.isFinite(campaign.sent) || campaign.sent <= 0) return null
	return (campaign.revenueAfter / campaign.sent) * 1000
}

/**
 * Revenue per order that carried an amount, partial when only some did.
 *
 * @param data - the overview payload
 * @param formatCount - how to print the order counts in the partial note
 */
export function averageOrderValue(data: MeasurementHealthData, formatCount: (value: number) => string = (value) => String(value)): MetricValue {
	/*
	 * A derived figure INHERITS the absence of what it was derived from.
	 *
	 * Both of these first returned `not_applicable` for any missing input — which on a site whose
	 * route predates the fields renders "Does not apply to this site" over a dash, the precise
	 * contradiction removed from `metricOr` two releases ago, reintroduced one layer up. The
	 * version-skew test caught it, which is what that test is for. `metricOr` already knows how to
	 * describe a field the route is too old to send; a derived figure should say the same thing.
	 */
	const revenueMetric = metricOr(data.revenue, OLDER_ROUTE)
	if (revenueMetric.status === 'unavailable') return revenueMetric
	const revenue = metricSortValue(revenueMetric)
	const orders = finiteOrNull(data.ordersWithTotal)
	if (revenue === null || orders === null || orders <= 0) {
		return unavailable('not_applicable', 'No order in this range carried an amount to average')
	}
	const average = revenue / orders
	// Partial is decided here rather than inherited from the revenue metric, because this figure has
	// its own denominator: whenever fewer orders carry an amount than were counted, the average is
	// over a subset and the reader has to be told which subset before comparing it to anything.
	const counted = finiteOrNull(metricSortValue(metricOr(data.orders, OLDER_ROUTE)))
	const overSubset = counted !== null && counted > orders
	return overSubset || data.revenue.status === 'partial'
		? partial(average, '', `Averaged over the ${formatCount(orders)} of ${formatCount(counted ?? orders)} orders that carry an amount.`)
		: ok(average)
}

/**
 * How many visitors it takes to make one sale.
 *
 * Against VERCEL's visitors rather than GA4's sessions. The owner's instinct is orders-per-session,
 * but GA4 sees a fraction of the traffic here, so that ratio would flatter conversion by whatever
 * share is missing — the same mistake the buy-rate column was rebuilt to avoid. Vercel is the least
 * lossy denominator available, and it counts people rather than visits, which is the unit a sale
 * belongs to.
 *
 * @param data - the overview payload
 */
export function visitorsPerOrder(data: MeasurementHealthData): MetricValue {
	const visitorMetric = metricOr(data.vercelVisitors, OLDER_ROUTE)
	const orderMetric = metricOr(data.orders, OLDER_ROUTE)
	if (visitorMetric.status === 'unavailable') return visitorMetric
	if (orderMetric.status === 'unavailable') return orderMetric
	const visitors = metricSortValue(visitorMetric)
	const orders = metricSortValue(orderMetric)
	if (visitors === null || orders === null || orders <= 0) {
		return unavailable('not_applicable', 'No order in this range to divide the visitors by')
	}
	return ok(Math.round(visitors / orders))
}

/**
 * Whether a source actually failed while producing this envelope.
 *
 * Reads the metrics the report published: a caught upstream error surfaces as `unavailable` with
 * reason `source_error`, which is the only signal in the response that reflects what happened on
 * this request. `sources` cannot be used — it is built from configuration before any report runs
 * and no report mutates it, so it says the same thing on a healthy load and a failing one.
 *
 * BOUNDED-DEPTH, not shallow. The first version only looked at top-level fields, on the stated
 * premise that every metric a report publishes is one — which is false for three of the four
 * reports: journey's counts live in `steps[].count` and `outcomes[].count`, and typeface interest's
 * in `rows[].{viewed,tested,bought,revenue}`. So the twenty-second degraded TTL only ever fired for
 * measurement-health, and a transient failure on any other tab was cached for five minutes.
 *
 * The depth limit is what keeps this off the critical path. Four levels is what the deepest payload
 * needs — data, then the array, then the row, then the metric — and a first attempt at three fell one
 * short of exactly the nested cases this exists for, which the tests caught.
 *
 * @param value - the envelope's data, or a nested part of it
 * @param depth - how many levels remain to inspect
 */
export function sourceFailed(value: unknown, depth = 4): boolean {
	if (!value || typeof value !== 'object' || depth <= 0) return false

	const candidate = value as { status?: string; reason?: string }
	if (candidate.status === 'unavailable' && candidate.reason === 'source_error') return true

	const children = Array.isArray(value) ? value : Object.values(value as Record<string, unknown>)
	return children.some((child) => sourceFailed(child, depth - 1))
}
