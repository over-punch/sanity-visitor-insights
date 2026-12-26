/**
 * Per-site adapter configuration.
 *
 * The three foundries differ in ways that cannot be abstracted away: different GA4 event coverage,
 * different order schemas, different flows that exist on one site and not another. Rather than
 * branching on a site id inside the reports — which would mean editing this package to onboard a
 * fourth foundry — each site describes itself through this config and the reports stay generic.
 */

import type { EventCutover } from './cutover'
import { isReportName, type ReportName } from '../types'

/** GA4 connection for one site. */
export interface Ga4Config {
	/** Numeric GA4 property id. NOT the `G-XXXXXXX` measurement id, which is the client-side one. */
	propertyId: string
	/** IANA timezone the property is configured with. Every range is anchored to this. */
	timezone: string
	/**
	 * Hostnames belonging to this site. When set, every GA4 report is restricted to them.
	 *
	 * This exists because a GA4 property is not necessarily one website. Darden's property also
	 * receives `impactsport.ca`, an unrelated business, which contributed 68 of 389 sessions in a
	 * sample week — inside the headline session count, inside both percentages computed from it,
	 * and inside the funnel's entry rung. Without this, the tool silently reports two businesses
	 * added together and calls the total one site.
	 *
	 * Staging and legacy hosts belong here too, or are deliberately left out to exclude them.
	 * Omit entirely to accept every hostname, which is the old behaviour.
	 */
	hostnames?: readonly string[]
	/**
	 * Events this site sends from its server (Measurement Protocol) rather than the browser.
	 * Their hits carry no hostname, so they are kept when `hostnames` filters everything else.
	 * Defaults to `['purchase']`; `[]` keeps the strict filter.
	 */
	serverSentEvents?: readonly string[]
	/**
	 * Whether the site's server-sent purchase carries the visitor's browser GA client id (and
	 * ideally session id). Until it does, a server-sent purchase cannot join the visitor's session,
	 * so the journey funnel's Purchased step reads low and the panel says so.
	 *
	 * An ISO date (`YYYY-MM-DD`, the day the change went live) is the better form: the note is kept
	 * for any window starting before that day, since purchases from before it still cannot join.
	 * `true` drops the note for every window. Anything else keeps it.
	 */
	purchaseJoinsSession?: boolean | string
	/**
	 * Opt in to sending the order number as the GA4 purchase `transaction_id`, so GA4 purchases can
	 * be reconciled one-to-one against orders. Off by default: it makes GA4's behavioural data
	 * joinable to customer records, which the site's privacy notice must cover. Without it the
	 * diagnostics recommend an opaque per-order id instead.
	 */
	joinPurchasesToOrders?: boolean
}

/** Vercel Web Analytics connection for one site. */
export interface VercelConfig {
	projectId: string
	teamId?: string
}

/** Where to count orders, and what they are called on this site. */
export interface OrdersConfig {
	/** Document type holding orders. */
	documentType: string
	/**
	 * Field holding the typeface references on an order, if the site has one.
	 * Null where orders do not resolve to typefaces in a usable way.
	 */
	typefacesField: string | null
	/**
	 * Document type describing ONE STYLE — a weight, a width, an italic.
	 *
	 * Opt-in, and absent means the style section simply does not draw. Every order already records
	 * the individual styles it licensed under `typefaces[].fonts[]`; this names the document those
	 * references point at, so the library can be measured against them.
	 */
	fontType?: string | null
	/**
	 * GROQ filter appended to exclude non-typeface orders, e.g. merch-only orders on Darden.
	 * Merch inflates a family's apparent purchase count if not excluded.
	 */
	excludeFilter?: string
	/**
	 * Field holding the order's status. Defaults to `orderStatus`.
	 *
	 * The status is always read and always reported as a breakdown, even when nothing is filtered
	 * on it — an operator cannot configure `countedStatuses` without first seeing what vocabulary
	 * their own orders actually use.
	 */
	statusField?: string
	/**
	 * Statuses that count as a real sale. Orders with any other status are excluded from every
	 * figure and reported separately as an excluded count.
	 *
	 * Omit to count every order regardless of status, which is the old behaviour and means test,
	 * failed, pending and refunded orders are all counted as sales. At seven orders a quarter one
	 * test order is a 14% error, so leaving this unset is rarely right once the vocabulary is known.
	 */
	countedStatuses?: readonly string[]
	/**
	 * Field holding the order's total, e.g. `total` or `amountPaid`. A number, in major units.
	 *
	 * Revenue was originally excluded from this package on the grounds that it reports behaviour
	 * and the sales portal reports sales. That was the wrong line: an order total is not a customer
	 * field, and without it a $30 web licence and a $400 multi-seat desktop licence are the same
	 * integer — so nothing in the tool can be ranked by what it is worth. The PII rule is unchanged
	 * and still enforced by the projection allow-list; only the value crosses over.
	 */
	totalField?: string
	/**
	 * True when `totalField` holds minor units (cents) rather than major units (dollars).
	 *
	 * Darden's `amountCharged` is the Stripe capture in integer minor units, deliberately, because
	 * it is the one figure that reconciles against Stripe. Reading it as dollars would report every
	 * revenue figure a hundred times too large — a number wrong enough to be obvious once, and
	 * quietly wrong forever in a ratio.
	 */
	totalInMinorUnits?: boolean
	/**
	 * ISO 4217 code revenue is reported in, e.g. `USD`. Used for formatting, and — when
	 * `currencyField` is named — to keep orders paid in another currency out of revenue.
	 */
	currency?: string
	/**
	 * Path, inside one entry of `typefacesField`, to the typeface reference. Defaults to `typeface`,
	 * the shape all three foundries use (`{ typeface: ref, fonts[], licence tiers }`). Set to null
	 * when `typefacesField` is a plain array of references.
	 */
	typefaceRefPath?: string | null
	/**
	 * Field holding tax INCLUDED in `totalField`, same units. Netted out of revenue when named, so
	 * revenue is what the foundry keeps rather than what a government collects.
	 */
	taxField?: string
	/** Field holding the amount refunded on the order, same units. Netted out of revenue when named. */
	refundedField?: string
	/**
	 * Field holding each order's ISO 4217 currency code. When named, orders whose currency differs
	 * from `currency` are counted as orders but kept out of revenue, rather than summed as if every
	 * currency were the same.
	 */
	currencyField?: string
	/**
	 * Licence tier fields on each typeface entry of an order, mapped to the licence type they mean.
	 *
	 * Darden: `{ licenseDesktop: 'Desktop', licenseWeb: 'Web', licenseApp: 'App', licenseFluid: 'Fluid' }`.
	 * Each names an object of `{ value, label, yearsValue, yearsLabel }`, so an order already records
	 * both the tier bought and the term it was bought for — the two variables in the pricing
	 * question — while the tool reported a purchase as one undifferentiated event.
	 *
	 * Omit on a site whose orders do not carry tiers; the licence report then reports as
	 * unavailable rather than empty.
	 */
	licenceFields?: Record<string, string>
	/**
	 * The sub-field names inside each licence tier object, when they differ from Darden's
	 * `{ value, label, yearsValue, yearsLabel }`. Omit to use those.
	 */
	licenceTierShape?: Partial<LicenceTierShape>
}

/** The sub-fields of one licence tier object on an order. */
export interface LicenceTierShape {
	/** The tier's rung number; 0 or absent means the type was not bought. */
	value: string
	/** The tier's label as shown at checkout. */
	label: string
	/** The term in years, numeric. */
	termValue: string
	/** The term's label, e.g. "Perpetual". */
	termLabel: string
}

/**
 * Which of this site's events carry a given meaning.
 *
 * Sites do not converge on one name. TDF already emits five distinct type-tester events
 * (`variable_font_change`, `variable_style_change`, `style_change`, `feature_change`,
 * `opentype_feature`) and has done for a long time; inventing a `tester_engaged` for it would
 * discard that history and measure the same thing twice. Each entry is a list, and the counts are
 * summed, so a site can map several of its own events onto one concept.
 */
export interface EventNameMap {
	/** Events that count as genuine type-tester engagement — a change from the default state. */
	tester?: string[]
	/** Events fired when a visitor grants analytics consent. */
	consent?: string[]
	/**
	 * Events fired when a visitor submits a custom-typeface or licensing enquiry.
	 *
	 * A commission is worth many multiples of a licence, so an enquiry is the most valuable action
	 * on these sites. Darden has fired `enquiry_submit` throughout and no report read it, which
	 * meant the tool gave the $30 path six funnel rungs and the four-figure path none — and scored
	 * the enquiry-led visitor as a drop-off.
	 */
	enquiry?: string[]
	/** Events fired when a visitor joins the mailing list — the only audience a foundry owns. */
	subscribe?: string[]
	/** Events fired when a visitor downloads a trial font or a specimen PDF. */
	assetDownload?: string[]
}

/** One site's complete description of itself. */
export interface SiteAnalyticsConfig {
	/** Stable machine id, e.g. `darden`. */
	siteId: string
	/** Human label shown in the Studio UI. */
	label: string
	/** Null when GA4 is not wired up for this site — reports degrade rather than fail. */
	ga4: Ga4Config | null
	/** Null when Vercel Web Analytics is unavailable, e.g. on a plan tier without API access. */
	vercel: VercelConfig | null
	orders: OrdersConfig
	/**
	 * Whether this site has a Mailchimp audience worth reporting on.
	 *
	 * A flag, not credentials: the key and list id come from the environment like every other
	 * secret. TDF has no Mailchimp at all, so it omits this and the source reports as unconfigured
	 * rather than erroring on every request.
	 */
	mailchimp?: { enabled: true }
	/**
	 * When each GA4 event began firing here. Events absent from this map report as `unknown_event`,
	 * which is the honest answer for a flow the site does not have — distinct from `not_instrumented`,
	 * which implies it is merely pending.
	 */
	eventCutovers: Record<string, EventCutover>
	/**
	 * This site's own names for the events the reports look for. Omit to use the defaults.
	 * Names listed here must also appear in `eventCutovers`, or they report as unknown events.
	 */
	eventNames?: EventNameMap
	/**
	 * Known measurement quirks for this site, shown as notes under the reports.
	 *
	 * Some differences between sites are semantic and cannot be normalised away — MCKL and TDF fire
	 * `add_to_cart` on every selection change rather than on a discrete cart action, so their cart
	 * step counts a different act from a site that fires it once. Stating that beside the figure is
	 * the only honest option; silently comparing them is not.
	 *
	 * READ BY STAFF, not developers: write each one in plain words, with no event names, tag names
	 * or HTTP codes (keep those in a code comment beside it). A plain string is shown on every tab.
	 * An object with `reports` is shown only on the tabs whose figures it qualifies — e.g.
	 * `{ text: 'Mailing-list sign-ups here are counted about twice.', reports: ['journey'] }`.
	 * Site notes always come after the tab's own explanations. (Object form needs 0.81.0 on BOTH
	 * the website and the Studio; an older website route cannot read it.)
	 */
	caveats?: Array<string | SiteCaveat>
	/**
	 * Extra referrer hosts that count as design-industry coverage for this site.
	 *
	 * The package ships a short default list, which is necessarily generic and goes stale. A
	 * foundry's own press — a particular newsletter, a studio blog, a regional design publication —
	 * cannot be in it, and the resulting figure was being read as a verdict on the design press
	 * rather than as the coverage of a hard-coded list. Entries here are added to the defaults.
	 */
	designIndustrySources?: readonly string[]
	/**
	 * Where this site's campaign tags ran, as `{ tag: [referrer hosts] }`.
	 *
	 * The Campaigns section lists untagged visits from the places a campaign usually comes from, and
	 * ships knowing common type-industry tags (`fiu` → fontsinuse.com). A tag it does not know, like
	 * `banner-2`, gets no suggestions until it is named here. Entries add to the shipped list.
	 */
	campaignSources?: Readonly<Record<string, readonly string[]>>

	/**
	 * Studio roles allowed to read these reports, enforced server-side.
	 *
	 * Must match the `roles` given to the plugin, which only controls whether the tab is shown.
	 * Omitted, the route admits administrators only when it reads orders (and warns at startup),
	 * and any authenticated human Studio user when it does not. Robot tokens are always refused.
	 * Unlike the plugin option, setting it here actually prevents a direct call to the API route.
	 */
	roles?: readonly string[]
	/** Origins allowed to call this site's handler cross-origin, e.g. a separately deployed Studio. */
	allowedStudioOrigins?: string[]
}

/** A problem found while validating a site config. */
export interface ConfigProblem {
	field: string
	message: string
}

/**
 * Validate a site config at runtime.
 *
 * Compile-time types do not survive into a consuming site's `sanity.config.js`, which is plain
 * JavaScript — so a typo'd property id or a measurement id pasted where a numeric property id
 * belongs would otherwise surface as an empty chart rather than an error.
 *
 * @param config - the candidate config
 * @returns the problems found; an empty array means the config is usable
 */
/** A site note limited to the reports whose figures it qualifies. */
export interface SiteCaveat {
	/** The note, in staff words. */
	text: string
	/** Reports it is shown with. Omitted: every report. */
	reports?: readonly ReportName[]
}

/**
 * The site notes that apply to one report, as text, in the order the site listed them.
 *
 * @param caveats - the site's caveats
 * @param report - the report being answered
 */
export function caveatsFor(caveats: SiteAnalyticsConfig['caveats'], report: ReportName): string[] {
	return (caveats ?? []).flatMap((caveat) => {
		if (typeof caveat === 'string') return caveat.trim() ? [caveat] : []
		if (!caveat || typeof caveat.text !== 'string' || !caveat.text.trim()) return []
		return !caveat.reports || caveat.reports.includes(report) ? [caveat.text] : []
	})
}

/**
 * Whether a note opens with a code identifier (an event or field name such as `subscribe` or
 * `view_item`) — the mark of a note written for a developer, which staff cannot read.
 *
 * @param text - the note
 */
export function readsAsDeveloperNote(text: string): boolean {
	return /^[a-z][a-z0-9]*(_[a-z0-9]+)+\b/.test(text.trim()) || /\b(GTM|gtag|HTTP \d{3})\b/.test(text)
}

export function validateSiteConfig(config: Partial<SiteAnalyticsConfig> | undefined): ConfigProblem[] {
	const problems: ConfigProblem[] = []

	if (!config) {
		return [{ field: 'config', message: 'No site config supplied' }]
	}

	if (!config.siteId) problems.push({ field: 'siteId', message: 'Required' })
	if (!config.label) problems.push({ field: 'label', message: 'Required' })

	if (config.ga4) {
		const { propertyId, timezone } = config.ga4
		if (!propertyId) {
			problems.push({ field: 'ga4.propertyId', message: 'Required when ga4 is configured' })
		} else if (propertyId.startsWith('G-')) {
			problems.push({
				field: 'ga4.propertyId',
				message: `Looks like a measurement id ("${propertyId}"). The Data API needs the numeric property id from GA4 Admin instead.`,
			})
		} else if (!/^\d+$/.test(propertyId)) {
			problems.push({ field: 'ga4.propertyId', message: 'Must be the numeric GA4 property id' })
		}

		if (!timezone) {
			problems.push({ field: 'ga4.timezone', message: 'Required — ranges are anchored to it' })
		} else if (!isValidTimeZone(timezone)) {
			problems.push({ field: 'ga4.timezone', message: `Not a recognised IANA timezone: ${timezone}` })
		}
	}

	// The GROQ field slots. Not a sandbox — the config author is the site's own code author — but
	// the realistic mistake is a typo or a paste that points one of these at a customer field, and
	// a leak through them would be silent: PII read as a status becomes "(no status)" and PII read
	// as a total becomes null, so it never surfaces in a panel to be noticed.
	const FIELD_PATH = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/
	const PII_HINTS = ['email', 'name', 'phone', 'address', 'postcode', 'postal', 'zip', 'customer', 'billing', 'company', 'licensee', 'paymentintent', 'clientid', 'sessionid', 'analytics']

	const fieldSlots: Array<[string, string | null | undefined]> = [
		['orders.statusField', config.orders?.statusField],
		['orders.totalField', config.orders?.totalField],
		['orders.typefacesField', config.orders?.typefacesField],
		['orders.typefaceRefPath', config.orders?.typefaceRefPath],
		['orders.taxField', config.orders?.taxField],
		['orders.refundedField', config.orders?.refundedField],
		['orders.currencyField', config.orders?.currencyField],
	]

	for (const [slot, name] of Object.entries(config.orders?.licenceTierShape ?? {})) {
		if (typeof name === 'string') fieldSlots.push([`orders.licenceTierShape.${slot}`, name])
	}
	for (const name of Object.keys(config.orders?.licenceFields ?? {})) {
		fieldSlots.push([`orders.licenceFields.${name}`, name])
	}

	for (const [field, value] of fieldSlots) {
		if (!value) continue
		if (!FIELD_PATH.test(value)) {
			problems.push({ field, message: `Must be a plain field path, e.g. "orderStatus.status": ${value}` })
			continue
		}
		const lowered = value.toLowerCase()
		const hint = PII_HINTS.find((word) => lowered.includes(word))
		if (hint) {
			problems.push({
				field,
				message: `Looks like it may point at personal data ("${hint}"). No query in this package may project a customer field.`,
			})
		}
	}

	// A revenue figure with no currency renders as a bare integer beside columns that are counts,
	// which is indistinguishable from one.
	if (config.orders?.totalField && !config.orders.currency) {
		problems.push({
			field: 'orders.currency',
			message: 'Required when totalField is set, or revenue renders as an unlabelled number beside counts',
		})
	}

	// An event named here but absent from eventCutovers reports as an unknown event and silently
	// contributes nothing — a cross-field constraint that is cheap to check and easy to miss.
	for (const [concept, names] of Object.entries(config.eventNames ?? {})) {
		for (const name of names ?? []) {
			if (config.eventCutovers && !(name in config.eventCutovers)) {
				problems.push({
					field: `eventNames.${concept}`,
					message: `"${name}" is not in eventCutovers, so it will report as an unknown event`,
				})
			}
		}
	}

	for (const host of config.ga4?.hostnames ?? []) {
		// A scheme or a path here would silently match nothing: GA4's hostName dimension is the
		// bare host. Catching it at construction beats an empty dashboard.
		if (/^https?:\/\//.test(host) || host.includes('/')) {
			problems.push({ field: 'ga4.hostnames', message: `Must be a bare hostname, not a URL: ${host}` })
		}
	}

	for (const [tag, hosts] of Object.entries(config.campaignSources ?? {})) {
		// Same trap as ga4.hostnames: GA4's sessionSource is a bare host, so a URL matches nothing.
		for (const host of hosts ?? []) {
			if (/^https?:\/\//.test(host) || host.includes('/')) {
				problems.push({ field: `campaignSources.${tag}`, message: `Must be a bare hostname, not a URL: ${host}` })
			}
		}
	}

	if (config.orders?.currencyField && !config.orders.currency) {
		problems.push({ field: 'orders.currency', message: 'Required when currencyField is set — it names the currency revenue is reported in' })
	}
	if ((config.orders?.taxField || config.orders?.refundedField) && !config.orders?.totalField) {
		problems.push({ field: 'orders.totalField', message: 'taxField and refundedField net out of totalField, which is not set' })
	}

	if (config.orders?.countedStatuses && config.orders.countedStatuses.length === 0) {
		problems.push({
			field: 'orders.countedStatuses',
			message: 'Empty array would exclude every order. Omit the field to count all statuses.',
		})
	}

	if (config.vercel && !config.vercel.projectId) {
		problems.push({ field: 'vercel.projectId', message: 'Required when vercel is configured' })
	}

	if (!config.orders?.documentType) {
		problems.push({ field: 'orders.documentType', message: 'Required' })
	}

	if (!config.eventCutovers) {
		problems.push({ field: 'eventCutovers', message: 'Required — omit events the site does not have' })
	}

	for (const caveat of config.caveats ?? []) {
		if (typeof caveat === 'string') continue
		if (!caveat || typeof caveat.text !== 'string' || !caveat.text.trim()) {
			problems.push({ field: 'caveats', message: 'Each caveat is a string or { text, reports? } with non-empty text' })
		} else if (caveat.reports && !caveat.reports.every((r) => isReportName(r))) {
			problems.push({ field: 'caveats', message: `Unknown report in caveat reports: ${caveat.reports.join(', ')}` })
		}
	}

	for (const origin of config.allowedStudioOrigins ?? []) {
		if (!/^https?:\/\//.test(origin)) {
			problems.push({ field: 'allowedStudioOrigins', message: `Must be a full origin including scheme: ${origin}` })
		}
		if (origin.endsWith('/')) {
			problems.push({ field: 'allowedStudioOrigins', message: `Must not have a trailing slash: ${origin}` })
		}
	}

	return problems
}

/** Whether a string is an IANA timezone this runtime recognises. */
export function isValidTimeZone(timeZone: string): boolean {
	try {
		new Intl.DateTimeFormat('en-CA', { timeZone })
		return true
	} catch {
		return false
	}
}

/** Throw if a config is unusable, naming every problem at once rather than one per run. */
export function assertValidSiteConfig(config: Partial<SiteAnalyticsConfig> | undefined): asserts config is SiteAnalyticsConfig {
	const problems = validateSiteConfig(config)
	if (problems.length > 0) {
		const detail = problems.map((p) => `  ${p.field}: ${p.message}`).join('\n')
		throw new Error(`Invalid visitor-insights site config:\n${detail}`)
	}
}
