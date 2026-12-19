/**
 * Order figures from Sanity — the only source in this tool that is not lossy.
 *
 * Orders on these sites carry customer names, emails and postal addresses. Joining that to
 * behavioural analytics would turn aggregate statistics into personal-data processing and put the
 * GA4 property at risk under Google's terms, so no query in this file may project a PII field.
 *
 * That rule is enforced by REVIEW AND BY CONFIG VALIDATION, not by this module's structure. An
 * earlier version of this header claimed "every GROQ query here names the exact fields it returns"
 * — which stopped being true once `statusField`, `totalField` and `typefacesField` became
 * caller-supplied strings interpolated into the projection, joining `excludeFilter`, which has been
 * interpolated into the filter since the beginning. Four of the field slots are named by config and
 * only `_createdAt` is hard-coded. `validateSiteConfig` now refuses anything that is not a plain
 * dotted field path and rejects a short list of obvious PII names, which catches the realistic
 * mistake — a typo or a paste pointing a field at an email. It is not a sandbox, and the config
 * author is the site's own code author, at the same trust level.
 *
 * The reason this matters more than it looks: a leak here would be SILENT. PII read through
 * `statusField` becomes `(no status)` and PII read through `totalField` becomes null, so it reaches
 * the server process and its logs and never appears in a panel.
 *
 * Revenue used to be excluded on the grounds that this package reports behaviour and the sales
 * portal reports sales. That was the wrong line to draw. An order total is not a customer field,
 * and without it a $30 web licence and a $400 multi-seat desktop licence are the same integer —
 * so nothing in the tool could be ranked by what it is worth: not a channel, not a family, not a
 * funnel step. The PII rule is unchanged; only the value crosses over, and only when a site names
 * the field it lives in.
 *
 * These figures also matter disproportionately because they survive what GA4 does not. Consent
 * refusal, ad-blocking, a misconfigured data filter and the 24 August collapse all leave the order
 * documents untouched. When GA4 was reporting a fifth of reality, this was still complete.
 */

import { formatInTimeZone, zonedDayEndUtc, zonedDayStartUtc } from '../core/ranges'
import type { LicenceTierShape } from '../core/siteConfig'

/** Fields safe to read from an order. Nothing here identifies a person. */
const SAFE_ORDER_FIELDS = ['_createdAt']

/** Default field holding an order's status, overridable per site. */
const DEFAULT_STATUS_FIELD = 'orderStatus'

/** Status recorded for an order whose status field is empty or missing. */
export const UNKNOWN_STATUS = '(no status)'

/** How a site describes its orders. Mirrors the fields of OrdersConfig this module needs. */
export interface OrderQueryOptions {
	documentType: string
	/** Inclusive ISO date, in `timezone`. */
	start: string
	/** Inclusive ISO date, in `timezone`. */
	end: string
	/** IANA timezone the dates are expressed in — the GA4 property's, so all sources agree. */
	timezone: string
	excludeFilter?: string
	statusField?: string
	countedStatuses?: readonly string[]
	totalField?: string
	totalInMinorUnits?: boolean
	/**
	 * Path, inside one order line, to the typeface reference. Defaults to `typeface`, the shape every
	 * current site uses (`typefaces[] = { typeface: ref, fonts[], licence tiers }`). Null when the
	 * order field is itself an array of references.
	 */
	typefaceRefPath?: string | null
	/** Field holding tax included in `totalField`, netted out of revenue when named. */
	taxField?: string
	/** Field holding the amount refunded on the order, netted out of revenue when named. */
	refundedField?: string
	/** Field holding the order's ISO 4217 currency code, so orders in another currency are not summed. */
	currencyField?: string
	/** The currency revenue is reported in; orders whose `currencyField` differs are kept out of revenue. */
	currency?: string
}

/**
 * Build the query options for a site and a resolved range.
 *
 * A single place where config meets range, so the three call sites cannot drift on which fields
 * they pass — the status allow-list and the total field were both easy to forget one call at a
 * time, and forgetting them degrades silently rather than failing.
 *
 * @param orders - the site's orders config
 * @param range - the resolved range, carrying its own timezone
 */
export function orderQueryOptions(
	orders: {
		documentType: string
		excludeFilter?: string
		statusField?: string
		countedStatuses?: readonly string[]
		totalField?: string
		totalInMinorUnits?: boolean
		typefaceRefPath?: string | null
		taxField?: string
		refundedField?: string
		currencyField?: string
		currency?: string
	},
	range: { start: string; end: string; timezone: string },
): OrderQueryOptions {
	return {
		documentType: orders.documentType,
		start: range.start,
		end: range.end,
		timezone: range.timezone,
		excludeFilter: orders.excludeFilter,
		statusField: orders.statusField,
		countedStatuses: orders.countedStatuses,
		totalField: orders.totalField,
		totalInMinorUnits: orders.totalInMinorUnits,
		typefaceRefPath: orders.typefaceRefPath,
		taxField: orders.taxField,
		refundedField: orders.refundedField,
		currencyField: orders.currencyField,
		currency: orders.currency,
	}
}

/** Default path, inside an order line, to its typeface reference. */
export const DEFAULT_TYPEFACE_REF_PATH = 'typeface'

/**
 * GROQ projection resolving each order line to its typeface's title.
 *
 * Every site's order line is an OBJECT — `{ typeface: ref, fonts[], licenseDesktop, … }` — and the
 * old projection dereferenced the line itself (`typefaces[]->`), which on an object yields null.
 * Every family therefore read zero purchases and zero revenue on every site, silently. The line's
 * reference is now followed through `typefaceRefPath`; null keeps the bare reference-array shape.
 *
 * @param typefacesField - the order field holding the lines
 * @param refPath - path inside a line to the typeface reference, or null for a reference array
 */
export function typefaceTitleProjection(typefacesField: string, refPath: string | null | undefined): string {
	const path = refPath === undefined ? DEFAULT_TYPEFACE_REF_PATH : refPath
	if (path === null || path === '') return `${typefacesField}[]->{ title }`
	return `${typefacesField}[]{ "title": ${path}->title }`
}

/** Daily order figures across a range. */
export interface OrderCounts {
	/** Counted orders per calendar date, in the property timezone. */
	byDate: Record<string, number>
	/** Counted orders in the range. */
	total: number
	/**
	 * Revenue across counted orders, or null when the site names no total field.
	 * Null and zero are different answers and must not be rendered alike.
	 */
	revenue: number | null
	/** Revenue per calendar date, or null when the site names no total field. */
	revenueByDate: Record<string, number> | null
	/**
	 * How many orders carried each status, before any status filtering.
	 *
	 * Always reported, even when nothing is filtered on it: an operator cannot configure
	 * `countedStatuses` without first seeing what vocabulary their own orders use, and this is the
	 * only place that vocabulary is visible.
	 */
	byStatus: Record<string, number>
	/** Orders dropped by `countedStatuses`. Zero when no allow-list is configured. */
	excludedByStatus: number
	/**
	 * Counted orders that carried no usable total, so revenue covers fewer orders than `total`.
	 * Always zero when no total field is configured.
	 */
	ordersMissingTotal: number
	/** Counted orders kept out of revenue because their currency differs from the reported one. */
	ordersOtherCurrency: number
}

/**
 * How a site names its licence tiers on an order.
 *
 * Darden carries four independent tier objects per typeface — desktop, web, app and fluid — each
 * `{ value, label, yearsValue, yearsLabel }`, so an order records both the TIER bought and the
 * TERM it was bought for. None of it is a customer field, and none of it was read: the tool
 * reported a purchase as one undifferentiated event, which made the live pricing and packaging
 * question — which tier sells, at which term — unanswerable from a source that already knew.
 */
export interface LicenceFieldMap {
	/** Field name on the order's typeface entry to the human label for that licence type. */
	[fieldName: string]: string
}

/** Darden's licence tier sub-fields, the default shape. */
export const DEFAULT_LICENCE_TIER_SHAPE: LicenceTierShape = { value: 'value', label: 'label', termValue: 'yearsValue', termLabel: 'yearsLabel' }

/** One licence tier, as an order records it. */
export interface LicenceTier {
	/** Licence type, e.g. `desktop`. */
	type: string
	/** Tier label as shown at checkout, e.g. "1–5 users". Falls back to the numeric value. */
	tier: string
	/**
	 * The tier's own position on the price ladder, from the order document.
	 *
	 * Tier is ORDINAL — "1–5 users" then "6–15" then "26–50" — and the one shape a foundry reads off
	 * a ladder is whether the money sits at the bottom rung or the top. This integer was read here
	 * to build a fallback label and then discarded, so the panel had nothing to order by and sorted
	 * on value instead, which put "26–50 users" above "1–5" whenever it sold better.
	 */
	tierValue: number
	/** Term label, e.g. "1 year" or "Perpetual". */
	term: string
	/** Orders containing this tier at this term. */
	orders: number
	/** Revenue apportioned to it, or null when no total field is configured. */
	revenue: number | null
}

/** Orders and revenue attributable to a typeface. */
export interface TypefaceOrderCounts {
	/**
	 * Typeface title to the number of distinct ORDERS containing it.
	 *
	 * Distinct orders, not line references: a three-family order used to add 3 here while adding 1
	 * to the range total, so summing this map and comparing it against the order count did not
	 * reconcile and nothing explained why.
	 */
	byTypeface: Record<string, number>
	/**
	 * Revenue attributed to each typeface, or null when no total field is configured.
	 *
	 * An order's total is split evenly across the distinct families on it. The order documents do
	 * not carry per-family line values, so this is an apportionment rather than a measurement —
	 * attributing the full total to each family instead would triple-count a three-family order.
	 * Reported as approximate upstream for that reason.
	 */
	revenueByTypeface: Record<string, number> | null
	/** Distinct orders that resolved to at least one typeface. */
	orders: number
	/** Counted orders carrying no usable total, so their families have no revenue attributed. */
	ordersMissingTotal: number
	/**
	 * Revenue on orders whose typefaces did not resolve, so it belongs to no family.
	 * Null when no total field is configured. Reported so the column can be reconciled against
	 * the range's total rather than quietly summing to less than it.
	 */
	unattributedRevenue: number | null
}

/** What this module needs from a Sanity client — kept minimal so it is trivial to stub in tests. */
export interface SanityQueryClient {
	fetch<T>(query: string, params?: Record<string, unknown>): Promise<T>
}

/**
 * Build a GROQ filter for orders in a date range.
 *
 * `excludeFilter` lets a site drop non-typeface orders, e.g. merch-only orders on Darden, which
 * would otherwise inflate a family's apparent purchase count.
 *
 * `dated` is true for every figure that belongs to the range picker. The style-demand readers pass
 * false: they answer a question about the catalogue rather than about a month, and they bind no
 * `$start`/`$end` — a query referencing an unbound parameter is rejected by Sanity outright, so this
 * flag is not a nicety.
 */
function orderFilter(documentType: string, excludeFilter?: string, dated = true): string {
	const clauses = [
		`_type == $documentType`,
		/*
		 * Published only.
		 *
		 * @sanity/client v6 defaults to the `raw` perspective for a token-authenticated request, and
		 * the sites pass a token — so an order that anyone has opened and edited in the Studio comes
		 * back twice, as `orderId` and as `drafts.orderId`. That double-counts it in the order total,
		 * in the revenue, and in its day's stem: a 14% error at seven orders a quarter, in the one
		 * figure this tool calls exact and calibrates the whole capture model against.
		 *
		 * Darden currently has no draft orders, so this is latent rather than live — which is exactly
		 * the kind of thing that stays latent until the day someone opens an order to check it.
		 * Filtering here rather than relying on a perspective the consumer configures, because the
		 * consumer is a site that has no reason to know this report depends on it.
		 */
		`!(_id in path("drafts.**"))`,
	]
	if (dated) clauses.push(`_createdAt >= $start`, `_createdAt < $end`)
	if (excludeFilter) clauses.push(`(${excludeFilter})`)
	return clauses.join(' && ')
}

/**
 * Bind the query parameters shared by every order query.
 *
 * The bounds are the UTC instants at which the range's first and last calendar days begin and end
 * *in the property's timezone*, so this query covers the same window GA4 was asked for. The end is
 * exclusive, which is why the filter uses `<` rather than `<=`.
 */
function orderParams(options: OrderQueryOptions): Record<string, unknown> {
	return {
		documentType: options.documentType,
		start: zonedDayStartUtc(options.start, options.timezone),
		end: zonedDayEndUtc(options.end, options.timezone),
	}
}

/** Project the safe fields plus whichever optional ones this site names. */
function projection(options: OrderQueryOptions, extra: string[] = []): string {
	const fields = [...SAFE_ORDER_FIELDS, ...extra]
	fields.push(`"status": ${options.statusField ?? DEFAULT_STATUS_FIELD}`)
	if (options.totalField) fields.push(`"orderTotal": ${options.totalField}`)
	if (options.totalField && options.taxField) fields.push(`"orderTax": ${options.taxField}`)
	if (options.totalField && options.refundedField) fields.push(`"orderRefunded": ${options.refundedField}`)
	if (options.totalField && options.currencyField) fields.push(`"orderCurrency": ${options.currencyField}`)
	return `{ ${fields.join(', ')} }`
}

/** One order as the safe projection returns it. */
interface SafeOrder {
	_createdAt: string
	status?: string | null
	orderTotal?: number | null
	orderTax?: number | null
	orderRefunded?: number | null
	orderCurrency?: string | null
}

/** Marker for an order whose currency differs from the one revenue is reported in. */
const OTHER_CURRENCY = Symbol('other-currency')

/**
 * The revenue an order contributes, in major units, after netting tax and refunds.
 *
 * Tax is collected for a government, and a refunded amount was never kept, so a gross total
 * overstates what a family earned. Both are netted only when the site names their fields; a blank
 * tax or refund reads as zero, because "no refund recorded" is the normal case. Orders in another
 * currency are kept out entirely rather than summed as if a yen were a dollar.
 *
 * @returns the net value, null when the order has no usable total, or OTHER_CURRENCY
 */
function orderValue(order: SafeOrder, options: OrderQueryOptions): number | null | typeof OTHER_CURRENCY {
	if (options.currencyField && options.currency) {
		const code = typeof order.orderCurrency === 'string' ? order.orderCurrency.trim().toUpperCase() : ''
		if (code !== '' && code !== options.currency.toUpperCase()) return OTHER_CURRENCY
	}
	const gross = money(order.orderTotal, options.totalInMinorUnits)
	if (gross === null) return null
	const tax = options.taxField ? money(order.orderTax, options.totalInMinorUnits) ?? 0 : 0
	const refunded = options.refundedField ? money(order.orderRefunded, options.totalInMinorUnits) ?? 0 : 0
	return gross - tax - refunded
}

/** Normalise a status value into the key used for the breakdown. */
function statusKey(raw: string | null | undefined): string {
	const trimmed = typeof raw === 'string' ? raw.trim() : ''
	return trimmed === '' ? UNKNOWN_STATUS : trimmed
}

/**
 * Whether an order counts as a real sale under this site's allow-list.
 *
 * Case-insensitive, because a status vocabulary written by hand in a Studio rarely stays
 * consistent about capitalisation and a near-miss would silently drop a genuine order.
 */
function isCounted(status: string, countedStatuses?: readonly string[]): boolean {
	if (!countedStatuses || countedStatuses.length === 0) return true
	const normalised = status.toLowerCase()
	return countedStatuses.some((allowed) => allowed.toLowerCase() === normalised)
}

/**
 * A finite number in major units, or null.
 *
 * Guards against a total field holding a string or null in Sanity, and converts minor units where
 * the site stores them that way — reading cents as dollars would report every revenue figure a
 * hundred times too large.
 */
function money(value: unknown, minorUnits?: boolean): number | null {
	if (typeof value !== 'number' || !Number.isFinite(value)) return null
	return minorUnits ? value / 100 : value
}

/**
 * The calendar date an instant falls on, in a given IANA timezone, or null when it has none.
 *
 * Delegates to `formatInTimeZone`, which is the routine the range bounds already use. Two separate
 * Intl calls doing the same job — one with `format()`, one reassembling `formatToParts()` — had to
 * agree exactly for an order to land inside the window that selected it, and nothing made them.
 *
 * Null, not a fallback string, for input that is not a date. It used to return `iso.slice(0, 10)`,
 * so a malformed timestamp became an eight-character key in the by-date map and was drawn on the
 * chart as a day — the one thing a bucket key must never be able to invent.
 *
 * @param iso - an ISO 8601 instant
 * @param timezone - IANA zone name
 */
export function zonedDay(iso: unknown, timezone: string): string | null {
	if (typeof iso !== 'string') return null
	const parsed = new Date(iso)
	if (Number.isNaN(parsed.getTime())) return null
	try {
		return formatInTimeZone(parsed, timezone)
	} catch {
		// An unrecognised zone misplaces a day rather than losing the order entirely.
		return parsed.toISOString().slice(0, 10)
	}
}

/**
 * Count orders and revenue per day across a range.
 *
 * @param client - a Sanity client
 * @param options - the site's order description and the resolved range
 */
export async function countOrders(
	client: SanityQueryClient,
	options: OrderQueryOptions,
): Promise<OrderCounts> {
	const query = `*[${orderFilter(options.documentType, options.excludeFilter)}]${projection(options)}`
	const orders = await client.fetch<SafeOrder[]>(query, orderParams(options))

	const byDate: Record<string, number> = {}
	const revenueByDate: Record<string, number> = {}
	const byStatus: Record<string, number> = {}
	let total = 0
	let revenue = 0
	let excludedByStatus = 0
	let missingTotal = 0
	let otherCurrency = 0

	for (const order of orders) {
		const status = statusKey(order.status)
		byStatus[status] = (byStatus[status] ?? 0) + 1

		if (!isCounted(status, options.countedStatuses)) {
			excludedByStatus += 1
			continue
		}

		/*
		 * Bucketed in the PROPERTY's timezone, like every other row on the chart.
		 *
		 * This took the UTC date off the timestamp, and the old comment dismissed it as affecting
		 * "only which day inside the range an order lands on" — which is the one thing the timeline
		 * exists to show. Its whole cross-source question is whether a campaign send moved revenue,
		 * and a marker and an order stem one day apart is the entire answer. For a US-Pacific
		 * property every order placed after 5pm local was drawn on the following day.
		 */
		const date = zonedDay(order._createdAt, options.timezone)
		// An order whose timestamp cannot be read still counts toward the totals — it exists — but it
		// cannot be placed on a day, and inventing one would draw it on the chart as fact.
		if (date !== null) byDate[date] = (byDate[date] ?? 0) + 1
		total += 1

		const value = orderValue(order, options)
		if (value === OTHER_CURRENCY) {
			otherCurrency += 1
		} else if (value !== null) {
			revenue += value
			if (date !== null) revenueByDate[date] = (revenueByDate[date] ?? 0) + value
		} else if (options.totalField) {
			// A counted order carrying no usable total. Darden's amountCharged is blank where
			// nothing was captured or the order predates the field, so revenue can silently cover
			// fewer orders than it appears to. Counted rather than ignored, so the panel can say so.
			missingTotal += 1
		}
	}

	return {
		byDate,
		total,
		revenue: options.totalField ? revenue : null,
		revenueByDate: options.totalField ? revenueByDate : null,
		byStatus,
		excludedByStatus,
		ordersMissingTotal: missingTotal,
		ordersOtherCurrency: otherCurrency,
	}
}

/**
 * Count orders and revenue per typeface across a range.
 *
 * Returns null when the site has no usable typeface field on orders, rather than guessing — an
 * absent join is reported as unavailable upstream, not as zero purchases.
 *
 * @param typefacesField - the order field holding typeface references, or null when absent
 */
/**
 * Weight names, normalised.
 *
 * The library spells the same weight two ways — `SemiBold` and `Semibold`, `ExtraLight` and
 * `Extralight` — which on Darden's order history splits one weight into two rows of 852 and 368,
 * and 99 and 162. Any ranking built on the raw field is wrong before it starts, and the error is
 * invisible: both spellings look like real weights.
 *
 * Case and spacing only. Nothing here maps one weight onto another — "Book" and "Regular" stay
 * distinct, because a foundry means different things by them.
 *
 * @param name - the weightName as the font document spells it
 */
/** The library measured against the order book. */
export interface LibraryCoverage {
	/** Styles the library holds. */
	styles: number
	/** Styles licensed at least once, ever. */
	everLicensed: number
	/**
	 * Families that have sold NOTHING.
	 *
	 * Reported apart from the gaps because they are not evidence about demand — a family nobody has
	 * bought a single style from is far more likely to be unreleased than unwanted, and folding it
	 * into one "never licensed" number makes a new release read as dead stock.
	 */
	unreleased: Array<{ family: string; styles: number }>
	/** Styles never licensed, in families that do sell. The real question. */
	gaps: Array<{ family: string; styles: number }>
}

/** What the order book says about the catalogue's styles, pooled across the whole history. */
export interface StyleDemand {
	/** Every weight licensed, busiest first. */
	weights: Array<{ weight: string; licences: number; families: number }>
	/** Style licences per family, so one family carrying the catalogue is visible. */
	familyLicences: Record<string, number>
	/** Orders counted. One order can license many styles, so this is not the licence total. */
	orders: number
	/** Orders that licensed exactly one style — the pick-one buyer. */
	singleStyleOrders: number
	/** Total style licences. */
	licences: number
}

export function normaliseWeight(name: string): string {
	const key = name.replace(/[\s_-]+/g, '').toLowerCase()
	const canonical: Record<string, string> = {
		extralight: 'ExtraLight', ultralight: 'UltraLight', semibold: 'SemiBold',
		demibold: 'DemiBold', extrabold: 'ExtraBold', ultrabold: 'UltraBold',
		semilight: 'SemiLight', extrablack: 'ExtraBlack',
	}
	if (canonical[key]) return canonical[key] as string
	return name.trim()
}

/**
 * Which STYLES a foundry's orders actually licensed, and what the library holds against them.
 *
 * Every order records the individual fonts it licensed — `typefaces[].fonts[]` references the font
 * documents — and nothing has ever read them. Orders were aggregated to the family and the styles
 * discarded, so the one question a foundry asks about its own drawing work ("which weights do
 * people actually buy") had no answer in a tool built on its order book.
 *
 * Asked at the LIBRARY grain, not the family grain. Per family per style the counts are single
 * digits and this package would rightly refuse them; pooled across the catalogue and across the
 * whole order history they run to thousands, because a style licence is not an order — one order
 * can license a hundred of them.
 *
 * @param client - a Sanity client
 * @param options - the order query options; the RANGE IS IGNORED, see below
 * @param typefacesField - the field holding the order's typeface lines
 */
export async function countStyleDemand(
	client: SanityQueryClient,
	options: OrderQueryOptions,
	typefacesField: string | null,
): Promise<StyleDemand | null> {
	if (!typefacesField) return null

	// DELIBERATELY UNBOUNDED BY DATE, which is the opposite of every other query in this file.
	//
	// The question is what the catalogue's drawing work is worth, and that does not belong to a
	// month. At seven orders a month a ranged style query returns single digits per weight and says
	// nothing; over the whole book it is thousands. The panel says so where it draws this, because a
	// figure that ignores the range picker above it has to admit that plainly.
	const query = `*[${orderFilter(options.documentType, options.excludeFilter, false)}]{
		"status": ${options.statusField ?? DEFAULT_STATUS_FIELD},
		"styles": ${typefacesField}[].fonts[]->{ weightName, style, "family": typefaceName }
	}`

	const orders = await client.fetch<Array<{
		status?: string | null
		styles?: Array<{ weightName?: string | null; style?: string | null; family?: string | null } | null> | null
	}>>(query, { documentType: options.documentType })

	const byWeight = new Map<string, { licences: number; families: Set<string> }>()
	const byFamily = new Map<string, number>()
	let counted = 0
	let singleStyle = 0
	let licences = 0

	for (const order of orders) {
		if (!isCounted(statusKey(order.status), options.countedStatuses)) continue
		counted += 1

		const styles = (order.styles ?? []).filter((s): s is NonNullable<typeof s> => Boolean(s))
		if (styles.length === 1) singleStyle += 1
		licences += styles.length

		for (const font of styles) {
			const family = font.family?.trim() || '(no family)'
			byFamily.set(family, (byFamily.get(family) ?? 0) + 1)
			const weight = normaliseWeight(font.weightName?.trim() || '(unnamed)')
			const entry = byWeight.get(weight) ?? { licences: 0, families: new Set<string>() }
			entry.licences += 1
			entry.families.add(family)
			byWeight.set(weight, entry)
		}
	}

	return {
		weights: [...byWeight]
			.map(([weight, e]) => ({ weight, licences: e.licences, families: e.families.size }))
			.sort((a, b) => b.licences - a.licences),
		familyLicences: Object.fromEntries(byFamily),
		orders: counted,
		singleStyleOrders: singleStyle,
		licences,
	}
}

/**
 * The library against the order book: what is drawn, and what has ever been licensed.
 *
 * The obvious reading of "styles never licensed" is dead stock, and on a real catalogue that reading
 * is usually wrong. Darden's library has 453 styles and 94 have never sold — but 82 of those are one
 * family that has sold NOTHING AT ALL, which means it is unreleased rather than unwanted. Reported
 * as one number, "21% of your library has never sold" is true and badly misleading.
 *
 * So a family with no sales at all is not evidence about style demand and is reported separately.
 * What is left — twelve styles, on Darden — is the real question: a style drawn, released, sitting
 * beside siblings that sell, and never once licensed.
 *
 * @param client - a Sanity client
 * @param options - order query options; the range is ignored, as in countStyleDemand
 * @param typefacesField - the field holding the order's typeface lines
 * @param fontType - the document type describing one style
 */
export async function countLibraryCoverage(
	client: SanityQueryClient,
	options: OrderQueryOptions,
	typefacesField: string | null,
	fontType: string,
): Promise<LibraryCoverage | null> {
	if (!typefacesField) return null

	const [library, orders] = await Promise.all([
		client.fetch<Array<{ _id: string; family?: string | null }>>(
			`*[_type == $fontType && !(_id in path("drafts.**"))]{ _id, "family": typefaceName }`,
			{ fontType },
		),
		client.fetch<Array<{ status?: string | null; ids?: Array<string | null> | null }>>(
			`*[${orderFilter(options.documentType, options.excludeFilter, false)}]{
				"status": ${options.statusField ?? DEFAULT_STATUS_FIELD},
				"ids": ${typefacesField}[].fonts[]._ref
			}`,
			{ documentType: options.documentType },
		),
	])

	if (library.length === 0) return null

	const licensed = new Set<string>()
	for (const order of orders) {
		if (!isCounted(statusKey(order.status), options.countedStatuses)) continue
		for (const id of order.ids ?? []) if (id) licensed.add(id)
	}

	// Per family: how many styles exist, and how many of them have ever been licensed.
	const families = new Map<string, { styles: number; sold: number }>()
	for (const font of library) {
		const family = font.family?.trim() || '(no family)'
		const entry = families.get(family) ?? { styles: 0, sold: 0 }
		entry.styles += 1
		if (licensed.has(font._id)) entry.sold += 1
		families.set(family, entry)
	}

	const unreleased: Array<{ family: string; styles: number }> = []
	const gaps: Array<{ family: string; styles: number }> = []
	for (const [family, entry] of families) {
		if (entry.sold === 0) unreleased.push({ family, styles: entry.styles })
		else if (entry.styles > entry.sold) gaps.push({ family, styles: entry.styles - entry.sold })
	}

	return {
		styles: library.length,
		everLicensed: library.filter((f) => licensed.has(f._id)).length,
		unreleased: unreleased.sort((a, b) => b.styles - a.styles),
		gaps: gaps.sort((a, b) => b.styles - a.styles),
	}
}

export async function countOrdersByTypeface(
	client: SanityQueryClient,
	options: OrderQueryOptions,
	typefacesField: string | null,
): Promise<TypefaceOrderCounts | null> {
	if (!typefacesField) return null

	// Dereferences only the typeface title — never the order's customer fields.
	const query = `*[${orderFilter(options.documentType, options.excludeFilter)}]${projection(options, [
		`"typefaces": ${typefaceTitleProjection(typefacesField, options.typefaceRefPath)}`,
	])}`

	const orders = await client.fetch<Array<SafeOrder & { typefaces?: Array<{ title?: string } | null> | null }>>(
		query,
		orderParams(options),
	)

	const byTypeface: Record<string, number> = {}
	const revenueByTypeface: Record<string, number> = {}
	let counted = 0
	let ordersMissingTotal = 0
	let unattributedRevenue = 0

	for (const order of orders) {
		if (!isCounted(statusKey(order.status), options.countedStatuses)) continue

		// Deduped per order. A family referenced twice on one order — two licence tiers, say — is
		// one order for that family, not two.
		const families = new Set<string>()
		for (const typeface of order.typefaces ?? []) {
			const title = typeface?.title
			if (title) families.add(title)
		}
		const netted = orderValue(order, options)
		const value = netted === OTHER_CURRENCY ? null : netted

		if (families.size === 0) {
			// An order whose typefaces do not resolve. Its whole total is real revenue that no
			// family can carry, so it is counted rather than silently dropped — otherwise the
			// revenue column sums to less than the range's revenue with nothing to explain it.
			if (value !== null) unattributedRevenue += value
			continue
		}

		counted += 1
		const share = value !== null ? value / families.size : null
		if (share === null && options.totalField) ordersMissingTotal += 1

		for (const family of families) {
			byTypeface[family] = (byTypeface[family] ?? 0) + 1
			// Only families on an order that HAS a total get a revenue entry. A family whose orders
			// all lack a total must read as unavailable, not as $0.00 — that is the same defect as
			// rendering a withheld view count as zero, in the column beside it.
			if (share !== null) revenueByTypeface[family] = (revenueByTypeface[family] ?? 0) + share
		}
	}

	return {
		byTypeface,
		revenueByTypeface: options.totalField ? revenueByTypeface : null,
		orders: counted,
		ordersMissingTotal,
		unattributedRevenue: options.totalField ? unattributedRevenue : null,
	}
}


/**
 * Count orders and revenue by licence type, tier and term.
 *
 * The pricing question a foundry actually has — which tier sells, at what term — answered entirely
 * from documents it already owns. No GA4 involvement, so this figure is exact and survives
 * whatever GA4 is doing.
 *
 * An order's total is apportioned evenly across the licence rows it produces, for the same reason
 * and with the same caveat as the per-family revenue: the documents carry no per-licence line
 * value, so attributing the full total to each row would multiply a multi-licence order.
 *
 * @param licenceFields - order-entry field names to the licence type they represent
 */
export async function countLicenceTiers(
	client: SanityQueryClient,
	options: OrderQueryOptions,
	typefacesField: string | null,
	licenceFields: LicenceFieldMap,
	tierShape: Partial<LicenceTierShape> = {},
): Promise<LicenceTier[] | null> {
	const fieldNames = Object.keys(licenceFields)
	if (!typefacesField || fieldNames.length === 0) return null
	// Projected under fixed aliases, so the counting below reads one shape whatever a site calls them.
	const shape: LicenceTierShape = { ...DEFAULT_LICENCE_TIER_SHAPE, ...tierShape }

	// Projects only the tier objects. No customer field is named, and the tier object itself holds
	// nothing but a number, two labels and a term.
	const tierProjection = fieldNames
		.map((name) => `${name}{ "value": ${shape.value}, "label": ${shape.label}, "yearsValue": ${shape.termValue}, "yearsLabel": ${shape.termLabel} }`)
		.join(', ')
	const query = `*[${orderFilter(options.documentType, options.excludeFilter)}]${projection(options, [
		`"licences": ${typefacesField}[]{ ${tierProjection} }`,
	])}`

	const orders = await client.fetch<Array<SafeOrder & {
		licences?: Array<Record<string, { value?: number; label?: string; yearsValue?: number; yearsLabel?: string } | null> | null> | null
	}>>(query, orderParams(options))

	// Keyed by type + tier + term, so the same tier at a one-year and a perpetual term are
	// separate rows — which is the comparison that decides pricing.
	const rows = new Map<string, LicenceTier>()

	for (const order of orders) {
		if (!isCounted(statusKey(order.status), options.countedStatuses)) continue

		// Collected before apportioning, so the order's total divides across the rows it actually
		// produced rather than across the licence fields it might have had.
		const keys: Array<{ key: string; type: string; tier: string; term: string; tierValue: number }> = []

		for (const entry of order.licences ?? []) {
			for (const field of fieldNames) {
				const tier = entry?.[field]
				// value 0 is Darden's initialValue and means "this licence type was not bought".
				if (!tier || !tier.value) continue

				const type = licenceFields[field] as string
				const tierLabel = tier.label?.trim() || `Tier ${tier.value}`
				const term = tier.yearsLabel?.trim() || (tier.yearsValue ? `${tier.yearsValue} year` : 'unspecified')
				keys.push({ key: `${type}\u0000${tierLabel}\u0000${term}`, type, tier: tierLabel, term, tierValue: Number(tier.value) })
			}
		}

		if (keys.length === 0) continue

		const netted = orderValue(order, options)
		const value = netted === OTHER_CURRENCY ? null : netted
		const share = value !== null ? value / keys.length : null

		// Deduped per order: the same tier on two typefaces of one order is one order for that row.
		const seen = new Set<string>()
		for (const { key, type, tier, term, tierValue } of keys) {
			const existing = rows.get(key) ?? { type, tier, term, tierValue, orders: 0, revenue: options.totalField ? 0 : null }
			if (!seen.has(key)) {
				existing.orders += 1
				seen.add(key)
			}
			if (share !== null && existing.revenue !== null) existing.revenue += share
			rows.set(key, existing)
		}
	}

	// Structural order, not a ranking. Sorting by value shredded the ladder — tier is ordinal, and
	// the panel facets on type and reads the rungs in order, so the shape it draws has to arrive in
	// that shape. Ranking is the panel's business, and it ranks by ORDERS: a row's revenue is its
	// share of orders split evenly across the licences on them, which is not its price.
	return [...rows.values()].sort((a, b) =>
		a.type.localeCompare(b.type) || a.tierValue - b.tierValue || a.term.localeCompare(b.term),
	)
}
