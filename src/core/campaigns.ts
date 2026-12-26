/**
 * Campaigns — tagged visits grouped by campaign, with untagged visits from the same place beside them.
 *
 * A foundry's campaigns are printed or shared links: a QR code on a bookend, a banner, an invite. A
 * tag only counts the people who used the link. Plenty of others hear about the same thing and arrive
 * without it — they read the Fonts In Use post rather than scanning the code — and GA4 files them
 * under the referring site with no campaign. Those visits are SUGGESTED here, never added to the
 * campaign's own count: the tool cannot know they came because of the campaign, only that they came
 * from where the campaign ran.
 *
 * Per-site redirects cannot do this across foundries, so "where a campaign ran" comes from the tag
 * itself: a shipped list of type-industry sources, plus whatever each site adds in its config.
 */

/**
 * Where a campaign tag usually comes from, as referrer hosts GA4 reports in `sessionSource`.
 *
 * Keys are matched against the campaign name and its `utm_source` values, case-insensitively, either
 * exactly or as a prefix followed by `-` or `_` (so `adobe-max-2026` finds `adobe-max`). A host also
 * covers its subdomains, so `adobe.com` matches `max.adobe.com`. Sites add to this with
 * `campaignSources` in their config; they cannot remove entries.
 */
export const CAMPAIGN_SOURCE_HINTS: Readonly<Record<string, readonly string[]>> = {
	fiu: ['fontsinuse.com'],
	fontsinuse: ['fontsinuse.com'],
	'fonts-in-use': ['fontsinuse.com'],
	typewolf: ['typewolf.com'],
	ilt: ['ilovetypography.com'],
	ilovetypography: ['ilovetypography.com'],
	typographica: ['typographica.org'],
	'its-nice-that': ['itsnicethat.com'],
	itsnicethat: ['itsnicethat.com'],
	'adobe-max': ['adobe.com'],
	adobe: ['adobe.com'],
	behance: ['behance.net'],
	dribbble: ['dribbble.com'],
	instagram: ['instagram.com'],
	ig: ['instagram.com'],
	facebook: ['facebook.com'],
	fb: ['facebook.com'],
	linkedin: ['linkedin.com'],
	twitter: ['twitter.com', 'x.com', 't.co'],
	bluesky: ['bsky.app'],
	threads: ['threads.net'],
	reddit: ['reddit.com'],
	pinterest: ['pinterest.com'],
	youtube: ['youtube.com'],
}

/** Suggestions listed under one campaign, at most. Past this the list stops being glanceable. */
export const MAX_SUGGESTIONS = 5

/** One GA4 row of session traffic: who sent it, how it was tagged, and how many sessions. */
export interface CampaignTrafficRow {
	/** GA4 `sessionCampaignName`, raw — placeholders like `(not set)` included. */
	campaign: string
	/** GA4 `sessionSource`, raw. */
	source: string
	/** GA4 `sessionMedium`, raw. */
	medium: string
	/** Sessions, a whole number ≥ 0. */
	sessions: number
	/** Checkouts started, or null when GA4 would not report them. */
	checkouts: number | null
	/** Purchases, or null when GA4 would not report them. */
	purchases: number | null
}

/** One untagged source listed beneath a campaign. */
export interface CampaignSuggestion {
	/** The referrer host, as GA4 reported it. */
	source: string
	sessions: number
	checkouts: number | null
	purchases: number | null
}

/** One campaign, with its own figures and the untagged traffic suggested beside it. */
export interface CampaignRow {
	/** The campaign name as tagged (`utm_campaign`). */
	campaign: string
	/** Every `utm_source` value seen on it, busiest first. */
	sources: string[]
	/** Every `utm_medium` value seen on it, busiest first. */
	mediums: string[]
	/** Sessions that arrived through the tagged link. */
	sessions: number
	/** Checkouts on those sessions, or null when GA4 would not report them. */
	checkouts: number | null
	/** Purchases on those sessions, or null when GA4 would not report them. */
	purchases: number | null
	/** Sessions per day across the range, oldest first, or null when the daily query failed. */
	daily: number[] | null
	/** The page most of its sessions started on, or null when unknown. */
	landingPage: string | null
	/** True only when the landing page was checked and answered 404 or 410. Unchecked is false. */
	landingMissing: boolean
	/** Whether any source hint applied, so suggestions were looked for at all. */
	sourcesKnown: boolean
	/** Untagged sessions from the places this campaign usually comes from. Never in `sessions`. */
	suggested: CampaignSuggestion[]
}

/**
 * Normalise GA4's campaign placeholders into an absent value.
 *
 * @param raw - `sessionCampaignName` as GA4 returned it
 */
export function taggedCampaign(raw: string | undefined): string | null {
	const trimmed = (raw ?? '').trim()
	if (trimmed === '') return null
	const lower = trimmed.toLowerCase()
	// GA4 fills the campaign of untagged traffic with these. `(organic)` and `(referral)` are what
	// it uses for search and referral sessions on some properties; none of them is a campaign.
	return ['(not set)', '(direct)', '(none)', '(organic)', '(referral)', '(cross-network)'].includes(lower) ? null : trimmed
}

/**
 * Whether a source value is a real referrer host rather than a GA4 bucket or a bare tag.
 *
 * @param source - `sessionSource` as GA4 returned it
 */
function isHost(source: string): boolean {
	return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(source.trim())
}

/**
 * Whether a referrer host is, or is a subdomain of, a hinted host.
 *
 * @param source - the referrer host GA4 reported
 * @param host - a host from the hints
 */
export function matchesHost(source: string, host: string): boolean {
	const s = source.trim().toLowerCase()
	const h = host.trim().toLowerCase()
	return s === h || s.endsWith(`.${h}`)
}

/**
 * The referrer hosts a campaign usually comes from.
 *
 * Built from the campaign name and its sources. A source that is itself a host (`utm_source=fontsinuse.com`)
 * is used directly; anything else is looked up in the shipped hints and the site's additions.
 *
 * @param tokens - the campaign name and its `utm_source` values
 * @param extra - the site's own `campaignSources`, merged over the shipped hints
 */
export function hostsForTokens(tokens: readonly string[], extra: Readonly<Record<string, readonly string[]>> = {}): string[] {
	const hints: Record<string, string[]> = {}
	for (const [key, hosts] of Object.entries(CAMPAIGN_SOURCE_HINTS)) hints[key.toLowerCase()] = [...hosts]
	for (const [key, hosts] of Object.entries(extra)) {
		const k = key.toLowerCase()
		hints[k] = [...(hints[k] ?? []), ...hosts]
	}

	const found = new Set<string>()
	for (const raw of tokens) {
		const token = raw.trim().toLowerCase()
		if (token === '') continue
		if (isHost(token)) found.add(token)
		for (const [key, hosts] of Object.entries(hints)) {
			if (token === key || token.startsWith(`${key}-`) || token.startsWith(`${key}_`)) {
				for (const host of hosts) found.add(host.toLowerCase())
			}
		}
	}
	return [...found]
}

/** Adds two counts that may each be unavailable; unavailable wins, so a partial sum is never shown. */
function addNullable(a: number | null, b: number | null): number | null {
	return a === null || b === null ? null : a + b
}

/**
 * Group GA4 rows into campaigns and attach suggested untagged traffic to each.
 *
 * @param rows - every session row GA4 returned for the range, tagged and untagged
 * @param extra - the site's own `campaignSources`
 */
export function buildCampaigns(
	rows: readonly CampaignTrafficRow[],
	extra: Readonly<Record<string, readonly string[]>> = {},
): CampaignRow[] {
	interface Acc {
		sessions: number
		checkouts: number | null
		purchases: number | null
		sources: Map<string, number>
		mediums: Map<string, number>
	}
	const campaigns = new Map<string, Acc>()
	/** Untagged sessions by referrer host — the pool suggestions are drawn from. */
	const untagged = new Map<string, CampaignSuggestion>()

	for (const row of rows) {
		const sessions = Number.isFinite(row.sessions) ? Math.max(0, row.sessions) : 0
		const name = taggedCampaign(row.campaign)
		if (name === null) {
			if (!isHost(row.source)) continue
			const host = row.source.trim().toLowerCase()
			const entry = untagged.get(host) ?? { source: host, sessions: 0, checkouts: 0, purchases: 0 }
			entry.sessions += sessions
			entry.checkouts = addNullable(entry.checkouts, row.checkouts)
			entry.purchases = addNullable(entry.purchases, row.purchases)
			untagged.set(host, entry)
			continue
		}
		const acc = campaigns.get(name) ?? { sessions: 0, checkouts: 0, purchases: 0, sources: new Map(), mediums: new Map() }
		acc.sessions += sessions
		acc.checkouts = addNullable(acc.checkouts, row.checkouts)
		acc.purchases = addNullable(acc.purchases, row.purchases)
		const source = row.source.trim()
		if (source && taggedCampaign(source) !== null) acc.sources.set(source, (acc.sources.get(source) ?? 0) + sessions)
		const medium = row.medium.trim()
		if (medium && taggedCampaign(medium) !== null) acc.mediums.set(medium, (acc.mediums.get(medium) ?? 0) + sessions)
		campaigns.set(name, acc)
	}

	/** Map keys sorted by their value, largest first. */
	const busiestFirst = (map: Map<string, number>) => [...map].sort((a, b) => b[1] - a[1]).map(([key]) => key)

	return [...campaigns].map(([campaign, acc]) => {
		const sources = busiestFirst(acc.sources)
		const hosts = hostsForTokens([campaign, ...sources], extra)
		const suggested = [...untagged.values()]
			.filter((entry) => entry.sessions > 0 && hosts.some((host) => matchesHost(entry.source, host)))
			.sort((a, b) => b.sessions - a.sessions)
			.slice(0, MAX_SUGGESTIONS)
		return {
			campaign,
			sources,
			mediums: busiestFirst(acc.mediums),
			sessions: acc.sessions,
			checkouts: acc.checkouts,
			purchases: acc.purchases,
			daily: null,
			landingPage: null,
			landingMissing: false,
			sourcesKnown: hosts.length > 0,
			suggested,
		}
	}).sort((a, b) => b.sessions - a.sessions)
}
