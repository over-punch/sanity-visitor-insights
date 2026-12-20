// @vitest-environment jsdom
// Tests that the first-visit guide takes focus only when asked for, and that its wording offers an action (UX A13, A14).
import { afterEach, describe, expect, it } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { UI } from '@overpunch/sanity-ui-compat'
import { FirstVisitGuide, GUIDE_ENTRIES } from './FirstVisitGuide'

const ThemeProvider = (UI as Record<string, unknown>).ThemeProvider as React.ComponentType<{ theme: unknown; children: React.ReactNode }>
// eslint-disable-next-line @typescript-eslint/no-var-requires
const theme = (require('@sanity/ui/theme') as { buildTheme: () => unknown }).buildTheme()

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let host: HTMLElement | null = null

/** Mount into a real (jsdom) document, with a focused control already on the page. */
function mount(element: React.ReactElement): { before: HTMLButtonElement } {
	host = document.createElement('div')
	document.body.appendChild(host)
	const before = document.createElement('button')
	before.textContent = 'Range'
	document.body.appendChild(before)
	before.focus()
	root = createRoot(host)
	act(() => { root?.render(<ThemeProvider theme={theme}>{element}</ThemeProvider>) })
	return { before }
}

afterEach(() => {
	act(() => { root?.unmount() })
	document.body.innerHTML = ''
	root = null
	host = null
})

describe('the first-visit guide and focus', () => {
	it('leaves focus where it was when it opens by itself', () => {
		const { before } = mount(<FirstVisitGuide onClose={() => {}} />)
		expect(document.activeElement).toBe(before)
	})

	it('takes focus when the reader asked for it', () => {
		mount(<FirstVisitGuide onClose={() => {}} takeFocus />)
		expect(document.activeElement?.textContent).toContain('What each tab answers')
	})

	it('says each card opens its tab, and does not repeat the tab name as a prefix', () => {
		mount(<FirstVisitGuide onClose={() => {}} />)
		const text = document.body.textContent ?? ''
		expect(text).toContain('Each card opens its tab')
		expect(text).toContain('Open Overview →')
		expect(text).not.toContain('Pick one to start')
		for (const entry of GUIDE_ENTRIES) expect(entry.answer).not.toMatch(/^[A-Z][a-z ]+:/)
		expect(text).toContain('Can I trust these figures')
	})
})
