import { zonedDayEndUtc, zonedDayStartUtc } from '../core/ranges'
import { fetchWithTimeout } from './fetchWithTimeout'
/**
 * Mailchimp — the audience a foundry actually owns.
 *
 * Every other source here describes people who happened to arrive. This one describes people who
 * chose to stay, and it is the only channel a foundry controls rather than rents from Google or a
 * referrer. It is also complete: a list count is not consent-gated, not ad-blockable, and not
 * subject to a data filter someone switched on.
 *
 * That completeness is why it belongs in the tool rather than being left in Mailchimp's own UI. It
 * does two things GA4 cannot:
 *
 * 1. It REPLACES a known-wrong number. Darden's `subscribe` event double-counts — GTM has a
 *    container tag for it and the direct gtag instance also sends it — and it treats an HTTP 400 as
 *    a success, which is what the provider returns for an address that is already subscribed. The
 *    site's own caveats say so. Mailchimp's member count is the truth that figure was approximating
 *    badly.
 *
 * 2. It supplies a THIRD independent estimate of GA4's capture rate. A campaign's unique subscriber
 *    clicks is a cohort whose true size is known exactly, and GA4 should see a session for each. A
 *    shortfall there that the orders-based estimate does not show is an attribution problem — a
 *    missing UTM, a redirect eating the query string — rather than a measurement one.
 *
 * No subscriber is ever read. The endpoints used here return aggregates only; nothing in this file
 * requests a member record, and nothing may be added that does.
 */

/** The subset of a Mailchimp campaign report this tool reads. Aggregates only. */
export interface MailchimpCampaign {
	id: string
	title: string
	subject: string
	/** ISO 8601 send time. */
	sentAt: string
	emailsSent: number
	/** Distinct people who opened. Apple Mail Privacy Protection inflates this; clicks do not. */
	uniqueOpens: number
	/**
	 * Distinct SUBSCRIBERS who clicked, not total clicks.
	 *
	 * This is the capture-rate cohort: one person, one expected GA4 session. `unique_clicks` counts
	 * distinct links clicked and would overstate the cohort.
	 */
	uniqueClicks: number
	unsubscribed: number
}

/** Audience size and how it moved. */
export interface MailchimpAudience {
	/** Current subscribed member count. */
	members: number
	/** Members at the start of the range, or null when the range does not begin on the 1st or the month is not covered. */
	membersAtStart: number | null
	/** Members at the start of the range's first month (`monthStart`), or null when not covered. Optional for fakes. */
	membersAtMonthStart?: number | null
	/** The 1st of the range's first month, `YYYY-MM-01`. */
	monthStart?: string
}

/**
 * The month before the one a date falls in, as `YYYY-MM`.
 *
 * @param iso - a `YYYY-MM-DD` date
 */
export function previousMonth(iso: string): string {
	const year = Number(iso.slice(0, 4))
	const month = Number(iso.slice(5, 7))
	return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`
}

/** What the reports need from Mailchimp. Narrow, so it is trivial to stub. */
export interface MailchimpClient {
	audience(range: { start: string; end: string }): Promise<MailchimpAudience>
	/**
	 * @param range - window bounds, and the property timezone every other source is anchored to
	 */
	campaigns(range: { start: string; end: string; timezone?: string }): Promise<MailchimpCampaign[]>
}

/**
 * Pull the datacenter prefix out of an API key.
 *
 * Mailchimp keys end `-us14`, and the API host is `https://us14.api.mailchimp.com`. Deriving it
 * beats asking a site to configure it separately: the two can then never disagree, and a site that
 * rotates its key into a different datacenter keeps working without a second edit.
 */
export function datacenterFromKey(apiKey: string): string | null {
	const dc = apiKey.split('-').pop()
	// A datacenter is a region code plus a number, e.g. us14, us21. Anything else means the key is
	// malformed or is an OAuth token, which does not carry one.
	return dc && /^[a-z]{2}\d+$/.test(dc) ? dc : null
}

/** Number, or 0 — used only where Mailchimp's own schema guarantees an integer. */
function count(value: unknown): number {
	return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

/**
 * Build a Mailchimp client.
 *
 * @param apiKey - a Marketing API key; its datacenter suffix selects the host
 * @param listId - the audience to report on
 */
export function createMailchimpClient(apiKey: string, listId: string): MailchimpClient | null {
	const dc = datacenterFromKey(apiKey)
	if (!dc) return null

	const base = `https://${dc}.api.mailchimp.com/3.0`
	// Mailchimp accepts HTTP Basic with any username and the key as the password.
	const auth = `Basic ${Buffer.from(`key:${apiKey}`).toString('base64')}`

	async function get<T>(path: string, params: Record<string, string> = {}): Promise<T> {
		const query = new URLSearchParams(params).toString()
		const response = await fetchWithTimeout(`${base}${path}${query ? `?${query}` : ''}`, {
			headers: { Authorization: auth },
		})

		if (!response.ok) {
			// Only the status and the path cross into the log. A Mailchimp error body can echo the
			// request, and the request carries the key.
			throw new Error(`Mailchimp ${path} failed with ${response.status}`)
		}

		return (await response.json()) as T
	}

	return {
		async audience(range) {
			const list = await get<{ stats?: { member_count?: number } }>(`/lists/${listId}`, {
				fields: 'stats.member_count',
			})

			// Growth history is monthly, and `subscribed` is the total at the END of the month named
			// (Mailchimp's documented meaning). So the total at the START of a month is the previous
			// month's `subscribed`. This used to read the range's own month, which for a range
			// beginning 1 Nov returned the end-of-November total and measured almost no growth.
			//
			// The start of the range's month is the only boundary available. When the range begins
			// on it, that is the range's own start (`membersAtStart`); otherwise it is reported
			// separately with its date (`membersAtMonthStart`), so the card can say "since 1 Nov"
			// rather than claim a window it did not measure (UX A14).
			const monthStart = `${range.start.slice(0, 7)}-01`
			let membersAtMonthStart: number | null = null
			try {
				const history = await get<{
					subscribed?: number
					existing?: number
					imports?: number
					optins?: number
				}>(
					`/lists/${listId}/growth-history/${previousMonth(range.start)}`,
					{ fields: 'subscribed,existing,imports,optins' },
				)

				/*
				 * `subscribed` first, and ABSENCE is null rather than zero.
				 *
				 * This summed `existing + imports + optins` through a helper that returns 0 for
				 * anything non-numeric — so when those fields are absent, the start figure became 0
				 * and the growth line printed the ENTIRE LIST as the range's net change. `subscribed`
				 * is the current field; the deprecated triple is a fallback where genuinely populated,
				 * and null when neither is.
				 */
				const legacy = [history.existing, history.imports, history.optins]
				const legacyTotal = legacy.some((v) => typeof v === 'number')
					? legacy.reduce<number>((sum, v) => sum + count(v), 0)
					: null
				membersAtMonthStart = typeof history.subscribed === 'number' ? history.subscribed : legacyTotal
			} catch {
				// Months before the list existed 404. Absent is the honest answer.
				membersAtMonthStart = null
			}
			const membersAtStart = range.start === monthStart ? membersAtMonthStart : null

			return { members: count(list.stats?.member_count), membersAtStart, membersAtMonthStart, monthStart }
		},

		async campaigns(range) {
			const reports = await get<{ reports?: Array<Record<string, unknown>>; total_items?: number }>('/reports', {
				// Bounded by the range on both sides, so a panel showing one week does not pick up a
				// campaign from last year and attribute its clicks to this window.
				/*
				 * Bounded in the PROPERTY timezone, like the orders are.
				 *
				 * These were bare UTC instants while `zonedDayStartUtc`/`zonedDayEndUtc` exist and
				 * orders.ts spends a paragraph on why that asks for a different window than the one GA4
				 * was asked for. For a US-Pacific property a campaign sent at 5pm local on the last day
				 * of the range fell outside this window while the GA4 sessions it produced fell inside —
				 * quietly shrinking the denominator of an estimate whose note calls it known exactly.
				 */
				since_send_time: zonedDayStartUtc(range.start, range.timezone ?? 'UTC'),
				before_send_time: zonedDayEndUtc(range.end, range.timezone ?? 'UTC'),
				/*
				 * The documented maximum, and `total_items` so truncation can be SEEN.
				 *
				 * This asked for 100 and never read the count. Mailchimp's default is 10 and its
				 * maximum is 1000, so a sender past a hundred campaigns in the window silently lost
				 * the rest — dropped from the email capture estimate, whose whole claim is a cohort
				 * "whose true size is known exactly", and dropped from the timeline markers. Every
				 * other truncation in this package is reported: GA4 rows, Vercel windows, orders
				 * missing a total. This one was not even measurable.
				 */
				count: '1000',
				fields: [
					'total_items',
					'reports.id',
					'reports.campaign_title',
					'reports.subject_line',
					'reports.send_time',
					'reports.emails_sent',
					'reports.unsubscribed',
					'reports.opens.unique_opens',
					'reports.clicks.unique_subscriber_clicks',
				].join(','),
			})

			const returned = reports.reports ?? []
			// Said, not swallowed. A cohort the estimate calls "known exactly" cannot be missing rows
			// without the reader being told.
			if (typeof reports.total_items === 'number' && reports.total_items > returned.length) {
				console.error(
					`Visitor insights: Mailchimp reported ${reports.total_items} campaigns in this range and returned ${returned.length}.`,
				)
			}

			return returned.map((report) => {
				const opens = report.opens as { unique_opens?: number } | undefined
				const clicks = report.clicks as { unique_subscriber_clicks?: number } | undefined
				return {
					id: String(report.id ?? ''),
					title: String(report.campaign_title ?? 'Untitled campaign'),
					subject: String(report.subject_line ?? ''),
					sentAt: String(report.send_time ?? ''),
					emailsSent: count(report.emails_sent),
					uniqueOpens: count(opens?.unique_opens),
					uniqueClicks: count(clicks?.unique_subscriber_clicks),
					unsubscribed: count(report.unsubscribed),
				}
			})
		},
	}
}
