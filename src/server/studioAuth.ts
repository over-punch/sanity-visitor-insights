/**
 * Studio-session authentication and CORS for any site API route a Sanity Studio calls.
 *
 * Neutral on purpose: Analytics uses it, and so do unrelated routes (deploy-unblock, specimen
 * regeneration), so nothing here is named or logged as Analytics. Published as the
 * `@overpunch/sanity-visitor-insights/studio-auth` subpath and still re-exported from `/server`.
 *
 * The Studio forwards its own Sanity session token and this verifies it against Sanity. A shared
 * secret was the obvious alternative and is the wrong one: the Studio bundle is served publicly, so
 * any secret compiled into it is extractable, which moves the bar from "know the URL" to "open
 * devtools". Verifying a session token instead proves the caller is a logged-in project user, and
 * gives a real identity to log rather than an anonymous caller who read a constant.
 *
 * This mirrors the pattern already in production on Darden's order-action endpoints.
 */

/** Minimal shape this module needs from a Next.js API request. */
export interface HandlerRequest {
	method?: string
	url?: string
	headers: Record<string, string | string[] | undefined>
	query?: Record<string, string | string[] | undefined>
}

/** Minimal shape this module needs from a Next.js API response. */
export interface HandlerResponse {
	setHeader(name: string, value: string): void
	status(code: number): HandlerResponse
	json(body: unknown): void
	end(): void
}

import { createHash } from 'node:crypto'

/** Prefix on every log line from this module. Neutral, because non-Analytics routes use it too. */
const LOG_PREFIX = 'Studio auth:'

/** How long the session check may take before the request is refused, in milliseconds. */
export const VERIFY_TIMEOUT_MS = 5_000

/**
 * How long a verified session is remembered, in milliseconds (0..60 000).
 *
 * The Studio opens several reports at once and each used to cost a round trip to Sanity before
 * any cache could answer. Short enough that a revoked session or a role change lands within a
 * minute; keyed by a hash so no token is held in memory.
 */
export const VERIFY_CACHE_MS = 30_000

/** A verified Sanity Studio user. */
export interface StudioUser {
	id: string
	name?: string
	email?: string
	roles?: Array<{ name: string }>
	/** Present on some Sanity responses; a robot/API token is never a Studio session. */
	provider?: string
	/** Present on some Sanity responses for API tokens. */
	isRobot?: boolean
}

/** Verified sessions by token hash, with the instant they expire. */
const verified = new Map<string, { user: StudioUser; expires: number }>()

/** Hash a token so it can key a cache without being stored. */
function tokenKey(projectId: string, token: string): string {
	return createHash('sha256').update(`${projectId}\u0000${token}`).digest('hex')
}

/**
 * Whether a `/users/me` answer describes an API (robot) token rather than a person.
 *
 * Sanity documents `/users/me` as requiring a user session, so a robot token should already be
 * refused there; this is the second line, for any response that still identifies itself as one.
 * These reports are for people signed in to the Studio, and a token that can be pasted into a
 * script has no business reading them.
 *
 * @param user - the parsed `/users/me` response
 */
export function isRobotUser(user: StudioUser): boolean {
	return user.isRobot === true || user.provider === 'robot' || user.provider === 'token'
}

/** Drop every remembered session. For tests. */
export function clearVerifiedSessions(): void {
	verified.clear()
}

/** Outcome of verifying a request's Studio token. */
export type VerifyResult =
	| { ok: true; user: StudioUser }
	| { ok: false; reason: string }

/** Read a header that may arrive as a string or an array. */
function header(req: HandlerRequest, name: string): string | undefined {
	const raw = req.headers[name] ?? req.headers[name.toLowerCase()]
	return Array.isArray(raw) ? raw[0] : raw
}

/**
 * Verify that a request carries a valid Sanity user token for this project.
 *
 * @param req - the incoming request
 * @param sanityProjectId - project the token must belong to
 * @returns ok with the resolved user, or a reason suitable for logging but never for the response
 */
export async function verifyStudioRequest(req: HandlerRequest, sanityProjectId: string): Promise<VerifyResult> {
	const authorization = header(req, 'authorization') ?? ''
	const token = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : null

	if (!token) return { ok: false, reason: 'no-token' }
	if (!sanityProjectId) {
		// Fail closed rather than silently authorising everything if the env is misconfigured.
		console.error(`${LOG_PREFIX} Sanity project id not configured — cannot verify Studio requests`)
		return { ok: false, reason: 'not-configured' }
	}
	// The id is interpolated into a hostname, so anything but a project id shape is refused.
	if (!/^[a-z0-9-]+$/i.test(sanityProjectId)) {
		console.error(`${LOG_PREFIX} Sanity project id is not a valid id — cannot verify Studio requests`)
		return { ok: false, reason: 'not-configured' }
	}

	const key = tokenKey(sanityProjectId, token)
	const remembered = verified.get(key)
	if (remembered && remembered.expires > Date.now()) return { ok: true, user: remembered.user }

	const controller = new AbortController()
	const timer = setTimeout(() => controller.abort(), VERIFY_TIMEOUT_MS)
	try {
		const response = await fetch(`https://${sanityProjectId}.api.sanity.io/v2021-06-07/users/me`, {
			headers: { Authorization: `Bearer ${token}` },
			signal: controller.signal,
		})
		if (!response.ok) return { ok: false, reason: `sanity-${response.status}` }

		const user = (await response.json()) as StudioUser | null
		// Sanity answers 200 with a null id for an unauthenticated request rather than a 401.
		if (!user || !user.id) return { ok: false, reason: 'no-user' }
		if (isRobotUser(user)) return { ok: false, reason: 'robot-token' }

		verified.set(key, { user, expires: Date.now() + VERIFY_CACHE_MS })
		return { ok: true, user }
	} catch (e) {
		const reason = controller.signal.aborted ? 'verify-timeout' : 'verify-error'
		console.error(`${LOG_PREFIX} Studio token verification failed (${reason}):`, (e as Error).message)
		return { ok: false, reason }
	} finally {
		clearTimeout(timer)
	}
}

/**
 * The allow-list in force for this deployment.
 *
 * Plain-http origins — a local Studio on `http://localhost:3333` — are for development. In a
 * production deployment (Vercel's `VERCEL_ENV=production`) they are dropped, so a developer's
 * convenience entry cannot become a way for any page served from localhost to call production.
 *
 * @param allowedOrigins - the configured origins
 * @param environment - the deployment environment, read from `VERCEL_ENV` by default
 */
export function corsOrigins(allowedOrigins: readonly string[], environment: string | undefined = process.env.VERCEL_ENV): readonly string[] {
	if (environment !== 'production') return allowedOrigins
	return allowedOrigins.filter((origin) => origin.startsWith('https://'))
}

/**
 * Apply CORS headers for a Studio-originated request and answer the preflight.
 *
 * Echoes one allow-listed origin rather than sending `*`. A wildcard is acceptable for public HTML
 * but not for an endpoint that takes an Authorization header and returns business data.
 *
 * @param req - the incoming request
 * @param res - the response to decorate
 * @param allowedOrigins - exact origins permitted to call cross-origin
 * @returns true when the request was a preflight and is now fully answered
 */
export function applyCors(req: HandlerRequest, res: HandlerResponse, allowedOrigins: readonly string[]): boolean {
	const origin = header(req, 'origin')

	if (origin && corsOrigins(allowedOrigins).includes(origin)) {
		res.setHeader('Access-Control-Allow-Origin', origin)
		// The response varies by origin, so caches must not serve one origin's response to another.
		res.setHeader('Vary', 'Origin')
		res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS')
		res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type')
		res.setHeader('Access-Control-Max-Age', '600')
	}

	if (req.method === 'OPTIONS') {
		// A disallowed origin gets 204 without allow headers; the browser rejects it on its own,
		// so there is no need to reveal whether the origin is known.
		res.status(204).end()
		return true
	}

	return false
}

/**
 * Whether a Studio user holds at least one of the required roles.
 *
 * Pure and exported (from `/studio-auth` and `/server`) so the decision can be tested without a
 * network round trip, and so a consumer can apply the same rule to its own routes. A user with no roles array holds nothing — absence is
 * never treated as permission.
 *
 * @param user - the verified Studio user
 * @param requiredRoles - roles that grant access; any one is enough
 */
export function hasRequiredRole(user: StudioUser, requiredRoles: readonly string[]): boolean {
	if (requiredRoles.length === 0) return true
	const held = user.roles?.map((role) => role.name) ?? []
	return held.some((role) => requiredRoles.includes(role))
}

/**
 * Guard a Studio-called endpoint. Responds 401/403 and returns null when the caller cannot be
 * verified or lacks a required role.
 *
 * Every response from a guarded route is marked `Cache-Control: private, no-store`: it carries
 * figures for one signed-in person and must never sit in a shared cache.
 *
 * @param req - the incoming request
 * @param res - the response, answered here on failure
 * @param sanityProjectId - project the session must belong to
 * @param requiredRoles - roles that grant access; empty or omitted means any signed-in user
 * @returns the verified user, or null when the request has already been answered
 */
export async function requireStudioUser(
	req: HandlerRequest,
	res: HandlerResponse,
	sanityProjectId: string,
	requiredRoles?: readonly string[],
): Promise<StudioUser | null> {
	res.setHeader('Cache-Control', 'private, no-store')
	const result = await verifyStudioRequest(req, sanityProjectId)

	if (!result.ok) {
		console.error(`${LOG_PREFIX} rejected unauthenticated request (${result.reason}) on ${req.url ?? 'unknown'}`)
		res.status(401).json({ error: 'Not authorised. Sign in to the Studio and try again.' })
		return null
	}

	// Role enforcement, server-side.
	//
	// The plugin's `roles` option filtered the tool out of the Studio's navigation and nothing more,
	// while the README told operators it protected the order-derived figures. It did not: the
	// handler read the user's identity and never looked at their roles, so any Studio user of any
	// role could read their own session token out of the browser and call every report directly.
	// Hiding a tool from a menu is not access control.
	if (requiredRoles && requiredRoles.length > 0) {
		if (!hasRequiredRole(result.user, requiredRoles)) {
			console.error(`${LOG_PREFIX} rejected ${result.user.id} lacking any of [${requiredRoles.join(', ')}] on ${req.url ?? 'unknown'}`)
			res.status(403).json({ error: 'Your Studio account does not have access to these reports. Ask whoever manages your Studio\'s members to give you a role that includes Analytics.' })
			return null
		}
	}

	return result.user
}
