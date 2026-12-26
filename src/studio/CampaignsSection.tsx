/**
 * The Campaigns section of the Acquisition tab: each tagged link, with untagged visits from the same place beneath it.
 *
 * Two kinds of visit share one scale and one hue and are told apart by FILL: solid for visits that
 * came through the tagged link, hatched for visits from the same place without the tag. The hatch is
 * the second channel the palette rules ask for, and it carries the one claim that matters here — a
 * suggestion may or may not be the campaign, so it is drawn as a different kind of thing, never
 * stacked into the campaign's own bar or total.
 */

import React from 'react'
import { Badge, Text } from '@overpunch/sanity-ui-compat'
import { Section, SPACE, formatCount } from './Figure'
import { mark } from './palette'
import type { CampaignRow, CampaignsData } from '../reportData'

/** How a medium reads to staff. Unknown mediums are shown as tagged. */
const MEDIUM_LABELS: Record<string, string> = {
	qr: 'QR code',
	redirect: 'Link',
	email: 'Email',
	newsletter: 'Email',
	social: 'Social',
	referral: 'Link',
	cpc: 'Paid ad',
	paid: 'Paid ad',
	banner: 'Banner',
	display: 'Banner',
	print: 'Print',
}

/** The bar colour for every campaign mark, read from the palette registry so it is the one tested. */
const BAR = mark('bar.fill')
/** The rail behind a bar. */
const TRACK = mark('bar.track')
/** The hatched fill for suggested visits: the bar colour in stripes. */
const HATCH = `repeating-linear-gradient(135deg, ${BAR} 0 2px, transparent 2px 5px)`

const row: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: `${SPACE.block}px 16px`, padding: '10px 0' }
const nameCell: React.CSSProperties = { flex: '1 1 220px', minWidth: 0, display: 'grid', gap: SPACE.pair }
const vizCell: React.CSSProperties = { flex: '1 1 160px', minWidth: 0, display: 'grid', gap: SPACE.pair }
const numCell: React.CSSProperties = { flex: '0 0 4.5rem', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }
const meta: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', minWidth: 0 }
const rail: React.CSSProperties = { height: 10, borderRadius: 3, background: TRACK, overflow: 'hidden', display: 'flex' }
const divider: React.CSSProperties = { borderTop: `1px solid ${TRACK}` }
const swatch: React.CSSProperties = { display: 'inline-block', width: 18, height: 8, borderRadius: 2, verticalAlign: 'middle', marginRight: 6 }

/**
 * A count, or a dash when it is zero or unavailable.
 *
 * Checkouts and purchases come from Google Analytics, which sees a fraction of visits, so a zero
 * there is "none seen", not "none happened". The package does not print a lossy zero as a figure.
 *
 * @param value - the count, or null when GA4 would not report it
 */
function lossyCount(value: number | null): React.ReactElement {
	return value === null || value === 0
		? <Text size={1} muted>—</Text>
		: <Text size={1}>{formatCount(value)}</Text>
}

/**
 * A daily sparkline: area, line and an emphasised last point.
 *
 * @param points - sessions per day, oldest first
 */
function Sparkline({ points }: { points: number[] }): React.ReactElement | null {
	if (points.length < 2) return null
	const width = 200
	const height = 22
	const max = Math.max(1, ...points)
	const xy = points.map((value, i) => [(i / (points.length - 1)) * (width - 3) + 1.5, height - 2 - (value / max) * (height - 5)] as const)
	const line = xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
	const [lastX, lastY] = xy[xy.length - 1] as readonly [number, number]
	return (
		<svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" style={{ width: '100%', height }} aria-hidden="true">
			<polygon points={`1.5,${height} ${line} ${width - 1.5},${height}`} fill={BAR} fillOpacity={0.12} />
			<polyline points={line} fill="none" stroke={BAR} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
			<circle cx={lastX} cy={lastY} r={2} fill={BAR} />
		</svg>
	)
}

/**
 * One campaign and the suggestions beneath it.
 *
 * @param props.campaign - the campaign row
 * @param props.scale - the largest total on screen, so every bar shares one scale
 */
function CampaignEntry({ campaign, scale }: { campaign: CampaignRow; scale: number }): React.ReactElement {
	const suggestedTotal = campaign.suggested.reduce((sum, s) => sum + s.sessions, 0)
	const width = (n: number) => `${scale > 0 ? (n / scale) * 100 : 0}%`
	const medium = campaign.mediums[0]
	const source = campaign.sources[0]

	return (
		<li style={{ ...divider, listStyle: 'none' }}>
			<div style={row}>
				<div style={nameCell}>
					<Text size={1} weight="semibold" style={{ overflowWrap: 'anywhere' }}>{campaign.campaign}</Text>
					<div style={meta}>
						{medium && <Badge fontSize={0}>{MEDIUM_LABELS[medium.toLowerCase()] ?? medium}</Badge>}
						{campaign.landingPage && <Text size={0} muted><code>{campaign.landingPage}</code></Text>}
						{source && source !== campaign.campaign && <Text size={0} muted>from {source}</Text>}
						{campaign.landingMissing && <Badge tone="critical" fontSize={0}>Page missing</Badge>}
					</div>
				</div>
				<div style={vizCell}>
					<div style={rail} title={`${formatCount(campaign.sessions)} through the link, ${formatCount(suggestedTotal)} suggested`}>
						<i style={{ display: 'block', width: width(campaign.sessions), background: BAR }} />
						<i style={{ display: 'block', width: width(suggestedTotal), background: HATCH }} />
					</div>
					{campaign.daily && <Sparkline points={campaign.daily} />}
				</div>
				<div style={numCell}><Text size={1}>{formatCount(campaign.sessions)}</Text></div>
				<div style={numCell}>{lossyCount(campaign.checkouts)}</div>
				<div style={numCell}>{lossyCount(campaign.purchases)}</div>
			</div>

			{campaign.landingMissing && (
				<div style={{ paddingBottom: SPACE.block }}>
					<Text size={1}>
						Everyone who used this link landed on <code>{campaign.landingPage}</code>, which doesn&rsquo;t exist.
					</Text>
				</div>
			)}

			{campaign.suggested.length > 0 && (
				<ul style={{ margin: 0, padding: '0 0 8px 18px' }} aria-label={`Suggested traffic for ${campaign.campaign}`}>
					{campaign.suggested.map((s) => (
						<li key={s.source} style={{ ...row, padding: '4px 0', listStyle: 'none' }}>
							<div style={nameCell}>
								<div style={meta}>
									<Text size={1}>{s.source}</Text>
									<Badge tone="caution" fontSize={0}>Suggested</Badge>
								</div>
							</div>
							<div style={vizCell}>
								<div style={rail}><i style={{ display: 'block', width: width(s.sessions), background: HATCH }} /></div>
							</div>
							<div style={numCell}><Text size={1} muted>{formatCount(s.sessions)}</Text></div>
							<div style={numCell}>{lossyCount(s.checkouts)}</div>
							<div style={numCell}>{lossyCount(s.purchases)}</div>
						</li>
					))}
				</ul>
			)}

			{!campaign.sourcesKnown && (
				<div style={{ padding: '0 0 10px 18px' }}>
					<Text size={0} muted>
						No suggestions: Insights doesn&rsquo;t know where this ran. Whoever set up Insights can add it.
					</Text>
				</div>
			)}
		</li>
	)
}

/**
 * The Campaigns section.
 *
 * Renders nothing on a handler too old to send campaigns, so a Studio ahead of its route stays quiet
 * instead of claiming there were none.
 *
 * @param props.data - the campaigns payload: undefined on old handlers, null when GA4 failed
 */
export function CampaignsSection({ data }: { data: CampaignsData | null | undefined }): React.ReactElement | null {
	if (data === undefined) return null

	const subtitle = 'Visits that came through a tagged link, with untagged visits from the same place beneath.'
	if (data === null) {
		return (
			<Section title="Campaigns" subtitle={subtitle}>
				<Text size={1} muted>Google Analytics would not report campaigns this time.</Text>
			</Section>
		)
	}

	const rows = Array.isArray(data.rows) ? data.rows : []
	if (rows.length === 0) {
		return (
			<Section title="Campaigns" subtitle={subtitle}>
				<Text size={1} muted>No visits came through a tagged link in this range.</Text>
			</Section>
		)
	}

	const scale = Math.max(...rows.map((r) => r.sessions + r.suggested.reduce((sum, s) => sum + s.sessions, 0)))

	return (
		<Section title="Campaigns" subtitle={subtitle}>
			<div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 20px' }}>
				<Text size={0} muted><span style={{ ...swatch, background: BAR }} />Came through the link</Text>
				<Text size={0} muted><span style={{ ...swatch, background: HATCH, outline: `1px solid ${BAR}` }} />Same place, no tag: may or may not be the campaign</Text>
			</div>
			<div style={{ ...row, paddingBottom: 4 }} aria-hidden="true">
				<div style={nameCell} />
				<div style={vizCell} />
				<div style={numCell}><Text size={0} muted>Visits</Text></div>
				<div style={numCell}><Text size={0} muted>Checkouts</Text></div>
				<div style={numCell}><Text size={0} muted>Purchases</Text></div>
			</div>
			<ul style={{ margin: 0, padding: 0 }} aria-label="Campaigns">
				{rows.map((campaign) => <CampaignEntry key={campaign.campaign} campaign={campaign} scale={scale} />)}
			</ul>
			<Text size={0} muted>
				Checkouts and purchases are what Google Analytics saw, so they undercount. Suggested visits are
				never added to a campaign&rsquo;s own figures.
				{(data.truncated || data.withheld) && ' Google Analytics left out some small sources, so a few suggestions may be missing.'}
			</Text>
		</Section>
	)
}
