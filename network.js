// All analysis inputs must be approved synthetic data. Results are not for emergencies.
const GEOCODER = "https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer";
const OD = "https://route.arcgis.com/arcgis/rest/services/World/OriginDestinationCostMatrix/NAServer/OriginDestinationCostMatrix_World";
const ROUTE = "https://route.arcgis.com/arcgis/rest/services/World/Route/NAServer/Route_World";
export const OD_BATCH_SIZE = 10;
// Client-side safety limit, not a direct-service limit. Exceeding it is an error.
export const MAX_ANALYSIS_DESTINATIONS = 1000;
const CAVEAT = "Synthetic prototype estimate only—not emergency guidance. Travel times depend on network data, snapping, restrictions and assumed traffic; they exclude AED access, availability and response time. Sequential batches are not an atomic network-data snapshot.";
const CREDIT_CAVEAT = "Estimated OD credits only: 0.0005 per input origin-destination pair at the published rate; rates may change. Geocoding and selected routes are excluded. Failed or cancelled requests may incur charges.";
const AVOID_TRAFFIC_DESCRIPTION = 'Network elements with avoid-restrictions are traversed in the output (restriction attribute names: "Through Traffic Prohibited").';
const AVOID_TRAFFIC_CAVEAT = 'ArcGIS reports traversal of network elements marked to avoid for "Through Traffic Prohibited"; actual restrictions must be verified.';

function checkOrigin(config, endpoint) {
  const url = new URL(endpoint);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
      !Array.isArray(config?.trustedOrigins) || !config.trustedOrigins.includes(url.origin)) {
    throw new Error(`The required HTTPS service origin ${url.origin} is not explicitly trusted.`);
  }
}

function checkPoint(point, label) {
  if (!point || !Number.isFinite(point.longitude) || !Number.isFinite(point.latitude) ||
      Math.abs(point.longitude) > 180 || Math.abs(point.latitude) > 90) {
    throw new Error(`${label} must have valid WGS84 longitude and latitude numbers.`);
  }
}

function abortIfNeeded(signal) {
  if (signal?.aborted) throw new DOMException("Operation cancelled.", "AbortError");
}

async function request(config, url, query, signal) {
  checkOrigin(config, url);
  abortIfNeeded(signal);
  if (!window.$arcgis?.import) throw new Error("ArcGIS Maps SDK 5.2 is not loaded.");
  const esriRequest = await window.$arcgis.import("@arcgis/core/request.js");
  abortIfNeeded(signal);
  // SDK IdentityManager owns authentication; POST keeps inputs out of the URL.
  const response = await esriRequest(url, {
    method: "post", query: { f: "json", ...query }, responseType: "json",
    authMode: "auto", signal, timeout: 310000
  });
  abortIfNeeded(signal);
  const data = response?.data;
  if (!data || data.error) throw new Error(`ArcGIS service request failed: ${data?.error?.message || "empty response"}`);
  return data;
}

function ensureNoWarnings(data, allowAvoidTraffic = false) {
  if (data.solveSucceeded === false || data.exceededTransferLimit === true) {
    throw new Error("ArcGIS returned a failed or incomplete solve.");
  }
  if (data.messages !== undefined && !Array.isArray(data.messages)) {
    throw new Error("ArcGIS returned malformed messages; the solve may be incomplete.");
  }
  const warnings = [];
  for (const message of data.messages || []) {
    if (typeof message?.type === "string" &&
        /^(?:esriJobMessageTypeInformative|informative|info)$/i.test(message.type)) continue;
    if (allowAvoidTraffic && message?.type === 50 && message.code === -2147200756 &&
        message.description === AVOID_TRAFFIC_DESCRIPTION) {
      warnings.push(AVOID_TRAFFIC_CAVEAT);
      continue;
    }
    throw new Error("ArcGIS reported a warning or error; the solve may be incomplete.");
  }
  return warnings;
}

function featureSet(points) {
  return JSON.stringify({
    geometryType: "esriGeometryPoint", spatialReference: { wkid: 4326 },
    features: points.map((point, index) => ({
      geometry: { x: point.longitude, y: point.latitude },
      attributes: { ObjectID: index + 1, Name: String(index + 1) }
    }))
  });
}

function checkLocations(featureSetResult, expectedCount, label) {
  const features = featureSetResult?.features;
  if (!Array.isArray(features) || features.length !== expectedCount) {
    throw new Error(`ArcGIS returned incomplete ${label}; no counts can be reported.`);
  }
  const ids = new Set();
  for (const feature of features) {
    const attributes = feature?.attributes;
    const id = attributes?.ObjectID;
    if (!Number.isInteger(id) || id < 1 || id > expectedCount || ids.has(id) || attributes.Status !== 0) {
      throw new Error(`ArcGIS reported an unlocated, unreachable, or invalid ${label} point.`);
    }
    ids.add(id);
  }
}

async function drivingMode(config, signal) {
  const data = await request(config, `${OD}/retrieveTravelModes`, {}, signal);
  const modes = Array.isArray(data.supportedTravelModes)
    ? data.supportedTravelModes.filter(mode => mode.name === "Driving Time") : [];
  const mode = modes[0];
  if (modes.length !== 1 || mode.type !== "AUTOMOBILE" ||
      !["TravelTime", "Minutes"].includes(mode.timeAttributeName) ||
      mode.impedanceAttributeName !== mode.timeAttributeName ||
      !Array.isArray(mode.restrictionAttributeNames) ||
      !mode.restrictionAttributeNames.includes("Driving an Automobile")) {
    throw new Error("The service did not provide a verifiable time-based Driving Time mode.");
  }
  return mode;
}

/** Geocode a synthetic address. Caller must display and confirm the candidate. */
export async function geocodeOrigin(config, address, { signal } = {}) {
  if (typeof address !== "string" || !address.trim()) throw new Error("Enter a synthetic origin address.");
  const data = await request(config, `${GEOCODER}/findAddressCandidates`, {
    SingleLine: address.trim(), outSR: 4326, maxLocations: 1, forStorage: false
  }, signal);
  const candidate = data.candidates?.[0];
  const point = { longitude: candidate?.location?.x, latitude: candidate?.location?.y };
  checkPoint(point, "Geocoded origin");
  if (typeof candidate.address !== "string" || !Number.isFinite(candidate.score)) {
    throw new Error("The geocoder returned an incomplete candidate.");
  }
  return { ...point, address: candidate.address, score: candidate.score };
}

/** Inclusive, unrounded cumulative thresholds; invalid travel times are errors. */
export function countCumulative(results) {
  if (!Array.isArray(results)) throw new Error("Travel results must be an array.");
  let within5 = 0;
  let within10 = 0;
  for (const result of results) {
    if (!Number.isFinite(result?.minutes) || result.minutes < 0) throw new Error("Invalid travel time.");
    if (result.minutes <= 5) within5++;
    if (result.minutes <= 10) within10++;
  }
  return { within5, within10, total: results.length };
}

/**
 * Solve sequential direct-service batches of at most 10, all or nothing.
 * onProgress receives {completed,total,batch,batches,estimatedCredits}; it never
 * contains partial counts. The client safety limit is 1,000 destinations.
 */
export async function analyzeReachability(config, origin, destinations, { signal, onProgress } = {}) {
  checkOrigin(config, OD);
  abortIfNeeded(signal);
  checkPoint(origin, "Origin");
  if (!Array.isArray(destinations)) throw new Error("Destinations must be an array.");
  if (destinations.length > MAX_ANALYSIS_DESTINATIONS) {
    throw new Error(`The client safety limit is ${MAX_ANALYSIS_DESTINATIONS} destinations; no partial counts were calculated.`);
  }
  if (onProgress !== undefined && typeof onProgress !== "function") throw new Error("onProgress must be a function.");
  const ids = new Set();
  const points = destinations.map(destination => {
    checkPoint(destination, "Destination");
    const id = destination.id;
    if (!((typeof id === "string" && id.trim()) || (typeof id === "number" && Number.isFinite(id))) || ids.has(String(id))) {
      throw new Error("Every destination must have a unique nonempty ID.");
    }
    ids.add(String(id));
    return { id, longitude: destination.longitude, latitude: destination.latitude };
  });
  const start = { longitude: origin.longitude, latitude: origin.latitude };
  const total = points.length;
  const batches = Math.ceil(total / OD_BATCH_SIZE);
  const estimatedCredits = total * 0.0005;
  const progress = (completed, batch) => {
    abortIfNeeded(signal);
    onProgress?.({ completed, total, batch, batches, estimatedCredits });
    abortIfNeeded(signal);
  };
  progress(0, 0);
  if (!total) return { results: [], ...countCumulative([]), estimatedCredits, creditCaveat: CREDIT_CAVEAT, caveat: CAVEAT };
  const mode = await drivingMode(config, signal);
  const results = [];
  for (let offset = 0; offset < total; offset += OD_BATCH_SIZE) {
    const batch = points.slice(offset, offset + OD_BATCH_SIZE);
    const batchNumber = Math.floor(offset / OD_BATCH_SIZE) + 1;
    try {
      const data = await request(config, `${OD}/solveODCostMatrix`, {
        origins: featureSet([start]), destinations: featureSet(batch),
        travelMode: JSON.stringify(mode), outputType: "esriNAODOutputSparseMatrix",
        defaultTargetDestinationCount: "null", defaultCutoff: "null",
        ignoreInvalidLocations: false, returnOrigins: true, returnDestinations: true,
        returnEmptyResults: false
      }, signal);
      ensureNoWarnings(data);
      checkLocations(data.origins, 1, "origin");
      checkLocations(data.destinations, batch.length, "destination");
      const matrix = data.odCostMatrix;
      const names = matrix?.costAttributeNames;
      const costIndex = Array.isArray(names) ? names.indexOf(mode.timeAttributeName) : -1;
      const row = matrix?.["1"];
      if (costIndex < 0 || names.lastIndexOf(mode.timeAttributeName) !== costIndex ||
          !row || typeof row !== "object" || Array.isArray(row) ||
          Object.keys(row).length !== batch.length ||
          Object.keys(matrix).some(key => key !== "costAttributeNames" && key !== "1")) {
        throw new Error("ArcGIS returned an incomplete or ambiguous OD matrix.");
      }
      const batchResults = batch.map((destination, index) => {
        const costs = row[String(index + 1)];
        const minutes = Array.isArray(costs) ? costs[costIndex] : undefined;
        if (!Number.isFinite(minutes) || minutes < 0) {
          throw new Error("A destination is unreachable or missing a valid travel time.");
        }
        return { id: destination.id, minutes };
      });
      results.push(...batchResults);
    } catch (error) {
      if (error?.name === "AbortError" || signal?.aborted) {
        abortIfNeeded(signal);
        throw error;
      }
      throw new Error(`OD batch ${batchNumber} of ${batches} failed; no counts are available. Earlier requests may incur charges. ${error?.message || "Unknown service error."}`);
    }
    progress(results.length, batchNumber);
  }
  return { results, ...countCumulative(results), estimatedCredits, creditCaveat: CREDIT_CAVEAT, caveat: CAVEAT };
}

/** Route from origin to one destination, in that order. */
export async function routeToDestination(config, origin, destination, { signal } = {}) {
  checkOrigin(config, ROUTE);
  checkPoint(origin, "Origin");
  checkPoint(destination, "Destination");
  const mode = await drivingMode(config, signal);
  const data = await request(config, `${ROUTE}/solve`, {
    stops: featureSet([origin, destination]), travelMode: JSON.stringify(mode),
    findBestSequence: false, ignoreInvalidLocations: false, returnStops: true,
    returnRoutes: true, returnDirections: true, outputLines: "esriNAOutputLineTrueShape",
    preserveObjectID: true, outSR: 4326, returnEmptyResults: false
  }, signal);
  const warnings = ensureNoWarnings(data, true);
  checkLocations(data.stops, 2, "stop");
  const stops = data.stops.features;
  if (!stops.some(stop => stop.attributes.ObjectID === 1 && stop.attributes.Sequence === 1) ||
      !stops.some(stop => stop.attributes.ObjectID === 2 && stop.attributes.Sequence === 2)) {
    throw new Error("ArcGIS did not confirm the requested origin-to-destination stop order.");
  }
  const routes = data.routes?.features;
  const route = Array.isArray(routes) && routes.length === 1 ? routes[0] : null;
  const minutes = route?.attributes?.[`Total_${mode.timeAttributeName}`];
  const geometry = route?.geometry;
  const spatialReference = geometry?.spatialReference || data.routes?.spatialReference;
  const directions = Array.isArray(data.directions) && data.directions.length === 1
    ? data.directions[0]?.features?.map(feature => feature?.attributes?.text) : null;
  if (!Number.isFinite(minutes) || minutes < 0 || !Array.isArray(geometry?.paths) ||
      route?.attributes?.StopCount !== 2 || route.attributes.FirstStopID !== 1 ||
      route.attributes.LastStopID !== 2 || geometry.paths.length === 0 ||
      geometry.paths.some(path => !Array.isArray(path) || path.length < 2 ||
        path.some(point => !Array.isArray(point) || !Number.isFinite(point[0]) ||
          !Number.isFinite(point[1]) || Math.abs(point[0]) > 180 || Math.abs(point[1]) > 90)) ||
      (spatialReference?.wkid !== 4326 && spatialReference?.latestWkid !== 4326) ||
      !Array.isArray(directions) || directions.length === 0 ||
      directions.some(text => typeof text !== "string" || !text.trim())) {
    throw new Error("ArcGIS returned an incomplete route or directions.");
  }
  return {
    geometry: { ...geometry, spatialReference: { wkid: 4326 }, type: "polyline" },
    directions, minutes, warnings, caveat: [CAVEAT, ...warnings].join(" ")
  };
}
