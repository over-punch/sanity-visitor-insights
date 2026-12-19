/**
 * tsup build config — entries that must never merge.
 *
 * `index` is the Studio plugin and runs in the browser. `server` is the API-route handler factory
 * and runs in Node, holding the GA4 service account and Vercel token. `studioAuth` is the neutral
 * Studio-session guard other site routes use. Keeping them as separate entries with separate
 * export subpaths is what guarantees a credential-bearing dependency can never be pulled into a
 * Studio bundle by a bundler that fails to tree-shake node-only code.
 *
 * d3 is bundled rather than required: its packages are ESM-only, so the CommonJS build's
 * `require('d3-array')` threw in Jest and in any CommonJS consumer. Only the three scale/shape
 * helpers the timeline uses are pulled in.
 */
import { defineConfig } from 'tsup'

export default defineConfig({
	entry: ['src/index.ts', 'src/server.ts', 'src/studioAuth.ts', 'src/testing.ts'],
	format: ['cjs', 'esm'],
	dts: true,
	// Peer/host-provided packages. Node builtins used by the server entry stay external by default.
	external: ['sanity', 'react', 'react/jsx-runtime', '@sanity/ui', '@sanity/icons', '@overpunch/sanity-ui-compat'],
	noExternal: [/^d3-/, 'internmap'],
	clean: true,
	// Source maps carry the sources themselves, so the tarball can ship dist only.
	sourcemap: true,
	splitting: false,
})
