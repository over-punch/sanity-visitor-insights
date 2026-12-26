# @overpunch/sanity-visitor-insights

**Analytics** inside Sanity Studio, for Darden, TDF and MCKL. The Studio tool is titled
"Analytics"; its URL segment stays `visitor-insights` so existing links keep working.

This is not a sales tool and does not duplicate the sales portal. It reports what visitors do —
where they come from, how far they get, which typefaces they engage with — and reconciles Google
Analytics (GA4) against Vercel so you can see how much of that behaviour you are actually
measuring. Orders are read for counts, revenue (net of tax and refunds where configured) and the
licence tiers bought; no customer field is ever projected.

---

## What it reports

| Tab | Question it answers |
|---|---|
| **Overview** | How is the business doing, and can I trust these figures? (Includes the folded "Can I trust these figures" section: source coverage and the configuration checks.) |
| **Acquisition** | Where do visitors come from, and how many are design-industry referrals? Opens with **Campaigns**: each tagged link, with untagged visits from the same place beneath it. |
| **Journey** | How far do visitors get, and where do they stop? |
| **Typeface interest** | Which families get viewed, tested and bought, and at which licence tier? |

Each tab offers a week, month (the default), quarter or year range, a custom window, and a choice of
what the changes are measured against — the preceding window, or the same window a year earlier. Type sales are
seasonal, so a quiet August against a quiet July often says less than August against last August.
Both cost the same: one comparison window either way.

Four figures are derived from the ones above rather than measured separately:

| Figure | How it is arrived at |
|---|---|
| **Average order value** | Revenue over the orders that *carry an amount*, not over every counted order. Marked partial, naming both counts, whenever those differ. |
| **Visitors per order** | Vercel visitors over orders. Vercel because it is server-side and complete; GA4 sessions would flatter the ratio by roughly the shortfall. |
| **Orders after a send** | What the order book records in the three days following each email, ending early if another send lands first, so no order is counted twice. |
| **Revenue per 1,000 sent** | The same window's revenue scaled to a thousand addresses — per send it is fractions of a cent and every campaign renders as the same zero. |

The last two are **what happened next, not what the send caused**. They are built from send times and
order times, both of which are exact, rather than from GA4's campaign attribution, which at a
foundry's volumes is withheld for being too thin to divide revenue by.

---

## Design decisions worth knowing

These are deliberate and load-bearing. Changing them changes whether the numbers are honest.

**Pageviews are compared to pageviews.** An earlier design subtracted Vercel pageviews from GA4
sessions and attributed the difference to consent, ad-blockers and bots. Sessions and pageviews are
different units, so that difference is dominated by the unit mismatch rather than by anything
missing — and GA4 exposes no signal separating those three causes anyway. The panel now compares
like with like and labels the remainder unexplained.

**Referral spam is left out, and can be put back.** Acquisition flags a traffic source as probable
spam when its host is on a short list of known spam referrers, when a referral names itself as the
campaign with almost every visit engaged, or when a hundred-plus referral visits are all engaged.
Search engines, direct visits, the large social and mail platforms and the design-industry referrers
are never flagged. Flagged sources are left out of the table, the sessions total and its change, and
listed under "Probably spam", where staff can count one again (remembered per browser). The rule
lives in `core/spam.ts`.

**Consent is measured, not inferred.** A `consent_granted` event turns the single largest cause of
the GA4/Vercel gap into a real number. Until a site instruments it, the panel says so instead of
guessing.

**Outages are recorded, not just start dates.** An event can exist in the code and still stop
reaching GA4 — Darden's ecommerce events did exactly that for nine months after a script-loading
change. Every one of those days returns an honest zero from the API, and a yearly funnel would
render it as a collapse in trade rather than a gap in measurement. `eventCutovers` therefore accepts
`{ from, outages: [{ start, until, reason }] }`, and a range inside an outage reports as unavailable
rather than as zero.

**A missing metric is never zero.** Every figure is a `MetricValue` tagged union, so an
uninstrumented event cannot silently coerce to `0` and be charted as a real trough. Unavailable
figures render as an em dash with a stated reason.

**The journey is a funnel, not a path.** GA4's Data API has no path-exploration endpoint, and
`runFunnelReport` returns step-conversion marginals rather than observed sequences. Drawing a flow
diagram from that would assert co-occurrence nobody measured. Steps are reported as independent
totals and the response is flagged approximate.

**Auth is the Studio's own session token.** The Studio forwards its Sanity token and the route
verifies it against Sanity. A shared secret would be extractable from the public Studio bundle,
moving the bar from "know the URL" to "open devtools", and would give no identity to audit.

**Small charts, drawn by hand.** Bars and tables are plain markup; the one cross-source timeline uses
d3's scale and path helpers (bundled into this package, no d3 for consumers to install) and no
charting library. Every chart has a data table beside it, so the accessible representation and the
visual one cannot drift apart.

**No customer data leaves Sanity.** Order queries project only the date, status, total, tax,
refund, currency, licence tiers and a dereferenced typeface title — never a name, email, address or
company. The config validator refuses field names that look like customer data. Do not join GA4
purchases to orders by order number unless you have decided to (`ga4.joinPurchasesToOrders`); the
diagnostics recommend an opaque `transaction_id` otherwise. Landing-page paths keep only `utm_*`
parameters, so reset tokens and cart ids in query strings never reach the Studio or the CSV export.

---

## Configuration checks

The panels are only as trustworthy as the property behind them, and the ways a GA4 property
quietly produces wrong numbers are not visible from the numbers themselves. The configuration
checks (Overview → "Can I trust these figures") measure them:

- **GA4 reachable** — distinguishes a bad service-account key from missing Viewer access.
- **Timezone matches config** — a mismatch shifts day and week boundaries, so GA4, Vercel and
  Sanity stop agreeing which period an event belongs to.
- **Retention covers a year** — probes a window beyond the 2-month default rather than asking you
  to read the Admin screen. This is the check most likely to explain an empty year range.
- **Configured events fire** — catches a cutover map claiming an event is live when GA4 has never
  seen it, which otherwise produces figures that look real but are not.
- **Purchases carry `transaction_id`** — recommends an opaque id by default; it only asks for the
  order number when the site has opted in with `ga4.joinPurchasesToOrders`.
- **GA4 purchases match orders** — a large divergence usually means `purchase` fires on a page some
  buyers never reach, fires twice, or is being blocked.

They still say something useful with nothing configured, so they are worth opening the moment
credentials land. Available in the Studio, or headless:

```ts
import { runDiagnostics } from '@overpunch/sanity-visitor-insights/server'

const report = await runDiagnostics({ config, ga4, vercel, sanity })
console.log(report.verdict, report.checks)
```

---

## Testing without credentials

Test doubles ship from a separate subpath, so a consuming site can exercise these reports before
it has anything to point at:

```ts
import { runDiagnostics } from '@overpunch/sanity-visitor-insights/server'
import { createFakeGa4Client, createFakeSanityClient, makeGa4Total, makeOrders } from '@overpunch/sanity-visitor-insights/testing'

const ga4 = createFakeGa4Client({ single: () => makeGa4Total(800), batch: (requests) => requests.map(() => makeGa4Total(0)) })
const sanity = createFakeSanityClient(() => makeOrders(['2026-08-21']))
const report = await runDiagnostics({ config, ga4, vercel: null, sanity })
```

The fakes record what they were asked, so a test can assert on the GROQ that ran — which is how
this package proves no customer field is ever projected.

---

## Installing

```bash
npm install @overpunch/sanity-visitor-insights
```

**Upgrade order: the website first, then the Studio.** The site's API route and the Studio plugin
are two installs of this package that deploy separately. Update the package on the website and
deploy it, then update and deploy the Studio. A Studio that is newer than the website still works:
figures the older route does not send show as "Appears after the website is next updated", and each
tab says once that the website is on an older version. Redeploying the website without updating its
package changes nothing.

### 1. Studio

```ts
// sanity.config.ts
import { visitorInsights } from '@overpunch/sanity-visitor-insights'

export default defineConfig({
  plugins: [
    visitorInsights({
      apiBaseUrl: 'https://www.dardenstudio.com',
      siteLabel: 'Darden Studio',
      roles: ['administrator'],
    }),
  ],
})
```

All three Studios are deployed on `*.sanity.studio`, a different origin from the site, so
`apiBaseUrl` is always the site's full URL. Use the **exact host that answers** — `www.` included
where the apex redirects — because a redirect breaks the cross-origin preflight and the tool shows
nothing. It must be `https` (localhost is allowed in development); the tool refuses to send the
Studio session anywhere else.

| Option | Default | What |
|---|---|---|
| `apiBaseUrl` | — | The site's URL, as above. |
| `siteLabel` | — | The site's name, for accessible naming. |
| `title` | `Analytics` | Nav entry and heading. |
| `name` | `visitor-insights` | The tool's URL segment. |
| `apiPath` | `/api/visitor-insights` | Where the site mounts the route. |
| `locale` | `en-GB` | Locale for every number, money value and date. |
| `roles` | everyone | Hides the nav entry from other roles. The route decides access (below). |

Since 0.82.0 the tool's view (panels, charts and the bundled d3) loads the first time someone opens
Analytics, not with the Studio. `sanity build` puts it in its own chunk; the plugin itself adds a
few kilobytes to the main bundle. The first open shows a spinner while that chunk arrives.

### 2. Site API route

```js
// pages/api/visitor-insights/[report].js
import { createVisitorInsightsHandler } from '@overpunch/sanity-visitor-insights/server'
import { client } from '../../../lib/sanityClient'

export default createVisitorInsightsHandler({
  sanityClient: client,
  config: {
    siteId: 'darden',
    label: 'Darden Studio',
    ga4: { propertyId: '123456789', timezone: 'America/New_York' },
    vercel: { projectId: 'prj_...' },
    orders: { documentType: 'order', typefacesField: 'typefaces' },
    eventCutovers: {
      page_view: 'preexisting',
      view_item: 'preexisting',
      add_to_cart: 'preexisting',
      begin_checkout: 'preexisting',
      purchase: 'preexisting',
      consent_granted: null,
      tester_engaged: null,
    },
    // Enforced server-side, unlike the plugin option of the same name. Set both, to the same list.
    // Omitted, a route that reads orders admits administrators only and warns at startup.
    roles: ['administrator'],
    // The Studio's origin. Non-https origins are dropped in production.
    allowedStudioOrigins: ['https://darden.sanity.studio'],
  },
})
```

The Studio calls `{apiBaseUrl}{apiPath}/{report}`, so the file above must sit at the path matching
`apiPath`. Robot (API) tokens are refused; only a signed-in Studio user can read the reports.
Responses carry `Cache-Control: private, no-store`.

#### Other routes that need a Studio session

`applyCors` and `requireStudioUser` are exported from `@overpunch/sanity-visitor-insights/studio-auth`
for routes that are not analytics (deploy-unblock, specimens). `/server` still re-exports them.

#### Campaigns and where they ran

The Campaigns section lists every `utm_campaign` in the range. Beneath each one it suggests
untagged visits from the places that campaign usually comes from: people who saw the same thing
and arrived without the link. Suggestions are hatched, labelled, and never added to the campaign's
own figures. It also checks each campaign's landing page and flags one that answers 404.

The package knows common type-industry tags (`fiu` and `fontsinuse` → fontsinuse.com, `typewolf`,
`ilt`, `adobe-max`, the main social networks). A tag is matched exactly or as a prefix, so
`adobe-max-2026` finds `adobe-max`. A `utm_source` that is already a hostname is used as is. For
your own tags, name where they ran:

```js
campaignSources: {
  'banner-2': ['typeroom.eu'],
  joyce: ['joyce.example.com'],
},
```

Hosts are bare hostnames and cover their subdomains. Entries add to the shipped list.

`propertyId` is the **numeric** GA4 property id from GA4 Admin, not the `G-XXXXXXX` measurement id.
The config is validated at construction and will throw on deploy rather than silently returning
empty charts — pasting a measurement id here is caught by name.

### 3. Environment variables

| Variable | Where | What |
|---|---|---|
| `VISITOR_INSIGHTS_ENABLED` | Site (server) | **Required.** Any truthy value switches the route on |
| `VISITOR_INSIGHTS_GA4_SERVICE_ACCOUNT` | Site (server) | Service-account JSON, raw or base64 |
| `VISITOR_INSIGHTS_VERCEL_TOKEN` | Site (server) | Vercel API token with project read access |
| `MAILCHIMP_API_KEY` | Site (server) | Only with `mailchimp: { enabled: true }`; the site's existing key |
| `MAILCHIMP_MAILING_LIST_ID` | Site (server) | The audience to report on |
| `SANITY_STUDIO_PROJECT_ID` | Site (server) | Used to verify Studio sessions; or pass `sanityProjectId` |

The service account needs **Viewer** on each GA4 property. Nothing here is `NEXT_PUBLIC_`; none of
it reaches the browser. Different names can be given per variable with the handler's `env` option,
e.g. `env: { vercelToken: 'MY_VERCEL_TOKEN' }`.

#### Scoping to your own hostnames

`ga4.hostnames` restricts every GA4 report to the hosts you name. A GA4 property is not necessarily
one website — Darden's also receives `impactsport.ca`, an unrelated business, which was inside the
headline session count, both percentages computed from it, and the funnel's entry rung. Omit the
field to accept every hostname, which is the old behaviour.

```js
ga4: {
  propertyId: '123456789',
  timezone: 'America/Los_Angeles',
  hostnames: ['www.dardenstudio.com', 'dardenstudio.com'],
}
```

#### Orders: status and revenue

`orders.countedStatuses` names the statuses that count as a real sale; everything else is excluded
and reported separately. Leave it unset and test, failed, pending and refunded orders all count as
sales — at seven orders a quarter, one test order is a 14% error. The status breakdown is always
reported so you can see what vocabulary your own orders use before configuring this.

`orders.totalField` turns on revenue. Without it a $30 web licence and a $400 multi-seat desktop
licence are the same integer, so nothing can be ranked by what it is worth. An order total is not a
customer field; the PII projection allow-list is unchanged.

```js
orders: {
  documentType: 'order',
  typefacesField: 'typefaces',
  statusField: 'orderStatus.status',   // a path is fine; read the status vocabulary first
  countedStatuses: ['complete', 'paid'],
  totalField: 'total',
  taxField: 'tax',                     // optional: subtracted from the total
  refundedField: 'amountRefunded',     // optional: subtracted, so partial refunds count
  currency: 'USD',
  currencyField: 'currency',           // optional: orders in another currency are left out and counted
}
```

If every order reads "(no status)", `statusField` is pointing at the wrong field and the tool says
so. Other order options:

| Option | Default | What |
|---|---|---|
| `typefaceRefPath` | `typeface` | The reference inside each order line. Set `null` when the lines are themselves references. |
| `totalInMinorUnits` | `false` | Set when totals are stored in cents. Getting this wrong makes revenue 100× off, so check one order by hand. |
| `excludeFilter` | none | A GROQ condition for orders to leave out entirely (e.g. staff test orders). |
| `licenceFields` | none | Tier objects on each line, e.g. `{ licenseDesktop: 'Desktop' }`, for the licence ladder. |
| `licenceTierShape` | Darden's | Sub-field names inside each tier object, if not `{ value, label, yearsValue, yearsLabel }`. |

#### Purchases sent from the server

`ga4.serverSentEvents` (default `['purchase']`) names events sent by Measurement Protocol, which
GA4 records with hostname "(not set)"; they are kept despite `ga4.hostnames`. Until a site's
server-sent purchase carries the browser's client id, GA4 cannot join it to the visit and the
Journey funnel's last step reads low. Once it does, set `ga4.purchaseJoinsSession` to the date that
change went live (`'2026-12-22'`): the note stays for windows that start earlier, which still hold
purchases that cannot join. `true` drops the note for every window.

#### Conversions that are not a sale

`eventNames.enquiry`, `.subscribe` and `.assetDownload` surface outcomes the funnel used to score as
drop-offs. A custom commission is worth many multiples of a licence, and the funnel ended at
`purchase` — so the visitor who read three typeface pages and emailed was counted as a leak.

```js
eventNames: {
  enquiry: ['enquiry_submit'],
  subscribe: ['subscribe'],
}
```

#### Site notes (`caveats`)

`caveats` are notes staff read under the figures, so write them in plain words: no event names, tag
names or HTTP codes (keep those in a code comment beside the note). The handler warns at start-up
when one reads as a developer note. A string shows on every tab; `{ text, reports }` shows only on
the tabs whose figures it qualifies. Site notes always come after the tab's own explanations.

```js
caveats: [
  { text: 'Mailing-list sign-ups on this tab are counted about twice.', reports: ['journey'] },
],
```

The object form needs 0.81.0 on both the website and the Studio.

#### The master switch

`VISITOR_INSIGHTS_ENABLED` is an explicit opt-in. Unset, the route answers `503` with
`disabled: true` and does no Sanity or GA4 work, and the Studio tool shows a neutral "Switched off"
card rather than an error. Set it to anything that is not `false`, `0`, `off`, `no`, `disabled` or
empty — a word, a code, `true`, whatever the site's operator prefers.

This is deliberately the opposite default to `SALES_PORTAL_ENABLED`, which is on unless the value
is literally `"false"`. Mounting this route wires up analytics credentials, so it should not begin
answering on a site where nobody chose to switch it on.

---

## Before it will show anything useful

- **Set GA4 data retention to 14 months** on every property (Admin → Data Settings → Data
  Retention). The default may be 2 months, which makes the year range return nothing for most of
  its span. It does not backfill, so every day at the default is data lost permanently.
- **Register custom dimensions before deploying the events that populate them.** A dimension only
  reports from its registration date forward.
- **Instrument `consent_granted` and `tester_engaged`.** Without them the measurement-health
  residual stays unexplained and the journey funnel has a hole where the tester belongs.
- **`tester_engaged` must require a change from the tester's default state** — custom text, or a
  weight/size change. Firing on tester open counts every page load as a test and makes the
  viewed-to-tested ratio meaningless.

---

## Development

```bash
npm install
npx tsc --noEmit
npm test          # pure logic, rendered panels, and the client/server boundary guard
npm run build
```

CI runs all three, plus a check that the tarball ships only `dist`, on every push.

The boundary test walks the real import graph from each entry point and fails if anything reachable
from the Studio entry touches `src/server/`, `node:crypto` or `process.env`. That check exists
because the failure it prevents — a credential-reading module shipped in a public Studio bundle —
is invisible to type checking and to review.

`src/lazyTool.test.tsx` guards the lazy load: nothing the plugin definition (`src/plugin.ts`)
imports up front may reach the view, the panels or the charts. The ESM build splits so the view
stays a separate module; `plugin` is a build entry only for that reason, not an export subpath.

---

## Architecture

```
src/
  types.ts          MetricValue, ranges, report envelope (with contractVersion)
  reportData.ts     Result shapes shared by server and panels, importing neither
  core/             Pure logic: cutovers, ranges, config validation, derived metrics
  server/           Node only — GA4, Vercel, Sanity, cache, handler factory
  server/studioAuth Studio-session verification and CORS, also at /studio-auth
  studio/           Browser only — the tool, panels and figure renderers
```

The envelope carries `contractVersion` (absent before 0.81.0). The Studio compares it with its own
and says, in one plain sentence per tab, when the website is on an older version or the Studio is,
because the two deploy separately. A tab only ever draws the answer to its own report.

`core/` and `reportData.ts` are shared. Nothing in `studio/` may import from `server/`, which is
what the split export subpaths and the boundary test enforce together.
