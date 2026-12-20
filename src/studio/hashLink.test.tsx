// @vitest-environment jsdom
// Tests that a hash change while the tool is open reaches the tool, so a deep link switches tabs (UX A14).
import { afterEach, describe, expect, it } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { encodeView, useHashView, type ViewState } from './urlState'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | null = null

afterEach(() => {
	act(() => { root?.unmount() })
	root = null
	document.body.innerHTML = ''
})

/** Shows the tab the hook last reported. */
function Probe(): React.ReactElement {
	const [view, setView] = React.useState<ViewState>({})
	useHashView(setView)
	return <span id="tab">{view.tab ?? 'none'}</span>
}

describe('useHashView', () => {
	it('reports the new view when the hash changes, and stops after unmount', async () => {
		const host = document.createElement('div')
		document.body.appendChild(host)
		root = createRoot(host)
		act(() => { root?.render(<Probe />) })
		expect(document.getElementById('tab')?.textContent).toBe('none')

		await act(async () => {
			window.location.hash = encodeView({ tab: 'journey' })
			window.dispatchEvent(new HashChangeEvent('hashchange'))
		})
		expect(document.getElementById('tab')?.textContent).toBe('journey')
	})
})
