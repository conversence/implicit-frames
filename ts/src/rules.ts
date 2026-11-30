// Rule table, format implicit-frames-rules/0 (see ../../library.md).
import type { NamedNode } from "@rdfjs/types";
import { DataFactory } from "n3";

const { namedNode } = DataFactory;

export const FORMAT = "implicit-frames-rules/0";

export interface Binding {
  property: NamedNode;
  /** Forward path from the frame. */
  path: NamedNode[];
  /** Used when `path` yields nothing. */
  default?: NamedNode[];
  cascade: boolean;
}

export interface Variant {
  when?: NamedNode;
  trigger: NamedNode;
  type: NamedNode;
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

export function loadRuleTable(json: unknown): RuleTable {
  const t = json as Json;
  if (t?.format !== FORMAT) {
    throw new RuleTableError(`expected format ${FORMAT}, got ${JSON.stringify(t?.format)}`);
  }
  const prefixes: Record<string, string> = t.prefixes ?? {};
  const iri = (s: string) => namedNode(expand(prefixes, s));
  const path = (p: string[]) => p.map(iri);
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
      })),
      bindings: (r.bindings ?? []).map((b: Json) => ({
        property: iri(b.property),
        path: path(b.path),
        default: b.default ? path(b.default) : undefined,
        cascade: b.cascade === true,
      })),
    };
  });
  return { prefixes, rules };
}
