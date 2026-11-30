"""Check the Evidence subframes in evidence.ttl.

Step 1 is the OWL RL closure; step 2 is effective_text.rq. Text anomalies come
from text_anomalies.rq.

Run: uv run python v1/check_evidence.py
"""

import sys
from pathlib import Path

import owlrl
import rdflib
from rdflib.namespace import DCTERMS, RDF

D = rdflib.Namespace("http://example.org/frames/data/")
DGB = rdflib.Namespace("https://discoursegraphs.com/schema/dg_base#")
MIRA = rdflib.Namespace("http://purl.org/mira-science/mira#")


def node(record, key):
    return rdflib.URIRef(f"{D[record]}#{key}")


def lit(s):
    return rdflib.Literal(s)


HERE = Path(__file__).parent
FR = rdflib.Namespace("http://example.org/frames/rules#")

g = rdflib.Graph().parse(HERE / "evidence.ttl")
owlrl.DeductiveClosure(owlrl.OWLRL_Semantics).expand(g)
g.update((HERE / "effective_text.rq").read_text())

E_os, E_obs = node("E", "observationStatement"), node("E", "observation")

# (subject, property, exact expected set of values)
expected = [
    # E: minted claim, observation and epistemic link
    (E_os, DCTERMS.title, {lit("Cells grew faster")}),
    (E_os, DCTERMS.creator, {D.alice}),
    (E_obs, DGB.source, {E_os}),
    (E_obs, DGB.destination, {D.OB}),
    (node("E", "epistemicLinkRule"), DGB.source, {E_os}),
    (node("E", "epistemicLinkRule"), DGB.destination, {D.C}),
    # E2: reuse pulls statement and text; E's observation is not polluted
    (node("E2", "it"), MIRA.observationStatement, {E_os}),
    (node("E2", "it"), MIRA.observationStatementText, set()),
    (node("E2", "it"), FR.claimText, {lit("Cells grew faster")}),
    (node("E2", "epistemicLinkRule"), DGB.source, {E_os}),
    (node("E2", "epistemicLinkRule"), DGB.destination, {D.C2}),
    # E3: asserted and pulled text stay apart; K is untouched
    (node("E3", "it"), MIRA.observationStatementText, {lit("Other text")}),
    (node("E3", "it"), FR.claimText, {lit("Existing claim")}),
    (D.K, DCTERMS.title, {lit("Existing claim")}),
    (D.K, DCTERMS.creator, {D.bob}),
    (node("E3", "observation"), DGB.source, {D.K}),
    (node("E3", "observation"), DGB.destination, {D.OB2}),
    # step 2: minted -> frame text wins; referenced -> claim text wins
    (node("E", "it"), FR.effectiveText, {lit("Cells grew faster")}),
    (node("E2", "it"), FR.effectiveText, {lit("Cells grew faster")}),
    (node("E3", "it"), FR.effectiveText, {lit("Existing claim")}),
    (node("E4", "it"), FR.effectiveText, {lit("Original wording")}),
]
anomalies = {
    (node("E4", "observationStatement"), "foreign title on minted claim", "Later rewording"),
    (node("E3", "it"), "frame text differs from referenced claim", "Other text"),
}
types = [
    (E_os, MIRA.Claim),
    (E_obs, MIRA.interprets),
    (node("E", "epistemicLinkRule"), MIRA.supports),
    (node("E", "epistemicLinkRule"), MIRA.epistemicLink),
    (node("E2", "epistemicLinkRule"), MIRA.opposes),
]

failed = False
for s, p, values in expected:
    got = set(g.objects(s, p))
    if got != values:
        failed = True
        print(f"FAIL {s} {p}: expected {sorted(values)}, got {sorted(got)}")
for s, t in types:
    if (s, RDF.type, t) not in g:
        failed = True
        print(f"FAIL {s} not a {t}")
got_anomalies = {
    (r.node, str(r.kind), str(r.text)) for r in g.query((HERE / "text_anomalies.rq").read_text())
}
if got_anomalies != anomalies:
    failed = True
    print(f"FAIL anomalies: expected {sorted(anomalies)}, got {sorted(got_anomalies)}")
print("FAIL" if failed else "OK")
sys.exit(1 if failed else 0)
