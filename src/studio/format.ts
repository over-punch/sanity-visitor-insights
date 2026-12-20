// Number, money and date formatting for the Analytics tool, in one locale chosen per Studio.

/**
 * One locale for every number the tool prints.
 *
 * Counts were hard-coded to en-GB while money passed `undefined` and took the viewer's locale, so
 * on a non-en-GB Studio a single table row read "1,234" sessions beside "1.234,00 $" — two
 * separator conventions in the same row. Whichever convention is chosen, it has to be the same one
 * on both sides of a comparison.
 */
export const DEFAULT_LOCALE = 'en-GB'

/** The locale every figure is printed in. Set once per Studio from the plugin's `locale` option. */
let LOCALE = DEFAULT_LOCALE

/**
 * Choose the locale numbers, money and dates are printed in, for the whole tool at once.
 *
 * It was fixed to en-GB, which a US or German foundry reads as foreign. One setting rather than the
 * browser's, so the same report reads the same for every staff member and both sides of a
 * comparison share one convention. An unknown tag falls back to the default.
 *
 * @param locale - a BCP 47 tag such as `en-US`, or undefined for the default
 */
export function setDisplayLocale(locale: string | undefined): void {
	try {
		LOCALE = locale && Intl.NumberFormat.supportedLocalesOf([locale]).length > 0 ? locale : DEFAULT_LOCALE
	} catch {
		console.warn(`Analytics: locale "${locale}" is not a valid language tag; using ${DEFAULT_LOCALE}.`)
		LOCALE = DEFAULT_LOCALE
	}
}

/** The locale figures are currently printed in. */
export function displayLocale(): string {
	return LOCALE
}

/** Format a number with thousands separators. */
export function formatCount(value: number): string {
	return new Intl.NumberFormat(LOCALE).format(Math.round(value))
}

/** Format a 0–1 ratio as a percentage. */
export function formatPercent(ratio: number, digits = 0): string {
	return `${(ratio * 100).toFixed(digits)}%`
}

/** Props for MetricFigure. */
/** Format a money value in the site's currency, falling back to a plain number. */
export function formatMoney(value: number, currency: string | null, fractionDigits: 0 | 2 = 0): string {
	if (!currency) return formatCount(Math.round(value))
	try {
		return new Intl.NumberFormat(LOCALE, {
			style: 'currency',
			currency,
			// One precision for the whole column, chosen by the caller, not by each value's own size.
			// Switching at 1,000 put "$850.00" and "$1,200" in adjacent rows, and printed an axis
			// reading "$1,000" over a baseline reading "$0.00" — the mismatch the timeline's own
			// comment claims to have fixed by routing both ends through this function.
			maximumFractionDigits: fractionDigits,
			minimumFractionDigits: fractionDigits,
		}).format(value)
	} catch {
		// An unrecognised ISO code must not blank the figure.
		return `${formatCount(Math.round(value))} ${currency}`
	}
}

/**
 * An ISO date as a reader would say it: `1 Sep`.
 *
 * The cutover note states the raw `2026-09-01`, which is right in a machine-written caveat and
 * wrong in a sentence under a chart.
 *
 * @param iso - a `YYYY-MM-DD` date
 */
export function formatDay(iso: string, now: Date = new Date()): string {
	const date = new Date(`${iso}T00:00:00Z`)
	if (Number.isNaN(date.getTime())) return iso
	// The year is left off only when it is this year: "1 Sep" beside a Year range that crosses
	// January did not say which September.
	const withYear = date.getUTCFullYear() !== now.getUTCFullYear()
	return new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' }).format(date)
}

/**
 * A date with its year, always: `1 Sep 2026`. For the range footer, which stands on its own.
 *
 * @param iso - a `YYYY-MM-DD` date
 */
export function formatFullDate(iso: string): string {
	const date = new Date(`${iso}T00:00:00Z`)
	if (Number.isNaN(date.getTime())) return iso
	return new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date)
}

/**
 * A timezone id as a place: `America/New_York` reads as `New York time`, `UTC` stays `UTC`.
 *
 * @param timezone - an IANA timezone id
 */
export function describeTimezone(timezone: string): string {
	if (timezone === 'UTC' || timezone === 'Etc/UTC') return 'UTC'
	const city = timezone.split('/').pop()?.replace(/_/g, ' ')
	return city ? `${city} time` : timezone
}

/** Google Analytics' own placeholder values, in staff words (UX A11). Keys are lower case. */
export const READABLE_BUCKETS: Readonly<Record<string, string>> = {
	'(direct)': 'Typed the address or a bookmark',
	'(not set)': 'Unknown',
	'(referral)': 'Link from another site',
	'(organic)': 'Search',
	'(none)': '—',
	'(other)': 'Other',
	'(data not available)': 'Unknown',
	unassigned: 'Unknown',
	'smart tv': 'Smart TV',
	desktop: 'Desktop',
	mobile: 'Mobile',
	tablet: 'Tablet',
}

/**
 * A Google Analytics value as staff should read it: placeholders like "(direct)" become words,
 * anything else is returned unchanged. For DISPLAY only — keys, filters and exports keep the raw
 * value so they still match Google Analytics.
 *
 * @param value - the raw dimension value
 */
export function readableBucket(value: string | null | undefined): string {
	if (value === null || value === undefined) return '—'
	return READABLE_BUCKETS[value.trim().toLowerCase()] ?? value
}
