/**
 * GA4 Data API client.
 *
 * Three endpoints are used: `runReport`, `batchRunReports` and `runFunnelReport`.
 *
 * An earlier version of this comment said `runFunnelReport` was "deliberately not called" because
 * it "returns step-conversion marginals rather than observed paths". That was wrong on the facts —
 * it returns an ordered, closed, per-user sequence — and journey.ts documents the reversal. The
 * claim is retracted here rather than left standing, because a stale docblock at the top of a file
 * is what a reader trusts instead of re-deriving the behaviour.
 *
 * Two API limits are enforced in this module rather than at the call sites, so no caller has to
 * remember them: `batchRunReports` accepts at most five requests per call, and a client-wide
 * hostname filter is ANDed into every request.
 */

import { fetchWithTimeout } from './fetchWithTimeout'
import { getAccessToken, type ServiceAccountKey } from './googleAuth'

const DATA_API_BASE = 'https://analyticsdata.googleapis.com/v1beta'

/**
 * Funnels live on the alpha surface only.
 *
 * `runFunnelReport` has never been promoted past v1alpha, and Google documents it as subject to
 * breaking change. It is worth the risk because it is the only endpoint that reports an ORDERED,
 * PER-USER sequence: a closed funnel by default, where a user must have entered at step one and
 * each later step is conditional on the earlier ones having happened for that same person. Every
 * other approach here counts steps independently and cannot say anyone actually walked the path.
 *
 * It also draws on a separate quota bucket from the core reports, so exhausting one does not
 * exhaust the other.
 */
const DATA_API_ALPHA = 'https://analyticsdata.googleapis.com/v1alpha'

/** A GA4 report request, narrowed to the fields this package sets. */
export interface Ga4ReportRequest {
	dimensions?: Array<{ name: string }>
	metrics?: Array<{ name: string }>
	dateRanges: Array<{ startDate: string; endDate: string }>
	dimensionFilter?: unknown
	orderBys?: unknown
	limit?: number
	keepEmptyRows?: boolean
	/**
	 * Ask GA4 for aggregate totals across ALL rows, not just the ones returned.
	 *
	 * Needed wherever a share is computed against a limited report: summing the returned rows gives
	 * the top-N subtotal, so every share divided by it is inflated. GA4 returns these separately
	 * from the row set, which is exactly what makes them safe as a denominator.
	 */
	metricAggregations?: Array<'TOTAL' | 'MINIMUM' | 'MAXIMUM' | 'COUNT'>
}

/** A parsed report row: dimension values and metric values, positionally aligned to the request. */
export interface Ga4Row {
	dimensions: string[]
	metrics: number[]
}

/** A parsed GA4 report. */
export interface Ga4Report {
	rows: Ga4Row[]
	/** True when GA4 withheld rows for privacy thresholding — totals are then incomplete. */
	thresholded: boolean
	/** True when GA4 answered from a sample rather than the full data set. */
	sampled: boolean
	/** Total row count GA4 reports, which may exceed rows returned when a limit applied. */
	rowCount: number
	/**
	 * First metric's total across every row GA4 held, present only when metricAggregations asked
	 * for it. Undefined means "not requested", never zero — a caller must not read an absent total
	 * as an empty property.
	 */
	metricTotal?: number
	/**
	 * The property's configured timezone, as GA4 reports it. Worth capturing because every range
	 * is anchored to the timezone in site config, and a mismatch silently shifts day boundaries.
	 */
	timeZone?: string
}


/** Raw Data API response shape, narrowed to what is read here. */
interface RawReport {
	rows?: Array<{
		dimensionValues?: Array<{ value?: string }>
		metricValues?: Array<{ value?: string }>
	}>
	rowCount?: number
	totals?: Array<{ metricValues?: Array<{ value?: string }> }>
	metadata?: { subjectToThresholding?: boolean; samplingMetadatas?: unknown[]; timeZone?: string }
	propertyQuota?: unknown
}

/**
 * Coerce a GA4 metric cell to a number.
 *
 * The Data API returns every value as a string, and returns an empty string for suppressed cells.
 * `Number('')` is 0, which would turn a withheld row into a real-looking zero — so empty is
 * treated as NaN and filtered by the caller rather than silently becoming a data point.
 */
function toMetricNumber(raw: string | undefined): number {
	if (raw === undefined || raw === '') return Number.NaN
	const parsed = Number(raw)
	return Number.isFinite(parsed) ? parsed : Number.NaN
}

/** Parse a raw Data API report into the shape the reports consume. */
function parseReport(raw: RawReport): Ga4Report {
	const rows: Ga4Row[] = (raw.rows ?? []).map((row) => ({
		dimensions: (row.dimensionValues ?? []).map((d) => d.value ?? ''),
		metrics: (row.metricValues ?? []).map((m) => toMetricNumber(m.value)),
	}))

	return {
		rows,
		thresholded: raw.metadata?.subjectToThresholding === true,
		sampled: Array.isArray(raw.metadata?.samplingMetadatas) && raw.metadata.samplingMetadatas.length > 0,
		rowCount: raw.rowCount ?? rows.length,
		// Left undefined rather than NaN when GA4 returned no totals block, so a caller can tell
		// "not requested" from a real figure. toMetricNumber yields NaN for absent, which would
		// otherwise propagate into a share as a silent wrong answer.
		metricTotal: (() => {
			const parsed = toMetricNumber(raw.totals?.[0]?.metricValues?.[0]?.value)
			return Number.isFinite(parsed) ? parsed : undefined
		})(),
		timeZone: raw.metadata?.timeZone,
	}
}

/** Raw funnel response, narrowed to what is read here. */
interface RawFunnelReport {
	funnelTable?: {
		dimensionHeaders?: Array<{ name?: string }>
		metricHeaders?: Array<{ name?: string }>
		rows?: Array<{
			dimensionValues?: Array<{ value?: string }>
			metricValues?: Array<{ value?: string }>
		}>
		metadata?: { samplingMetadatas?: unknown[] }
	}
}

/**
 * Parse a funnel response by HEADER NAME, never by position.
 *
 * GA4 returns dimensionHeaders and metricHeaders describing its own row layout, and that layout
 * changes with the request — adding a funnelBreakdown inserts a dimension, and the metric set is
 * not contractually ordered. Reading metricValues[0] and hoping is the same habit that shipped a
 * query for an `exits` metric GA4 has never had. Looking the indices up costs nothing and cannot
 * silently drift.
 *
 * Exported so the header-index logic can be tested directly. Reaching it through the client
 * would mean faking a signed service-account token to get past getAccessToken, which tests the
 * wrong thing.
 */
export function parseFunnelReport(raw: RawFunnelReport): Ga4FunnelReport {
	const table = raw.funnelTable
	if (!table) return { steps: [], segments: [], sampled: false }

	const stepNameAt = (table.dimensionHeaders ?? []).findIndex((h) => h.name === 'funnelStepName')
	const metricIndex = (name: string) => (table.metricHeaders ?? []).findIndex((h) => h.name === name)

	const usersAt = metricIndex('activeUsers')
	const completionAt = metricIndex('funnelStepCompletionRate')
	const abandonmentsAt = metricIndex('funnelStepAbandonments')

	// Without a breakdown there is one row per step. With one, GA4 adds a RESERVED_TOTAL row per
	// step alongside the per-value rows; taking only totals keeps this correct either way.
	const breakdownAt = (table.dimensionHeaders ?? []).findIndex((h) => h.name !== 'funnelStepName')

	const steps: Ga4FunnelRow[] = []
	// Per-breakdown-value rows, keyed by that value. Previously discarded: the parser took only
	// RESERVED_TOTAL, so a breakdown could be requested and its whole point thrown away.
	const bySegment = new Map<string, Ga4FunnelRow[]>()

	for (const row of table.rows ?? []) {
		if (stepNameAt < 0) continue

		const users = usersAt >= 0 ? toMetricNumber(row.metricValues?.[usersAt]?.value) : Number.NaN
		if (!Number.isFinite(users)) continue

		const completion = completionAt >= 0 ? toMetricNumber(row.metricValues?.[completionAt]?.value) : Number.NaN
		const abandonments = abandonmentsAt >= 0 ? toMetricNumber(row.metricValues?.[abandonmentsAt]?.value) : Number.NaN

		const parsed: Ga4FunnelRow = {
			// GA4 prefixes step names with an ordinal, "1. Landed". The array already carries the
			// order, so the prefix is duplication in the label.
			name: (row.dimensionValues?.[stepNameAt]?.value ?? '').replace(/^\d+\.\s*/, ''),
			activeUsers: users,
			completionRate: Number.isFinite(completion) ? completion : null,
			abandonments: Number.isFinite(abandonments) ? abandonments : null,
		}

		const segment = breakdownAt >= 0 ? row.dimensionValues?.[breakdownAt]?.value : undefined
		if (breakdownAt < 0 || segment === 'RESERVED_TOTAL') {
			steps.push(parsed)
			continue
		}
		if (segment === undefined) continue
		const held = bySegment.get(segment)
		if (held) held.push(parsed)
		else bySegment.set(segment, [parsed])
	}

	return {
		steps,
		// Ordered by the first step's size, so the reader meets the largest segment first rather
		// than in whatever order GA4 happened to answer.
		segments: [...bySegment.entries()]
			.map(([value, rows]) => ({ value, steps: rows }))
			.sort((a, b) => (b.steps[0]?.activeUsers ?? 0) - (a.steps[0]?.activeUsers ?? 0)),
		sampled: Array.isArray(table.metadata?.samplingMetadatas) && table.metadata.samplingMetadatas.length > 0,
	}
}

/** One step of a funnel: a display name and the event that evidences it. */
export interface Ga4FunnelStep {
	name: string
	/** Any of these event names satisfies the step. */
	eventNames: readonly string[]
}

/** One step as GA4 answered it. */
export interface Ga4FunnelRow {
	/** Step name, with GA4's "1. " ordinal prefix stripped. */
	name: string
	/** Distinct users who reached this step having completed the earlier ones. */
	activeUsers: number
	/**
	 * Share of THIS step's users who progressed to the NEXT one, as GA4 computed it.
	 *
	 * Forward-looking, which the sibling field proves: `abandonments` is users who reached this step
	 * and went no further, and GA4's own documented response has completionRate as the exact
	 * complement of abandonments over this step's activeUsers. The last step therefore reports 0 — it
	 * has no next step — which is why reading it as this step's INBOUND conversion gave the final
	 * rung 0% beside a count of real purchasers.
	 */
	completionRate: number | null
	/** Users who reached this step and went no further. */
	abandonments: number | null
}

/** A parsed funnel report. */
export interface Ga4FunnelReport {
	steps: Ga4FunnelRow[]
	/**
	 * The same funnel, split by the breakdown dimension. Empty when none was requested.
	 *
	 * Each entry holds only the steps GA4 answered for that value — a segment that never reached
	 * step three has three fewer rows, not three zeroes, and the difference matters downstream.
	 */
	segments: Array<{ value: string; steps: Ga4FunnelRow[] }>
	sampled: boolean
}

/** A GA4 client bound to one property. */
export interface Ga4Client {
	runReport(request: Ga4ReportRequest): Promise<Ga4Report>
	batchRunReports(requests: Ga4ReportRequest[]): Promise<Ga4Report[]>
	/**
	 * Run an ordered, closed funnel. Rejects like any other call; the caller decides whether to
	 * fall back, because a funnel failing is not a reason to show no journey at all.
	 */
	runFunnelReport(
		steps: readonly Ga4FunnelStep[],
		range: { startDate: string; endDate: string },
		/**
		 * A dimension to split the funnel by, e.g. `deviceCategory`.
		 *
		 * Costs NO extra request: GA4 returns the RESERVED_TOTAL rows alongside the per-value ones
		 * in the same response, so the undivided funnel is still there and the split comes free.
		 */
		breakdown?: string,
	): Promise<Ga4FunnelReport>
}

/**
 * Most requests GA4 accepts in one `batchRunReports` call.
 *
 * Documented as "each batch request is allowed up to 5 requests". Exceeding it is a 400, not a
 * truncation, so it takes the whole report down.
 */
const MAX_BATCH_REQUESTS = 5

/** Options narrowing what a client will report on. */
export interface Ga4ClientOptions {
	/**
	 * Restrict every report to these hostnames.
	 *
	 * Applied here rather than at each call site on purpose. A GA4 property is not necessarily one
	 * website — Darden's also receives an unrelated business — and a filter that each report has to
	 * remember is a filter some report will forget. Forgetting it does not fail; it silently adds
	 * two businesses together and calls the total one site.
	 */
	hostnames?: readonly string[]
	/**
	 * Events the site sends from its server (GA4 Measurement Protocol) rather than the browser.
	 *
	 * A server-sent hit carries no page, so GA4 records its hostName as `(not set)` and the hostname
	 * filter dropped every one of them — on a site whose purchases are sent from the payment webhook,
	 * that is every purchase, which then read as a broken purchase tag. Hits of these events with an
	 * unset host are kept. Defaults to `['purchase']`; pass `[]` to keep the strict filter.
	 */
	serverSentEvents?: readonly string[]
}

/** The value GA4 reports for a dimension a hit did not carry. */
export const GA4_NOT_SET = '(not set)'

/** Events assumed to be sent from the server unless a site says otherwise. */
export const DEFAULT_SERVER_SENT_EVENTS: readonly string[] = ['purchase']

/**
 * The client-wide hostname filter: the site's hosts, plus server-sent events with no host.
 *
 * @param hostnames - bare hosts, e.g. `www.dardenstudio.com`
 * @param serverSentEvents - events whose `(not set)` host is accepted
 */
export function siteHostFilter(hostnames: readonly string[], serverSentEvents: readonly string[]): unknown {
	const hosts = hostnameFilter(hostnames)
	if (serverSentEvents.length === 0) return hosts
	return {
		orGroup: {
			expressions: [
				hosts,
				{
					andGroup: {
						expressions: [
							{ filter: { fieldName: 'hostName', stringFilter: { matchType: 'EXACT', value: GA4_NOT_SET } } },
							{ filter: { fieldName: 'eventName', inListFilter: { values: [...serverSentEvents] } } },
						],
					},
				},
			],
		},
	}
}

/**
 * A dimension filter restricting a report to a set of hostnames.
 *
 * @param hostnames - bare hosts, e.g. `www.dardenstudio.com`
 */
export function hostnameFilter(hostnames: readonly string[]): unknown {
	return {
		filter: {
			fieldName: 'hostName',
			inListFilter: { values: [...hostnames] },
		},
	}
}

/**
 * Combine dimension filters with AND, dropping the ones that are absent.
 *
 * Returns undefined rather than an empty group when nothing is left, because GA4 rejects an
 * andGroup with no expressions.
 */
export function andFilters(...filters: Array<unknown | undefined>): unknown | undefined {
	const present = filters.filter((f) => f !== undefined && f !== null)
	if (present.length === 0) return undefined
	if (present.length === 1) return present[0]
	return { andGroup: { expressions: present } }
}

/**
 * Flatten batch chunks, refusing any chunk GA4 did not answer in full.
 *
 * The previous version padded a short chunk at its tail, and that was wrong twice over.
 *
 * Padding only prevents slippage BETWEEN chunks. A response missing a middle entry still shifts
 * every later result within its own chunk — request five, receive four, and caller index 1 gets the
 * report that answered request 2. GA4's batch response carries no per-request identifier, so there
 * is no way to tell which request a returned report belongs to. Nothing can repair that mapping.
 *
 * And the placeholder was read as data. It is a truthy object with `rows: []`, so every
 * `if (report)` guard downstream took the present branch and `sumFirstMetric` returned a real zero —
 * which became a capture rate of 0%, carrying a note asserting "the same event on both sides", which
 * then tripped the disagreement threshold and printed an instruction to go and investigate a
 * perfectly healthy purchase tag. A fabricated diagnosis is worse than a missing figure.
 *
 * So a short chunk throws. The caller's own catch marks GA4 unavailable, which is true and is a
 * state every panel already renders honestly.
 *
 * @param chunks - per chunk, the parsed reports it returned and how many were requested
 */
export function alignBatch(chunks: Array<{ reports: Ga4Report[]; expected: number }>): Ga4Report[] {
	return chunks.flatMap(({ reports, expected }) => {
		// SHORT is unmappable: without a per-request identifier there is no way to know which request
		// each returned report answers, so the whole chunk is refused.
		if (reports.length < expected) {
			throw new Error(
				`GA4 returned ${reports.length} of ${expected} reports in a batch. Results cannot be matched to requests, so none are used.`,
			)
		}
		// Long is merely surprising: the responses are in request order, so the first `expected` of
		// them map correctly and anything beyond is spurious.
		return reports.slice(0, expected)
	})
}

/**
 * Build a GA4 client for one property.
 *
 * @param propertyId - numeric GA4 property id
 * @param key - service-account key with Viewer on that property
 * @param options - client-wide narrowing applied to every request
 */
export function createGa4Client(propertyId: string, key: ServiceAccountKey, options: Ga4ClientOptions = {}): Ga4Client {
	const hosts = options.hostnames && options.hostnames.length > 0 ? options.hostnames : null
	// Reports use the server-sent-aware filter. The funnel keeps the strict one: a server-sent hit
	// has no session to sit in, so it cannot complete a closed funnel either way, and the journey
	// report says so beside the Purchased step.
	const hostFilter = hosts ? siteHostFilter(hosts, options.serverSentEvents ?? DEFAULT_SERVER_SENT_EVENTS) : undefined
	const funnelHostFilter = hosts ? hostnameFilter(hosts) : undefined

	/** AND the client's hostname filter into a request's own filter, if there is one of each. */
	function narrow(request: Ga4ReportRequest): Ga4ReportRequest {
		if (!hostFilter) return request
		return { ...request, dimensionFilter: andFilters(request.dimensionFilter, hostFilter) }
	}

	async function post<T>(path: string, body: unknown, base: string = DATA_API_BASE): Promise<T> {
		const token = await getAccessToken(key)

		const response = await fetchWithTimeout(`${base}/properties/${propertyId}:${path}`, {
			method: 'POST',
			headers: {
				Authorization: `Bearer ${token}`,
				'Content-Type': 'application/json',
			},
			body: JSON.stringify(body),
		})

		if (!response.ok) {
			// GA4 error bodies can echo the request; keep only the status for the caller's log.
			throw new Error(`GA4 ${path} failed with ${response.status}`)
		}

		return (await response.json()) as T
	}

	return {
		async runReport(request) {
			const raw = await post<RawReport>('runReport', narrow(request))
			return parseReport(raw)
		},

		/**
		 * Run several reports in one call. Preferred over parallel runReport calls: it is one
		 * quota-charged request and one round trip rather than N of each.
		 */
		async batchRunReports(requests) {
			if (requests.length === 0) return []

			// GA4 allows at most five requests per batch. The journey funnel has six rungs, so a
			// fully instrumented site sent six and got a 400 — which is not a degraded funnel, it
			// is the whole panel 502ing, because that call is not individually caught. Chunking
			// here rather than at each call site means no caller has to know the limit.
			const chunks: Ga4ReportRequest[][] = []
			for (let i = 0; i < requests.length; i += MAX_BATCH_REQUESTS) {
				chunks.push(requests.slice(i, i + MAX_BATCH_REQUESTS))
			}

			const responses = await Promise.all(
				chunks.map((chunk) =>
					post<{ reports?: RawReport[] }>('batchRunReports', { requests: chunk.map(narrow) }),
				),
			)

			/*
			 * Alignment is CHECKED, not assumed.
			 *
			 * Callers destructure this positionally — measurementHealth reads
			 * `[views, sessions, consent, daily, purchases, emailReport]` across a 5+1 chunk split —
			 * and the old comment asserted order was preserved. Chunk order was; alignment was not. A
			 * 200 carrying fewer entries than its chunk requested slides every later result down one,
			 * so the purchase report would be read as pageviews and published as a pageview total.
			 * A short chunk is therefore REFUSED, not padded — `alignBatch` explains why padding could
			 * not fix it and why an empty placeholder was worse than no answer at all. This comment
			 * described the padding for a release after it was removed.
			 */
			return alignBatch(
				responses.map((raw, index) => ({
					reports: (raw.reports ?? []).map(parseReport),
					expected: chunks[index]!.length,
				})),
			)
		},

		async runFunnelReport(steps, range, breakdown) {
			// The hostname goes in a TOP-LEVEL dimensionFilter, not into each step.
			//
			// An earlier version ANDed a funnelFieldFilter into every step's filterExpression, on
			// the belief that the request had no top-level filter. That is both unverified and
			// semantically wrong: a step's filterExpression is the condition a user must meet to be
			// INCLUDED IN THAT STEP, and this funnel is closed (isOpenFunnel is unset, so users must
			// enter at step one). Gating entry on the hostname silently drops anyone whose first
			// page_view happened on another host, regardless of what they did afterwards — a
			// different number from scoping the report, reported as if it were the same one.
			//
			// If GA4 rejects this field the call throws and journey() falls back to per-step
			// totals, which batchRunReports scopes correctly. That fallback is now reported to the
			// reader rather than only to a server log.
			const body: Record<string, unknown> = {
				dateRanges: [range],
				funnel: {
					steps: steps.map((step) => ({
						name: step.name,
						// One event satisfies the step directly; several go in an orGroup, which is
						// how GA4 expresses "any of these" — TDF maps five tester events onto one rung.
						filterExpression: step.eventNames.length === 1
							? { funnelEventFilter: { eventName: step.eventNames[0] } }
							: {
								orGroup: {
									expressions: step.eventNames.map((eventName) => ({
										funnelEventFilter: { eventName },
									})),
								},
							},
					})),
				},
			}

			if (funnelHostFilter) body.dimensionFilter = funnelHostFilter
			// Five values: enough for deviceCategory (three) and for a channel split's real head,
			// without turning one funnel into a wall of near-empty segments.
			if (breakdown) body.funnelBreakdown = { breakdownDimension: { name: breakdown }, limit: 5 }

			const raw = await post<RawFunnelReport>('runFunnelReport', body, DATA_API_ALPHA)
			return parseFunnelReport(raw)
		},
	}
}

/** Build a dimension filter matching a single event name. */
export function eventNameFilter(eventName: string): unknown {
	return {
		filter: {
			fieldName: 'eventName',
			stringFilter: { matchType: 'EXACT', value: eventName },
		},
	}
}

/**
 * Build a dimension filter matching any of several event names.
 * Falls back to a single exact match when only one name is given, which is the common case.
 */
export function eventNamesFilter(eventNames: readonly string[]): unknown {
	if (eventNames.length === 1) return eventNameFilter(eventNames[0] as string)
	return {
		filter: {
			fieldName: 'eventName',
			inListFilter: { values: [...eventNames] },
		},
	}
}

/** Sum a report's first metric across all rows, ignoring suppressed cells. */
export function sumFirstMetric(report: Ga4Report): number {
	return report.rows.reduce((total, row) => {
		const value = row.metrics[0]
		return value !== undefined && Number.isFinite(value) ? total + value : total
	}, 0)
}
