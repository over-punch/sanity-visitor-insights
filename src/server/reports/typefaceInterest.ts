/**
 * Typeface interest — viewed, tested, bought, per family.
 *
 * This is the one panel GA4's own UI cannot produce, because it joins GA4 engagement to Sanity
 * order documents. It is also the panel most easily misread, so two things are stated in the
 * response rather than left to the reader:
 *
 *   1. It measures aggregate interest per family, not one person's journey. In foundry sales the
 *      designer who tests a typeface is frequently not the person who later pays for it, and the
 *      gap between the two can be months. A low tested-to-bought ratio is therefore not a broken
 *      funnel, and the UI must not frame it as one.
 *   2. "Tested" counts only genuine engagement — a `tester_engaged` event fired when the visitor
 *      changed something. Firing on tester open would count every default-state page load as a
 *      test and make the ratio meaningless.
 */

import { settle, unwrap } from '../settle'
import { cacheKey, withCache } from '../cache'
import type { LibraryCoverageData, StyleDemandData, TypefaceInterestData, TypefaceInterestRow } from '../../reportData'
import type { DateRange, MetricValue } from '../../types'
import { ok, partial, unavailable } from '../../types'
import type { SiteAnalyticsConfig } from '../../core/siteConfig'
import { applyCoverage, coverageForAny } from '../../core/cutover'
import { eventNamesFilter, type Ga4Client, type Ga4Report } from '../ga4'
import { countLibraryCoverage, countLicenceTiers, countOrdersByTypeface, countStyleDemand, orderQueryOptions, type LicenceTier, type SanityQueryClient } from '../orders'
import { readableDate } from '../../core/ranges'

/** How long the whole-history style figures are reused, in milliseconds. They move by one order at a time. */
const HISTORY_TTL_MS = 30 * 60 * 1000


/** GA4 event evidencing a typeface page view. */
const VIEW_EVENT = 'view_item'

/** GA4 event evidencing real type-tester engagement. */
const TEST_EVENT = 'tester_engaged'



const INTERPRETATION_NOTE =
	'Aggregate interest per family, not individual journeys. The person who tests a typeface is often ' +
	'not the person who buys it, and may buy months later — so a low tested-to-bought ratio is not ' +
	'necessarily a conversion problem.'

/**
 * Read per-typeface event counts keyed by the GA4 `itemName` dimension.
 * Returns null when the event is not usable for this range, so the caller can distinguish
 * "no data" from "no interest".
 */
function itemRequest(range: DateRange, eventNames: string[]) {
	return {
		dimensions: [{ name: 'itemName' }],
		// totalUsers, not eventCount. These events do not fire once per person: a tester emits one
		// per slider drag and per dropdown change, and TDF maps five separate change events onto
		// the tester step. Dividing that by a per-pageview view count produced a "test rate" that
		// was events over events, unbounded above 100%, and higher for a family whose page happens
		// to carry more tester rows or whose variable font has more axes. It ranked layout, not
		// interest. journey.ts made this switch and explained why; this file did not get the lesson.
		metrics: [{ name: 'totalUsers' }],
		dateRanges: [{ startDate: range.start, endDate: range.end }],
		dimensionFilter: eventNamesFilter(eventNames),
		orderBys: [{ metric: { metricName: 'totalUsers' }, desc: true }],
		limit: 100,
	}
}

/** One query's result, with its own completeness rather than a shared flag. */
interface ItemCounts {
	counts: Map<string, number>
	/** GA4 withheld low-count rows, so an absent family is unknown rather than idle. */
	thresholded: boolean
	/** The 100-row cap was reached. For a foundry the long tail is most of the catalogue. */
	truncated: boolean
	sampled: boolean
}

/** Read one report into counts keyed by family, carrying its own completeness. */
function toItemCounts(report: Ga4Report): ItemCounts {
	const counts = new Map<string, number>()
	for (const row of report.rows) {
		const name = row.dimensions[0]
		const value = row.metrics[0]
		if (name && Number.isFinite(value)) counts.set(name, value as number)
	}
	return {
		counts,
		thresholded: report.thresholded,
		truncated: report.rowCount > report.rows.length,
		sampled: report.sampled,
	}
}

/** Inputs for the typeface-interest report. */
export interface TypefaceInterestInput {
	config: SiteAnalyticsConfig
	range: DateRange
	ga4: Ga4Client
	sanity: SanityQueryClient | null
	/** Report-level caveats. Sampling is pushed here so the panel shows it without extra plumbing. */
	notices?: string[]
}

/** Run the typeface-interest report. */
/**
 * Whether two metrics were measured over the same days.
 *
 * `partial` carries the date its coverage begins, so two partials from different cutovers are not
 * comparable even though both are honest. An `ok` pair spans the whole range and always matches.
 *
 * @param a - one metric
 * @param b - the other
 */
function coversSameWindow(a: MetricValue, b: MetricValue): boolean {
	if (a.status === 'unavailable' || b.status === 'unavailable') return false
	const from = (m: MetricValue): string | null => (m.status === 'partial' ? m.coveredFrom : null)
	return from(a) === from(b)
}

export async function typefaceInterest(input: TypefaceInterestInput): Promise<TypefaceInterestData> {
	const { config, range, ga4, sanity } = input

	// Tester events are per-site; TDF names five of them. Counts are summed across whichever
	// this site emits, so the tested column means the same thing everywhere.
	const testerEvents = config.eventNames?.tester ?? [TEST_EVENT]
	/** How many events feed the tester figure. Above one, the summed count is not a person count. */
	const testerEventCount = testerEvents.length

	const viewCoverage = coverageForAny(config.eventCutovers, [VIEW_EVENT], range)
	const testCoverage = coverageForAny(config.eventCutovers, testerEvents, range)

	// Only events that can answer are queried. Firing a request for an event whose coverage is
	// `none` spends a quota row to learn something the cutover map already said.
	const queryable = [
		...(viewCoverage.status === 'none' ? [] : [{ key: 'view', events: [VIEW_EVENT] }]),
		...(testCoverage.status === 'none' ? [] : testerEvents.map((event) => ({ key: 'test', events: [event] }))),
	]

	// The Sanity reads do not depend on GA4 or on each other, so they start now, alongside the GA4
	// batch. They used to form a four-stage waterfall: GA4, then orders, then styles, then tiers.
	const orderOptions = orderQueryOptions(config.orders, range)
	const typefacePending = sanity ? settle(countOrdersByTypeface(sanity, orderOptions, config.orders.typefacesField)) : null
	// Style demand and library coverage ignore the range — they pool the whole order history — so
	// they are cached by site alone. They were re-run in full for every range and every comparison.
	const fontType = config.orders.fontType
	const stylePending = sanity && fontType
		? settle(withCache(cacheKey(['vi-styles', config.siteId]), HISTORY_TTL_MS, () => Promise.all([
			countStyleDemand(sanity, orderOptions, config.orders.typefacesField),
			countLibraryCoverage(sanity, orderOptions, config.orders.typefacesField, fontType),
		])))
		: null
	const licencePending = sanity && config.orders.licenceFields
		? settle(countLicenceTiers(sanity, orderOptions, config.orders.typefacesField, config.orders.licenceFields, config.orders.licenceTierShape))
		: null

	// ONE batch, not N+1 concurrent calls. TDF names five tester events, which meant six concurrent
	// requests for this window — and, once the comparison window was added, twelve against a
	// property whose concurrency ceiling is ten. A 429 on any one of them rejected the whole report.
	const reports = queryable.length > 0
		? await ga4.batchRunReports(queryable.map((q) => itemRequest(range, q.events)))
		: []

	const parts = reports.map(toItemCounts)
	const viewPart = viewCoverage.status === 'none' ? null : parts[0] ?? null
	const testParts = parts.slice(viewCoverage.status === 'none' ? 0 : 1)

	// Completeness is tracked per query, not shared. One object threaded through all N+1 calls meant
	// truncation in any single tester query marked every family's *viewed* count unknown — and both
	// ratio columns null with it, since each requires a usable viewed value.
	const viewIncomplete = Boolean(viewPart && (viewPart.thresholded || viewPart.truncated))
	const testIncomplete = testParts.some((part) => part.thresholded || part.truncated)
	const anyThresholded = parts.some((part) => part.thresholded)
	const anyTruncated = parts.some((part) => part.truncated)
	const anySampled = parts.some((part) => part.sampled)

	const viewed = viewPart ? viewPart.counts : null
	const tested = testCoverage.status === 'none' || testParts.length === 0
		? null
		: testParts.reduce<Map<string, number>>((acc, part) => {
				for (const [name, count] of part.counts) acc.set(name, (acc.get(name) ?? 0) + count)
				return acc
			}, new Map())

	let bought: Map<string, number> | null = null
	let revenue: Map<string, number> | null = null
	/**
	 * Whether the order query actually ran.
	 *
	 * Absent maps meant two different things and were reported as one: a site that genuinely does not
	 * resolve orders to typefaces, and a query that threw. A transient ECONNRESET rendered "Orders do
	 * not resolve to typefaces on this site" and "No order total field is configured for this site" —
	 * two permanent-sounding statements about a network blip. measurementHealth solved this with the
	 * same flag; this file was never given one.
	 */
	let ordersMeasured = false
	// How many orders in this range carried no amount, and how much money could not be attributed to
	// any family. Both were computed by `countOrdersByTypeface` and discarded — so this tab called a
	// revenue column exact while Overview reported the SAME quantity as partial, and the column
	// could sum to less than the range's revenue with nothing on screen to explain the difference.
	let ordersMissingTotal = 0
	let unattributedRevenue: number | null = null
	// Style-level demand and library coverage, both pooled across the whole order history rather
	// than this range — see countStyleDemand for why the range is deliberately ignored.
	let styleDemand: StyleDemandData | null = null
	let libraryCoverage: LibraryCoverageData | null = null
	if (sanity) {
		try {
			const counts = await unwrap(typefacePending!)
			ordersMeasured = true
			if (counts) {
				bought = new Map(Object.entries(counts.byTypeface))
				if (counts.revenueByTypeface) revenue = new Map(Object.entries(counts.revenueByTypeface))
				ordersMissingTotal = counts.ordersMissingTotal
				unattributedRevenue = counts.unattributedRevenue
			}
		} catch (e) {
			console.error('Visitor insights: per-typeface order count failed:', (e as Error).message)
		}
		// Opt-in, and a failure here must not cost the panel its table. Every order already
		// records the styles it licensed; this is the first thing to read them.
		if (stylePending) {
			try {
				const [demand, coverage] = await unwrap(stylePending)
				styleDemand = demand
				libraryCoverage = coverage
			} catch (e) {
				console.error('Visitor insights: style demand query failed:', (e as Error).message)
			}
		}
	}

	// Union of every family seen by any source, so a family that sold but was never viewed
	// (or vice versa) still appears rather than being silently dropped.
	const families = new Set<string>([
		...(viewed?.keys() ?? []),
		...(tested?.keys() ?? []),
		...(bought?.keys() ?? []),
		...(revenue?.keys() ?? []),
	])

	// A family missing from a GA4 result means one of two different things, and they must not
	// render alike. If the result was complete, absence is a real zero. If GA4 withheld low-count
	// rows or the 100-row cap was hit, absence is unknown — and rendering it as `ok(0)` produced
	// "Viewed 0, Bought 2", which reads as a family that sold without ever being seen. That was the
	// one place this codebase broke its own rule that absence is never a measurement.
	const metric = (
		counts: Map<string, number> | null,
		family: string,
		coverage: ReturnType<typeof coverageForAny>,
		incomplete: boolean,
	): MetricValue => {
		// The reason is taken from the coverage rather than hard-coded. `none` covers three
		// different situations — never instrumented, a range before the cutover, and a recorded
		// outage — and rendering an outage as "Not tracked on this site" is both permanent-sounding
		// and untrue.
		if (counts === null) {
			if (coverage.status === 'none' && coverage.reason === 'outage') {
				return unavailable('outage', 'Not recorded for part of this range')
			}
			if (coverage.status === 'none' && coverage.reason === 'before_cutover') {
				return unavailable('before_cutover', coverage.cutover ? `Tracked from ${readableDate(coverage.cutover)}` : undefined)
			}
			return unavailable('not_instrumented')
		}

		const value = counts.get(family)
		if (value === undefined) {
			return incomplete
				? unavailable('suppressed', 'GA4 withheld or truncated this row, so the count is unknown rather than zero')
				: ok(0)
		}

		// Partial coverage is applied, as the journey report already does. Without it, a Quarter
		// range on a site whose view_item cutover was three days ago divided 91 days of orders by
		// 3 days of viewers — and the buy rate clamped the resulting impossibility to a
		// plausible-looking 100%.
		return applyCoverage(value, coverage)
	}

	const rows: TypefaceInterestRow[] = [...families].map((family) => {
		const viewedMetric = metric(viewed, family, viewCoverage, viewIncomplete)
		const testedMetric = metric(tested, family, testCoverage, testIncomplete)
		const boughtMetric = bought !== null
			? ok(bought.get(family) ?? 0)
			: ordersMeasured
				? unavailable('not_applicable', 'Orders do not resolve to typefaces on this site')
				: unavailable('source_error', 'Your orders could not be read for this range')

		// Withheld where it cannot be a proportion.
		//
		// Summing distinct-user counts across several events double-counts anyone who fired more
		// than one of them, so on a site mapping multiple events onto the tester step the ratio is
		// not a rate and must not be printed as one. Clamped rather than shown above 1 in the
		// single-event case too: a value over 100% is evidence the inputs disagree, not a finding.
		const rateIsProportion = testerEventCount === 1
		// Both sides must cover the SAME window. `view_item` and `tester_engaged` have their own
		// cutover dates — on Darden, 1 September and 9 September — so two metrics that are each
		// honestly `partial` can still span different numbers of days, and dividing one by the other
		// produces a rate over neither.
		const sameWindow = coversSameWindow(viewedMetric, testedMetric)
		const rawRate =
			sameWindow &&
			viewedMetric.status !== 'unavailable' &&
			testedMetric.status !== 'unavailable' &&
			viewedMetric.value > 0
				? testedMetric.value / viewedMetric.value
				: null
		const testRate = rateIsProportion && rawRate !== null ? Math.min(1, rawRate) : null

		// The ratio a foundry actually acts on. Orders over distinct viewers — the same shape as the
		// test rate, and the column that sorts the catalogue into "looked at and not selling",
		// which is where a pricing or specimen-page problem shows up.
		//
		// Withheld outright when the view count covers only part of the window. Orders are read from
		// the order book across the WHOLE range, so a part-window denominator divides ninety-one days
		// of sales by three days of viewers. The comment above describes exactly that failure and
		// says applyCoverage fixed it — but this test admitted `partial`, and `Math.min(1, ...)`
		// then clamped the impossibility into a plausible-looking 100%, which the panel indexes and
		// prints as something like "35x catalogue" on the one column the tab tells a reader to act
		// on. Marking the input partial was necessary and was never sufficient.
		const buyRate =
			viewedMetric.status === 'ok' &&
			boughtMetric.status !== 'unavailable' &&
			viewedMetric.value > 0
				? Math.min(1, boughtMetric.value / viewedMetric.value)
				: null

		/*
		 * A family with no entry has no measured revenue, and must not read as $0.00.
		 *
		 * `orders.ts` deliberately writes no entry for a family whose orders all lack a total, saying
		 * so in a comment: that must read as unavailable, not as zero, because it is the same defect
		 * as rendering a withheld view count as zero. `?? 0` undid it — one sale with a missing
		 * amount printed "$0.00" beside "1", with a buy rate computed as normal.
		 */
		const familyRevenue = revenue?.get(family)
		const revenueMetric: MetricValue = revenue === null
			? ordersMeasured
				? unavailable('not_applicable', 'This site\u2019s orders do not record an amount.')
				: unavailable('source_error', 'Your orders could not be read for this range')
			: familyRevenue === undefined
				? unavailable('not_instrumented', 'No order for this family carried a total')
				// Partial when the order book itself is partial. The same money is reported as partial
				// on Overview; returning `ok` here made one quantity two different claims depending on
				// which tab you were looking at, and the blurb above the column called it exact.
				: ordersMissingTotal > 0
					? partial(
						familyRevenue,
						'',
						`Covers only the orders that carry an amount; ${ordersMissingTotal} in this range do not.`,
					)
					: ok(familyRevenue)

		return {
			typeface: family,
			viewed: viewedMetric,
			tested: testedMetric,
			bought: boughtMetric,
			revenue: revenueMetric,
			testRate,
			buyRate,
		}
	})

	// Most-viewed first, with unavailable views sorting last rather than as zero.
	rows.sort((a, b) => {
		const av = a.viewed.status === 'unavailable' ? -1 : a.viewed.value
		const bv = b.viewed.status === 'unavailable' ? -1 : b.viewed.value
		return bv - av
	})

	if (anySampled) {
		input.notices?.push('Google Analytics answered the typeface breakdown from a sample, so these counts are estimates.')
	}

	// The licence mix. Exact, Sanity-only, and unaffected by whatever GA4 is doing — which makes it
	// the most trustworthy thing on this panel and the answer to the live pricing question: which
	// tier sells, at what term.
	let licences: LicenceTier[] | null = null
	if (licencePending) {
		try {
			licences = await unwrap(licencePending)
		} catch (e) {
			console.error('Visitor insights: licence tier count failed:', (e as Error).message)
		}
	}

	return {
		licences: licences ?? [],
		rows,
		interpretationNote: INTERPRETATION_NOTE,
		rowsWithheld: anyThresholded,
		rowsTruncated: anyTruncated,
		revenueIsApportioned: revenue !== null,
		// Money from orders that resolve to no family in this catalogue. Without it the column sums
		// to less than the range's revenue and nothing on screen says why — which `orders.ts` states
		// as the reason it computes the figure at all.
		unattributedRevenue,
		ordersMissingTotal,
		styleDemand,
		libraryCoverage,
		currency: config.orders.currency ?? null,
	}
}

export type { TypefaceInterestData, TypefaceInterestRow } from '../../reportData'
