// Demo: runs the engine on the ivermectin example and draws each step.
// Prints what each call returns, and writes ../../deck/<scenario>-<n>.svg (needs Graphviz `dot`).
// Run: node demo/scenarios.ts
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { NamedNode, Quad, Term } from "@rdfjs/types";
import { DataFactory, Parser, Store } from "n3";
import { Engine, StoreResolver, loadRuleTable } from "../src/index.ts";

const { namedNode } = DataFactory;
const HERE = dirname(fileURLToPath(import.meta.url));
const FRAMES = join(HERE, "../..");
const DECK = join(FRAMES, "deck");
const D = "http://example.org/frames/data/";
const DCT_TITLE = "http://purl.org/dc/terms/title";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const n = (local: string) => namedNode(D + local);
mkdirSync(DECK, { recursive: true });

// Solarized, as in the team deck.
const BASE01 = "#586e75", GREY = "#93a1a1", BLUE = "#268bd2", ORANGE = "#cb4b16";

const rules = loadRuleTable(JSON.parse(readFileSync(join(FRAMES, "rules/evidence.rules.json"), "utf8")));
const triggerIris = new Set(rules.rules.flatMap((r) => r.variants.map((v) => v.trigger.value)));
const slotIris = new Set(rules.rules.flatMap((r) => (r.slot ? [r.slot.value] : [])));

function storedData(): Store {
  const store = new Store(new Parser().parse(readFileSync(join(FRAMES, "evidence.ttl"), "utf8")));
  // Practitioners store no triggers: remove the ones the example spells out.
  for (const q of store.getQuads(null, null, null, null)) {
    if (triggerIris.has(q.predicate.value)) store.removeQuad(q);
  }
  return store;
}

const K3_OPPOSES = storedData().getQuads(n("K3"), null, n("L3#recontextualization"), null)[0];

// The records drawn, with short labels.
const RECORDS: Record<string, string> = {
  "E3#it": "E3 · Evidence",
  "L3#it": "L3 · supports (evidence link)",
  C3: "C3 · Claim",
  K3: "K3 · Claim (critic)",
  E3data: "E3data · dataset",
};
// Shorter paraphrases where clipping would make two titles look alike.
const TITLES: Record<string, string> = {
  K3: "…in cell culture, far above plasma levels",
};
const FRAMES_SHOWN = ["E3#it", "L3#it"];

const short = (iri: string) => {
  if (iri.startsWith(D)) return iri.slice(D.length);
  for (const [p, ns] of Object.entries(rules.prefixes)) {
    if (p !== "fr" && iri.startsWith(ns)) return `${p}:${iri.slice(ns.length)}`;
  }
  return iri.replace(/^.*[#/]/, "");
};
const clip = (s: string, k = 48) => (s.length > k ? `${s.slice(0, k - 1)}…` : s);
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');

function title(store: Store, iri: string): string | undefined {
  return store.getQuads(namedNode(iri), namedNode(DCT_TITLE), null, null)[0]?.object.value;
}

async function draw(
  name: string,
  store: Store,
  engine: Engine,
  fresh: Set<string>,
  caption: string[],
): Promise<void> {
  const lines = [
    "digraph G {",
    '  graph [rankdir=LR, bgcolor="transparent", fontname="Helvetica", fontsize=15, nodesep=0.35, ranksep=0.6, labeljust=l];',
    `  node [shape=box, style="rounded", fontname="Helvetica", fontsize=13, color="${BASE01}", fontcolor="${BASE01}", penwidth=1.6];`,
    `  edge [fontname="Helvetica", fontsize=11, color="${BASE01}", fontcolor="${BASE01}", arrowsize=0.7];`,
  ];
  const shown = new Set<string>(Object.keys(RECORDS).map((k) => D + k));
  for (const [k, label] of Object.entries(RECORDS)) {
    const t = TITLES[k] ?? title(store, D + k);
    lines.push(`  "${D + k}" [label="${esc(label + (t ? `\n«${clip(t)}»` : ""))}"];`);
  }
  // Subframes: implied (dotted) or materialized (dashed); new in this step: orange.
  for (const f of FRAMES_SHOWN) {
    for (const sf of await engine.implied(n(f))) {
      shown.add(sf.value);
      const key = sf.value.split("#")[1];
      const isNew = fresh.has(sf.value);
      if (!engine.isMaterialized(sf)) {
        lines.push(`  "${sf.value}" [label="#${key}", style="rounded,dotted", color="${GREY}", fontcolor="${GREY}"];`);
        lines.push(`  "${D + f}" -> "${sf.value}" [style=dotted, color="${GREY}", arrowhead=none];`);
        continue;
      }
      const content = await engine.describe(sf);
      const type = content.find((q) => q.predicate.value === RDF_TYPE)?.object.value ?? "";
      const t = content.find((q) => q.predicate.value === DCT_TITLE)?.object.value;
      const color = isNew ? ORANGE : BLUE;
      const label = `${short(sf.value)} · ${short(type)}${t ? `\n«${clip(t)}»` : ""}`;
      lines.push(`  "${sf.value}" [label="${esc(label)}", style="rounded,dashed", color="${color}", fontcolor="${color}", penwidth=${isNew ? 2.6 : 1.6}];`);
      lines.push(`  "${D + f}" -> "${sf.value}" [style=dashed, color="${color}", label="${key}", fontcolor="${color}"];`);
    }
  }
  // Content of materialized subframes (bindings), and stored links between shown nodes.
  const edges: Quad[] = [];
  for (const iri of shown) {
    const sub = namedNode(iri);
    if (engine.isMaterialized(sub)) {
      edges.push(...(await engine.describe(sub)).filter((q) => q.subject.equals(sub)));
    } else {
      edges.push(...store.getQuads(sub, null, null, null));
    }
  }
  for (const q of edges) {
    const p = q.predicate.value;
    if (q.object.termType !== "NamedNode" || !shown.has(q.object.value)) continue;
    if (p === RDF_TYPE || triggerIris.has(p) || slotIris.has(p)) continue;
    const computed = engine.isMaterialized(q.subject as NamedNode);
    const color = computed ? (fresh.has(q.subject.value) ? ORANGE : BLUE) : BASE01;
    lines.push(`  "${q.subject.value}" -> "${q.object.value}" [label="${short(p)}", color="${color}", fontcolor="${color}"${computed ? ", style=dashed" : ""}];`);
  }
  lines.push(`  label="${caption.map(esc).join("\\l")}\\l"; fontcolor="${BASE01}"; fontname="Courier"; fontsize=14;`, "}");
  const dot = lines.join("\n");
  writeFileSync(join(DECK, `${name}.dot`), dot);
  writeFileSync(join(DECK, `${name}.svg`), execFileSync("dot", ["-Tsvg"], { input: dot }));
}

function show(t: Term) {
  return short(t.value);
}

function report(call: string, triggers: Quad[]): string[] {
  const out = [call];
  out.push(triggers.length ? "returns triggers to store:" : "returns no triggers");
  for (const q of triggers) out.push(`  ${show(q.subject)}  ${show(q.predicate)}  ${show(q.object)}`);
  console.log(out.join("\n") + "\n");
  return out;
}

async function start(): Promise<{ store: Store; engine: Engine }> {
  const store = storedData();
  store.removeQuad(K3_OPPOSES);
  const engine = new Engine(rules, new StoreResolver(store));
  await engine.ingest(store.getQuads(null, null, null, null));
  return { store, engine };
}

const minted = (before: Set<string>, engine: Engine) =>
  new Set(engine.materialized().map((x) => x.value).filter((x) => !before.has(x)));
const snapshot = (engine: Engine) => new Set(engine.materialized().map((x) => x.value));

// 0. What is stored: no subframe exists yet; each is implied.
{
  const { store, engine } = await start();
  await draw("stored", store, engine, new Set(), report("ingest(stored data)", []));
}

// A. A reference by IRI materializes; required bindings cascade.
{
  const { store, engine } = await start();
  store.addQuad(K3_OPPOSES);
  const before = snapshot(engine);
  const r = await engine.ingest([K3_OPPOSES]);
  await draw("reference", store, engine, minted(before, engine),
    report("ingest(K3 opposes L3#recontextualization)", r.triggers));
}

// B. Explicit call; an optional binding stays on demand until asked for.
{
  const { store, engine } = await start();
  let before = snapshot(engine);
  const r1 = await engine.materialize(n("L3#bycelium"));
  await draw("ondemand-1", store, engine, minted(before, engine),
    report("materialize(L3#bycelium)   premise is optional: not drawn yet", r1.triggers));
  before = snapshot(engine);
  const r2 = await engine.get(n("L3#bycelium"), namedNode("http://example.org/bycelium#premise"));
  await draw("ondemand-2", store, engine, minted(before, engine),
    report(`get(L3#bycelium, premise) = ${r2.values.map(show).join(", ")}`, r2.triggers));
}

// C. Explicit call: the required source cascades, the stored destination doesn't.
{
  const { store, engine } = await start();
  const before = snapshot(engine);
  const r = await engine.materialize(n("L3#epistemicLink"));
  await draw("cascade", store, engine, minted(before, engine),
    report("materialize(L3#epistemicLink)", r.triggers));
}
