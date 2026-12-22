/**
 * The tool component the plugin registers: loads the Analytics view on first open.
 *
 * The view brings the panels, charts and d3 with it. Registering it directly put all of that in
 * every Studio's main bundle, loaded for editors who never open the tool. A dynamic import lets
 * the Studio's bundler split it into its own chunk, fetched the first time the tool is opened.
 *
 * The ESM build keeps the import as a real `import()`. The CommonJS build cannot split, so there
 * the import resolves to the already-bundled module and the only cost is one Suspense tick.
 */

import React, { Suspense, lazy } from 'react'
import { Spinner } from '@overpunch/sanity-ui-compat'
import type { VisitorInsightsToolComponentProps } from './VisitorInsightsTool'

/** The view, fetched on first render and cached by React.lazy from then on. */
const VisitorInsightsToolView = lazy(() =>
	import('./VisitorInsightsTool').then((module) => ({ default: module.VisitorInsightsTool })),
)

/**
 * Centred spinner shown while the view's chunk loads.
 * Plain CSS rather than the UI kit's Flex, for the same reason as the tool's control rows: the
 * compat shim can fall back to a plain div, where layout props do nothing.
 */
const fallbackStyle: React.CSSProperties = {
	display: 'flex',
	alignItems: 'center',
	justifyContent: 'center',
	minHeight: '50vh',
	width: '100%',
}

/** Placeholder while the view loads. Labelled so a screen reader announces something useful. */
function LoadingTool(): React.ReactElement {
	return (
		<div style={fallbackStyle} role="status" aria-label="Loading analytics">
			<Spinner muted />
		</div>
	)
}

/** The Analytics tool, loaded on demand. Takes the same props as `VisitorInsightsTool`. */
export function LazyVisitorInsightsTool(props: VisitorInsightsToolComponentProps): React.ReactElement {
	return (
		<Suspense fallback={<LoadingTool />}>
			<VisitorInsightsToolView {...props} />
		</Suspense>
	)
}
