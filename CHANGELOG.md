# Changelog

## 0.83.0 — 2026-12-26

### Studio

- The Acquisition tab opens with **Campaigns**: every tagged campaign in the range, with its visits,
  checkouts and purchases, a daily sparkline and its landing page. Beneath each one, untagged
  visits from the places that campaign usually comes from are listed as suggestions. Suggestions
  are hatched, labelled "Suggested" and never added to the campaign's own figures.
- A campaign whose landing page answers 404 or 410 is flagged "Page missing".
- A Studio talking to an older route shows no Campaigns section, rather than an empty one.

### Server

- The acquisition report returns `campaigns`. Its queries run alongside the others: sessions, the
  daily series and landing pages in one batch, checkouts and purchases in a separate request so a
  rejected metric costs only those two columns. A failure there leaves the rest of the tab intact.
- New config `campaignSources: { tag: [hosts] }` names where a site's own campaign tags ran. The
  package ships hints for common type-industry tags (`fiu` → fontsinuse.com and others). Hosts
  given as URLs are reported by the configuration checks.
- Each campaign's landing page is checked with a HEAD request to the site's first configured
  hostname, at most ten per report, four seconds each.

## 0.82.0 — 2026-12-23

### Studio

- The tool's view now loads the first time someone opens Analytics, rather than with the Studio.
  The panels, charts and bundled d3 sit in their own chunk; a Studio that imports only
  `visitorInsights` adds about 4 kB to its main bundle instead of about 300 kB (measured with a
  Vite build, unminified). The first open shows a spinner while the chunk loads.
- The plugin's options, the tool it registers and every export are unchanged. The registered
  component is now `LazyVisitorInsightsTool`, which renders `VisitorInsightsTool`.

### Server

- `ga4.purchaseJoinsSession` also takes an ISO date, the day the site started sending the
  visitor's GA client id with its server-sent purchase. The Journey tab's "Purchased step reads
  low" note is kept for any window starting before that day and dropped from that day on.
  `true` still drops it for every window; a date that does not parse keeps it.

### Packaging

- The Studio ESM build (`index.mjs`) is code-split into chunks. The CommonJS build and the
  `/server`, `/studio-auth` and `/testing` entries are built exactly as before, unsplit.
- `src/lazyTool.test.tsx` fails if the plugin definition statically imports the view.

## 0.81.0 — 2026-12-21

From the December 2026 deep review. Issue numbers refer to over-punch/sanity-visitor-insights.

### Figures that were wrong

- "Bought" and per-family revenue read the order line's typeface reference (`typefaceRefPath`,
  default `typeface`) instead of dereferencing the line object, so they are no longer empty (#1).
- Purchases sent from the server (Measurement Protocol, hostname "(not set)") are kept by the
  hostname filter (`ga4.serverSentEvents`); the Journey says when they cannot join a visit (#2).
- Revenue can be net of tax and refunds (`taxField`, `refundedField`); orders in another currency
  are left out and counted (`currencyField`). The orders capture estimate uses only settled,
  fully recorded days (#9).
- The tool warns when every order reads "(no status)" (#8). Orders without a total are counted
  correctly (#24).
- Impossible custom dates such as 2026-02-30 are refused; GA4 privacy thresholding is reported (#24).

### Access and privacy

- Landing-page paths keep only `utm_*` parameters; links are built against the site's origin (#5).
- A route that reads orders admits administrators only when `roles` is unset, and warns. Robot
  tokens are refused. Session checks have a timeout and a short cache (#15).
- `apiBaseUrl` must be https; responses are `Cache-Control: private, no-store`; the switched-off
  answer no longer names environment variables; non-https Studio origins are dropped in
  production (#22).
- Diagnostics recommend an opaque `transaction_id` unless `ga4.joinPurchasesToOrders` is set (#16).

### Studio

- Default title "Analytics" everywhere; heading follows `title` (#4). New `apiPath` and `locale`
  options (#21, #23).
- Failures say what happened: switched off, not set up, or could not load, with a retry only when
  retrying can help; 401/403/409 messages reach the reader (#3). Unused sources are a quiet line,
  not an "Incomplete data" banner (#6).
- Plain language: event names in staff words, a "What these words mean" list per tab, clearer
  Journey and verdict wording (#7).
- Dataviz: stable segment colours, money deltas with currency and an order-count floor, honest
  scales on the coverage row and estimate plot, dated footers, no "best week" for an empty week (#10).
- Accessibility: real headings, an operable timeline, exclude buttons with a proper target and
  focus, funnel and fold semantics (#18, #25).
- Reports are cached for a minute, deduplicated in flight, and keep their figures when a refresh
  fails (#17, #27).

### Server and packaging

- Independent sources run in parallel; the Google token exchange is shared and has a timeout (#11).
- `applyCors` and `requireStudioUser` live in a neutral module, exported from `/studio-auth` and
  still from `/server` (#14). Internal `/server` exports are deprecated (#21). Env var names can be
  overridden with the handler's `env` option (#21).
- The envelope carries `contractVersion` (#20). Derived metrics moved to `core/metrics.ts`;
  `Figure.tsx` and `CrossSourceTimeline.tsx` were split, with every export kept (#20).
- `@overpunch/sanity-ui-compat` floor is `^0.1.5`. `sanity`, `react` and `@sanity/ui` are optional
  peers for `/server` consumers. The tarball ships `dist` only. d3 is bundled, so the CommonJS
  build no longer requires ESM-only packages; `.d.mts` types are wired; `sideEffects: false`;
  `engines` set. CI runs tsc, vitest and the build (#13, #17, #26).
- Tests: handler error paths, Google key parsing, GROQ run against a real evaluator, and rendered
  assertions in place of source-text greps (#17, #28).

### UX review (December 2026)

- A Studio newer than its website no longer crashes on Typeface interest: a tab never draws another
  tab's answer, a missing figure reads "Appears after the website is next updated", one banner says
  the website is older, and a crashed tab says so in plain words and recovers on a tab change (#29).
- Referral spam is left out of sessions, totals and the headline, listed under "Probably spam", and
  can be counted again per browser (#30).
- Journey's Purchased step says purchases are recorded after payment and shows the order count
  beside it, with no drop-off drawn (#31).
- Revenue is compared only when both windows record amounts on a similar share of orders (#32).
- Each tab's own notes come before site notes; a caveat can be `{ text, reports }`; the handler warns
  about developer-worded caveats (#33).
- Section headings no longer overlap their subtitles (#34). The coverage axis stops at 120% and
  marks days above it (#35). The revenue badge reads "Some orders only" (#36). "of US$700 in
  orders after" replaces "from US$700" (#37). Missing figures say why, visibly (#38).
- Staff text says Google Analytics and the website's own count, readable dates and Google
  placeholder values, with setup checks under "Details for your web developer" (#39). Fold buttons
  keep the title's capitals (#40).
- The first-visit guide takes focus only when asked for and returns it on Dismiss; table controls
  have visible borders (#41).
- A deep-link hash change switches tabs; mailing-list growth shows on preset ranges and reads the
  correct month; the empty revenue split column is hidden; counts, "Copied" and the timeline
  readout are announced (#42).

### Upgrading

- Bump every consumer to `^0.81.0` (0.x carets do not cross minors).
- Upgrade the website before the Studio. A Studio on 0.81 with a website still on 0.79 works, but
  shows a banner and leaves a few figures blank until the website is updated.
- Set `roles` on the route explicitly if anyone other than administrators should read it.
- Use the exact `www.` host in `apiBaseUrl`.
