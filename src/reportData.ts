/**
 * Report result shapes, shared by the server that produces them and the panels that render them.
 *
 * These live outside both entry points on purpose. If the panels imported them from
 * `src/server/reports/*` — even as `import type`, which does erase at build time — the module
 * graph would still contain a client-to-server edge, and the guarantee that credential-reading
 * code cannot reach a Studio bundle would rest on a compiler detail rather than on structure.
 */

import type { MetricValue } from './types'
import type { CaptureModel } from './core/capture'
import type { CampaignRow } from './core/campaigns'

export type { CampaignRow, CampaignSuggestion } from './core/campaigns'

// ---------------------------------------------------------------------------
// Diagnostics
// ---------------------------------------------------------------------------

/** Outcome of one preflight check. */
export type CheckStatus = 'pass' | 'warn' | 'fail' | 'skipped'

/** One diagnostic result. */
export interface DiagnosticCheck {
	id: string
	label: string
	status: CheckStatus
	/** What was actually observed. */
	detail: string
	/** What to do about it, when there is something to do. */
	remedy?: string
}

/** A full preflight run. */
export interface DiagnosticReport {
	checks: DiagnosticCheck[]
	/** Worst status across all checks, for a single at-a-glance verdict. */
	verdict: CheckStatus
}

// ---------------------------------------------------------------------------
// Measurement health
// ---------------------------------------------------------------------------

/** How much of reality each source sees. Pageviews compare like with like; the rest is context. */
export interface MeasurementHealthData {
	/** GA4 pageviews — directly comparable to `vercelPageviews`. */
	ga4Pageviews: MetricValue
	/** Vercel pageviews — cookieless, not consent-gated. */
	vercelPageviews: MetricValue
	/**
	 * Distinct visitors per Vercel — the only visitor figure here that consent refusal and
	 * ad-blocking cannot reduce, because it is counted server-side.
	 */
	vercelVisitors: MetricValue
	/**
	 * How many counted orders actually carried an amount.
	 *
	 * The denominator for average order value. Dividing revenue by the full order count would be
	 * wrong wherever any order lacks a total — at Darden that is 58 of 69, so the average would come
	 * out six times too low. Null when no total field is configured.
	 */
	ordersWithTotal: number | null
	/**
	 * True when Vercel bucketed this range weekly or monthly, so the trend shows GA4 alone.
	 * The chart still renders; the panel says which line is missing and why.
	 */
	vercelDailyUnavailable: boolean
	/**
	 * Vercel minus GA4 pageviews, as a share of Vercel. Positive means GA4 saw less.
	 * Null when either side is unavailable — never computed against a missing operand.
	 */
	shortfallRatio: number | null
	/** GA4 sessions. Context only: a session is not a pageview and is never subtracted from one. */
	ga4Sessions: MetricValue
	/** Orders in range. Ground truth for conversions, shown as context. */
	orders: MetricValue
	/**
	 * How much of reality GA4 appears to be seeing, measured several independent ways.
	 *
	 * The disagreement between the estimates is the useful output, not their average: it turns
	 * "GA4 is missing data" into "GA4 is missing THIS data, for THIS reason".
	 */
	capture: CaptureModel
	/**
	 * Sessions grossed up by the capture rate. Always `estimated`, never `ok` — an inferred figure
	 * must not be readable as a measured one.
	 */
	estimatedSessions: MetricValue
	/**
	 * Subscribed members, per Mailchimp.
	 *
	 * This REPLACES the site's own subscribe event rather than accompanying it. Darden's fires
	 * twice per signup and treats an HTTP 400 — what the provider returns for an address already on
	 * the list — as a success, so the event counts some non-events as conversions. This is the
	 * number that one was approximating badly.
	 */
	audience: MetricValue
	/** Net change in members across the range, where Mailchimp's monthly history covers it. */
	audienceGrowth: MetricValue
	/**
	 * Net change in members since the 1st of the range's first month, with that date. Present when
	 * the range does not begin on the 1st, so `audienceGrowth` cannot be measured but the calendar
	 * months the range overlaps can (UX A14). Absent from routes before 0.81.
	 */
	audienceGrowthSinceMonth?: { value: MetricValue; from: string } | null
	/** Campaigns sent in the range. Empty when Mailchimp is unconfigured. */
	campaigns: EmailCampaign[]
	/**
	 * Every source that reports daily, on one shared set of dates.
	 *
	 * The only view here that can answer whether something we did moved something we care about: a
	 * send date from Mailchimp, traffic from Vercel, behaviour from GA4, money from Sanity.
	 */
	crossSource: CrossSourceDay[]
	/** Dated events to rule through that timeline. */
	timelineEvents: TimelineEvent[]
	/** Revenue across counted orders. Unavailable when the site names no total field. */
	revenue: MetricValue
	/** ISO 4217 code for `revenue`, or null. */
	currency: string | null
	/**
	 * How many orders carried each status, before any status filtering.
	 *
	 * The only place a site's own status vocabulary is visible. Without it an operator cannot
	 * configure `countedStatuses`, and misconfiguring it zeroes every order-derived figure in the
	 * tool with nothing on screen to explain why.
	 */
	orderStatuses: Record<string, number>
	/** Share of sessions that granted consent, where the event exists. */
	consentRate: MetricValue
	/**
	 * Plain-language reading of the measurement, for a non-analyst audience.
	 *
	 * The single owner of the MEASUREMENT narrative is the server, here. The Studio's Overview
	 * verdict owns the BUSINESS line (revenue, orders, traffic) and only cites the shortfall figure;
	 * it does not re-derive this sentence. Before 0.81.0 both sides wrote overlapping measurement
	 * prose and could disagree.
	 */
	interpretation: string
}

/** One day's pageviews from each source. `null` where that source has no figure for the day. */
/**
 * One email campaign, as Mailchimp reports it.
 *
 * Opens are included but should be read with suspicion: Apple Mail Privacy Protection pre-fetches
 * images, so an open is often the mail client rather than a person. Clicks are not inflated that
 * way, which is why the capture estimate uses clicks and not opens.
 */
export interface EmailCampaign {
	title: string
	subject: string
	/** ISO 8601 send time. */
	sentAt: string
	sent: number
	opens: number
	/** Distinct subscribers who clicked. One person, one expected GA4 session. */
	clicks: number
	unsubscribed: number
	/**
	 * Orders placed on the days following this send, from the order book rather than from GA4.
	 *
	 * NOT a claim of causation, and deliberately not GA4's campaign attribution: a foundry's GA4 sees
	 * a fifth of its traffic and its purchase split is withheld at these volumes, whereas the send
	 * time and the order times are both exact. What this counts is what happened afterwards, which is
	 * the honest form of the question a sender is really asking.
	 *
	 * The window runs from the send until the next send or `windowDays`, whichever comes first, so
	 * two sends in one week never claim the same order. Optional: a site whose API route predates
	 * this field omits it.
	 */
	ordersAfter?: number | null
	/** Revenue over the same window, in major units. Null where no order total is configured. */
	revenueAfter?: number | null
	/** How many days the window actually covered — shorter when another send or the range cut it. */
	windowDays?: number
	/** False when the range ended before the window could run its course, so the figures read low. */
	windowComplete?: boolean
}

/**
 * One day, across every source that reports daily.
 *
 * Assembled server-side rather than joined in the panel so the union of dates is computed once and
 * every row is guaranteed to cover the same span — a chart whose rows silently end on different
 * days invites reading a data gap as a fall.
 */
export interface CrossSourceDay {
	date: string
	/** Vercel pageviews. Complete: server-side, so neither consent nor ad-blocking reduces it. */
	vercelPageviews: number | null
	/**
	 * GA4 PAGEVIEWS — the like-for-like counterpart to `vercelPageviews`.
	 *
	 * The timeline's shaded region encodes the difference between these two as an area, so both
	 * sides must be the same unit. It previously shaded `ga4Sessions` beneath a pageview line,
	 * which overstated the loss by the pageviews-per-session ratio — the exact mistake
	 * `measurementHealth`'s own test forbids for the scalar figure.
	 */
	ga4Pageviews: number | null
	/** Orders placed. Exact. */
	orders: number | null
	/** Revenue taken, in major units. Exact where a total field is configured. */
	revenue: number | null
}

/** A dated event to rule through the timeline — currently a campaign send. */
export interface TimelineEvent {
	date: string
	label: string
	detail?: string
}

// ---------------------------------------------------------------------------
// Acquisition
// ---------------------------------------------------------------------------

/** One acquisition source. */
export interface SourceRow {
	/** GA4 `sessionSource` value. */
	source: string
	/** GA4 `sessionDefaultChannelGroup`, e.g. Organic Search. */
	channel: string
	/** GA4 `sessionMedium`, e.g. `cpc` or `organic`. Null when GA4 reported none. */
	medium: string | null
	/** Campaign name, or null for organic and direct traffic where GA4 returns a placeholder. */
	campaign: string | null
	sessions: number
	/** Sessions GA4 counted as engaged, or null when unavailable. */
	engagedSessions: number | null
	/** Engaged over total — the quality signal that stops Display ranking equal to Search. */
	engagementRate: number | null
	/** True when this source is one of the design-industry referrers. */
	designIndustry: boolean
	/** True for GA4's `(not set)` / `(direct)` style buckets, which are not real sources. */
	unattributed: boolean
	/**
	 * Purchases GA4 attributed to this source, or null when it reported none.
	 *
	 * OPTIONAL, like the two below it: a site whose API route predates this field omits it entirely,
	 * and the Studio ships separately from the sites, so that skew is the normal state of this repo
	 * rather than an edge case. Marking it optional makes the compiler enforce what the panel has to
	 * handle at runtime anyway.
	 */
	purchases?: number | null
	/**
	 * This source's share of every purchase GA4 attributed, or null when too few to divide.
	 *
	 * A SHARE, not a rate. GA4's absolute purchase counts are as lossy as the rest of it, but a
	 * roughly uniform loss cancels in a ratio — so the split between channels survives where the
	 * totals do not.
	 */
	revenueShare?: number | null
	/** GA4's own revenue for this row. Read for its SHAPE only — the unit cancels in a share. */
	trackedRevenue?: number | null
	/** Sanity's exact revenue apportioned by `revenueShare`, or null. Estimated, never measured. */
	apportionedRevenue?: number | null
}

/** Where visitors came from. */
export interface AcquisitionData {
	rows: SourceRow[]
	totalSessions: number
	/** Sessions from design-industry referrers, as a share of the total. */
	designIndustryShare: number | null
	/** Sessions GA4 could not attribute, as a share of the total. */
	unattributedShare: number | null
	/** True when GA4 withheld low-count rows, so the tail is shorter than reality. */
	rowsWithheld: boolean
	/**
	 * True when GA4 held more source rows than the query returned.
	 * The shares above are null in that case rather than divided by a partial total.
	 */
	rowsTruncated: boolean
	/** Purchases GA4 attributed to any source at all, across every row it returned. */
	trackedPurchases?: number
	/**
	 * Purchases belonging to the rows actually shown.
	 *
	 * Below `trackedPurchases` whenever a selling source fell outside the top rows by sessions, in
	 * which case the visible shares correctly do not sum to 100.
	 */
	shownPurchases?: number
	/**
	 * Whether the revenue split met its floors and was actually computed.
	 *
	 * The panel gates its explanation on this rather than on purchases existing: with a few tracked
	 * purchases the column is all dashes while a paragraph beneath described how the money had been
	 * split, which is a caption for a thing that is not on screen.
	 */
	splitIsSound?: boolean
	/** Sanity's exact revenue for the window, which the shares are applied to. Null when absent. */
	actualRevenue?: number | null
	/** Sanity's exact order count for the window. Null when absent. */
	actualOrders?: number | null
	/**
	 * How many of `actualOrders` carried no amount, so `actualRevenue` does not cover them.
	 *
	 * The two figures counted different orders and the sentence joined them as if they were one:
	 * "Revenue is US$3,150 from 69 orders" where the money covers eleven. The count was already
	 * computed in `orders.ts` and dropped on the way out.
	 */
	ordersMissingTotal?: number | null
	/**
	 * Where sessions began, busiest first.
	 *
	 * Moved from the journey report. GA4 exposes entries but not exits — the previous `topExitPages`
	 * queried a metric GA4 has never had and was permanently empty — and the entry page answers the
	 * more useful half anyway: paired with a referrer it says which page a source actually delivers
	 * people to, which is a question only this panel can ask.
	 */
	topLandingPages?: LandingPage[]
	/** ISO currency for the apportioned figures, from site config. Null when the site names none. */
	currency?: string | null
	/** The site's origin, e.g. `https://www.dardenstudio.com`, for linking landing paths. Absent on older handlers. */
	siteOrigin?: string | null
	/**
	 * Tagged campaigns, each with untagged traffic from the same place suggested beneath it.
	 *
	 * Undefined on handlers older than 0.83.0, so the panel hides the section; null when GA4 would
	 * not answer the campaign queries, so the panel says so instead.
	 */
	campaigns?: CampaignsData | null
}

/** The Campaigns section of the Acquisition tab. */
export interface CampaignsData {
	/** Every tagged campaign in the range, busiest first. */
	rows: CampaignRow[]
	/** True when GA4 held more traffic rows than it returned, so small sources may be missing. */
	truncated: boolean
	/** True when GA4 held back low-count rows for privacy. */
	withheld: boolean
}

// ---------------------------------------------------------------------------
// Journey
// ---------------------------------------------------------------------------

/** One rung of the funnel. */
export interface JourneyStep {
	key: string
	label: string
	event: string
	count: MetricValue
	/**
	 * Share of the previous measurable step that reached this one.
	 * Null when either end is unavailable — a drop-off across an unmeasured step is meaningless.
	 */
	conversionFromPrevious: number | null
}

/** One landing page and the sessions that began on it. */
export interface LandingPage {
	/** Path including the query string, so a paid landing page is distinguishable from its twin. */
	path: string
	sessions: number
	/** Sessions GA4 counted as engaged, or null when unavailable. */
	engagedSessions: number | null
	/** Engaged over total, or null when there is nothing to divide. */
	engagementRate: number | null
}

/**
 * A successful outcome that is not a licence sale.
 *
 * Kept beside the funnel rather than inside it: an enquiry is an alternative ending, not a later
 * stage, and slotting it into the sequence would imply a visitor passes through it on the way to
 * a purchase.
 */
export interface JourneyOutcome {
	key: string
	label: string
	/** Why this outcome matters, shown beneath the figure. */
	note: string
	count: MetricValue
}

/**
 * The same funnel, for one slice of the audience.
 *
 * GA4's own funnel exploration calls this a breakdown, and it is the question the undivided funnel
 * cannot answer: a single set of rungs averages a foundry's desktop and mobile visitors together,
 * and at Darden those two behave so differently that the average describes neither.
 */
export interface JourneySegment {
	/** The dimension value, e.g. `mobile`. */
	key: string
	/** The value as shown, e.g. `Mobile`. */
	label: string
	/**
	 * This slice's rungs.
	 *
	 * Only the steps GA4 answered for this slice, which may be fewer than the whole funnel's — a
	 * segment that never reached step three has three fewer rungs, not three zeroes.
	 */
	steps: JourneyStep[]
}

/** How far visitors get. Per-step totals, never an observed path. */
export interface JourneyData {
	steps: JourneyStep[]
	/**
	 * The funnel split by device, when GA4 answered a tracked one.
	 *
	 * Optional: absent under the independent-totals fallback, where there is no funnel to split,
	 * and absent from any route that predates this field.
	 */
	segments?: JourneySegment[]
	/** What the segments are split by, in words the panel can print. */
	segmentDimension?: string
	// `topLandingPages` moved to AcquisitionData. A landing page is where a visitor ARRIVED, which
	// is the same question as where they came from and the same grain as the traffic-sources table
	// — one row per entry point, ranked by sessions, with the identical engagement column. It sat
	// here only because GA4 returned it on the journey query.
	/** Conversions that are not a sale — enquiries, subscribes, trial downloads. */
	outcomes: JourneyOutcome[]
	/**
	 * How the step figures were obtained.
	 *
	 * `sequence` is a tracked, closed funnel from runFunnelReport: each step counts users who got
	 * there having completed the earlier ones. `independent-totals` is the fallback, where each
	 * step is its own count and a visitor at one is not necessarily the visitor at the next. The
	 * two must not be described the same way.
	 */
	measurement: 'sequence' | 'independent-totals'
	/** True only for the independent-totals fallback. A tracked funnel is not an approximation. */
	approximate: boolean
	/** Why it is approximate, in words the panel can show directly. */
	approximationNote: string
	/**
	 * Set when this site records purchases on the server after payment, so Google Analytics links
	 * few of them to a visit and the Purchased step reads far below real orders. The sentence is
	 * printed beside that step. Absent on routes before 0.81.0, which sent it only as a notice.
	 */
	purchaseNote?: string | null
	/** Counted orders in this range, from the order book, to print beside the Purchased step. Null when unread. */
	ordersInRange?: number | null
}

// ---------------------------------------------------------------------------
// Typeface interest
// ---------------------------------------------------------------------------

/** One family's interest figures. */
/** One licence tier at one term, as orders record it. */
export interface LicenceTierRow {
	/** Licence type, e.g. Desktop. */
	type: string
	/** Tier label as shown at checkout, e.g. "1–5 users". */
	tier: string
	/** The tier's rung on the price ladder, so the panel can read them in order rather than by size. */
	tierValue: number
	/** Term label, e.g. "1 year" or "Perpetual". */
	term: string
	orders: number
	/** Revenue apportioned to this row, or null when no total field is configured. */
	revenue: number | null
}

/** What the order book says about the catalogue's styles. */
export interface StyleDemandData {
	/** Every weight licensed, busiest first. */
	weights: Array<{ weight: string; licences: number; families: number }>
	/** Style licences per family, so one family carrying the catalogue is visible. */
	familyLicences: Record<string, number>
	orders: number
	/** Orders licensing exactly one style — the pick-one buyer. */
	singleStyleOrders: number
	licences: number
}

/** The library measured against the order book. */
export interface LibraryCoverageData {
	styles: number
	everLicensed: number
	/** Families that have sold nothing: unreleased rather than unwanted, and not evidence. */
	unreleased: Array<{ family: string; styles: number }>
	/** Styles never licensed in families that DO sell. */
	gaps: Array<{ family: string; styles: number }>
}

export interface TypefaceInterestRow {
	typeface: string
	viewed: MetricValue
	tested: MetricValue
	bought: MetricValue
	/**
	 * Revenue attributed to this family, apportioned evenly across the families on each order.
	 * Unavailable when the site names no order total field.
	 */
	revenue: MetricValue
	/** Tested divided by viewed. Null unless both are real numbers. */
	testRate: number | null
	/**
	 * Orders over distinct viewers. The ratio a foundry acts on: it sorts the catalogue into
	 * families that are looked at and do not sell, which is where a pricing or specimen-page
	 * problem shows up. Null when either side is unavailable.
	 */
	buyRate: number | null
}

/** Viewed, tested and bought, by family. */
export interface TypefaceInterestData {
	rows: TypefaceInterestRow[]
	/** Stated in the response so the UI cannot omit it. */
	interpretationNote: string
	/** True when GA4 withheld low-count rows, so quiet families may be missing entirely. */
	rowsWithheld: boolean
	/**
	 * Orders and revenue by licence type, tier and term.
	 *
	 * Sanity-only and therefore exact — the one figure on this panel that survives whatever GA4 is
	 * doing. Empty on a site whose orders do not record tiers.
	 */
	licences: LicenceTierRow[]
	/** GA4's row cap was reached, so families past it are missing rather than idle. */
	rowsTruncated: boolean
	/** Whether the revenue column is an apportionment rather than a measured per-family value. */
	revenueIsApportioned: boolean
	/**
	 * Money from orders that resolve to no family in this catalogue.
	 *
	 * Without it the column sums to less than the range's revenue and nothing on screen says why —
	 * which is the reason `orders.ts` computes the figure, in a comment, before this dropped it.
	 */
	unattributedRevenue?: number | null
	/** Orders in this range carrying no amount, so the revenue column does not cover them. */
	ordersMissingTotal?: number | null
	/**
	 * Which styles the order book licensed, pooled across the WHOLE history rather than this range.
	 *
	 * Absent where the site does not name a font type, or where orders do not resolve to styles.
	 */
	styleDemand?: StyleDemandData | null
	/** The library measured against that history. Absent for the same reasons. */
	libraryCoverage?: LibraryCoverageData | null
	/** ISO 4217 code for the revenue column, or null when revenue is unavailable. */
	currency: string | null
}

// ---------------------------------------------------------------------------
// Report name to data shape
// ---------------------------------------------------------------------------

/**
 * Which data shape each report name carries.
 *
 * The Studio cast every envelope to `never` before handing it to a panel, which erased the pairing
 * between a report name and its shape — a panel could be given another report's data and type-check.
 * One map, read through `reportDataFor`, keeps that pairing in the types.
 */
export interface ReportDataMap {
	'measurement-health': MeasurementHealthData
	acquisition: AcquisitionData
	journey: JourneyData
	'typeface-interest': TypefaceInterestData
	diagnostics: DiagnosticReport
}
