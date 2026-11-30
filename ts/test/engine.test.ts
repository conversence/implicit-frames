// Edge cases the fixtures don't cover: cycles, unfetchable records, literals, repeated ingest.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Parser, Store, DataFactory } from "n3";
import { Engine, NotASubframe, StoreResolver, loadRuleTable } from "../src/index.ts";

const { namedNode } = DataFactory;
const HERE = dirname(fileURLToPath(import.meta.url));
const evidenceRules = loadRuleTable(
  JSON.parse(readFileSync(join(HERE, "../../rules/evidence.rules.json"), "utf8")),
);
const D = "http://example.org/frames/data/";

function engineFor(ttl: string, rules = evidenceRules) {
  const store = new Store(new Parser().parse(ttl));
  return { store, engine: new Engine(rules, new StoreResolver(store)) };
}

const PREFIXES = `
@prefix dct: <http://purl.org/dc/terms/> .
@prefix dgb: <https://discoursegraphs.com/schema/dg_base#> .
@prefix mira: <http://purl.org/mira-science/mira#> .
@prefix ex: <http://example.org/ex#> .
@prefix : <${D}> .
`;

const cyclic = loadRuleTable({
  format: "implicit-frames-rules/0",
  prefixes: { ex: "http://example.org/ex#" },
  rules: [
    {
      key: "a", domain: { types: ["ex:X"] }, slot: "ex:a",
      variants: [{ trigger: "ex:aRule", type: "ex:A" }],
      bindings: [
        { property: "ex:p", path: ["ex:b"], cascade: true },
        { property: "ex:self", path: ["ex:a", "ex:self"] },
      ],
    },
    {
      key: "b", domain: { types: ["ex:X"] }, slot: "ex:b",
      variants: [{ trigger: "ex:bRule", type: "ex:B" }],
      bindings: [{ property: "ex:q", path: ["ex:a"], cascade: true }],
    },
  ],
});

test("cascade cycle terminates, and a binding that reads itself yields nothing", async () => {
  const { engine } = engineFor(`${PREFIXES} <${D}X#it> a ex:X .`, cyclic);
  const r = await engine.materialize(namedNode(`${D}X#a`));
  assert.deepEqual(engine.materialized().map((n) => n.value).sort(), [`${D}X#a`, `${D}X#b`]);
  assert.equal(r.triggers.length, 2);
  const got = await engine.get(namedNode(`${D}X#a`), namedNode("http://example.org/ex#self"));
  assert.deepEqual(got.values, []);
});

test("a where-path to a record the resolver cannot fetch: the rule does not apply", async () => {
  const { engine } = engineFor(`${PREFIXES}
    <${D}L#it> a mira:supports ; dgb:source <${D}Missing#it> ; dgb:destination :C .`);
  await assert.rejects(engine.materialize(namedNode(`${D}L#recontextualization`)), NotASubframe);
});

test("a literal that looks like a canonical IRI is not a reference", async () => {
  const { store, engine } = engineFor(`${PREFIXES}
    <${D}E#it> a mira:Evidence ; dct:title "t" .
    :x dct:title "${D}E#observationStatement" .`);
  await engine.ingest(store.getQuads(null, null, null, null));
  assert.deepEqual(engine.materialized(), []);
});

test("ingesting the same data twice yields no new triggers", async () => {
  const { store, engine } = engineFor(`${PREFIXES}
    <${D}E#it> a mira:Evidence ; dct:title "t" .
    :K mira:opposes <${D}E#interpretationLink> .`);
  const quads = store.getQuads(null, null, null, null);
  const first = await engine.ingest(quads);
  // interpretationLink cascades to its required source, the observation statement.
  assert.equal(first.triggers.length, 2);
  const second = await engine.ingest(quads);
  assert.deepEqual(second.triggers, []);
});

test("implied lists the subframes a frame can have, materialized or not", async () => {
  const { engine } = engineFor(`${PREFIXES}
    <${D}E#it> a mira:Evidence .
    <${D}L#it> a mira:opposes ; dgb:source <${D}E#it> ; dgb:destination :C .`);
  const keys = async (f: string) =>
    (await engine.implied(namedNode(`${D}${f}#it`))).map((n) => n.value.split("#")[1]).sort();
  assert.deepEqual(await keys("E"), ["interpretationLink", "observationStatement", "validityClaim"]);
  assert.deepEqual(await keys("L"), ["bycelium", "epistemicLink", "recontextualization", "recontextualized"]);
  assert.deepEqual(engine.materialized(), []);
});
