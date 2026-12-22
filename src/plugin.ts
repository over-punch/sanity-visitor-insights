/**
 * The Studio plugin definition, built as its own ESM entry so the Studio's main bundle holds only this.
 *
 * Bundled separately from `index` so that what the plugin itself needs (this module, the lazy
 * wrapper, the default title and the https check) sits in chunks the tool view does not share.
 * If they shared a chunk with the view, a Studio bundler would have to load that chunk up front
 * and the view with it. `src/index.ts` re-exports everything here; consumers import from the root.
 */

import { definePlugin } from 'sanity'
import { resolveIcon } from '@overpunch/sanity-ui-compat/icons'
import type { VisitorInsightsToolProps } from './studio/VisitorInsightsTool'
import { DEFAULT_TITLE, isSafeApiBase } from './studio/constants'
// The registered component loads the view with a dynamic import, so the Studio's bundler can keep
// the panels and charts out of its main bundle until the tool is opened. Import nothing from the
// view module here for the plugin's own use except types: a value it uses would put the view straight
// back in the main bundle. The root's public re-exports of the view are fine: unused, they tree-shake.
import { LazyVisitorInsightsTool } from './studio/LazyVisitorInsightsTool'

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
					component: LazyVisitorInsightsTool,
					options: { apiBaseUrl, siteLabel, title, apiPath, locale } satisfies VisitorInsightsToolProps,
				},
			]
		},
	}
})
