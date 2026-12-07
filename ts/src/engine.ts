// Interpreter for implied subframes (draft 1). Semantics: ../../library.md.
import type { NamedNode, Quad, Term } from "@rdfjs/types";
import { DataFactory } from "n3";
import type { Binding, Rule, RuleTable, Variant } from "./rules.ts";
import type { Resolver } from "./resolver.ts";

const { namedNode, quad } = DataFactory;
const RDF_TYPE = namedNode("http://www.w3.org/1999/02/22-rdf-syntax-ns#type");
const RECORD_KEY = "it";

export interface Anomaly {
  subject: NamedNode;
  property: NamedNode;
  stored: Term[];
}

export interface Result {
  /** Trigger triples not already stored: the only thing to store. */
  triggers: Quad[];
  anomalies: Anomaly[];
}

export interface GetResult extends Result {
  values: Term[];
}

/** The IRI names no rule that applies to its frame. */
export class NotASubframe extends Error {}

/** A canonical subframe IRI whose rule applies. */
interface Applied {
  iri: NamedNode;
  frame: NamedNode;
  rule: Rule;
  variant: Variant;
}

function termKey(t: Term): string {
  return t.termType === "Literal"
    ? `L|${t.value}|${t.language}|${t.datatype.value}`
    : `${t.termType}|${t.value}`;
}

function dedupe(terms: Term[]): Term[] {
  const seen = new Map<string, Term>();
  for (const t of terms) seen.set(termKey(t), t);
  return [...seen.values()];
}

function sameSet(a: Term[], b: Term[]): boolean {
  const ka = new Set(a.map(termKey));
  const kb = new Set(b.map(termKey));
  return ka.size === kb.size && [...ka].every((k) => kb.has(k));
}

function constantValues(a: Applied, p: NamedNode): Term[] {
  return a.variant.constants.filter((c) => c.property.equals(p)).map((c) => c.value);
}

/** Split an IRI at its last '#': base and key. */
function splitIri(iri: string): { base: string; key: string } | undefined {
  const i = iri.lastIndexOf("#");
  return i < 0 ? undefined : { base: iri.slice(0, i), key: iri.slice(i + 1) };
}

/** The frame record of a subframe IRI, or of a record IRI itself. */
function frameBase(iri: string): string | undefined {
  const s = splitIri(iri);
  return s && s.key === RECORD_KEY ? s.base : undefined;
}

export class Engine {
  readonly rules: RuleTable;
  readonly resolver: Resolver;
  #materialized = new Map<string, Applied>();
  /** Subframe IRIs whose trigger is already stored. */
  #storedTriggers = new Set<string>();

  constructor(rules: RuleTable, resolver: Resolver) {
    this.rules = rules;
    this.resolver = resolver;
  }

  isMaterialized(iri: NamedNode): boolean {
    return this.#materialized.has(iri.value);
  }

  materialized(): NamedNode[] {
    return [...this.#materialized.values()].map((a) => a.iri);
  }

  /** The canonical subframe IRIs a frame implies, materialized or not (tier 0: what can be referenced). */
  async implied(frame: NamedNode): Promise<NamedNode[]> {
    const base = frameBase(frame.value);
    if (base === undefined) return [];
    const out = new Map<string, NamedNode>();
    for (const rule of this.rules.rules) {
      if (!out.has(rule.key) && (await this.#applies(rule, frame))) {
        out.set(rule.key, namedNode(`${base}#${rule.key}`));
      }
    }
    return [...out.values()];
  }

  /** Record stored data: apply the trigger and reference rules, with their cascades. */
  async ingest(quads: Quad[]): Promise<Result> {
    const result: Result = { triggers: [], anomalies: [] };
    const triggers = new Set(
      this.rules.rules.flatMap((r) => r.variants.map((v) => v.trigger.value)),
    );
    const candidates = new Map<string, NamedNode>();
    for (const q of quads) {
      if (
        triggers.has(q.predicate.value) &&
        q.object.termType === "NamedNode" &&
        q.subject.termType === "NamedNode"
      ) {
        this.#storedTriggers.add(q.object.value);
      }
      for (const t of [q.subject, q.object]) {
        if (t.termType === "NamedNode") candidates.set(t.value, t);
      }
    }
    for (const t of candidates.values()) {
      const s = splitIri(t.value);
      if (!s || s.key === RECORD_KEY || this.#materialized.has(t.value)) continue;
      const applied = await this.#subframe(t);
      if (applied) await this.#mark(applied, result);
    }
    return result;
  }

  /** Materialize a subframe explicitly; throws NotASubframe if no rule applies. */
  async materialize(iri: NamedNode): Promise<Result> {
    const applied = await this.#subframe(iri);
    if (!applied) throw new NotASubframe(iri.value);
    const result: Result = { triggers: [], anomalies: [] };
    await this.#mark(applied, result);
    return result;
  }

  /** Content of a materialized subframe; [] if it is not materialized. */
  async describe(iri: NamedNode): Promise<Quad[]> {
    const a = this.#materialized.get(iri.value);
    if (!a) return [];
    const out: Quad[] = [quad(a.frame, a.variant.trigger, a.iri)];
    if (a.rule.slot) out.push(quad(a.frame, a.rule.slot, a.iri));
    out.push(quad(a.iri, RDF_TYPE, a.variant.type));
    for (const c of a.variant.constants) out.push(quad(a.iri, c.property, c.value));
    for (const b of a.rule.bindings) {
      for (const v of await this.#bindingValues(a, b, new Set())) {
        // On demand (reading 1): a subframe value shows only once it exists.
        if (v.termType === "NamedNode" && !this.#materialized.has(v.value)) {
          if (await this.#subframe(v)) continue;
        }
        out.push(quad(a.iri, b.property, v as Quad["object"]));
      }
    }
    return out;
  }

  /** A binding's values; subframes among them are materialized (on demand, reading 2). */
  async get(iri: NamedNode, property: NamedNode): Promise<GetResult> {
    const applied = await this.#subframe(iri);
    if (!applied) throw new NotASubframe(iri.value);
    const result: GetResult = { triggers: [], anomalies: [], values: [] };
    await this.#mark(applied, result);
    const constants = constantValues(applied, property);
    if (constants.length) {
      result.values = constants;
      return result;
    }
    const b = applied.rule.bindings.find((b) => b.property.equals(property));
    if (!b) {
      result.values = (await this.resolver.describe(iri))
        .filter((q) => q.predicate.equals(property))
        .map((q) => q.object);
      return result;
    }
    result.values = await this.#bindingValues(applied, b, new Set());
    for (const v of result.values) {
      const s = v.termType === "NamedNode" ? await this.#subframe(v) : undefined;
      if (s) await this.#mark(s, result);
    }
    return result;
  }

  /**
   * The required bindings of a materialized subframe that nothing gives a value: data the
   * subframe should have but that cannot be inferred. [] if it is not materialized.
   */
  async unresolved(iri: NamedNode): Promise<NamedNode[]> {
    const a = this.#materialized.get(iri.value);
    if (!a) return [];
    const out: NamedNode[] = [];
    for (const b of a.rule.bindings) {
      if (b.required && !(await this.#bindingValues(a, b, new Set())).length) out.push(b.property);
    }
    return out;
  }

  async #mark(a: Applied, result: Result): Promise<void> {
    if (this.#materialized.has(a.iri.value)) return;
    this.#materialized.set(a.iri.value, a);
    if (!this.#storedTriggers.has(a.iri.value)) {
      result.triggers.push(quad(a.frame, a.variant.trigger, a.iri));
      this.#storedTriggers.add(a.iri.value);
    }
    const stored = await this.resolver.describe(a.iri);
    const foreignOf = (p: NamedNode) =>
      stored.filter((q) => q.predicate.equals(p)).map((q) => q.object);
    for (const c of a.variant.constants) {
      const foreign = foreignOf(c.property);
      if (foreign.length && !sameSet(foreign, [c.value])) {
        result.anomalies.push({ subject: a.iri, property: c.property, stored: foreign });
      }
    }
    for (const b of a.rule.bindings) {
      const values = await this.#bindingValues(a, b, new Set());
      const foreign = foreignOf(b.property);
      if (foreign.length && !sameSet(foreign, values)) {
        result.anomalies.push({ subject: a.iri, property: b.property, stored: foreign });
      }
      if (!b.cascade) continue;
      for (const v of values) {
        const s = v.termType === "NamedNode" ? await this.#subframe(v) : undefined;
        if (s) await this.#mark(s, result);
      }
    }
  }

  /** The applicable rule for a canonical subframe IRI, if any. */
  async #subframe(t: Term): Promise<Applied | undefined> {
    if (t.termType !== "NamedNode") return undefined;
    const s = splitIri(t.value);
    if (!s || s.key === RECORD_KEY) return undefined;
    const frame = namedNode(`${s.base}#${RECORD_KEY}`);
    for (const rule of this.rules.rules) {
      if (rule.key !== s.key) continue;
      const variant = await this.#applies(rule, frame);
      if (variant) return { iri: t, frame, rule, variant };
    }
    return undefined;
  }

  /** The variant of `rule` that applies to `frame`, if the rule applies. */
  async #applies(rule: Rule, frame: NamedNode): Promise<Variant | undefined> {
    const types = await this.#types(frame);
    if (!rule.domain.types.some((t) => types.has(t.value))) return undefined;
    for (const w of rule.domain.where) {
      let ok = false;
      for (const v of await this.#path(frame, w.path, new Set())) {
        if ((await this.#types(v)).has(w.type.value)) {
          ok = true;
          break;
        }
      }
      if (!ok) return undefined;
    }
    return rule.variants.find((v) => !v.when || types.has(v.when.value));
  }

  /** Stored types; for a canonical subframe, its variant's type. */
  async #types(t: Term): Promise<Set<string>> {
    if (t.termType !== "NamedNode") return new Set();
    const s = splitIri(t.value);
    if (s && s.key !== RECORD_KEY) {
      const a = this.#materialized.get(t.value) ?? (await this.#subframe(t));
      if (a) return new Set([a.variant.type.value]);
    }
    return new Set(
      (await this.resolver.describe(t))
        .filter((q) => q.predicate.equals(RDF_TYPE))
        .map((q) => q.object.value),
    );
  }

  async #bindingValues(a: Applied, b: Binding, visiting: Set<string>): Promise<Term[]> {
    const guard = `${a.iri.value} ${b.property.value}`;
    if (visiting.has(guard)) return [];
    const inner = new Set(visiting).add(guard);
    let values = await this.#path(a.frame, b.path, inner);
    if (!values.length && b.default) values = await this.#path(a.frame, b.default, inner);
    return values;
  }

  async #path(start: Term, path: NamedNode[], visiting: Set<string>): Promise<Term[]> {
    let current: Term[] = [start];
    for (const p of path) {
      const next: Term[] = [];
      for (const n of current) next.push(...(await this.#values(n, p, visiting)));
      current = dedupe(next);
    }
    return current;
  }

  /** values(n, p) from library.md, "Path evaluation". */
  async #values(n: Term, p: NamedNode, visiting: Set<string>): Promise<Term[]> {
    if (n.termType !== "NamedNode") return [];
    // 1. A minted subframe: its bindings win over stored triples.
    const a = this.#materialized.get(n.value) ?? (await this.#subframe(n));
    if (a) {
      const b = a.rule.bindings.find((b) => b.property.equals(p));
      if (b) return this.#bindingValues(a, b, visiting);
      if (p.equals(RDF_TYPE)) return [a.variant.type];
      const constants = constantValues(a, p);
      if (constants.length) return constants;
    }
    // 2. Stored values.
    const stored = (await this.resolver.describe(n))
      .filter((q) => q.predicate.equals(p))
      .map((q) => q.object);
    if (stored.length) return stored;
    // 3. Implied slot: the canonical subframe of a rule whose slot is p.
    const base = frameBase(n.value);
    if (base === undefined) return [];
    for (const rule of this.rules.rules) {
      if (rule.slot?.equals(p) && (await this.#applies(rule, n))) {
        return [namedNode(`${base}#${rule.key}`)];
      }
    }
    return [];
  }
}
