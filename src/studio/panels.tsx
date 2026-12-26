/**
 * The report panels.
 *
 * Every panel renders a table or labelled bars rather than a chart, and every one surfaces its own
 * caveats inline. Tables are the accessible representation as well as the visual one, so there is
 * no separate "view as data" toggle that could drift out of sync with what is displayed.
 *
 * Every array these panels read is accessed defensively, and that is not paranoia about the server.
 * The Studio bundle and the site's API route are separate deployments on separate schedules: a
 * Studio can be upgraded while its route still runs an older package, and then a field added in the
 * newer version simply is not in the response. On 2026-09-01 a Studio on 0.8.0 read `data.daily`
 * from a route still on 0.6.2 and took the whole tool down with "Cannot read properties of
 * undefined". A panel must degrade to showing less, never to a stack trace.
 */

import React from 'react'
import { Badge, Card, Flex, Heading, Label, Stack, Text } from '@overpunch/sanity-ui-compat'
import { ChartData, ContainmentBar, Delta, SPACE, panelStack, stackBlock, stackGroup, stackPair, formatDay, LicenceLadder, EstimateDotPlot, RatioFigure, FunnelChart, MetricFigure, NoticeList, MIN_DELTA_BASE, MIN_RATE_DENOMINATOR, ProportionChart, Section, SectionTitle, isContainment, SortableTable, formatCount, formatMoney, formatPercent, splitGrid } from './Figure'
import { formatFullDate, readableBucket } from './format'
import { CrossSourceTimeline } from './CrossSourceTimeline'
import { CampaignsSection } from './CampaignsSection'
import { SEND_WINDOW_DAYS } from '../core/ranges'
import { describeRank, weeklyRank } from '../core/rank'
import { samplingInterval } from '../core/capture'
import { spamKey, spamReason, splitSpam } from '../core/spam'
import { useRestoredSources } from './spamRestore'
import type {
	AcquisitionData,
	CheckStatus,
	SourceRow,
	TypefaceInterestRow,
	DiagnosticReport,
	CrossSourceDay,
	EmailCampaign,
	JourneyData,
	JourneySegment,
	JourneyStep,
	LandingPage,
	LibraryCoverageData,
	MeasurementHealthData,
	StyleDemandData,
	TypefaceInterestData,
} from '../reportData'
import { ok, partial, unavailable, type MetricValue } from '../types'
import {
	OLDER_ROUTE,
	averageOrderValue as averageOrderValueCore,
	finiteOrNull,
	metricOr,
	metricSortValue,
	revenueComparability,
	revenueCoversEveryOrder,
	revenuePerThousandSent,
	visitorsPerOrder,
} from '../core/metrics'

// Re-exported where they used to live, so existing imports from panels keep working.
export { revenueCoversEveryOrder, revenuePerThousandSent, visitorsPerOrder }

/**
 * Average order value with counts printed in the tool's locale.
 *
 * @param data - the overview payload
 */
export function averageOrderValue(data: MeasurementHealthData): MetricValue {
	return averageOrderValueCore(data, formatCount)
}

/** Days with fewer pageviews than this do not set the coverage row's scale: their ratio is noise. */
const MIN_COVERAGE_DAY_PAGEVIEWS = 20






/** A plain text button for the spam list, with a visible border (3:1 against the card). */
const spamButton: React.CSSProperties = {
	appearance: 'none',
	background: 'transparent',
	border: '1px solid var(--card-muted-fg-color, rgba(128,128,128,0.75))',
	borderRadius: 3,
	color: 'inherit',
	font: 'inherit',
	fontSize: '0.8em',
	padding: '3px 8px',
	cursor: 'pointer',
}

/** Identity for a source row: every dimension the report groups by. */
function acquisitionRowKey(row: SourceRow): string {
	return [row.source, row.channel, row.medium ?? '', row.campaign ?? ''].join(' \u203a ')
}

/** A figure with its period-over-period delta alongside, wrapping on a narrow pane. */
const figureRow: React.CSSProperties = {
	display: 'flex',
	alignItems: 'baseline',
	gap: SPACE.block,
	flexWrap: 'wrap',
}

/** Referrer links, marked as links without shouting. */



const sourceLink: React.CSSProperties = {
	color: 'inherit',
	textDecoration: 'underline',
	textUnderlineOffset: 3,
	textDecorationThickness: 1,
}

/**
 * Whether a GA4 source value is a real host worth linking.
 *
 * GA4's own buckets — (direct), (not set), (none) — look like sources in the table and are not
 * destinations. Linking them would produce a dead https://(direct) that erodes trust in every other
 * link on the page.
 */
function isLinkableHost(source: string): boolean {
	return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(source)
}

/**
 * The link for a landing path, or null when it must not be linked.
 *
 * Only a plain site-relative path (`/fonts/omnes`) on a known https origin becomes a link.
 * Protocol-relative values (`//elsewhere.test`), schemes and anything without a leading slash stay
 * text: landing paths are GA4 data, and GA4 accepts whatever a client sends it.
 *
 * @param origin - the site's origin, e.g. `https://www.dardenstudio.com`, or null
 * @param path - the landing path as reported
 */
export function landingHref(origin: string | null, path: string): string | null {
	if (!origin || !/^https:\/\/[a-z0-9.-]+$/i.test(origin)) return null
	if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) return null
	try {
		const url = new URL(path, origin)
		return url.origin === origin ? url.toString() : null
	} catch {
		return null
	}
}

/**
 * Card row that reflows by available width rather than by viewport breakpoints.
 *
 * The Studio panel is a resizable pane inside a Studio inside, sometimes, an iframe — its width has
 * little to do with the viewport, so `columns={[1, 3]}` was answering the wrong question. auto-fit
 * with a minimum also survives the compat shim falling back to a plain div, where a column token
 * would mean nothing.
 */
const cardGrid: React.CSSProperties = {
	display: 'grid',
	gridTemplateColumns: 'repeat(auto-fit, minmax(min(14rem, 100%), 1fr))',
	gap: SPACE.group,
}

/**
 * How many pageviews GA4 did not see on a day, or null when either side is unmeasured.
 *
 * Null rather than zero: a day one source did not report is not a day they agreed. Negative is
 * kept, not clamped — GA4 counting MORE than Vercel is a real and diagnosable state (a tag firing
 * twice), and hiding it behind a floor of zero would make the two failure modes look identical.
 *
 * @param day - one day of the cross-source series
 */
export function gapOf(day: { vercelPageviews: number | null; ga4Pageviews: number | null }): number | null {
	if (day.vercelPageviews === null || day.ga4Pageviews === null) return null
	return day.vercelPageviews - day.ga4Pageviews
}

/**
 * The fraction of a day's pageviews GA4 saw, or null when it cannot be computed.
 *
 * Null on a zero denominator as well as on a missing measurement: no traffic means no coverage
 * figure, and 0/0 rendered as 0% would put the quietest days at the top of a sort meant to find
 * the worst ones.
 *
 * @param day - one day of the cross-source series
 */
/** The coverage row's axis tops out here: 1.2 = 120% of the website's own count. */
export const COVERAGE_AXIS_CAP = 1.2

/**
 * The coverage row's axis: from 0 to the busiest-enough day's coverage, at least 100% and at most
 * COVERAGE_AXIS_CAP. Days under MIN_COVERAGE_DAY_PAGEVIEWS do not set it.
 *
 * @param days - the cross-source days
 */
export function coverageDomain(days: ReadonlyArray<{ vercelPageviews: number | null; ga4Pageviews: number | null }>): [number, number] {
	const tops = days.map((d) => (d.vercelPageviews !== null && d.ga4Pageviews !== null && d.vercelPageviews >= MIN_COVERAGE_DAY_PAGEVIEWS
		? d.ga4Pageviews / d.vercelPageviews
		: 0))
	return [0, Math.min(COVERAGE_AXIS_CAP, Math.max(1, ...tops))]
}

export function coverageOf(day: { vercelPageviews: number | null; ga4Pageviews: number | null }): number | null {
	if (day.vercelPageviews === null || day.ga4Pageviews === null || day.vercelPageviews <= 0) return null
	return day.ga4Pageviews / day.vercelPageviews
}

/**
 * Overview — the five-minute read.
 *
 * Revenue, orders, the mailing list, the cross-source timeline and the campaign table all used to
 * live on a tab called "Measurement health", whose own blurb announced it was about how much of
 * reality each source sees. Four of the five questions a foundry owner opens this for were filed
 * under plumbing, on tab four, behind a door labelled for the instrument. This is the same data,
 * first, under a heading that says what it is.
 */
export function OverviewPanel({ data, previous, onBrush }: {
	data: MeasurementHealthData
	previous?: MeasurementHealthData
	/** Narrow every panel to a span dragged on the timeline. */
	onBrush?: (start: string, end: string) => void
}): React.ReactElement {
	return (
		<div style={panelStack}>
			<Verdict data={data} previous={previous} />

			<div style={cardGrid}>
				<Card padding={3} radius={2} tone="transparent">
					<div style={stackBlock}>
						<Label size={1} muted>Revenue</Label>
						<div style={figureRow}>
							{/* One render path, told what the number is. The card used to take the currency
							    branch only on `ok` and fall through to MetricFigure — and therefore to the
							    COUNT formatter — for everything else. Revenue here is permanently partial,
							    because most orders predate the amount field, so the branch never fired and
							    the tab's headline money rendered as a bare "12,346". */}
							<MetricFigure
								metric={metricOr(data.revenue, OLDER_ROUTE)}
								label="Revenue"
								unit="money"
								currency={data.currency ?? null}
							/>
							{/* Money, with the previous ORDER count as the evidence: a revenue percentage
							    on five orders is as thin as an order percentage on five orders. */}
							{revenueComparability(data, previous, formatCount).comparable && (
								<Delta
									current={metricSortValue(data.revenue)}
									previous={metricSortValue(previous?.revenue)}
									unit="money"
									currency={data.currency ?? null}
									previousBasis={metricSortValue(previous?.orders)}
									basisNoun="orders"
								/>
							)}
						</div>
						{/* Withheld, and said why, when the two windows record amounts on very different
						    shares of their orders: the change would measure the record-keeping. */}
						{previous && !revenueComparability(data, previous, formatCount).comparable && (
							<Text size={0} muted>
								Not compared with the earlier window: amounts are recorded on{' '}
								{revenueComparability(data, previous, formatCount).nowCover} now but{' '}
								{revenueComparability(data, previous, formatCount).thenCover} then, so a change would
								mostly reflect which orders carry an amount.
							</Text>
						)}
						{/* The rank, beside the change rather than instead of it.
						
						    A percentage on these counts is the part that misleads — seven orders
						    against four is "+75%" and moves twenty-five points on one more sale —
						    but the change is still what a reader looks for first, so it stays. The
						    rank is what tells them whether the week was normal, which the percentage
						    never could. Exact quantities only: ranking a GA4 figure would rank the
						    instrument's mood alongside the business. */}
						{/* Gated on the SAME condition as the timeline's revenue row, which is the point.
						
						    `crossSource[].revenue` is `revenueByDate[date] ?? 0`, and a day whose orders
						    all lacked an amount has no key — so it is summed as a zero. The chart below
						    refuses to draw that series for exactly this reason; the rank line beside it
						    ranked weeks off the same numbers and announced "best of the last 13 weeks".
						    One chart declining to show a series while a sentence four inches up draws a
						    conclusion from it is the disagreement this whole review kept finding. */}
						{revenueCoversEveryOrder(data) && rankLine(data.crossSource, (d) => d.revenue) && (
							<Text size={0} muted>{rankLine(data.crossSource, (d) => d.revenue)}</Text>
						)}
					</div>
				</Card>
				<Card padding={3} radius={2} tone="transparent">
					<div style={stackBlock}>
						<Label size={1} muted>Orders</Label>
						<div style={figureRow}>
							<MetricFigure metric={metricOr(data.orders, OLDER_ROUTE)} label="Orders" />
							<Delta current={metricSortValue(data.orders)} previous={metricSortValue(previous?.orders)} />
						</div>
						{rankLine(data.crossSource, (d) => d.orders) && (
							<Text size={0} muted>{rankLine(data.crossSource, (d) => d.orders)}</Text>
						)}
					</div>
				</Card>
				<Card padding={3} radius={2} tone="transparent">
					<div style={stackBlock}>
						<Label size={1} muted>Traffic</Label>
						{/* The verdict asserts a traffic move; without this card the reader was told a
						    number changed and shown no number. Vercel's, because it is the complete
						    one — GA4's sessions differ from it by 86% on Darden. */}
						<div style={figureRow}>
							<MetricFigure metric={metricOr(data.vercelPageviews, OLDER_ROUTE)} label="Pageviews" />
							<Delta current={metricSortValue(data.vercelPageviews)} previous={metricSortValue(previous?.vercelPageviews)} />
						</div>
						{data.vercelPageviews && data.vercelPageviews.status !== 'unavailable' && (
							<Text size={0} muted>Pageviews, from the website’s own counter.</Text>
						)}
					</div>
				</Card>
				<Card padding={3} radius={2} tone="transparent">
					<div style={stackBlock}>
						{/* "Total", in the label, because this card sits in a row with Revenue, Orders and
						    Traffic — all scoped to the selected range — while it alone is Mailchimp's
						    current all-time count. On a Week range the growth line beneath is withheld
						    (Mailchimp reports growth by calendar month), so the card was a lifetime
						    figure standing unlabelled beside three period figures. */}
						<Label size={1} muted>Mailing list, total</Label>
						<div style={figureRow}>
							<MetricFigure metric={metricOr(data.audience, OLDER_ROUTE)} label="Mailing list members" />
							{/* audienceGrowth, not a delta between windows. `member_count` is Mailchimp's
							    CURRENT total and carries no date filter, so it is identical in this
							    envelope and the comparison one — the delta was structurally always
							    "no change", teaching the reader their list never moves, while the real
							    net change was computed server-side and rendered nowhere. */}
							{(() => {
								// Rendered directly. audienceGrowth is ALREADY the net change, so passing
								// it to Delta with a baseline of 0 printed "new from 0" on an established
								// list of four thousand people.
								const growth = metricSortValue(data.audienceGrowth)
								if (growth === null) {
									/*
									 * Absent SAYS why, rather than rendering nothing.
									 *
									 * `metricSortValue` returns null for any unavailable metric, so the reason
									 * the server took care to write — "Mailchimp reports list growth by
									 * calendar month, so this range has no start figure" — was discarded. And
									 * the start figure is only fetched when the range begins on the first of a
									 * month, which no preset range does. So on every range the card showed a
									 * bare total and nothing else, forever, and a foundry whose largest asset
									 * is its list would conclude the tool does not do growth.
									 *
									 * This is the one card that bypasses MetricFigure, which is exactly where
									 * the absent-versus-zero rule stopped being applied.
									 */
									// The calendar months the range overlaps, with their date: Mailchimp
									// counts growth by month, and no preset range starts on the 1st (UX A14).
									const since = data.audienceGrowthSinceMonth
									const sinceValue = since ? metricSortValue(since.value) : null
									if (since && sinceValue !== null) {
										return (
											<Text size={1} muted>
												{sinceValue > 0 ? '+' : ''}{formatCount(sinceValue)} since {formatFullDate(since.from)}
											</Text>
										)
									}
									const reason = data.audienceGrowth?.status === 'unavailable'
										? data.audienceGrowth.detail
										: null
									return reason ? <Text size={0} muted>{reason}</Text> : null
								}
								return (
									<Text size={1} muted>
										{growth > 0 ? '+' : ''}{formatCount(growth)} this period
									</Text>
								)
							})()}
						</div>
						{data.audience && data.audience.status !== 'unavailable' && (
							<Text size={0} muted>
								Everyone subscribed today, not just this period. Mailchimp&rsquo;s own count, so it is
								not consent-gated or blockable.
							</Text>
						)}
					</div>
				</Card>
			</div>

			{/*
			  * The two ratios a foundry would quote, which the tool held both halves of and never
			  * divided. Revenue and Orders sat in adjacent cards; sessions and orders sat on adjacent
			  * tabs. Derived here, so neither costs a query.
			  */}
			<div style={cardGrid}>
				<Card padding={3} radius={2} tone="transparent">
					<div style={stackBlock}>
						<Label size={1} muted>Average order</Label>
						{/* The same treatment as visitors per order: the denominator is the whole
						    story here, since at Darden only 2 of 7 orders carry an amount. */}
						<RatioFigure
							value={metricSortValue(averageOrderValue(data))}
							format={(v) => formatMoney(v, data.currency ?? null)}
							parts={[
								{ label: 'taken', value: metricSortValue(data.revenue), format: (v) => formatMoney(v, data.currency ?? null) },
								{ label: 'orders with an amount', value: finiteOrNull(data.ordersWithTotal) },
							]}
							unavailable={<MetricFigure metric={averageOrderValue(data)} label="Average order value" />}
						/>
						{averageOrderValue(data).status === 'partial' && (averageOrderValue(data) as { note?: string }).note && (
							<Text size={0} muted>{(averageOrderValue(data) as { note?: string }).note}</Text>
						)}
						{averageOrderValue(data).status === 'ok' && (
							<Text size={0} muted>
								{/* Only when it IS exact. Gated on `!== 'unavailable'` this rendered directly
								    beneath "Averaged over the 2 of 7 orders that carry an amount", so the card
								    stated a caveat and then denied it, eight words apart. */}
								From your orders, so exact.
							</Text>
						)}
					</div>
				</Card>

				<Card padding={3} radius={2} tone="transparent">
					<div style={stackBlock}>
						<Label size={1} muted>Visitors per order</Label>
						{/* Turn it over to see what it is made of.
						
						    At seven orders a quarter this is the least trustworthy figure on the tab
						    and among the most quotable — one more sale moves 337 to 295. The package
						    withholds a rate below its floor everywhere else, which is right for a rate
						    nobody asked for and wrong for one they did, because it leaves them nothing.
						    Showing the counts on the other face lets a reader learn how thin the
						    arithmetic is for themselves, which lands harder than a caveat they skim. */}
						<RatioFigure
							value={metricSortValue(visitorsPerOrder(data))}
							format={(v) => formatCount(v)}
							parts={[
								{ label: 'visitors', value: metricSortValue(data.vercelVisitors) },
								{ label: 'orders', value: metricSortValue(data.orders) },
							]}
							unavailable={<MetricFigure metric={visitorsPerOrder(data)} label="Visitors per order" />}
						/>
						{data.vercelVisitors && data.vercelVisitors.status !== 'unavailable' && (
							<Text size={0} muted>
								Website visitors for each order. The real number is lower: some visitors are bots or people who came back.
							</Text>
						)}
					</div>
				</Card>
			</div>

			{(data.crossSource?.length ?? 0) >= 3 && (
				<div style={stackBlock}>
					<SectionTitle title="Day by day" />
					{/* Forty words defending a design decision to a reader who never proposed the
					    alternative had escaped from a code comment into the UI. What the reader needs
					    is how to read the chart, not why it was drawn this way. */}
					<Text size={1} muted>
						Each row has its own scale, so the rows cannot be compared by height — only by
						shape.
					</Text>
					<CrossSourceTimeline
						onBrush={onBrush}
						currency={data.currency ?? null}
						markers={data.timelineEvents ?? []}
						series={[
							{
								// One traffic row, not two. The line is what happened; GA4's view of it
								// is the shaded area beneath. Two peer lines made the reader reconcile
								// before getting an answer, and GA4 is not a competing estimate of
								// pageviews — it is a lossy subset of them.
								key: 'traffic',
								label: 'Pageviews',
								source: 'Vercel',
								complete: true,
								unit: 'count',
								points: (data.crossSource ?? []).map((d) => ({ date: d.date, value: d.vercelPageviews })),
								// The same row last period, so the reader can see whether this shape is normal.
								comparison: previous?.crossSource?.length
									? previous.crossSource.map((d) => ({ date: d.date, value: d.vercelPageviews }))
									: undefined,
								shortfall: {
									label: 'Seen by Google Analytics',
									source: 'GA4',
									// PAGEVIEWS, not sessions. The region encodes the difference between
									// these two as an area, so both sides must be the same unit — this
									// previously shaded sessions under a pageview line, overstating the
									// loss by the pageviews-per-session ratio.
									points: (data.crossSource ?? []).map((d) => ({ date: d.date, value: d.ga4Pageviews })),
								},
							},
							/*
							 * Coverage as its own row, on a fixed 0–100% axis.
							 *
							 * The shaded band under the traffic line is an ABSOLUTE quantity — Vercel
							 * minus GA4 — so under a flat 20% coverage it is 0.8 times the traffic curve
							 * and tracks it exactly. Every busy day therefore shows a wider alarm than
							 * every quiet day with no change whatever in the instrument, and the one
							 * distinction this tool exists to draw — a standing shortfall against a dated
							 * collapse — is the one the encoding could not show. It had to be asserted in
							 * prose by a detector instead, which made that sentence the reader's only
							 * witness to its own subject.
							 *
							 * As a proportion it draws itself: a standing shortfall is a flat line, a
							 * collapse is a step with a date under it, a gradual decay is a ramp that
							 * plainly is not an event, and a partial recovery is a line that visibly did
							 * not return. The reader can check the sentence rather than trust it.
							 */
							...((data.crossSource ?? []).some((d) => d.vercelPageviews !== null && d.ga4Pageviews !== null)
								? [{
									key: 'coverage',
									label: 'Share Google Analytics saw',
									source: 'GA4' as const,
									complete: true,
									unit: 'percent' as const,
									// Fixed at the bottom, open at the top.
									//
									// The lower bound is fixed so a site at a flat 20% cannot scale itself
									// to full height and read as healthy. The UPPER bound is not clamped,
									// because over-counting is a real fault with its own interpretation
									// branch — and the card further down this very file refuses the same
									// clamp in prose, saying `Math.min(1, …)` rendered a tag reporting
									// 250% of reality as a flat 100% under the heading "How much GA4 is
									// seeing", i.e. perfect. One quantity, two opposite policies, one
									// file: the row drew a double-firing tag as a healthy flat line while
									// the sentence beside it called the over-count out.
									//
									// The top is set by days with enough traffic to mean something. A
									// day of three pageviews where GA4 saw nine is 300%, and it set the
									// axis for the whole range, flattening every real day to a sliver.
									// Such a day still draws; it is clipped at the top of its row.
									//
									// CAPPED at 120%. Uncapped, one real day at 300% (a page counted
									// twice, a crawler) set the axis for the whole range and every
									// ordinary day became a sliver at the bottom. Days above the cap are
									// drawn as a marker at the top edge, and their value is in the readout
									// and the table, so nothing is hidden.
									domain: coverageDomain(data.crossSource ?? []),
									points: (data.crossSource ?? []).map((d) => ({
										date: d.date,
										value: d.vercelPageviews !== null && d.ga4Pageviews !== null && d.vercelPageviews > 0
											? d.ga4Pageviews / d.vercelPageviews
											: null,
									})),
									// The most valuable ghost in the chart: a collapse reads as a step away
									// from last period's flat line, whether or not the detector fired.
									comparison: previous?.crossSource?.length
										? previous.crossSource.map((d) => ({
											date: d.date,
											value: d.vercelPageviews !== null && d.ga4Pageviews !== null && d.vercelPageviews > 0
												? d.ga4Pageviews / d.vercelPageviews
												: null,
										}))
										: undefined,
								}]
								: []),
							// ORDERS ALWAYS, revenue only when it covers every order.
							//
							// This used to draw revenue whenever ANY day had a revenue figure, and
							// otherwise orders — never both. Combined with the server filling a day's
							// revenue as `revenueByDate[date] ?? 0`, that meant a day carrying a real
							// order with no recorded amount arrived as a measured ZERO, and the row drew
							// a zero-tick on it: the mark whose own comment says "measured, and it was
							// nothing".
							//
							// At Darden 11 of 69 orders carry an amount, so the flagship chart was
							// asserting that no sale happened on 58 days that had sales — the package's
							// founding distinction inverted inside its most prominent encoding. Orders
							// are exact and complete whatever the amounts say, so they are the row that
							// is always honest.
							{
								key: 'orders',
								label: 'Orders',
								source: 'Sanity' as const,
								complete: true,
								unit: 'count' as const,
								// A sale is an event on a date, not a level that varies day to day.
								mark: 'events' as const,
								points: (data.crossSource ?? []).map((d) => ({ date: d.date, value: d.orders })),
							},
							...(revenueCoversEveryOrder(data)
								? [{
									key: 'revenue',
									label: 'Revenue',
									source: 'Sanity' as const,
									complete: true,
									unit: 'money' as const,
									mark: 'events' as const,
									points: (data.crossSource ?? []).map((d) => ({ date: d.date, value: d.revenue })),
								}]
								: []),
						]}
					/>

					{data.vercelDailyUnavailable && (
						// Restored. Vercel's aggregate endpoint caps at 62 day-buckets, so on Quarter and
						// Year the pageview row has no data at all — and the sentence explaining that was
						// deleted along with the "Day by day" section when this panel was split, leaving
						// two of the four ranges drawing an empty band under "Everything, on one time
						// axis" on the default tab with nothing to say why.
						<Text size={1} muted>
							Vercel reports a range this long in weekly buckets, so the pageview row is empty
							here. Choose Week or Month to see it.
						</Text>
					)}

					<ChartData<CrossSourceDay>
						// No note. "A negative miss means GA4 counted more than Vercel that day —
						// usually a tag firing twice" was the THIRD copy of that sentence on one
						// screen: the timeline's caution card says it against a live finding, and the
						// over-count notice says it again beside the capture estimates. A reader who
						// meets a claim three times stops reading the register it arrives in. It
						// stays where it is attached to something that actually happened.
						label="Show these figures as a table"
						rows={data.crossSource ?? []}
						rowKey={(d) => d.date}
						exportName="timeline"
						// Filterable, like every other table in the tool. This one carries the columns
						// the whole package exists for and was the only table with no filter box.
						filterOn={(d) => d.date}
						columns={[
							{ key: 'date', label: 'Date', sortValue: (d) => d.date, render: (d) => <Text size={1}>{d.date}</Text> },
							{
								key: 'vercel', label: 'Pageviews', numeric: true,
								sortValue: (d) => d.vercelPageviews,
								render: (d) => <Text size={1}>{d.vercelPageviews === null ? '—' : formatCount(d.vercelPageviews)}</Text>,
							},
							{
								key: 'ga4', label: 'Seen by Google Analytics', numeric: true,
								sortValue: (d) => d.ga4Pageviews,
								render: (d) => <Text size={1}>{d.ga4Pageviews === null ? '—' : formatCount(d.ga4Pageviews)}</Text>,
							},
							{
								/*
								 * The disagreement, as a number you can sort on.
								 *
								 * This table held `Pageviews` and `Seen by GA4` as separate columns and
								 * nothing joining them, so the one quantity this whole tool exists to
								 * surface was the one column missing from the only table that could hold
								 * it. "Which day did GA4 lose most" was answerable by eye, or by the
								 * single worst-day sentence under the chart, and by nothing else — not
								 * sortable, not filterable, not in the CSV.
								 */
								key: 'missed', label: 'Missed by Google Analytics', numeric: true,
								sortValue: (d) => gapOf(d),
								render: (d) => {
									const gap = gapOf(d)
									return <Text size={1}>{gap === null ? '—' : formatCount(gap)}</Text>
								},
							},
							{
								/*
								 * The same disagreement as a proportion, because the two rank days
								 * differently and both questions are real: the absolute column finds the
								 * day that cost the most, this one finds the day the instrument worked
								 * worst. Sorting on it is how a reader dates a collapse.
								 */
								key: 'coverage', label: 'Share Google Analytics saw', numeric: true,
								sortValue: (d) => coverageOf(d),
								// The FORMATTED value, matching the cell. Passing the raw ratio through
								// shipped 0.06666666666666667 into a CSV column whose cell reads "7%" —
								// verbatim the case exportValue exists to prevent.
								exportValue: (d) => {
									const coverage = coverageOf(d)
									return coverage === null ? null : formatPercent(coverage, 0)
								},
								render: (d) => {
									const coverage = coverageOf(d)
									return <Text size={1}>{coverage === null ? '—' : formatPercent(coverage, 0)}</Text>
								},
							},
							{
								key: 'orders', label: 'Orders', numeric: true,
								sortValue: (d) => d.orders,
								render: (d) => <Text size={1}>{d.orders === null ? '—' : formatCount(d.orders)}</Text>,
							},
							{
								key: 'revenue', label: 'Revenue', numeric: true,
								sortValue: (d) => d.revenue,
								exportValue: (d) => (d.revenue === null ? null : formatMoney(d.revenue, data.currency ?? null)),
								render: (d) => <Text size={1}>{d.revenue === null ? '—' : formatMoney(d.revenue, data.currency ?? null)}</Text>,
							},
						]}
					/>
				</div>
			)}


			{/* STAYS HERE, open, and a real Section.
			
			    A review argued this belongs on Acquisition — an email send is a channel with a date
			    and a click count, sitting on the default tab only because Mailchimp arrives in this
			    report's envelope. Two things say otherwise.
			
			    The valuable half cannot travel. `attributeToSends` computes "Orders after" and
			    "Per 1,000 sent" from `crossSource`, the daily order series assembled on THIS report,
			    and `timelineEvents` derives its markers from these same campaigns — so moving the
			    table would make Acquisition fetch Mailchimp and the order series independently while
			    this report kept fetching Mailchimp anyway. Two duplicated upstream calls to relocate
			    a table.
			
			    And it must not fold. "Did that send sell anything" is asked within hours of every
			    send, two to four times a month; this is the one email question Google Analytics
			    cannot answer, because both the send times and the order times here are exact. The
			    band below folds material that is CONSULTED. This is read.
			
			    What it gains is the subtitle, which carries the one claim these columns do not
			    make — the half a reader who takes "after" for "because of" will otherwise miss. */}
			{(data.campaigns?.length ?? 0) > 0 && (
				<Section
					title="Email campaigns"
					subtitle="What your order book recorded after each send — what happened next, not what the send caused."
				>
					<Text size={1} muted>
						Clicks are distinct subscribers. Opens are not shown: Apple Mail fetches images on
						the recipient&rsquo;s behalf, so an open is often the mail client rather than a person.
					</Text>
					{/* Said once, above the table, rather than in a tooltip on every cell. The claim these
					    columns do NOT make is the important half, and a reader who takes "after" for
					    "because of" will over-credit the newsletter. */}
					<Text size={1} muted>
						The last two columns count what your order book records in the {SEND_WINDOW_DAYS} days
						after each send, ending early if another send lands first. They are what happened
						next, not what the send caused &mdash; but unlike anything GA4 can tell you about
						email, both the send times and the order times are exact.
					</Text>
					<SortableTable<EmailCampaign>
						caption="Email campaigns by clicks"
						initialSort="clicks"
						rows={data.campaigns ?? []}
						rowKey={(c) => `${c.sentAt}-${c.title}`}
						filterOn={(c) => `${c.title} ${c.subject}`}
						filterPlaceholder="Filter campaigns"
						exportName="email-campaigns"
						columns={[
							{
								key: 'title',
								label: 'Campaign',
								sortValue: (c) => c.title,
								render: (c) => (
									<Stack space={1}>
										<Text size={1}>{c.title}</Text>
										<Text size={0} muted>{c.sentAt.slice(0, 10)}</Text>
									</Stack>
								),
							},
							{ key: 'sent', label: 'Sent', numeric: true, sortValue: (c) => c.sent, render: (c) => <Text size={1}>{formatCount(c.sent)}</Text> },
							// No Opens column. The caption above the table told the reader, in the tool's
							// own words, to "sort on clicks, not opens" because Apple Mail Privacy
							// Protection fetches images on the recipient's behalf. A column whose own
							// caption instructs you not to read it should not be a column — and the
							// warning gets shorter as a result.
							{ key: 'clicks', label: 'Clicks', numeric: true, sortValue: (c) => c.clicks, render: (c) => <Text size={1}>{formatCount(c.clicks)}</Text> },
							{
								key: 'unsub',
								label: 'Unsubscribed',
								numeric: true,
								sortValue: (c) => c.unsubscribed,
								render: (c) => <Text size={1} muted>{formatCount(c.unsubscribed)}</Text>,
							},
							{
								key: 'ordersAfter',
								label: 'Orders after',
								numeric: true,
								sortValue: (c) => c.ordersAfter ?? null,
								exportValue: (c) => c.ordersAfter ?? null,
								render: (c) => (
									<Text size={1}>
										{c.ordersAfter === null || c.ordersAfter === undefined ? '—' : formatCount(c.ordersAfter)}
										{/* A send on the last day of the range has not had its days yet. Without
										    this it reads as a campaign that sold nothing, which is a conclusion
										    about the campaign drawn from the shape of the window. */}
										{c.windowComplete === false && c.ordersAfter !== null && c.ordersAfter !== undefined && (
											<Text as="span" size={0} muted> so far</Text>
										)}
									</Text>
								),
							},
							{
								key: 'revenuePerThousand',
								label: 'Per 1,000 sent',
								numeric: true,
								// Per thousand, not per send: a foundry's sends run to thousands of addresses
								// against a handful of orders, so per-send lands at fractions of a cent and
								// every campaign renders as the same rounded zero.
								sortValue: (c) => revenuePerThousandSent(c),
								exportValue: (c) => revenuePerThousandSent(c),
								render: (c) => {
									const value = revenuePerThousandSent(c)
									if (value === null) return <Text size={1}>—</Text>
									// The rate AND its numerator, because the denominator is already a column.
									//
									// A card gets a toggle to turn a ratio over and show what it is made of;
									// a table cannot, without twenty buttons. But a table does not need one:
									// `Sent` is a column already, so printing the money underneath completes
									// the arithmetic in place. The reader can see that US$350 per thousand is
									// US$700 over 2,000 addresses, and judge it.
									return (
										<Stack space={1}>
											<Text size={1}>{formatMoney(value, data.currency ?? null)}</Text>
											{c.revenueAfter !== null && c.revenueAfter !== undefined && (
												// Not "from US$834": everywhere else in the tool "from" is a comparison
												// baseline, so "US$176 from US$834" read as a fall from 834 to 176.
												<Text size={0} muted>
													of {formatMoney(c.revenueAfter, data.currency ?? null)} in orders after
												</Text>
											)}
										</Stack>
									)
								},
							},
						]}
					/>
				</Section>
			)}

		</div>
	)
}

/**
 * One line saying whether this week was normal.
 *
 * Every input was already computed and the reader was left to derive the conclusion themselves,
 * from levels, across four tabs, by comparing arrows. For someone with five minutes on a Monday
 * that derivation IS the work, and the tool was making them do all of it.
 */
function Verdict({ data, previous }: { data: MeasurementHealthData; previous?: MeasurementHealthData }): React.ReactElement | null {
	const parts: string[] = []

	const say = (label: string, now: MetricValue | undefined, before: MetricValue | undefined, unit: 'money' | 'count') => {
		const a = metricSortValue(now)
		const b = metricSortValue(before)
		if (a === null) return
		if (b === null || b === 0) {
			parts.push(`${label} ${unit === 'money' ? formatMoney(a, data.currency ?? null) : formatCount(a)}`)
			return
		}
		const change = (a - b) / Math.abs(b)
		/*
		 * "Flat" carries its number when there is one.
		 *
		 * Two definitions of flat sat ten pixels apart on the same panel: this line called a move
		 * under 5% flat, while the card beneath it drew an arrow above 0.5% — so the headline could
		 * read "Traffic flat" in the largest type directly above a Traffic card reading "↑ +4% from
		 * 2,266". The suppression is still right at these volumes; contradicting the card was not.
		 * Saying "little changed (+4%)" keeps the judgement and agrees with what is on screen.
		 */
		if (Math.abs(change) < 0.05) {
			parts.push(Math.abs(change) < 0.005
				? `${label} flat`
				: `${label} little changed (${change > 0 ? '+' : '−'}${formatPercent(Math.abs(change), 0)})`)
		}
		/*
		 * A money move carries its amounts, and a percentage alone is suppressed on thin volumes.
		 *
		 * "Revenue down 62%" was printed in the largest type on the page. At two orders a month that
		 * is one order not landing, and the card beneath — which does print its baseline — is smaller
		 * and read second. Every neighbouring component already knows this: Delta's own comment says
		 * an 18% move might be one order, and the typeface blurb says a family with one or two sales
		 * swings a long way. The headline was the one place that skipped it.
		 */
		else if (unit === 'money') {
			parts.push(`${label} ${change > 0 ? 'up' : 'down'} to ${formatMoney(a, data.currency ?? null)} from ${formatMoney(b, data.currency ?? null)}`)
		}
		// Counts below the floor state themselves rather than a ratio, exactly as Delta now does on
		// the card beside this sentence. Otherwise the verdict read "Orders up 75%" in the largest
		// type on the tab while the Orders card directly beneath it said "↑ from 4" with no
		// percentage at all — the headline and its own evidence disagreeing on one screen, which is
		// the specific failure this whole review kept finding.
		else if (Math.abs(b) < MIN_DELTA_BASE) {
			parts.push(`${label} ${formatCount(a)}, was ${formatCount(b)}`)
		}
		else parts.push(`${label} ${change > 0 ? 'up' : 'down'} ${formatPercent(Math.abs(change), 0)}`)
	}

	// Revenue is compared only when both windows record amounts on a similar share of their orders.
	if (revenueComparability(data, previous).comparable) say('Revenue', data.revenue, previous?.revenue, 'money')
	else say('Revenue', data.revenue, undefined, 'money')
	// Orders, between the two. At single-digit volumes this is the least noisy business signal the
	// tool has, and the verdict omitted it while finding room for a clause about GA4's health.
	say('Orders', data.orders, previous?.orders, 'count')
	say('Traffic', data.vercelPageviews, previous?.vercelPageviews, 'count')

	// Not a verdict clause. That you sent an email is not a finding — you sent it — and it was
	// occupying a slot in the one line the reader is meant to act on. The campaigns table below
	// says how many, and the timeline marks when.

	// What "broken" means, in priority order.
	//
	// This used to consult `capture.discrepancy` alone — which is null whenever fewer than two
	// capture estimates exist, and at seven orders a quarter the orders and email estimates are
	// almost always below their minimum denominator on a Week range. So the only surviving estimate
	// was pageviews, the discrepancy was null, and the line appended "nothing broken".
	//
	// The 24 August collapse — an 86% shortfall running ten days, the founding failure this whole
	// package cites — would therefore have read, on a Monday: "Revenue flat · traffic flat ·
	// nothing broken". The figure that names it was computed and rendered two tabs away.
	// Graded, not a single cliff at 0.6. The threshold was one hard step, so a site where GA4 saw
	// 45% of its traffic — less than half — got a clean bill of health in the largest type on the
	// default tab, and a twelve-day collapse inside a ninety-day quarter averaged down below the
	// line and vanished entirely.
	const shortfall = data.shortfallRatio
	const seeing = shortfall !== null && shortfall !== undefined
		? `Google Analytics is seeing ${formatPercent(1 - shortfall, 0)} of your visits`
		: null
	const broken = shortfall === null || shortfall === undefined
		? (data.capture?.discrepancy ? 'measurement disagrees between sources' : null)
		: shortfall > 0.6
			? `${seeing} — its visitor figures are far too low; your order and revenue figures are unaffected`
			: shortfall > 0.35
				? `${seeing} — its visitor figures run low; your order and revenue figures are unaffected`
				: data.capture?.discrepancy
					? 'measurement disagrees between sources'
					: null
	// NOT pushed into `parts`. It was joined to the business facts with a middot and set in the same
	// size, so three facts about the foundry and one about Google Analytics were grammatical peers —
	// and on a site where GA4 sees a fifth of its traffic, the amber alarm on the default tab led
	// with the plumbing while the revenue sat inside it as a clause. Every word is kept; only the
	// rank changes.

	// Not null.
	//
	// `parts` fills only from figures that arrived, so this branch is reached exactly where the
	// reader most needs a sentence: a new site, a window with no orders, or a route older than the
	// fields the verdict reads. The tab then rendered six em-dashes and a footer, with nothing
	// anywhere saying there was nothing to report — which reads as the tool being broken rather
	// than the window being empty.
	// `broken` no longer fills `parts`, so this guard has to count it too — otherwise a window with a
	// coverage reading and no business figures, which is exactly the state where that reading is the
	// only thing worth saying, would render "No figures arrived".
	if (parts.length === 0 && !broken) {
		return (
			<Card padding={3} radius={2} tone="transparent" style={{ borderLeftWidth: 3, borderLeftStyle: 'solid' }}>
				<Text size={4}>No figures arrived for this window.</Text>
			</Card>
		)
	}

	// "Nothing broken" needs a positive test, not the absence of a warning. It used to be appended
	// whenever `capture.discrepancy` was falsy — which includes capture being absent entirely, so an
	// older route or an unconfigured site printed a confident all-clear on no evidence at all.
	// No closing claim at all.
	//
	// This used to append "· nothing broken" — a statement about the site, the checkout, the orders
	// and four other tabs, resting on a single ratio about Google Analytics. It read as "the
	// business is fine". Between a fifth and a third of loss the coverage is worth STATING, because
	// it is a real qualifier on the traffic figure beside it, but it is not a verdict; below that,
	// silence. Silence here means nothing was flagged, which is all this line ever knew.
	const noticeable = shortfall !== null && shortfall !== undefined && shortfall > 0.2
	const closing = broken || !noticeable ? '' : ` · ${seeing}`

	return (
		<Card
			padding={3}
			radius={2}
			tone={broken ? 'caution' : 'transparent'}
			border
			// An explicit border alongside the tone: the compat shim's fallback drops `tone`, and
			// this card is the tool's only alarm. Losing its colour must not lose the signal.
			style={broken ? { borderLeftWidth: 3, borderLeftStyle: 'solid' } : undefined}
		>
			<Stack space={2}>
				{/* size={4} — 21px, the same as the figures beneath it.
				
				    An earlier pass moved this 15 -> 18px with a comment claiming it had been fixed,
				    but `MetricFigure` defaults to size={4} = 21px, so the panel's one sentence was
				    still smaller than the cards it summarises and still read as their caption. Parity
				    is the floor here: this is the only line the tool exists to say. */}
				{parts.length > 0 && (
					<Text size={4} weight={broken ? 'semibold' : 'medium'}>{parts.join(' \u00b7 ')}{closing}</Text>
				)}
				{/* The instrument, beneath and quieter. It is a real qualifier on the traffic figure
				    and it stays on the alarm card — it is simply no longer the first thing read. */}
				{broken && <Text size={1} muted>{broken}</Text>}
			</Stack>
		</Card>
	)
}

/**
 * Data health — the instrument, deliberately last.
 *
 * Everything here answers one question: can I trust the numbers on the other tabs. It was two
 * separate tabs answering that question, which is one more than it deserves out of five.
 */
export function DataHealthPanel({ data, diagnostics }: { data: MeasurementHealthData; diagnostics?: DiagnosticReport }): React.ReactElement {
	// Whether a part-inside-whole bar is honest here — see the comment at the render site.
	const contained = isContainment(data.vercelPageviews, data.ga4Pageviews)

	return (
		<div style={panelStack}>
			{/* The reading is always shown. It used to be nested inside the shortfall block, so a
			    range where only one source answered rendered bare numbers and no explanation of why
			    there was nothing to compare — the state where the explanation matters most. */}
			<Card padding={3} radius={2} tone="transparent">
				<Stack space={2}>
					{data.shortfallRatio !== null && (
						<Text size={1} weight="semibold">
							{/* Named by direction rather than always as a GA4 shortfall. The ratio goes
							    negative whenever GA4 sees more than Vercel — routine where Vercel's
							    collection started later than the range, as on MCKL — and the label used
							    to read "GA4 shortfall" over an absolute value, stating the opposite of
							    the truth while the sentence below it said "more". */}
							{data.shortfallRatio >= 0
								? `Google Analytics saw ${formatPercent(data.shortfallRatio, 0)} fewer pageviews than the website\u2019s own count`
								: `Google Analytics saw ${formatPercent(-data.shortfallRatio, 0)} more pageviews than the website\u2019s own count`}
						</Text>
					)}
					<Text size={1} muted>{data.interpretation}</Text>
				</Stack>
			</Card>

			{/* The evidence, AFTER the reading it supports.
			
			    This tab exists to answer one question — can I trust the other tabs — and it opened
			    with a section title, an explanatory line and a bar, then stated the answer fourth.
			    A reader with five minutes met the working before the conclusion. */}
			<div style={stackBlock}>
				<SectionTitle title="Pageviews, source against source" />
				<Text size={1} muted>
					Both counting pageviews. Google Analytics is blockable, so seeing fewer is normal.
				</Text>
				{/* One bar, because this is a part inside a whole and not two rivals.
				
				    As two peer bars scaled to the larger of the pair, Vercel's was full width on
				    every site and every range — no information at all — and a caption had to say in
				    words that the other was "a subset of the bar above, not a rival measurement".
				    The encoding asserted the opposite of the truth and the prose took it back.
				
				    ContainmentBar returns null where the part exceeds the whole, which is real:
				    GA4 counts more than Vercel wherever Vercel's collection started after the range
				    began. There the two-bar form is still the honest picture, so it is kept as the
				    fallback rather than forcing a containment that does not hold. */}
				{contained ? (
					<ContainmentBar
						wholeLabel="Pageviews the website counted"
						whole={data.vercelPageviews}
						partLabel="Seen by Google Analytics"
						part={data.ga4Pageviews}
						missingLabel="it missed"
					/>
				) : isContainment(data.ga4Pageviews, data.vercelPageviews) ? (
					/* Still a containment — the operands are simply the other way round.
					
					   When GA4 counts MORE than Vercel, it is because Vercel started collecting after
					   the range began, so Vercel's count is the subset. Falling back to two peer bars
					   scaled to the larger put GA4 at full width saying nothing, which is verbatim the
					   defect ContainmentBar was built to kill. */
					<Stack space={2}>
						<ContainmentBar
							wholeLabel="Pageviews Google Analytics counted"
							whole={data.ga4Pageviews}
							partLabel="Also counted by the website"
							part={data.vercelPageviews}
							missingLabel="the website did not see"
						/>
						<Text size={0} muted>
							Vercel counted fewer because its collection started after this range began, not
							because the traffic was not there.
						</Text>
					</Stack>
				) : (
					/* Neither containment holds, because only one source answered.
					
					   Deleting ComparisonBar took this case with it: with GA4 down, both containments
					   return null and the section rendered NOTHING — not even the figure Vercel did
					   report. That is the state where the reader most needs to see what survived, and
					   it is the one the card below spends a comment explaining. */
					<div style={stackBlock}>
						<div style={figureRow}>
							<Label size={1} muted>Pageviews the website counted</Label>
							<MetricFigure metric={metricOr(data.vercelPageviews, OLDER_ROUTE)} label="Pageviews the website counted" size={3} />
						</div>
						<div style={figureRow}>
							<Label size={1} muted>Seen by Google Analytics</Label>
							<MetricFigure metric={metricOr(data.ga4Pageviews, OLDER_ROUTE)} label="Pageviews seen by Google Analytics" size={3} />
						</div>
						<Text size={0} muted>
							Only one source answered for this range, so there is nothing to compare.
						</Text>
					</div>
				)}
			</div>


			{/* Moved up from the bottom of the tab.
			
			    Its own checks are the only thing on this tab a reader can ACT on — each carries a
			    remedy — and it sat fifth, after two sections of measurement and two of reference.
			    The tab asks "can I trust this"; the answer to "then what do I fix" should not be
			    below the material it explains. */}
			{diagnostics && (
				/* Open, and primary. This is the longest block on the tab and the obvious candidate
				   for folding away — but the tab it sits on exists to answer "what should I fix
				   before trusting any of this", and these checks ARE that answer. Folding it would
				   have left Data health opening on a summary of the problem with the solution behind
				   a click. It stays collapsible so a reader who has read it can get it out of the
				   way. */
				<Section
					title="Is the tracking set up right?"
					subtitle="A plain answer first; the technical checks are underneath, for your web developer."
					collapsible
				>
					<DiagnosticsPanel data={diagnostics} />
				</Section>
			)}

			{((data.capture?.estimates?.length ?? 0) > 0 || data.estimatedSessions?.status === 'estimated') && (
				<div style={stackBlock}>
					<SectionTitle title="How much Google Analytics is seeing" />
					{/* One axis, not three cards.
					
					    capture.ts is explicit that the three estimates are deliberately NOT averaged,
					    because the disagreement between them is the useful output. A card grid makes
					    that disagreement a subtraction the reader does by eye — and auto-fit reorders
					    the cards by pane width, so even their sequence moves. */}
					<EstimateDotPlot
						estimates={data.capture?.estimates ?? []}
						labelFor={(basis) => basis === 'orders' ? 'Checked against your orders'
							: basis === 'email' ? 'Checked against email clicks'
								: 'Checked against the website\u2019s own count'}
						intervalFor={samplingInterval}
					/>

					{/* The point of holding three estimates. Rendered in caution tone because a
					    disagreement is a finding, not context. */}
					{data.capture?.discrepancy && (
						<Card padding={3} radius={2} tone="caution" border>
							<Stack space={2}>
								<Text size={1} weight="medium">The sources disagree, and that is informative</Text>
								<Text size={1}>{data.capture.discrepancy}</Text>
							</Stack>
						</Card>
					)}

					{data.estimatedSessions && data.estimatedSessions.status === 'estimated' && (
						<Card padding={3} radius={2} tone="transparent">
							<div style={stackBlock}>
								<Label size={1} muted>Sessions, corrected for what Google Analytics misses</Label>
								<MetricFigure metric={metricOr(data.estimatedSessions, OLDER_ROUTE)} label="Estimated sessions" />
							</div>
						</Card>
					)}
				</div>
			)}


			{/* A real Section now, not a bare title — so it can carry its own tone, fold, and keep its
			    instruction visible while folded. The instruction moved into the subtitle for exactly
			    that reason: it is the one sentence a reader needs before they go looking, and Section
			    renders a subtitle outside the fold.
			
			    Consulted once ever, when configuring which statuses count as a sale. */}
			{Object.keys(data.orderStatuses ?? {}).length > 0 && (
				<Section
					title="Order statuses in this range"
					tone="secondary"
					subtitle="What the orders actually say, before any filtering. Your web developer uses these to choose which statuses count as a sale."
					collapsible
					defaultOpen={false}
				>
					{/* Without this nobody can configure which statuses count as a sale — and getting
					    that wrong zeroes every order-derived figure in the tool with nothing on screen
					    to explain it. */}
					{/* A proportion, not a row of peer cards.
					
					    The reader's question is what SHARE of the order book is the status configured
					    as a sale — and a card each, sorted by count, makes that a sum done by eye.
					    ProportionChart already prints share-and-absolute against a stated total, so
					    the configuration mistake that zeroes every order figure becomes visible
					    rather than arithmetic. */}
					<ProportionChart
						bars={Object.entries(data.orderStatuses ?? {}).map(([status, count]) => ({
							key: status,
							label: status,
							value: count,
						}))}
						format={(n) => formatCount(n)}
						totalLabel="Orders in this range"
					/>
				</Section>
			)}

			<Section
				title="Context"
				tone="secondary"
				subtitle="Different units to the figures above, and to each other."
				collapsible
				defaultOpen={false}
			>
				<div style={cardGrid}>
					<Card padding={3} radius={2} tone="transparent">
						<div style={stackBlock}>
							<Label size={1} muted>Visitors the website counted</Label>
							<MetricFigure metric={metricOr(data.vercelVisitors, OLDER_ROUTE)} label="Visitors the website counted" />
							{/* Not "server-side". Vercel Web Analytics is the @vercel/analytics client script
							    on a first-party path — blocked by fewer lists than GA4, and blocked. */}
							<Text size={0} muted>The website&rsquo;s own counter. Blocked far less often than Google Analytics, but not never — so read it as a floor on your real traffic.</Text>
						</div>
					</Card>
					<Card padding={3} radius={2} tone="transparent">
						<div style={stackBlock}>
							<Label size={1} muted>Google Analytics sessions</Label>
							<MetricFigure metric={metricOr(data.ga4Sessions, OLDER_ROUTE)} label="Google Analytics sessions" />
						</div>
					</Card>
					<Card padding={3} radius={2} tone="transparent">
						<div style={stackBlock}>
							<Label size={1} muted>Consent granted</Label>
							<MetricFigure metric={metricOr(data.consentRate, OLDER_ROUTE)} label="Consent granted, share of visitors Google Analytics saw" unit="percent" />
						</div>
					</Card>
				</div>
			</Section>

		</div>
	)
}

/** Acquisition — where visitors came from, with design-industry referrers called out. */
export function AcquisitionPanel({ data, previous }: { data: AcquisitionData; previous?: AcquisitionData }): React.ReactElement {
	// Probable referral spam is left out of the table, the total and the change, and listed below
	// where staff can put a source back. The previous window gets the same treatment, or the change
	// would compare a cleaned figure with a spammed one.
	const { restored, restore, exclude } = useRestoredSources()
	const { kept, spam } = splitSpam(data.rows ?? [], restored)
	const spamTotal = spam.reduce((sum, { row }) => sum + (finiteOrNull(row.sessions) ?? 0), 0)
	const previousSpam = splitSpam(previous?.rows ?? [], restored).spam
		.reduce((sum, { row }) => sum + (finiteOrNull(row.sessions) ?? 0), 0)
	const rawSessions = finiteOrNull(data.totalSessions)
	const sessions = rawSessions === null ? null : Math.max(0, rawSessions - spamTotal)
	const rawPrevious = finiteOrNull(previous?.totalSessions)
	const previousSessions = rawPrevious === null ? null : Math.max(0, rawPrevious - previousSpam)
	// Flagged sources staff have put back, so they can be left out again.
	const restoredRows = (data.rows ?? []).filter((row) => restored.has(spamKey(row.source ?? '')) && spamReason(row) !== null)

	return (
		<div style={panelStack}>
			<div style={cardGrid}>
				<Card padding={3} radius={2} tone="transparent">
					<div style={stackBlock}>
						<Label size={1} muted>Sessions</Label>
						<div style={figureRow}>
							<Text size={4}>{sessions === null ? '\u2014' : formatCount(sessions)}</Text>
							<Delta current={sessions} previous={previousSessions} />
						</div>
						{spamTotal > 0 && (
							<Text size={0} muted>
								Leaves out {formatCount(spamTotal)} session{spamTotal === 1 ? '' : 's'} that look like automated
								spam — see &ldquo;Probably spam&rdquo; below.
							</Text>
						)}
					</div>
				</Card>
			</div>

			<CampaignsSection data={data.campaigns} />

			<div style={stackBlock}>
				<SectionTitle title="Traffic sources" />
				<Text size={1} muted>Sort or filter to find a source. Excluding a row hides it from this table.</Text>
				<SortableTable<SourceRow>
					caption="Traffic sources by sessions"
					initialSort="sessions"
					rows={kept}
					// Every dimension the report requests, not just two of them. With medium and
					// campaign added, several rows share a source and channel — which is the point
					// of the column — and a two-part key gave duplicate React keys and made one
					// exclude click remove every row that shared it.
					rowKey={acquisitionRowKey}
					filterOn={(row) => `${row.source} ${row.channel} ${row.medium ?? ''} ${row.campaign ?? ''}`}
					filterPlaceholder="Filter sources"
					exportName="traffic-sources"
					truncatedNote={shortListNote(
						Boolean(data.rowsTruncated),
						Boolean(data.rowsWithheld),
						'For a foundry the tail of small design blogs is often the referral story.',
					)}
					columns={[
						{
							key: 'source',
							label: 'Source',
							sortValue: (row) => row.source,
							render: (row) => (
								<div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
									{/* A referrer host is a real destination, so it links. GA4's own
									    buckets — (direct), (not set) — are not hosts and must not
									    pretend to be, so only a dotted hostname gets an anchor. */}
									{/* Inside Text, not beside it. A bare anchor inherited the cell's default
									    size while the plain branch was sized by Text, so whether a source
									    linked changed how big it was — the rows read as two ranks of
									    importance when the only difference is that one is a real host.
									    The underline is what says it is a link. */}
									<Text size={1}>
										{isLinkableHost(row.source)
											? (
												<a
													href={`https://${row.source}`}
													target="_blank"
													rel="noopener noreferrer"
													style={sourceLink}
												>
													{row.source}
												</a>
											)
											: readableBucket(row.source)}
									</Text>
									{row.designIndustry && <Badge tone="primary" fontSize={0}>Design</Badge>}
									{row.unattributed && <Badge tone="caution" fontSize={0}>No source</Badge>}
								</div>
							),
						},
						{
							key: 'channel',
							label: 'Channel',
							sortValue: (row) => row.channel,
							render: (row) => <Text size={1}>{readableBucket(row.channel)}</Text>,
						},
						{
							key: 'campaign',
							label: 'Campaign',
							sortValue: (row) => row.campaign,
							exportValue: (row) => row.campaign ?? row.medium ?? '',
							// Every campaign, ad group and keyword used to collapse into one row, so
							// there was no unit of spend here that a buyer could pause.
							render: (row) => row.campaign
								? <Text size={1}>{row.campaign}</Text>
								: <Text size={1} muted>{readableBucket(row.medium)}</Text>,
						},
						{
							key: 'sessions',
							label: 'Sessions',
							numeric: true,
							sortValue: (row) => row.sessions,
							render: (row) => <Text size={1}>{formatCount(row.sessions)}</Text>,
						},
						{
							key: 'engagement',
							label: 'Engaged',
							numeric: true,
							sortValue: (row) => finiteOrNull(row.engagementRate),
							exportValue: (row) => { const r = finiteOrNull(row.engagementRate); return r === null ? null : formatPercent(r, 0) },
							// The quality signal. Ranked by volume alone, 27 Display sessions looked
							// equal to 27 from Search, which flatters the worst line of spend.
							render: (row) => finiteOrNull(row.engagementRate) === null
								? <Text size={1} muted>—</Text>
								: <Text size={1}>{formatPercent(row.engagementRate as number, 0)}</Text>,
						},
						// Only when some row has a share to show. A column of dashes on every row says
						// nothing the sentence under the table does not (UX A14).
						...(kept.some((row) => (finiteOrNull(row.revenueShare) ?? 0) > 0) ? [{
							/*
							 * What the channel BROUGHT, which is the question a foundry opens this tool
							 * with and the one it could not answer. Sessions and engagement rank
							 * channels by attention; nothing ranked them by money, so "is the design
							 * press worth chasing" and "did the newsletter sell anything" were
							 * unaskable while revenue sat one tab away, split by typeface and by
							 * licence — the two cuts already available from the order list.
							 *
							 * Sorted on the SHARE, so the ordering holds even when Sanity supplies no
							 * total and the money column is empty.
							 */
							key: 'brought',
							// The hedge belongs on the SPLIT, not on the money: the total is exact and the
							// division of it is the estimate. "(est.)" on a revenue header implied the reverse.
							label: 'Share of revenue (estimate)',
							numeric: true,
							sortValue: (row: SourceRow) => finiteOrNull(row.revenueShare),
							exportValue: (row: SourceRow) => {
								const money = finiteOrNull(row.apportionedRevenue)
								return money === null ? null : formatMoney(money, data.currency ?? null)
							},
							render: (row: SourceRow) => {
								// finiteOrNull, not `=== null`. An older API route omits these fields
								// entirely, so they arrive as UNDEFINED — which slipped past a null check
								// and rendered "NaN% of tracked sales" in every Studio between publishing
								// this package and deploying the sites. That window is the normal state
								// of this repo, not an edge case.
								const share = finiteOrNull(row.revenueShare)
								// Zero is not a measurement here. At a fifth of traffic captured, a channel
								// with four real sales and no tracked one is the ordinary case, and it was
								// rendering a currency-formatted "$0.00 · 0% of tracked sales" — a measured
								// zero manufactured from lossy data, which is the one thing the metric types
								// in this package exist to forbid.
								if (share === null || share === 0) return <Text size={1} muted>—</Text>
								const money = finiteOrNull(row.apportionedRevenue)
								return (
									<Stack space={1}>
										{money !== null && <Text size={1}>{formatMoney(money, data.currency ?? null)}</Text>}
										<Text size={0} muted>{formatPercent(share, 0)} of tracked sales</Text>
									</Stack>
								)
							},
						}] : []),
					]}
				/>

				{/* The column is deliberately allowed to be a column of dashes — a null is not a zero,
				    and this package would rather look uncomfortable than round an absence down. But
				    the paragraph that explains the column was gated on the SUCCESS case, so in exactly
				    the state where every cell is a dash there was no explanation anywhere on screen:
				    the reason went to `notices` at the foot of the panel, where it can also be folded
				    behind "N more caveats". A column that is meant to be uncomfortable is only honest
				    if it says why where it sits. */}
				{!(data.splitIsSound === true && finiteOrNull(data.actualRevenue) !== null) && (
					<Text size={0} muted>
						Revenue is not split across sources here.{' '}
						{finiteOrNull(data.actualRevenue) === null
							? 'Your orders carry no amount for this period, so there is no total to divide.'
							: 'Google Analytics attributed too few of these sales to a source for the division to mean anything.'}
						{' '}The sessions and engagement columns are unaffected.
					</Text>
				)}

				{data.splitIsSound === true && finiteOrNull(data.actualRevenue) !== null && (
					// Says exactly what was combined and what was estimated. The money in that column
					// is Sanity's real total spread across GA4's split — right in scale, and derived,
					// which is a different claim from measured. Saying so here is what makes the
					// column usable rather than another figure to distrust.
					<Text size={0} muted>
						{/* The denominator the money actually covers. `actualRevenue` sums only orders
						    carrying an amount and `actualOrders` counts all of them, so this read
						    "Revenue is US$3,150 from 69 orders" where the money covered eleven — two
						    different sets of orders joined by the word "from". */}
						Revenue is {formatMoney(finiteOrNull(data.actualRevenue) ?? 0, data.currency ?? null)} from{' '}
						{finiteOrNull(data.actualOrders) === null
							? 'your orders'
							: (data.ordersMissingTotal ?? 0) > 0
								? `the ${formatCount((data.actualOrders as number) - (data.ordersMissingTotal as number))} of ${formatCount(data.actualOrders as number)} orders that carry an amount`
								: `${formatCount(data.actualOrders as number)} orders`}{' '}in your order book,
						split across the {formatCount(data.trackedPurchases ?? 0)} purchase
						{data.trackedPurchases === 1 ? '' : 's'} Google Analytics attributed to a source. Google
						Analytics sees a fraction of your visits, so treat this as a proportion with a real total
						behind it rather than measured takings per channel. Two things to hold in mind: it credits
						whichever source a buyer arrived from on the visit they bought, which for a considered
						purchase is often a bookmark rather than the blog that first sent them; and its loss is not
						perfectly even across channels — ad-blocking runs high among designers, so earned referrals
						and direct visits are likelier to be under-credited than paid clicks.
						{finiteOrNull(data.shownPurchases) !== null && (data.shownPurchases ?? 0) < (data.trackedPurchases ?? 0) && (
							<>
								{' '}The rows above account for {formatCount(data.shownPurchases ?? 0)} of those sales; the rest
								came from sources outside this list, so this column does not add up to the whole.
							</>
						)}
					</Text>
				)}
			</div>


			{(spam.length > 0 || restoredRows.length > 0) && (
				<Section
					title="Probably spam"
					tone="secondary"
					subtitle={spam.length > 0
						? `${formatCount(spam.length)} source${spam.length === 1 ? '' : 's'} left out of the figures above because ${spam.length === 1 ? 'it looks' : 'they look'} like automated visits rather than people.`
						: 'Sources that looked like automated visits, which you have put back into the figures.'}
				>
					<ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: SPACE.block }}>
						{spam.map(({ row, reason }) => (
							<li key={acquisitionRowKey(row)} style={{ display: 'flex', gap: 12, alignItems: 'baseline', flexWrap: 'wrap' }}>
								{/* Never a link: the tool should not invite staff to open a spam site. */}
								<Text size={1} weight="medium">{row.source}</Text>
								<Text size={1}>{formatCount(row.sessions)} session{row.sessions === 1 ? '' : 's'}</Text>
								<Text size={0} muted>{reason}</Text>
								<button type="button" style={spamButton} onClick={() => restore(row.source)}>
									Count {row.source} again
								</button>
							</li>
						))}
						{restoredRows.map((row) => (
							<li key={`restored-${acquisitionRowKey(row)}`} style={{ display: 'flex', gap: 12, alignItems: 'baseline', flexWrap: 'wrap' }}>
								<Text size={1}>{row.source}</Text>
								<Text size={0} muted>Counted again at your request, in this browser.</Text>
								<button type="button" style={spamButton} onClick={() => exclude(row.source)}>
									Leave {row.source} out again
								</button>
							</li>
						))}
					</ul>
					<Text size={0} muted>
						Your choice is remembered in this browser. Google Analytics does not split the landing pages
						below or the Journey tab by source, so those visits may still be counted there.
					</Text>
				</Section>
			)}

			{/* WHERE THEY ARRIVED, beside where they came from.
			
			    Moved from the Journey tab, where it sat only because GA4 returns it on the funnel's
			    query. A landing page is the same grain as a referrer — one row per entry point, ranked
			    by sessions, with the identical engagement column — so this panel now answers "from
			    where, and onto what" on one screen, and the funnel tab is the funnel and its outcomes.
			
			    Entries, not exits: GA4 exposes landingPage and has never had an exits metric. A
			    previous version of this table queried one and rendered nothing, ever. */}
			{(data.topLandingPages?.length ?? 0) > 0 && (
				<Section
					title="Where sessions began"
					tone="secondary"
					subtitle="The page a visit started on, busiest first."
				>
					<LandingPagesTable rows={data.topLandingPages ?? []} siteOrigin={data.siteOrigin ?? null} />
				</Section>
			)}
		</div>
	)
}

/** Journey — a funnel, drawn as a tracked sequence or as independent totals, whichever the report used. */
/**
 * How many of a segment's entrants reached the second rung.
 *
 * The single most comparable number between segments: every segment has a first step, the rate is
 * already a proportion so segments of wildly different sizes sit on one scale, and it is where a
 * foundry's funnel actually breaks. Null when the segment has fewer than two rungs or GA4 gave no
 * rate — never zero, which would rank an unmeasured segment as the worst performer.
 *
 * @param steps - one segment's rungs, in funnel order
 */
export function firstStepRate(steps: JourneyStep[]): number | null {
	const second = steps[1]
	if (!second) return null
	const rate = second.conversionFromPrevious
	return typeof rate === 'number' && Number.isFinite(rate) ? rate : null
}

/**
 * A sentence naming the gap between the best and worst segment, or null when there is not one.
 *
 * Only fires at a MULTIPLE, not a margin. Segments always differ a little, and a tool that
 * remarks on every difference teaches the reader to stop reading its remarks; three times apart is
 * the point at which the undivided funnel above stops describing either group.
 *
 * Both sides need a real denominator. At a foundry's volumes a segment of forty users can produce
 * any rate at all, and "tablet converts nine times better than desktop" off six people is the kind
 * of confident nonsense this package exists not to print.
 *
 * @param segments - every segment, in any order
 */
export function spread(segments: JourneySegment[]): string | null {
	const MIN_USERS = 200
	const RATIO = 3

	const rated = segments
		.map((segment) => ({
			label: readableBucket(segment.label),
			rate: firstStepRate(segment.steps),
			users: metricSortValue(segment.steps[0]?.count) ?? 0,
		}))
		.filter((row): row is { label: string; rate: number; users: number } =>
			row.rate !== null && row.rate > 0 && row.users >= MIN_USERS)

	if (rated.length < 2) return null
	const sorted = [...rated].sort((a, b) => b.rate - a.rate)
	const best = sorted[0] as { label: string; rate: number; users: number }
	const worst = sorted[sorted.length - 1] as { label: string; rate: number; users: number }
	const ratio = best.rate / worst.rate
	if (ratio < RATIO) return null

	// Whole percentages, and no "worse" or "describes neither": the old sentence read as blame and
	// claimed two decimals of precision on a few hundred visitors (UX A11).
	return `On ${worst.label}, ${formatPercent(worst.rate, 0)} of visitors went on to the second step; on `
		+ `${best.label}, ${formatPercent(best.rate, 0)} (${formatCount(worst.users)} ${worst.label} visitors). `
		+ `Read the two separately: the combined figure above hides the gap.`
}

/**
 * Why a table is shorter than reality, in one line.
 *
 * Two different causes used to produce two separate notices two sentences apart: `rowsTruncated`
 * (GA4 held more rows than the query's limit returned) rendered a quiet line under the table, and
 * `rowsWithheld` (GA4 suppressed low-count rows for privacy) rendered a second amber Caveat card
 * below it. The distinction is real and worth keeping in the wording — the reader's takeaway is
 * identical either way, and the same fact in two registers two lines apart is how a reader learns
 * to stop reading amber.
 *
 * Returns undefined when the list IS complete, so nothing is said. Silence is the honest default
 * here: a note that always renders carries no information.
 *
 * @param truncated - GA4 held more rows than it returned
 * @param withheld - GA4 suppressed low-count rows for privacy
 * @param tail - what the missing rows mean for this particular table
 */
export function shortListNote(truncated: boolean, withheld: boolean, tail: string): string | undefined {
	if (!truncated && !withheld) return undefined
	const cause = truncated && withheld
		? 'Google Analytics returned only its top rows, and held back others with too few people to report'
		: truncated
			? 'Google Analytics returned only its top rows'
			: 'Google Analytics held back rows with too few people to report'
	return `${cause}, so this list is shorter than reality. ${tail}`
}

/**
 * The rank line under an exact figure, or nothing.
 *
 * Drawn from the daily series already in the envelope, so it costs no request and — because orders
 * and revenue come from the foundry's own records — inherits none of GA4's loss. Offered only for
 * the EXACT quantities: ranking a GA4 figure would rank the instrument's mood alongside the
 * business.
 *
 * Returns null rather than a hedge when there are too few whole weeks, so a short range simply
 * says less instead of saying something weaker.
 *
 * @param series - the cross-source daily rows
 * @param pick - which exact quantity to rank
 */
export function rankLine(series: CrossSourceDay[] | undefined, pick: (d: CrossSourceDay) => number | null): string | null {
	if (!series || series.length === 0) return null
	const ranked = weeklyRank(series.map((d) => ({ date: d.date, value: pick(d) })))
	return ranked ? describeRank(ranked) : null
}




export function JourneyPanel({ data }: { data: JourneyData }): React.ReactElement {
	const segments = data.segments ?? []

	// Step order comes from the widest segment, so a segment GA4 stopped reporting partway down
	// leaves a gap rather than shortening the chart for everyone.
	const spine = [...segments].sort((a, b) => b.steps.length - a.steps.length)[0]?.steps ?? []

	// The funnel draws EVERYONE. Per-segment shapes are in the survival chart above it, where they
	// can be compared side by side; a funnel that silently became one device's funnel, with only a
	// pressed button to say so, was the thing that made the comparison invisible.
	const allSteps = data.steps ?? []

	// Steps this site does not instrument are hidden rather than drawn as empty rails. An
	// uninstrumented rung told the reader nothing except that the funnel had a hole in it, and it
	// sat between two real steps implying a drop-off that was never measured. They are counted in a
	// line beneath instead, so the omission is still stated but does not masquerade as a stage.
	const shown = allSteps.filter((step) => step.count.status !== 'unavailable')
	const hiddenSteps = allSteps.filter((step) => step.count.status === 'unavailable')

	// The chart takes plain numbers; the unavailable steps have already been removed above, so the
	// narrowing here cannot drop a measured value.
	// `partial` travels with the count. It used to stop here: the metric's status, its coveredFrom
	// and its note were all dropped at this line, so a step instrumented half-way through the window
	// reached the chart indistinguishable from one measured throughout — and the chart then printed
	// a share of it against a full-window denominator.
	const stages = shown.flatMap((step) =>
		step.count.status === 'unavailable'
			? []
			: [{
				key: step.key,
				label: step.label,
				value: step.count.value,
				conversionFromPrevious: step.conversionFromPrevious,
				// The device split, subdividing this rung's bar rather than drawn as a second chart.
				// Only counts that are present and whole travel: a segment GA4 stopped reporting is
				// left out of the split rather than drawn as a shrunken share of one.
				...(segments.length > 0
					? {
						segments: segments.flatMap((segment) => {
							const cell = segment.steps.find((s) => s.key === step.key)
							const value = cell ? metricSortValue(cell.count) : null
							return value === null ? [] : [{ key: segment.key, label: readableBucket(segment.label), value }]
						}),
					}
					: {}),
				...(step.count.status === 'partial' && step.count.coveredFrom
					? { partial: { from: formatDay(step.count.coveredFrom) } }
					: {}),
				// Purchases recorded by the server: said beside the rung, with the real order count.
				...(step.key === 'purchased' && data.purchaseNote
					? {
						underRecorded: {
							note: 'Purchases are recorded after payment, so Google Analytics links few of them to a visit. This step reads far below your real orders; it is not people abandoning checkout.',
							alongside: finiteOrNull(data.ordersInRange) === null
								? null
								: `${formatCount(data.ordersInRange as number)} order${data.ordersInRange === 1 ? '' : 's'} in your order book`,
						},
					}
					: {}),
			}],
	)


	const tracked = data.measurement === 'sequence'

	return (
		<div style={panelStack}>
			{/* A tracked funnel is not a caveat, so it is not drawn as one. The fallback still is:
			    independent totals invite exactly the reading — "this many people dropped out here"
			    — that they cannot support. */}
			<Card padding={3} radius={2} tone={tracked ? 'transparent' : 'caution'} border>
				<Stack space={2}>
					<Text size={1} weight="medium">
						{/* "Independent per-step totals" was three words, none of which mean anything to
						    a foundry owner, in the position a heading goes. The distinction it draws is
						    real and load-bearing — it forbids reading the gaps as drop-off — so the
						    wording changes and the claim does not. */}
						{tracked ? 'Each step counts only people who also did the step before' : 'Each step counted separately'}
					</Text>
					<Text size={1} muted={tracked}>{data.approximationNote}</Text>
				</Stack>
			</Card>

			{/* Every segment at once, instead of a control that swapped between them.
			
			    The radiogroup this replaces put the most actionable fact in the data — mobile
			    reaching the second step at a ninth of desktop's rate — behind clicking, remembering,
			    and clicking back. A comparison the reader has to hold in their head is not a
			    comparison the tool made. Its buttons also printed a bare rate to two decimals with
			    no denominator and no floor: the same claim spread() refuses below 200 users,
			    arriving through the back door with more implied precision. */}
			{/* ONE chart, not two. The device split now subdivides the funnel's own bars.
			
			    A separate survival chart drew the same segments as normalised shares on its own axis,
			    directly above a funnel drawing the pooled counts — two pictures of one fact. The
			    share-only one could not print a count, and at rungs of 23, 12 and 7 the count is the
			    only figure that survives; its denominator floor also silenced it at exactly those
			    rungs, which are the ones about money. The funnel already prints every count, withholds
			    every ratio it cannot support, and handles the part-window case. */}

			{segments.length >= 2 && (
			<ChartData
				label="Show the figures behind this"
				rows={segments}
				rowKey={(segment) => segment.key}
				columns={[
					{
						key: 'segment',
						label: data.segmentDimension ?? 'Segment',
						sortValue: (segment: JourneySegment) => segment.label,
						render: (segment: JourneySegment) => segment.label,
					},
					...spine.map((step) => ({
						key: step.key,
						label: step.label,
						numeric: true,
						sortValue: (segment: JourneySegment) =>
							metricSortValue(segment.steps.find((s) => s.key === step.key)?.count),
						render: (segment: JourneySegment) => {
							const cell = segment.steps.find((s) => s.key === step.key)
							const count = metricSortValue(cell?.count)
							if (count === null) return '—'
							// The rate AND its denominator. Dropping the
							// denominator here would reinstate the bare two-decimal rate the segment
							// buttons used to print — the claim spread() refuses, through the back door.
							const index = spine.findIndex((sp) => sp.key === step.key)
							const before = index > 0
								? metricSortValue(segment.steps.find((s) => s.key === spine[index - 1]!.key)?.count)
								: null
							const rate = cell?.conversionFromPrevious ?? null
							const showRate = index > 0 && rate !== null && before !== null && before >= MIN_RATE_DENOMINATOR
							return showRate
								? `${formatCount(count)} · ${formatPercent(rate, 1)} of ${formatCount(before)}`
								: formatCount(count)
						},
					})),
				]}
			/>
			)}

			<FunnelChart stages={stages} measurement={data.measurement ?? 'independent-totals'} />

			{/* BELOW the funnel, because its own sentence ends "the combined funnel above averages the
			    two and describes neither" — and it rendered above, so the copy pointed at nothing. */}
			{spread(segments) && <Text size={1}>{spread(segments)}</Text>}

			{(data.outcomes?.length ?? 0) > 0 && (
				<Section
					title="Other outcomes"
					/* Beside the funnel, not inside it. An enquiry is an alternative ending, not a
					   later stage — and until now the funnel ended at purchase, which scored the
					   visitor who read three typeface pages and emailed as a drop-off. */
					subtitle="Successful outcomes that are not a licence sale, counted over the same window as the funnel but not a step within it."
				>
					<div style={cardGrid}>
						{(data.outcomes ?? []).map((outcome) => (
							<Card key={outcome.key} padding={3} radius={2} tone="transparent">
								<div style={stackBlock}>
									<Label size={1} muted>{outcome.label}</Label>
									<MetricFigure metric={outcome.count} label={outcome.label} size={4} />
									<Text size={0} muted>{outcome.note}</Text>
								</div>
							</Card>
						))}
					</div>
				</Section>
			)}

			{hiddenSteps.length > 0 && (
				<Text size={1} muted>
					Not shown: {hiddenSteps.map((step) => step.label.toLowerCase()).join(', ')} — not recorded on
					this site, so there is no figure to place in the funnel.
				</Text>
			)}

		</div>
	)
}

/**
 * Landing pages, as a table.
 *
 * Lifted out of `JourneyPanel` so the two supporting blocks on that tab can sit in one grid without
 * a hundred lines of column definitions between them. Behaviour is unchanged.
 *
 * @param rows - landing pages, busiest first
 * @param siteOrigin - the site origin paths are linked against, or null to leave them unlinked
 */
function LandingPagesTable({ rows, siteOrigin = null }: { rows: LandingPage[]; siteOrigin?: string | null }): React.ReactElement {
	return (
		<SortableTable<LandingPage>
						caption="Landing pages by sessions"
						initialSort="sessions"
						rows={rows}
						rowKey={(page) => page.path}
						filterOn={(page) => page.path}
						filterPlaceholder="Filter pages"
						exportName="landing-pages"
						columns={[
							{
								key: 'path',
								label: 'Page',
								sortValue: (page) => page.path,
								// The comment here used to describe this fix without applying it: it said
								// the foundry's own URLs were the one table that did not link while
								// referrer hosts did, and then rendered plain text. A comment asserting
								// something the code does not do is worse than no comment.
								// Linked only as a path on the site's own origin. The value is GA4 data, which
								// anyone can send, so a `//host` or `javascript:` value must never become an
								// href — and a bare path resolved against the Studio's host, not the site's.
								render: (page) => {
									const href = landingHref(siteOrigin, page.path)
									return (
										<Text size={1}>
											{href
												? <a href={href} target="_blank" rel="noopener noreferrer" style={sourceLink}>{page.path}</a>
												: page.path}
										</Text>
									)
								},
							},
							{
								key: 'sessions',
								label: 'Sessions',
								numeric: true,
								sortValue: (page) => page.sessions,
								render: (page) => <Text size={1}>{formatCount(page.sessions)}</Text>,
							},
							{
								key: 'engagement',
								label: 'Engaged',
								numeric: true,
								sortValue: (page) => finiteOrNull(page.engagementRate),
								exportValue: (page) => { const r = finiteOrNull(page.engagementRate); return r === null ? null : formatPercent(r, 0) },
								// Volume alone could not distinguish a page that delivers 200 arrivals
								// which leave from one that feeds the shop.
								render: (page) => finiteOrNull(page.engagementRate) === null
									? <Text size={1} muted>—</Text>
									: <Text size={1}>{formatPercent(page.engagementRate as number, 0)}</Text>,
							},
						]}
					/>
	)
}

/**
 * The catalogue's own orders-per-view: every family's sales over every family's views.
 *
 * The benchmark was the MEDIAN FAMILY's rate, and that was wrong twice over. It filtered to rates
 * above zero, so a family viewed four hundred times that has never sold — the single most useful
 * row, and the one the column was built to surface — was excluded from the benchmark AND rendered
 * as a dash. And at seven orders a quarter more than half the catalogue sells nothing in a window,
 * so the median is zero and an index against it is undefined for everyone.
 *
 * A pooled rate has neither problem: it is positive whenever anything sold at all, a family with no
 * sales scores an honest zero against it, and it is the benchmark the reader would name themselves
 * — "against how the catalogue as a whole converts".
 *
 * Returns null when nothing sold or nothing was viewed, because there is then no catalogue rate to
 * compare against and an index would be invented.
 *
 * @param rows - every family in the window
 */
/**
 * Views a family needs before its sales-per-view is comparable to anything.
 *
 * Thirty, matching the funnel's floor: below it one more order moves the index by more than a
 * third, so the figure describes a single buyer rather than how the family converts.
 */
const MIN_FAMILY_VIEWS = 30

export function catalogueRate(rows: Array<{ viewed?: MetricValue; bought?: MetricValue }>): number | null {
	let views = 0
	let sales = 0
	for (const row of rows) {
		// Whole-window views only. `metricSortValue` returns the value for `partial` as well as `ok`,
		// so a family whose view count covers thirteen days of a thirty-one-day range was pooled with
		// families covering all of it — and the benchmark every OTHER family is measured against was
		// itself computed across a mixture of windows.
		if (row.viewed?.status !== 'ok') continue
		const viewed = metricSortValue(row.viewed)
		const bought = metricSortValue(row.bought)
		// Both sides or neither: a family GA4 has no view count for cannot contribute its sales to a
		// rate, or the pooled figure would be sales from families whose views are missing.
		if (viewed === null || bought === null) continue
		views += viewed
		sales += bought
	}
	return views > 0 && sales > 0 ? sales / views : null
}

/**
 * A family's orders-per-view against the catalogue's, or null when not comparable.
 *
 * Zero is a RESULT, not an absence: a family that was viewed and never bought scores 0 and belongs
 * at the bottom of the sort, which is where a reader looking for a pricing or specimen problem
 * starts. Only a family with no usable rate at all returns null.
 *
 * @param row - the family's row
 * @param benchmark - the catalogue rate, or null when there was none
 */
export function buyRateIndex(
	row: { buyRate?: number | null; viewed?: MetricValue },
	benchmark: number | null,
): number | null {
	const rate = row.buyRate
	if (benchmark === null || benchmark <= 0) return null
	if (rate === null || rate === undefined || !Number.isFinite(rate) || rate < 0) return null

	/*
	 * The family's own views have to carry a ratio, not just the catalogue's.
	 *
	 * Every other small-sample figure here is gated by a number — the funnel withholds a rate below
	 * thirty and says "too few to give a rate", the revenue split needs five attributed purchases and
	 * a quarter of the order book. This column was gated only by a sentence in the blurb. On a
	 * catalogue where a family's month is sixteen views and zero-or-one order, a single sale printed
	 * "4.9× catalogue" in the same type as a figure computed on hundreds, and a reader would put that
	 * typeface on the homepage on the strength of one order.
	 *
	 * The same floor the funnel uses, applied to the denominator that actually varies per row.
	 */
	const views = metricSortValue(row.viewed)
	if (views === null || views < MIN_FAMILY_VIEWS) return null

	return rate / benchmark
}

/**
 * Revenue divided by the orders that actually carried an amount.
 *
 * NOT by the full order count. At Darden 58 of 69 counted orders have no amount recorded, so
 * dividing the revenue sum by every order would report an average six times too low — a number
 * someone might price against. The denominator has to be the same population as the numerator.
 *
 * Inherits `partial` from the revenue figure, because an average over a sixth of the orders is an
 * average of that sixth and should not present as the catalogue's.
 *
 * @param data - the overview payload
 */

/**
 * How many weights the chart draws before it stops and says how many it left out.
 *
 * Twelve is the point at which near-equal bars stop being a ranking and become a wall. Foundry
 * weight names run to fifteen or twenty once italics and optical sizes are counted separately.
 */
const WEIGHTS_SHOWN = 12

/**
 * The family carrying the most style licences, and its share of the whole book.
 *
 * Returns null when nothing is recorded — a share of an empty book is not zero, it is unanswerable.
 *
 * @param demand - the pooled style demand
 */
function leadingFamily(demand: StyleDemandData): { family: string; share: number } | null {
	if (demand.licences <= 0) return null
	const ranked = Object.entries(demand.familyLicences).sort((a, b) => b[1] - a[1])
	const top = ranked[0]
	if (!top) return null
	return { family: top[0], share: top[1] / demand.licences }
}

/**
 * What the weights chart is counting, said before a reader reads a bar.
 *
 * Two things have to be admitted up front. A style LICENCE is not an order — one order can license
 * a hundred styles — so the total dwarfs the order count and would otherwise look wrong. And this
 * figure ignores the range picker above it, deliberately: at a foundry's monthly volumes a ranged
 * style query returns single digits per weight and says nothing, while the whole book runs to
 * thousands. A figure that ignores a control on the same screen has to say so.
 *
 * @param demand - the pooled style demand
 */
function styleDemandSubtitle(demand: StyleDemandData): string {
	return `${formatCount(demand.licences)} style licences across ${formatCount(demand.orders)} orders — `
		+ 'your whole order history, not the range above, because a month of style-level counts is too thin to rank.'
}

/**
 * The library's headline, which must not be "21% of your styles have never sold".
 *
 * That sentence is true on Darden and badly misleading: 82 of the 94 belong to one family that has
 * sold nothing at all, which means unreleased rather than unwanted. The two are counted apart and
 * the subtitle states the honest pair.
 *
 * @param coverage - the library measured against the order book
 */
function libraryCoverageSubtitle(coverage: LibraryCoverageData): string {
	const unreleasedStyles = coverage.unreleased.reduce((sum, f) => sum + f.styles, 0)
	const released = coverage.styles - unreleasedStyles
	return `${formatCount(coverage.everLicensed)} of ${formatCount(released)} released styles have been licensed at least once.`
}

/** Typeface interest — viewed, tested and bought per family. */
export function TypefaceInterestPanel({ data }: { data: TypefaceInterestData }): React.ReactElement {
	// The whole catalogue's orders-per-view, which every family is measured against.
	const benchmark = catalogueRate(data.rows ?? [])

	return (
		<div style={panelStack}>
			<Card padding={3} radius={2} tone="transparent">
				<Text size={1} muted>{data.interpretationNote}</Text>
			</Card>

			<div style={stackBlock}>
				<SectionTitle title="Engagement by typeface" />
				<Text size={1} muted>
					Sort by any column. &ldquo;Sells vs catalogue&rdquo; compares each family&rsquo;s sales-per-view
					against the catalogue as a whole — 1.0× is average, and sorting up finds the families that
					are looked at and do not sell. It is a comparison between your families, not the share of
					visitors who buy: Google Analytics sees only a fraction of the views, which moves every
					family together and so cancels out here. With one or two sales a family will still swing a
					long way, so read it alongside the order counts beside it.
					{' '}Bought and Revenue come from your own orders, not from Google Analytics — do not scale
					those up.
					{' '}A family needs a reasonable number of views before it gets a comparison at all;
					below that it says so rather than ranking one order against the catalogue.
				</Text>
				<SortableTable<TypefaceInterestRow>
					caption="Engagement by typeface"
					initialSort="viewed"
					rows={data.rows ?? []}
					rowKey={(row) => row.typeface}
					filterOn={(row) => row.typeface}
					filterPlaceholder="Filter typefaces"
					exportName="typeface-interest"
					truncatedNote={shortListNote(
						Boolean(data.rowsTruncated),
						Boolean(data.rowsWithheld),
						'A family missing from this table has not necessarily gone quiet — and for a foundry the long tail is most of the catalogue.',
					)}
					columns={[
						{
							key: 'typeface',
							label: 'Typeface',
							sortValue: (row) => row.typeface,
							render: (row) => <Text size={1}>{row.typeface}</Text>,
						},
						{
							key: 'viewed',
							// The source is in the HEADER, because the ribbon at the top of this tab
							// instructs the reader to multiply its figures by about five — and two of
							// these four columns come from the order book and are exact. Following that
							// instruction across the whole table multiplies real revenue fivefold. The
							// sentence that prevents it already exists on the licence block below; it was
							// simply never applied where the mistake is made.
							label: 'Viewed (Google Analytics)',
							numeric: true,
							sortValue: (row) => metricSortValue(row.viewed),
							render: (row) => <MetricFigure metric={row.viewed} label={`${row.typeface} viewed`} size={1} />,
						},
						{
							key: 'tested',
							label: 'Tested (Google Analytics)',
							numeric: true,
							sortValue: (row) => metricSortValue(row.tested),
							render: (row) => <MetricFigure metric={row.tested} label={`${row.typeface} tested`} size={1} />,
						},
						{
							key: 'bought',
							// Never folded. Zero sales is the finding, not an empty column.
							alwaysShow: true,
							label: 'Bought (orders)',
							numeric: true,
							sortValue: (row) => metricSortValue(row.bought),
							render: (row) => <MetricFigure metric={row.bought} label={`${row.typeface} bought`} size={1} />,
						},
						{
							key: 'revenue',
							// Same reason as Bought: an exact zero from the order book is a measurement.
							alwaysShow: true,
							label: 'Revenue (orders)',
							numeric: true,
							sortValue: (row) => metricSortValue(row.revenue),
							exportValue: (row) => {
								const value = metricSortValue(row.revenue)
								return value === null ? null : formatMoney(value, data.currency ?? null)
							},
							// The column that lets a catalogue be ranked by what it is worth rather
							// than by unit count, where a $30 web licence and a $400 desktop family
							// were the same integer.
							// Only a plain `ok` takes the bare-text branch. A `partial` value kept its
							// number but lost the caution badge and the note explaining what it
							// covers, which every other numeric column in this table keeps.
							render: (row) => {
								const revenue = metricOr(row.revenue, OLDER_ROUTE)
								return revenue.status === 'ok'
									? <Text size={1}>{formatMoney(revenue.value, data.currency ?? null)}</Text>
									: <MetricFigure metric={revenue} label={`${row.typeface} revenue`} size={1} />
							},
						},
						{
							/*
							 * Relative to the catalogue, NOT an absolute rate.
							 *
							 * This is Sanity orders over GA4 views: a complete numerator on a lossy
							 * denominator. Printed as "0.85%" it invited the reading "eight in a
							 * thousand visitors buy this", which is wrong by whatever multiple GA4 is
							 * missing — and it MOVES when the tag breaks. When Darden's GA4 count fell
							 * from 471 a day to 70, every family's printed rate multiplied by about
							 * seven, and the families that looked best were the ones GA4 had stopped
							 * seeing.
							 *
							 * What survives that is the ORDER. The loss is roughly uniform across
							 * families, so it cancels in a comparison between them even as it wrecks
							 * the absolute figure. Showing each family against the catalogue median
							 * keeps the one question this column can answer — which families convert
							 * better or worse than the rest — and drops the one it cannot.
							 */
							key: 'buyRate',
							label: 'Sells vs catalogue',
							numeric: true,
							// The INDEX, so a row rendered as a dash cannot sort above a row with a value.
							// Sorting on the raw rate returned 0 — a real number — for a family whose
							// cell showed "—", so ascending put a block of dashes at the top of the
							// table, which is the one thing this file's header forbids.
							sortValue: (row) => buyRateIndex(row, benchmark),
							exportValue: (row) => {
								const index = buyRateIndex(row, benchmark)
								return index === null ? null : `${index.toFixed(1)}x catalogue`
							},
							render: (row) => {
								const index = buyRateIndex(row, benchmark)
								if (index === null) {
									// Says which absence it is, like the funnel does. A dash alone made a
									// family too quiet to compare look the same as one the catalogue could
									// not be benchmarked against at all.
									const views = metricSortValue(row.viewed)
									const tooQuiet = views !== null && views < MIN_FAMILY_VIEWS
									// Three absences, not two. A part-window view count is neither "too quiet"
									// nor simply missing — it is a real number that cannot be a denominator
									// for orders read across the whole range.
									const partWindow = row.viewed?.status === 'partial'
									return (
										<Text size={1} muted aria-label={`${row.typeface} not comparable`}>
											{partWindow
												? 'view tracking started mid-period'
												: tooQuiet ? 'too few views to compare' : '—'}
										</Text>
									)
								}
								if (index === 0) {
									// Named, not left as "0.0×". A family with views and no sales is the
									// row this column exists to surface.
									return <Text size={1}>No sales</Text>
								}
								return (
									<Text size={1}>
										{index.toFixed(1)}× catalogue
									</Text>
								)
							},
						},
						// No Test rate column. It was tested ÷ viewed, rendered muted, from the two
						// columns immediately to its left — and typefaceInterest's own note says that
						// where a site maps several tester events onto the step (TDF names three) the
						// numerator is not a person count, so the ratio ranks page layout as much as
						// interest. A reader who wants it can see both terms side by side.
					]}
				/>
			</div>

			{/* WHICH STYLES THE DRAWING WORK SELLS.
			
			    Every order has always recorded the individual styles it licensed — `typefaces[].fonts[]`
			    — and nothing ever read them. Orders were aggregated to the family and the styles thrown
			    away, so the one question a foundry asks about its own drawing had no answer in a tool
			    built on its order book.
			
			    Asked at the LIBRARY grain deliberately. Per family per style the counts are single
			    digits and this package would refuse them; pooled across the catalogue and the whole
			    order history they run to thousands, because one order can license a hundred styles. */}
			{(data.styleDemand?.weights.length ?? 0) > 0 && (
				<Section
					title="Which weights sell"
					subtitle={styleDemandSubtitle(data.styleDemand as StyleDemandData)}
				>
					<ProportionChart
						bars={(data.styleDemand?.weights ?? []).slice(0, WEIGHTS_SHOWN).map((row) => ({
							key: row.weight,
							label: row.weight,
							sublabel: row.families === 1 ? 'one family only' : `across ${formatCount(row.families)} families`,
							value: row.licences,
						}))}
						format={(value) => `${formatCount(value)} licences`}
						totalLabel="Style licences in the weights shown"
					/>
					<div style={stackPair}>
						{/* The cap, said out loud. A quiet top-12 reads as the whole list. */}
						{(data.styleDemand?.weights.length ?? 0) > WEIGHTS_SHOWN && (
							<Text size={0} muted>
								{formatCount((data.styleDemand as StyleDemandData).weights.length - WEIGHTS_SHOWN)} quieter
								{' '}weights are not shown.
							</Text>
						)}
						{/* Which family's drawing actually does the work. Over a whole book this is often one
						    family carrying most of the catalogue — a fact the ranged table above, built on a
						    handful of orders, has no way to show. */}
						{leadingFamily(data.styleDemand as StyleDemandData) && (
							<Text size={1}>
								{leadingFamily(data.styleDemand as StyleDemandData)?.family} accounts for{' '}
								{formatPercent(leadingFamily(data.styleDemand as StyleDemandData)?.share ?? 0, 0)} of
								every style ever licensed.
							</Text>
						)}
						{/* The pick-one buyer, a third of the book and invisible in a family-level view. */}
						{(data.styleDemand?.orders ?? 0) > 0 && (
							<Text size={0} muted>
								{formatPercent((data.styleDemand as StyleDemandData).singleStyleOrders / (data.styleDemand as StyleDemandData).orders, 0)}
								{' '}of orders licensed exactly one style.
							</Text>
						)}
					</div>
				</Section>
			)}

			{data.libraryCoverage && (
				<Section
					title="What the library holds"
					tone="secondary"
					subtitle={libraryCoverageSubtitle(data.libraryCoverage)}
				>
					{/* The gap, in families that DO sell. Separated from the unreleased ones because a
					    family nobody has bought a single style from is not evidence about demand — and
					    folding the two together makes a new release read as dead stock. */}
					{data.libraryCoverage.gaps.length > 0 ? (
						<Text size={1}>
							Never licensed, in families that sell:{' '}
							{data.libraryCoverage.gaps.map((g) => `${g.family} (${formatCount(g.styles)})`).join(', ')}.
						</Text>
					) : (
						<Text size={1}>Every style in every selling family has been licensed at least once.</Text>
					)}
					{data.libraryCoverage.unreleased.length > 0 && (
						<Text size={0} muted>
							Not counted above:{' '}
							{data.libraryCoverage.unreleased.map((u) => `${u.family} (${formatCount(u.styles)} styles)`).join(', ')}
							{' '}— no style from {data.libraryCoverage.unreleased.length === 1 ? 'it' : 'them'} has ever
							sold, which reads as unreleased rather than unwanted.
						</Text>
					)}
				</Section>
			)}

			{(data.licences?.length ?? 0) > 0 && (
				<div style={stackBlock}>
					<SectionTitle title="How licences sell" />
					<Text size={1} muted>
						From your orders, so exact. Bars are orders; the money beside them is that order
						total split evenly across the licences on it, so it is a share rather than a price.
					</Text>
					{/* FACETED BY TYPE, RUNGS IN LADDER ORDER.
					
					    This was one ranked list of `type · tier` strings with term as a subtitle — which
					    flattened a three-dimensional fact into one axis and then sorted that axis by
					    VALUE, shredding the only ordering tier has. Tier is a price ladder; the shape a
					    foundry reads off it is whether the money sits at the bottom rung or the top, and
					    a sort by size cannot produce that shape at any zoom level.
					
					    Worse for the question the caption asks: "a tier that sells well at one year may
					    not at perpetual" put the two rows for one tier as far apart as their values
					    happened to fall. They are adjacent now, which is the comparison.
					
					    Bars share one scale across every facet, so a rung in Desktop is comparable with a
					    rung in Web. */}
					<LicenceLadder rows={data.licences ?? []} currency={data.currency ?? null} />
				</div>
			)}

			{/* Both completeness flags were computed by the server and drawn nowhere, so a table
			    holding part of the catalogue was presented as the catalogue. */}

			{/* One apportionment note for the panel, not one per section. The licence table and the
			    family table were each printing a near-identical sentence about even splitting,
			    ~28 words apart, which read as a stutter and made the other notes look cheaper. */}
			{/* One block, not three sections. These are three caveats about the same revenue
			    column; as direct children of the panel root each was separated by a full section
			    break, so thirty pixels of type occupied a third of a screen and read as three
			    regions. */}
			<div style={stackBlock}>
				{data.revenueIsApportioned && (
					<Text size={0} muted>
						{/* "Apportioned" was the stall, and it was not even the risk — EVENLY is. A foundry
						    that sold two weights on one invoice sees half the money against each, which is
						    not how they booked it. */}
						An order covering several families is split evenly between them, because the order
						documents carry no per-line value.
					</Text>
				)}
				{/* Why the column sums short. `orders.ts` computes this figure with a comment saying it
				    exists to stop the column summing to less than the range's revenue with nothing to
				    explain it — and then it was surfaced nowhere. */}
				{finiteOrNull(data.unattributedRevenue) !== null && (data.unattributedRevenue as number) > 0 && (
					<Text size={0} muted>
						{formatMoney(data.unattributedRevenue as number, data.currency ?? null)} of this range&rsquo;s
						takings is not in the column above — those orders name no family in this catalogue.
					</Text>
				)}
				{/* And how much of the order book the column covers at all. The same money is reported as
				    partial on Overview; this tab used to call it exact. */}
				{finiteOrNull(data.ordersMissingTotal) !== null && (data.ordersMissingTotal as number) > 0 && (
					<Text size={0} muted>
						{formatCount(data.ordersMissingTotal as number)} order
						{data.ordersMissingTotal === 1 ? '' : 's'} in this range carry no amount, so the revenue
						column does not cover {data.ordersMissingTotal === 1 ? 'it' : 'them'}.
					</Text>
				)}
			</div>
		</div>
	)
}

/** Sanity UI tone for each check status. Status is also always spelled out in text. */
const CHECK_TONE: Record<CheckStatus, 'positive' | 'caution' | 'critical' | 'default'> = {
	pass: 'positive',
	warn: 'caution',
	fail: 'critical',
	skipped: 'default',
}

/** Word shown alongside the tone, so status never depends on colour alone. */
const CHECK_WORD: Record<CheckStatus, string> = {
	pass: 'Pass',
	warn: 'Check',
	fail: 'Fail',
	skipped: 'Skipped',
}

/**
 * Diagnostics — what to fix before trusting anything else here.
 *
 * Deliberately the panel that still works with nothing configured: on a site without credentials
 * it is the only one that can say something useful, and it is the first thing worth opening once
 * credentials land.
 */
export function DiagnosticsPanel({ data }: { data: DiagnosticReport }): React.ReactElement {
	// Guarded like every other array the panels read. This one was missed in the pass that made
	// the rest skew-tolerant, and it is what crashed the Diagnostics tab: `checks` is absent from
	// an older route's response, and `undefined.filter` takes the whole tool down.
	const checks = data.checks ?? []
	const failing = checks.filter((c) => c.status === 'fail').length
	const warning = checks.filter((c) => c.status === 'warn').length

	// Scoped to what these checks actually test. The previous wording — "the figures in the other
	// panels can be taken at face value" — was a blanket endorsement covering statistical validity,
	// sampling, small denominators and a funnel the tool itself calls an approximation. These are
	// plumbing checks. A pass means the wiring is sound, not that the numbers are.
	const summary =
		checks.length === 0
			? 'No checks ran. Nothing here has been verified either way.'
			: data.verdict === 'pass'
				? 'The setup looks right. That covers how the website is connected, not whether every figure is complete — the notes on each tab still apply.'
				// A verdict of `skipped` is not a failure. The server-side severity order was fixed
				// so an all-skipped run stops reporting as a problem, but this branch still fell
				// through to the failure sentence and printed "0 failing, 0 worth a look. Panels
				// depending on these will be wrong or incomplete" — alarming, and false. Checks skip
				// routinely: no Vercel project, no purchases in the window, no orders in thirty days.
				: failing === 0 && warning === 0
					? `Nothing is failing. ${checks.length - failing - warning} check${checks.length - failing - warning === 1 ? '' : 's'} could not run in this range — usually because there was nothing to check, not because something is wrong.`
					// Staff cannot act on "3 failing"; they can forward the page (UX A11).
					: failing > 0
						? 'Something in the website\u2019s tracking needs your web developer, so some figures here will be wrong or missing until it is fixed. Send them this page — the details are below.'
						: 'The setup mostly works, with something your web developer may want to look at. The details are below.'

	return (
		<div style={panelStack}>
			<Card padding={3} radius={2} tone={CHECK_TONE[data.verdict] ?? 'default'} border>
				<Text size={1}>{summary}</Text>
			</Card>

			{/* Check names and remedies are written for a developer ("Set ga4.timezone…"), so they
			    sit behind a disclosure staff can open and forward, not in the reading path. */}
			{checks.length > 0 && (
			<details>
				<summary style={{ cursor: 'pointer' }}>
					<Text as="span" size={1}>Details for your web developer ({failing} failing, {warning} to look at)</Text>
				</summary>
			<div style={{ ...stackBlock, marginTop: SPACE.block }}>
				{checks.map((item) => (
					<Card key={item.id} padding={3} radius={2} tone="transparent">
						<div style={stackBlock}>
							<Flex align="center" justify="space-between" gap={3}>
								<Text size={1} weight="semibold">{item.label}</Text>
								<Badge tone={CHECK_TONE[item.status] ?? 'default'} fontSize={0}>{CHECK_WORD[item.status] ?? item.status}</Badge>
							</Flex>
							<Text size={1} muted>{item.detail}</Text>
							{item.remedy && <Text size={1}>{item.remedy}</Text>}
						</div>
					</Card>
				))}
			</div>
			</details>
			)}
		</div>
	)
}
