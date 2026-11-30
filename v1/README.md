# Superseded: single-layer Evidence (2026-10-19)

Superseded on 2026-10-25 by the two-layer model in `../README.md` (from
the MIRA evidence report, not yet public). Kept for its reasoning; the files here still
pass with `uv run python v1/check_evidence.py`.

## Application: MIRA Evidence (single layer)

Context: `Notes avec Mathïs.md`. Evidence bundles several implicit links that should be endorsable: interpretation (observationBase → observationStatement), the epistemic link (observationStatement → target claim), provenance (similar to PROV's qualified relations), and possibly an implicit "the observation base is honest" claim. Subframes give each of these a stable IRI.

### Decided

- **Add a common abstract `mira:epistemicLink`** (a `dgb:RelationDef`), with `supports` and `opposes` as sub-properties. Because of the punning, the hierarchy is mirrored as sub-classes too. `supports` and `opposes` are probably also declared disjoint.
- **Evidence has exactly one, mandatory, epistemic link** to a single target claim: `cardinality 1` on `mira:epistemicLink`, via `slot_usage` in the YAML. The base `supports`/`opposes` slots stay multivalued for links between claims.
- **Endorsements must target version-pinned frame IRIs** (`E@v#epistemicLinkRule`). "Never stale" (see Consequences) applies only to unpinned use.

### Polarity in subframes

`hasValue` on the range cannot choose between supports and opposes. The approach:

- One rule property per polarity (`:supportLinkRule`, `:opposeLinkRule`), each a sub-property of an abstract `:epistemicLinkRule`.
- Each concrete rule's range gives the subframe its type.
- The chains are declared once, on the abstract rule's inverse.
- All the rules share the key `#epistemicLinkRule`, so flipping polarity keeps the IRI.

The minter picks the concrete rule from E's data. That choice is deterministic, so materialization stays one idempotent triple.

Consequence: polarity is the author's claim. An endorser can disagree, for example by giving a Bayes factor below 1 on a `supports` link. To confirm with Mathïs.

### Keying: everything is keyed on the Evidence record

Superseded options (a)/(b)/(c). The Evidence is the only record, holding:

- the target claim and polarity;
- the observation statement, as text and/or a Claim reference;
- the observation base.

Everything else is inferred, and every ID contains the Evidence's record path.

Example: `evidence.ttl`, with step 2 in `effective_text.rq` and `text_anomalies.rq`.

Checked by `uv run python v1/check_evidence.py`.

| Node                                                                    | ID (`E = ‹lod-base›/at/‹did›/science.mira.evidence/3kev/‹cid›`) |
| ----------------------------------------------------------------------- | --------------------------------------------------------------- |
| Evidence                                                                | `E#it`                                                          |
| Observation statement (a `mira:Claim`), when minted                     | `E#observationStatement`                                        |
| Observation = interpretation link (OS → OB), a punned `mira:interprets` | `E#observation`                                                 |
| Epistemic link (OS → target), typed `supports`/`opposes`                | `E#epistemicLinkRule`                                           |

The observation _is_ the interpretation link. It is distinct from the observation statement, which is a claim, so "does OB really show OS?" can be endorsed separately. The normalizer always emits the minting triples, which amounts to pre-materializing them.

### Identity and keys

- Record IRIs end in `#it`, so subframes are **sibling fragments**: `‹record›/‹cid›#‹key›`. `it` is reserved.
- When a rule mints the value of a field, the key is the field's local name. This coincides with the existing `‹record›#‹field›` naming of inline items.
- Otherwise, the key is the rule's local name. That's why the epistemic link is `#epistemicLinkRule`: `#epistemicLink` would be an inline _target_ claim.
- At-uri form: `at://‹did›/‹nsid›/‹rkey›#‹key›` plus a cid. The rewrite maps "no fragment" to `#it` and fragment `k` to `#k`. Our `ref` def uses `format: uri`; whether `at-uri` allows fragments everywhere is unchecked.

### Two properties for the observation statement

`mira:observationStatement` points to the Claim; `mira:observationStatementText` (proposed) holds the text. Either one can be inferred from the other:

- **Text only:** the normalizer mints `E#observationStatement` with `fr:observationStatementRule`, a sub-property of `mira:observationStatement`. It gets the text as `dct:title` and E's creator.
- **Claim only:** the claim's `dct:title` is pulled into a separate property, `fr:claimText`, never into `observationStatementText`.
- **Both:** asserted and pulled text stay apart. Step 2 decides which one wins.

Unsettled: the observation statement text may simply be the Evidence's own `dct:title`, which would make `observationStatementText` unnecessary. One argument against: with a referenced claim, the Evidence's title would then be reported as "losing" whenever it paraphrases the claim.

### Two-step inference: which text wins

OWL is monotonic, so it can add values but never prefer one over another.

Precedence therefore needs a second step.

1. **Step 1: the OWL RL closure.** Pull chains write into separate properties (here `fr:claimText`), so no property ends up with two competing values.
2. **Step 2: `effective_text.rq`, run once on the closure.** It is a single SPARQL update using `FILTER NOT EXISTS`. It is stratified, since it only reads what step 1 produced, so the result is deterministic. It sets `fr:effectiveText`:
   - **Minted claim** (the frame has `fr:observationStatementRule`): the frame's asserted text wins. This matters when the claim is minted, or materialized, long after the Evidence was written.
   - **Referenced claim** (general property only): the claim's text wins. The reference is the stronger commitment; the frame's text is a copy or a paraphrase.

   Reusing someone else's minted claim (E2) counts as a reference. What decides is who minted the claim, not whether a claim was minted at all.

`text_anomalies.rq` reports each disagreement on the side that lost:

- **A minted claim carrying a title its frame didn't give it** (E4). The claim lives in E's namespace, but anyone can write about it.
- **A frame whose own text differs from the claim it references** (E3).

The normalizer's minting decision ("mint only if there is no Claim reference") is the same kind of closed-world step, applied to the record rather than to the closure.

Other "fill in only if absent" defaults should follow this pattern.

A minted claim still has two `dct:title` values after step 1 (E4). If consumers need a single title on the claim itself, step 2 can define it as the frame's text.

### Push vs pull (general rule)

Each subframe slot has a **general property**, linking the frame to any realization (minted or referenced), and a **minting rule sub-property**, which the normalizer asserts only when it mints.

- **Push** chains (frame → subframe) go on the inverse of the _rule_ sub-property, so they only write into subframes the frame minted.
- **Pull** chains (realization → frame) go on the _general_ property. They are safe for referenced nodes, and any disagreement surfaces as extra values on the frame.

A first test, with text → claim on the general property, copied one Evidence's mismatched text into a shared claim, and from there into every other Evidence citing it.

### Reuse

Another Evidence E2 reuses an observation by pointing at it with the general property: `E2#it mira:observation E#observation`. It pulls the statement and its text from it, and mints only its own `E2#epistemicLinkRule`. Endorsements of the observation never split. To be decided: whether reuse may also go through a referenced Claim with a new base (as E3 in the example does), which gives a new observation.

Identical statements written independently by two people are **not** `owl:sameAs`. That would merge authorship and endorsements, and anyone could assert it. Equivalence between claims should be a new contestable claim–claim relation (e.g. `mira:restates`), next to generic–specific. Not designed yet.

### Pinning requirement

Endorsements pin E (`E@cid`). Inline text is inside E, so its content is fixed. But every reference that a rule's chains read through must also be pinned, or E's pinned content can drift:

- the target claim;
- a referenced observation statement Claim (whose text is pulled);
- a reused observation.

This is narrower than "always pin" in the ATProto proposal, where pinning is a SHOULD.

It would be a MUST only for references an endorsable frame's rules depend on.

### Still open

- The honesty claim ("OB is an honest depiction"). It depends on OB, which is usually external (a DOI), so we can't mint under it. Options: wrap the dataset in a local source record and anchor the claim there, or accept one honesty claim per observation.
- Predicate name for the interpretation link (`mira:interprets` is a placeholder).
- Whether the observation statement text is the Evidence title.
- Data properties in chains are OWL Full: they work in owlrl, untested in `reasonable`.
