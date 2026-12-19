// Tests for service-account parsing and the shared, cached Google token exchange.
import { generateKeyPairSync } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { getAccessToken, parseServiceAccountKey, resetTokenCache } from './googleAuth'

/** The real fetch, restored after each test. */
const REAL_FETCH = globalThis.fetch

/** A throwaway RSA key, so signing runs for real. */
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()

afterEach(() => {
	globalThis.fetch = REAL_FETCH
	resetTokenCache()
})

describe('parseServiceAccountKey', () => {
	const json = JSON.stringify({ client_email: 'a@b.iam.gserviceaccount.com', private_key: 'line1\\nline2' })

	it('reads raw JSON and restores escaped newlines', () => {
		expect(parseServiceAccountKey(json)).toEqual({ client_email: 'a@b.iam.gserviceaccount.com', private_key: 'line1\nline2' })
	})

	it('reads base64-encoded JSON', () => {
		expect(parseServiceAccountKey(Buffer.from(json).toString('base64'))?.client_email).toBe('a@b.iam.gserviceaccount.com')
	})

	it('returns null for empty, malformed or incomplete keys', () => {
		expect(parseServiceAccountKey(undefined)).toBeNull()
		expect(parseServiceAccountKey('')).toBeNull()
		expect(parseServiceAccountKey('{not json')).toBeNull()
		expect(parseServiceAccountKey(JSON.stringify({ client_email: 'x' }))).toBeNull()
		expect(parseServiceAccountKey('bm90IGpzb24=')).toBeNull()
	})
})

describe('getAccessToken', () => {
	it('shares one exchange between concurrent callers and caches the token', async () => {
		let calls = 0
		globalThis.fetch = (async () => {
			calls += 1
			await new Promise((resolve) => setTimeout(resolve, 5))
			return { ok: true, status: 200, async json() { return { access_token: 'tok', expires_in: 3600 } } }
		}) as unknown as typeof fetch
		const key = { client_email: 'svc@x.test', private_key: PEM }
		const tokens = await Promise.all([getAccessToken(key), getAccessToken(key), getAccessToken(key)])
		expect(tokens).toEqual(['tok', 'tok', 'tok'])
		await getAccessToken(key)
		expect(calls).toBe(1)
	})

	it('throws without echoing the response body when the exchange fails', async () => {
		globalThis.fetch = (async () => ({ ok: false, status: 400, async json() { return { error: 'secret detail' } } })) as unknown as typeof fetch
		await expect(getAccessToken({ client_email: 'svc2@x.test', private_key: PEM })).rejects.toThrow('Google token exchange failed with 400')
	})
})
