// Tests for the referral-spam rule: flags the obvious, never a search engine, direct or design referrer (UX A2).
import { describe, expect, it } from 'vitest'
import { spamReason, spamSessions, splitSpam } from './spam'

/** A referral row with sensible defaults. */
function referral(source: string, sessions: number, engagementRate: number, campaign: string | null = '(referral)') {
	return { source, channel: 'Referral', medium: 'referral', campaign, sessions, engagementRate, designIndustry: false, unattributed: false }
}

describe('referral spam', () => {
	it('flags the Darden case: a referral naming itself as the campaign, every visit engaged', () => {
		expect(spamReason(referral('trafficheap.com', 502, 1, 'trafficheap.com'))).not.toBeNull()
	})

	it('flags a known spam host whatever its figures', () => {
		expect(spamReason(referral('semalt.com', 4, 0.2))).not.toBeNull()
		expect(spamReason(referral('www.darodar.com', 4, 0.2))).not.toBeNull()
	})

	it('flags a large referral where every visit counted as engaged', () => {
		expect(spamReason(referral('some-traffic.biz', 240, 0.995))).not.toBeNull()
	})

	it('leaves real referrers alone, even very engaged small ones', () => {
		expect(spamReason(referral('fontsinuse.com', 114, 0.67))).toBeNull()
		expect(spamReason(referral('typographica.org', 12, 1, 'typographica.org'))).toBeNull()
		expect(spamReason(referral('blog.example.com', 60, 0.97, 'blog.example.com'))).toBeNull()
		expect(spamReason(referral('blog.example.com', 99, 1))).toBeNull()
	})

	it('never flags search, direct, social or design referrers', () => {
		expect(spamReason({ ...referral('google', 900, 1, 'google'), channel: 'Organic Search', medium: 'organic' })).toBeNull()
		expect(spamReason({ ...referral('(direct)', 900, 1), channel: 'Direct', unattributed: true })).toBeNull()
		expect(spamReason(referral('l.facebook.com', 400, 1, 'l.facebook.com'))).toBeNull()
		expect(spamReason({ ...referral('itsnicethat.com', 300, 1, 'itsnicethat.com'), designIndustry: true })).toBeNull()
	})

	it('does not flag a non-referral on figures alone', () => {
		expect(spamReason({ ...referral('newsletter', 300, 1, 'newsletter'), channel: 'Email', medium: 'email' })).toBeNull()
	})

	it('leaves out only un-restored rows, and sums their sessions', () => {
		const rows = [referral('trafficheap.com', 502, 1, 'trafficheap.com'), referral('fontsinuse.com', 114, 0.67)]
		expect(splitSpam(rows).kept.map((r) => r.source)).toEqual(['fontsinuse.com'])
		expect(spamSessions(rows)).toBe(502)
		const restored = new Set(['trafficheap.com'])
		expect(splitSpam(rows, restored).spam).toHaveLength(0)
		expect(spamSessions(rows, restored)).toBe(0)
	})
})
