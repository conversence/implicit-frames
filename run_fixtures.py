"""Cross-check the conformance fixtures against the OWL path.

The rule table (rules/*.rules.json) and the OWL rules (evidence.ttl) are written
separately. This runs each fixture's data through the OWL RL closure plus
effective_text.rq, and checks the `describe` expectations against the result, so the
two forms of the rules cannot drift apart unnoticed.

Only fixtures with "stripTriggers": false are checked, and only their `describe` steps:
OWL alone has no cascade and no reference rule (library.md, "Materialization"), so the
other steps are library behavior. Two readings differ from the library's on purpose:
- dct:title expectations are read against fr:effectiveText, where step 2 puts the text;
- rdf:type expectations must be among the inferred types, not equal to them, since the
  closure adds superclasses.

Run: uv run python run_fixtures.py
"""

import json
import sys
from pathlib import Path

import owlrl
import rdflib
from rdflib.namespace import DCTERMS, RDF

HERE = Path(__file__).parent
FR = rdflib.Namespace("http://example.org/frames/rules#")
STEP2 = (HERE / "effective_text.rq").read_text()


def expand(prefixes: dict[str, str], curie: str) -> rdflib.URIRef:
    prefix, sep, rest = curie.partition(":")
    if sep and prefix in prefixes:
        return rdflib.URIRef(prefixes[prefix] + rest)
    if "://" in curie:
        return rdflib.URIRef(curie)
    raise ValueError(f"cannot expand {curie!r}")


def check(path: Path) -> list[str]:
    fixture = json.loads(path.read_text())
    if fixture.get("stripTriggers"):
        return [f"skip {path.name}: triggers stripped (library behavior only)"]
    rules = json.loads((path.parent / fixture["rules"]).read_text())
    prefixes = {**rules.get("prefixes", {}), **fixture.get("prefixes", {})}

    def value(v):
        return rdflib.Literal(v["literal"]) if isinstance(v, dict) else expand(prefixes, v)

    g = rdflib.Graph()
    for data in fixture["data"]:
        g.parse(path.parent / data)
    owlrl.DeductiveClosure(owlrl.OWLRL_Semantics).expand(g)
    g.update(STEP2)

    failures, skipped = [], 0
    for i, step in enumerate(fixture["steps"]):
        if step["op"] != "describe":
            skipped += 1
            continue
        subject = expand(prefixes, step["iri"])
        for curie, expected in step["expect"].items():
            prop = expand(prefixes, curie)
            want = {value(v) for v in expected}
            if prop == DCTERMS.title:
                prop = FR.effectiveText
            got = set(g.objects(subject, prop))
            ok = want <= got if prop == RDF.type else want == got
            if not ok:
                failures.append(
                    f"FAIL {path.name} step {i}: {step['iri']} {curie}: "
                    f"expected {sorted(map(str, want))}, got {sorted(map(str, got))}"
                )
    notes = [f"{path.name}: {skipped} non-describe steps skipped"] if skipped else []
    return notes + failures


def main() -> int:
    messages = [m for p in sorted((HERE / "fixtures").glob("*.json")) for m in check(p)]
    for m in messages:
        print(m)
    failed = any(m.startswith("FAIL") for m in messages)
    print("FAIL" if failed else "OK")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
