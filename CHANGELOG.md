# Changelog

## 0.81.0 — unreleased (publish on hold)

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

### Upgrading

- Bump every consumer to `^0.81.0` (0.x carets do not cross minors).
- Set `roles` on the route explicitly if anyone other than administrators should read it.
- Use the exact `www.` host in `apiBaseUrl`.
