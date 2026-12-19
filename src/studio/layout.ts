// The Analytics tool's spacing scale and the visually-hidden style, shared by Figure and SortableTable.

/**
 * The four levels of vertical break, in pixels.
 *
 * Sanity's own scale is [0, 4, 8, 12, 20, 32, …] and this tool used one value from it — `space={3}`,
 * twelve pixels — for sixty-four per cent of all vertical spacing, with `space={4}` at twenty for
 * everything structural. So the largest break in the tool was 1.67 times an ordinary gap between
 * two lines inside a card, and a section boundary looked the same as the next line of a caption.
 * That is what "under-designed" meant here: not too little air, too EVEN air.
 *
 * Every step is at LEAST double the one below — 4, 8, 20, 40, so ×2, ×2.5, ×2. That is the property
 * that matters: a level has to be readable at a glance rather than measurable with a ruler, and
 * anything under about ×2 reads as the same level. Twenty rather than sixteen because a card gutter
 * wants the extra room and it is a real token; forty has no token at all — Sanity's scale jumps 32
 * to 52 — which is one more reason these are plain pixels.
 *
 * Plain pixels in `style` rather than `space` props for a second reason: the compat shim's DOM
 * fallback passes `style` through and drops `space`, `padding`, `tone`, `radius` and `border`
 * entirely. On the versions this package supports every primitive resolves, so that is a latent
 * fragility rather than a live fault — but four constants in this file already sidestep it for
 * exactly this reason, and the skeleton was the one part that never did.
 */
export const SPACE = { pair: 4, block: 8, group: 20, section: 40 } as const

/** Present to screen readers, absent visually — the caption names the table without repeating the heading. */
export const visuallyHidden: React.CSSProperties = {
	position: 'absolute',
	width: 1,
	height: 1,
	overflow: 'hidden',
	clip: 'rect(0 0 0 0)',
	whiteSpace: 'nowrap',
}
