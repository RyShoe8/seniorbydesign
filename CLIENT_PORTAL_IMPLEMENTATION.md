# Client portal implementation and verification

This implementation is new code; the supplied patch was not applied. The original SBD JSON is accepted through `/admin/portal` → JSON imports. Client entry is `/portal`; shared account entry is `/account/login`. Account invitations and resets use `/account/accept` with a token in the URL fragment, removed from browser history on load.

## Environment and deployment

Use a separate preview database/cluster and controlled inboxes. The current database helper uses the database name `seniorbydesign`, so isolate preview through a separate MongoDB URI/cluster, not an unimplemented database-name variable. Transactions require a replica set or MongoDB Atlas; standalone MongoDB is unsupported and must not be used for commits or account acceptance.

## Smartsheet sync

Staff manage it at `/portal/smartsheet`, which shows the column mapping, a preview that changes nothing, and any rows needing attention.

Settings:

- `SMARTSHEET_ACCESS_TOKEN`: connects the sheet. Without it, the sync is off and the portal works normally.
- `SMARTSHEET_WRITES_ENABLED=true`: the starting position of the "Portal edits to sheet" switch on the Smartsheet sync page. Once an administrator uses the switch, the switch decides and this setting is ignored. While it is off, changes only flow from the sheet into the portal.
- `SMARTSHEET_SHEET_ID` (optional): the numeric sheet id. By default the sheet is found from its link.

How it behaves:

- A row joins the portal when `Portal Visible` is ticked on the "Active Projects" sheet: its fields are ingested and the project is created or linked. Section headings and totals rows have no Owner Group, so they never join. Several jobs can share a community, so an existing project is linked only on a single exact name-and-owner match.
- The cell stays ticked. Unticking it later hides the project from everyone in the portal, staff included, without deleting it: `showsInPortal` in `lib/portal/policy.ts`. Projects with no row of their own and no ticked quote row are hidden the same way while Smartsheet is connected. Only the Smartsheet page still names them. Ticking it again brings it back.
- After that, changes reach the other side field by field. Live updates need "Turn on live updates" on the Smartsheet page.
- An Owner Group new to the portal gets a company and an operator of the same name, with the code prefix removed.
- A ticked row whose `Quote No` is already on a portal project attaches to that project under "Quote details" instead of becoming a new project. These rows are read-only: they change nothing on the project and nothing on the sheet. Clients see only the row's name, phase and install date. The rows are rebuilt on every sync, so unticking or removing one drops it.
- New portal projects are not added to the sheet. It is organized into sections, and only people should decide where a row goes.

| Portal field | Smartsheet column | Direction |
| --- | --- | --- |
| Project name | Community Name | Both ways |
| Portal summary | Portal Summary | Both ways |
| Project phase | Project Phase | Both ways |
| Install date | SBD install week | Both ways |
| Contract signed | FFE Contract Executed | From sheet |
| Bill of lading final (staff only) | BOL Complete Date | From sheet |
| Approved budget (staff only) | Approved Budget | Both ways |
| Quote number | Quote No | Both ways |
| Client contact | Client Contact | Both ways |
| Stage shown to staff and clients (word for word), payment | Status | From sheet |
| Company and operator | Owner Group | From sheet |
| Location | City, State | From sheet |
| Address | Address | From sheet |
| Project type | Project Type | From sheet |
| SBD owner | Assigned to | From sheet |
| Date requested | Date Requested | From sheet |
| SBD notes (staff only) | Notes | From sheet |
| Client notes (shown to clients, emailed when changed) | Client Notes | From sheet |
| SharePoint folder (staff only) | Portal Files Folder | From sheet |
| Hidden from clients | Portal Visible (unticked) | From sheet |

Every other column appears read-only for staff under "All Smartsheet details" on each project. The field map and the Status table are in `lib/smartsheet/mapping.ts`.

`Status` is from-sheet because it drives automations on the sheet, which a portal edit must not set off.

The stage shown on a linked project is the sheet's `Status` exactly as written there, for staff and clients alike, and cannot be edited in the portal. The Status table in `lib/smartsheet/mapping.ts` is only used behind the scenes, to place the project on the seven-step progress bar and to word the "next step" prompts.

The results table is headed "Preview" or "Update finished", so the two cannot be confused. Rows with nothing to copy are folded away as "up to date". It also lists what a sync leaves alone: ticked rows with no Owner Group or Community Name, portal fields whose column is not on the sheet, sheet-controlled fields changed in the portal, blank cells where the portal keeps its own value, and linked rows that are no longer ticked.

"Projects without their own sheet row" lists projects with no linked row, where each came from and what is attached. Some have sheet rows attached by quote number, so staff can open them from this list, which also says when one is archived and so left out of the projects list. The rest are hidden. Renaming an attached project to match its row exactly links it at the next update and takes it out of the archive, keeping its files and approvals. An administrator can remove chosen ones: they move to the `portalRemovedProjects` collection, with files and history left in place, and the sheet is read again so each attached quote row becomes its own project. Quotes, approvals and files are not moved to those projects. To restore one, copy it back to `portalProjects`. See `lib/portal/leftovers.ts`. When there are none, the section says so. It also names projects hidden because their row is not ticked.

Warnings under "Needs attention" are saved by the last update and stay until the next one, so after a change to the status mapping, choose Update now.

"Data coverage" at the top of the page counts projects that are not archived. Linked to Smartsheet means a row of its own or at least one attached quote row. SharePoint files syncing means a folder is known and the last automatic check, within a day, had no problem; an empty folder counts. The rules are in `lib/portal/coverage.ts`.

A `Status` value the portal has not been told about leaves the project's stage as it is and is listed under rows needing attention on the Smartsheet page, so it can be added to the Status table in `lib/smartsheet/mapping.ts`.

## Files from SharePoint

Project files are brought into the portal from the `Comm - Remodels` library on the SBD Files SharePoint site, as private saved copies in a private Vercel Blob store (`PORTAL_FILES_READ_WRITE_TOKEN`), each file stored once by a fingerprint of its contents and never in the database, served only through `/api/portal/documents` to people who can see the project.

Settings: `SHAREPOINT_TENANT_ID`, `SHAREPOINT_CLIENT_ID`, `SHAREPOINT_CLIENT_SECRET` (a Microsoft app registration with read access to the SBD Files site, or write access to save uploaded quotes there) `CRON_SECRET` (for the scheduled checks) and `PORTAL_FILES_READ_WRITE_TOKEN` (a private Blob store; the site's image store is public and is not used). `SHAREPOINT_FILE_SYNC=off` pauses copying. Without the three Microsoft settings nothing is fetched automatically; staff can still upload a downloaded file of up to 4 MB.

How it behaves:

- Each project's folder is found automatically from its name and client: a folder inside the client's folder ("ReNew REIT / Phoenix at Lake Lanier", "ESL / OH - Heritage Crossing") or a community folder at the top level. Every distinctive word in the folder's name must appear in the project's name; state codes and the client's own name or initials are ignored. Only one clear match is used: none or several are shown on the project for staff, and a folder inside one client's folder is never used for another client. A folder set in the sheet's `Portal Files Folder` column or on the project form overrides the automatic one; emptying the form box returns to automatic.
- Projects of one client may share a folder; projects of different clients never can. `lib/sharepoint/sort.ts` suggests a project for each file: a quote number in the name or folder first, then words that set one project's name apart, then the one project whose name has no such words. A file naming only AL rules out MC projects, and the other way round. Only the newest version of a document is put forward, counting the documents already in the project; earlier versions, and the same file saved in a second folder, are listed apart and nobody has to decide them. It never decides. Staff approve or reject each file or subfolder per project under Files, stored in `portalFileChoices`; the closest choice to the file wins, and a folder choice covers files added later. Until then the file is not copied. A copy that was already in the project and fits it stays; one that looks like another project's is offered to staff to take out, one at a time or all together, or to keep. It is never taken out on its own, and until it is kept it is not updated. Files that could be anyone's are folded under "Not sure" and can be left; the same goes for a copy already here that could be anyone's, which is updated only once approved. A project counts as getting files on the Smartsheet page once its suggestions are decided. Rejecting (or taking out) hides a copy already in the project with its earlier versions, and bringing it back restores it as it was, but never one sent as a quote. Rejected files are listed by folder, where a folder or one file can be brought back to the waiting list. An approval is taken back with Reject on the file in the project's lists, and an approved folder can be set to ask first again. The last file list of each shared folder is in `portalSharedFolders`. The rules are in `lib/sharepoint/shared.ts`. A project alone in its folder needs no approval.
- Photos, notes, meeting notes, budgets, archives and OneDrive conflict copies are skipped entirely.
- Revisions of one document are grouped by name ("REV 1", "Rev. 2", dates and copy marks ignored) and saved oldest first, so the newest is current and the rest are earlier versions. An older revision that turns up later is not published over a newer one.
- The portal asks Microsoft every minute what changed in the library (its "delta" list) and reads only the project folders those changes are in. That is about four small requests a minute when nothing changed. Every folder is also re-read every 6 hours in case something was missed, a few are read after each sheet sync, and an administrator can press "Check for updates" on a project's files. Only one scheduled check runs at a time, each copies up to 12 files, and the rest follow in the next minutes. If Microsoft asks the portal to slow down, it waits as long as it was told. The progress is kept in the `portalFileIndex` collection. A one-minute schedule needs a paid Vercel plan. Test it with `node --test tests/portal.filesync.local.cjs`.
- Quotes come in with the other files; the quotes page has no check of its own. Only projects that are on the sheet and not hidden are checked.
- Presentations and project documents (floor plans, drawings, specifications) are saved automatically. A file is sorted by its own name first, then its folder.
- Newly scanned quotes, contracts, internal and unclassified files sync hidden. Staff can use Show to clients in Documents. Use Add file to replace a shared copy of these files. Quotes are listed on the project's Quotes section instead: see "Quotes" below.
- Versions: a changed file becomes the next version and the earlier one stays under "Earlier revisions". An unchanged file is skipped without being downloaded. A quote already sent to a client is never replaced automatically: the changed file joins the list of quote files to send.
- Limits: 100 MB per file, and a few files per run so a large folder is brought in over several checks.

The rules are in `lib/sharepoint/files.ts` (sorting and versions) and `lib/sharepoint/auto.ts` (the automatic check). Test them with `node --test tests/portal.files.test.cjs`, and shared folders with `node --test tests/portal.shared-files.local.cjs`.

## The first page

`components/portal/Home.tsx` holds the work itself. Clients can open and approve a quote, ask for changes, open a presentation or say a payment was sent without leaving it. Staff see one list per job, such as "Schedule the installation", with the control for it on each row. The controls are in `components/portal/NextStep.tsx`, which the project page uses too. Whose turn it is still comes only from `projectAction` in `lib/portal/requests.ts`.

Orders already placed with an install date still ahead are left off the staff list and shown under "Next installations". They come back once the date has passed.

Staff can skip a quote file they don't want to send. Once every waiting file on a project is skipped, the project leaves the list until another quote file, or a new version, arrives. A project whose client asked for changes stays.

There is no separate Approvals page. `/portal/approvals` opens the first page.

## Quotes

Everything happens on a project's Quotes section.

1. "Quote files" lists every quote found in the project's SharePoint folder or uploaded there, newest first. A file is a quote when its name or folder says "quote" or "proposal". Only SBD staff see the list.
2. "Send to client" asks whether it is the first budget or the final quote, for the quote number and what it covers, both filled in where they can be worked out, then shares the file and emails the clients who can approve it. Using the number of an existing quote sends the file as its next revision. "Skip" takes a file off the list without sending it or touching SharePoint. "Put back" under "Skipped files" undoes it.
3. The quote shows "Waiting on client", then "Approved" or "Changes requested". The SBD team is emailed about either decision.

The sheet's `Status` is not changed by any of this.

"Upload quote" takes a PDF, Word or Excel file of up to 50 MB and adds it to the project's Quotes folder in SharePoint, or to the project folder if there isn't one. It never replaces a file: a repeated name is numbered. This needs the Microsoft app registration to have **write** access to the SBD Files site. Without it, the upload is still kept in the portal, marked "Not in SharePoint yet", with a "Save to SharePoint" button to use once access is granted. The button also stays for quotes that were sent to the client in the meantime. Nothing retries by itself. With `Sites.Selected`, a Microsoft 365 administrator grants the app the `write` role on that one site.

"Quote and Approval history" lists each handoff between SBD and the client with its date, and who has it now. Request dates come from the sheet or the client's request; quote dates are recorded when staff send a quote and the client asks for changes or approves. Staff also see when the sheet's Status changed, dated when the portal picked it up. A handoff with no record says "Date not recorded".

The rules are in `lib/portal/quotes.ts`. Test them with `node --test tests/portal.requests.test.cjs` and `node --test tests/portal.quotes.local.cjs`.

## Steps from request to install

Request, Budget, Presentation, Final approval, Contract & deposit, Ordering, Delivery & install. The list is `pipelineGroups` in `lib/portal/requests.ts`.

`projectStage` in the same file works out where a project is. It starts from the sheet's `Status` (or the stage set in the portal) and moves on when the portal knows more has happened:

- Approving a **first budget** leads to the presentation. Approving a **final quote** leads to contract and deposit. A final quote replaces the budget for the same part of the project. Quotes sent before the two were told apart count as final.
- `5. Approved` and `8. Paid` on the sheet mean contract and deposit, not ordering. Clients are told that SBD is ordering only once staff press "Release to order", or the sheet's `Status` moves to an ordering value such as `9. Ord / Paid`, or an order is already recorded.
- A loaded truck moves the project to delivery, and clients read "On its way".

"Contract to delivery" on the Order & payment tab holds the dates, stored in the project's `milestones`:

| Point | Who records it | Clients see it |
| --- | --- | --- |
| Contract signed | The sheet, or staff | Yes |
| Released to order | Any SBD staff member. The portal names what is missing (final approval, contract, deposit) and lets them go ahead | Yes, and they are emailed |
| Bill of lading final | The sheet, or staff. A date still to come is only a plan | No |
| Truck loaded | Staff | Yes, and they are emailed |

A date from the sheet is changed on the sheet. A cell may hold a date, a tick or "Yes"; "N/A" and similar are ignored. Nothing here is written to the sheet. Staff who aren't administrators can record orders only after the final approval and the release.

Test the rules with `node --test tests/portal.steps.test.cjs`.

## Before and after photos

Each project page is one page with six sections that open and close: Quotes, Files, Order & payment, Before & after photos, People & history, and Project details. A closed section still shows its status. Above them is the next step, with its buttons, and the project's progress. Links made for earlier tabs (`#approvals`, `#presentation`, `#payment`, `#activity`, `#quote-…`) still open the right section; the mapping is in `components/portal/sections.ts`.

When a client reports a payment, a delivery or a delivery issue, or asks for an installation date, the project is listed under "Reply to the client" at the top of the staff To do page until staff answer it in People & history. A payment message also clears once the payment is recorded. The history keeps every unanswered message, however old.

Each project has a Before & after photos section, where SBD staff add spaces (any area, such as a dining room or courtyard) with a before view and an after view.

- A space is shown to clients as soon as it is saved with both photos. With only one, staff see it and clients don't.
- "SharePoint" shows the photos in the project's linked folder and copies only the one chosen. The automatic file check still skips photo folders, so nothing is published on its own.
- "Upload" takes a photo of up to 50 MB: JPG, PNG, HEIC, WebP, TIFF, GIF, AVIF or BMP. Camera RAW files must be exported first.
- Every photo is turned into two compressed WebP copies (up to 2400 and 720 pixels), which removes its location and camera details. Uploads go straight to the private Blob store, and the original upload is deleted once converted.
- Photos open only through `/api/portal/photos`, to people who can see the project.

It needs no new settings: it uses the SharePoint and `PORTAL_FILES_READ_WRITE_TOKEN` settings above. The rules are in `lib/portal/spaces.ts` and the conversion is in `lib/portal/photo-files.ts`. Test them with `node --test tests/portal.photos.test.cjs`.

## QuickBooks invoices

Staff manage this at `/portal/quickbooks`. The portal reads invoices and customers from QuickBooks Online every 15 minutes and sets each project's payment status. It never creates or changes anything in QuickBooks. QuickBooks Desktop is not supported.

Settings:

- `QUICKBOOKS_CLIENT_ID` and `QUICKBOOKS_CLIENT_SECRET`: the production keys from SBD's app on developer.intuit.com. Without them the sync is off and nothing else changes. Replacing the secret means connecting again.
- `CRON_SECRET`: already used by the file check. It lets the schedule in `vercel.json` call `/api/portal/quickbooks/sync`.
- `QUICKBOOKS_ENVIRONMENT=sandbox` (optional): uses Intuit's test company. Leave it out for the real one.

To connect: add the two keys and redeploy, enter the redirect address shown on the page (`https://seniorbydesign.com/api/portal/quickbooks/callback`) under the Intuit app's production Redirect URIs, then have an SBD administrator press "Connect QuickBooks" and a QuickBooks administrator approve it on Intuit's page. The saved sign-in is encrypted with the client secret.

Matching:

- An invoice links by itself only when it names both the client (the project's company or operator) and the community, and that fits exactly one project. Two projects that fit, including a longer name for the same client, are left for staff.
- Names are read from the customer and its parents, the QuickBooks project, address lines, the message, the private note, custom fields and line descriptions. To change where names are looked for, edit `NAME_SOURCES` in `lib/quickbooks/match.ts`.
- Staff can match, remove or set aside any invoice, and can use a choice for every invoice to the same QuickBooks customer. A person's choice is never changed by the matching.

| Invoices on the project | Payment status |
| --- | --- |
| None sent yet, or only voided ones | Left as it is |
| Sent, nothing paid | Deposit requested |
| A deposit invoice is paid | Deposit received |
| A first part payment on an invoice for the full amount | Deposit received |
| A second part payment, or a deposit paid and another invoice still open | Partially paid |
| All paid in full, and not only deposit invoices | Paid |
| Any past its due date (Eastern time) | Overdue |

- An invoice counts as a deposit invoice when the lines it charges for say "deposit", or its message or note does without reading like payment terms ("a 50% deposit is required"). Every other invoice counts as the full amount. Staff can change this for any matched invoice at `/portal/quickbooks`, and the sync never changes their choice.
- QuickBooks marks an invoice as sent only when it was emailed from QuickBooks. For one sent another way, staff press "Mark as sent". One with money received counts as sent.
- A project with a sent invoice takes its payment from QuickBooks instead of the sheet's `Status`. The stage still shows the sheet's `Status` word for word. A payment status set by hand stands until an invoice changes. When a project's last invoice is removed, its earlier payment status comes back.
- The first check covers invoices from the last 24 months and emails nobody. Later changes send the usual project emails, except Overdue.
- Clients see the payment status only. Invoices are shown to staff.
- A failed or empty answer from QuickBooks changes nothing and is shown on the page.

Test it without contacting Intuit: `node --test tests/portal.quickbooks.test.cjs` and `node --test tests/portal.quickbooks.local.cjs`.

## Project emails

This section replaces the "Notification delivery" note near the end of this file. Emails are sent through Brevo with the existing `BREVO_API_KEY` and sender settings, as soon as something happens.

| What happens | Who is emailed |
| --- | --- |
| A client submits a request, approves a quote, asks for quote changes, reports a payment, delivery or delivery issue, or requests an installation date | The SBD team. Replying writes to that client |
| SBD publishes, revises or returns a quote for review | Clients who can approve it |
| A quote is approved | Clients who can approve it, as a receipt |
| A client submits a request | That client, as a receipt |
| SBD answers a client's report or request | The client who sent it |
| Status, project phase, payment, order, installation date or client notes change, in the portal or the sheet | Every client with access to the project. A payment marked Overdue is not emailed |
| New files or completed before and after photos (not quotes) | Every client with access, in one email per project once nothing has been added for 30 minutes |

Only verified, active accounts that can open the project are emailed, one email per person. The SBD team means every active staff account with the Portal box ticked under Staff access; if there are none, `BREVO_ADMIN_EMAIL` or info@seniorbydesign.com is used. SBD's own changes are not emailed to the team. The first time a project is seen its current state is only recorded, so linking or importing never sends a burst.

Settings:

- `PORTAL_CLIENT_EMAILS=off`: stops project emails to clients. Invitations and password resets still go out.
- `CRON_SECRET`: already used by the file check. It also lets the schedule in `vercel.json` call `/api/portal/notifications` every 10 minutes, which retries failed emails (up to 5 tries) and sends the new files email.

Every email is kept in the `portalNotifications` collection with its recipients and result. Signed-in staff can list failures at GET `/api/portal/notification-jobs` and retry one with POST and its `id`. Records from before sending was switched on have no `v` field and are never sent. The rules are in `lib/portal/notifications.ts` and `lib/portal/client-updates.ts`. Test them with `node --test tests/portal.notifications.local.cjs`.

People can turn off some of these on their account page. See "Account settings".

Staff notes (the sheet's `Notes`, every other sheet column including `Status Prep Notes`, and the "SBD notes" box in the portal) are never sent to client accounts.

Sheet data is protected:

- The client can only read and update existing cells. It has no call that adds or deletes rows, columns or sheets, and a test enforces this.
- Blank values are never written, so clearing a portal field leaves the cell alone.
- A newly linked row keeps its sheet values. The portal only fills cells that are empty.
- If a field changes on both sides, the sheet's value is kept and the row is flagged.
- Deleting a row only unlinks its project. Formula cells and locked columns are never written.
- Quote approvals and documents stay in the portal only, because they are revision-bound client decisions.

Test the sync without contacting Smartsheet: `node --test tests/portal.smartsheet.local.cjs`.

## Account settings

`/portal/account` is where each person, client or SBD staff, looks after their own account. It is in the sidebar and under the initials at the top right. `/account/change` opens it too; people who can't open the portal, such as staff who only manage the website, get the same page there without the portal's menu.

- **Your details**: name, position and phone, as shown to SBD and the person's organization.
- **Email address**: a link goes to the new address, and nothing changes until it is opened. It works once, for 24 hours. A newer request, a password change or signing out everywhere cancels it. The old address is told afterwards.
- **Password**: changing it signs out every other device.
- **Emails you get**: clients can turn off project updates and new files and photos. Staff can turn off client activity; if nobody on the team gets it, it goes to the SBD inbox. Quotes to review, answers to a person's own requests, receipts and account emails are always sent. Choices are in the user's `emailsOff`, and the list is in `lib/portal/email-choices.ts`.
- **Your access**: read only.
- **Sign out**, here or on every device.

Test it with `node --test tests/portal.account.local.cjs`.

## Settings

Required settings: `MONGODB_URI`, `NEXTAUTH_SECRET`, `NEXTAUTH_URL`, `SBD_ADMIN_ORIGIN`, `SBD_PORTAL_ORIGIN`, `BREVO_API_KEY`, and the existing Brevo sender settings. For production, the origins are `https://seniorbydesign.com` and `https://clients.seniorbydesign.com`.

Use two deployments of this codebase with the same production database and identity data, but canonical `NEXTAUTH_URL` per host and host-only cookies. This avoids relying on one NextAuth 4 canonical URL for two origins. Staff access stays on the main site; the client host redirects `/` to `/portal`. Local preview can use one localhost origin for both settings. Configure DNS/TLS on Vercel before live use. No deployment or DNS change has been performed.

Run `node --env-file=.env.local scripts/portal-setup.cjs` for a read-only account collision check. Back up the intended database before the deliberate `--apply` migration. Apply normalizes emails, changes legacy staff roles to Team except the two designated Administrators, invalidates sessions, and creates indexes. It does not reset passwords. Any accounts affected by the removed historical seed password need password rotation before production use. No migration has been run during development.

## Implemented paths

- Staff-only live database permission checks across existing CMS APIs; public seeding disabled.
- Shared email/password sign-in, invite verification/password setup, reset, change password, session revocation, rate limiting.
- Staff invitation management; company/operator creation, external invitations, member/admin roles, last-admin protection.
- Original-array and company-envelope JSON parsing, preview, atomic commit, stable matching, history preservation, workflow-state protection.
- Project views, SharePoint-authorized redirects, earlier revisions, quote approval/revision association, change requests, payment/delivery reports, staff status updates, operator approval grants, activity history.
- SBD-branded responsive account and portal screens.

## Verification and remaining release checks

Run `npm run test:portal`, `npx tsc --noEmit`, and `npm run build`. Policy tests cover original-format conversion, cross-company operator visibility, client isolation, approval authority, malformed data, dates, and document origins. The supplied private JSON was parsed directly from Downloads; it has not been copied into source control or written to a database.

An ephemeral local MongoDB replica set was used for signed-in HTTP integration tests: imports, tenant isolation, role restrictions, revision-bound approval, report/status separation, reimport preservation, last-admin checks, account revocation, invitations, reset expiry/replay, and concurrent invitation acceptance passed. No real database or email provider was used.

To repeat: install `mongodb-memory-server` in a temporary prefix (`sbd-portal-test-tools` under the OS temp directory), or expose its node_modules path as `SBD_TEST_MODULES`, then run `npm run test:portal:integration`. The runner starts and removes its own ephemeral replica set on port 27187 and dev server on 3100. Those ports must be unused. Do not run alongside a production build because Next shares its build directory.

Actual email delivery, Microsoft guest document access, and configured-domain callbacks still require the intended isolated preview environment. The sign-in screen was visually inspected and login/reset routes returned successful HTTP responses; authenticated layouts still need browser review with preview test users.

Notification delivery: configure `PORTAL_NOTIFICATION_SECRET` and comma-separated `PORTAL_NOTIFICATION_EMAILS`, then schedule GET `/api/portal/notifications` with the bearer secret. Pending and failed jobs are not shown in the portal; GET `/api/portal/notification-jobs` lists them for signed-in staff, and POST with an `id` returns a failed one to pending after checking provider delivery logs. A crashed sending job requires staff/provider reconciliation to avoid duplicate email. No scheduler or actual email delivery has been configured during development.

Import history includes guarded rollback; unchanged reimports preserve project versions. Project details, operator assignment, and archive state can be edited. The upload review includes editable company name/slug, operator name, project name, and payment fields, without modifying the original file; source JSON remains available for less common corrections. Organization names can be edited by SBD staff. Quote approval requires SBD to attest a stable revision link, which must be validated with the actual SharePoint document process. Imported source `Approved` is not evidence of a portal user approval.

SharePoint file copying/private hosting remains V2. Portal actions do not charge cards, place orders, or provide an electronic-signature service.

## Development verification result

The 11 policy tests and 17 isolated integration checkpoints passed. TypeScript validation passed. Production compilation, lint/type validation, and static-page generation passed; existing SEO build code logs the absent local MongoDB URI while building its public sitemap. Existing deployed MongoDB/Brevo configuration was left unchanged. No source data, credentials, real invitations, production migrations, or deployment were performed.
