// Tests that the plugin registers a lazily loaded tool and never statically imports the view.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { UI } from '@overpunch/sanity-ui-compat'
import { visitorInsights } from './index'
import { LazyVisitorInsightsTool } from './studio/LazyVisitorInsightsTool'

/** Source root. */
const SRC = resolve(__dirname)

/**
 * Relative specifiers a module loads up front: `from '…'` and side-effect `import '…'`.
 * Leaves out `import type` (erased at build time) and `import('…')`, which is the lazy edge.
 */
function staticImports(source: string): string[] {
	const withoutTypeImports = source.replace(/^\s*(?:import|export)\s+type\s[^;]*?from\s*['"][^'"]+['"]/gm, '')
	return [...withoutTypeImports.matchAll(/(?:\bfrom\s*|^\s*import\s+)['"](\.[^'"]+)['"]/gm)].map((m) => m[1] as string)
}

/** Resolve a relative specifier to a file, trying the usual extensions. */
function resolveImport(fromFile: string, specifier: string): string | null {
	const base = resolve(dirname(fromFile), specifier)
	for (const candidate of [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx'), base]) {
		if (existsSync(candidate) && /\.tsx?$/.test(candidate)) return candidate
	}
	return null
}

/** Every local module statically reachable from an entry. */
function staticallyReachable(entry: string): Set<string> {
	const seen = new Set<string>()
	const queue = [entry]
	while (queue.length > 0) {
		const file = queue.pop()
		if (!file || seen.has(file)) continue
		seen.add(file)
		for (const specifier of staticImports(readFileSync(file, 'utf8'))) {
			const resolved = resolveImport(file, specifier)
			if (resolved && !seen.has(resolved)) queue.push(resolved)
		}
	}
	return seen
}

/** Find the tools hook on a plugin, whichever shape definePlugin returns. */
function toolsFor(plugin: unknown): Array<{ name: string; component?: unknown }> {
	const hook = (plugin as { tools?: unknown }).tools
		?? ((plugin as { plugins?: Array<{ tools?: unknown }> }).plugins ?? []).map((p) => p?.tools).find(Boolean)
	return (hook as (prev: unknown[], ctx: unknown) => Array<{ name: string; component?: unknown }>)([], { currentUser: { roles: [{ name: 'administrator' }] } })
}

describe('lazy tool view', () => {
	it('keeps the view and its panels out of the plugin\'s static imports', () => {
		const reachable = [...staticallyReachable(join(SRC, 'plugin.ts'))].map((file) => file.slice(SRC.length + 1))
		// The walker must actually be walking: these are the plugin's own light dependencies.
		expect(reachable).toContain('studio/LazyVisitorInsightsTool.tsx')
		expect(reachable).toContain('studio/constants.ts')
		for (const heavy of ['studio/VisitorInsightsTool.tsx', 'studio/panels.tsx', 'studio/Figure.tsx', 'studio/CrossSourceTimeline.tsx', 'studio/useReport.ts']) {
			expect(reachable, `plugin statically reaches ${heavy}`).not.toContain(heavy)
		}
	})

	it('loads the view with a dynamic import', () => {
		const source = readFileSync(join(SRC, 'studio/LazyVisitorInsightsTool.tsx'), 'utf8')
		expect(source).toMatch(/import\(\s*['"]\.\/VisitorInsightsTool['"]\s*\)/)
	})

	it('registers the lazy component as the tool', () => {
		const tool = toolsFor(visitorInsights({ apiBaseUrl: 'https://example.com', siteLabel: 'Example Foundry' }))
			.find((t) => t.name === 'visitor-insights')
		expect(tool?.component).toBe(LazyVisitorInsightsTool)
	})

	it('shows a labelled spinner until the view has loaded', () => {
		const ThemeProvider = (UI as Record<string, unknown>).ThemeProvider as React.ComponentType<{ theme: unknown; children: React.ReactNode }>
		// eslint-disable-next-line @typescript-eslint/no-var-requires
		const theme = (require('@sanity/ui/theme') as { buildTheme: () => unknown }).buildTheme()
		const html = renderToStaticMarkup(
			<ThemeProvider theme={theme}>
				<LazyVisitorInsightsTool apiBaseUrl="https://example.com" siteLabel="Example Foundry" />
			</ThemeProvider>,
		)
		expect(html).toContain('role="status"')
		expect(html).toContain('aria-label="Loading analytics"')
	})

	it('resolves to the real view', async () => {
		const module = await import('./studio/VisitorInsightsTool')
		expect(module.VisitorInsightsTool).toBeTypeOf('function')
	})
})
