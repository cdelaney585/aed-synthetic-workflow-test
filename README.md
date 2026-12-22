# AED Field Lab

**SYNTHETIC TEST ONLY — NOT FOR EMERGENCY RESPONSE.** Do not enter real AED locations, personal data, or sensitive files. Routes and travel times are estimates, not emergency guidance.

This prototype tests an ArcGIS Online app-creation workflow. It uses a private, pre-provisioned hosted feature layer; it does not create new hosted services or let a user connect an arbitrary portal or layer. An authorized account with access to the layer, editing privileges, and network-analysis privileges is required. The configured ArcGIS organization may incur credits.

## Deploy and configure

1. Make a private synthetic point feature layer with attachments and editor tracking enabled. Configure server-side ownership access controls so users cannot update or delete other users' features, and keep the portal item private. Add `Name` and `Status` string fields and at least one feature template. Authorize only appropriate test accounts. Administrator roles can bypass ownership restrictions.
2. Register an ArcGIS OAuth application for the target HTTPS deployment URL. Use authorization-code flow with PKCE and register the exact redirect URI, including the GitHub Pages repository path and trailing slash. The browser client ID is public; do not put a client secret or token in the repository.
3. Set `clientId`, `portalUrl`, `layerUrl`, and the exact HTTPS `trustedOrigins` in `config.js`. The layer URL must end in `/FeatureServer/0`. Include the portal and service origins plus `https://geocode.arcgis.com` and `https://route.arcgis.com`. Values are published to every visitor. The layer remains protected by ArcGIS Online permissions, not by obscuring its URL.
4. Put the app files and `.github/workflows/pages.yml` in a GitHub repository. Under **Settings > Pages**, choose **GitHub Actions** as the source. Push to `main` or run the workflow manually. Wait for the deployment to finish and open its Pages URL. The workflow copies only the runtime files into the published site.
5. To host on another HTTPS web server, copy `index.html`, `styles.css`, `app.js`, `network.js`, `config.js`, and `help.html` together into the same directory. Serve JavaScript as modules with an appropriate JavaScript MIME type. Register the new exact OAuth redirect URI and verify service CORS, permissions, and behavior on that origin. Do not open the files directly using `file:`.
6. Sign in with an authorized synthetic-test account, create and edit test data, try synthetic photo and PDF attachments, geocode a test address, and check a route and cumulative 5- and 10-minute counts. Check browser location permission and sign-out. Verify privacy and ownership enforcement with a separate non-administrator account. Do not use the prototype operationally.

The app's built-in help explains day-to-day use and privacy. Network analysis submits the origin and test point coordinates to ArcGIS services; a current location is shared only after browser permission and subsequent requests. Counts fail closed if the service response or destination set is incomplete, and are limited to 1,000 destinations. ArcGIS may charge for successful or failed requests.

## Tests

From the repository root, run `python -m unittest discover -s fixtures -v` for the synthetic fixture checks. Run `python test_network.py` for mocked network behavior; this second test requires the Python `quickjs` package. These tests do not replace authenticated browser, editing, service-permission, or live network tests. See `fixtures/TEST_PLAN.md`.

The HTML pins the ArcGIS SDK entry point to a specific release and verifies its integrity; its imported modules are still loaded from Esri's CDN and are not individually integrity-pinned. The Content Security Policy limits resource origins but does not protect against a compromise of an allowed origin. Reassess this residual supply-chain risk before any production use. When upgrading the SDK, independently verify the new release and integrity hash, update both HTML pages, and retest. Deployments using other service origins must also update the policy in both pages deliberately.
