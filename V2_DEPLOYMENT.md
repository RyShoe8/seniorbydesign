# V2 deployment and verification

V2 serves the public site at `/`. Edit the public routes under `app` and their shared presentation in `components/v2`. Next permanently redirects `/v2` and descendants to the corresponding public URL. The brochure lives at `/experience`. A builder preview opens `/experience?draft=1` and reads the unsaved draft from that browser. Confirm the saved version in a separate browser context.

Keep `/portal` and `/account` out of search results. Preserve the middleware and database checks on private routes. The portal overview now renders viewer-specific data on the server. Never put these responses in a shared cache. Set the appropriate admin and portal origins for the environment. Check the actual host used in account and invitation links.

## Before rollout

1. Use a staging database and test identities. Check sign-in, role revocation, directory scope, mobile navigation, and the two journeys in [the audit](docs/v2-audit.md).
2. For existing deployments, review the index on `portalWorkflowEvents` for pending reports with your database owner. The standalone Mongo shell command below only creates the supporting index. The broader setup script's `--apply` also changes accounts and invalidates sessions. It is unnecessary for this index alone.

   ```js
   db.getSiblingDB("seniorbydesign").portalWorkflowEvents.createIndex(
     { action: 1, resolution: 1, projectId: 1 }
   )
   ```

3. Use a nonproduction sheet, mailbox and document store for provider checks. Preview the mapping before syncing. Confirm Portal Visible, exact Status, client notes, project phase, owner, quote references and installation dates. Inspect both sides after a simultaneous change. Verify webhook delivery, file retrieval and a single test notification. Keep the existing writes setting unless an operator explicitly enables it.
4. Check V2 redirects, indexable canonicals, brochure draft, the journal editor, public forms and the map with the deployment's keys. Compare production p75 timings by device and project count. Retain the previous application release for rollback. No data rewrite is required for this change.

For local tests use the locked dependencies and a disposable MongoDB replica set. Local integration tests expect additional test tools outside the application dependencies.

```sh
npm ci
npm install --prefix /tmp/sbd-portal-test-tools mongodb-memory-server
node --test tests/*.test.cjs tests/portal.{notifications,smartsheet,staff,visibility}.local.cjs
npm run test:portal:integration
npm run build
```

Set `SBD_TEST_MODULES` to the external node_modules directory to override the default. Run the build with local development origins, a test secret and a local MongoDB URI. Next dev may add its generated types directory to tsconfig.json.
