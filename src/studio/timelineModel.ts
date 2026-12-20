// The data types the cross-source timeline draws, and which palette colour each source takes.

import type { SeriesKey } from './palette'

/** One point on one series. `value` null where the source reported nothing for that day. */
export interface SeriesPoint {
	date: string
	value: number | null
}

/** How a value should be written out. */
export type SeriesUnit = 'count' | 'money' | 'percent'

/**
 * One row of the chart: one answer, with what a lossier source saw underneath it.
 *
 * A row shows a SINGLE line by default. Two peer lines make the reader reconcile before they get
 * an answer, and at a glance a foundry owner wants "how much", not "here are two measurements that
 * disagree". The disagreement is still drawn — as a filled region, and in full on hover — because
 * hiding it entirely would switch off the alarm: the 24 August collapse was visible precisely
 * because two lines came apart.
 */
/**
 * The colour a row draws in.
 *
 * Explicit `color` wins; otherwise the upstream decides, so every row from one source reads as a
 * family and a caller adding a row cannot accidentally introduce a sixth hue. Vercel is the
 * complete count and gets the reference blue; GA4's two units share the warm pair; Sanity's
 * quantities split into orders and money by unit, because a foundry reads those as different
 * things even though they come from one place.
 *
 * @param source - the upstream the line came from
 * @param unit - what the row measures, which separates Sanity's two
 * @param explicit - a colour the caller named
 */
/** What staff call each upstream. "GA4", "Vercel" and "Sanity" are developer names (UX A11). */
export const SOURCE_NAME: Record<Series['source'], string> = {
	GA4: 'Google Analytics',
	Vercel: 'the website\u2019s own count',
	Sanity: 'your order book',
	Mailchimp: 'Mailchimp',
}

/**
 * A source's staff name, capitalised for the start of a sentence when asked.
 *
 * @param source - the upstream
 * @param start - whether it opens a sentence
 */
export function sourceName(source: Series['source'] | undefined, start = false): string {
	const name = source ? SOURCE_NAME[source] : ''
	return start && name ? name.charAt(0).toUpperCase() + name.slice(1) : name
}

export function colorFor(source: Series['source'], unit: SeriesUnit, explicit?: SeriesKey): SeriesKey {
	if (explicit) return explicit
	if (source === 'Vercel') return 'vercel'
	if (source === 'Sanity') return unit === 'money' ? 'revenue' : 'orders'
	// GA4 and Mailchimp. Sessions are the unit GA4 reports natively; a percentage computed from it
	// keeps the same family.
	return unit === 'count' ? 'ga4Pageviews' : 'ga4Sessions'
}

/**
 * The floating readout, anchored to the hovered day.
 *
 * Sits over the plot rather than under it. The values used to live in a row beneath the chart, so
 * reading a peak meant looking at the peak, then travelling to the bottom of the component, then
 * back — and on a tall stack of small multiples the two were far enough apart that the reader lost
 * which day they were on. Anchored to the crosshair, the number is where the eye already is.
 *
 * `pointer-events: none` throughout: the card follows the pointer across the plot and must never
 * become the thing under it, which would end the hover it exists to describe and flicker.
 *
 * It flips to the left of the crosshair in the right-hand third, so the last week of a range — the
 * part a reader looks at most — does not push the card off the pane.
 */
export interface Series {
	key: string
	label: string
	/** Which upstream the LINE came from. */
	source: 'GA4' | 'Vercel' | 'Sanity' | 'Mailchimp'
	/** Whether the line's source sees everything. Drives the stroke and the wording. */
	complete: boolean
	/**
	 * Which series colour this row draws in.
	 *
	 * Optional, and falling back to the row's `source`, so a caller that adds a row gets a colour
	 * consistent with every other row from the same upstream rather than an uncoloured one. Set it
	 * explicitly only where the source does not decide the meaning — coverage is computed FROM GA4
	 * and Vercel and belongs to neither.
	 */
	color?: SeriesKey
	unit: SeriesUnit
	/**
	 * How the row is drawn. Defaults to `line`.
	 *
	 * `events` is for a quantity that only exists on the days it happened — orders, revenue. Darden
	 * does seven orders a quarter, and a monotone curve through those seven points drew a smooth
	 * rise and fall across eighty-three days on which nothing occurred, with the curve's overshoot
	 * putting non-zero revenue on days that had none. A stem per day says what a sale is: a discrete
	 * event, on a date, of a size. Days with nothing draw nothing, which is the truth.
	 */
	mark?: 'line' | 'events'
	/**
	 * A fixed y domain, instead of scaling the row to its own peak.
	 *
	 * Small multiples normally scale each row to itself, which is right for quantities whose
	 * absolute size is not comparable between rows. It is wrong for a proportion: a coverage row
	 * auto-scaled to its own maximum would redraw 100% at whatever the best day happened to be, so
	 * a site running at a flat 20% would show a full-height line and read as healthy.
	 */
	domain?: [number, number]
	/**
	 * The same series in the previous equivalent window, aligned by day OFFSET rather than by date.
	 *
	 * Drawn as a quiet ghost behind the row. Without it every row is an unanchored silhouette: a
	 * flat line at 60 and a flat line at 6,000 are the same picture, and "traffic looks lumpy" is an
	 * impression nobody can falsify. The comparison envelope is already fetched and already handed
	 * to the metric cards, so this costs a prop and no network.
	 *
	 * What it buys is bigger than a reference line. It turns the tool's most fragile asset — a dated
	 * alarm produced by a heuristic with a 21-day floor and a percentile threshold — from something
	 * the reader has to trust into something they can check: the coverage row's step reads against
	 * last period's flat line whether or not the detector fired.
	 */
	comparison?: SeriesPoint[]
	points: SeriesPoint[]
	/**
	 * What a lossier source saw of the same thing.
	 *
	 * Drawn as a filled region between the two, NOT as a symmetric uncertainty band. There is no
	 * doubt about the traffic here: Vercel counted it server-side. What is uncertain is how much of
	 * it the analytics could see, and the honest way to draw that is the area it missed — a
	 * quantity, visible to scale, rather than a percentage on another tab.
	 */
	shortfall?: {
		label: string
		/** The lossier source's colour. Falls back to its `source`, as the row's own does. */
		color?: SeriesKey
		source: Series['source']
		points: SeriesPoint[]
	}
}

/** A dated event drawn through every row, e.g. a campaign send. */
export interface TimelineMarker {
	date: string
	label: string
	detail?: string
}

/** Props for CrossSourceTimeline. */
export interface CrossSourceTimelineProps {
	series: Series[]
	markers?: TimelineMarker[]
	/** ISO 4217 code for any `money` series. */
	currency?: string | null
	/**
	 * Called when the reader drags across a span, with inclusive ISO dates.
	 *
	 * Time is the only dimension all four sources genuinely share, which makes it the only thing
	 * worth linking on — a referrer row carries no date and a funnel step carries no source, so
	 * value-based cross-filtering would need dimensions the reports do not request and could not
	 * afford. Dragging a span and having every panel reflow to it is the whole of the cross-filter
	 * this data model supports, and it costs one callback: the range state already drives
	 * everything.
	 */
	onBrush?: (start: string, end: string) => void
}
