/**
 * Studio entry point — browser only.
 *
 * Must never import from `./server` or anything under `src/server/`, which reads credentials and
 * uses node:crypto. The split export subpaths are what keep that guarantee enforceable.
 */

import { definePlugin } from 'sanity'
import { resolveIcon } from '@overpunch/sanity-ui-compat/icons'
import { DEFAULT_TITLE, VisitorInsightsTool, type VisitorInsightsToolProps } from './studio/VisitorInsightsTool'
import { isSafeApiBase } from './studio/useReport'

/** Chart glyph, resolved against whichever @sanity/icons major the Studio has installed. */
const ChartIcon = resolveIcon('ChartUpwardIcon', 'chart-upward')

/** Options for the Studio plugin. */
export interface VisitorInsightsPluginOptions {
	/**
	 * Base URL of the site serving the reports — the exact host that answers, e.g.
	 * `https://www.dardenstudio.com`. An apex that redirects to `www` breaks the cross-origin
	 * preflight, so use the final host. Must be https (localhost is allowed for development). An
	 * empty string means the Studio is served from the site itself, which none of the current
	 * foundries do — their Studios are on `*.sanity.studio`.
	 */
	apiBaseUrl: string
	/** The site's name, used for accessible naming. */
	siteLabel: string
	/** Tool name in the Studio URL. Defaults to `visitor-insights`, so existing links keep working. */
	name?: string
	/** Title in the Studio nav and the tool heading. Defaults to `Analytics`. */
	title?: string
	/** Path the site mounts the report route at. Defaults to `/api/visitor-insights`. */
	apiPath?: string
	/** Locale for numbers, money and dates, e.g. `en-US`. Defaults to `en-GB`. */
	locale?: string
	/**
	 * Hide the tool from users without one of these Sanity roles. Omit to show it to everyone.
	 * This only hides the nav entry; the site's route decides who may read the figures, and when
	 * orders are configured it admits administrators only unless the route sets its own `roles`.
	 * Keep the two lists the same, or staff will see a tool that refuses them.
	 */
	roles?: string[]
}

/**
 * Analytics — visitor-behaviour and order analytics inside the Studio.
 *
 * @example
 * ```ts
 * plugins: [
 *   visitorInsights({
 *     apiBaseUrl: 'https://www.dardenstudio.com',
 *     siteLabel: 'Darden Studio',
 *     roles: ['administrator'],
 *   }),
 * ]
 * ```
 */
export const visitorInsights = definePlugin<VisitorInsightsPluginOptions>((options) => {
	const { apiBaseUrl, siteLabel, name = 'visitor-insights', title = DEFAULT_TITLE, apiPath, locale, roles } = options
	if (typeof apiBaseUrl === 'string' && !isSafeApiBase(apiBaseUrl)) {
		console.error(`Analytics: apiBaseUrl "${apiBaseUrl}" is not https; the tool will refuse to send the Studio session to it.`)
	}

	return {
		name: '@overpunch/sanity-visitor-insights',
		tools: (prev, { currentUser }) => {
			if (roles && roles.length > 0) {
				const userRoles = currentUser?.roles?.map((role) => role.name) ?? []
				const permitted = userRoles.some((role) => roles.includes(role))
				if (!permitted) return prev
			}

			return [
				...prev,
				{
					name,
					title,
					icon: ChartIcon,
					component: VisitorInsightsTool,
					options: { apiBaseUrl, siteLabel, title, apiPath, locale } satisfies VisitorInsightsToolProps,
				},
			]
		},
	}
})

export default visitorInsights

export { VisitorInsightsTool, type VisitorInsightsToolProps } from './studio/VisitorInsightsTool'
export { DEFAULT_API_PATH, forgetReports, knownShortfall, reportDataFor, useReport, type ReportState, type UseReportOptions } from './studio/useReport'
export { decodeView, encodeView, mergeIntoHash, type ViewState } from './studio/urlState'
export { MetricFigure, Delta, FunnelChart, NoticeList, SortableTable, formatCount, formatMoney, formatPercent, setDisplayLocale } from './studio/Figure'
export { ChartData, ProportionChart } from './studio/Figure'
export type { ChartDataProps, DeltaProps, ProportionBar, ProportionChartProps, SortColumn, SortableTableProps } from './studio/Figure'
export { CrossSourceTimeline } from './studio/CrossSourceTimeline'
export type { CrossSourceTimelineProps, Series, SeriesPoint, TimelineMarker } from './studio/CrossSourceTimeline'
export {
	AcquisitionPanel,
	DiagnosticsPanel,
	JourneyPanel,
	OverviewPanel,
	DataHealthPanel,
	TypefaceInterestPanel,
} from './studio/panels'

/**
 * @deprecated Renamed to `DataHealthPanel` in 0.22.0, when the panel was split into a business half
 * (`OverviewPanel`) and an instrument half. Kept as an alias because removing a public export in a
 * minor is a breaking change, and three sites upgrade this package separately.
 */
export { DataHealthPanel as MeasurementHealthPanel } from './studio/panels'

// Shared contract types, safe in the browser — no server code reachable from here.
export * from './types'
export { PREEXISTING, coverageForRange, type EventCutover, type Coverage } from './core/cutover'
export { validateSiteConfig, type SiteAnalyticsConfig } from './core/siteConfig'
export { resolveRange, previousRange } from './core/ranges'
// The response shapes. A consumer importing a panel could not name the type of the data it takes,
// which is exactly the code that needs these types when the Studio and the route are version-skewed.
export type * from './reportData'
export type { CaptureBasis, CaptureEstimate, CaptureModel } from './core/capture'
