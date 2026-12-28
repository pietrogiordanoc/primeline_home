# Catalog Guest Access

Guest and staff catalog views use the current public catalog PDF:

`https://fcdrjlzqrbvnbsehkqgm.supabase.co/storage/v1/object/public/PDF%20Catalog/catalogpdf.pdf`

For each new edition, replace the file at this exact bucket and path without renaming it. Browsers may temporarily show a cached previous edition after replacement.

No private bucket or storage setup is required. The guest PDF endpoint checks the active guest session and then returns this public URL. Staff download still requires an authorized employee catalog session. Web-to-PDF staff transfers additionally require the server-side Supabase credentials described below.

## Invitations, sessions, and revocation

- Magic Links use URL fragments so ordinary page requests and referrers do not transmit the token. The guest page automatically redeems an invitation via POST when it loads. Email security scanners that execute page scripts may therefore activate an unused invitation and start its access period. Verification links still require explicit confirmation.
- New invitation links have no unused-link deadline. Legacy unused temporary invitations with an existing finite deadline retain that deadline; legacy permanent invitations remain valid. Customer access starts when redeemed and supports 24 hours, 7 days, 1 month, 3 months, or permanent access. The invitation can be reused on any browser or device while the grant is active; there is temporarily no device limit.
- The customer receives the access link. The verified inviting employee and Super Admin receive internal copies that identify the employee, customer, and access duration without including the access link. If an internal copy fails, customer access remains active and the sharing page reports the partial notification failure.
- Before sharing, the function scans invitation and grant records for the normalized customer email. If another salesperson is recorded, it displays that salesperson and the configured Super Admin email instead of sending a new invitation. Missing salesperson information also blocks sharing. The same salesperson reuses the strongest active grant, never shortening it, and sends a new access link; old active links and sessions remain valid. Pending invitations are replaced only after the new email is accepted. Expired or revoked access requires Super Admin intervention.
- Sharing, invitation activation, administrative extension and expiration notification use a conditional per-customer Blob lock. Super Admin can use **Recover Customer Lock** and enter the customer email. Recovery only releases a verified Netlify function lock after 10 minutes, well beyond Netlify's 60-second synchronous and 30-second scheduled execution limits. Conditional writes prevent recovery or a late release from replacing another lock. Recovery is disabled outside the bounded Lambda runtime and for older locks without runtime metadata; those require support to verify the owning request has stopped before manually removing the exact lock key. Guest operations defer or request a retry while the lock is held.
- A daily production scheduled function runs at 14:00 UTC (9:00 AM EST / 10:00 AM EDT) and emails the Super Admin when a customer loses their last recorded PDF grant through expiration. It suppresses notices while another active grant exists and does not notify for unused invitation expiration. Netlify schedules use UTC and do not adjust for daylight saving time. It uses the existing Resend configuration and Netlify Blobs records for event deduplication and a customer expiration watermark; it does not change, renew, extend, or revoke access. Guest invitations currently store the customer's email, not their name, so the notice says the name was not provided unless a customer name is present on the record.
- New emailed customer access links are reusable and do not expire independently of the grant. Legacy finite customer verification links retain their one-use rules until the grant is made permanent. While a grant is active and permanent, all its retained invitation and verification links are reusable without expiry, including expired and previously used links issued while it was temporary. Links belonging to revoked, deleted or replaced grants or removed tokens are not restored. Treat every permanent link as a private bearer credential. Browser sessions last at most seven days and never outlive a finite grant.
- A secure, HttpOnly device cookie binds a guest session to its browser; it is not an invitation or identity credential. A browser without a valid session must reopen the invitation or verify its email. No devices are registered or counted.
- Temporary verification links are consumed in a conditional grant update; a session creation failure does not consume them. Expired verification claims are pruned on later verification attempts. Conditional updates also protect session invalidation against concurrent redemption.
- Super Admin can reset customer access for an active grant, closing guest sessions, and optionally send a fresh verification link for that grant. This preserves its original expiration and inviter. The RESETS history retains earlier recorded device counts; new events do not claim a device count because devices are no longer tracked. Expired or revoked grants cannot be reset.
- Super Admin can extend an individual temporary grant from its existing expiration, or from the current time if it has expired, and can make it permanent. A custom date ends at 23:59:59.999 UTC. Extension does not change the invitation link, inviter, or session version; existing sessions still expire at their original session expiration. Revoked or deleted grants cannot be extended.
- When reissuing an unused invitation, Super Admin can keep its original duration or select 7 days, 1, 3 or 6 months, or permanent access. Legacy 24-hour invitations can retain that duration. The replacement keeps the original salesperson; the old invitation is invalidated and its unnecessary artifacts are cleaned only after the new email is accepted. An incomplete cleanup is reported separately and can be retried through **Clean Up Duplicates**.
- Extension can notify the customer, and **Resend Access Link** can send a link for an active grant without changing the grant or sessions. These emails contain a reusable link governed by the current grant expiration; separate notifications to Super Admin and the original salesperson omit the private link. Email failures are reported separately from a completed extension. Reset Customer Access offers the same grant-bound email; it closes browser sessions, not retained authorized links.
- Administration lists up to 25 invitation or grant records per page, with search, filters, and sorting applied server-side. The first request builds a compact `prime-line-guest-admin-index` Blobs snapshot by scanning existing records; later pages use that snapshot until it is invalidated or reaches 60 seconds old. **Reload** forces a rebuild. Guest-flow index invalidation failures are logged and do not block access; the list can be briefly stale, and administrative actions always check the original records. Reset history is loaded separately when requested. Existing invitations and grants are not migrated or replaced.
- **Delete Expired Records** includes unused invitations whose 30-day links have expired, excluding pending permanent invitations. It reviews the unfiltered snapshot, then processes one record per request; keep the administration page open until it finishes. It reports each protected, locked, changed, or failed record and continues after individual failures. Active and permanent grants and records protected by linkage safeguards are not bulk-deleted. An invalidated record with incomplete Blob cleanup is counted as failed and can be retried through **Clean Up Duplicates**. Security tombstones and necessary safeguards remain. Each deletion still scans session Blobs, so a very large store or slow storage can cause an individual request to time out; an unconfirmed outcome requires review and retry.
- Super Admin can mark an expired grant or unused expired invitation **Awaiting Response**, with its marked date shown in amber. The flag does not change customer access. It protects that record from bulk and automatic duplicate cleanup and suppresses expiration notifications for that customer while any expired, non-revoked record is marked. Clearing the flag does not renew access; extending the marked grant or successfully reissuing the marked invitation clears its flag. Other flagged duplicate records remain marked until individually resolved.
- Admin can revoke grants, including permanent access. Guest session and PDF endpoint requests re-check the grant, session version, and revocation state. The separate Web-to-PDF transfer claim uses an atomic conditional create and does not register devices.

## Duplicate cleanup precautions

Do not run cleanup against production until explicitly authorized. Super Admin can select **Clean Up Duplicates**, review all listed records and incomplete cleanup markers, and confirm. The panel processes one customer at a time and stops if records change or an operation fails. Reopen the preview to retry incomplete Blob cleanup; deleted records retain the minimum temporary cleanup metadata until the retry succeeds. Active grants and valid pending links are not selected.

The same preview is available through authenticated `GET /api/admin/catalog-guests?cleanupPreview=1`. A separately authorized `POST /api/admin/catalog-guests` with JSON `{"action":"cleanup-duplicates","previewId":"<previewId>","customerEmail":"<customer email>"}` processes one customer. Request a fresh preview for each customer. Older deletion markers created without cleanup metadata cannot be identified for automatic retry and require manual review.

The preview retains all active grants and valid pending links. It selects only eligible expired duplicates, keeping the latest expired grant when no active grant exists. It removes obsolete token, session and verification Blobs, while retaining deletion tombstones, revocation safeguards, claims and notification deduplication records. Previously anonymized revoked tombstones cannot be matched to a customer; inspect the reported count manually. A normal deletion also removes linked artifacts after access is tombstoned. Preview and cleanup scan individual Blobs; large datasets can be slow, and an interrupted cleanup may require lock recovery.

Before any authorized production cleanup, take a verified backup of the affected Blob stores and review the preview. Rolling back application code does not restore deleted Blobs. If recovery is needed, pause writes and assess a selective restore against newer grants, revocations and security records; never blindly overwrite newer state with an old backup.

Lock release now retains a released marker for conditional coordination. Before rolling back to code that only creates absent lock keys, pause guest operations, wait for all functions to stop, and remove only released lock markers; otherwise older code will treat them as occupied. Never remove an active lock.

## Web Catalog transfer

Set `PDF_CATALOG_TRANSFER_SECRET` in the Home Netlify functions environment to a dedicated, cryptographically random value of at least 32 UTF-8 bytes. Configure the same value only in the Web Catalog backend; do not expose it to browser code. For example, generate a random 32-byte value and encode it as base64url.

An authenticated guest may explicitly select **View as Web Catalog**. The prepared Home function validates the existing session and active grant, then returns an HS256 JWT in a no-store response. Navigation places it only in the Web Catalog URL fragment as `pdf_transfer`; it contains `customerEmail`, `sharedBy`, `pdfGrantId`, `source` (`pdf_catalog_share`), `iat`, `exp`, and `jti`, plus `iss` (`https://primelinedist.com`) and `aud` (`https://catalog.primelinedist.com`). `pdfGrantExpiresAt` is the grant expiration in Unix seconds, or `null` for a permanent grant. The ticket expiration is at most five minutes after issuance and never later than a finite grant expiration.

The Catalog Mode button in the header is available after staff or guest access is verified. Staff navigate directly to Web Catalog, while guests use the transfer described above. Hover or focus reveals the explanation; on touch devices, press and hold the button to show it without navigating.

Web Catalog must remove the fragment before loading analytics or third-party scripts and verify the HS256 signature, issuer, audience, source, timestamps, and customer email on its backend before using the data. A signed JWT is readable by its holder and is a bearer credential; it is not encrypted or single-use. Verification must not treat it alone as proof of email ownership, and an already issued credential cannot reflect subsequent PDF grant revocation without an additional server-side check.

## Web Catalog to PDF

The Web Catalog backend issues a separate HS256 credential with `iss` `https://catalog.primelinedist.com`, `aud` `https://primelinedist.com/.netlify/functions/catalog-web-transfer`, `source` `web_catalog_mode`, identity claims, `iat`, `exp`, and a unique `jti`. Its lifetime is at most 120 seconds. Home removes `#web_transfer` before loading external resources and posts the credential to the transfer function. Home atomically claims the hashed `jti` in the `prime-line-web-transfer-claims` Blobs store; a daily scheduled function removes claims only after expiration plus a safety margin.

For staff and registered customers, configure these **server-only Netlify Functions** environment variables manually:

- `PDF_CATALOG_TRANSFER_SECRET`: the same dedicated secret configured in the Web Catalog backend.
- `WEB_CATALOG_SUPABASE_URL`: the URL of the Web Catalog Supabase project.
- `WEB_CATALOG_SUPABASE_SERVICE_ROLE_KEY`: that project's service-role key. It has broad privileges; never expose it to browsers or commit it.

Home checks the Supabase Auth user and matching active `staff` record before issuing a staff session, then rechecks them for the viewer, downloads, and sharing. Existing OTP sessions keep their existing behavior. For registered customers, Home checks Supabase Auth identity, Approved/Active status and web_independently_approved. An independently approved Web account is not constrained by PDF invitations. A PDF-origin account (web_independently_approved=false) requires an exact active linked Home grant from customer_pdf_grants, matching email and salesperson; its temporary expiration remains in force unless the PDF grant is changed to permanent. Missing approval classification fails closed. Home issues a separate signed HttpOnly cookie for up to one hour, capped by any finite PDF grant expiry, and rechecks the current authorization when the viewer opens. No invitation, grant, salesperson or guest session is created or modified. The return button navigates directly to the existing Web login. No employee or administrator privileges are granted.

### Coordinated exact-grant transfer (unpublished preparation)

The prepared Home changes add `pdfGrantId` to the signed PDF-to-Web ticket and accept
an optional `pdfGrantId` UUID in a signed customer Web-to-PDF ticket. Home looks up
that exact grant, checks its email and active status, and creates a browser-bound
session with conditional grant updates. It never searches by email. A different
valid guest session is rejected rather than silently switched. Identity-only Web credentials instead follow the registered customer path above.

The prepared `validate-catalog-grants` endpoint accepts a signed, single-use Web
request and checks each exact grant ID, owner, original salesperson, status and
expiration against Home's grant store. It signs only eligible grants, using `null`
for a permanent grant's `expiresAt`. The Web receiver validates the response,
prefers permanent grants, and otherwise selects the latest expiration. Home rechecks
the selected grant when redeeming the transfer. Validation is a snapshot, not an
authorization for later Web requests. The updated Web registration verifier also
requires `pdfGrantId` and `pdfGrantExpiresAt`, so previously issued PDF-to-Web
tickets cannot be used with it.

Web must securely bind verified grants to the authenticated customer and protect
linking against replay; email or salesperson alone cannot reconstruct a grant.
The prepared Web contract requires authenticated existing-account linking and
single-use transfer credentials; both sides require a coordinated release.

This validation supports Web-to-PDF transfer only; it does not enforce expiration
on Web sessions or direct Web data access. Unified expiration requires an audited
distinction between independently authorized Web accounts and PDF-only leads,
and server-side checks for protected Web operations and existing sessions.
Do not copy secrets into browser code or logs.

`@netlify/blobs` 11 requires Node.js 22.12 or newer. Manually confirm the Netlify build and Functions runtime use a compatible version before deploying. The Web Catalog transfer issuer and its secret must also be configured and deployed manually by the user; no Supabase schema or configuration changes are made here. Scheduled cleanup runs on production deploys.

## Important public-PDF limitation

The existing PDF remains publicly accessible independently of Magic Link permissions. Magic Links control the Prime Line guest viewer and its access session; they do not protect the underlying PDF URL. The guest page does not display Prime Line Download PDF or Share Catalog actions, but this does not prevent someone from downloading, copying, or sharing the public PDF or its URL. The browser's built-in PDF controls may also be available.

The Magic Link is a bearer credential: forwarding it can transfer access to whoever redeems it first; it does not prove the recipient's identity.

## Seller management — My Catalog Customers

- Employee-only entry: `/admin/?view=my-customers`, also linked from the salesperson's catalog email copies and the staff PDF share dialog.
- The existing Admin six-digit OTP workflow is reused with scope `mine`. It uses a separate, HttpOnly seller session (eight hours) and rate-limited, single-use challenges in the existing `prime-line-admin-auth` store. Company email ownership is required, as with the existing staff PDF login. It does not grant a Super Admin session or change the three-digit viewer login.
- The server restricts listing, search, pagination and every update to records owned by the normalized, verified salesperson email. Normal Admin remains separate; cleanup, deletion, lock recovery, consultation markers and reset history are reserved for Super Admin.
- Sellers can extend/reactivate or make their existing eligible grants permanent, resend a link, reset sessions, revoke active grants, and reissue their own unused invitations with a selected duration. Existing expiration, locks, token validity and duplication safeguards remain in place.
- The customer receives only the applicable access email. Super Admin and the responsible seller receive copies without customer access links even for seller extensions without customer notification, reset-only and revocation. Only the responsible seller's copy includes a personal management sign-in URL (see Staff sign-in bridge below).
- No changes to Supabase, storage schema, or Netlify environment variables are required. Before publishing, run the full test suite with the installed Netlify Blobs SDK and verify separate seller and Admin sessions, permissions and actual email delivery in a controlled test.

### Transferring a customer to another salesperson

In Super Admin, search for the customer's email, choose **Manage Access → Transfer Customer**, and enter the new salesperson's Prime Line email. This transfers all non-deleted invitations and grants for that customer, preserving the existing access dates, statuses, links, sessions and original attribution for audit. No new invitation or grant is created. The former and new salesperson and Super Admin receive internal notifications (no private guest link); the customer does not receive an unnecessary email. The new salesperson can sign in to My Customers; the former salesperson can no longer manage the transferred customer. This applies to the Home PDF catalog only and does not reassign separate Web Catalog/Supabase accounts. If storage reports an incomplete transfer, refresh and retry with the same salesperson before further administrative changes; any completed ownership updates are retained, without changing guest access.

### Bulk Transfer Customers

Super Admin can choose **Bulk Transfer Customers**, enter the former and new salesperson emails, review the unique customer count, and confirm. All non-deleted records for each exclusively owned customer are reassigned; customers with mixed owners require individual review. The browser processes one customer per request to avoid long bulk-function timeouts. Keep the dialog open until the summary is accepted. If interrupted, open the same tool and enter the same salesperson pair to resume the saved operation (including failed summary delivery attempts). Existing customer access, sessions, dates and links are not changed. One branded summary per recipient is requested at completion, for Super Admin and the former/new salesperson; the new salesperson receives the authenticated My Customers link. Email retries use stable Resend idempotency keys. No customer invitation is sent.

### View as Salesperson (Super Admin)

From the Catalog PDF administration toolbar, select **View as Salesperson**, choose a company email and open the salesperson's panel. The page uses the existing Super Admin session, not the salesperson's OTP or session. The selected email scopes listing and all available actions to that seller's records; bulk actions and Super Admin-only tools are hidden and rejected server-side in supervision mode. Extensions, resets, revocations and notification attribution use the authenticated Super Admin identity, without changing the salesperson assigned to clients. **Return to Super Admin** returns to the regular Catalog PDF page. The URL is not a magic link or an authentication credential. The **View Catalog** header link opens the existing staff catalog with the selected salesperson in a clearly marked Super Admin preview; use its normal Share Catalog button to inspect sharing. No extra staff OTP is needed while the Super Admin session is valid. The selected seller panel is linked from My Customers and Manage My Customers. Preview sending and staff downloads are disabled; existing seller-panel management actions retain their original Super Admin audit attribution.

### Staff sign-in bridge and personal seller email links

Verified Staff PDF users can open **My Customers** from the catalog header or sharing dialog with no extra OTP. A same-origin POST validates the original Staff PDF session and creates an isolated seller session for the authenticated employee, limited to eight hours or the original session expiration (whichever is sooner). A derived seller session requires its original staff session to remain valid.

Seller notification emails include a personal, one-use sign-in link valid for 72 hours. It is only issued to the responsible salesperson, not the customer or an unrelated administrator. An existing matching seller session opens directly. Otherwise the browser automatically redeems the link in a same-origin POST and opens My Customers, without a confirmation click or code. The fragment is removed from browser history before redemption. GET-only email scanners do not consume the link, but a scanner that executes JavaScript could redeem it. Used tokens are deleted and expired tokens are pruned opportunistically. If a link is expired, used or unavailable, the normal six-digit email sign-in remains available. Sellers should not forward their sign-in links. Bulk summaries retain their pending link until provider acceptance so retries use an identical message and idempotency key. Neither entry can grant Super Admin access. The header offers View Catalog and My Customers; the catalog reuses the seller session for the viewer, staff share and download endpoints. The scoped requests never fall back to another employee session.

### Customer email entry and renewal

The Home Catalog PDF login accepts a full email. Existing staff use their unchanged three-digit code; PDF guests receive a separate six-digit code (ten-minute lifetime, five attempts). Unknown emails are directed to the existing contact form. Expired guests verify email ownership before displaying their salesperson and submitting a renewal request with optional name, company and message. A request never renews permissions. The private `prime-line-guest-entry` Blob store holds challenges, profile and renewal records with notification outcomes; name/company are also saved to the guest access record. The responsible seller receives a branded management email with a personal sign-in link, Super Admin receives a separate private copy with no seller/customer sign-in token, and the customer receives a confirmation. This does not change Supabase or Web Catalog authentication.
