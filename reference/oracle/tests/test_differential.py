"""Compares the code in src/ with the compiled Lean spec on generated inputs."""
import collections
import json
import os
import subprocess
from pathlib import Path

from hypothesis import HealthCheck, given, settings, strategies as st
from hypothesis.database import DirectoryBasedExampleDatabase

from oracle_target import call

SPEC = Path(__file__).resolve().parents[1] / "spec"
BINARY = SPEC / ".lake" / "build" / "bin" / ("oracle.exe" if os.name == "nt" else "oracle")
EXAMPLES = int(os.environ.get("ORACLE_EXAMPLES", "3000"))

settings.register_profile(
    "oracle",
    max_examples=EXAMPLES,
    deadline=None,
    suppress_health_check=list(HealthCheck),
    database=DirectoryBasedExampleDatabase(SPEC / ".lake" / "hypothesis"),
)
settings.load_profile("oracle")

_spec = subprocess.Popen([str(BINARY)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8")
seen = collections.Counter()


def spec(value):
    _spec.stdin.write(json.dumps(value) + "\n")
    _spec.stdin.flush()
    line = _spec.stdout.readline()
    assert line, "the spec program stopped"
    answer = json.loads(line)
    assert "unreadable" not in answer, f"the harness sent something that is not JSON: {value!r}"
    return answer


def same(value):
    """Exact equality. Comparing as text keeps 1, 1.0 and true apart, which Python's == does not."""
    expected = spec(value)
    seen[expected.get("error", "ok")] += 1
    got = call(value)
    text = [json.dumps(x, sort_keys=True) for x in (expected, got)]
    assert text[0] == text[1], f"\n  input: {json.dumps(value)}\n  spec:  {text[0]}\n  code:  {text[1]}"


MAX_BALANCE = 100_000_000
DAILY = 5_000_000
OUTCOMES = {"ok", "MALFORMED", "INVALID_STATE", "FROZEN", "INVALID_AMOUNT", "DAILY_LIMIT", "INSUFFICIENT_FUNDS", "RECEIVER_FULL"}


def near(*edges):
    """Values on and around each limit, where most mistakes are."""
    return st.sampled_from([e + d for e in edges for d in (-2, -1, 0, 1, 2)])


money = near(0, DAILY, MAX_BALANCE) | st.integers(0, MAX_BALANCE) | st.integers()


@st.composite
def requests(draw):
    """Mostly sensible requests, often right at a limit, half of them with money and room to spare."""
    sender, receiver, sent = draw(money), draw(money), draw(near(0, DAILY) | st.integers(0, DAILY))
    if draw(st.booleans()):
        sender, receiver = MAX_BALANCE, MAX_BALANCE - draw(st.integers(1, DAILY))
    amount = draw(near(0, sender, DAILY - sent, MAX_BALANCE - receiver) | st.integers(1, DAILY) | st.integers())
    return {"sender": sender, "receiver": receiver, "sent_today": sent, "frozen": draw(st.sampled_from([False] * 7 + [True])), "amount": amount}


def any_value():
    """Values of every type, without whole floats such as 1.0, whose type JSON leaves open."""
    return st.none() | st.booleans() | st.text(max_size=5) | st.sampled_from([0.5, -1.5, "1", [], {}, [1]]) | st.integers()


junk = any_value()


@st.composite
def broken(draw):
    """A request with a field missing, added, or of the wrong type."""
    value = draw(requests())
    key = draw(st.sampled_from(sorted(value)))
    how = draw(st.sampled_from(["missing", "extra", "replaced", "renamed"]))
    if how in ("missing", "renamed"):
        kept = value.pop(key)
        if how == "renamed":
            value[key.upper()] = kept
    else:
        value[key if how == "replaced" else draw(st.text(max_size=5))] = draw(junk)
    return value


def test_approved_examples():
    """The cases the user approved, every time and not only when chance finds them."""
    for example in json.loads((SPEC / "examples.json").read_text(encoding="utf-8")):
        assert spec(example["input"]) == example["output"], example["say"]
        same(example["input"])


@given(requests())
def test_requests(value):
    same(value)


@given(broken())
def test_broken_requests(value):
    same(value)


@given(st.recursive(junk, lambda c: st.lists(c, max_size=3) | st.dictionaries(st.text(max_size=5), c, max_size=6), max_leaves=8))
def test_any_json(value):
    same(value)


def test_every_outcome_was_reached():
    """Runs last. Agreement means little for an outcome the generators never produce."""
    if EXAMPLES >= 1000:
        assert not OUTCOMES - set(seen), f"never generated: {sorted(OUTCOMES - set(seen))}"
        assert not set(seen) - OUTCOMES, f"not listed in OUTCOMES: {sorted(set(seen) - OUTCOMES)}"
