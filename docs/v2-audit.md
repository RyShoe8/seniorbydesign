# Senior By Design • V2 engineering and workflow review

Baseline `e88e365` on main. This review covers the public site, website admin, shared sign-in, portal and its handoffs to Smartsheet, file storage and notifications. It combines a route and dependency inventory, review of representative data paths, production builds, automated tests and local browser journeys. The test organization and all project decisions were synthetic. No production changes or third-party deliveries were made.

## Client workflow

```mermaid
flowchart TD
  A[Contact SBD about a community] -->|Staff creates project and grants access| B[Accept invitation and sign in]
  B --> C[Overview • check scope, files and client notes]
  C --> D{Current quote published?}
  D -->|No| E[SBD prepares or confirms a document]
  E --> D
  D -->|Yes| F{Authorized approver?}
  F -->|Member or restricted operator| G[Follow progress • route to authorized admin]
  G --> H
  F -->|Company admin or enabled operator admin| H[Review exact document and revision]
  H --> I{Decision}
  I -->|Ask for changes| J[SBD revises or reopens]
  J --> H
  I -->|Approve| K[Review receipt and remaining scopes]
  K -->|Another scope| D
  K -->|All confirmed| L[Follow deposit instructions outside portal]
  L --> M[Report payment • SBD replies and verifies]
  M --> N[Track orders and estimated installation]
  N --> O{Delivery issue or date request?}
  O -->|Yes| P[Send details • read reply in History]
  P --> N
  O -->|No| Q[Review installation, photos, files and closeout]
```

## Staff workflow

```mermaid
flowchart TD
  A[Website admin • open Client portal with separate grant] --> B{How did the job arrive?}
  B -->|Inquiry| C[Create company, operator and request]
  B -->|Export| D[Preview and confirm import]
  B -->|Smartsheet| E[Check Portal Visible, owner and community • preview sync]
  C --> F[Verify scope, project team, approvers and folder]
  D --> F
  E --> F
  F --> G[Invite client • share presentation and current files]
  G --> H[Confirm and publish quote revision]
  H --> I{Authorized client's decision}
  I -->|Changes| J[Review note • revise or reopen]
  J --> H
  I -->|Approved| K[Check all scopes and progress the official stage]
  K --> L[Request deposit and verify receipt]
  L --> M[Place orders and coordinate deliveries]
  M --> N[Confirm installation date and completion]
  N --> O[Publish agreed photos and files • close project]
  L & M & N -->|Client report| P[Reply in History • accept or return]
  P --> Q[Separately record verified status or date]
  Q -->|Payment verified| M
  Q -->|Delivery or date confirmed| N
  Q -->|Clarification needed| P
```

## Decision boundaries

| Trigger | Who acts next | What counts as completion |
| --- | --- | --- |
| Website inquiry | SBD records scope and grants project access | A marketing inquiry alone does not create a portal project. The admin map is a different collection. |
| Invitation | Recipient verifies the account | Membership and project scope determine visibility. A staff role alone does not grant portal access. |
| Presentation | Client opens Files and discusses feedback | A presentation is not a signed quote. Staff records progress. |
| Published quote | Eligible company admin or explicitly enabled operator admin | A decision binds to the current project version, quote, revision and document. A sheet reference alone cannot establish approval. |
| Change request | SBD revises or returns the same revision | Client reviews again. Every current scope must be checked. |
| Payment or delivery report | SBD replies in People & history | Acceptance acknowledges the report. SBD separately updates the verified status. The portal does not collect funds. |
| Installation request | SBD coordinates and records the date | A requested date is not a booking. Confirm the estimate in Order & payment. |
| Completion | SBD verifies final records and closes | Installed and Closed appear complete. Archiving removes client access, so retain access if handover files are still needed. |

## Findings and changes

| Area | Evidence and change | Remaining risk or next check |
| --- | --- | --- |
| Public routing | The promoted paths and redirected preview had separate implementations. Removed the obsolete route tree and disconnected legacy components after tracing imports. Kept the V2 redirects, builder draft and canonical links. | Use the live paths when editing. Smoke test old bookmarks with query strings and real CMS data. |
| Public reads | Home, portfolio and brochure used serial reads. Parallelized them, sliced galleries for covers and builder previews, reused detail reads across metadata and content, limited related posts in Mongo and removed asynchronous ordering writes from page reads. | Legacy rows without order now get an in-memory rank. Check historical ordering on staging. Older slug migrations still run on first access. |
| Public loading | Deferred noncurrent hero slides, removed the site-wide session request, confined reCAPTCHA to public layouts and replaced the empty brochure's staff link. Updated the PDF viewer for PDF.js 6, including cancellation on swipe or zoom. | Compare real hero render times and slow-network slideshow transitions. Public root CSS is still shared with private layouts. |
| Website admin | Five full CMS lists and all portal projects were downloaded for totals. One staff-only endpoint counts collections and reads only the project fields needed to assign work. Journal editing code loads on editor open. | Journal listing still returns full bodies and can generate preview tokens on read. Move tokens to explicit draft creation and paginate lists after measuring production sizes. |
| Portal data | The overview formerly waited for hydration and multiple API requests. It now gets an authorized projection on the server. Detail screens defer directory data and history until needed. A single data hook manages polling and refresh. Imports, directory, photos, files and sheet tools load on demand. | Detail screens still fetch the visible project collection. Consider project-specific detail queries and version-aware refresh. Include permission, quote-row, and sync-only changes even when project.version stays fixed. |
| Client tasks | A member saw an approval they could not perform. Sheet stages could keep asking after approval, or ask before publication. Grouped delegated work separately, distinguished status from decisions and separated reports from receipts. | The queue gives one primary action per project. Concurrent approval, revision and service issues can still require opening the project. Consider a separate unresolved reports filter. |
| Staff tasks | Open reports were buried in History. Pending work links to History, keeps older unresolved reports reachable, and offers a reply without changing official status. | Measure the pending-report query with the proposed index. Preserve project and organization limits for any future batching. |
| Layout | Decorative content pushed the client queue down on mobile. Desktop detail repeated a summary and a link to the current tab. Shortened the welcome, placed payment first for payment links, enlarged disclosure targets and corrected return labels. | Validate VoiceOver, TalkBack, zoom, keyboard focus and real iOS keyboards. Large trackers still benefit from a saved personal work filter. |

## Smartsheet and notifications

- **Sheet to portal.** The sheet's Status is shown verbatim and known values map to internal stages. Neutral or unknown values may leave the previous mapped stage in place. Review unmapped statuses in the sync panel. Status, mapped payment, visibility, owner, location, assigned staff, internal notes and Client Notes are pull-only. Local edits to a pull-only field do not write back.
- **Eligible updates.** Project phase, scope, install date and other mapped editable values can write back when enabled. Reconciliation uses the last agreed snapshot. Conflicting nonblank changes prefer the sheet and report an issue. Blank writes, formulas and protected columns are excluded. The portal does not create or delete sheet rows.
- **Visibility.** A new project row needs Portal Visible, Community Name and Owner Group. Unchecking a linked row normally archives the project. Removing a row unlinks the project, so check access separately. Extra quote rows can attach for reference without replacing a decision.
- **Cadence.** A webhook triggers a fresh reconciliation. Browser polling checks the portal, not Smartsheet. Vercel schedules file checks every 30 minutes and notification retries every 10 minutes. Those schedules are configuration, not a delivery guarantee.
- **Highest-priority follow-up.** Show last successful sync and any conflict beside staff edits. Label each pull-only field before editing. Present one client-safe next action when an unfamiliar sheet status leaves an older stage in place. Do not infer an approval from Status or expose sheet row details to clients.

## What changed on a slower connection

Local production builds with a small test database. Times are medians in milliseconds from navigation until each element was available. These measure different milestones, so compare each row only against itself.

| Milestone | Phone before → after | Desktop before → after | Browser API calls by milestone |
| --- | ---: | ---: | ---: |
| Homepage hero image decoded enough to report a width | 429 → 409 | 462 → 429 | 0 → 0 |
| Admin counts and portal work strip present | 1,273 → 961 | 1,413 → 1,055 | 7 → 2 |
| Client overview has a queue link with a layout width | 956 → 236 | 999 → 236 | 3 → 0 |

- Compared the base build and the respective optimized routes on the same local Next.js and MongoDB host. Measurements preceded the final brochure, date and quote-search fixes. Used a warmup then five fresh Chromium contexts per layout and build, alternating order, with pre-established sessions. Network simulation used 65 ms latency, 5 Mbps down and 2 Mbps up. No CPU slowdown. External domains were blocked. These milestones do not measure interactivity or production Core Web Vitals. Home differences were small relative to the variation.
- The admin result still includes session retrieval. The portal embeds a scoped summary in private HTML. Polling continues after initial display. In a separate seven-project fixture with ten journal drafts the six dashboard data responses totaled 78,950 decoded bytes before and the summary used 119 bytes after, excluding authentication.
- Next.js estimated first-load JavaScript in kB changed from 226 to 118 for the journal admin, 162 to 150 for portal, 111 to 109 for admin, 125 to 124 for home, 126 to 126 for portfolio and 122 to 123 for the digital brochure. Editor code downloads when needed.
- Traced page, route, shared component and stylesheet imports. Removed 39 redirected preview files and 61 disconnected files. The resulting application has 36 page modules and 53 API handlers. The review sampled code paths across those surfaces. It did not independently exercise every write path or audit production data.

## Walkthrough and test limits

- At 390 × 844 touch and 1440 × 900 desktop, exercised 85 role and route combinations per layout. These included public, account, website staff, portal staff, company admin and member states. Redirects are counted by final response. All 170 visits returned 200 with no document-level horizontal overflow. Internal tables may still scroll. Checked seven core member views at 320 px. The journal editor opened and accepted a local draft on both layouts.
- Created a new project on each layout with test memberships in place. Supplied synthetic file metadata, published a quote, requested a revision as the client, republished, approved, replied to a deposit report, separately recorded the deposit, placed orders, requested an installation date and closed the project. Invitation, reset, transfers, scope, access revocation, import and rollback were covered separately by integration tests.
- The signed-in member overview returned private, no-store HTML. The same member received 403 for the website dashboard API. Checked for internal data keys in the serialized response. Project access still requires server authorization for every write.
- Automated tests use a disposable MongoDB replica and simulated Smartsheet traffic. No live SharePoint, Blob, Brevo, Smartsheet, Maps, public form delivery or reCAPTCHA validation was attempted. The browser runs used Chromium emulation with fallback fonts. Repeat on actual devices, provider test accounts and production-sized fixtures before rollout.
- A successful sheet check with no changes can leave the project snapshot timestamp untouched. A previous push error can also survive a later successful push. Use the run result and per-row outcome for future freshness messaging. A timestamp alone would mislead staff.

## How to review the implementation

Start with `app/actions.ts`, `app/api/admin/dashboard/route.ts`, `lib/portal/project-view.ts`, `lib/portal/requests.ts`, `components/portal/usePortalData.ts` and `app/api/portal/workflow/route.ts`. The mapping and notification contracts are in `lib/smartsheet/{mapping,sync}.ts`, `lib/portal/{notifications,client-updates}.ts` and `vercel.json`. See [deployment checks](../V2_DEPLOYMENT.md) before release.

## Repeatable acceptance checklist

Use isolated test accounts, one of each role in the table. Repeat each row at phone and desktop sizes. Start signed out, and keep the staff and client identities in separate browser profiles.

| Actor | Path and decision | Check |
| --- | --- | --- |
| Public visitor | Open the home page, gallery, service, team member, story, contact form and both brochures | Follow a legacy V2 link. Confirm the canonical destination. Check that a missing digital brochure offers portfolio access. The PDF should advance one page per swipe and two per desktop spread. |
| Website team without portal access | Open the admin dashboard and journal | Confirm content totals, no portal totals and no access to project details. Open the rich text editor and enter an unsaved draft. |
| SBD staff with portal access | Choose the portal from admin, then create a project or preview an import | Verify organization names, client visibility, approval rights and file source. An operator needs explicit approval rights. Check that an unrelated company cannot see this project. |
| Member | Open the overview, approvals and the same project's quote | A member can read visible files. A quote requiring an admin belongs in delegated work. No approval or reporting control should be available. |
| Company admin | Open a published quote from the overview. Request a change and include a note. | Confirm staff see a revision task. Publish a new revision as staff. Verify the client sees the new file and previous actions cannot approve the new version. |
| Company admin and staff | Approve, open the deposit instructions, report a reference and reply from History | Confirm payment is unchanged by the reply. Record the deposit separately. For a linked project, reconcile with the source sheet before advancing. |
| SBD and client | Enter a purchase order stage and an estimate. Request another date, reply, confirm the date and close. | Both sides should see the agreed estimate and final state. Confirm handover files remain accessible until archived. |
| Sync operator | On a staging sheet preview an eligible row, a hidden row, an unknown status and a simultaneous phase edit | Check row outcomes and write settings. Review any conflict. Confirm internal notes and quoted amounts stay off the client page. |

### Review priorities after staging

1. **Keep concurrent work visible.** Give staff an unresolved-report count and a direct link even when a quote change has higher priority. On phones, put the count next to the main action. On desktop, offer a filter across organizations. Measure time to first reply and unresolved age.
2. **Explain sync at the point of editing.** Show the field owner inline on phones where hover help is unavailable. Show the latest completed run and row outcome beside desktop editing controls. Measure how often a sheet refresh reverts a staff edit.
3. **Scale the working set.** Measure list sizes and database timing before slicing the project set. Preserve scoped navigation, access revocation and reminders for earlier reports. Track the 75th percentile of initial load, navigation and save-to-visible time separately for staff and clients.
