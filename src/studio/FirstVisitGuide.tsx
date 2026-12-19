// Analytics first-visit guide: what each tab answers, in plain words, shown until the reader picks a tab from it or dismisses it, and remembered per browser.
import React, { useEffect, useState } from 'react'
import { Button, Card, Flex, Heading, Stack, Text } from '@overpunch/sanity-ui-compat'

/** localStorage key recording that this browser has seen the guide (value '1'). */
export const FIRST_VISIT_KEY = 'overpunch.analytics.guided'

/** One tab, described by the question it answers. `id` matches the tab ids in VisitorInsightsTool. */
export interface GuideEntry {
	/** Tab id passed to onOpen */
	id: string
	/** The question, as the reader would ask it */
	question: string
	/** Where the answer is and what it shows */
	answer: string
}

/** The tabs in the order they appear, each with the question it answers. */
export const GUIDE_ENTRIES: GuideEntry[] = [
	{ id: 'overview', question: 'Was this week normal?', answer: 'Overview: one sentence on revenue, orders and traffic against the previous window, then the figures and a timeline.' },
	{ id: 'acquisition', question: 'Where do visitors come from?', answer: 'Acquisition: traffic sources and the pages visits start on.' },
	{ id: 'typeface-interest', question: 'Which typefaces are people looking at, and which sell?', answer: 'Typeface interest: engagement per typeface, the weights that sell, and how licences sell.' },
	{ id: 'journey', question: 'Where do visitors drop off before buying?', answer: 'Journey: the steps from first visit to a licence sale, and other outcomes like sign-ups.' },
]

/**
 * True when this browser has not seen the guide. Storage that cannot be read counts as seen, so
 * the guide never reappears on every visit in a locked-down browser.
 * @returns whether to show the guide
 */
export function isFirstVisit(): boolean {
	try {
		return window.localStorage.getItem(FIRST_VISIT_KEY) !== '1'
	} catch {
		return false
	}
}

/**
 * Records that the guide was seen. A failure only means it shows again next time.
 */
function rememberVisit(): void {
	try {
		window.localStorage.setItem(FIRST_VISIT_KEY, '1')
	} catch {
		// Storage unavailable (private mode or policy); nothing to do
	}
}

/**
 * First-visit guide card. Renders nothing once seen in this browser.
 * @param props.onOpen - switches to the tab the reader picked
 */
export function FirstVisitGuide({ onOpen }: { onOpen: (tabId: string) => void }): React.ReactElement | null {
	// Read after mount, so server and first client render agree
	const [show, setShow] = useState(false)
	useEffect(() => {
		setShow(isFirstVisit())
	}, [])
	if (!show) return null

	/** Hides the guide for good, then opens the picked tab if there is one. */
	const close = (tabId?: string) => {
		rememberVisit()
		setShow(false)
		if (tabId) onOpen(tabId)
	}

	return (
		<Card padding={4} radius={3} tone="primary" border>
			<Stack space={4}>
				<Flex justify="space-between" align="flex-start" gap={3}>
					<Stack space={2}>
						<Heading as="h2" size={1}>What this answers</Heading>
						<Text size={1} muted>Each tab answers one question. Pick one to start; this guide won&rsquo;t show again.</Text>
					</Stack>
					{/* A plain button, so the label cannot vanish under the compat shim's DOM fallback (see PanelTabs) */}
					<button type="button" onClick={() => close()} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4, font: 'inherit', textDecoration: 'underline' }}>
						Dismiss
					</button>
				</Flex>
				<Flex gap={3} wrap="wrap">
					{GUIDE_ENTRIES.map((entry) => (
						<Card key={entry.id} radius={2} border style={{ flex: '1 1 14rem' }}>
							<Button mode="bleed" padding={3} style={{ width: '100%', textAlign: 'left' }} onClick={() => close(entry.id)}>
								<Stack space={2}>
									<Text size={1} weight="semibold">{entry.question}</Text>
									<Text size={1} muted>{entry.answer}</Text>
								</Stack>
							</Button>
						</Card>
					))}
				</Flex>
			</Stack>
		</Card>
	)
}
