/**
 * Journey — how far visitors get, and where they arrive.
 *
 * Two ways of measuring this, and the report says which one it used.
 *
 * `runFunnelReport` is preferred and is tried first. It returns an ORDERED, CLOSED funnel: a user
 * must have entered at step one, and each later step counts only users for whom the earlier steps
 * actually happened. That is a real observed sequence.
 *
 * An earlier version of this file asserted that the endpoint "returns step-conversion marginals —
 * not observed sequences" and built independent per-step totals instead. That was wrong, and it
 * meant the panel displayed a prominent caution card describing a GA4 limitation that does not
 * exist. The endpoint is v1alpha and Google documents it as subject to breaking change, and it
 * draws on a separate quota — those are the real reasons for caution, and they are reasons to keep
 * a fallback, not reasons to avoid it.
 *
 * When the funnel call fails, the per-step totals remain as the fallback. They are honest but
 * weaker: a visitor counted at one step is not necessarily the visitor counted at the next. The
 * response carries `measurement` so the UI can say which one the reader is looking at rather than
 * describing both the same way.
 *
 * A step whose event is not instrumented on this site reports as unavailable, never as zero. On a
 * site missing `begin_checkout`, the cart-to-checkout drop-off is not "100% drop-off" — it is
 * unmeasured, and the two must not look alike.
 *
 * Steps count distinct users rather than events. Several of these events fire repeatedly per
 * visitor — `add_to_cart` runs on every selection change on two of the three sites — so an
 * event-count funnel compares a number that inflates with engagement against one that does not.
 */

import type { JourneyData, JourneyOutcome, JourneySegment, JourneyStep, LandingPage } from '../../reportData'
import { unavailable, type DateRange, type MetricValue } from '../../types'
import type { SiteAnalyticsConfig } from '../../core/siteConfig'
import { applyCoverage, coverageForAny, coverageForRange } from '../../core/cutover'
import { eventNamesFilter, sumFirstMetric, type Ga4Client } from '../ga4'

/** Default tester event, used when a site does not name its own. */
const TESTER_DEFAULT = 'tester_engaged'

/** The funnel, in order. Each entry names the GA4 event that evidences the step. */
export const JOURNEY_STEPS = [
	{ key: 'landed', label: 'Landed', event: 'page_view' },
	{ key: 'viewed_typeface', label: 'Viewed a typeface', event: 'view_item' },
	{ key: 'tested', label: 'Used the type tester', event: 'tester_engaged' },
	{ key: 'added_to_cart', label: 'Added to cart', event: 'add_to_cart' },
	{ key: 'began_checkout', label: 'Began checkout', event: 'begin_checkout' },
	{ key: 'purchased', label: 'Purchased', event: 'purchase' },
] as const




/** How the funnel figures were obtained, so the UI can describe them accurately. */
const SEQUENCE_NOTE =
	'Each step counts visitors who reached it after completing the steps before it, so the gap between ' +
	'two steps is the number of people who stopped there — the drop-off.'

const APPROXIMATION_NOTE =
	'Google Analytics could not follow visitors step by step for this range, so each step is counted on ' +
	'its own. The gap between two steps is therefore not the number of people who stopped there; use it ' +
	'only to see which steps are busy and which are quiet.'

/**
 * Run the journey report.
 *
 * All step queries go in one batched call rather than one request per step, which would otherwise
 * make this the most quota-expensive panel in the tool.
 */
/**
 * What the funnel is split by.
 *
 * Device, and only device for now. It is the split that separates a foundry's visitors into two
 * populations that genuinely behave differently — the type tester is a desktop instrument — and
 * every extra breakdown dimension is another funnel request against a property with a
 * ten-concurrent ceiling.
 */
const SEGMENT_DIMENSION = 'deviceCategory'

/** GA4's device values, in the case a reader expects to see. */
const SEGMENT_LABELS: Record<string, string> = {
	desktop: 'Desktop',
	mobile: 'Mobile',
	tablet: 'Tablet',
	smart_tv: 'TV',
}

/** The sentence printed beside the Purchased step when purchases are recorded by the server. */
export const SERVER_PURCHASE_NOTE =
	'Purchases on this site are recorded by the server after payment, so most cannot be linked to the visit that made them. ' +
	'The Purchased step therefore reads lower than your real orders; the Overview tab has the true order count.'

/** An ISO calendar date, as `purchaseJoinsSession` takes it. */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/**
 * Whether every purchase in the window could join the visitor's session.
 *
 * @param setting - `ga4.purchaseJoinsSession`: `true`, or the ISO date the site started sending the client id
 * @param range - the window; its `start` is an ISO date
 * @returns true when the setting is `true`, or a valid date on or before the window's first day
 */
export function purchasesJoinSession(setting: boolean | string | undefined, range: DateRange): boolean {
	if (setting === true) return true
	// A date that does not parse keeps the note: saying "reads low" when it does not is the safer mistake
	if (typeof setting !== 'string' || !ISO_DATE.test(setting)) return false
	return range.start >= setting
}

/**
 * The journey funnel.
 *
 * @param config - the site config
 * @param ga4 - the Google Analytics client
 * @param range - the window
 * @param notices - where report notices are collected
 * @param ordersInRange - the order book's count for this window, read alongside, or null
 */
export async function journey(
	config: SiteAnalyticsConfig,
	ga4: Ga4Client,
	range: DateRange,
	notices?: string[],
	ordersInRange?: Promise<number | null> | null,
): Promise<JourneyData> {
	// The tester step is whatever this site calls it. TDF emits five distinct tester events and
	// has for a long time; forcing a single canonical name on every site would throw that away.
	const testerEvents = config.eventNames?.tester ?? [TESTER_DEFAULT]

	const coverages = JOURNEY_STEPS.map((step) => {
		const events = step.event === TESTER_DEFAULT ? testerEvents : [step.event]
		return {
			step,
			events,
			coverage: events.length > 1
				? coverageForAny(config.eventCutovers, events, range)
				: coverageForRange(config.eventCutovers, events[0] ?? step.event, range),
		}
	})

	const queryable = coverages.filter((entry) => entry.coverage.status !== 'none')

	// The three GA4 calls this report makes — per-step totals, the tracked funnel and the other
	// outcomes — are independent, so they run together. They ran one after another, which made
	// this the slowest tab by the sum of three round trips.
	const outcomesPromise = otherOutcomes(config, ga4, range)
	const funnelRungs = coverages
		.filter((entry) => entry.coverage.status !== 'none')
		.map((entry) => ({ step: entry.step, events: entry.events, coverage: entry.coverage }))
	const funnelPromise = funnelRungs.length >= 2
		? ga4.runFunnelReport(
			funnelRungs.map((rung) => ({ name: rung.step.label, eventNames: rung.events })),
			{ startDate: range.start, endDate: range.end },
			// Device, and it costs nothing: GA4 returns the undivided RESERVED_TOTAL rows in the
			// same response, so the funnel below is the same funnel it always was and the split
			// arrives alongside it. Device because it is the split that actually separates a
			// foundry's visitors — a type tester is a desktop instrument, and the undivided
			// funnel averages two populations that behave nothing alike.
			SEGMENT_DIMENSION,
		).then((funnel) => ({ funnel, error: null }), (error: Error) => ({ funnel: null, error }))
		: Promise.resolve({ funnel: null, error: null })

	// A server-sent purchase has no browser session, so a closed funnel cannot count it unless the
	// site passes the visitor's GA client id with it. Said where the reader sees the Purchased step.
	// Also pushed as a notice for Studios before 0.81.0, which do not read `purchaseNote`; this
	// Studio prints it beside the step and drops the duplicate notice.
	const serverSent = config.ga4?.serverSentEvents ?? ['purchase']
	const purchaseNote = serverSent.includes('purchase') && !purchasesJoinSession(config.ga4?.purchaseJoinsSession, range) && queryable.some((entry) => entry.step.event === 'purchase')
		? SERVER_PURCHASE_NOTE
		: null
	if (purchaseNote) notices?.push(purchaseNote)

	// One request per step, filtered to that step's event or events. A site mapping several
	// events onto one step gets them summed, since they describe the same interaction.
	const reports = await ga4.batchRunReports(
		queryable.map((entry) => ({
			// totalUsers, not eventCount. A funnel step means "how many people got this far", and
			// these events do not fire once per person: add_to_cart runs on every selection change
			// on MCKL and TDF, measured at 5.0 and 3.4 events per user over 90 days, while purchase
			// fires once per order. Dividing raw event counts between those steps produced a
			// conversion rate that was really a ratio of two different things.
			metrics: [{ name: 'totalUsers' }],
			dateRanges: [{ startDate: range.start, endDate: range.end }],
			dimensionFilter: eventNamesFilter(entry.events),
		})),
	)

	const countsByEvent = new Map<string, number>()
	let sampled = false
	/** Set when GA4 withheld rows for privacy in any step's report. */
	let thresholded = false
	queryable.forEach((entry, index) => {
		const report = reports[index]
		if (!report) return
		if (report.sampled) sampled = true
		if (report.thresholded) thresholded = true
		countsByEvent.set(entry.step.event, sumFirstMetric(report))
	})

	if (sampled) notices?.push('Google Analytics answered part of this funnel from a sample, so the step counts are estimates.')
	if (thresholded) notices?.push('Google Analytics held back some small figures for privacy, so some step counts may be a little low.')

	const steps: JourneyStep[] = []
	let previousMeasurable: number | null = null

	for (const { step, coverage } of coverages) {
		const raw = countsByEvent.has(step.event) ? (countsByEvent.get(step.event) as number) : null
		const count = applyCoverage(raw, coverage)

		const current = count.status === 'unavailable' ? null : count.value
		const conversionFromPrevious =
			previousMeasurable !== null && current !== null && previousMeasurable > 0
				? current / previousMeasurable
				: null

		steps.push({ key: step.key, label: step.label, event: step.event, count, conversionFromPrevious })

		// Only advance the baseline on a measurable step, so an unavailable rung does not
		// silently make the next step's conversion look like a collapse.
		if (current !== null) previousMeasurable = current
	}

	// Where sessions BEGIN, not where they end.
	//
	// This block queried `metrics: [{ name: 'exits' }]` for a "where sessions ended" table. `exits`
	// and `exitRate` are Universal Analytics metrics that GA4 never shipped — the Data API answers
	// "Field exits is not a valid metric", verified against the live API on 2026-09-01. The request
	// 400'd on every call for the life of the package, the catch swallowed it, and the table never
	// rendered once. Nothing surfaced that, because a silent empty array looks like a quiet week.
	//
	// GA4's asymmetry is the thing to design around: it exposes entries and not exits. `landingPage`
	// is the page a session started on, which answers the more useful half anyway — pair it with a
	// referrer and it says which page a source actually delivers people to.
	// A real, ordered funnel where the endpoint allows it.
	//
	// Only rungs this site instruments are included — asking GA4 for a step whose event never fires
	// would close the funnel at that point and report zero for everything after it, which reads as
	// a catastrophic drop-off rather than as an uninstrumented site.
	let sequencedSteps: JourneyStep[] | null = null

	// Filled only when the tracked funnel answers. Under the fallback there is no funnel to split,
	// and a "breakdown" of independent per-step totals would be four more ways to misread them.
	let segments: JourneySegment[] = []

	const funnelResult = await funnelPromise
	if (funnelResult.error) {
		// Expected on any property where the alpha endpoint is unavailable or the funnel quota
		// is spent. The per-step totals below still answer the question, less precisely.
		console.warn('Visitor insights: funnel report unavailable, using per-step totals:', funnelResult.error.message)
	}
	const funnel = funnelResult.funnel
	if (funnel) {
		try {
			if (funnel.sampled) {
				notices?.push('Google Analytics answered this funnel from a sample, so the step counts are estimates.')
			}

			// Matched by name rather than by position: GA4 echoes the names it was given, and a
			// mismatch means the response does not describe the funnel that was asked for — better
			// to fall back than to line up rows that may not correspond.
			const byName = new Map(funnel.steps.map((row) => [row.name, row]))

			segments = funnel.segments.map((segment) => ({
				key: segment.value,
				label: SEGMENT_LABELS[segment.value] ?? segment.value,
				// Only the rungs GA4 answered for this slice. A rung it omitted is not a rung with
				// nobody on it — GA4 stops reporting a segment once it empties — and filling the gap
				// with zeroes would draw a confident cliff where the truth is that the data stops.
				steps: funnelRungs.flatMap((rung, index) => {
					const row = segment.steps.find((step) => step.name === rung.step.label)
					if (!row) return []
					const previous = index > 0
						? segment.steps.find((step) => step.name === funnelRungs[index - 1]!.step.label)
						: undefined
					return [{
						key: rung.step.key,
						label: rung.step.label,
						event: rung.step.event,
						count: applyCoverage(row.activeUsers, rung.coverage),
						// The PREVIOUS step's rate, for the same reason the undivided funnel uses it:
						// `funnelStepCompletionRate` is measured on a step and describes progression
						// from it.
						conversionFromPrevious: index === 0 ? null : previous?.completionRate ?? null,
					}]
				}),
			}))
			if (funnelRungs.every((rung) => byName.has(rung.step.label))) {
				sequencedSteps = funnelRungs.map((rung, index) => {
					const row = byName.get(rung.step.label) as NonNullable<ReturnType<typeof byName.get>>
					const previous = index > 0 ? byName.get(funnelRungs[index - 1]!.step.label) : undefined
					return {
						key: rung.step.key,
						label: rung.step.label,
						event: rung.step.event,
						count: applyCoverage(row.activeUsers, rung.coverage),
						/*
						 * The PREVIOUS step's completion rate, not this step's.
						 *
						 * `funnelStepCompletionRate` is measured ON a step and describes progression FROM
						 * it. Google's own documented response makes that arithmetic explicit: 4,621,565
						 * active users, 3,337,686 abandonments, an abandonment rate of 0.72220 — which is
						 * abandonments over THIS step's users — and a completion rate of 0.27780, its
						 * complement. This codebase's own `abandonments` doc says "users who reached this
						 * step and went no further", which only fits a forward-looking rate.
						 *
						 * Reading it as this step's inbound conversion shifted every rung one forward, and
						 * gave the last rung 0% — the final step has no next step to progress to, so its
						 * own completion rate is zero, printed beside a count of real purchasers. On a
						 * 1000→500→250→100→60→50 funnel every rate was wrong and "Purchased" read 0%.
						 */
						conversionFromPrevious: index === 0
							? null
							: previous?.completionRate ?? (previous && previous.activeUsers > 0
								? row.activeUsers / previous.activeUsers
								: null),
					}
				})
			}
		} catch (e) {
			// A response that does not parse into the funnel asked for falls back like a failed call.
			console.warn('Visitor insights: funnel report unusable, using per-step totals:', (e as Error).message)
		}
	}


	return {
		steps: sequencedSteps ?? steps,
		// Only where the steps they belong to are the tracked ones. `sequencedSteps` being null
		// means the funnel call failed or its names did not line up, and the segments — which came
		// from that same response — then describe a funnel the panel is not showing.
		segments: sequencedSteps ? segments : [],
		segmentDimension: 'device',
		outcomes: await outcomesPromise,
		measurement: sequencedSteps ? 'sequence' : 'independent-totals',
		approximate: !sequencedSteps,
		approximationNote: sequencedSteps ? SEQUENCE_NOTE : APPROXIMATION_NOTE,
		purchaseNote,
		ordersInRange: ordersInRange ? await ordersInRange : null,
	}
}

/**
 * The conversions that are not a licence sale.
 *
 * The funnel ends at `purchase`, which made every other successful outcome look like a drop-off.
 * A visitor who read three typeface pages and submitted a commission enquiry was scored as leaking
 * between "Viewed a typeface" and "Added to cart" — and a commission is worth many multiples of a
 * licence. Darden has fired `enquiry_submit` throughout and no report read it.
 *
 * Counted as distinct users over the same window as the funnel, so they sit on the same scale as
 * its rungs without pretending to be a step in the same sequence — they are alternative endings,
 * not a later stage.
 */
async function otherOutcomes(
	config: SiteAnalyticsConfig,
	ga4: Ga4Client,
	range: DateRange,
): Promise<JourneyOutcome[]> {
	const defined: Array<{ key: string; label: string; events: string[]; note: string }> = [
		{
			key: 'enquiry',
			label: 'Submitted an enquiry',
			events: config.eventNames?.enquiry ?? [],
			note: 'A custom-typeface or licensing enquiry — worth many multiples of a licence sale.',
		},
		{
			key: 'subscribe',
			label: 'Joined the mailing list',
			events: config.eventNames?.subscribe ?? [],
			note: 'The only audience a foundry owns outright rather than renting from a referrer.',
		},
		{
			key: 'asset',
			label: 'Downloaded a trial or specimen',
			events: config.eventNames?.assetDownload ?? [],
			note: 'The moment a buyer takes the work away to argue for it internally.',
		},
	]

	const active = defined.filter((outcome) => outcome.events.length > 0)
	if (active.length === 0) return []

	const coverages = active.map((outcome) => coverageForAny(config.eventCutovers, outcome.events, range))

	// One batch, one quota charge, one round trip — the same discipline the funnel steps use.
	const reports = await ga4.batchRunReports(
		active.map((outcome) => ({
			metrics: [{ name: 'totalUsers' }],
			dateRanges: [{ startDate: range.start, endDate: range.end }],
			dimensionFilter: eventNamesFilter(outcome.events),
		})),
	).catch((e) => {
		console.warn('Visitor insights: outcome counts unavailable:', (e as Error).message)
		return null
	})

	return active.map((outcome, index) => {
		const coverage = coverages[index]!
		const report = reports?.[index]
		return {
			key: outcome.key,
			label: outcome.label,
			note: outcome.note,
			count: report && coverage.status !== 'none'
				? applyCoverage(sumFirstMetric(report), coverage)
				: unavailable(coverage.status === 'none' ? 'not_instrumented' : 'source_error'),
		}
	})
}

export type { JourneyData, JourneyOutcome, JourneyStep, LandingPage } from '../../reportData'
