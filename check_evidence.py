"""Check the two-layer Evidence frames in evidence.ttl (+ evidence_edge_cases.ttl).

Step 1 is the OWL RL closure; step 2 is effective_text.rq. Text anomalies come
from text_anomalies.rq.

Run: uv run python check_evidence.py
"""

import sys
from pathlib import Path

import owlrl
import rdflib
from rdflib.namespace import DCTERMS, RDF

D = rdflib.Namespace("http://example.org/frames/data/")
DGB = rdflib.Namespace("https://discoursegraphs.com/schema/dg_base#")
MIRA = rdflib.Namespace("http://purl.org/mira-science/mira#")
BYC = rdflib.Namespace("http://example.org/bycelium#")
FR = rdflib.Namespace("http://example.org/frames/rules#")
HERE = Path(__file__).parent


def node(record, key="it"):
    return rdflib.URIRef(f"{D[record]}#{key}")


def lit(s):
    return rdflib.Literal(s)


g = rdflib.Graph()
g.parse(HERE / "evidence.ttl")
g.parse(HERE / "evidence_edge_cases.ttl")
owlrl.DeductiveClosure(owlrl.OWLRL_Semantics).expand(g)
g.update((HERE / "effective_text.rq").read_text())

E1_title = "X-ray diffraction of DNA fibers produced an X-shaped pattern with 3.4 nm spacing"
E3_title = str(g.value(node("E3"), DCTERMS.title))
E1_os, E3_os = node("E1", "observationStatement"), node("E3", "observationStatement")

# (subject, property, exact expected set of values)
expected = [
    # Evidence E1: observation statement, interpretation, origin activity
    (E1_os, DCTERMS.title, {lit(E1_title)}),
    (E1_os, FR.effectiveText, {lit(E1_title)}),
    (node("E1", "interpretationLink"), DGB.source, {E1_os}),
    (node("E1", "interpretationLink"), DGB.destination, {D.Photo51}),
    (node("E1"), MIRA.observationOriginActivity, {D.S1}),
    # L1 / L2: re-contextualization (default text), epistemic link, polarity
    (node("L1", "recontextualized"), DCTERMS.title, set()),
    (node("L1", "recontextualized"), FR.effectiveText, {lit(E1_title)}),
    (node("L1", "recontextualization"), DGB.source, {E1_os}),
    (node("L1", "recontextualization"), DGB.destination, {node("L1", "recontextualized")}),
    (node("L1", "epistemicLink"), DGB.source, {node("L1", "recontextualized")}),
    (node("L1", "epistemicLink"), DGB.destination, {D.C1}),
    (node("L2", "epistemicLink"), DGB.source, {node("L2", "recontextualized")}),
    (node("L2", "epistemicLink"), DGB.destination, {D.C2}),
    (node("L2", "recontextualization"), DGB.source, {E1_os}),
    # Bycelium mapping
    (node("L1", "bycelium"), BYC.contribution, {D.Photo51}),
    (node("L1", "bycelium"), BYC.premise, {node("L1", "recontextualized")}),
    (node("L1", "bycelium"), BYC.target, {D.C1}),
    # Ivermectin: reformulation on L3 wins; L5 keeps the default
    (node("L3", "recontextualized"), FR.effectiveText,
     {lit("Ivermectin inhibits SARS-CoV-2 replication.")}),
    (node("L3", "recontextualization"), DGB.source, {E3_os}),
    (node("L3", "epistemicLink"), DGB.source, {node("L3", "recontextualized")}),
    (node("L5", "recontextualized"), FR.effectiveText, {lit(E3_title)}),
    # Edge cases: referenced claim wins; minted claim keeps its frame's text
    (D.K, FR.effectiveText, {lit("Existing claim")}),
    (node("X2", "observationStatement"), FR.effectiveText, {lit("Original wording")}),
    (node("Y1", "recontextualized"), FR.effectiveText, {lit("Existing claim")}),
]
types = [
    (E1_os, MIRA.Claim, True),
    (node("E1", "interpretationLink"), MIRA.interprets, True),
    (node("L1", "recontextualized"), MIRA.Claim, True),
    (node("L1", "recontextualization"), MIRA.recontextualizes, True),
    (node("L1", "epistemicLink"), MIRA.supports, True),
    (node("L2", "epistemicLink"), MIRA.opposes, True),
    (node("L1", "bycelium"), BYC.Evidence, True),
    # evidence links are recognized by their subject
    (node("L1"), MIRA.EvidenceLink, True),
    (node("L4"), MIRA.EvidenceLink, True),
    (node("L1", "epistemicLink"), MIRA.EvidenceLink, False),
    # link-to-link: the opposed re-contextualization is Arguable, not a Claim
    (node("L3", "recontextualization"), MIRA.Arguable, True),
    (node("L3", "recontextualization"), MIRA.Claim, False),
]
anomalies = {
    (node("X2", "observationStatement"), "foreign title on minted claim", "Later rewording"),
    (node("X1"), "evidence title differs from referenced claim",
     "Paraphrase of the existing claim"),
}

failed = False
for s, p, values in expected:
    got = set(g.objects(s, p))
    if got != values:
        failed = True
        print(f"FAIL {s} {p}: expected {sorted(values)}, got {sorted(got)}")
for s, t, present in types:
    if ((s, RDF.type, t) in g) != present:
        failed = True
        print(f"FAIL {s} {'not ' if present else ''}a {t}")
got_anomalies = {
    (r.node, str(r.kind), str(r.text)) for r in g.query((HERE / "text_anomalies.rq").read_text())
}
if got_anomalies != anomalies:
    failed = True
    print(f"FAIL anomalies: expected {sorted(anomalies)}, got {sorted(got_anomalies)}")

# Materialization fixtures (README, "Materialization"). Step 1 only: OWL RL closure.


def closure(drop=lambda t: False, add=()):
    h = rdflib.Graph()
    h.parse(HERE / "evidence.ttl")
    h.parse(HERE / "evidence_edge_cases.ttl")
    for t in [t for t in h if drop(t)]:
        h.remove(t)
    for t in add:
        h.add(t)
    owlrl.DeductiveClosure(owlrl.OWLRL_Semantics).expand(h)
    return h


def is_trigger(t):
    return str(t[1]).startswith(str(FR)) and str(t[2]).startswith(str(D))


def subframe_iris(h):
    terms = {x for t in h for x in (t[0], t[2]) if isinstance(x, rdflib.URIRef)}
    return {x for x in terms if str(x).startswith(str(D)) and "#" in x and not x.endswith("#it")}


# 1. Without triggers, OWL RL mints nothing: the only subframe IRIs in the closure are
#    those the stored data already mentions (K3's opposes target, X2's foreign title).
stored = rdflib.Graph()
stored.parse(HERE / "evidence.ttl")
stored.parse(HERE / "evidence_edge_cases.ttl")
for t in [t for t in stored if is_trigger(t)]:
    stored.remove(t)
mentioned = subframe_iris(stored)
got = subframe_iris(closure(drop=is_trigger))
if got != mentioned:
    failed = True
    print(f"FAIL no triggers: new subframe IRIs {sorted(got - mentioned)}")

# 2. On demand (no cascade in OWL): L3#recontextualization's source stays empty until
#    E3#observationStatement is materialized, then fills in by itself.
E3_trigger = (node("E3"), FR.observationStatementRule, E3_os)
L3_rc = node("L3", "recontextualization")
for label, h, want in [
    ("without E3 trigger", closure(drop=lambda t: t == E3_trigger), set()),
    ("with E3 trigger", closure(), {E3_os}),
]:
    got = set(h.objects(L3_rc, DGB.source))
    if got != want:
        failed = True
        print(f"FAIL on demand, {label}: L3#recontextualization source {sorted(got)}")

print("FAIL" if failed else "OK")
sys.exit(1 if failed else 0)
