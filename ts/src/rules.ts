// Rule table, format implicit-frames-rules/1 (see ../../library.md).
import type { Literal, NamedNode } from "@rdfjs/types";
import { DataFactory } from "n3";

const { literal, namedNode } = DataFactory;

export const FORMAT = "implicit-frames-rules/1";
/** Earlier formats this loader still reads: each is a subset of FORMAT. */
const READS = [FORMAT, "implicit-frames-rules/0"];

export interface Binding {
  property: NamedNode;
  /** Forward path from the frame. */
  path: NamedNode[];
  /** Used when `path` yields nothing. */
  default?: NamedNode[];
  cascade: boolean;
  /** When nothing gives a value, the subframe reports the property as unresolved. */
  required: boolean;
}

/** A value no path gives, fixed by the variant. */
export interface Constant {
  property: NamedNode;
  value: NamedNode | Literal;
}

export interface Variant {
  when?: NamedNode;
  trigger: NamedNode;
  type: NamedNode;
  constants: Constant[];
}

export interface Condition {
  path: NamedNode[];
  type: NamedNode;
}

export interface Rule {
  key: string;
  domain: { types: NamedNode[]; where: Condition[] };
  slot?: NamedNode;
  variants: Variant[];
  bindings: Binding[];
}

export interface RuleTable {
  prefixes: Record<string, string>;
  rules: Rule[];
}

export class RuleTableError extends Error {}

/** Expand a CURIE with the given prefixes; absolute IRIs pass through. */
export function expand(prefixes: Record<string, string>, curie: string): string {
  const i = curie.indexOf(":");
  if (i > 0) {
    const ns = prefixes[curie.slice(0, i)];
    if (ns !== undefined) return ns + curie.slice(i + 1);
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(curie)) return curie;
  throw new RuleTableError(`cannot expand ${JSON.stringify(curie)}`);
}

type Json = Record<string, any>;
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";

export function loadRuleTable(json: unknown): RuleTable {
  const t = json as Json;
  if (!READS.includes(t?.format)) {
    throw new RuleTableError(`expected format ${FORMAT}, got ${JSON.stringify(t?.format)}`);
  }
  const prefixes: Record<string, string> = t.prefixes ?? {};
  const iri = (s: string) => namedNode(expand(prefixes, s));
  const path = (p: string[]) => p.map(iri);
  const value = (v: unknown): NamedNode | Literal => {
    if (typeof v === "string") return iri(v);
    if (typeof (v as Json)?.literal === "string") return literal((v as Json).literal);
    throw new RuleTableError(`invalid constant value ${JSON.stringify(v)}`);
  };
  const rules = (t.rules as Json[]).map((r): Rule => {
    if (!r.key || r.key === "it" || r.key.includes("#")) {
      throw new RuleTableError(`invalid rule key ${JSON.stringify(r.key)}`);
    }
    if (!r.variants?.length) throw new RuleTableError(`rule ${r.key} has no variants`);
    return {
      key: r.key,
      domain: {
        types: path(r.domain?.types ?? []),
        where: (r.domain?.where ?? []).map((w: Json) => ({ path: path(w.path), type: iri(w.type) })),
      },
      slot: r.slot ? iri(r.slot) : undefined,
      variants: r.variants.map((v: Json) => ({
        when: v.when ? iri(v.when) : undefined,
        trigger: iri(v.trigger),
        type: iri(v.type),
        constants: Object.entries(v.constants ?? {}).map(([p, c]) => ({
          property: iri(p),
          value: value(c),
        })),
      })),
      bindings: (r.bindings ?? []).map((b: Json) => ({
        property: iri(b.property),
        path: path(b.path),
        default: b.default ? path(b.default) : undefined,
        cascade: b.cascade === true,
        required: b.required === true,
      })),
    };
  });
  for (const r of rules) {
    const bound = new Set([RDF_TYPE, ...r.bindings.map((b) => b.property.value)]);
    for (const v of r.variants) {
      for (const c of v.constants) {
        if (bound.has(c.property.value)) {
          throw new RuleTableError(
            `rule ${r.key}: constant ${c.property.value} is also the type or a binding`,
          );
        }
      }
    }
  }
  return { prefixes, rules };
}
