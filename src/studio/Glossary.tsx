// Plain definitions of the analytics words each Analytics tab uses, behind one "What these words mean" disclosure.
import React from 'react'
import { Stack, Text } from '@overpunch/sanity-ui-compat'

/** One term and what it means, in the words a foundry owner would use. */
export interface GlossaryTerm {
	/** The word as it appears on the tab */
	term: string
	/** What it means */
	meaning: string
}

/** Shared definitions, so the same word means the same thing on every tab. */
const TERMS: Record<string, GlossaryTerm> = {
	ga4: { term: 'Google Analytics', meaning: 'The tracking script on the site. It only sees visitors who accept cookies and do not block it, so its counts run low.' },
	vercel: { term: 'The website\u2019s own count', meaning: 'Pageviews and visitors counted by the company that hosts the site, without cookies. Its numbers are higher and closer to reality.' },
	traffic: { term: 'Traffic', meaning: 'Pageviews counted by the website itself. Not comparable with Sessions, which Google Analytics counts differently.' },
	session: { term: 'Session', meaning: 'One visit: a person arriving and looking around until they leave or go quiet for 30 minutes. Counted by Google Analytics.' },
	engaged: { term: 'Engaged', meaning: 'A visit that lasted over 10 seconds, viewed two or more pages, or did something such as add to cart.' },
	channel: { term: 'Channel', meaning: 'How a visit arrived, grouped by Google Analytics: search, social, email, another website (referral) or typing the address (direct).' },
	source: { term: 'Source', meaning: 'The website or service a visit came from, such as google or a design blog.' },
	landing: { term: 'Landing page', meaning: 'The first page a visit opened on this site.' },
	consent: { term: 'Consent', meaning: 'Visitors who accepted analytics cookies. Only they are counted by Google Analytics.' },
	orders: { term: 'Orders and revenue', meaning: 'Read from the site’s own order records, so exact — not estimated and not affected by cookies.' },
	funnel: { term: 'Steps', meaning: 'The path towards buying: arriving, viewing a typeface, trying it, adding to cart, checking out, paying.' },
}

/** Which terms each tab uses, in reading order. */
export const GLOSSARY_BY_TAB: Record<string, string[]> = {
	overview: ['orders', 'traffic', 'session', 'ga4', 'vercel', 'consent'],
	acquisition: ['session', 'engaged', 'channel', 'source', 'landing', 'ga4'],
	'typeface-interest': ['orders', 'ga4'],
	journey: ['funnel', 'session', 'ga4'],
}

/**
 * "What these words mean" for one tab. Closed by default, so it costs one line until opened.
 *
 * @param props.tabId - the tab whose terms to define
 */
export function Glossary({ tabId }: { tabId: string }): React.ReactElement | null {
	const terms = (GLOSSARY_BY_TAB[tabId] ?? []).map((key) => TERMS[key]).filter((t): t is GlossaryTerm => Boolean(t))
	if (terms.length === 0) return null
	return (
		<details>
			<summary style={{ cursor: 'pointer', fontSize: '0.85em' }}>What these words mean</summary>
			<dl style={{ margin: '8px 0 0', display: 'grid', gap: 8 }}>
				{terms.map((t) => (
					<div key={t.term}>
						<dt><Text size={1} weight="semibold">{t.term}</Text></dt>
						<dd style={{ margin: '2px 0 0' }}><Stack space={1}><Text size={1} muted>{t.meaning}</Text></Stack></dd>
					</div>
				))}
			</dl>
		</details>
	)
}
