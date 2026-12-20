/**
 * Data hook for the Studio panels.
 *
 * Forwards the Studio's own Sanity session token to the site's API route, which verifies it against
 * Sanity. There is no shared secret: the Studio bundle is public, so anything compiled into it is
 * extractable.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { useClient } from 'sanity'
import { COMPARED_REPORTS, CONTRACT_VERSION, type RangeKey, type ReportEnvelope, type ReportError, type ReportName } from '../types'
import type { ReportDataMap } from '../reportData'

/** Default path the site mounts the report route at. */
export const DEFAULT_API_PATH = '/api/visitor-insights'

/**
 * How long a cached envelope is served without asking again, in milliseconds.
 *
 * Every tab visit used to revalidate, so flicking between tabs re-ran the whole fan-out each time.
 * Within a minute the answer cannot have moved enough to matter; after it, the cached answer is
 * still shown at once and refreshed behind.
 */
export const FRESH_MS = 60_000

/**
 * Envelopes already fetched this session, keyed by what identifies them.
 *
 * Module-level and deliberately unbounded within a session: there are five reports and a handful of
 * ranges, so the ceiling is tens of entries. Without it every tab visit was a fresh round trip —
 * Acquisition to Journey and back paid twice and waited twice — and the server's own cache is
 * per-instance with a five-minute TTL, so a cold serverless instance re-fanned-out to GA4, Vercel,
 * Sanity and Mailchimp to answer a question it had answered a moment earlier.
 *
 * Served immediately, then revalidated behind, so a return trip is a view change rather than a
 * page load. That is most of what makes five tabs feel like one dataset.
 */
const envelopeCache = new Map<string, { envelope: ReportEnvelope<unknown>; at: number }>()

/**
 * Requests in flight, by cache key, so two panels asking the same question share one fetch.
 * The Overview and Data health tabs both read measurement-health.
 */
const inFlight = new Map<string, Promise<FetchOutcome>>()

/**
 * The last GA4 shortfall seen for a given site and window, so every tab can know it.
 *
 * `shortfallRatio` is computed by one report. The other three panels are built entirely from GA4
 * and had no access to it at any position on the page, so the tool could print "GA4 is seeing 20%
 * of your traffic — treat its figures as broken" on one tab and then render `Sessions 357` in the
 * largest available type on the next, with nothing anywhere saying it was a fifth of reality. A
 * source that answers confidently and wrongly is `status: 'ok'`, so the source row cannot catch it.
 *
 * Keyed by site and window because the shortfall is a property of both — carrying last week's
 * figure onto a quarter view would be a different lie.
 */
const shortfallByWindow = new Map<string, number>()

/** The window part of a cache key: the named range, or the custom bounds. */
function windowKey(range: string, custom?: { start: string; end: string }): string {
	return range === 'custom' && custom ? `${custom.start}..${custom.end}` : range
}

/**
 * What is known about GA4's coverage of this site and window, or null when nothing is.
 *
 * Null is a real answer and must render as nothing: a panel that cannot say how lossy its source is
 * should not imply the source is fine.
 *
 * @param base - the site's API base URL, as passed to the tool
 * @param range - the range name currently selected
 * @param custom - the custom bounds, when the range is custom
 */
export function knownShortfall(base: string, range: string, custom?: { start: string; end: string }): number | null {
	return shortfallByWindow.get(JSON.stringify([base, windowKey(range, custom)])) ?? null
}

/**
 * Record a shortfall an envelope carried, if it carried one.
 *
 * Exported for its tests, not for consumers — deliberately absent from `src/index.ts`, so it is a
 * module seam rather than public API.
 */
export function rememberShortfall(base: string, range: string, custom: { start: string; end: string } | undefined, data: unknown): void {
	const ratio = (data as { shortfallRatio?: unknown } | null)?.shortfallRatio
	// Bounded on both sides: a ratio outside 0..1 is a bug upstream, not a coverage figure.
	if (typeof ratio === 'number' && Number.isFinite(ratio) && ratio >= 0 && ratio <= 1) {
		shortfallByWindow.set(JSON.stringify([base, windowKey(range, custom)]), ratio)
	}
}

/**
 * Identity of a request: everything that changes the answer.
 *
 * apiBaseUrl included: the plugin takes a `name` so it can be registered twice in one Studio, and
 * without the base those two registrations would serve each other's envelopes. The comparison
 * basis is included only for reports that draw a delta — elsewhere it changes nothing, and keying
 * on it stored two copies of one answer. JSON-encoded, so no part can collide with a separator.
 *
 * Exported for its tests, not for consumers.
 */
export function reportCacheKey(
	base: string,
	report: ReportName,
	range: string,
	custom?: { start: string; end: string },
	compare?: string,
): string {
	const basis = COMPARED_REPORTS.includes(report) ? compare ?? 'previous-period' : ''
	return JSON.stringify([base, report, range, range === 'custom' ? custom?.start ?? '' : '', range === 'custom' ? custom?.end ?? '' : '', basis])
}

/**
 * Whether a base URL may receive the Studio session token.
 *
 * The token is the reader's own Studio session, so it only goes over https — or to a local
 * development server. An empty base means same-origin and is allowed.
 *
 * @param base - the configured apiBaseUrl
 */
export function isSafeApiBase(base: string): boolean {
	if (base === '') return true
	if (/^https:\/\//i.test(base)) return true
	return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(base)
}

/**
 * The URL a report is fetched from. Pure, so the query the Studio sends can be tested directly.
 *
 * @param options - where the site is, what to ask, and over which window
 */
export function reportUrl({ apiBaseUrl, apiPath = DEFAULT_API_PATH, report, range, custom, compare }: {
	apiBaseUrl: string
	apiPath?: string
	report: ReportName
	range: RangeKey
	custom?: { start: string; end: string }
	compare?: string
}): string {
	const base = typeof apiBaseUrl === 'string' ? apiBaseUrl.replace(/\/$/, '') : ''
	const path = `/${apiPath.replace(/^\/+|\/+$/g, '')}`
	const query = new URLSearchParams({ range })
	// Only sent when it differs from the default and the report draws a delta at all.
	if (compare && compare !== 'previous-period' && COMPARED_REPORTS.includes(report)) query.set('compare', compare)
	if (range === 'custom' && custom) {
		query.set('start', custom.start)
		query.set('end', custom.end)
	}
	return `${base}${path}/${report}?${query.toString()}`
}

/** What one fetch produced, before it is turned into panel state. */
type FetchOutcome =
	| { ok: true; envelope: ReportEnvelope<unknown> }
	| { ok: false; message: string; disabled: boolean; setup: boolean; retryable: boolean }

/**
 * Turn a non-OK response into a message for staff.
 *
 * The handler writes every error body for the reader, so its sentence is used whenever there is
 * one — a 401, 403, 404 or 502 used to collapse into "Request failed (403)". Whether to offer
 * "Try again" comes from the server when it says, and otherwise from the status: a 4xx will give
 * the same answer next time, a 5xx might not.
 *
 * Exported for its tests.
 *
 * @param status - the HTTP status
 * @param body - the parsed body, or null when it was not JSON
 */
export function describeFailure(status: number, body: Partial<ReportError> | null): Exclude<FetchOutcome, { ok: true }> {
	const fallback = status === 401
		? 'Your Studio session could not be confirmed — sign in to the Studio again.'
		: status === 403
			? 'Your Studio account does not have access to Analytics. Ask whoever manages your Studio\'s members to give you a role that includes it.'
			: status === 404
				? 'The Studio could not find Analytics on the website. Please let your web developer know (the plugin\'s apiBaseUrl may be wrong).'
				: status >= 500
					? 'The site could not answer just now.'
					: 'The site could not answer this request.'
	const message = typeof body?.error === 'string' && body.error.trim() !== '' ? body.error : fallback
	const disabled = body?.disabled === true
	const setup = Boolean(body?.unavailableSource)
	const retryable = typeof body?.retryable === 'boolean' ? body.retryable : status >= 500 && !disabled
	return { ok: false, message, disabled, setup, retryable }
}

/**
 * Check that a 200 body is an envelope this Studio can draw.
 *
 * The cast used to be unchecked, so a proxy's HTML page or an older handler's shape reached the
 * panels and rendered as NaN. Returns a reason when it is not usable.
 *
 * @param body - the parsed body
 * @param report - the report that was asked for
 */
export function envelopeProblem(body: unknown, report: ReportName): string | null {
	if (!body || typeof body !== 'object') return 'The site returned something that is not a report.'
	const candidate = body as Partial<ReportEnvelope<unknown>>
	if (candidate.report !== report || !candidate.range || typeof candidate.range !== 'object') {
		return 'The site returned a different report from the one asked for.'
	}
	if (!Array.isArray(candidate.notices) || !candidate.sources || typeof candidate.sources !== 'object' || candidate.data === undefined) {
		return 'The site returned a report in a shape this version of Analytics cannot read.'
	}
	return null
}

/**
 * Read an envelope's data as the shape its report name promises.
 *
 * The one place the wire JSON is trusted as a type. `envelopeProblem` has already checked the
 * report name matches and data is present; this refuses a non-object so a panel never receives a
 * string or number it would read `undefined` fields from (and print NaN).
 *
 * @param report - the report the envelope was requested as
 * @param data - the envelope's data
 * @returns the typed data, or null when it is not an object
 */
export function reportDataFor<R extends ReportName>(report: R, data: unknown): ReportDataMap[R] | null {
	void report
	return data !== null && typeof data === 'object' ? (data as ReportDataMap[R]) : null
}

/**
 * Fetch one report once, sharing an identical request already in flight.
 *
 * Not tied to a component, so a second panel mounting mid-request joins the first rather than
 * repeating it. Aborting is deliberately not wired through: a shared request outlives whichever
 * caller started it, and a discarded answer still warms the cache for the next look.
 */
function fetchReport(key: string, url: string, token: string, report: ReportName): Promise<FetchOutcome> {
	const existing = inFlight.get(key)
	if (existing) return existing
	const request = (async (): Promise<FetchOutcome> => {
		const controller = new AbortController()
		const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
		try {
			const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal })
			const body = (await response.json().catch(() => null)) as unknown
			if (!response.ok) return describeFailure(response.status, body as Partial<ReportError> | null)
			const problem = envelopeProblem(body, report)
			if (problem) return { ok: false, message: problem, disabled: false, setup: false, retryable: true }
			const envelope = body as ReportEnvelope<unknown>
			envelopeCache.set(key, { envelope, at: Date.now() })
			return { ok: true, envelope }
		} catch (e) {
			return {
				ok: false,
				message: controller.signal.aborted
					? 'The site took too long to answer.'
					: 'The site could not be reached. Check your connection; if it persists, the site may be down.',
				disabled: false,
				setup: false,
				retryable: true,
			}
		} finally {
			clearTimeout(timer)
			inFlight.delete(key)
		}
	})()
	inFlight.set(key, request)
	return request
}

/** How long the Studio waits for a report before giving up, in milliseconds. */
const REQUEST_TIMEOUT_MS = 45_000

/**
 * Whether a previous answer may stay on screen while the next one loads.
 *
 * Only for the same report. Held across a RANGE change, which is the point — a reader must be able
 * to change one variable without losing their sort, their filter and their place. NOT held across
 * a REPORT change: that handed one panel another's payload, which does not crash, because every
 * field is guarded with `?? []`, and therefore silently drew an empty funnel. Wrong content is
 * worse than a spinner, and unlike a spinner it looks like an answer.
 *
 * Exported as a pure predicate so it can be tested without a DOM, which this package does not have.
 *
 * @param current - the state on screen right now
 * @param nextReport - the report about to be fetched
 */
export function holdsPreviousAnswer<T>(current: ReportState<T>, nextReport: ReportName): boolean {
	return current.status === 'ready' && current.envelope.report === nextReport
}

/**
 * Whether the website's report route is older or newer than this Studio, or the same.
 *
 * The route and the Studio plugin update on separate rails, so either can be ahead. Only a NEWER
 * route used to be noticed; an older one — the common case, because a Studio is redeployed in a
 * minute and a website needs its package updated — was never mentioned, and its missing figures
 * looked like gaps in the data. A route from before 0.81.0 sends no version at all, which is itself
 * the answer: older.
 *
 * @param envelope - the report envelope as received
 * @returns 'older', 'newer', or null when the versions match
 */
export function contractSkew(envelope: { contractVersion?: unknown } | null | undefined): 'older' | 'newer' | null {
	const version = envelope?.contractVersion
	if (typeof version !== 'number' || !Number.isFinite(version)) return 'older'
	if (version < CONTRACT_VERSION) return 'older'
	if (version > CONTRACT_VERSION) return 'newer'
	return null
}

/**
 * The envelope a panel may draw, or null.
 *
 * Only an answer to the report this tab asked for. The tab and the fetch state change in different
 * renders: for one render after a tab switch, the state still holds the PREVIOUS tab's answer. When
 * the panel was remounted per tab that render never happened; once it was kept mounted (so tables
 * keep their sort and filter), Typeface interest drew Acquisition's rows, read `.viewed.status` on a
 * traffic source, and crashed — every time anyone went from Acquisition to Typeface interest.
 *
 * @param state - the fetch state
 * @param report - the report the visible tab needs
 */
export function envelopeFor<T>(state: ReportState<T>, report: ReportName): ReportEnvelope<T> | null {
	return state.status === 'ready' && state.envelope.report === report ? state.envelope : null
}

/** Sanity API version this tool pins. Fixed rather than "latest" so behaviour cannot drift. */
const API_VERSION = '2024-03-01'

/** Loading state for a report. */
export type ReportState<T> =
	| { status: 'idle' }
	| { status: 'loading' }
	| { status: 'ready'; envelope: ReportEnvelope<T>; stale?: boolean; revalidationError?: string }
	// `disabled` separates "this site has Analytics switched off" from "something broke", and
	// `setup` a source the site has not connected. Only `retryable` failures get a retry button.
	| { status: 'error'; message: string; disabled?: boolean; setup?: boolean; retryable?: boolean }

/** Options for useReport. */
export interface UseReportOptions {
	/** Explicit dates, required when `range` is 'custom' and ignored otherwise. */
	custom?: { start: string; end: string }
	/** Base URL of the site serving the reports, e.g. `https://www.dardenstudio.com`. */
	apiBaseUrl: string
	/** Path the site mounts the report route at. Defaults to `/api/visitor-insights`. */
	apiPath?: string
	report: ReportName
	range: RangeKey
	/** Which baseline the deltas are measured against. Defaults to the preceding window. */
	compare?: 'previous-period' | 'same-period-last-year'
	/**
	 * Whether to fetch at all. Defaults to true.
	 *
	 * Lets a panel declare a secondary report it only needs on one tab, without the other four
	 * paying a request for data they will not draw.
	 */
	enabled?: boolean
}

/**
 * Fetch a report, re-fetching when the range changes.
 *
 * @returns the current state plus a `reload` for manual refresh
 */
export function useReport<T>({ apiBaseUrl, apiPath, report, range, custom, compare, enabled = true }: UseReportOptions): {
	state: ReportState<T>
	reload: () => void
} {
	const client = useClient({ apiVersion: API_VERSION })
	const [state, setState] = useState<ReportState<T>>({ status: 'idle' })
	const [nonce, setNonce] = useState(0)

	// Lets an in-flight response from a previous range be discarded rather than overwriting a newer one.
	const requestIdRef = useRef(0)

	const reload = useCallback(() => setNonce((n) => n + 1), [])
	// The nonce the last effect run saw, so a reload can be told apart from a tab change.
	const lastNonceRef = useRef(0)

	useEffect(() => {
		if (!enabled) return
		const requestId = requestIdRef.current + 1
		requestIdRef.current = requestId

		let cancelled = false
		const key = reportCacheKey(apiBaseUrl, report, range, custom, compare)
		const cached = envelopeCache.get(key)
		// A reload is the reader asking for a fresh answer, so it always goes to the network.
		const forced = nonce !== lastNonceRef.current
		lastNonceRef.current = nonce
		const fresh = cached !== undefined && !forced && Date.now() - cached.at < FRESH_MS

		// A cached answer for THIS key is shown at once. Revalidated behind only once it is older
		// than FRESH_MS — or when the reader asked — and marked stale while that happens.
		if (cached) setState({ status: 'ready', envelope: cached.envelope as ReportEnvelope<T>, stale: !fresh })

		// Keep showing the last answer while fetching the next one, marked stale.
		//
		// This used to clear to `loading` unconditionally, which unmounted the ready subtree and
		// took every table's sort, filter and exclusions with it. Only a previous answer FOR THE
		// SAME REPORT may be held over: handing Journey Acquisition's payload does not crash (every
		// field is guarded with `?? []`) and silently draws an empty funnel instead.
		else {
			setState((current) => (
				holdsPreviousAnswer(current, report) ? { ...current, stale: true } : { status: 'loading' }
			))
		}
		if (fresh) return

		async function run() {
			// The Studio client carries the session token under token-based auth. Under cookie-based
			// auth it does not, and there is no way to forward credentials the browser will not
			// expose — so say so plainly rather than failing with an opaque 401.
			const token = client.config().token
			if (!token) {
				setState({
					status: 'error',
					message: 'This Studio signs in with cookies, so Analytics cannot pass your session to the site. A developer needs to switch the Studio to token sign-in.',
					setup: true,
				})
				return
			}
			if (!isSafeApiBase(typeof apiBaseUrl === 'string' ? apiBaseUrl : '')) {
				console.error('Visitor insights: apiBaseUrl must be https (or a localhost address); refusing to send the session token.')
				setState({ status: 'error', message: 'Analytics is set up with an insecure site address, so it will not send your session there. A developer needs to use an https address.', setup: true })
				return
			}

			const url = reportUrl({ apiBaseUrl, apiPath, report, range, custom, compare })
			const outcome = await fetchReport(key, url, token, report)
			if (cancelled || requestIdRef.current !== requestId) return

			if (outcome.ok) {
				rememberShortfall(apiBaseUrl, range, custom, outcome.envelope.data)
				// Version skew is read from the envelope at render (contractSkew), so a cached answer
				// says so as well as a fresh one.
				setState({ status: 'ready', envelope: outcome.envelope as ReportEnvelope<T> })
				return
			}

			// A failed REVALIDATION must not destroy the figures already on screen — for a non-OK
			// answer as much as for a network failure. It used to replace a readable panel with a
			// red card; the last good answer stays and the failure is reported beside it.
			setState((current) => (
				current.status === 'ready' && current.envelope.report === report
					? { ...current, stale: false, revalidationError: outcome.message }
					: { status: 'error', message: outcome.message, disabled: outcome.disabled, setup: outcome.setup, retryable: outcome.retryable }
			))
		}

		void run()
		return () => { cancelled = true }
	// custom.start/end by value rather than the object: the caller builds a fresh object on every
	// render, and depending on its identity would refetch on each keystroke in the date fields.
	//
	// `compare` belongs here and was missing. The effect READS it — it goes into the query string and
	// into the cache key — so leaving it out meant choosing "Last year" selected the button and
	// fetched nothing: every delta on screen stayed measured against the previous period until some
	// other dependency happened to change. Not an inert control but a lying one, and the whole point
	// of giving the basis toggle its own colour was to tell the reader which window they were
	// looking at.
	}, [client, apiBaseUrl, apiPath, report, range, custom?.start, custom?.end, compare, nonce, enabled])

	return { state, reload }
}

/** Drop every remembered shortfall. For tests, so one case cannot leak into the next. */
export function forgetShortfalls(): void {
	shortfallByWindow.clear()
}

/** Drop every cached envelope. For tests, and for a consumer that needs a hard refresh. */
export function forgetReports(): void {
	envelopeCache.clear()
	inFlight.clear()
}
