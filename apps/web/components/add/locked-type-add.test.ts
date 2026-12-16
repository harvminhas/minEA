import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildBatch, findExisting, planInputs, prepareRows, type EstateItem } from "../../lib/setup/add-plan.ts";
import { ADD_BOX_COPY, namesInBox } from "../../lib/setup/quick-add.ts";
import { savedAdded } from "../../lib/setup/add-cards.ts";

const src = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

const azurePlatform: EstateItem = {
  id: "az", type: "cloud_service", name: "Azure", owner: "", cost: "", lifecycle: "", category: "", catalogTool: "", vendor: "", renewal: "",
};

test("each Technology page opens the shared add box locked to its own type", () => {
  assert.match(src("components/mvp/InfraTables.tsx"), /<AppAddPanel origin="model" kind="platform"/);
  assert.match(src("components/mvp/InfraTables.tsx"), /<AppAddPanel origin="model" kind="server"/);
  assert.match(src("components/mvp/LocationsTable.tsx"), /<AppAddPanel origin="model" kind="location"/);
  assert.match(src("components/data/DataLayerList.tsx"), /<AppAddPanel origin="model" kind="data_store"/);
  assert.match(src("components/mvp/ModelScreen.tsx"), /<AppAddPanel origin="model"/);
  const panel = src("components/add/AppAddPanel.tsx");
  assert.doesNotMatch(panel, /nextPreset|kindLocked|setKindChoice/, "no quiet switch to another type");
  assert.match(panel, /add-platform-note/);
  for (const file of ["components/add/AddFlow.tsx", "components/mvp/InfraTables.tsx", "components/mvp/LocationsTable.tsx", "components/mvp/EstateViews.tsx"]) {
    assert.doesNotMatch(src(file), /AnywhereAdd|Not sure\?/, `${file} no longer has the type-picker box`);
  }
});

test("box copy is tailored per type and names no other type", () => {
  assert.equal(ADD_BOX_COPY.platform.button, "Add platforms");
  assert.equal(ADD_BOX_COPY.server.button, "Add servers");
  assert.equal(ADD_BOX_COPY.location.button, "Add locations");
  assert.equal(ADD_BOX_COPY.data_store.button, "Add data stores");
  assert.doesNotMatch(ADD_BOX_COPY.app.placeholder, /server/);
  assert.equal(namesInBox("Azure\nAWS\tSalesforce Platform, VMware"), 4);
});

test("Applications: a platform-looking name stays an app, even when a platform has that name", () => {
  const rows = prepareRows("Azure", "app", [azurePlatform]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.kind, "app");
  assert.equal(rows[0]!.existing, null);
  assert.equal(findExisting({ input: "Azure", tool: null }, "platform", [azurePlatform])?.id, "az");
  const batch = buildBatch(planInputs(rows), [azurePlatform]);
  assert.deepEqual(batch.creates.map((c) => c.type), ["application"]);
});

test("platforms, servers, locations and data stores save as their own type; pasted lists split", () => {
  const want: Record<string, string> = { platform: "cloud_service", server: "model", location: "location", data_store: "data_store" };
  for (const [kind, type] of Object.entries(want)) {
    const rows = prepareRows("One\nTwo\tThree", kind as "platform", []);
    assert.equal(rows.length, 3, kind);
    assert.ok(rows.every((row) => row.kind === kind), kind);
    const batch = buildBatch(planInputs(rows), []);
    assert.deepEqual(batch.creates.map((c) => c.type), [type, type, type], kind);
  }
});

test("a data store card saves its store type and data domain", () => {
  const rows = planInputs(prepareRows("Customer database", "data_store", [])).map((row) => ({ ...row, storeType: "data_warehouse", dataDomainId: "dom-1" }));
  const batch = buildBatch(rows, []);
  assert.deepEqual(batch.creates[0]!.properties, { store_type: "data_warehouse", data_domain_id: "dom-1" });
  assert.match(src("components/add/AddCards.tsx"), /data-testid="store-type"/);
  assert.match(src("components/add/AddCards.tsx"), /data-testid="store-domain"/);
});

test("the saved line uses the type's own word", () => {
  assert.equal(savedAdded(["AWS", "VMware"], ["platform", "platform"]), "Added 2 platforms: AWS, VMware.");
  assert.equal(savedAdded(["Head office"], ["location"]), "Added 1 location: Head office.");
  assert.equal(savedAdded(["Zoom"]), "Added 1 app: Zoom.");
});
