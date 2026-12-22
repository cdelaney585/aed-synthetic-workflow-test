# AED prototype fixture test plan

## Scope and guardrails

Use only `aed_features.json` and the two synthetic attachments in this directory. The three points and all descriptive content are invented test fixtures near Redlands, California. They do not assert AED existence, availability, access, ownership, or a verified road position. Road references and coordinates are approximate fixture inputs, not navigation guidance or authoritative map/network truth. Do not query or edit production services, contact sites, dispatch responders, or use these records operationally.

## Data and route/drive-count behavior

- Load the ArcGIS FeatureSet as test input; confirm its declared WKID is 4326 (x = longitude, y = latitude) and retain all three destination features, including any destination with missing route results.
- Define the origin, driving-time mode, time/network snapshot, and inclusion rule before a count is interpreted. Do not substitute straight-line distance for network travel time or claim a result without a specified routing source.
- Exercise directionality with separate origin-to-destination and destination-to-origin requests. Do not assume equal times; counts should follow the explicitly selected direction.
- Test inclusive thresholds using mocked travel times exactly 5 and 10 minutes, just below, and just above each boundary. Exactly 5 and 10 minutes are included in their respective cumulative counts. Keep those controlled expected values separate from live network estimates.
- Verify counts include every destination under the stated rule (not just the nearest, first page, or successful routes); separately report unreachable/failed routes rather than silently dropping them. State whether the count is unique destinations or route responses to avoid double counting. The ArcGIS direct origin-destination service limit is 10 destinations per request: enforce or batch that service limit without truncating the user's full destination set, and test the >10 case explicitly. If a batch contains an unreachable or incomplete point and the application contract rejects the whole result, verify an explicit failure with no misleading partial count; do not silently count only successful points.
- Validate configuration rejects untrusted routing/geocoding origins; the approved exact origins are `https://route.arcgis.com` and `https://geocode.arcgis.com`, and must be explicitly present in `config.trustedOrigins`. Include cancellation and route/geocode service-warning cases.
- Never invent network travel truth for these coordinates. For integration testing, use a clearly identified approved routing source and record its configuration/result date; absent that, use mocked responses and make no real-world count claim.

## Privacy, ownership, attachments, and editor permissions

- Confirm only synthetic fixture data is loaded; no names, personal contact details, access codes, schedules, protected-site details, or real facility assertions appear in feature attributes, attachments, logs, or screenshots.
- Confirm target test layer/service ownership and authorization before upload; verify a test-only destination and an authorized editor account. Do not upload to a production layer.
- With read-only and unauthorized accounts, verify create/update/delete and attachment operations are denied. With the approved test editor, verify only permitted edits succeed and ownership/sharing settings remain unchanged.
- Attach the synthetic PNG and PDF, check attachment names/content and linkage to each intended feature, then test missing, malformed, oversized, duplicate, and rejected attachment responses. No real photos/documents are included.

## Failure cases and evidence/screenshots

- Exercise malformed FeatureSet JSON, missing required fields, duplicate FacilityID, invalid geometry/WKID, out-of-area coordinates, upload timeout, partial feature failure, route-service unavailable, no-route response, permission denied, and attachment failure. Check clear errors, no silent partial-success interpretation, and safe retry/idempotency behavior.
- Capture screenshots only from an isolated test layer populated with these fixtures and a test account. Show synthetic labels and test outcomes, not real maps/records, personal data, tokens, service URLs containing credentials, or account details. Redact incidental UI identity; store evidence only in the approved test evidence location and remove it when no longer needed.
- Record test environment, role, input fixture IDs, mocked versus approved live routing mode, threshold convention, expected/actual result, and pass/fail. Never use a screenshot as proof that an AED is real or available.

## Focused local fixture checks

Run from this directory with Python 3 standard library only:

```powershell
python -m unittest -v test_aed_fixtures.py
```

The checks assert exact feature records/schema, unique synthetic IDs, Redlands-area coordinate bounds and WKID, and PNG/PDF signatures and basic structure. They do not perform network calls or upload anything.

## Implementation validation status supplied for this fixture plan

A separate isolated mocked validation of `network.js` covers inclusive 5/10-minute boundaries, directed origins, bad or missing destinations, service warnings, more than 10 destinations, trusted origins, cancellation, and route/geocode failures. An authenticated live solve from a test address returned 1 of 3 synthetic records within 5 minutes and 3 within 10 minutes; these are service estimates, not independent ground truth. These checks are separate from the local fixture unit tests above. ArcGIS's direct OD request limit is 10 destinations; the app batches requests and rejects sets exceeding its 1,000-destination safety limit. Any unreachable or incomplete point causes the whole OD result to be rejected rather than presenting a partial count.
