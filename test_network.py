"""Run with python test_network.py; requires the quickjs Python package."""

import pathlib
import unittest

import quickjs


class NetworkBatchTests(unittest.TestCase):
    def test_synthetic_batches(self):
        source = pathlib.Path(__file__).with_name("network.js").read_text(encoding="utf-8")
        # Evaluate the browser module in isolation; only its export declarations
        # are removed so the tests can call the same functions in QuickJS.
        source = source.replace("export async function ", "async function ")
        source = source.replace("export function ", "function ").replace("export const ", "const ")
        context = quickjs.Context()
        context.eval(
            r"""
            class URL {
              constructor(value) {
                const match = /^(https?):\/\/([^\/?#]+)([^?#]*)(\?[^#]*)?(#.*)?$/.exec(value);
                if (!match) throw Error("Invalid URL");
                this.protocol = match[1] + ":";
                this.origin = match[1] + "://" + match[2];
                this.username = this.password = "";
                this.search = match[4] || "";
                this.hash = match[5] || "";
              }
            }
            class DOMException extends Error {
              constructor(message, name) { super(message); this.name = name; }
            }
            """
        )
        context.eval(source)
        context.eval(
            r"""
            let outcome = "pending";
            const config = { trustedOrigins: ["https://route.arcgis.com"] };
            const origin = { longitude: -117.2, latitude: 34.05 };
            const points = Array.from({ length: 25 }, (_, i) => ({
              id: `record-${100 + i}`, longitude: -120 + i / 100, latitude: 34
            }));
            const timeFor = i => [5, 10, 10.0001, 5.0001, 0][i % 5];
            const mode = {
              name: "Driving Time", type: "AUTOMOBILE", timeAttributeName: "TravelTime",
              impedanceAttributeName: "TravelTime", restrictionAttributeNames: ["Driving an Automobile"]
            };
            const observedWarning = 'Network elements with avoid-restrictions are traversed in the output (restriction attribute names: "Through Traffic Prohibited").';
            const assert = (condition, message) => {
              if (!condition) throw Error(message);
            };
            const rejects = async (fn, fragment) => {
              let error;
              try { await fn(); } catch (caught) { error = caught; }
              assert(error && error.message.includes(fragment), `Expected rejection: ${fragment}`);
            };
            let scenario = "ok";
            let routeScenario = "ok";
            let solves = [];
            let active = 0;
            let maxActive = 0;
            function reset(next) { scenario = next; solves = []; active = 0; maxActive = 0; }
            const located = n => ({
              features: Array.from({ length: n }, (_, i) => ({
                attributes: { ObjectID: i + 1, Status: 0 }
              }))
            });
            globalThis.window = { $arcgis: { import: async path => {
              assert(path === "@arcgis/core/request.js", "SDK request import");
              return async (url, options) => {
                assert(options.method === "post", "POST required");
                if (url.endsWith("/retrieveTravelModes")) return { data: { supportedTravelModes: [mode] } };
                if (url.endsWith("/Route_World/solve")) {
                  assert(options.query.preserveObjectID === true &&
                    options.query.ignoreInvalidLocations === false, "Route identity and locations");
                  const stops = located(2);
                  stops.features.forEach((f, i) => { f.attributes.Sequence = i + 1; });
                  const data = {
                    messages: [{ type: 50, code: -2147200756, description: observedWarning }],
                    stops, routes: { spatialReference: { wkid: 4326 }, features: [{
                      attributes: { StopCount: 2, FirstStopID: 1, LastStopID: 2, Total_TravelTime: 5 },
                      geometry: { paths: [[[-117.2, 34.05], [-117.19, 34.06]]] }
                    }] },
                    directions: [{ features: [{ attributes: { text: "Drive" } }] }]
                  };
                  if (routeScenario === "noWarning") data.messages = [];
                  if (routeScenario === "unknown") data.messages.push({ type: 50, code: 123, description: "unknown" });
                  if (routeScenario === "spoofed") data.messages[0].description += " Additional warning.";
                  if (routeScenario === "wrongSeverity") data.messages[0].type = 100;
                  if (routeScenario === "missingCode") delete data.messages[0].code;
                  if (routeScenario === "incompleteStops") data.stops.features[1].attributes.Status = 5;
                  if (routeScenario === "reverse") data.stops.features[1].attributes.Sequence = 1;
                  if (routeScenario === "partialRoute") data.routes.features[0].attributes.StopCount = 1;
                  if (routeScenario === "missingDirections") data.directions = [];
                  if (routeScenario === "malformedGeometry") data.routes.features[0].geometry.paths = [[[null, 34]]];
                  if (routeScenario === "solveFailed") data.solveSucceeded = false;
                  return { data };
                }
                assert(url.endsWith("/solveODCostMatrix"), "Unexpected service request");
                active++;
                maxActive = Math.max(maxActive, active);
                await Promise.resolve();
                active--;
                const q = options.query;
                const input = JSON.parse(q.destinations).features;
                const starting = JSON.parse(q.origins).features;
                assert(input.length <= 10 && starting.length === 1, "Batch and origin size");
                assert(starting[0].geometry.x === origin.longitude, "Origin must not be reversed");
                assert(q.defaultCutoff === "null" && q.defaultTargetDestinationCount === "null",
                  "No cutoff or target count");
                assert(q.ignoreInvalidLocations === false, "Invalid locations rejected");
                solves.push(input);
                const batch = solves.length;
                const row = {};
                for (const feature of input) {
                  const index = Math.round((feature.geometry.x + 120) * 100);
                  row[String(feature.attributes.ObjectID)] = [timeFor(index)];
                }
                const data = {
                  messages: [], origins: located(1), destinations: located(input.length),
                  odCostMatrix: { costAttributeNames: ["TravelTime"], 1: row }
                };
                if (batch === 2 && scenario === "partial") delete row[String(input.length)];
                if (batch === 2 && scenario === "malformed") row["1"] = [null];
                if (batch === 2 && scenario === "unlocated") data.destinations.features[0].attributes.Status = 1;
                if (batch === 2 && scenario === "warning") data.messages = [{ type: "esriJobMessageTypeWarning" }];
                if (batch === 2 && scenario === "avoid-warning") {
                  data.messages = [{ type: 50, code: -2147200756, description: observedWarning }];
                }
                if (batch === 2 && scenario === "error") throw Error("Synthetic service failure");
                return { data };
              };
            } } };
            (async () => {
              const progress = [];
              reset("ok");
              const result = await analyzeReachability(config, origin, points, {
                onProgress: event => progress.push(event)
              });
              assert(solves.length === 3 && solves.map(x => x.length).join(",") === "10,10,5", "All batches");
              assert(maxActive === 1, "Batches must be sequential");
              assert(result.total === 25 && result.within5 === 10 && result.within10 === 20, "Inclusive thresholds");
              assert(result.results.every((r, i) => r.id === points[i].id && r.minutes === timeFor(i)),
                "Stable original IDs and exact travel times");
              assert(progress.map(x => x.completed).join(",") === "0,10,20,25", "Progress sequence");
              assert(progress.every(x => x.total === 25 && x.batches === 3 &&
                x.estimatedCredits === 25 * 0.0005 && !("within5" in x)), "Progress and cost contract");
              assert(result.estimatedCredits === 25 * 0.0005 && result.creditCaveat.includes("cancelled"),
                "Credit estimate and caveat");
              for (const failure of ["partial", "malformed", "unlocated", "warning", "avoid-warning", "error"]) {
                reset(failure);
                const seen = [];
                await rejects(() => analyzeReachability(config, origin, points, {
                  onProgress: event => seen.push(event.completed)
                }), "batch 2 of 3 failed");
                assert(solves.length === 2 && seen.join(",") === "0,10", "Fail closed without later batches");
              }
              reset("ok");
              const maximum = Array.from({ length: 1000 }, (_, i) => ({
                id: i, longitude: -120, latitude: 34
              }));
              const full = await analyzeReachability(config, origin, maximum);
              assert(full.total === 1000 && full.within5 === 1000 && solves.length === 100,
                "The full client limit must be processed without truncation");
              reset("ok");
              await rejects(() => analyzeReachability(config, origin,
                Array.from({ length: 1001 }, (_, i) => ({ id: i, longitude: 0, latitude: 0 }))), "safety limit");
              assert(solves.length === 0, "Reject oversized input before requesting");
              await rejects(() => analyzeReachability(config, origin, [
                { id: 1, longitude: 0, latitude: 0 }, { id: "1", longitude: 0, latitude: 0 }
              ]), "unique");
              const signal = { aborted: false };
              reset("ok");
              await rejects(() => analyzeReachability(config, origin, points, {
                signal, onProgress: e => { if (e.batch === 1) signal.aborted = true; }
              }), "cancelled");
              assert(solves.length === 1, "Cancellation prevents later batches");
              const counts = countCumulative([{ minutes: 5 }, { minutes: 10 }, { minutes: 10.00001 }]);
              assert(counts.within5 === 1 && counts.within10 === 2 && counts.total === 3, "Boundary helper");
              routeScenario = "ok";
              const route = await routeToDestination(config, origin, points[0]);
              assert(route.minutes === 5 && route.directions[0] === "Drive" &&
                route.warnings.length === 1 && route.caveat.includes("Through Traffic Prohibited"),
                "Only the specific avoid-restriction warning is surfaced");
              routeScenario = "noWarning";
              assert((await routeToDestination(config, origin, points[0])).warnings.length === 0,
                "A complete route without warnings remains supported");
              for (const failure of ["unknown", "spoofed", "wrongSeverity", "missingCode",
                "incompleteStops", "reverse", "partialRoute", "missingDirections", "malformedGeometry", "solveFailed"]) {
                routeScenario = failure;
                await rejects(() => routeToDestination(config, origin, points[0]), "");
              }
              outcome = "PASS";
            })().catch(error => { outcome = error.stack || String(error); });
            """
        )
        while context.execute_pending_job():
            pass
        self.assertEqual(context.eval("outcome"), "PASS")


if __name__ == "__main__":
    unittest.main()
