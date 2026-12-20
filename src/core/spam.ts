// Flags referral spam in the traffic-source rows, conservatively, so it stays out of totals and headlines (UX A2).
/**
 * Referral spam.
 *
 * Automated "traffic" services send bursts of visits that Google Analytics books as referrals. On
 * Darden one such source put 502 sessions at the top of Acquisition, every one "engaged", and
 * turned a fall in real traffic into "+39%". The decision (Quinn, 2026-12-20) is to flag such
 * sources automatically, leave them out of totals and headlines, list them where staff can put one
 * back, and never flag search, direct or known design referrers.
 *
 * The rule is deliberately narrow. A false positive hides a real referrer, which is worse than
 * leaving one spam row in, so every test below needs a strong signal on its own:
 *
 *   1. The host is on a short list of known spam referrers.
 *   2. A referral that tags its own visits with a campaign named after itself, with almost every
 *      visit counted as engaged. Real referrers arrive as "(referral)"; a service selling traffic
 *      stamps its own name on the campaign so the buyer sees it.
 *   3. A large referral where effectively every visit counted as engaged. Even the best design
 *      press runs well under that; a hundred-plus visits at 100% is a script, not readers.
 *
 * Google Analytics does not give engagement time or pages per session per source in this report,
 * so those signals are not used.
 */

/** Hosts known to send referral spam. Matched on the host or any subdomain of it. */
export const KNOWN_SPAM_REFERRERS: readonly string[] = [
	'trafficheap.com',
	'semalt.com',
	'darodar.com',
	'buttons-for-website.com',
	'best-seo-offer.com',
	'ilovevitaly.com',
	'priceg.com',
	'free-share-buttons.com',
	'simple-share-buttons.com',
	'social-buttons.com',
	'get-free-traffic-now.com',
	'4webmasters.org',
	'trafficmonetize.com',
	'traffic2money.com',
	'site-auditor.online',
	'seo-platform.com',
]

/**
 * Sources that are never flagged, whatever their figures: search engines, the large social and mail
 * platforms, and Google Analytics' own buckets. Matched on the host or any subdomain.
 */
export const NEVER_SPAM: readonly string[] = [
	'google', 'google.com', 'bing', 'bing.com', 'duckduckgo', 'duckduckgo.com', 'yahoo', 'yahoo.com',
	'baidu', 'yandex', 'ecosia.org', 'search.brave.com', 'qwant.com', 'startpage.com', 'kagi.com',
	'facebook.com', 'm.facebook.com', 'l.facebook.com', 'instagram.com', 'l.instagram.com', 'linkedin.com',
	'lnkd.in', 't.co', 'twitter.com', 'x.com', 'pinterest.com', 'reddit.com', 'youtube.com', 'bsky.app',
	'threads.net', 'mailchimp.com', 'mail.google.com', 'outlook.live.com', 'chatgpt.com', 'perplexity.ai',
	'(direct)', '(not set)', '(none)',
]

/** Fewest sessions a campaign-named referral needs before rule 2 applies. */
const MIN_SESSIONS_SELF_CAMPAIGN = 30

/** Fewest sessions before rule 3 (near-total engagement on its own) applies. */
const MIN_SESSIONS_ALL_ENGAGED = 100

/** Engagement rate at or above which every visit effectively counted as engaged (0–1). */
const ALL_ENGAGED = 0.98

/** The fields of a traffic-source row the rule reads. */
export interface SpamCandidate {
	source: string
	channel?: string | null
	medium?: string | null
	campaign?: string | null
	sessions: number
	engagementRate?: number | null
	designIndustry?: boolean
	unattributed?: boolean
}

/**
 * Whether a host is, or is a subdomain of, one of a list of hosts.
 *
 * @param host - the source as reported, lower-cased here
 * @param list - hosts to match
 */
function hostIn(host: string, list: readonly string[]): boolean {
	const h = host.trim().toLowerCase().replace(/^www\./, '')
	return list.some((entry) => h === entry || h.endsWith(`.${entry}`))
}

/**
 * Whether a row is a referral, by channel or medium.
 *
 * @param row - the source row
 */
function isReferral(row: SpamCandidate): boolean {
	return (row.channel ?? '').toLowerCase() === 'referral' || (row.medium ?? '').toLowerCase() === 'referral'
}

/**
 * Why a traffic source looks like spam, in staff words, or null when it does not.
 *
 * @param row - one traffic-source row
 * @returns a short reason, or null
 */
export function spamReason(row: SpamCandidate): string | null {
	const source = (row.source ?? '').trim().toLowerCase()
	if (!source || row.unattributed || row.designIndustry) return null
	if (hostIn(source, NEVER_SPAM)) return null

	if (hostIn(source, KNOWN_SPAM_REFERRERS)) return 'A known source of automated visits.'
	if (!isReferral(row)) return null

	const rate = typeof row.engagementRate === 'number' && Number.isFinite(row.engagementRate) ? row.engagementRate : null
	if (rate === null || rate < ALL_ENGAGED) return null
	const sessions = Number.isFinite(row.sessions) ? row.sessions : 0

	const campaign = (row.campaign ?? '').trim().toLowerCase().replace(/^www\./, '')
	if (campaign !== '' && campaign === source.replace(/^www\./, '') && sessions >= MIN_SESSIONS_SELF_CAMPAIGN) {
		return 'Names itself as the campaign, and every visit counted as engaged — the signature of a paid traffic service.'
	}
	if (sessions >= MIN_SESSIONS_ALL_ENGAGED) {
		return 'Every one of a large number of visits counted as engaged, which real readers never do.'
	}
	return null
}

/** The key a restored source is remembered by. */
export function spamKey(source: string): string {
	return source.trim().toLowerCase()
}

/**
 * Split rows into those counted and those left out as probable spam.
 *
 * @param rows - traffic-source rows
 * @param restored - sources staff have put back, by `spamKey`
 */
export function splitSpam<Row extends SpamCandidate>(
	rows: readonly Row[],
	restored: ReadonlySet<string> = new Set(),
): { kept: Row[]; spam: Array<{ row: Row; reason: string }> } {
	const kept: Row[] = []
	const spam: Array<{ row: Row; reason: string }> = []
	for (const row of rows) {
		const reason = restored.has(spamKey(row.source ?? '')) ? null : spamReason(row)
		if (reason) spam.push({ row, reason })
		else kept.push(row)
	}
	return { kept, spam }
}

/**
 * Sessions to leave out of a total: those of every flagged, un-restored row.
 *
 * @param rows - traffic-source rows
 * @param restored - sources staff have put back
 */
export function spamSessions(rows: readonly SpamCandidate[], restored: ReadonlySet<string> = new Set()): number {
	return splitSpam(rows, restored).spam.reduce((sum, { row }) => sum + (Number.isFinite(row.sessions) ? row.sessions : 0), 0)
}
