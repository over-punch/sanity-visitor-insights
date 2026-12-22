/**
 * Constants and checks the Studio plugin definition needs without loading the tool view.
 *
 * Kept apart from `VisitorInsightsTool.tsx` and `useReport.ts` so that `src/plugin.ts` can use them
 * without statically importing the view, which would pull the whole tool back into the
 * Studio's main bundle and defeat the lazy load.
 */

/** The default tool title. */
export const DEFAULT_TITLE = 'Analytics'

/**
 * Whether a base URL may receive the Studio session token.
 *
 * The token is the reader's own Studio session, so it only goes over https — or to a local
 * development server. An empty base means same-origin and is allowed.
 *
 * @param base - the configured apiBaseUrl
 */
export function isSafeApiBase(base: string): boolean {
	if (base === '') return true
	if (/^https:\/\//i.test(base)) return true
	return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(base)
}
