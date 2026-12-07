# Frames library: specification (draft 1, 2026-12-06)

What a MIRA application needs, without an OWL reasoner, to reference, materialize and read
implied subframes. The semantics are in `README.md` ("Mechanism" and "Materialization");
this file pins down what a library implements. First implementation: `ts/`.

Draft 1 adds constants on variants and required bindings (format `implicit-frames-rules/1`;
a format 0 table is still valid), and the `unresolved` operation.

## Pieces

1. **Rule table**: JSON, one per schema version. Hand-written for now
   (`rules/evidence.rules.json`); later generated from LinkML (see "LinkML" below).
   A library never hardcodes MIRA's rules, so a schema change needs no library release.
2. **Conformance fixtures**: `fixtures/*.json`. Stored data plus actions, and the exact
   expected result. Any implementation runs the same fixtures.
3. **An interpreter** of the rule table over stored data, with a pluggable resolver for
   fetching records.

RDF applications with an OWL RL reasoner can skip the library and use the OWL rendering of
the rules plus the step-2 SPARQL. The fixtures state where the two must agree:
`uv run python run_fixtures.py` checks the OWL path against them.

## Identifiers

- A frame is a record whose IRI ends in `#it`. Its subframes are the sibling fragments
  `‹base›#‹key›`. `it` is reserved.
- References that a rule reads through must be version-pinned; the library does not check
  this in draft 1.
- Not in draft 1: nested subframes (`F#a.b`), hashed keys for external rules (the table
  gives every key explicitly; the generator will compute hashed ones).

## Rule table, format `implicit-frames-rules/1`

```json
{
  "format": "implicit-frames-rules/1",
  "prefixes": { "mira": "http://purl.org/mira-science/mira#", "...": "..." },
  "rules": [
    {
      "key": "recontextualization",
      "domain": {
        "types": ["mira:supports", "mira:opposes"],
        "where": [{ "path": ["dgb:source"], "type": "mira:Evidence" }]
      },
      "slot": "mira:recontextualization",
      "variants": [{ "trigger": "fr:recontextualizationRule", "type": "mira:recontextualizes" }],
      "bindings": [
        { "property": "dgb:source", "path": ["dgb:source", "mira:observationStatement"], "cascade": true },
        { "property": "dgb:destination", "path": ["mira:recontextualized"], "cascade": true }
      ]
    }
  ]
}
```

- `domain.types`: the frame must have one of these stored `rdf:type`s. No subclass
  reasoning: the generator lists every subclass.
- `domain.where`: each path from the frame must reach a node with that stored type.
- `slot`: the general (slot) property, when there is one. Mappings like Bycelium have none.
- `variants`: one per polarity. A variant with `"when": "‹class›"` applies when the frame
  has that type; a variant without `when` always applies. The first match wins. It gives
  the trigger property and the subframe's type.
- `bindings`: `property` on the subframe, `path` from the frame (forward steps only in
  draft 1), `cascade` (default `false`; the generator sets it from `required` on the
  subframe class), an optional `default` path used when `path` yields nothing, and
  `required` (default `false`).
- `variants[].constants` (optional): property → value, for values that no path gives, such
  as an annotation's motivation. A value is a CURIE or `{ "literal": "…" }`. Constants
  belong to the variant, so they can differ by polarity. A constant's property may not be
  `rdf:type` or a bound property of the rule.

### Required bindings

A required binding may have no value: the frame lacks data that the subframe needs and that
cannot be inferred (a passage nobody identified, say). This is not an error. The subframe
exists, and `unresolved` reports the property, so that tools can show what is missing.
Cascade only follows values that exist, so an unresolved binding cascades nothing.

### OWL rendering of the draft 1 additions

- A constant is a `hasValue` restriction on the range of the variant's trigger property:
  `‹trigger› rdfs:range [ owl:onProperty ‹p› ; owl:hasValue ‹v› ]`. Not on the subframe's
  type, which other resources may share (`mira:Claim`). OWL RL applies it.
- `required` has no OWL counterpart: an unresolved value is simply absent.

`features.ttl` and `rules/features.rules.json` show both.

## Path evaluation

`values(n, p)` for a node `n` and a step `p`:

1. If `n` is a canonical subframe IRI and `p` is one of its rule's bound properties: the
   binding's computed value (its `default` if that is empty). If `p` is `rdf:type` or a
   constant of its variant: that value. Stored triples are ignored here: on a minted
   subframe, the frame's values win.
2. Else, the stored values of `p` on `n`.
3. Else, if `p` is the `slot` of a rule that applies to `n`: the canonical IRI `n#key`.
   This is the **implied slot**: the stored value if there is one, otherwise the canonical
   subframe.

A path is evaluated step by step from the frame, collecting every value. Evaluation does
not materialize anything; it computes the view.

## Materialization state

A subframe IRI is **materialized** when one of these holds:

- a stored trigger triple `F trigger F#key` (with a canonical object);
- stored data mentions its canonical IRI, as subject or object (the reference rule);
- a `cascade` binding of a materialized subframe has it as its value;
- the application asked: `materialize(iri)`, or `get(iri, property)` on a binding whose
  value it is.

A canonical IRI only counts if the key names a rule that applies to the frame. A mention
of `F#nonsense` is not a subframe.

## Operations

- `ingest(quads)`: record stored data, then apply the trigger and reference rules (with
  their cascades).
- `materialize(iri) → Result`: checks the rule applies, marks the subframe, cascades.
- `describe(iri) → quads`: the content of a materialized subframe: `F trigger F#key`,
  `F slot F#key` (when there is a slot), its `rdf:type`, its variant's constants, and the
  value of each binding.
  A binding value that is a subframe IRI appears only if that subframe is materialized
  (on demand, reading 1).
- `get(iri, property) → terms`: the binding's (or constant's) values; any subframe among
  them is materialized first (on demand, reading 2).
- `unresolved(iri) → properties`: the required bindings of a materialized subframe that have
  no value; `[]` if it is not materialized.
- `Result`: the trigger triples to store (only the new ones) and the anomalies.
- **Anomalies**: a stored value on a minted subframe, for a bound property or a constant,
  that differs from the computed one (README: "a minted claim carrying a title its frame didn't give it").
  Domain-specific checks, such as an Evidence title differing from a referenced claim,
  stay in SPARQL (`text_anomalies.rq`).

## Conformance fixtures

A fixture is a JSON file in `fixtures/`; every implementation runs all of them. Paths are
relative to the fixture.

```json
{
  "description": "what the fixture shows",
  "rules": "../rules/evidence.rules.json",
  "data": ["../evidence.ttl", "../evidence_edge_cases.ttl"],
  "stripTriggers": false,
  "prefixes": { "d": "http://example.org/frames/data/" },
  "steps": [
    { "op": "describe", "iri": "d:E1#observationStatement",
      "expect": { "dct:title": [{ "literal": "…" }], "dct:creator": [] } }
  ]
}
```

The runner loads the data into a store, removes every trigger triple of the rule table if
`stripTriggers` is true, and calls `ingest` with the whole store. Then it runs the steps in
order. CURIEs use the rule table's prefixes plus the fixture's. A value is either a CURIE
(an IRI) or `{ "literal": "…" }` (a plain literal).

| `op` | Fields | Checks |
|---|---|---|
| `materialized` | `expect`: IRIs | the exact set of materialized subframes |
| `newTriggers` | `expect`: `[s, p, o]` triples | the exact triggers returned by the initial `ingest` |
| `anomalies` | `expect`: `{subject, property, stored}` | the exact anomalies returned by the initial `ingest` |
| `describe` | `iri`, `expect`: property → values | for each listed property, the exact set of values in `describe(iri)`; `[]` means absent |
| `materialize` | `iri`, `expect`: `"ok"` or `"error"` | the call succeeds, or fails because no rule applies |
| `get` | `iri`, `property`, `expect`: values | the exact set of values returned |
| `unresolved` | `iri`, `expect`: properties | the exact set of unresolved required bindings |

## Not in draft 1

The flattened edge (`x mira:supports y`), alternate realizations given as trigger objects
(`F trigger X` with a non-canonical `X`), inverse path steps, nested subframes, version
checks, and the hashed keys of external rules.

## LinkML (later)

The rule table is what a LinkML extension would generate, together with the OWL chains.
Nothing below exists yet. Rules declared by a slot go on `slot_usage`. Mappings can't add
slot usage to someone else's class, so they use a top-level `subframe_rules`. Bindings are
forward paths from the frame; `cascade` defaults from `required` on the subframe class.

```yaml
classes:
  EvidenceLink:
    classification_rules:              # already in the metamodel → owl:equivalentClass
      - is_a: EpistemicLink
        slot_conditions:
          source: {range: Evidence}
    slot_usage:
      recontextualized:
        range: Claim
        implied_subframe:              # proposed; the key defaults to the slot name
          bindings:
            title:
              path: recontextualized_text
              default: source.observation_statement.title
      recontextualization:
        range: Recontextualizes
        implied_subframe:
          bindings:
            source: source.observation_statement   # through an implied slot of E
            destination: recontextualized          # through a sibling subframe

subframe_rules:                        # proposed, for mappings
  bycelium_evidence:
    domain: mira:EvidenceLink
    range: byc:Evidence
    bindings:
      byc:contribution: source.observation_base
      byc:premise: {path: recontextualized, cascade: false}
      byc:target: destination
```

Two separable pieces of generator work:

1. The OWL generator turns LinkML's existing `path_rule` into `owl:propertyChainAxiom`.
   This one could go upstream.
2. A generator reads the `implied_subframe` declarations and emits both the rule table and
   the OWL rules.
