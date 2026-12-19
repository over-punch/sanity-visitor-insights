// Start independent upstream calls early and rethrow their errors where each result is read.

/** A promise's outcome, captured so it can be started early and its error rethrown where it is read. */
export type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown }

/**
 * Start a promise now without letting an early rejection go unhandled.
 *
 * @param promise - the call to start
 */
export function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
	return promise.then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error }))
}

/**
 * Read a settled outcome, rethrowing its error so the caller's own catch handles it as before.
 *
 * @param pending - the settled promise from `settle`
 */
export async function unwrap<T>(pending: Promise<Settled<T>>): Promise<T> {
	const outcome = await pending
	if (!outcome.ok) throw outcome.error
	return outcome.value
}
