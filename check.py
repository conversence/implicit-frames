"""Check that OWL RL entails the subframe contents in example.ttl.

Run: uv run python check.py
"""

import sys
from pathlib import Path

import owlrl
import rdflib
from rdflib.namespace import RDF

EX = rdflib.Namespace("http://example.org/frames/")
DGB = rdflib.Namespace("https://discoursegraphs.com/schema/dg_base#")

g = rdflib.Graph().parse(Path(__file__).parent / "example.ttl")
owlrl.DeductiveClosure(owlrl.OWLRL_Semantics).expand(g)

sub = rdflib.URIRef(EX["F"] + "#supportTriple")
expected = [
    (RDF.type, EX.br),
    (RDF.predicate, EX.br),
    (DGB.source, EX.x),
    (DGB.destination, EX.y),
    (EX.supportTripleOf, EX.F),
]
missing = [(p, o) for p, o in expected if (sub, p, o) not in g]
for p, o in missing:
    print("missing:", p, o)
# Not entailed by design (needs a non-OWL rule): the flattened edge.
print("flattened edge entailed:", (EX.x, EX.br, EX.y) in g)
sys.exit(1 if missing else 0)
