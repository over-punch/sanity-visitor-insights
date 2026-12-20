// Analytics first-visit guide: what each tab answers, shown once a report has loaded, until the reader picks a tab or dismisses it; reopenable from the tool.
import React, { useEffect, useRef } from 'react'
import { Card, Flex, Heading, Stack, Text } from '@overpunch/sanity-ui-compat'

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

/** Each tab's name on its button. */
const TAB_NAME: Record<string, string> = {
	overview: 'Overview',
	acquisition: 'Acquisition',
	'typeface-interest': 'Typeface interest',
	journey: 'Journey',
}

/** The tabs in the order they appear, each with the question it answers. */
export const GUIDE_ENTRIES: GuideEntry[] = [
	// Lead with what staff get; the card's button names the tab, so the answer does not repeat it.
	{ id: 'overview', question: 'Was this period normal?', answer: 'One sentence on revenue, orders and visits compared with the same length of time just before, then the figures, a day-by-day chart, and “Can I trust these figures”.' },
	{ id: 'acquisition', question: 'Where do visitors come from?', answer: 'Where visits come from, and the pages they start on.' },
	{ id: 'typeface-interest', question: 'Which typefaces are people looking at, and which sell?', answer: 'Views and sales per typeface, the weights that sell, and which licences sell.' },
	{ id: 'journey', question: 'How far do visitors get towards buying?', answer: 'How many visitors reach each step towards a licence sale, plus enquiries and sign-ups. Steps this site does not record are marked.' },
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
export function rememberVisit(): void {
	try {
		window.localStorage.setItem(FIRST_VISIT_KEY, '1')
	} catch {
		// Storage unavailable (private mode or policy); nothing to do
	}
}

/** Shared look for the guide's plain buttons: no UI-kit Button, whose props the compat fallback drops. */
const plainButton: React.CSSProperties = {
	background: 'none',
	border: 'none',
	color: 'inherit',
	cursor: 'pointer',
	font: 'inherit',
	padding: 0,
	textAlign: 'left',
	width: '100%',
}

/**
 * First-visit guide card. Presentational: the tool decides when it is open, so it can wait until
 * a report has actually loaded — a guide to tabs that cannot show anything is a promise broken —
 * and so the reader can bring it back.
 *
 * Focus moves to the card's heading ONLY when the reader asked for it (the "What each tab
 * answers" button). Opened by itself on a first visit, it must not pull focus away from wherever
 * the reader is (UX A13). Closing hands focus back — to the tab picked, or to the button that
 * reopens the guide — so a keyboard user is never dropped on the page body (the tool does that in
 * `onClose`).
 *
 * @param props.onClose - closes the guide; with a tab id, also opens that tab
 * @param props.takeFocus - whether to move focus to the guide when it opens
 */
export function FirstVisitGuide({ onClose, takeFocus = false }: { onClose: (tabId?: string) => void; takeFocus?: boolean }): React.ReactElement {
	const headingRef = useRef<HTMLDivElement | null>(null)
	useEffect(() => {
		if (takeFocus) headingRef.current?.focus()
	}, [takeFocus])

	return (
		<Card padding={4} radius={3} tone="primary" border>
			<Stack space={4}>
				<Flex justify="space-between" align="flex-start" gap={3}>
					<Stack space={2}>
						<div ref={headingRef} tabIndex={-1} style={{ outline: 'none' }}>
							<Heading as="h2" size={1}>What each tab answers</Heading>
						</div>
						<Text size={1} muted>Each card opens its tab. You can bring this back with &ldquo;What each tab answers&rdquo; above the tabs.</Text>
					</Stack>
					<button type="button" onClick={() => onClose()} style={{ ...plainButton, width: 'auto', padding: 4, textDecoration: 'underline' }}>
						Dismiss
					</button>
				</Flex>
				<Flex gap={3} wrap="wrap">
					{GUIDE_ENTRIES.map((entry) => (
						<Card key={entry.id} radius={2} border padding={3} style={{ flex: '1 1 14rem' }}>
							<button type="button" style={plainButton} onClick={() => onClose(entry.id)}>
								<Stack space={2}>
									<Text size={1} weight="semibold">{entry.question}</Text>
									<Text size={1} muted>{entry.answer}</Text>
									{/* Says it is a button: the cards read as text panels with no action. */}
									<Text size={1} style={{ textDecoration: 'underline' }}>Open {TAB_NAME[entry.id] ?? entry.id} →</Text>
								</Stack>
							</button>
						</Card>
					))}
				</Flex>
			</Stack>
		</Card>
	)
}
