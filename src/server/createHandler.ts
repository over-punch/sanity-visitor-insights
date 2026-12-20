/**
 * The mountable Next.js API-route handler.
 *
 * Ships from this package rather than being copy-pasted into each site so the three foundries
 * cannot drift apart: a fix applied here reaches all of them on a version bump, instead of being
 * applied to one repo and forgotten in the other two. A consuming site's route is then:
 *
 *   // pages/api/visitor-insights/[report].js
 *   import { createVisitorInsightsHandler } from '@overpunch/sanity-visitor-insights/server'
 *   export default createVisitorInsightsHandler({ config: mySiteConfig })
 *
 * Credentials are read from the environment inside this module and never leave the server.
 */

import {
	COMPARED_REPORTS as SHARED_COMPARED_REPORTS,
	CONTRACT_VERSION,
	isReportName,
	type ReportName,
	type DateRange,
	type RangeKey,
	type ReportEnvelope,
	type SourceName,
	type SourceStatus,
} from '../types'
import { assertValidSiteConfig, caveatsFor, readsAsDeveloperNote, type SiteAnalyticsConfig } from '../core/siteConfig'
import { coverageNotices } from '../core/cutover'
import { type ComparisonBasis, previousRange, provisionalDates, resolveCustomRange, resolveRange, provisionalNotice } from '../core/ranges'
import { applyCors, requireStudioUser, type HandlerRequest, type HandlerResponse } from './studioAuth'
import { createGa4Client, type Ga4Client } from './ga4'
import { createVercelClient, type VercelClient } from './vercel'
import { createMailchimpClient, type MailchimpClient } from './mailchimp'
import { parseServiceAccountKey } from './googleAuth'
import { cacheKey, withCache, DEFAULT_TTL_MS } from './cache'
import { countOrders, orderQueryOptions, type SanityQueryClient } from './orders'
import { measurementHealth } from './reports/measurementHealth'
import { acquisition } from './reports/acquisition'
import { journey } from './reports/journey'
import { typefaceInterest } from './reports/typefaceInterest'
import { runDiagnostics } from './diagnostics'
import { JOURNEY_STEPS } from './reports/journey'

/** Environment variables this handler reads. Names are fixed so all three sites match. */
export const ENV_VARS = {
	/** Service-account JSON (raw or base64) with Viewer on the GA4 property. */
	googleServiceAccount: 'VISITOR_INSIGHTS_GA4_SERVICE_ACCOUNT',
	/** Vercel API token with read access to the project. */
	vercelToken: 'VISITOR_INSIGHTS_VERCEL_TOKEN',
	/**
	 * Mailchimp Marketing API key. Reuses the site's existing variable rather than introducing a
	 * VISITOR_INSIGHTS_ prefixed one — the sites already have it, and a second copy of a credential
	 * is a second thing to rotate and a second thing to get out of step.
	 */
	mailchimpKey: 'MAILCHIMP_API_KEY',
	/** The audience to report on. Also already present on the sites that have Mailchimp. */
	mailchimpList: 'MAILCHIMP_MAILING_LIST_ID',
	/** Master switch. Must be truthy for the route to answer at all. See isEnabled. */
	enabled: 'VISITOR_INSIGHTS_ENABLED',
} as const

/**
 * Values that read as "off". Everything else, including any code or word an operator picks, is on.
 *
 * Deliberately an explicit opt-in, unlike the sales portal's `SALES_PORTAL_ENABLED`, which is on
 * unless the value is the string "false". A site that has not been configured for visitor insights
 * should not start serving analytics because someone installed the package and mounted the route —
 * the credentials are read from the environment, and the failure mode of defaulting to on is a
 * live endpoint nobody decided to switch on.
 */
const OFF_VALUES = new Set(['', 'false', '0', 'off', 'no', 'disabled'])

/**
 * Whether the route is switched on for this deployment.
 *
 * @param raw - the environment variable's value, or undefined when it is unset
 */
export function isEnabled(raw: string | undefined): boolean {
	if (raw === undefined) return false
	return !OFF_VALUES.has(raw.trim().toLowerCase())
}

/** Options for building a handler. */
export interface HandlerOptions {
	/** This site's description of itself. */
	config: SiteAnalyticsConfig
	/**
	 * Sanity client used for order counts. Supply the site's existing server-side client so this
	 * package does not need its own Sanity credentials.
	 */
	sanityClient?: SanityQueryClient
	/** Sanity project id used to verify Studio tokens. Defaults to `SANITY_STUDIO_PROJECT_ID`. */
	sanityProjectId?: string
	/** Cache lifetime for report responses. */
	cacheTtlMs?: number
	/**
	 * Override the environment variable NAMES this handler reads, e.g. to share one deployment
	 * between two Studios. Values still come from the environment; only the names change.
	 */
	env?: Partial<Record<keyof typeof ENV_VARS, string>>
}

/** Reports that cannot answer anything without GA4. */
const GA4_REPORTS: ReportName[] = ['acquisition', 'journey', 'typeface-interest']

/**
 * The roles a handler enforces.
 *
 * Fail closed. With no `roles` in the config, any signed-in Studio user — a contributor, a guest
 * editor — could read order-derived figures by calling the route with their own session. When the
 * handler can read orders and the site has said nothing, only administrators get in, and the
 * server says so loudly at start-up. `roles: []` is the explicit way to allow every signed-in user.
 *
 * @param config - the site config
 * @param readsOrders - whether a Sanity client was supplied, so order figures are reachable
 */
export function effectiveRoles(config: SiteAnalyticsConfig, readsOrders: boolean): readonly string[] {
	if (config.roles) return config.roles
	return readsOrders ? ['administrator'] : []
}

/**
 * Reports that render a period-over-period delta, and therefore pay for a second window.
 *
 * Deliberately a short list rather than "everything except diagnostics". Journey and typeface
 * interest are the two most expensive reports and neither draws a delta; running them twice bought
 * nothing and doubled the concurrent-request load on a property capped at ten.
 */
export const COMPARED_REPORTS: readonly ReportName[] = SHARED_COMPARED_REPORTS

/** Valid range keys, as an allow-list for the query parameter. */
const RANGE_KEYS: RangeKey[] = ['week', 'month', 'quarter', 'year', 'custom']

/** Read a query parameter that may arrive as a string or an array. */
function param(req: HandlerRequest, name: string): string | undefined {
	const raw = req.query?.[name]
	return Array.isArray(raw) ? raw[0] : raw
}

/**
 * Build the API-route handler for a site.
 *
 * @param options - the site config and its Sanity client
 * @returns a Next.js Pages Router API handler
 */
export function createVisitorInsightsHandler(options: HandlerOptions) {
	// Fail at construction rather than per-request, so a misconfiguration surfaces on deploy.
	assertValidSiteConfig(options.config)

	const config = options.config
	const ttl = options.cacheTtlMs ?? DEFAULT_TTL_MS
	const env = { ...ENV_VARS, ...options.env }
	const roles = effectiveRoles(config, Boolean(options.sanityClient))
	// Caveats are read by staff. One written for a developer is said once, at start-up, in the log.
	for (const caveat of config.caveats ?? []) {
		const text = typeof caveat === 'string' ? caveat : caveat?.text ?? ''
		if (readsAsDeveloperNote(text)) {
			console.warn(`Visitor insights: a caveat for "${config.siteId}" reads as a developer note, and staff will see it: "${text.slice(0, 60)}…"`)
		}
	}
	if (!config.roles) {
		console.warn(
			roles.length > 0
				? `Visitor insights: no roles configured for "${config.siteId}" — defaulting to [${roles.join(', ')}]. Set config.roles to choose explicitly.`
				: `Visitor insights: no roles configured for "${config.siteId}" — any signed-in Studio user can read these reports.`,
		)
	}

	return async function handler(req: HandlerRequest, res: HandlerResponse): Promise<void> {
		// Per-person figures: never in a shared cache, whatever the outcome below.
		res.setHeader('Cache-Control', 'private, no-store')
		if (applyCors(req, res, config.allowedStudioOrigins ?? [])) return

		// After CORS so the Studio's fetch can actually read this response rather than failing the
		// preflight, and before auth so a switched-off site does no Sanity or GA4 work at all.
		// 503 rather than 404: the route exists and is expected to come back. The variable's name
		// goes to the server log, not to whoever asked — the caller is not yet authenticated.
		if (!isEnabled(process.env[env.enabled])) {
			console.warn(`Visitor insights: switched off — set ${env.enabled} to enable.`)
			res.status(503).json({
				error: 'Analytics is switched off for this site.',
				disabled: true,
				retryable: false,
			})
			return
		}

		if (req.method !== 'GET') {
			res.status(405).json({ error: 'Method not allowed' })
			return
		}

		const sanityProjectId = options.sanityProjectId ?? process.env.SANITY_STUDIO_PROJECT_ID ?? ''
		const user = await requireStudioUser(req, res, sanityProjectId, roles)
		if (!user) return

		// Strict allow-list. The report name selects from a fixed set and is never used to build
		// an upstream request path or to look up code dynamically.
		const reportName = param(req, 'report')
		if (!isReportName(reportName)) {
			res.status(400).json({ error: 'Unknown report' })
			return
		}

		const rangeKey = param(req, 'range') ?? 'week'
		if (!RANGE_KEYS.includes(rangeKey as RangeKey)) {
			res.status(400).json({ error: 'Unknown range' })
			return
		}

		// Ranges are anchored to the GA4 property's timezone so all three sources agree on
		// where a day begins. Falls back to UTC only when GA4 is not configured at all.
		const timezone = config.ga4?.timezone ?? 'UTC'

		// A custom range carries its own dates and is validated before it can reach GA4. An
		// inverted or future range returns an empty report rather than an error, which would
		// render as a site with no traffic — so it is refused here with a reason the reader can
		// act on, not passed through.
		let range: DateRange
		if (rangeKey === 'custom') {
			const resolved = resolveCustomRange(
				param(req, 'start') ?? '',
				param(req, 'end') ?? '',
				timezone,
			)
			if ('error' in resolved) {
				res.status(400).json({ error: resolved.error })
				return
			}
			range = resolved.range
		} else {
			range = resolveRange(rangeKey as Exclude<RangeKey, 'custom'>, timezone)
		}

		const sources: Partial<Record<SourceName, SourceStatus>> = {}

		const serviceAccount = parseServiceAccountKey(process.env[env.googleServiceAccount])
		let ga4: Ga4Client | null = null
		if (!config.ga4) {
			sources.ga4 = { status: 'unconfigured' }
		} else if (!serviceAccount) {
			console.warn(`Visitor insights: ${env.googleServiceAccount} is missing or unparseable.`)
			sources.ga4 = { status: 'error', message: 'Google Analytics is not connected yet (developer setup).' }
		} else {
			ga4 = createGa4Client(config.ga4.propertyId, serviceAccount, { hostnames: config.ga4.hostnames, serverSentEvents: config.ga4.serverSentEvents })
			sources.ga4 = { status: 'ok' }
		}

		const vercelToken = process.env[env.vercelToken]
		let vercel: VercelClient | null = null
		if (!config.vercel) {
			sources.vercel = { status: 'unconfigured' }
		} else if (!vercelToken) {
			console.warn(`Visitor insights: ${env.vercelToken} is missing.`)
			sources.vercel = { status: 'error', message: 'Vercel page counts are not connected yet (developer setup).' }
		} else {
			vercel = createVercelClient(config.vercel.projectId, vercelToken, config.vercel.teamId)
			sources.vercel = { status: 'ok' }
		}

		const sanity = options.sanityClient ?? null
		sources.sanity = sanity ? { status: 'ok' } : { status: 'unconfigured' }

		const mailchimpKey = process.env[env.mailchimpKey]
		const mailchimpList = process.env[env.mailchimpList]
		let mailchimp: MailchimpClient | null = null
		if (!config.mailchimp) {
			sources.mailchimp = { status: 'unconfigured' }
		} else if (!mailchimpKey || !mailchimpList) {
			console.warn(`Visitor insights: ${env.mailchimpKey} or ${env.mailchimpList} is missing.`)
			sources.mailchimp = { status: 'error', message: 'Mailchimp is not connected yet (developer setup).' }
		} else {
			mailchimp = createMailchimpClient(mailchimpKey, mailchimpList)
			// A key with no datacenter suffix is an OAuth token or a typo. Caught here, it names
			// itself; left alone it fails per-request as an unresolvable hostname.
			sources.mailchimp = mailchimp
				? { status: 'ok' }
				: { status: 'error', message: 'Mailchimp is not connected correctly (developer setup).' }
		}

		// The reader's chosen baseline. Same cost either way — one comparison window — so the only
		// thing that changes is which question the arrows answer.
		const basisParam = param(req, 'compare')
		const basis: ComparisonBasis = basisParam === 'same-period-last-year'
			? 'same-period-last-year'
			: 'previous-period'
		const wantsComparison = COMPARED_REPORTS.includes(reportName)

		// A report that needs GA4 on a site without it is a setup state, not a failure: answered
		// with a plain sentence and no retry, rather than a 502 and a "Try again" that can never work.
		if (!ga4 && GA4_REPORTS.includes(reportName)) {
			res.status(409).json({
				error: sources.ga4?.status === 'unconfigured'
					? 'Google Analytics is not set up for this site, so this tab has nothing to show. The Overview tab still shows your orders.'
					: 'Google Analytics is not connected yet, so this tab has nothing to show. A developer needs to finish the setup; the Overview tab still shows your orders.',
				unavailableSource: 'ga4',
				retryable: false,
			})
			return
		}

		try {
			// The basis is part of the key. Two bases produce different comparison windows for the
			// same report and range, so without it the second reader to ask is served the first
			// reader's baseline — deltas against last month, labelled as against last year.
			// Only reports that draw a delta vary by basis; keying the others on it stored two copies
			// of one answer.
			const key = cacheKey(['vi', config.siteId, reportName, range.key, range.start, range.end, wantsComparison ? basis : ''])

			const envelope = await withCache<ReportEnvelope<unknown>>(key, ttl, async () => {
				// The report's own notices first — they explain THIS tab's figures — then the
				// processing-lag note, then the site's standing notes. The Studio shows two before
				// folding the rest, and site notes used to come first, so on every tab the tab's own
				// explanation (the purchase note, the orders with no amount) sat behind the fold.
				const notices: string[] = []

				// The comparison window runs concurrently, so it costs quota but almost no latency.
				// Its notices are discarded on purpose: they describe the previous window, and
				// mixing them into this one's caveat list would attribute a cutover or a sampling
				// warning to the wrong period.
				//
				// Only the reports that actually RENDER a delta pay for one. It used to run for all
				// four non-diagnostics reports while the Studio passed the result to exactly one
				// panel, so journey — the most expensive report in the package, three GA4 calls —
				// cost six and discarded half, against a property whose concurrency ceiling is ten.
				const priorRange = previousRange(range, basis)
				const [data, priorResult] = await Promise.all([
					runReport(reportName, { config, range, ga4, vercel, sanity, mailchimp, notices }),
					!wantsComparison
						? Promise.resolve(null)
						: runReport(reportName, { config, range: priorRange, ga4, vercel, sanity, mailchimp, notices: [] })
							.catch((e) => {
								// A failed comparison must not fail the report. Absent reads as
								// "no comparison available", which is true, rather than "no change".
								console.warn(`Visitor insights: comparison window failed for "${reportName}":`, (e as Error).message)
								return null
							}),
				])

				const provisional = provisionalNotice(range)
				if (provisional) notices.push(provisional)
				// Only the site notes that qualify this report's figures.
				notices.push(...caveatsFor(config.caveats, reportName))

				return {
					contractVersion: CONTRACT_VERSION,
					report: reportName,
					range,
					sources,
					notices,
					data,
					...(priorResult !== null
						? {
							comparison: {
								range: priorRange,
								data: priorResult,
								// Whether this window's tail is still settling. The current range ends
								// today, so its last two days are unprocessed while the prior window is
								// complete — which biased every GA4 delta downwards by up to two
								// sevenths on the Week range, permanently, on the range most likely to
								// be read. The panel marks the delta rather than hiding it, because
								// the number is still directional and suppressing it entirely would
								// lose the signal this feature exists to carry.
								provisional: provisionalDates(range).length > 0,
							basis,
							},
						}
						: {}),
				}
			}, (envelope) => {
				/*
				 * A degraded answer is cached for seconds, not minutes.
				 *
				 * A GA4 429 or a Vercel blip is caught inside the report and returned as an envelope
				 * of `unavailable` values — a normal return, stored as a success. The panel then stayed
				 * blank for the full window and no refresh could clear it, because the key does not
				 * vary with the outcome. Twenty seconds is still enough to stop a reload storm while
				 * letting the next look find the source recovered.
				 */
				/*
				 * The OUTCOME, not the configuration.
				 *
				 * `sources` is built once from config and env before any report runs, and no report
				 * mutates it — so this was a constant per deployment, and wrong in both directions. A
				 * GA4 429 is caught inside the report and returned as unavailable metrics while
				 * `sources.ga4` still reads ok, so the failure this was written to catch was cached
				 * for the full window exactly as before. And a site that simply has no Mailchimp
				 * reports that source as unconfigured forever, so every healthy load on TDF was cached
				 * for twenty seconds instead of five minutes — fifteen times the GA4 fan-out against a
				 * property with a ten-concurrent ceiling, defeating the quota guard this cache exists
				 * to provide.
				 *
				 * A source that failed says so in the metrics it could not produce, which is the only
				 * signal that reflects what actually happened on this request.
				 */
				return sourceFailed(envelope.data) ? Math.min(ttl, 20_000) : ttl
			})

			res.status(200).json(envelope)
		} catch (e) {
			// Upstream messages can echo request detail, so only a generic message crosses the wire.
			console.error(`Visitor insights: report "${reportName}" failed:`, (e as Error).message)
			res.status(502).json({
				error: 'This report could not be loaded just now. Try again in a minute; if it keeps failing, a developer can check the server log.',
				report: reportName,
				retryable: true,
			})
		}
	}
}

/** Arguments shared by every report. */
interface RunContext {
	config: SiteAnalyticsConfig
	range: DateRange
	ga4: Ga4Client | null
	vercel: VercelClient | null
	sanity: SanityQueryClient | null
	mailchimp: MailchimpClient | null
	notices: string[]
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

/** Dispatch to a report by name. A plain switch, so the set of reachable code paths is closed. */
async function runReport(report: string, ctx: RunContext): Promise<unknown> {
	const { config, range, ga4, vercel, sanity, mailchimp, notices } = ctx

	switch (report) {
		case 'measurement-health':
			return measurementHealth({ config, range, ga4, vercel, sanity, mailchimp, notices })

		case 'acquisition': {
			if (!ga4) throw new Error('GA4 is required for the acquisition report')
			// Sanity's exact figures ride along, so the panel can apportion a real total across
			// GA4's attribution split rather than reporting GA4's own lossy money.
			// A failure here is SAID. It was swallowed to null with no log, no notice and no change to
			// the reported source status — and null coverage is treated as passing by the split's
			// own gate, so a Sanity outage silently switched off the over-attribution guard and the
			// revenue split rendered as sound on a double-firing tag.
			// Started, not awaited: the order count runs alongside acquisition's GA4 calls.
			const actuals = sanity && config.orders
				? countOrders(sanity, orderQueryOptions(config.orders, range)).then(
					(counted) => ({ revenue: counted.revenue, orders: counted.total, ordersMissingTotal: counted.ordersMissingTotal }),
					(e: Error) => {
						console.error('Visitor insights: order counts unavailable for acquisition:', e.message)
						notices.push('Your orders could not be read for this range, so revenue cannot be split by channel and the check on Google Analytics over-counting could not run.')
						return null
					},
				)
				: null
			// The gap travels with them. `revenue` sums only orders carrying an amount while `total`
			// counts all of them, so the two describe different sets of orders.
			return acquisition({ config, range, ga4, notices, actuals })
		}

		case 'journey': {
			if (!ga4) throw new Error('GA4 is required for the journey report')
			notices.push(...coverageNotices(config.eventCutovers, JOURNEY_STEPS.map((s) => s.event), range))
			// The order book's count rides along, so the Purchased step can be read against real
			// orders where Google Analytics links few purchases to a visit. A failure costs only that.
			const ordersInRange = sanity && config.orders
				? countOrders(sanity, orderQueryOptions(config.orders, range)).then(
					(counted) => counted.total,
					(e: Error) => {
						console.error('Visitor insights: order count unavailable for journey:', e.message)
						return null
					},
				)
				: null
			return journey(config, ga4, range, notices, ordersInRange)
		}

		case 'diagnostics':
			// Deliberately tolerates missing sources: its whole job is to report what is absent.
			return runDiagnostics({ config, ga4, vercel, sanity })

		case 'typeface-interest':
			if (!ga4) throw new Error('GA4 is required for the typeface-interest report')
			return typefaceInterest({ config, range, ga4, sanity, notices })

		default:
			throw new Error(`Unhandled report: ${report}`)
	}
}
