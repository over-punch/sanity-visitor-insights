// Tests for the Section heading: no line-height that fights Sanity UI's text crop, and an un-lowercased fold label (UX A6, A12).
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import React from 'react'
import { UI } from '@overpunch/sanity-ui-compat'
import { Section, toggleLabel } from './Figure'

const ThemeProvider = (UI as Record<string, unknown>).ThemeProvider as React.ComponentType<{ theme: unknown; children: React.ReactNode }>
// eslint-disable-next-line @typescript-eslint/no-var-requires
const theme = (require('@sanity/ui/theme') as { buildTheme: () => unknown }).buildTheme()

/** Render inside a theme. */
function render(element: React.ReactElement): string {
	return renderToStaticMarkup(<ThemeProvider theme={theme}>{element}</ThemeProvider>)
}

describe('Section headings', () => {
	const html = () => render(
		<Section title="Can I trust these figures" tone="secondary" subtitle="Google Analytics is seeing about 41%." collapsible defaultOpen={false}>
			<p>body</p>
		</Section>,
	)

	it('leaves the heading at the theme line height, so its crop matches its box', () => {
		// The overlap came from an inline line-height on the heading.
		expect(html()).not.toMatch(/<h2[^>]*line-height/)
	})

	it('spaces heading and subtitle with a fixed gap', () => {
		expect(html()).toMatch(/display:grid;gap:8px"><h2/)
	})

	it('keeps the title\'s capitals in the fold button', () => {
		expect(html()).toContain('Show: Can I trust these figures')
		expect(html()).not.toContain('can i')
		expect(toggleLabel(true, 'Order statuses in this range')).toBe('Hide: Order statuses in this range')
	})
})
