// Pure geometry and detection for the cross-source timeline: pointer-to-day mapping and coverage incidents.

/** Left gutter for each row's own y-axis labels — 7% of the width, not 52%. */
export const GUTTER = 52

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
