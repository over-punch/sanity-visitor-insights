/** Shared contract types for the Studio plugin and the API-route handler it calls. */

// ---------------------------------------------------------------------------
// Metric values
// ---------------------------------------------------------------------------

/**
 * Why a metric has no usable number. Kept distinct rather than collapsed into one flag, because
 * the UI must say different things: "this site never tracked it" is permanent, "not yet at this
 * date" resolves as time passes, and "GA4 withheld it" means the number exists but is hidden.
 */
export type UnavailableReason =
	/** The event has never been instrumented on this site. Permanent for historical ranges. */
	| 'not_instrumented'
	/** Instrumented, but the requested range predates the cutover date. */
	| 'before_cutover'
	/** GA4 suppressed the row for privacy thresholding. A real number exists; we may not see it. */
	| 'suppressed'
	/** The event exists in the code but stopped reaching GA4 for this period. Not a real zero. */
	| 'outage'
	/** The upstream source errored or timed out. Retryable, unlike the others. */
	| 'source_error'
	/** The metric is not defined for this site at all (e.g. a flow that does not exist there). */
	| 'not_applicable'
	/**
	 * The site's API route is older than this figure — the data exists, this deployment cannot
	 * return it. Distinct from `not_applicable`, which says the figure never applies here.
	 */
	| 'route_outdated'

/**
 * A metric that may legitimately have no value.
 *
 * The whole point of this union is that there is no way to read a number without first handling
 * the absent case — a missing metric can never silently coerce to 0 and be charted as a real
 * trough. `partial` carries a number that is only valid for part of the requested range.
 */
export type MetricValue =
	| { status: 'ok'; value: number }
	| { status: 'partial'; value: number; coveredFrom: string; note: string }
	/**
	 * A figure inferred rather than counted — a GA4 count grossed up by its measured capture rate.
	 *
	 * Carries an interval, not just a point, because the capture rate is itself estimated from
	 * several ratios that rarely agree exactly. Its own variant so it can never be read as a
	 * measurement: the union forces every render site to handle it, which is the same reason
	 * `unavailable` is a variant rather than a null.
	 */
	| { status: 'estimated'; value: number; low: number; high: number; basis: string }
	| { status: 'unavailable'; reason: UnavailableReason; detail?: string }

/**
 * Construct an inferred metric.
 *
 * @param value - the point estimate
 * @param low - the low end of the plausible range
 * @param high - the high end
 * @param basis - how it was inferred, in words the panel shows directly
 */
export function estimated(value: number, low: number, high: number, basis: string): MetricValue {
	return { status: 'estimated', value, low, high, basis }
}

/** Construct an available metric. */
export function ok(value: number): MetricValue {
	return { status: 'ok', value }
}

/** Construct an unavailable metric. */
export function unavailable(reason: UnavailableReason, detail?: string): MetricValue {
	return { status: 'unavailable', reason, detail }
}

/**
 * Construct a metric covering only part of the requested range.
 *
 * @param value - the number for the covered portion
 * @param coveredFrom - ISO date from which the number is valid
 * @param note - short human-readable reason, shown next to the figure
 */
export function partial(value: number, coveredFrom: string, note: string): MetricValue {
	return { status: 'partial', value, coveredFrom, note }
}

/**
 * Read a metric's number, or `null` when there isn't a usable one.
 * Use at render time so the absent case has to be handled explicitly.
 */
export function valueOrNull(metric: MetricValue | undefined): number | null {
	// Undefined is treated as absent, not as a type error to crash on. A site's API route can be
	// older than the Studio bundle reading it — the package documents that as its normal state
	// between a publish and a redeploy — so every field is optional in practice whatever the type
	// says, and a helper that throws on one takes the whole panel down.
	return !metric || metric.status === 'unavailable' ? null : metric.value
}

// ---------------------------------------------------------------------------
// Date ranges
// ---------------------------------------------------------------------------

/** The range granularities offered in the UI. */
/**
 * A named range, or `custom` for an explicit start and end supplied by the caller.
 *
 * The named ones are trailing windows ending today, not calendar periods — `quarter` is the last
 * 91 days, not Q3. `custom` exists so a reader can look at a past period at all, which none of the
 * trailing windows can express.
 */
export type RangeKey = 'week' | 'month' | 'quarter' | 'year' | 'custom'

/**
 * A resolved date range. Both bounds are inclusive ISO `YYYY-MM-DD` dates in `timezone`.
 *
 * `timezone` is carried explicitly because GA4 buckets by the property's configured timezone,
 * Vercel reports in UTC, and Sanity `_createdAt` is UTC — comparing them without a single declared
 * anchor silently shifts events across day and week boundaries.
 */
export interface DateRange {
	key: RangeKey
	start: string
	end: string
	timezone: string
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

/** The report names this package serves. Used as a strict allow-list, never as dynamic dispatch. */
export const REPORT_NAMES = [
	'measurement-health',
	'acquisition',
	'journey',
	'typeface-interest',
	'diagnostics',
] as const

export type ReportName = (typeof REPORT_NAMES)[number]

/**
 * Reports that render a period-over-period delta, and therefore pay for a second window.
 * Shared so the Studio can leave the comparison basis out of requests that ignore it.
 */
export const COMPARED_REPORTS: readonly ReportName[] = ['acquisition', 'measurement-health']

/**
 * Version of the wire contract between the handler and the Studio.
 *
 * The site's API route and the Studio's plugin upgrade on separate rails, so either can be ahead.
 * Bumped when an envelope field changes meaning; the Studio says so when it meets a newer one.
 */
export const CONTRACT_VERSION = 2

/** Narrow an untrusted string to a known report name. */
export function isReportName(value: unknown): value is ReportName {
	return typeof value === 'string' && (REPORT_NAMES as readonly string[]).includes(value)
}

/** Which upstreams a report consulted, and how each fared. */
export type SourceStatus =
	| { status: 'ok' }
	| { status: 'unconfigured' }
	| { status: 'error'; message: string }

/** Upstream data sources this package can read. */
export type SourceName = 'ga4' | 'vercel' | 'sanity' | 'mailchimp'

/**
 * Envelope around every report response.
 *
 * `sources` is mandatory rather than optional because partial failure is the normal case here,
 * not the exception: a panel comparing three sources must be able to distinguish "this source
 * reported zero" from "this source never answered", which a bare payload cannot express.
 */
export interface ReportEnvelope<T> {
	/** Wire contract version; absent on handlers older than 0.81.0. */
	contractVersion?: number
	report: ReportName
	range: DateRange
	/** Per-source outcome. A report may succeed overall while one source is unconfigured. */
	sources: Partial<Record<SourceName, SourceStatus>>
	/** Caveats to surface in the UI, e.g. GA4 sampling or an instrumentation cutover in range. */
	notices: string[]
	data: T
	/**
	 * The same report over the immediately preceding equivalent window.
	 *
	 * A bare level is close to meaningless at these volumes: "389 sessions" is neither good nor bad
	 * without last week beside it, and the 24 August collapse would have announced itself on every
	 * panel as a delta while going unnoticed for over a week as a level. Absent when the comparison
	 * could not be computed, because a missing comparison must not read as "no change". Absent
	 * means the prior run threw, or this report does not draw deltas; there is deliberately no
	 * cutover check here, and an earlier version of this comment claimed one existed.
	 */
	comparison?: {
		range: DateRange
		data: T
		/**
		 * True when the CURRENT window still has unprocessed days while the comparison window is
		 * complete, which biases every GA4-derived delta downwards.
		 */
		provisional: boolean
		/** Which baseline the reader chose: the preceding window, or the same window a year back. */
		basis?: 'previous-period' | 'same-period-last-year'
	}
}

/** Error shape returned by the handler. Never leaks upstream error text to the browser. */
export interface ReportError {
	/** A sentence written for staff. */
	error: string
	report?: string
	/** True when the site has switched the route off. */
	disabled?: boolean
	/** The source whose absence makes this report unanswerable, e.g. `ga4`. */
	unavailableSource?: SourceName
	/** Whether trying again could produce a different answer. */
	retryable?: boolean
}
