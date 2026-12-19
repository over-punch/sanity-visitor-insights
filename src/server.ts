/**
 * Server entry point — Node only.
 *
 * Nothing here may be imported from the Studio entry (`src/index.ts`). This module reaches
 * node:crypto and reads service-account credentials from the environment; keeping it behind its
 * own export subpath is what guarantees a bundler cannot pull it into a Studio browser bundle.
 */

export { createVisitorInsightsHandler, ENV_VARS, type HandlerOptions } from './server/createHandler'
export type { HandlerRequest, HandlerResponse, StudioUser } from './server/studioAuth'
// The Studio-session guard. Also at `/studio-auth`, the neutral home for routes that are not
// analytics (deploy-unblock, specimens); this re-export stays so existing routes keep working.
export { verifyStudioRequest, requireStudioUser, applyCors, hasRequiredRole, isRobotUser } from './server/studioAuth'
export { UNKNOWN_STATUS } from './server/orders'

import {
	countLicenceTiers as countLicenceTiersImpl,
	countOrders as countOrdersImpl,
	countOrdersByTypeface as countOrdersByTypefaceImpl,
	orderQueryOptions as orderQueryOptionsImpl,
} from './server/orders'
import { captureModel as captureModelImpl, fromEmail as fromEmailImpl, fromOrders as fromOrdersImpl, fromPageviews as fromPageviewsImpl, grossUp as grossUpImpl } from './core/capture'
import { createMailchimpClient as createMailchimpClientImpl, datacenterFromKey as datacenterFromKeyImpl } from './server/mailchimp'

// Internals that were public. No consuming site imports them; they stay for 0.x compatibility and
// will leave the /server surface in the next minor. The handler is the supported entry point.
/** @deprecated Internal; use the handler. Will be removed from /server in 0.82.0. */
export const countLicenceTiers = countLicenceTiersImpl
/** @deprecated Internal; use the handler. Will be removed from /server in 0.82.0. */
export const countOrders = countOrdersImpl
/** @deprecated Internal; use the handler. Will be removed from /server in 0.82.0. */
export const countOrdersByTypeface = countOrdersByTypefaceImpl
/** @deprecated Internal; use the handler. Will be removed from /server in 0.82.0. */
export const orderQueryOptions = orderQueryOptionsImpl
/** @deprecated Internal; use the handler. Will be removed from /server in 0.82.0. */
export const captureModel = captureModelImpl
/** @deprecated Internal; use the handler. Will be removed from /server in 0.82.0. */
export const fromEmail = fromEmailImpl
/** @deprecated Internal; use the handler. Will be removed from /server in 0.82.0. */
export const fromOrders = fromOrdersImpl
/** @deprecated Internal; use the handler. Will be removed from /server in 0.82.0. */
export const fromPageviews = fromPageviewsImpl
/** @deprecated Internal; use the handler. Will be removed from /server in 0.82.0. */
export const grossUp = grossUpImpl
/** @deprecated Internal; use the handler. Will be removed from /server in 0.82.0. */
export const createMailchimpClient = createMailchimpClientImpl
/** @deprecated Internal; use the handler. Will be removed from /server in 0.82.0. */
export const datacenterFromKey = datacenterFromKeyImpl
export type { MailchimpAudience, MailchimpCampaign, MailchimpClient } from './server/mailchimp'
export type { LicenceFieldMap, LicenceTier, OrderCounts, OrderQueryOptions, SanityQueryClient, TypefaceOrderCounts } from './server/orders'
export type { CaptureBasis, CaptureEstimate, CaptureModel } from './core/capture'
export { clearCache } from './server/cache'

// Report result shapes, so a consuming site can type a custom surface against them.
export type { MeasurementHealthData } from './server/reports/measurementHealth'
export type { AcquisitionData, SourceRow } from './server/reports/acquisition'
export type { JourneyData, JourneyStep, LandingPage } from './server/reports/journey'
export type { TypefaceInterestData, TypefaceInterestRow } from './server/reports/typefaceInterest'
export { JOURNEY_STEPS } from './server/reports/journey'
export { DESIGN_INDUSTRY_SOURCES } from './server/reports/acquisition'
export { runDiagnostics, type DiagnosticsInput } from './server/diagnostics'

// Client constructors. Needed to call runDiagnostics headlessly, which the README documents —
// without these exported that example could not actually be written.
export { createGa4Client, eventNameFilter, sumFirstMetric, type Ga4Client, type Ga4Report, type Ga4ReportRequest } from './server/ga4'
export { createVercelClient, type VercelClient, type VercelPageviews } from './server/vercel'
export { parseServiceAccountKey, type ServiceAccountKey } from './server/googleAuth'
// Every response shape, not a hand-picked three. A consumer building a compatibility shim needs
// to name the type of whatever the route returned.
export type * from './reportData'

// Shared contract, re-exported so the server entry is self-sufficient.
export * from './types'
export * from './core/cutover'
export * from './core/siteConfig'
export * from './core/ranges'
