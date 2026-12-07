// Runs every conformance fixture in ../../fixtures (format: ../../library.md, "Conformance fixtures").
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Term } from "@rdfjs/types";
import { DataFactory, Parser, Store } from "n3";
import { Engine, NotASubframe, StoreResolver, expand, loadRuleTable } from "../src/index.ts";

const { namedNode, literal } = DataFactory;
const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "../../fixtures");

type Value = string | { literal: string };

function keys(terms: Term[]): string[] {
  return terms.map((t) => (t.termType === "Literal" ? `"${t.value}"` : t.value)).sort();
}

for (const name of readdirSync(FIXTURES).filter((f) => f.endsWith(".json")).sort()) {
  const path = join(FIXTURES, name);
  const fx = JSON.parse(readFileSync(path, "utf8"));
  const read = (rel: string) => readFileSync(join(dirname(path), rel), "utf8");

  test(`${name}: ${fx.description}`, async (t) => {
    const rules = loadRuleTable(JSON.parse(read(fx.rules)));
    const prefixes = { ...rules.prefixes, ...(fx.prefixes ?? {}) };
    const iri = (c: string) => namedNode(expand(prefixes, c));
    const value = (v: Value): Term => (typeof v === "string" ? iri(v) : literal(v.literal));

    const store = new Store();
    for (const file of fx.data) store.addQuads(new Parser().parse(read(file)));
    if (fx.stripTriggers) {
      for (const r of rules.rules) {
        for (const v of r.variants) store.removeQuads(store.getQuads(null, v.trigger, null, null));
      }
    }
    const engine = new Engine(rules, new StoreResolver(store));
    const ingested = await engine.ingest(store.getQuads(null, null, null, null));

    for (const [i, step] of (fx.steps as any[]).entries()) {
      await t.test(`${i}: ${step.op} ${step.iri ?? ""} ${step.property ?? ""}`, async () => {
        switch (step.op) {
          case "materialized":
            assert.deepEqual(keys(engine.materialized()), keys(step.expect.map(iri)));
            break;
          case "newTriggers":
            assert.deepEqual(
              ingested.triggers.map((q) => `${q.subject.value} ${q.predicate.value} ${q.object.value}`).sort(),
              step.expect.map((s: string[]) => s.map((c) => iri(c).value).join(" ")).sort(),
            );
            break;
          case "describe": {
            const quads = await engine.describe(iri(step.iri));
            for (const [p, expected] of Object.entries(step.expect as Record<string, Value[]>)) {
              const got = quads.filter((q) => q.predicate.equals(iri(p))).map((q) => q.object);
              assert.deepEqual(keys(got), keys(expected.map(value)), p);
            }
            break;
          }
          case "materialize":
            if (step.expect === "error") {
              await assert.rejects(engine.materialize(iri(step.iri)), NotASubframe);
            } else {
              await engine.materialize(iri(step.iri));
            }
            break;
          case "get": {
            const r = await engine.get(iri(step.iri), iri(step.property));
            assert.deepEqual(keys(r.values), keys(step.expect.map(value)));
            break;
          }
          case "unresolved": {
            const got = await engine.unresolved(iri(step.iri));
            assert.deepEqual(keys(got), keys(step.expect.map(iri)));
            break;
          }
          case "anomalies":
            assert.deepEqual(
              ingested.anomalies.map((a) => [a.subject.value, a.property.value, keys(a.stored)]),
              step.expect.map((a: any) => [iri(a.subject).value, iri(a.property).value, keys(a.stored.map(value))]),
            );
            break;
          default:
            assert.fail(`unknown op ${step.op}`);
        }
      });
    }
  });
}
