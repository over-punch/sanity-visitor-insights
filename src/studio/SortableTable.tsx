// The sortable, filterable, exportable table every Analytics panel uses, split out of Figure.tsx.

import React from 'react'
import { Card, Stack, Text } from '@overpunch/sanity-ui-compat'
import { SPACE, visuallyHidden } from './layout'
import { formatCount } from './format'

/** One column of a sortable table. */
export interface SortColumn<Row> {
	/** Stable key, also used as the sort key. */
	key: string
	label: string
	/** Right-aligned and sorted high-to-low first, the way a reader expects of a figure. */
	numeric?: boolean
	/**
	 * Value to sort on. Return null for "no value" — those always sort last regardless of
	 * direction, because an unmeasured row is not a small one and must not lead an ascending sort.
	 */
	sortValue: (row: Row) => number | string | null
	/**
	 * Value written to the CSV, when it differs from the sort key.
	 *
	 * Defaults to `sortValue`, which is right for a plain count and wrong for anything formatted:
	 * a rate sorts on 0.4318 and displays 43%, revenue sorts on a bare number and displays a
	 * currency, and a column with a fallback displays something `sortValue` returns null for.
	 */
	exportValue?: (row: Row) => number | string | null
	/**
	 * Keep this column even when every value in it is blank or zero.
	 *
	 * For the column that identifies the row — a table whose first column collapsed would be a list
	 * of numbers belonging to nothing — and for any column whose emptiness is itself the finding.
	 */
	alwaysShow?: boolean
	render: (row: Row) => React.ReactNode
}

/**
 * Whether a column holds nothing worth a column.
 *
 * Empty means MEASURED and nothing: every visible row returns zero, or an empty string. A table of
 * a foundry's ten families with a Purchases column reading 0 ten times is the case this exists for
 * — the column is as wide as its heading and says only "not this one".
 *
 * NULL DOES NOT COUNT, and that is the whole distinction this package is built on. A column where
 * every value is unavailable is not an empty column, it is the finding that something could not be
 * measured — GA4 attributing no revenue to any source is the loudest thing the acquisition table
 * can tell you, and folding it away would turn the tool's best output into an absence the reader
 * never sees. A column of dashes is meant to be uncomfortable.
 *
 * This is still the one place in the package where a measured zero is treated as nothing, and it
 * is safe only because the table SAYS how many columns it folded and gives them back in one click.
 *
 * @param column - the column under test
 * @param rows - the rows actually on screen, after filtering and exclusion
 */
export function columnIsEmpty<Row>(column: SortColumn<Row>, rows: Row[]): boolean {
	if (column.alwaysShow) return false
	// A table with no rows has no empty columns — it has no columns' worth of evidence either way,
	// and folding every column of an empty table leaves a heading strip and nothing under it.
	if (rows.length === 0) return false
	return rows.every((row) => {
		const value = column.sortValue(row)
		return value === 0 || value === ''
	})
}

/** Props for SortableTable. */
export interface SortableTableProps<Row> {
	caption: string
	columns: Array<SortColumn<Row>>
	rows: Row[]
	rowKey: (row: Row) => string
	/** Column sorted on first load. Defaults to the server's own ordering. */
	initialSort?: string
	/**
	 * The text a row is matched against when filtering. Omit to render no filter box.
	 *
	 * Sorting was the tool's entire interaction budget, which meant a reader who spotted an
	 * unrelated site's traffic in the table had no way to take it out and see what was left.
	 */
	filterOn?: (row: Row) => string
	/** Placeholder for the filter box, naming what is searched. */
	filterPlaceholder?: string
	/** Base filename for the CSV export. Omit to render no export control. */
	exportName?: string
	/** Shown under the table when the server truncated the row set. */
	truncatedNote?: string
	/** Allow per-row exclusion even without a filter box. */
	onExclude?: boolean
}

/**
 * A table whose columns sort.
 *
 * Both data tables arrived in one server-chosen order — sessions descending, views descending — so
 * the only question they could answer was the one that order encoded. Sorting by any column turns
 * the same rows into several different questions: which family is tested most relative to views,
 * which source is least attributed, which typeface sells without being looked at.
 *
 * Rows with no value for the active column sort last in both directions. That is deliberate: an
 * unavailable metric is not a zero, and letting it lead an ascending sort would restate exactly the
 * confusion the MetricValue type exists to prevent.
 */
export function SortableTable<Row>({
	caption,
	columns,
	rows,
	rowKey,
	initialSort,
	filterPlaceholder,
	filterOn,
	exportName,
	truncatedNote,
	onExclude,
}: SortableTableProps<Row>): React.ReactElement {
	const [sort, setSort] = React.useState<{ key: string; desc: boolean } | null>(
		initialSort ? { key: initialSort, desc: true } : null,
	)
	const [query, setQuery] = React.useState('')
	const [excluded, setExcluded] = React.useState<ReadonlySet<string>>(() => new Set())
	const [copied, setCopied] = React.useState<'idle' | 'done' | 'failed'>('idle')
	// Off by default: the empty columns are the noise this hides. The control below says how many,
	// so the reduction is announced rather than silent.
	const [showEmpty, setShowEmpty] = React.useState(false)
	// Held so repeated clicks cannot stack timers and revert the label early, and so the pending
	// one is cleared on unmount.
	const copyTimer = React.useRef<number | null>(null)
	React.useEffect(() => () => {
		if (copyTimer.current !== null) window.clearTimeout(copyTimer.current)
	}, [])

	const active = sort ? columns.find((c) => c.key === sort.key) : undefined

	// Filtering and exclusion both happen before sorting, so the ranking is of what is shown.
	const visible = React.useMemo(() => {
		const needle = query.trim().toLowerCase()
		return rows.filter((row) => {
			if (excluded.has(rowKey(row))) return false
			if (!needle || !filterOn) return true
			return filterOn(row).toLowerCase().includes(needle)
		})
	}, [rows, query, excluded, filterOn, rowKey])

	/**
	 * The columns actually drawn.
	 *
	 * Computed from `visible`, not from every row: narrowing the range or filtering the table can
	 * empty a column, and a column that is empty for what is on screen is noise for what is on
	 * screen. The first column is always kept — it names the row — as is whatever is being sorted
	 * on, because folding the sorted column would leave the order unexplained.
	 */
	const emptyColumns = React.useMemo(
		() => columns.filter((column, index) =>
			index > 0 && column.key !== sort?.key && columnIsEmpty(column, visible),
		),
		[columns, visible, sort?.key],
	)
	const shown = showEmpty || emptyColumns.length === 0
		? columns
		: columns.filter((column) => !emptyColumns.includes(column))

	const ordered = React.useMemo(() => {
		const rows = visible
		if (!active || !sort) return rows
		const copy = [...rows]
		copy.sort((a, b) => {
			const av = active.sortValue(a)
			const bv = active.sortValue(b)
			// Missing values sink, whichever way the column is pointing.
			if (av === null && bv === null) return 0
			if (av === null) return 1
			if (bv === null) return -1
			const cmp = typeof av === 'number' && typeof bv === 'number'
				? av - bv
				: String(av).localeCompare(String(bv))
			return sort.desc ? -cmp : cmp
		})
		return copy
	}, [visible, active, sort])

	const toggle = (column: SortColumn<Row>) => {
		setSort((current) => {
			if (current?.key !== column.key) return { key: column.key, desc: Boolean(column.numeric) }
			return { key: column.key, desc: !current.desc }
		})
	}

	/**
	 * Copy the visible rows to the clipboard as CSV.
	 *
	 * Clipboard rather than a download: the artifact viewer and the Studio both sandbox
	 * script-initiated downloads, and "paste into the email you were already writing" is the actual
	 * task. Exports what is on screen — filtered, sorted, minus exclusions — because a copy that
	 * silently differs from the table above it is worse than none.
	 */
	const copyCsv = async () => {
		// What is on screen, columns included. A CSV carrying columns the table folded would not be
		// the thing the button says it copies, and every one of them would be a column of zeros.
		const header = shown.map((column) => column.label)
		const lines = [header, ...ordered.map((row) => shown.map((column) => {
			// `exportValue` where a column defines one, because `sortValue` is a SORT KEY and is
			// routinely a different thing from what the cell shows: engagement sorts on 0.4318 and
			// displays 43%, revenue sorts on a bare number and displays a currency, and campaign
			// sorts on null where the cell shows the medium it falls back to. The comment below
			// promised a copy of what is on screen and delivered the sort keys instead.
			const value = column.exportValue ? column.exportValue(row) : column.sortValue(row)
			return value === null || value === undefined ? '' : String(value)
		}))]

		const csv = lines.map((cells) => cells.map(csvCell).join(',')).join('\n')

		try {
			await navigator.clipboard.writeText(csv)
			setCopied('done')
			if (copyTimer.current !== null) window.clearTimeout(copyTimer.current)
			copyTimer.current = window.setTimeout(() => setCopied('idle'), 2000)
		} catch {
			// Reachable, not exotic: navigator.clipboard is undefined in any non-secure context, so
			// a Studio served over plain http or on an internal IP lands here every time. It used
			// to set the flag back to idle, which rendered as the button doing nothing at all.
			setCopied('failed')
			if (copyTimer.current !== null) window.clearTimeout(copyTimer.current)
			copyTimer.current = window.setTimeout(() => setCopied('idle'), 4000)
		}
	}

	// Rows the FILTER hid, and only those. `rows.length - visible.length` counted the excluded ones
	// too, because `visible` filters on both — so excluding three rows with no filter text rendered
	// "3 rows hidden · 3 excluded", and the one line whose job is saying what you are looking at was
	// arithmetically wrong.
	const excludedInWindow = rows.filter((row) => excluded.has(rowKey(row))).length
	const hiddenCount = rows.length - visible.length - excludedInWindow
	// Counted independently of whether the excluded rows exist in THIS window. Exclusions now
	// survive a refetch, so excluding a bot referrer on Quarter and then narrowing to a week where
	// it has no sessions left the exclusion armed and the control gone — silently hiding rows on
	// the way back out.
	const excludedCount = excluded.size

	return (
		<Stack space={2}>
			{(filterOn || exportName || emptyColumns.length > 0) && (
				<div style={tableControls}>
					{filterOn && (
						<input
							type="search"
							value={query}
							placeholder={filterPlaceholder ?? 'Filter rows'}
							aria-label={filterPlaceholder ?? 'Filter rows'}
							style={filterInput}
							onChange={(e) => setQuery(e.currentTarget.value)}
						/>
					)}
					{/* A polite live region that is ALWAYS mounted, so a screen reader hears the count
					    change as the filter is typed (UX A14). Mounted only when non-empty, it was
					    added and removed with its text, which most readers do not announce. */}
					<span role="status" aria-live="polite" style={statusInline}>
					{(hiddenCount > 0 || excludedCount > 0) && (
						<Text size={0} muted>
							{hiddenCount > 0 && <>{hiddenCount} row{hiddenCount === 1 ? '' : 's'} hidden</>}
							{excludedCount > 0 && (
								<>
									{hiddenCount > 0 ? ' · ' : ''}
									{excludedCount} excluded{' '}
									<button type="button" style={inlineLink} onClick={() => setExcluded(new Set())}>
										restore
									</button>
								</>
							)}
						</Text>
					)}
					</span>
					<span style={{ flex: 1 }} />
					{/* Named with a count, not a bare "show all". A reader has to be able to tell the
					    difference between a table with four columns and a table showing four of
					    seven — otherwise this is the tool deciding what the data says. */}
					{emptyColumns.length > 0 && (
						<button
							type="button"
							style={tableControlButton}
							aria-pressed={showEmpty}
							onClick={() => setShowEmpty((open) => !open)}
						>
							{showEmpty
								? `Hide ${emptyColumns.length} empty column${emptyColumns.length === 1 ? '' : 's'}`
								: `Show ${emptyColumns.length} empty column${emptyColumns.length === 1 ? '' : 's'}`}
						</button>
					)}
					{exportName && (
						<button type="button" style={tableControlButton} onClick={() => void copyCsv()}>
							{copied === 'done' ? 'Copied' : copied === 'failed' ? 'Could not copy' : 'Copy as CSV'}
						</button>
					)}
					{/* The button's own text changing is not announced; this is (UX A14). */}
					{exportName && (
						<span role="status" aria-live="polite" style={visuallyHiddenStatus}>
							{copied === 'done' ? 'Copied the table as CSV' : copied === 'failed' ? 'Could not copy the table' : ''}
						</span>
					)}
				</div>
			)}

		<Card radius={2} tone="transparent" style={tableWrapper}>
			<table style={tableBase}>
				<caption style={visuallyHidden}>{caption}</caption>
				<thead>
					<tr>
						{shown.map((column) => {
							const isActive = sort?.key === column.key
							return (
								<th
									key={column.key}
									scope="col"
									style={column.numeric ? headCellNumeric : headCell}
									aria-sort={isActive ? (sort?.desc ? 'descending' : 'ascending') : 'none'}
								>
									<button type="button" style={sortButton(Boolean(column.numeric))} onClick={() => toggle(column)}>
										{column.label}
										{/* An arrow, not colour alone, so the sorted column is legible
										    to anyone. A dot marks the unsorted columns as sortable. */}
										<span aria-hidden="true" style={sortMark}>
											{isActive ? (sort?.desc ? '▼' : '▲') : '↕'}
										</span>
									</button>
								</th>
							)
						})}
					</tr>
				</thead>
				<tbody>
					{ordered.map((row) => {
						const key = rowKey(row)
						return (
							<tr key={key}>
								{shown.map((column, index) => {
									const content = column.render(row)
									return index === 0 ? (
										<th key={column.key} scope="row" style={bodyCell}>
											<span style={firstCell}>
												{content}
												{/* Offered where the row set is the reader's to shape. A chart's
												    data table passes neither, because excluding a date there
												    would visibly do nothing to the chart above it — an
												    affordance that does nothing is worse than none. */}
												{filterOn || onExclude ? (
													// Per-row exclusion, because the fix for a contaminated
													// table is to take the bad row out and see what the
													// rest looks like. Rendered on every row rather than
													// on hover so it is reachable by keyboard and touch.
													<button
														type="button"
														style={excludeButton}
														aria-label={`Exclude ${key}`}
														title={`Exclude ${key} from this table`}
														data-exclude=""
														onClick={(event) => {
															// Focus moves to the row that takes this one's place. The
															// button was removed from under the keyboard, and focus fell
															// to the document body — the top of the Studio.
															const body = event.currentTarget.closest('tbody')
															const buttons = body ? Array.from(body.querySelectorAll<HTMLButtonElement>('button[data-exclude]')) : []
															const at = buttons.indexOf(event.currentTarget)
															setExcluded((current) => new Set(current).add(key))
															requestAnimationFrame(() => {
																const after = body ? Array.from(body.querySelectorAll<HTMLButtonElement>('button[data-exclude]')) : []
																const target = after[Math.min(at, after.length - 1)]
																target?.focus()
															})
														}}
													>
														×
													</button>
												) : null}
											</span>
										</th>
									) : (
										<td key={column.key} style={column.numeric ? bodyCellNumeric : bodyCell}>{content}</td>
									)
								})}
							</tr>
						)
					})}
					{ordered.length === 0 && (
						<tr>
							<td colSpan={columns.length} style={bodyCell}>
								{/* Which emptiness this is. It always blamed the filter, so a site with no
								    orders, or an unconfigured GA4, was told it had filtered its own data
								    away — the reader hunting for a control they never touched. */}
								<Text size={1} muted>
									{rows.length === 0
										? 'Nothing to show for this period.'
										: query.trim() || excludedInWindow > 0
											? 'No rows match this filter.'
											: 'Nothing to show for this period.'}
								</Text>
							</td>
						</tr>
					)}
				</tbody>
			</table>
		</Card>

		{truncatedNote && <Text size={0} muted>{truncatedNote}</Text>}
		</Stack>
	)
}

/**
 * Escape one CSV cell.
 *
 * Quotes the separators, and neutralises a leading `=`, `+`, `-`, `@`, tab or carriage return.
 * That second part matters because source and campaign values are attacker-influenceable from
 * outside: anyone can request the site with `?utm_campaign==HYPERLINK("...")`, GA4 stores it, and
 * pasting the export into a spreadsheet would evaluate it as a live formula.
 */
function csvCell(cell: string): string {
	const neutralised = /^[=+\-@\t\r]/.test(cell) ? `'${cell}` : cell
	return /[",\n]/.test(neutralised) ? `"${neutralised.replace(/"/g, '""')}"` : neutralised
}

/** The controls above a table: filter, hidden-row count, export. */
const tableControls: React.CSSProperties = {
	display: 'flex',
	alignItems: 'center',
	gap: SPACE.block,
	flexWrap: 'wrap',
}

/** Holds the row count inline with the other controls. */
const statusInline: React.CSSProperties = { display: 'inline-flex' }

/** Announced, not shown: the button already shows the same words. */
const visuallyHiddenStatus: React.CSSProperties = {
	position: 'absolute',
	width: 1,
	height: 1,
	overflow: 'hidden',
	clip: 'rect(0 0 0 0)',
	whiteSpace: 'nowrap',
}

/** The filter box. */
const filterInput: React.CSSProperties = {
	font: 'inherit',
	fontSize: '0.85em',
	padding: '4px 8px',
	borderRadius: 3,
	border: '1px solid var(--card-muted-fg-color, rgba(128,128,128,0.75))',
	background: 'transparent',
	color: 'inherit',
	minWidth: 160,
}

/** A control sitting alongside a table, e.g. the CSV copy. */
const tableControlButton: React.CSSProperties = {
	appearance: 'none',
	background: 'transparent',
	border: '1px solid var(--card-muted-fg-color, rgba(128,128,128,0.75))',
	borderRadius: 3,
	color: 'inherit',
	font: 'inherit',
	fontSize: '0.8em',
	padding: '4px 9px',
	cursor: 'pointer',
	whiteSpace: 'nowrap',
}

/** An inline text button inside a muted line. */
const inlineLink: React.CSSProperties = {
	appearance: 'none',
	background: 'transparent',
	border: 'none',
	color: 'inherit',
	font: 'inherit',
	fontSize: 'inherit',
	padding: 0,
	textDecoration: 'underline',
	textUnderlineOffset: 2,
	cursor: 'pointer',
}

/** First cell layout: content, with the exclude control pushed to its right. */
const firstCell: React.CSSProperties = {
	display: 'flex',
	alignItems: 'center',
	justifyContent: 'space-between',
	gap: 8,
}

/**
 * The per-row exclude control.
 *
 * At 35% opacity and 11px it measured about 2:1 against the row and was smaller than a fingertip;
 * now it clears 3:1 for a non-text control and is a 24px target (WCAG 2.2 target size).
 */
const excludeButton: React.CSSProperties = {
	appearance: 'none',
	background: 'transparent',
	border: 'none',
	color: 'inherit',
	font: 'inherit',
	fontSize: '1.05em',
	lineHeight: 1,
	opacity: 0.7,
	minWidth: 24,
	minHeight: 24,
	padding: '0 4px',
	cursor: 'pointer',
	flex: '0 0 auto',
}

/** Table scrolls inside its own container, so the panel never scrolls sideways. */
const tableWrapper: React.CSSProperties = { overflowX: 'auto', width: '100%' }

/** Base table geometry. */
const tableBase: React.CSSProperties = { width: '100%', borderCollapse: 'collapse', minWidth: 420 }

/** Header cell: sticky-feeling separation from the body without a heavy rule. */
const headCell: React.CSSProperties = {
	padding: 0,
	textAlign: 'left',
	borderBottom: '1px solid var(--card-border-color, rgba(128,128,128,0.22))',
	whiteSpace: 'nowrap',
}

const headCellNumeric: React.CSSProperties = { ...headCell, textAlign: 'right' }

const bodyCell: React.CSSProperties = {
	padding: '8px 12px',
	textAlign: 'left',
	fontWeight: 400,
	borderBottom: '1px solid var(--card-border-color, rgba(128,128,128,0.18))',
}

const bodyCellNumeric: React.CSSProperties = {
	...bodyCell,
	textAlign: 'right',
	fontVariantNumeric: 'tabular-nums',
}

/** The whole header cell is the control, so the hit area matches what looks clickable. */
function sortButton(numeric: boolean): React.CSSProperties {
	return {
		appearance: 'none',
		background: 'transparent',
		border: 'none',
		color: 'inherit',
		font: 'inherit',
		fontSize: '0.78em',
		letterSpacing: '0.06em',
		textTransform: 'uppercase',
		opacity: 0.7,
		padding: '8px 12px',
		width: '100%',
		display: 'flex',
		gap: 6,
		alignItems: 'center',
		justifyContent: numeric ? 'flex-end' : 'flex-start',
		cursor: 'pointer',
	}
}

/** Sort indicator. */
const sortMark: React.CSSProperties = { opacity: 0.7, fontSize: '0.9em' }
