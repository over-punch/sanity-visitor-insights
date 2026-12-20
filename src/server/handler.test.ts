/**
 * Tests that drive the request handler itself.
 *
 * Every other test in this package injects a fake client and calls a report function directly, so
 * nothing had ever exercised what the handler does around them: parsing the query, choosing a
 * comparison window, and — the reason this file exists — building the cache key. A key that omits
 * a parameter the answer depends on is invisible to a report test and to the type checker, and
 * shows up only as one reader being served another reader's answer.
 *
 * The upstreams are all left unconfigured. The metrics come back unavailable, which is exactly
 * enough: the envelope's shape, its comparison window and its basis are what is under test.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PREEXISTING } from '../core/cutover'
import { clearCache } from './cache'
import { createVisitorInsightsHandler, effectiveRoles, ENV_VARS } from './createHandler'
import { clearVerifiedSessions, corsOrigins, isRobotUser } from './studioAuth'
import { CONTRACT_VERSION } from '../types'

/** The real fetch, restored after every test so a stub cannot leak into another file's tests. */
const REAL_FETCH = globalThis.fetch
import type { SiteAnalyticsConfig } from '../core/siteConfig'

/** A site with no upstream configured — enough to answer, nothing to fetch. */
const config: SiteAnalyticsConfig = {
	siteId: 'test',
	label: 'Test Foundry',
	ga4: null,
	vercel: null,
	// A document type is required even with no Sanity client — nothing here queries it.
	orders: { documentType: 'order', typefacesField: null },
	eventCutovers: {
		page_view: PREEXISTING, view_item: PREEXISTING, add_to_cart: PREEXISTING,
		begin_checkout: PREEXISTING, purchase: PREEXISTING, tester_engaged: PREEXISTING,
		consent_granted: PREEXISTING,
	},
}

/** Captures whatever the handler sends, in the shape it expects to write to. */
function recorder() {
	const sent: { status: number; body: unknown; headers: Record<string, string> } = { status: 0, body: null, headers: {} }
	const res = {
		status(code: number) { sent.status = code; return res },
		json(body: unknown) { sent.body = body },
		setHeader(name: string, value: string) { sent.headers[name] = value },
		end() { /* preflight */ },
	}
	return { res: res as never, sent }
}

/** One GET, with the query the Studio would send. */
function request(query: Record<string, string>) {
	return {
		method: 'GET',
		url: '/api/visitor-insights',
		query,
		headers: { authorization: 'Bearer studio-session-token' },
	} as never
}

describe('the comparison basis reaches the cache key', () => {
	beforeEach(() => {
		clearCache()
		clearVerifiedSessions()
		process.env[ENV_VARS.enabled] = '1'
		process.env.SANITY_STUDIO_PROJECT_ID = 'proj'
		// Only the Studio token check reaches the network here.
		globalThis.fetch = (async () => ({
			ok: true, status: 200, async json() { return { id: 'user-1', roles: [] } },
		})) as unknown as typeof fetch
	})

	afterEach(() => {
		delete process.env[ENV_VARS.enabled]
		delete process.env.SANITY_STUDIO_PROJECT_ID
		globalThis.fetch = REAL_FETCH
		vi.restoreAllMocks()
	})

	it('answers the second reader with their own baseline, not the first reader\'s', async () => {
		// The two requests differ ONLY in `compare`. With the basis missing from the key the second
		// is served the first's cached envelope: deltas measured against the preceding window,
		// labelled in the panel as against last year.
		const handler = createVisitorInsightsHandler({ config })

		const first = recorder()
		await handler(request({ report: 'measurement-health', range: 'quarter' }), first.res)
		const second = recorder()
		await handler(request({ report: 'measurement-health', range: 'quarter', compare: 'same-period-last-year' }), second.res)

		expect(first.sent.status).toBe(200)
		expect(second.sent.status).toBe(200)

		const basisOf = (body: unknown) => (body as { comparison?: { basis?: string } }).comparison?.basis
		const windowOf = (body: unknown) => (body as { comparison?: { range?: { start?: string } } }).comparison?.range?.start

		expect(basisOf(first.sent.body)).toBe('previous-period')
		expect(basisOf(second.sent.body)).toBe('same-period-last-year')
		// And the window really moved — a label alone would be the same bug wearing the right name.
		expect(windowOf(second.sent.body)).not.toBe(windowOf(first.sent.body))
	})

	it('serves a repeat of the same request from cache', async () => {
		// The other half of the same property: the key must still collapse identical requests, or
		// including the basis would have been paid for with a fresh fan-out on every keystroke.
		const handler = createVisitorInsightsHandler({ config })
		const first = recorder()
		await handler(request({ report: 'measurement-health', range: 'quarter' }), first.res)
		const again = recorder()
		await handler(request({ report: 'measurement-health', range: 'quarter' }), again.res)
		expect(again.sent.body).toBe(first.sent.body)
	})

	it('treats an unrecognised basis as the default rather than as a third window', async () => {
		// The value arrives in a query string. Anything that is not the one alternative reads as the
		// baseline the tool has always used.
		const handler = createVisitorInsightsHandler({ config })
		const odd = recorder()
		await handler(request({ report: 'measurement-health', range: 'quarter', compare: 'last-tuesday' }), odd.res)
		expect((odd.sent.body as { comparison?: { basis?: string } }).comparison?.basis).toBe('previous-period')
	})
})

describe('the handler outside the happy path', () => {
	/** Stub the Studio session check with a fixed /users/me answer. */
	function usersMe(status: number, body: unknown) {
		const calls: string[] = []
		globalThis.fetch = (async (url: string) => {
			calls.push(String(url))
			return { ok: status >= 200 && status < 300, status, async json() { return body } }
		}) as unknown as typeof fetch
		return calls
	}

	beforeEach(() => {
		clearCache()
		clearVerifiedSessions()
		process.env[ENV_VARS.enabled] = '1'
		process.env.SANITY_STUDIO_PROJECT_ID = 'proj'
		vi.spyOn(console, 'warn').mockImplementation(() => {})
		vi.spyOn(console, 'error').mockImplementation(() => {})
	})

	afterEach(() => {
		delete process.env[ENV_VARS.enabled]
		delete process.env.SANITY_STUDIO_PROJECT_ID
		globalThis.fetch = REAL_FETCH
		vi.restoreAllMocks()
	})

	it('answers 401 with a plain message when the session cannot be verified', async () => {
		usersMe(401, {})
		const { res, sent } = recorder()
		await createVisitorInsightsHandler({ config })(request({ report: 'measurement-health', range: 'week' }), res)
		expect(sent.status).toBe(401)
		expect(sent.headers['Cache-Control']).toBe('private, no-store')
	})

	it('refuses a robot token even when Sanity names it', async () => {
		usersMe(200, { id: 'robot-1', provider: 'robot', roles: [{ name: 'administrator' }] })
		const { res, sent } = recorder()
		await createVisitorInsightsHandler({ config })(request({ report: 'measurement-health', range: 'week' }), res)
		expect(sent.status).toBe(401)
		expect(isRobotUser({ id: 'x', isRobot: true })).toBe(true)
		expect(isRobotUser({ id: 'x', provider: 'google' })).toBe(false)
	})

	it('defaults to administrators only when orders are readable and no roles are set', async () => {
		usersMe(200, { id: 'editor-1', roles: [{ name: 'editor' }] })
		const sanityClient = { fetch: async () => [] as never }
		const { res, sent } = recorder()
		await createVisitorInsightsHandler({ config, sanityClient })(request({ report: 'measurement-health', range: 'week' }), res)
		expect(sent.status).toBe(403)
		expect(effectiveRoles(config, true)).toEqual(['administrator'])
		expect(effectiveRoles({ ...config, roles: [] }, true)).toEqual([])
		expect(effectiveRoles(config, false)).toEqual([])
	})

	it('remembers a verified session briefly instead of asking Sanity on every report', async () => {
		const calls = usersMe(200, { id: 'user-1', roles: [] })
		const handler = createVisitorInsightsHandler({ config })
		await handler(request({ report: 'measurement-health', range: 'week' }), recorder().res)
		await handler(request({ report: 'diagnostics', range: 'week' }), recorder().res)
		expect(calls.filter((url) => url.includes('/users/me'))).toHaveLength(1)
	})

	it('answers a GA4-only report on a site without GA4 as a setup state, not a retryable failure', async () => {
		usersMe(200, { id: 'user-1', roles: [] })
		for (const report of ['acquisition', 'journey', 'typeface-interest']) {
			const { res, sent } = recorder()
			await createVisitorInsightsHandler({ config })(request({ report, range: 'week' }), res)
			expect(sent.status, report).toBe(409)
			expect(sent.body, report).toMatchObject({ unavailableSource: 'ga4', retryable: false })
			// Written for staff: no environment variable names, no status codes.
			expect((sent.body as { error: string }).error).not.toMatch(/VISITOR_INSIGHTS|502|GA4_SERVICE/)
		}
	})

	it('stamps the contract version on every envelope', async () => {
		usersMe(200, { id: 'user-1', roles: [] })
		const { res, sent } = recorder()
		await createVisitorInsightsHandler({ config })(request({ report: 'measurement-health', range: 'week' }), res)
		expect(sent.status).toBe(200)
		expect(sent.body).toMatchObject({ contractVersion: CONTRACT_VERSION })
	})

	it('rejects an unknown report and an unknown range with 400', async () => {
		usersMe(200, { id: 'user-1', roles: [] })
		const handler = createVisitorInsightsHandler({ config })
		const a = recorder()
		await handler(request({ report: 'orders-with-emails', range: 'week' }), a.res)
		const b = recorder()
		await handler(request({ report: 'diagnostics', range: 'decade' }), b.res)
		expect([a.sent.status, b.sent.status]).toEqual([400, 400])
	})

	it('reads environment variable names from the env override', async () => {
		usersMe(200, { id: 'user-1', roles: [] })
		delete process.env[ENV_VARS.enabled]
		process.env.SECOND_STUDIO_ANALYTICS = 'on'
		try {
			const { res, sent } = recorder()
			await createVisitorInsightsHandler({ config, env: { enabled: 'SECOND_STUDIO_ANALYTICS' } })(request({ report: 'diagnostics', range: 'week' }), res)
			expect(sent.status).toBe(200)
		} finally {
			delete process.env.SECOND_STUDIO_ANALYTICS
		}
	})
})

describe('CORS allow-list by environment', () => {
	it('drops plain-http origins only in a production deployment', () => {
		const origins = ['https://x.sanity.studio', 'http://localhost:3333']
		expect(corsOrigins(origins, 'production')).toEqual(['https://x.sanity.studio'])
		expect(corsOrigins(origins, 'preview')).toEqual(origins)
		expect(corsOrigins(origins, undefined)).toEqual(origins)
	})
})

describe('notices put the tab\'s own explanations first and scope site notes (UX A5)', () => {
	beforeEach(() => {
		clearCache()
		clearVerifiedSessions()
		process.env[ENV_VARS.enabled] = '1'
		process.env.SANITY_STUDIO_PROJECT_ID = 'proj'
		globalThis.fetch = (async () => ({
			ok: true, status: 200, async json() { return { id: 'user-1', roles: [] } },
		})) as unknown as typeof fetch
	})

	afterEach(() => {
		delete process.env[ENV_VARS.enabled]
		delete process.env.SANITY_STUDIO_PROJECT_ID
		globalThis.fetch = REAL_FETCH
		vi.restoreAllMocks()
	})

	it('shows a scoped site note only on its own report, after the report\'s notices', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {})
		const handler = createVisitorInsightsHandler({
			config: {
				...config,
				roles: [],
				caveats: [
					'A note for every tab.',
					{ text: 'Mailing-list sign-ups on the Journey tab are counted about twice.', reports: ['journey'] },
				],
			},
		})
		const sent = recorder()
		await handler(request({ report: 'measurement-health', range: 'quarter' }), sent.res)
		const notices = (sent.sent.body as { notices: string[] }).notices
		expect(notices).toContain('A note for every tab.')
		expect(notices.join(' ')).not.toContain('Mailing-list sign-ups')
		// Site notes come last.
		expect(notices[notices.length - 1]).toBe('A note for every tab.')
	})

	it('warns at start-up about a note written for a developer', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
		createVisitorInsightsHandler({ config: { ...config, roles: [], caveats: ['subscribe is counted twice: GTM and gtag both fire.'] } })
		expect(warn.mock.calls.some(([message]) => String(message).includes('reads as a developer note'))).toBe(true)
	})
})
