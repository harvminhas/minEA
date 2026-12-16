import type { MinEAObject, Relationship } from "@minea/types";
import assert from "node:assert/strict";
import { test } from "node:test";
import { describeLinkResult, directLinks, linkableApps, planLinks, splitAppNames, suggestApps } from "./capability-app-links.ts";

const obj = (id: string, type: string, name: string) => ({ id, type, name, properties: {} }) as unknown as MinEAObject;
const rel = (id: string, from: string, to: string, type = "supported_by") =>
  ({ id, type, from_object_id: from, to_object_id: to }) as unknown as Relationship;

const objects = [
  obj("a1", "application", "Salesforce"),
  obj("a2", "application", "SAP"),
  obj("a3", "cloud_service", "Azure Blob"),
  obj("c1", "capability", "Sales"),
  obj("p1", "person", "Sam"),
];
const apps = linkableApps(objects);
const byId = new Map(apps.map((app) => [app.id, app]));

test("linkableApps keeps applications and cloud services, sorted by name", () => {
  assert.deepEqual(apps.map((a) => a.name), ["Azure Blob", "Salesforce", "SAP"]);
});

test("splitAppNames reads lines, spreadsheet cells and bullets, dropping blanks and repeats", () => {
  assert.deepEqual(splitAppNames("Salesforce\r\nSAP\n\n  salesforce \tAzure Blob\n- Workday"), ["Salesforce", "SAP", "Azure Blob", "Workday"]);
  assert.deepEqual(splitAppNames("  One app  "), ["One app"]);
  assert.deepEqual(splitAppNames(" \n\t "), []);
});

test("planLinks matches names ignoring case, skips already linked and repeats, reports unknown names", () => {
  const plan = planLinks(["sap", "Salesforce", "SAP", "Workday", "azure blob"], apps, new Set(["a1"]));
  assert.deepEqual(plan.toLink.map((a) => a.id), ["a2", "a3"]);
  assert.deepEqual(plan.alreadyLinked, ["Salesforce"]);
  assert.deepEqual(plan.unknown, ["Workday"]);
});

test("directLinks lists only supported_by links from that record to an app, once per app", () => {
  const edges = [rel("r1", "c1", "a1"), rel("r2", "c1", "a1"), rel("r3", "c1", "p1"), rel("r4", "c2", "a2"), rel("r5", "c1", "a2", "depends_on"), rel("r6", "c1", "a3")];
  assert.deepEqual(directLinks(edges, "c1", byId).map((l) => l.relationship.id), ["r6", "r1"]);
});

test("suggestApps puts names that start with the text first and leaves out linked apps", () => {
  assert.deepEqual(suggestApps("a", apps, new Set()).map((a) => a.name), ["Azure Blob", "Salesforce", "SAP"]);
  assert.deepEqual(suggestApps("sa", apps, new Set(["a2"])).map((a) => a.name), ["Salesforce"]);
  assert.deepEqual(suggestApps("  ", apps, new Set()), []);
});

test("describeLinkResult", () => {
  assert.equal(describeLinkResult({ linked: 3, alreadyLinked: [], fromList: true }), "3 apps linked from a pasted list");
  assert.equal(describeLinkResult({ linked: 1, alreadyLinked: ["SAP"], fromList: false }), "1 app linked · 1 already linked");
  assert.equal(describeLinkResult({ linked: 0, alreadyLinked: [], fromList: false }), "");
});
