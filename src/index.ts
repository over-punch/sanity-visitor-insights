/**
 * Studio entry point — browser only.
 *
 * Must never import from `./server` or anything under `src/server/`, which reads credentials and
 * uses node:crypto. The split export subpaths are what keep that guarantee enforceable.
 */

import { visitorInsights } from './plugin'

export { visitorInsights, type VisitorInsightsPluginOptions } from './plugin'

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
