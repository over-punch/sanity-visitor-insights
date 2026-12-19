/**
 * One time axis, every source stacked against it.
 *
 * This is the only view in the tool that answers a question no single source can: did the thing we
 * did move the thing we care about. A campaign goes out on Tuesday — did traffic rise, did revenue
 * follow, and did GA4 even see it. Vercel knows the traffic, Sanity knows the money, Mailchimp
 * knows the send date, and GA4 knows a lossy fraction of the behaviour in between.
 *
 * SMALL MULTIPLES, NOT A DUAL AXIS. Putting pageviews and revenue on one pair of axes requires
 * choosing a scale factor between them, and whatever is chosen manufactures a visual correlation
 * that the data did not claim — two lines can be made to cross, diverge or track by nothing more
 * than the ratio picked. Stacked rows sharing one x axis show the same co-movement and assert
 * nothing about relative magnitude, because each row carries its own y axis and its own units.
 *
 * COMPLETENESS IS DRAWN. A series from a source that misses things is dashed and carries a shaded
 * band up to its estimated true value; a complete source is a solid line. The reader learns which
 * numbers are facts and which are a fifth of the facts without being told twice.
 *
 * d3 is used for scales and path generation only — pure functions in, path strings out. No
 * d3-selection, so nothing here touches the DOM and the whole chart renders under
 * renderToStaticMarkup, which is how the tests exercise it.
 */

import React, { useCallback, useMemo, useRef, useState } from 'react'
import { Card, Stack, Text } from '@overpunch/sanity-ui-compat'
import { scaleUtc, scaleLinear } from 'd3-scale'
import { line as d3Line, area as d3Area, curveLinear } from 'd3-shape'
import { max as d3Max } from 'd3-array'
import { HoverCard, SPACE, displayLocale, formatCount, formatMoney, formatPercent } from './Figure'
// Lives in Figure.tsx, which is where the shared drawing components belong, and is re-exported
// here because this is where it was born and where its tests still import it from.
export { HoverCard } from './Figure'
import { MARKS, SERIES, mark, seriesFill, type SeriesKey } from './palette'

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

/**
 * Design width, in the same units as every other constant here.
 *
 * The chart previously used a `0 0 100 H` viewBox with `preserveAspectRatio="none"` and a CSS
 * height equal to H — so the vertical scale was exactly 1 while the horizontal scale was
 * paneWidth/100, i.e. 4x to 12x. Under a non-uniform transform SVG scales the stroked OUTLINE, not
 * the stroke width, so line weight tracked slope, dash rhythm changed with both slope and pane
 * width, marker dots rendered as horizontal dashes, and `fontSize={AXIS_TYPE}` came out 3px tall and
 * stretched four- to twelve-fold sideways. Anamorphic letterforms, shipped to type designers.
 *
 * Worse, GUTTER was a pixel value pasted into a percentage space, so 52% of the chart was empty
 * margin and the data occupied 36% of the width.
 *
 * 760 matches TrendChart, which had this right all along. Uniform scaling, default
 * preserveAspectRatio, every constant in one space.
 */
const WIDTH = 760
/** Height of one series row. */
/** Space below each baseline, so a row's marks do not touch the row beneath. */
const BASELINE_GUTTER = 18
/** Space under the last row for the shared date axis. */
const AXIS_HEIGHT = 26
/** Left gutter for each row's own y-axis labels — 7% of the width, not 52%. */
const GUTTER = 52
const RIGHT_PAD = 12
const TOP_PAD = 22
/** Type size inside the plot. A real value now that the scale is uniform. */
const AXIS_TYPE = 11
/**
 * Height reserved above each row's plot for its label, in user units.
 *
 * The row's total height is this strip plus the data band plus the baseline gutter, and the band
 * now tracks the plot width — so reserving the strip costs the row's height rather than the data's.
 * An earlier version carved it out of a fixed row and left a 40px plot inside a 74px one.
 *
 * Enough for AXIS_TYPE plus its descender and a little air. The plot starts below it, so a row's
 * peak can reach the top of its scale without meeting its own name.
 */
const LABEL_STRIP = 16
/**
 * Shortest span a brush may apply.
 *
 * Matches the chart's own render floor. Anything shorter narrows the range to a window the chart
 * cannot draw, which removes the control the reader would use to get back out.
 */
const MIN_BRUSH_DAYS = 3

/** Format a value in its series' unit. */
function formatValue(value: number, unit: SeriesUnit, currency: string | null | undefined): string {
	if (unit === 'money') return formatMoney(value, currency ?? null)
	if (unit === 'percent') return formatPercent(value, 1)
	return formatCount(value)
}

/** Short date for an axis tick: `5 Sep`. */
function tickLabel(date: Date): string {
	return new Intl.DateTimeFormat(displayLocale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(date)
}

/**
 * Map a pointer's page X to a day index.
 *
 * Extracted from the component so it can be tested: `indexAt` needs a live
 * `getBoundingClientRect`, and these tests render to static markup with no DOM — which is exactly
 * why the bug this guards against shipped. The chart's viewBox tracks the measured width, and this
 * conversion was left dividing through the 760-unit SSR default, so on a 500px pane the right third
 * of pointer travel clamped to the last day and on a 900px pane the last sixth of days could not be
 * reached at all. The crosshair did not land under the cursor and a brush did not select the span
 * that was dragged.
 *
 * @param clientX - the pointer's viewport X
 * @param left - the chart box's viewport left edge
 * @param boxWidth - the chart box's rendered CSS width; 0 or less yields null
 * @param viewBoxWidth - the width the viewBox is currently set to, in user units
 * @param plotWidth - the drawable width inside the gutters, in user units
 * @param count - how many days are plotted
 */
export function dayIndexAt(
	clientX: number,
	left: number,
	boxWidth: number,
	viewBoxWidth: number,
	plotWidth: number,
	count: number,
): number | null {
	if (count === 0 || boxWidth <= 0 || plotWidth <= 0) return null
	const ratio = ((clientX - left) / boxWidth) * viewBoxWidth
	const clamped = Math.max(GUTTER, Math.min(GUTTER + plotWidth, ratio))
	const index = Math.round(((clamped - GUTTER) / plotWidth) * (count - 1))
	return Math.max(0, Math.min(count - 1, index))
}

/** A sustained collapse in one source's coverage, as opposed to a standing shortfall. */
export interface CoverageIncident {
	/** First day of the run. */
	onset: string
	/** How many consecutive days it has lasted. */
	days: number
	/** Typical coverage before it, 0 to 1. */
	before: number
	/** Typical coverage during it, 0 to 1. */
	during: number
	/** Whether the run reaches the last measured day, i.e. it has not recovered. */
	ongoing: boolean
}

/**
 * Tell a dated incident apart from a constant shortfall.
 *
 * The summary used to give a total and a single worst day, which cannot distinguish "GA4 always
 * sees a fifth of the traffic" from "GA4 saw everything until the 24th, then almost nothing for ten
 * days" — and the second is the founding case of this entire package. The two need opposite
 * responses: one is a measurement caveat to live with, the other is a fault with a date on it.
 *
 * The method is deliberately blunt, because the input is noisy at these volumes: take each day's
 * coverage, take the median as the range's normal, and look for a run of consecutive days sitting
 * far below that normal. A median is used rather than a mean so the incident itself does not define
 * the baseline it is measured against.
 *
 * @param days - coverage per day in date order, null on days that cannot be measured
 * @param dates - the matching dates, same length and order
 */
export function findCoverageIncident(
	days: Array<number | null>,
	dates: string[],
	/**
	 * The complete source's volume on each day, same length and order.
	 *
	 * Days too quiet to mean anything are excluded before anything is measured. Without this the
	 * detector reads a ratio on an unbounded denominator: at a couple of dozen pageviews a day, a
	 * quiet weekend with three pageviews and none of them seen is coverage 0.0, three of those in a
	 * row clears the minimum run, and the loudest card in the tool prints a DATED accusation about a
	 * day on which nothing happened. Someone then goes and pays to investigate it.
	 *
	 * The worst-day sentence twenty lines from here already learned this and wrote the reasoning
	 * down; the superlative got a floor and the accusation did not, which is the wrong way round.
	 */
	volumes: Array<number | null> = [],
): CoverageIncident | null {
	// A tenth of the busiest day, matching the floor the worst-day sentence uses.
	const busiest = volumes.reduce<number>((best, v) => Math.max(best, v ?? 0), 0)
	const floor = busiest > 0 ? Math.max(1, busiest * 0.1) : 0
	const usable = days.map((value, i) => {
		const volume = volumes[i]
		if (floor > 0 && (volume === null || volume === undefined || volume < floor)) return null
		return value
	})
	days = usable

	const measured = days.filter((d): d is number => d !== null)
	// Three weeks of daily figures before this is worth attempting. Below that a "run" is as likely
	// to be a quiet fortnight as a fault, and naming a date carries more authority than the evidence.
	if (measured.length < 21) return null

	const sorted = [...measured].sort((a, b) => a - b)
	/*
	 * The 75th percentile, not the median.
	 *
	 * A median tolerates contamination only to half the sample, so once an outage covered more than
	 * half the window the median WAS the outage: the threshold dropped to half the collapsed level,
	 * the healthy days before it were never "low", and the function returned null. Detection got
	 * quieter as the fault got worse, which is the opposite of what an alarm is for. A 46-day
	 * collapse in a 90-day quarter — the default range — was silent.
	 */
	const normal = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.75))]!
	// A source that never clears a tenth leaves no room for a fall to be detected against it. That
	// is a total shortfall, which the coverage row draws as a flat line near zero.
	if (normal <= 0.1) return null

	const threshold = normal * 0.5
	const MIN_RUN = 3
	// A run survives up to two consecutive unmeasured days. A null used to end it, and a null is
	// routine — a day with no traffic at all yields one — so a ten-day outage split into 6 and 3,
	// the longer half was reported, and the onset date named a day INSIDE the outage rather than
	// its start. That date is the one thing the reader acts on.
	const MAX_GAP = 2

	// Every candidate, longest first. The "needs a before" rule used to be applied to the single
	// longest run and then ABORT the whole search, so a range that opens mid-outage reported
	// nothing at all — including any later incident it did have.
	const runs: Array<{ start: number; end: number }> = []
	let runStart: number | null = null
	let gap = 0
	for (let i = 0; i <= days.length; i++) {
		const value = i < days.length ? days[i] : undefined
		const low = value !== null && value !== undefined && value < threshold
		const unmeasured = i < days.length && (value === null || value === undefined)

		if (low) {
			if (runStart === null) runStart = i
			gap = 0
		} else if (unmeasured && runStart !== null && gap < MAX_GAP) {
			gap += 1
		} else if (runStart !== null) {
			// The run ends at the last LOW day, not at the gap that followed it.
			runs.push({ start: runStart, end: i - gap })
			runStart = null
			gap = 0
		}
	}
	runs.sort((a, b) => (b.end - b.start) - (a.end - a.start))

	const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length

	for (const run of runs) {
		if (run.end - run.start < MIN_RUN) continue
		const during = days.slice(run.start, run.end).filter((d): d is number => d !== null)
		const before = days.slice(0, run.start).filter((d): d is number => d !== null)
		// Without a before there is nothing to call this a CHANGE from — it is the range's normal.
		if (before.length < 3 || during.length === 0) continue

		const onset = dates[run.start]
		if (!onset) continue

		const beforeMean = mean(before)
		const after = days.slice(run.end).filter((d): d is number => d !== null)
		/*
		 * "Recovered" is a claim, and it now has to be earned.
		 *
		 * It used to mean only that the run did not touch the end of the array — so a null final day,
		 * or one day back above the threshold, printed "then recovered" while coverage sat at half
		 * its old level. This is the tool's one dated alarm and it could stand itself down on no
		 * evidence. Recovery means measured days after the run, averaging back near where they were.
		 */
		const recovered = after.length >= MIN_RUN && mean(after) >= beforeMean * 0.8

		return {
			onset,
			days: run.end - run.start,
			before: beforeMean,
			during: mean(during),
			ongoing: !recovered,
		}
	}

	return null
}

export function CrossSourceTimeline({ series, markers = [], currency, onBrush }: CrossSourceTimelineProps): React.ReactElement | null {
	const [hoverIndex, setHoverIndex] = useState<number | null>(null)
	// Whether to draw the constituent sources. Hover reveals them; so does keyboard focus and the
	// explicit toggle, because a chart whose detail exists only under a pointer is unreachable on a
	// phone and to anyone navigating by keyboard.
	/** Index the drag began at, or null when not dragging. */
	const [brushAnchor, setBrushAnchor] = useState<number | null>(null)
	/**
	 * The span being dragged, in day indices. Null when no drag is in flight.
	 *
	 * Deliberately NOT kept after release. Committing changes the range, which replaces the whole
	 * series underneath these indices — so a selection left drawn would be positioned against days
	 * that no longer exist, which is how it once produced NaN geometry. An earlier version of this
	 * comment claimed the selection stays drawn to confirm the gesture; it never did.
	 */
	const [brushed, setBrushed] = useState<[number, number] | null>(null)
	/** A stable id for this mounted chart, so its SVG defs cannot collide with another instance's. */
	const instanceId = React.useId().replace(/[^a-zA-Z0-9]/g, '')
	// Whether the reader arrived at this day by keyboard. Only then does the readout announce.
	//
	// The region is driven by `hoverIndex`, which a slow pointer sweep across ninety days changes
	// about ninety times — so a screen-reader user got the whole chart twice, once as the static
	// summary and once as an unthrottled stream. Keyboard stepping is the case the live region was
	// added for, and it changes one day at a time on purpose.
	const [steppedByKeyboard, setSteppedByKeyboard] = useState(false)

	/** Whether the last drag was too short to apply, so the chart can say so instead of ignoring it. */
	const [tooShort, setTooShort] = useState(false)
	/**
	 * The chart's rendered width in CSS pixels, so the viewBox can track it.
	 *
	 * With a FIXED 760-unit viewBox and height:auto, the uniform scale is paneWidth/760 — so
	 * `fontSize={11}` rendered at 5.8px in a 400px Studio pane and ~22px at full width, where the
	 * row labels came out larger than the section heading above them. The chart's height swung the
	 * same way, which made row height a function of how wide the pane happened to be.
	 *
	 * Making the viewBox equal the measured width pins the scale at exactly 1: type is 11px
	 * everywhere, stroke weights are what they say, and only the x range responds to the pane.
	 * WIDTH is the server-render default, and the first client measurement replaces it.
	 */
	const [measured, setMeasured] = useState(WIDTH)
	const frameRef = useRef<SVGSVGElement | null>(null)
	/**
	 * The chart element, as STATE as well as a ref.
	 *
	 * A ref alone cannot drive the measuring effect. The component returns null below three dates,
	 * so on a mount with no data the ref is null when the effect runs — and with a stable dep array
	 * the effect never runs again, leaving the chart pinned at the 760 default with no path out. A
	 * callback ref makes attachment an observable event.
	 */
	const [frameNode, setFrameNode] = useState<SVGSVGElement | null>(null)
	const attachFrame = useCallback((node: SVGSVGElement | null) => {
		frameRef.current = node
		setFrameNode(node)
	}, [])

	// Every date any series reported, ascending. Built from the union so a series with a gap does
	// not shorten the axis for the others.
	const dates = useMemo(() => {
		const all = new Set<string>()
		for (const s of series) for (const p of s.points) all.add(p.date)
		return [...all].sort()
	}, [series])

	const plotWidth = Math.max(120, measured - GUTTER - RIGHT_PAD)

	/*
	 * Row height tracks the plot width, instead of being a constant.
	 *
	 * The chart measures itself to hold type at 11px — a typographic concern — and then left the
	 * geometric one alone: a fixed 58px data band is 336x58 at a narrow pane and 1336x58 at a wide
	 * one. Twenty-three to one. Every series flattens into a horizontal smear exactly where the
	 * reader has the most room to look, and slope is the whole reason a time series is a line.
	 *
	 * Banked loosely toward a readable aspect and clamped at both ends, so a narrow pane does not
	 * get a squashed row and a wide one does not get a chart that will not fit on screen.
	 */
	const bandHeight = Math.round(Math.max(58, Math.min(150, plotWidth / 7)))
	const rowHeight = bandHeight + LABEL_STRIP + BASELINE_GUTTER

	// useLayoutEffect, and it measures once before the browser paints. With a plain effect the
	// first frame drew a 760-unit viewBox inside a real-width box with a fixed CSS height, and the
	// default preserveAspectRatio letterboxed it — a 400px pane rendered the whole chart at 52%
	// scale, centred in dead space, then snapped. That happened on every mount, so every tab switch
	// and every range change flashed it.
	React.useLayoutEffect(() => {
		const frame = frameNode
		if (!frame) return

		// Functional, so the effect does not depend on `measured`. Depending on it tore the
		// observer down and rebuilt it on every width change — avoidable churn, and the shape that
		// produces "ResizeObserver loop completed with undelivered notifications".
		const apply = (width: number) => {
			// Rounded, so a sub-pixel resize does not churn the whole path set. A zero width is a
			// collapsed or hidden pane and carries no information, so the last good width stands.
			if (width <= 0) return
			const next = Math.round(width)
			setMeasured((current) => (Math.abs(next - current) > 1 ? next : current))
		}

		apply(frame.getBoundingClientRect().width)
		if (typeof ResizeObserver === 'undefined') return

		const observer = new ResizeObserver((entries) => {
			const width = entries[0]?.contentRect.width
			if (width !== undefined) apply(width)
		})
		observer.observe(frame)
		return () => observer.disconnect()
	}, [frameNode])
	const height = TOP_PAD + series.length * rowHeight + AXIS_HEIGHT

	const x = useMemo(() => {
		if (dates.length === 0) return null
		return scaleUtc()
			.domain([new Date(`${dates[0]}T00:00:00Z`), new Date(`${dates[dates.length - 1]}T00:00:00Z`)])
			.range([GUTTER, GUTTER + plotWidth])
	}, [dates, plotWidth])

	/** Pointer position to a day index, in the shared viewBox space. */
	const indexAt = useCallback(
		(clientX: number) => {
			const frame = frameRef.current
			if (!frame || dates.length === 0) return null
			const box = frame.getBoundingClientRect()
			return dayIndexAt(clientX, box.left, box.width, measured, plotWidth, dates.length)
		},
		[dates.length, plotWidth, measured],
	)

	/**
	 * Apply a span, if it is long enough to draw.
	 *
	 * The floor is three days because that is what the chart itself needs — it returns null below
	 * three dates, and the panel gates the whole section the same way. A two-day brush was legal
	 * and produced a window in which the timeline, its heading, its data table and the brush
	 * affordance all disappeared: the instrument removed itself, leaving no way to widen back.
	 */
	const commit = useCallback(
		(from: number, to: number) => {
			if (!onBrush) return
			// Says so. This returned early and left nothing on screen, so the most likely mis-drag —
			// a short one — read as the chart ignoring the reader. The comment on the pointer-leave
			// handler rejects exactly this ("a silent no-op that looks like success") and then the
			// commit path did it.
			if (to - from < MIN_BRUSH_DAYS - 1) {
				// A click is not a failed drag. `to === from` means the pointer never moved — which is
				// the ordinary gesture for reading a day — and scolding it fired the refusal far more
				// often on non-gestures than on real mis-drags, training the reader to ignore the one
				// line of copy that carries a genuine one.
				setTooShort(to > from)
				return
			}
			setTooShort(false)
			const start = dates[from]
			const end = dates[to]
			if (start && end) onBrush(start, end)
		},
		[onBrush, dates],
	)

	const onMove = useCallback(
		(event: React.PointerEvent<SVGSVGElement>) => {
			const index = indexAt(event.clientX)
			if (index === null) return
			setSteppedByKeyboard(false)
			setHoverIndex(index)
			// Mid-drag: extend the selection rather than only moving the crosshair.
			if (brushAnchor !== null) {
				const from = Math.min(brushAnchor, index)
				const to = Math.max(brushAnchor, index)
				// Only when the span actually changes. A fresh array every pointer move re-rendered
				// the chart — and re-announced its live readout — on every pixel of a drag, where
				// setHoverIndex alone bails out on an unchanged index.
				setBrushed((current) => (current && current[0] === from && current[1] === to ? current : [from, to]))
			}
		},
		[indexAt, brushAnchor],
	)

	/**
	 * Which days get a date label, spread evenly from first to last.
	 *
	 * Always includes both ends. The count is driven by the measured plot width rather than fixed,
	 * so a wide pane is not left with three labels across a metre of axis.
	 *
	 * ABOVE the early return, and it must stay there. It sat below, so any render that bailed —
	 * fewer than three days, no series — called one hook fewer than the render before it, and React
	 * throws "Rendered fewer hooks than expected", taking the whole Studio pane rather than the
	 * chart. It was masked only because the panel happens to gate on the same three-day minimum,
	 * which makes this component's own documented guard dead code and the safety one caller away.
	 */
	const tickIndexes = useMemo(() => {
		if (dates.length === 0) return []
		if (dates.length === 1) return [0]
		const affordable = Math.max(2, Math.min(8, Math.floor(plotWidth / 90)))
		const step = (dates.length - 1) / (affordable - 1)
		const indexes = Array.from({ length: affordable }, (_, i) => Math.round(i * step))
		// Deduped: a short range can round two slots onto the same day, which would draw one label
		// on top of another and give the axis two identical ends.
		return [...new Set(indexes)]
	}, [dates.length, plotWidth])

	if (dates.length < 3 || series.length === 0 || !x) return null

	const hoveredDate = hoverIndex !== null ? dates[hoverIndex] : null


	// What the drawing says, in words. Serves a screen reader, anyone who cannot resolve the axis
	// type, and anyone reading a screenshot — the shaded region's whole argument was previously
	// available only as pixels.
	const shapeOf = (row: Series) => {
		const real = row.points.filter((p) => p.value !== null) as Array<{ date: string; value: number }>
		if (real.length === 0) return `${row.label}: no data`
		const top = real.reduce((best, p) => (p.value > best.value ? p : best), real[0]!)
		const total = real.reduce((sum, p) => sum + p.value, 0)

		// `role="img"` prunes the descendants, so this sentence IS the chart for a screen reader —
		// it has to describe what is actually drawn. An event row draws stems on the days something
		// happened, so describing it as a shape "peaking" somewhere asserted a curve that does not
		// exist, and on an all-zero row it read "peaking at $0" beside a row drawing nothing.
		if (row.mark === 'events') {
			const active = real.filter((p) => p.value !== 0)
			if (active.length === 0) {
				return `${row.label} (${row.source}): nothing on any of the ${real.length} days measured`
			}
			return `${row.label} (${row.source}): ${formatValue(total, row.unit, currency)} across `
				+ `${active.length} of ${real.length} days, the largest ${formatValue(top.value, row.unit, currency)} `
				+ `on ${tickLabel(new Date(`${top.date}T00:00:00Z`))}`
		}

		return `${row.label} (${row.source}): ${formatValue(total, row.unit, currency)} in total, `
			+ `peaking at ${formatValue(top.value, row.unit, currency)} on ${tickLabel(new Date(`${top.date}T00:00:00Z`))}`
	}

	const missed = series.flatMap((row) => {
		if (!row.shortfall) return []
		const seen = new Map(row.shortfall.points.map((p) => [p.date, p.value]))
		let gap = 0
		let excess = 0
		let worst: { date: string; ratio: number } | null = null

		// "Widest" needs a volume floor, because a ratio on an unbounded denominator is won by the
		// quietest day: one Vercel pageview and no GA4 scores a perfect 1.0 and beats a real
		// incident. At these volumes low-traffic days are routine, so without this the headline
		// sentence names a trivial Sunday most of the time. A tenth of the busiest day is the bar.
		const busiest = row.points.reduce((best, p) => Math.max(best, p.value ?? 0), 0)
		const floor = Math.max(1, busiest * 0.1)

		for (const point of row.points) {
			if (point.value === null) continue
			const saw = seen.get(point.date)
			if (saw == null) continue
			const difference = point.value - saw
			// Signed sums kept apart. Adding them let days where GA4 counted MORE — a prefetch, a
			// double-firing tag — quietly cancel days where it counted less, so a site with both
			// problems reported no gap at all.
			if (difference >= 0) gap += difference
			else excess += -difference
			const ratio = point.value > 0 ? 1 - saw / point.value : 0
			if (point.value >= floor && (!worst || ratio > worst.ratio)) worst = { date: point.date, ratio }
		}

		// Over-counting is its own finding, not the absence of one. It used to fall through the
		// `gap <= 0` guard and print nothing, so the failure mode with the loudest cause — a tag
		// installed twice — was the one the chart stayed silent about.
		// Both faults, separately, and never their difference. Printing `excess - gap` re-created
		// exactly the cancellation the accumulation above was split up to avoid: 1,100 over-counted
		// against 1,000 under-counted reported as "100 more". Returning early on it also suppressed
		// the under-count sentence — this tool's central figure — whenever a second, unrelated
		// defect happened to be larger.
		const sentences: string[] = []
		if (excess > 0) {
			sentences.push(`${row.shortfall.source} counted ${formatValue(Math.round(excess), row.unit, currency)} more `
				+ `${row.label.toLowerCase()} than ${row.source} on some days, which usually means a tag firing twice `
				+ `rather than extra traffic.`)
		}
		if (gap <= 0) return sentences

		// An incident, if there is one. Stated BEFORE the total, because "coverage fell on the 24th
		// and has not recovered" is a different kind of fact from "the gap was this big" — the first
		// is a fault with a date, the second is a quantity to caveat.
		const coverageByDay = row.points.map((point) => {
			if (point.value === null || point.value <= 0) return null
			const saw = seen.get(point.date)
			return saw == null ? null : saw / point.value
		})
		const incident = findCoverageIncident(
			coverageByDay,
			row.points.map((p) => p.date),
			row.points.map((p) => p.value),
		)
		if (incident) {
			sentences.push(
				`${row.shortfall.source} coverage fell from about ${formatPercent(incident.before, 0)} to `
				+ `${formatPercent(incident.during, 0)} on ${tickLabel(new Date(`${incident.onset}T00:00:00Z`))}`
				+ (incident.ongoing
					? `, and has stayed there for ${incident.days} days. That is a change on a date, not a standing shortfall — something altered on or around then.`
					: ` for ${incident.days} days, then recovered.`),
			)
		}

		// The total is stated whether or not a worst day can be named. It used to be discarded when
		// `worst` was null — which the volume floor made reachable, since a single big spike raises
		// the bar for every other day — so the tool's headline figure disappeared because the
		// SUPERLATIVE could not be computed. The floor was there to fix which day gets named, not
		// whether the total gets said.
		//
		// The unit, too: this built every sentence with formatCount, so a revenue shortfall read
		// "Sanity missed 1,234 revenue".
		const total = `${row.shortfall.source} missed ${formatValue(Math.round(gap), row.unit, currency)} `
			+ `${row.label.toLowerCase()} over this period`
		// Only a positive ratio is a gap. `worst` takes the maximum among floor-clearing days, and
		// when every one of those was over-counted that maximum is negative — "the gap was widest at
		// −24%", which is not a gap.
		sentences.push(worst && worst.ratio > 0
			? `${total}; the gap was widest on ${tickLabel(new Date(`${worst.date}T00:00:00Z`))} at ${formatPercent(worst.ratio, 0)}.`
			: `${total}.`)
		return sentences
	})

	const summary = `${dates.length} days from ${tickLabel(new Date(`${dates[0]}T00:00:00Z`))} to `
		+ `${tickLabel(new Date(`${dates[dates.length - 1]}T00:00:00Z`))}. `
		+ series.map(shapeOf).join('. ') + '. ' + missed.join(' ')
		+ (markers.length > 0 ? ` ${markers.length} campaign send${markers.length === 1 ? '' : 's'} marked.` : '')

	return (
		<Stack space={3}>
			{/*
			  * ABOVE the chart, at reading size, in a card.
			  *
			  * These are the tool's most actionable output — how much a source missed, and the date
			  * its coverage fell — and they were rendered `size={0} muted` inside the legend row,
			  * between the series key and the drag instructions. The smallest, faintest type on the
			  * page, styled as chart furniture, below the thing it explains. Three separate readers
			  * independently reported it as the best sentence in the product and the hardest to find.
			  */}
			{missed.length > 0 && (
				<Card padding={3} radius={2} tone="caution" border>
					<Stack space={2}>
						{missed.map((sentence) => <Text key={sentence} size={1}>{sentence}</Text>)}
					</Stack>
				</Card>
			)}

			<div style={frameStyle}>
				<svg
					ref={attachFrame}
					viewBox={`0 0 ${measured} ${height}`}
					// The viewBox tracks the measured width, so the scale is exactly 1 and every size
					// here is a real CSS pixel. Height is fixed rather than derived from the aspect
					// ratio, so rows keep their height whatever the pane does.
					// onPointerMove, not onMouseMove. The anchor and the commit were already pointer
					// events but the EXTENSION was not, and touch and pen send no compatibility
					// mousemove stream during a drag — so `brushed` stayed at [i, i], commit saw a
					// zero-length span, and the gesture did nothing while the legend advertised it.
					onPointerMove={onMove}
					// A selection in flight is abandoned when the pointer leaves, but nothing is left
					// drawn: a selection still on screen that never applied is a silent no-op that
					// looks like success.
					// tooShort is NOT cleared here. The message renders below the chart, so a reader who
					// mis-drags and then moves down to read the explanation crosses the boundary and
					// used to destroy it on the way. It clears on the next drag instead.
					onPointerLeave={() => { setHoverIndex(null); setBrushAnchor(null); setBrushed(null) }}
					onPointerDown={(event) => {
						if (!onBrush) return
						setTooShort(false)
						const index = indexAt(event.clientX)
						if (index === null) return
						event.preventDefault()
						// Captured, so a drag that ends outside the chart still commits. "From the
						// campaign send to today" is the most natural gesture here and it finishes at
						// the right edge — without capture the pointer left, the anchor was dropped,
						// and nothing happened.
						event.currentTarget.setPointerCapture(event.pointerId)
						setBrushAnchor(index)
						setBrushed([index, index])
					}}
					onPointerUp={(event) => {
						if (!onBrush || brushAnchor === null) return
						if (event.currentTarget.hasPointerCapture(event.pointerId)) {
							event.currentTarget.releasePointerCapture(event.pointerId)
						}
						const index = indexAt(event.clientX) ?? hoverIndex ?? brushAnchor
						const from = Math.min(brushAnchor, index)
						const to = Math.max(brushAnchor, index)
						setBrushAnchor(null)
						setBrushed(null)
						commit(from, to)
					}}
					style={{ width: '100%', height, display: 'block', cursor: onBrush ? 'col-resize' : 'default' }}
					tabIndex={0}
					// A group, not an image. role="img" told assistive technology there was nothing to
					// operate inside, on an element that takes arrow keys, Shift-selection and Enter;
					// screen readers in browse mode then swallowed those keys. The roledescription
					// keeps it announced as a chart, and the keyboard help is read with it.
					role="group"
					aria-roledescription="chart"
					// The label carries the SHAPE, not just the subject: peaks, dates and the size of
					// the gap are the facts the drawing conveys.
					aria-label={summary}
					aria-describedby={onBrush ? `${instanceId}-keys` : undefined}
					onFocus={() => setHoverIndex((current) => current ?? dates.length - 1)}
					// Leaving the chart abandons a half-made selection, so the next Shift+arrow starts
					// a fresh one rather than extending from a day the reader has forgotten.
					onBlur={() => { setHoverIndex(null); setBrushAnchor(null) }}
					onKeyDown={(event) => {
						// The chart this replaced had arrow-key day stepping and this one did not, so
						// the newer, more prominent chart regressed against the older one.
						let next: number | null = null
						const current = hoverIndex ?? dates.length - 1
						if (event.key === 'ArrowRight') next = Math.min(current + 1, dates.length - 1)
						if (event.key === 'ArrowLeft') next = Math.max(current - 1, 0)
						if (event.key === 'Home') next = 0
						if (event.key === 'End') next = dates.length - 1
						if (event.key === 'Escape') { setHoverIndex(null); setBrushed(null); setBrushAnchor(null); return }
						if (event.key === 'Enter' && brushed && onBrush) {
							event.preventDefault()
							commit(brushed[0], brushed[1])
							setBrushed(null)
							setBrushAnchor(null)
							return
						}
						if (next === null) return
						event.preventDefault()
						setSteppedByKeyboard(true)
						setHoverIndex(next)
						// A plain arrow ends any selection. The anchor used to survive it, so a later
						// Shift+arrow extended from a day chosen several steps earlier.
						if (!event.shiftKey && brushAnchor !== null) { setBrushAnchor(null); setBrushed(null) }
						// Shift extends a selection, so the brush is reachable without a pointer —
						// which matters more here than usual, since this is the tool's one
						// cross-filter and the pane is often narrow.
						if (event.shiftKey && onBrush) {
							// A FIXED anchor, held in its own state. Re-reading it as `brushed[0]` — the
							// minimum — meant extending leftward moved both ends together: [88,89] became
							// [87,88] became [86,87], stuck at two days forever. Since focus seeds the
							// cursor at the last day, shift+ArrowLeft is the natural keyboard gesture, so
							// the only cross-filter in the tool always failed and always scolded.
							const anchor = brushAnchor ?? current
							if (brushAnchor === null) setBrushAnchor(current)
							setBrushed([Math.min(anchor, next), Math.max(anchor, next)])
						}
					}}
				>
					{/* A rule at every date label, behind the data.
					    Without them the only way to answer "which day is this peak" was to hold a
					    pointer on it: three labels sat 38px below the last baseline with nothing
					    joining them to the rows, so dating a feature meant tracing an unruled column by
					    eye. Faint enough to stay behind the marks, present enough to read against. */}
					{tickIndexes.map((index) => {
						const date = dates[index]
						if (!date) return null
						const at = x(new Date(`${date}T00:00:00Z`))
						if (!Number.isFinite(at)) return null
						return (
							<line
								key={`grid-${date}`}
								x1={at}
								x2={at}
								y1={TOP_PAD}
								// Down to the axis type, not to the last baseline: the rules existed to let a
								// reader date a peak without hovering, and stopping 38px short of the labels
								// they connect to left exactly the gap they were meant to close.
								y2={height - AXIS_HEIGHT + 4}
								stroke={mark('chart.grid')}
								strokeWidth={1}
							/>
						)
					})}

					{series.map((row, rowIndex) => {
						// One colour per row, resolved once. Every mark in this row — line, stems, zero
						// ticks, region, label swatch — draws in it, so the row reads as one thing.
						const stroke = SERIES[colorFor(row.source, row.unit, row.color)]
						const shortfallStroke = row.shortfall
							? SERIES[colorFor(row.shortfall.source, row.unit, row.shortfall.color)]
							: null
						const top = TOP_PAD + rowIndex * rowHeight
						const bottom = top + rowHeight - BASELINE_GUTTER
						// The row label gets its own strip above the plot rather than sharing it. The
						// label sat at `top + 12` with the scale's maximum AT `top`, so by construction
						// the tallest point of every row — the peak day, the thing the row exists to
						// show — passed under its own name, along with the axis-max figure at `top + 4`.
						// Roughly a third of each band was type over data.
						const plotTop = top + LABEL_STRIP

						const values = row.points.map((p) => p.value).filter((v): v is number => v !== null)
						// The comparison counts toward the scale. It is drawn through the same generator
						// and inside the same clip, so a previous period that peaked HIGHER than this one
						// was cut off at the plot top rather than squashed — and a reader saw a ghost that
						// ran along the ceiling and flattened, which reads as "last period was flat" when
						// it was in fact bigger. The ghost is the only reference level on the chart; it has
						// to be inside the domain to be one.
						const comparisonValues = (row.comparison ?? [])
							.map((p) => p.value)
							.filter((v): v is number => v !== null)
						// Each row scales to ITSELF. That is the whole point of small multiples: no
						// shared scale means no invented correlation between rows.
						const peak = d3Max([...values, ...comparisonValues]) ?? 0
						// The floor drops below zero when the data does. Clipping each row to its band was
						// right, but the domain still started at 0, so a refund was positioned below the
						// baseline and therefore outside the clip — it went from bleeding into the next
						// row to not being drawn at all, while `shapeOf` still counted it in the row's
						// spoken total. The clip moved that bug rather than fixing it.
						const lowest = Math.min(0, ...values, ...comparisonValues)
						const y = row.domain
							? scaleLinear().domain(row.domain).range([bottom, plotTop])
							: scaleLinear().domain([lowest, peak || 1]).nice().range([bottom, plotTop])
						// Where zero sits once the domain may be negative — the baseline rule and the
						// stems both hang off this rather than off the bottom of the band.
						const zeroY = y(0)

						const at = (p: SeriesPoint) => x(new Date(`${p.date}T00:00:00Z`))
						const defined = (p: SeriesPoint) => p.value !== null

						// Linear, not monotone. The file's own header argues that a smooth curve through
						// seven sales draws revenue on days that had none, and switches those rows to
						// stems — then kept the curve on the count rows, where it invents values between
						// measured days just the same. On a week across a wide pane that is a chart made
						// almost entirely of interpolation.
						const lineGen = d3Line<SeriesPoint>().defined(defined).x(at).y((p) => y(p.value as number)).curve(curveLinear)

						// The blind spot: the area between what happened and what the lossier source
						// saw of it. Filled, not outlined, because it is a QUANTITY — the traffic the
						// analytics missed, drawn to scale, rather than a percentage on another tab.
						// Always visible, never hover-gated: the 24 August collapse announced itself
						// as this region widening, and putting that behind an interaction would
						// switch the alarm off.
						const shortfallPoints = row.shortfall?.points ?? []
						const path = row.mark === 'events' ? '' : lineGen(row.points) ?? ''

						// The previous window, positioned by offset: its own dates are meaningless here,
						// so point i is drawn at the x of day i of THIS window. That is what makes the
						// two shapes comparable rather than merely adjacent.
						const ghost = row.comparison && row.comparison.length > 1
							? lineGen(row.comparison.slice(0, dates.length).map((point, i) => ({
								date: dates[i] ?? point.date,
								value: point.value,
							}))) ?? ''
							: ''

						// One stem per day that had one. Width tracks the day slot so a year of data
						// stays a texture rather than a picket fence, with a floor so a single order
						// in a quarter is still findable.
						// The pitch is between ENDPOINTS, so it divides by the number of gaps, not the
						// number of days. The inter-stem gutter only exists when there is room for
						// one: at 365 days in a narrow pane the pitch is under a pixel, `pitch - 1`
						// goes negative, and the 1.5 floor then drew every stem wider than its own
						// day — adjacent days merged into a solid slab that overstated each one.
						const pitch = plotWidth / Math.max(1, dates.length - 1)
						const stemWidth = Math.max(1, Math.min(9, pitch > 2 ? pitch - 1 : pitch))
						// Non-zero, either sign. Filtering on `> 0` dropped refunds and chargebacks from
						// the drawing while `shapeOf` still counted them in the total, so the picture
						// and its own description disagreed.
						const stems = row.mark === 'events'
							? row.points.filter((p) => p.value !== null && (p.value as number) !== 0)
							: []

						// Days measured as zero, marked on the baseline. Drawing nothing for them made a
						// day with no sales identical to a day Sanity never reported — the one
						// distinction this package exists to keep (see the header of Figure.tsx). The
						// tick is at the axis, so it reads as "measured, and it was nothing".
						// Only where they can read as SEPARATE marks. At ninety days in a narrow pane the
						// pitch is under four pixels, so eighty-odd abutting ticks merge into a slightly
						// darker baseline — a thicker axis, not a row of measurements — and now that the
						// series is a complete calendar that is the normal case rather than the rare one.
						// Below the threshold the row being drawn at all is what says it was measured.
						const zeroes = row.mark === 'events' && pitch >= 6
							? row.points.filter((p) => p.value === 0)
							: []
						// The lossier source's own line, drawn always — it is named in the legend below.
						// The SAME generator, nulls left in, so `.defined()` breaks the line where GA4
						// reported nothing. Filtering them out first joined the surviving points into a
						// continuous stroke — so a GA4 outage, the single event this chart was built to
						// expose, was drawn as a smooth line straight through the missing days. The
						// shaded region beneath already broke correctly, so the fill and the line
						// disagreed about the same days and the one on top was the one that lied.
						// ALWAYS, not only when revealed.
						//
						// This was gated on the hover/pin state, so the region's own boundary existed
						// only while someone was pointing at the chart — and at rest the region was a
						// 1.40:1 wash with no perceivable extent at all. MARKS permits a fill under the
						// contrast floor only because it names a boundary that clears it; a boundary
						// behind an interaction does not satisfy that, it just hides the shortfall.
						const shortfallLine = row.shortfall ? lineGen(shortfallPoints) ?? '' : ''

						// Every mark is clipped to its own band.
						//
						// scaleLinear does not clamp, so two states the chart was recently taught to
						// draw escape their row: GA4 counting MORE than the complete source puts the
						// fill above the plot top and through the label strip into the row above, and a
						// refund puts a stem below the baseline and through the gutter into the row
						// below, where either reads as that row's data.
						// Namespaced per mounted chart. `row-clip-${rowIndex}` is document-global, so two
						// instances — a split pane, or this panel beside anything reusing the scheme —
						// both define `row-clip-0`, and every colliding row resolves to whichever was
						// parsed first, whose plot width came from a differently sized pane. Silent
						// mis-clipping, no error.
						const clipId = `${instanceId}-row-${rowIndex}`

						return (
							<g key={row.key}>
								<defs>
									<clipPath id={clipId}>
										<rect x={GUTTER} y={plotTop} width={plotWidth} height={Math.max(1, bottom - plotTop)} />
									</clipPath>
								</defs>
								<line x1={GUTTER} x2={GUTTER + plotWidth} y1={zeroY} y2={zeroY} stroke="currentColor" strokeWidth={1} opacity={0.45} />

								{/* The row names itself, in the dead strip above its own band. Small
								    multiples without in-place labels forfeit the thing they are for:
								    scanning down the stack and knowing what each band is. The label
								    used to live only in a wrapping legend whose order was not tied to
								    vertical position. */}
								{/* Inside the band, not in the gutter above it. At `top - 6` the label's
								    ascender sat four units below the PREVIOUS row's baseline and six
								    above its own — bound by proximity to the wrong band, which is the
								    one thing small multiples exist to get right. On row 0 it also ran
								    straight through the campaign marker dots. */}
								{/* A small block of the row's colour, immediately before its name. This is
								    the only place the mapping from colour to series is stated at full
								    size and in position, so a reader who glances at a line can name it
								    without consulting a legend elsewhere on the page. */}
								{/* Marked as furniture. It is the same colour as the row's data marks, so
								    anything counting marks by fill — the render tests do — would otherwise
								    count the label's swatch as a day that had an order. */}
								<rect data-swatch="" x={GUTTER + 4} y={top + 3} width={8} height={8} rx={2} fill={stroke} />
								<text x={GUTTER + 16} y={top + 11} fontSize={AXIS_TYPE} fill="currentColor" opacity={0.85} fontWeight={500}>
									{row.label}
								</text>
								{/* 0.5 put 11px type at about 3.9:1 on a white card, under the 4.5:1 floor for
						    text this size. The fill's alpha was measured and documented; the type's
						    was not. 0.72 clears it in both themes. */}
						<text x={GUTTER + plotWidth} y={top + 11} textAnchor="end" fontSize={AXIS_TYPE} fill="currentColor" opacity={0.72}>
									{row.source}{row.complete ? '' : ' · partial'}
								</text>

								{/* The axis top is what the scale REACHES, read back off the domain.
								    Printing the raw peak beside a .nice()d scale gave three different
								    numbers: a band topping out at 2,500, a label reading 2,356, and a
								    position corresponding to neither. */}
								<text x={GUTTER - 6} y={y(y.domain()[1] as number) + 4} textAnchor="end" fontSize={AXIS_TYPE} fill="currentColor" opacity={0.7}>
									{formatValue(y.domain()[1] as number, row.unit, currency)}
								</text>
								{/* Formatted, like the top of the same axis. A literal "0" sat under "$800.00"
						    or "43.0%" — the two ends of one axis written in different units. */}
						{/* The DOMAIN's floor, not a literal zero. The fix that was applied to the top of
						    this axis was never applied to its bottom, so a row containing a refund — where
						    `lowest` is negative — printed "US$0" at the band floor, and everything above
						    that rule read as positive. */}
						<text x={GUTTER - 6} y={bottom + 4} textAnchor="end" fontSize={AXIS_TYPE} fill="currentColor" opacity={0.7}>
							{formatValue(y.domain()[0] as number, row.unit, currency)}
						</text>

								{/* One alpha, measured, not tied to hover.
								    A previous comment claimed 0.26/0.34 cleared 3:1 and it did not —
								    computing the composite against the card gives 1.80:1 and 2.22:1 in
								    light. 0.48 gives 3.33:1 light and 4.16:1 dark, so one number serves
								    both themes. It is constant because a quantity that brightens when
								    the pointer enters the chart is jitter, not information. */}
								<g clipPath={`url(#${clipId})`}>
								{/* Behind everything, and quiet enough to read as context rather than as a
								    second answer. Dashed so it is distinguishable in a screenshot and to
								    anyone who cannot separate two greys. */}
								{ghost && (
									<path
										d={ghost}
										fill="none"
										stroke={mark('chart.ghost')}
										strokeWidth={1}
										strokeDasharray="2 3"
									/>
								)}
				{/* NO FILLED REGION. The two lines are enough.
				
				    The shaded area between them encoded the ABSOLUTE gap, and under a roughly flat
				    coverage rate the absolute gap is just the traffic curve scaled down — at 20%
				    coverage it is 0.8 times traffic and tracks it exactly. So every busy day drew a
				    wider alarm than every quiet day with no change whatever in the instrument. The
				    coverage row directly beneath this one already makes that argument, in its own
				    comment, to justify its own existence; it convicts the region above it.
				
				    What the region uniquely showed — the SIZE of the loss — is stated at reading size
				    in the caution card above the chart and is sortable in the table below it. The
				    dashed line stays: it shows the lossier source's own level, and the collapse
				    detector, the missed-pageviews sentence and the spoken summary all read from it. */}
								{/* The region's BOUNDARY, drawn because the registry promises it.
								
								    A fill this light cannot carry 3:1 and is not supposed to — what it
								    covers has to stay readable. MARKS therefore lets it sit under the
								    floor only by naming a `boundary` mark that does clear it, and until
								    now that boundary was declared and never drawn: a contract honoured in
								    the test and not in the picture, which is the exact defect the
								    registry was built to stop. This is the line that makes the region's
								    extent perceivable. */}
								{shortfallLine && (
									<path
										d={shortfallLine}
										fill="none"
										stroke={mark('chart.lossy')}
										strokeWidth={1.5}
										strokeDasharray="6 4"
									/>
								)}



								{zeroes.map((p) => {
									const cx = at(p)
									if (!Number.isFinite(cx)) return null
									return (
										<rect
											key={`zero-${p.date}`}
											x={Math.max(GUTTER, Math.min(GUTTER + plotWidth - stemWidth, cx - stemWidth / 2))}
											// Above the baseline, taller than it, and darker. At 1px and 0.3 opacity
											// sitting ON a rule drawn at 0.45, the distinction this exists to keep
											// was encoded below the baseline's own visibility.
											y={zeroY - 3}
											width={stemWidth}
											height={3}
											fill={stroke}
										/>
									)
								})}

								{stems.map((p) => {
									const cx = at(p)
									// Not `top`: that is the row band's origin, four lines up in the same scope.
									const headY = y(p.value as number)
									if (!Number.isFinite(cx) || !Number.isFinite(headY)) return null
									return (
										<rect
											key={p.date}
											// Clamped to the plot. The first and last day sit exactly on the
											// gutter edges, so a centred stem hung up to half its width outside
											// them — the first one into the y-axis label column.
											x={Math.max(GUTTER, Math.min(GUTTER + plotWidth - stemWidth, cx - stemWidth / 2))}
											y={Math.min(headY, zeroY)}
											width={stemWidth}
											// Floored at 1.5px: a day whose value rounds to nothing on this
											// scale still happened, and drawing it as zero height would say
											// it did not.
											height={Math.max(1.5, Math.abs(zeroY - headY))}
											fill={stroke}
										/>
									)
								})}

								{path && <path
									d={path}
									fill="none"
									stroke={stroke}
									strokeWidth={2}
									// Dashed only where the LINE's own source misses things. A row whose
									// line is complete stays solid even when it carries a blind-spot fill.
									//
									// Opaque, too. Opacity used to carry incompleteness alongside the dash,
									// which dropped an incomplete line to 2.6:1 on the light theme — one
									// encoding doing double duty and losing contrast for it.
									strokeDasharray={row.complete ? undefined : '6 4'}
								/>}
								</g>
							</g>
						)
					})}

					{/* Campaign sends and other dated events, drawn through every row at once — which
					    is the only way to see whether one moved the others. */}
					{markers.map((marker) => {
						const at = x(new Date(`${marker.date}T00:00:00Z`))
						if (!Number.isFinite(at)) return null
						return (
							<g key={`${marker.date}-${marker.label}`}>
								<line
									x1={at}
									x2={at}
									y1={TOP_PAD - 6}
									y2={TOP_PAD + series.length * rowHeight - BASELINE_GUTTER}
									stroke="currentColor"
									strokeWidth={1.25}
									strokeDasharray="4 3"
									opacity={0.5}
								/>
								<circle cx={at} cy={TOP_PAD - 8} r={3} fill="currentColor" opacity={0.7} />
							</g>
						)
					})}

					{/* The selection. Drawn as two dimmed flanks rather than a tinted middle, so the
					    chosen span keeps the card's own background and stays the most legible part of
					    the chart — a tint over the data would fight the marks it is meant to frame. */}
					{/* Bounds-checked against the CURRENT dates. `brushed` holds indices, and a commit
					    changes the range underneath it — so after narrowing, indices from the old
					    window pointed past the end of the new one, `dates[i]` was undefined, and both
					    rects rendered width="NaN". */}
					{brushed && brushed[1] > brushed[0] && brushed[1] < dates.length && (
						<g aria-hidden="true">
							{/* Scrimmed toward the CARD, not with currentColor. currentColor is near-white
							    on a dark card, so the "dimmed" flanks became the brightest part of the
							    chart and the selection the darkest — the inverse of the intent, in half
							    the installs. */}
							<rect
								x={GUTTER}
								y={TOP_PAD - 8}
								width={Math.max(0, x(new Date(`${dates[brushed[0]]}T00:00:00Z`)) - GUTTER)}
								height={series.length * rowHeight - 10}
								fill="var(--card-bg-color, #ffffff)"
								opacity={0.72}
							/>
							<rect
								x={x(new Date(`${dates[brushed[1]]}T00:00:00Z`))}
								y={TOP_PAD - 8}
								width={Math.max(0, GUTTER + plotWidth - x(new Date(`${dates[brushed[1]]}T00:00:00Z`)))}
								height={series.length * rowHeight - 10}
								fill="var(--card-bg-color, #ffffff)"
								opacity={0.72}
							/>
						</g>
					)}

					{hoveredDate && (
						<line
							x1={x(new Date(`${hoveredDate}T00:00:00Z`))}
							x2={x(new Date(`${hoveredDate}T00:00:00Z`))}
							y1={TOP_PAD - 6}
							y2={TOP_PAD + series.length * rowHeight - 18}
							stroke="currentColor"
							strokeWidth={1}
							opacity={0.8}
						/>
					)}

					{/* The shared date axis, once, at the bottom.
					    As many ticks as the measured width affords — it was fixed at three regardless,
					    so a 1400px pane got the same three labels as a 400px one, and the one thing
					    measuring the chart makes cheap went unused. ~90px per label keeps them from
					    touching at the longest label this formatter produces. */}
					{tickIndexes.map((index, position) => {
						const date = dates[index]
						if (!date) return null
						return (
							<text
								key={date}
								x={x(new Date(`${date}T00:00:00Z`))}
								y={height - 6}
								textAnchor={position === 0 ? 'start' : position === tickIndexes.length - 1 ? 'end' : 'middle'}
								fontSize={AXIS_TYPE}
								fill="currentColor"
								opacity={0.72}
							>
								{tickLabel(new Date(`${date}T00:00:00Z`))}
							</text>
						)
					})}
				</svg>

				{/* Anchored to the crosshair the svg already draws. Rendered outside the svg so it is
				    ordinary DOM — an SVG <foreignObject> is the alternative and is clipped by the
				    viewBox, which is exactly the edge case the flip exists to handle. */}
				{hoveredDate && (
					<HoverCard
						x={x(new Date(`${hoveredDate}T00:00:00Z`))}
						paneWidth={measured}
						date={tickLabel(new Date(`${hoveredDate}T00:00:00Z`))}
						rows={series.map((row) => {
							const point = row.points.find((p) => p.date === hoveredDate)
							const seen = row.shortfall?.points.find((p) => p.date === hoveredDate)
							return {
								key: row.key,
								label: row.label,
								color: SERIES[colorFor(row.source, row.unit, row.color)],
								// A dash, never a zero: a day this source did not measure is not a day it
								// measured nothing, and the whole package turns on that distinction.
								value: point && point.value !== null ? formatValue(point.value, row.unit, currency) : '—',
								seen: seen && seen.value !== null
									? `${row.shortfall?.source} ${formatValue(seen.value, row.unit, currency)}`
									: null,
							}
						})}
						events={markers.filter((m) => m.date === hoveredDate).map((m) => m.label)}
					/>
				)}
			</div>

			{onBrush && (
				<span id={`${instanceId}-keys`} style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' }}>
					Left and right arrows step through the days. Hold Shift to select a span, then press Enter to show only those days. Escape clears.
				</span>
			)}

			{/* The readout. Every series at the hovered date, so the co-movement question is answered
			    in numbers as well as in shape. */}
			<div style={readoutRow} aria-live={steppedByKeyboard ? 'polite' : 'off'}>
				<Text size={0} weight="medium">
					{/* The selection is confirmed where the gesture happens. The only confirmation was
					    a line above the tab strip, the full height of the panel away from the drag. */}
					{brushed && brushed[1] > brushed[0] && brushed[1] < dates.length
						? `${tickLabel(new Date(`${dates[brushed[0]]}T00:00:00Z`))} – ${tickLabel(new Date(`${dates[brushed[1]]}T00:00:00Z`))} · ${brushed[1] - brushed[0] + 1} days`
						: hoveredDate
							? tickLabel(new Date(`${hoveredDate}T00:00:00Z`))
							// Nothing, rather than an instruction. This is the readout slot: it exists to
							// hold the hovered day, and filling it with "Hover the chart to read a day"
							// meant the place where data appears permanently showed a sentence instead —
							// one that is also false on a touch screen. The row keeps its reserved height,
							// so the page still does not move when a day is picked up.
							: ''}
				</Text>
				{/* The same figures the floating card shows, kept here for the keyboard path and for
				    assistive technology: the card is positioned from a pointer coordinate, and a
				    reader stepping the chart with arrow keys needs the values announced in the live
				    region rather than drawn next to a crosshair they cannot see. Visually redundant
				    with the card by design — this is the accessible copy, not a second display. */}
				{hoveredDate && series.map((row) => {
					const point = row.points.find((p) => p.date === hoveredDate)
					const seen = row.shortfall?.points.find((p) => p.date === hoveredDate)
					return (
						<Text key={row.key} size={0} muted>
							{row.label}:{' '}
							{point && point.value !== null ? formatValue(point.value, row.unit, currency) : '—'}
							{seen && seen.value !== null && (
								<> · {row.shortfall?.source} saw {formatValue(seen.value, row.unit, currency)}</>
							)}
						</Text>
					)
				})}
				{hoveredDate && markers.filter((m) => m.date === hoveredDate).map((m) => (
					<Text key={m.label} size={0}>· {m.label}</Text>
				))}
			</div>

			{/* ONE legend, and every entry drawn in the colour and shape of the mark it names.
			
			    There used to be three. Each row inside the plot carried a coloured swatch beside its
			    name; the hover card carried a second set, also coloured; and this row underneath drew
			    ─── ╌╌╌ ▮▮▮ as TEXT GLYPHS inside a muted <Text>, so every swatch here came out grey
			    while the chart drew those same series blue, amber and green. A reader reported it as
			    "the legends don't match the graphs", which is exactly what it was.
			
			    The per-series rows are gone rather than recoloured: the in-plot legend already names
			    every row, at full size, in colour, beside the line it belongs to. What is left here is
			    only the marks that legend CANNOT carry — the ones drawn across rows or behind them,
			    which had no legend entry anywhere. */}
			<div style={legendRow}>
				{series.some((row) => row.shortfall) && (
					<>
						{/* The label existed on the Series type all along and was rendered nowhere, so
						    the dashed orange line along the top of the shaded area was an unexplained
						    mark that read as a second, disagreeing traffic measurement. */}
						<LegendKey
							swatch={<span style={legendDash(shortfallColour(series))} />}
							label={`${shortfallLabel(series)} — the dashed line`}
						/>

					</>
				)}
				{series.some((row) => (row.comparison?.length ?? 0) > 1) && (
					<LegendKey
						swatch={<span style={legendDash(mark('chart.ghost'))} />}
						label="The same days in the window you are comparing against"
					/>
				)}
				{markers.length > 0 && (
					<LegendKey
						swatch={<span style={legendMarker}><span style={legendMarkerDot} /></span>}
						label="Dashed rules with a dot mark campaign sends"
					/>
				)}
				{onBrush && (
					// The refusal replaces the instruction rather than sitting beside it, and it is a
					// live region: the reader has just dragged and is looking at the chart, not at the
					// small print under it.
					<Text size={0} muted={!tooShort} aria-live="polite">
						{tooShort
							? `That span was too short to apply — the chart needs at least ${MIN_BRUSH_DAYS} days. Drag a little wider.`
							: 'Drag across at least three days — or hold shift and use the arrow keys, then Enter — to narrow every panel to that span.'}
					</Text>
				)}
			</div>
		</Stack>
	)
}

/**
 * One legend entry: the mark as it is actually drawn, then what it means.
 *
 * The swatch is a real styled element rather than a text glyph, which is the whole point — a glyph
 * inside a muted <Text> inherits the muted colour, so the old legend was grey while the chart was
 * not.
 */
function LegendKey({ swatch, label }: { swatch: React.ReactElement; label: string }): React.ReactElement {
	return (
		<span style={legendKey}>
			<span aria-hidden="true">{swatch}</span>
			<Text size={0} muted>{label}</Text>
		</span>
	)
}

/** Swatch and label, on one baseline. */
const legendKey: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6 }

/**
 * A dashed line swatch, in the colour the line is drawn in.
 *
 * @param colour - the stroke
 */
function legendDash(colour: string): React.CSSProperties {
	return {
		display: 'inline-block',
		width: 18,
		height: 0,
		borderTop: `2px dashed ${colour}`,
	}
}

/**
 * A filled-region swatch: the fill, with the boundary that makes its extent visible.
 *
 * @param fill - the region colour, at the alpha it is drawn at
 * @param edge - the boundary stroke
 */
function legendBlock(fill: string, edge: string): React.CSSProperties {
	return {
		display: 'inline-block',
		width: 18,
		height: 10,
		background: fill,
		borderTop: `1.5px dashed ${edge}`,
	}
}

/**
 * The campaign-marker swatch: a dashed rule with the dot that sits on top of it.
 *
 * Drawn in `currentColor` at the marker's own opacity, because that is what the marker is drawn in
 * (CrossSourceTimeline's marker path, `stroke="currentColor" opacity={0.5}` with a filled dot at
 * 0.7). It previously borrowed `chart.grid` — a different colour at 0.18 alpha, around 1.17:1 on a
 * white card, and with no dot at all under a label that promises one.
 */
const legendMarker: React.CSSProperties = {
	display: 'inline-block',
	position: 'relative',
	width: 1,
	height: 12,
	borderLeft: '1px dashed currentColor',
	// The rule's OWN weight. The chart draws the line at 0.5 and only the dot at 0.7, so putting 0.7
	// on the whole element made the legend's rule heavier than the rule it names — the same class of
	// mismatch this legend work exists to remove.
	opacity: 0.5,
}

/**
 * The dot that sits on top of a campaign rule.
 *
 * A real element. It was a pair of box-shadows with zero spread, and a shadow with no spread
 * replicates the whole 1x12 border box rather than a point — so the "dot" rendered as a 2px x 12px
 * bar, sitting left of the rule instead of on it and overflowing 6px into the row above. The mark
 * it names is a 6px circle centred on the rule, 2px above its top.
 */
const legendMarkerDot: React.CSSProperties = {
	position: 'absolute',
	top: -3,
	left: -2.5,
	width: 6,
	height: 6,
	borderRadius: '50%',
	background: 'currentColor',
	opacity: 0.7,
}

/**
 * Which series key the shortfall is drawn in, so the legend and the plot cannot disagree.
 *
 * @param series - the stack
 */
function shortfallKey(series: readonly Series[]): SeriesKey {
	const row = series.find((r) => r.shortfall)
	return colorFor(row?.shortfall?.source ?? 'GA4', row?.unit ?? 'count', row?.shortfall?.color)
}

/**
 * The shortfall line's colour.
 *
 * @param series - the stack
 */
function shortfallColour(series: readonly Series[]): string {
	return SERIES[shortfallKey(series)]
}

/**
 * What the shortfall line is called.
 *
 * `Series['shortfall']['label']` is set by the panel and, until now, rendered nowhere in the
 * package — so the mark it names had no legend entry on any surface.
 *
 * @param series - the stack
 */
function shortfallLabel(series: readonly Series[]): string {
	return series.find((r) => r.shortfall)?.shortfall?.label ?? 'Seen by your analytics'
}

/** Chart frame. */
const frameStyle: React.CSSProperties = { width: '100%', overflow: 'hidden', position: 'relative' }

/**
 * The hover readout: every series at one date, wrapping on a narrow pane.
 *
 * The reserved height covers the wrapped case, not the empty one. At `minHeight: 18` the row grew
 * from one line to four or five on pointer-enter and shrank back on leave, pushing the legend, the
 * caveats and the disclosure sixty pixels down and up again — the page moving while the reader
 * tracks a crosshair across it. Reserving the maximum costs a band of empty space and buys a chart
 * that holds still.
 */
const readoutRow: React.CSSProperties = {
	display: 'flex',
	gap: SPACE.block,
	flexWrap: 'wrap',
	alignItems: 'baseline',
	minHeight: 54,
}


/** Legend, wrapping rather than overflowing. */
const legendRow: React.CSSProperties = {
	display: 'flex',
	gap: SPACE.block,
	flexWrap: 'wrap',
	alignItems: 'center',
}
