/**
 * tsup build config — entries that must never merge, and one ESM build that splits.
 *
 * `index` is the Studio plugin and runs in the browser. `server` is the API-route handler factory
 * and runs in Node, holding the GA4 service account and Vercel token. `studioAuth` is the neutral
 * Studio-session guard other site routes use. Keeping them as separate entries with separate
 * export subpaths is what guarantees a credential-bearing dependency can never be pulled into a
 * Studio bundle by a bundler that fails to tree-shake node-only code.
 *
 * The package is ESM only. The Studio build (`index.js`) is built with code splitting, so the tool
 * view, which the plugin loads with `import()`, stays a separate module the Studio's bundler can put
 * in its own chunk and fetch on first open. It is built on its own so its shared chunks can only
 * ever contain Studio code: `server`, `studioAuth` and `testing` are built exactly as before, unsplit.
 *
 * Builds in an array run concurrently, so none of them cleans: the `build` script empties `dist`
 * first. Declarations come from one dts-only build over every entry, as before, so the shared
 * declaration chunks are unchanged.
 *
 * d3 is bundled rather than declared as a dependency, so only the three scale/shape helpers the
 * timeline uses are pulled in.
 */
import { defineConfig, type Options } from 'tsup'

/** Settings every build shares. */
const shared: Options = {
	// Peer/host-provided packages. Node builtins used by the server entry stay external by default.
	external: ['sanity', 'react', 'react/jsx-runtime', '@sanity/ui', '@sanity/icons', '@overpunch/sanity-ui-compat'],
	noExternal: [/^d3-/, 'internmap'],
	clean: false,
	// Source maps carry the sources themselves, so the tarball can ship dist only.
	sourcemap: true,
}

export default defineConfig([
	// Studio plugin: split, so the lazily imported tool view is its own module. `plugin` is an
	// entry only to keep what the plugin definition needs out of the chunk the view lives in; it is
	// not an export subpath.
	{
		...shared,
		entry: { index: 'src/index.ts', plugin: 'src/plugin.ts' },
		format: ['esm'],
		dts: false,
		splitting: true,
	},
	// The server-side entries: unsplit, as before.
	{
		...shared,
		entry: ['src/server.ts', 'src/studioAuth.ts', 'src/testing.ts'],
		format: ['esm'],
		dts: false,
		splitting: false,
	},
	// Declarations for every entry, from one build as before.
	{
		...shared,
		entry: ['src/index.ts', 'src/server.ts', 'src/studioAuth.ts', 'src/testing.ts'],
		format: ['esm'],
		dts: { only: true },
		splitting: false,
	},
])
