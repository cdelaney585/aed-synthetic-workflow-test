const ids = [
  "authButton", "userName", "mapContainer", "status", "errorMessage",
  "errorAlert", "originAddress", "geocodeButton", "locationButton",
  "countButton", "countFive", "countTen", "resultList", "editorContainer",
  "routeStatus", "helpLink"
];
const ui = Object.fromEntries(ids.map((id) => [id, document.getElementById(id)]));

let config;
let network;
let sdk;
let identity;
let layer;
let mapElement;
let editor;
let origin;
let operation;
let generation = 0;
let signedIn = false;
let busy = false;

function message(text) {
  ui.status.textContent = text;
}

function error(text) {
  ui.errorMessage.textContent = text;
  ui.errorAlert.hidden = false;
}

function clearError() {
  ui.errorMessage.textContent = "";
  ui.errorAlert.hidden = true;
}

function controls() {
  const ready = signedIn && !busy;
  ui.authButton.disabled = !identity || (busy && !signedIn);
  ui.authButton.textContent = signedIn ? "Sign out" : "Sign in";
  ui.originAddress.disabled = !ready;
  ui.geocodeButton.disabled = !ready;
  ui.locationButton.disabled = !ready;
  ui.countButton.disabled = !ready || !origin;
}

function resetResults() {
  ui.countFive.textContent = "—";
  ui.countTen.textContent = "—";
  ui.resultList.replaceChildren();
  ui.routeStatus.textContent = "";
  if (mapElement?.view) mapElement.view.graphics.removeAll();
}

function cancelOperation() {
  generation += 1;
  operation?.abort();
  operation = null;
}

function clearSession() {
  cancelOperation();
  signedIn = false;
  busy = false;
  origin = null;
  layer = null;
  ui.originAddress.value = "";
  resetResults();
  editor?.remove();
  editor = null;
  mapElement?.remove();
  mapElement = null;
  ui.userName.textContent = "";
  controls();
}

function validateConfig(value) {
  if (!value || typeof value.clientId !== "string" || !value.clientId.trim() ||
      !Array.isArray(value.trustedOrigins) || !value.trustedOrigins.length) {
    throw new Error("Missing required public configuration.");
  }
  const origins = new Set(value.trustedOrigins.map((entry) => {
    const url = new URL(entry);
    if (url.protocol !== "https:" || url.origin !== entry || url.username || url.password) {
      throw new Error("Trusted origins must be canonical HTTPS origins.");
    }
    return url.origin;
  }));
  function secureUrl(input, label) {
    if (typeof input !== "string") throw new Error(`${label} is missing.`);
    const url = new URL(input);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
        !origins.has(url.origin) || /%|\/\//.test(url.pathname)) {
      throw new Error(`${label} must be an HTTPS URL on a trusted origin, without credentials or parameters.`);
    }
    return url;
  }
  const portal = secureUrl(value.portalUrl, "Portal URL");
  const service = secureUrl(value.layerUrl, "Layer URL");
  if (!/\/FeatureServer\/0$/.test(service.pathname)) {
    throw new Error("Layer URL must identify exactly FeatureServer/0.");
  }
  return { ...value, portalUrl: portal.href.replace(/\/$/, ""), layerUrl: service.href };
}

async function validatePrivateLayer(featureLayer) {
  const serviceUrl = config.layerUrl.replace(/\/0$/, "");
  const response = await sdk.request(serviceUrl, { query: { f: "json" }, responseType: "json" });
  const tracking = response.data?.editorTrackingInfo;
  if (!tracking || tracking.enableEditorTracking !== true ||
      tracking.enableOwnershipAccessControl !== true ||
      tracking.allowOthersToUpdate !== false || tracking.allowOthersToDelete !== false) {
    throw new Error("The service must enforce editor tracking and owner-only update/delete permissions.");
  }
  const itemId = response.data?.serviceItemId;
  if (!/^[a-f0-9]{32}$/i.test(itemId || "")) {
    throw new Error("Cannot verify that the configured layer belongs to a private portal item.");
  }
  const item = new sdk.PortalItem({ id: itemId, portal: { url: config.portalUrl } });
  await item.load();
  if (item.access !== "private" || !item.url ||
      item.url.replace(/\/$/, "") !== serviceUrl) {
    throw new Error("The configured service is not the expected private portal item.");
  }
  await featureLayer.load();
  if (featureLayer.geometryType !== "point") {
    throw new Error("The synthetic test layer must be a point layer.");
  }
  if (!featureLayer.fields.some((field) => field.name === "Name") ||
      !featureLayer.fields.some((field) => field.name === "Status")) {
    throw new Error("The test layer must contain Name and Status fields.");
  }
}

async function openSession(credential, current) {
  const candidate = new sdk.FeatureLayer({ url: config.layerUrl });
  await validatePrivateLayer(candidate);
  if (current !== generation) return;
  const templates = [
    ...(candidate.templates || []),
    ...(candidate.types || []).flatMap((type) => type.templates || [])
  ];
  for (const template of templates) {
    if (!template.prototype) throw new Error("A feature template is missing its defaults.");
    template.prototype.attributes = {
      ...template.prototype.attributes,
      Name: "SYNTHETIC TEST RECORD",
      Status: "SYNTHETIC TEST ONLY - NOT VERIFIED"
    };
  }
  if (!templates.length) throw new Error("A feature template is required for synthetic record creation.");
  const map = new sdk.Map({ basemap: "streets-vector", layers: [candidate] });
  const element = document.createElement("arcgis-map");
  element.id = "syntheticMap";
  element.map = map;
  element.spatialReference = { wkid: 3857 };
  element.center = [0, 0];
  element.zoom = 2;
  ui.mapContainer.replaceChildren(element);
  mapElement = element;
  await element.viewOnReady();
  if (current !== generation) return;
  if (candidate.fullExtent) {
    element.view.goTo(candidate.fullExtent).catch(() => {});
  }
  layer = candidate;
  editor = document.createElement("arcgis-editor");
  editor.referenceElement = element;
  const editableFields = ["Name", "Status", "FacilityID", "Notes", "SiteType",
    "RoadReference", "AccessNotes", "PhotoFile", "DocumentFile"];
  editor.layerInfos = [{
    layer: candidate,
    formTemplate: new sdk.FormTemplate({
      title: "Synthetic test record",
      description: "Synthetic data only. Name and status identify test records. Service owners and administrators may bypass owner-only restrictions.",
      supportsAttachmentElements: true,
      expressionInfos: [{ name: "test-label-locked", expression: "false", returnType: "boolean" }],
      elements: [...editableFields.filter((name) => candidate.fields.some((field) => field.name === name))
        .map((fieldName) => ({
          type: "field", fieldName,
          ...(["Name", "Status"].includes(fieldName) ? { editableExpression: "test-label-locked" } : {})
        })), new sdk.AttachmentElement({
          label: "Synthetic documents and images",
          input: new sdk.AttachmentInput({
            attachmentAssociationType: "any",
            inputTypes: [new sdk.DocumentInput(), new sdk.ImageInput()]
          })
        })]
    })
  }];
  ui.editorContainer.replaceChildren(editor);
  candidate.on("edits", () => {
    if (candidate !== layer) return;
    cancelOperation();
    busy = false;
    resetResults();
    controls();
    message("Test records changed. Recalculate to refresh results.");
  });
  signedIn = true;
  ui.userName.textContent = credential.userId || "Signed in";
  message("Signed in. Synthetic test data only—not for emergency use.");
  controls();
}

async function signIn() {
  busy = true;
  controls();
  clearError();
  const current = ++generation;
  try {
    message("Signing in…");
    const credential = await identity.getCredential(`${config.portalUrl}/sharing`);
    await openSession(credential, current);
  } catch (e) {
    if (current === generation) {
      clearSession();
      identity.destroyCredentials();
      error(`Sign-in or layer access failed: ${e.message || "Unknown error"}`);
      message("Signed out. Synthetic test data only—not for emergency use.");
    }
  } finally {
    if (current === generation) {
      busy = false;
      controls();
    }
  }
}

function signOut() {
  clearSession();
  identity.destroyCredentials();
  clearError();
  message("Signed out locally. Close the browser or sign out of your portal to end the portal session.");
}

function begin() {
  cancelOperation();
  operation = new AbortController();
  busy = true;
  controls();
  clearError();
  return { current: generation, signal: operation.signal };
}

function finish(current) {
  if (current === generation) {
    operation = null;
    busy = false;
    controls();
  }
}

function setOrigin(point, label) {
  origin = { longitude: point.longitude, latitude: point.latitude };
  resetResults();
  message(`${label} set. Synthetic testing only—not for emergency use.`);
}

async function geocode() {
  const address = ui.originAddress.value.trim();
  if (!address) return error("Enter a synthetic test address.");
  origin = null;
  resetResults();
  const { current, signal } = begin();
  try {
    message("Finding test address…");
    const point = await network.geocodeOrigin(config, address, { signal });
    if (current === generation) {
      const accepted = confirm(`Use this synthetic test address?\n${point.address}\nMatch score: ${point.score}/100\n\nFor testing only; not emergency use.`);
      if (accepted) setOrigin(point, point.address);
      else message("Address not confirmed. Choose another synthetic test origin.");
    }
  } catch (e) {
    if (current === generation) error(`Address unavailable: ${e.message || "Unknown error"}`);
  } finally {
    finish(current);
  }
}

async function locate() {
  if (!navigator.geolocation) return error("Geolocation is not available in this browser.");
  if (!confirm("Your device's real location will be used and sent to routing services. Use only a location approved for synthetic testing, never for an emergency. Continue?")) return;
  origin = null;
  resetResults();
  const { current } = begin();
  message("Requesting device location…");
  try {
    const position = await new Promise((resolve, reject) =>
      navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 15000, maximumAge: 0 }));
    if (current === generation) setOrigin(position.coords, "Device location");
  } catch (e) {
    if (current === generation) {
      message("Device location unavailable. Choose a synthetic test origin.");
      error(`Location unavailable: ${e.message || "Permission denied or position unavailable"}`);
    }
  } finally {
    finish(current);
  }
}

async function destinations(signal) {
  const query = layer.createQuery();
  query.where = "1=1";
  const objectIds = await layer.queryObjectIds(query, { signal });
  if (!Array.isArray(objectIds)) throw new Error("The layer did not return a complete object ID list.");
  if (!Number.isInteger(network.MAX_ANALYSIS_DESTINATIONS) ||
      objectIds.length > network.MAX_ANALYSIS_DESTINATIONS) {
    throw new Error("The number of test features exceeds the supported analysis limit; no partial counts are shown.");
  }
  if (!objectIds.length) return [];
  const features = [];
  for (let index = 0; index < objectIds.length; index += 100) {
    const batch = objectIds.slice(index, index + 100);
    const featureQuery = layer.createQuery();
    featureQuery.objectIds = batch;
    featureQuery.outFields = [layer.objectIdField, "Name", "Status"];
    featureQuery.outSpatialReference = { wkid: 4326 };
    featureQuery.returnGeometry = true;
    const result = await layer.queryFeatures(featureQuery, { signal });
    if (result.exceededTransferLimit || result.features.length !== batch.length) {
      throw new Error("Not all test features could be retrieved; no partial counts are shown.");
    }
    features.push(...result.features);
  }
  const seen = new Set();
  const expected = new Set(objectIds.map(String));
  if (expected.size !== objectIds.length) throw new Error("The layer returned duplicate object IDs.");
  return features.map((feature) => {
    const id = feature.attributes[layer.objectIdField];
    const { longitude, latitude } = feature.geometry || {};
    if (id == null || seen.has(String(id)) || !expected.has(String(id)) ||
        !Number.isFinite(longitude) || !Number.isFinite(latitude) ||
        Math.abs(longitude) > 180 || Math.abs(latitude) > 90) {
      throw new Error("A test feature has an invalid ID or location; no partial counts are shown.");
    }
    seen.add(String(id));
    return {
      id, longitude, latitude,
      name: String(feature.attributes.Name || "Unnamed synthetic record"),
      status: String(feature.attributes.Status || "Status not supplied")
    };
  });
}

async function analyze() {
  if (!origin || !layer) return;
  resetResults();
  const { current, signal } = begin();
  try {
    message("Calculating travel times for synthetic test features…");
    const points = await destinations(signal);
    if (current !== generation) return;
    if (points.length && !confirm(`Analyze ${points.length} synthetic test records? Estimated OD cost: ${(points.length * 0.0005).toFixed(4)} credits, excluding geocoding and routes. Actual rates may differ; failed or cancelled requests may incur charges.`)) {
      message("Analysis cancelled. No counts calculated.");
      return;
    }
    const analysis = await network.analyzeReachability(config, origin, points, {
      signal,
      onProgress: ({ completed, total, estimatedCredits }) => {
        if (current === generation) {
          message(`Analyzing test records: ${completed}/${total} complete. Estimated OD cost: ${estimatedCredits} credits; failed requests may incur charges.`);
        }
      }
    });
    if (current !== generation) return;
    ui.countFive.textContent = String(analysis.within5);
    ui.countTen.textContent = String(analysis.within10);
    for (const result of analysis.results) {
      const point = points.find((p) => String(p.id) === String(result.id));
      if (!point) throw new Error("Analysis returned an unexpected feature.");
      const item = document.createElement("div");
      item.className = "result-item";
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = `${point.name} — ${point.status} — ${result.minutes.toFixed(1)} min; show test route`;
      button.addEventListener("click", () => showRoute(point));
      item.append(button);
      ui.resultList.append(item);
    }
    message(`${analysis.total} test features analyzed. ${analysis.caveat || ""} ${analysis.creditCaveat || ""} Not for emergency use.`);
  } catch (e) {
    if (current === generation) {
      resetResults();
      message("Analysis unavailable. Not for emergency use.");
      error(`Counts unavailable: ${e.message || "Unknown error"}`);
    }
  } finally {
    finish(current);
  }
}

async function showRoute(destination) {
  if (!origin || !signedIn || busy) return;
  const { current, signal } = begin();
  ui.routeStatus.textContent = "Calculating test route…";
  mapElement.view.graphics.removeAll();
  try {
    const route = await network.routeToDestination(config, origin, destination, { signal });
    if (current !== generation) return;
    const graphic = new sdk.Graphic({
      geometry: { ...route.geometry, type: "polyline" },
      symbol: { type: "simple-line", color: "#b65c19", width: 4 }
    });
    mapElement.view.graphics.add(graphic);
    await mapElement.view.goTo(graphic).catch(() => {});
    if (current !== generation) return;
    ui.routeStatus.textContent = `Test route: ${route.minutes.toFixed(1)} minutes. ${route.caveat || ""} Not for emergency use. Directions: ${route.directions.join(" • ")}`;
  } catch (e) {
    if (current === generation) {
      ui.routeStatus.textContent = "Test route unavailable.";
      error(`Route unavailable: ${e.message || "Unknown error"}`);
    }
  } finally {
    finish(current);
  }
}

async function initialize() {
  if (ids.some((id) => !ui[id])) {
    throw new Error("The application page is missing required controls.");
  }
  controls();
  try {
    const loaded = await import("./config.js");
    config = validateConfig(loaded.config);
    network = await import("./network.js");
    if (!window.$arcgis?.import) throw new Error("ArcGIS SDK loader is unavailable.");
    const [esriConfig, IdentityManager, OAuthInfo, Map, FeatureLayer, PortalItem, request, Graphic,
      FormTemplate, AttachmentElement, AttachmentInput, DocumentInput, ImageInput] =
      await window.$arcgis.import([
        "@arcgis/core/config.js", "@arcgis/core/identity/IdentityManager.js",
        "@arcgis/core/identity/OAuthInfo.js", "@arcgis/core/Map.js",
        "@arcgis/core/layers/FeatureLayer.js", "@arcgis/core/portal/PortalItem.js",
        "@arcgis/core/request.js", "@arcgis/core/Graphic.js",
        "@arcgis/core/form/FormTemplate.js", "@arcgis/core/form/elements/AttachmentElement.js",
        "@arcgis/core/form/elements/inputs/attachments/AttachmentInput.js",
        "@arcgis/core/form/elements/inputs/attachments/DocumentInput.js",
        "@arcgis/core/form/elements/inputs/attachments/ImageInput.js"
      ]);
    sdk = { Map, FeatureLayer, PortalItem, request, Graphic,
      FormTemplate, AttachmentElement, AttachmentInput, DocumentInput, ImageInput };
    identity = IdentityManager;
    esriConfig.portalUrl = config.portalUrl;
    identity.registerOAuthInfos([new OAuthInfo({
      appId: config.clientId,
      portalUrl: config.portalUrl,
      flowType: "authorization-code",
      popup: false
    })]);
    busy = true;
    controls();
    message("Checking sign-in for the private synthetic test layer…");
    let credential;
    try {
      credential = await identity.checkSignInStatus(`${config.portalUrl}/sharing`);
    } catch {
      busy = false;
      controls();
      message("Sign in to access the private synthetic test layer. Not for emergency use.");
      return;
    }
    try {
      const current = ++generation;
      await openSession(credential, current);
      if (current === generation) {
        busy = false;
        controls();
      }
    } catch (e) {
      clearSession();
      identity.destroyCredentials();
      error(`Layer access failed: ${e.message || "Unknown error"}`);
      message("Signed out. Synthetic test data only—not for emergency use.");
    }
  } catch (e) {
    identity = null;
    controls();
    error(`Configuration or SDK unavailable: ${e.message || "Unknown error"}`);
    message("Application unavailable. Not for emergency use.");
  }
}

if (ids.every((id) => ui[id])) {
  ui.authButton.addEventListener("click", () => signedIn ? signOut() : signIn());
  ui.geocodeButton.addEventListener("click", geocode);
  ui.locationButton.addEventListener("click", locate);
  ui.countButton.addEventListener("click", analyze);
  ui.originAddress.addEventListener("input", () => {
    cancelOperation();
    busy = false;
    origin = null;
    resetResults();
    controls();
  });
  initialize();
} else {
  console.error("The application page is missing required controls.");
}
