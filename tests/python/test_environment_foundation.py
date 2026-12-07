import os
import platform
import sys

from hypothesis import given
from hypothesis import strategies as st


def test_python_runtime_baseline() -> None:
    assert sys.version_info >= (3, 12)
    assert sys.version_info < (3, 13)
    assert os.name == "posix"
    assert platform.machine() in {"arm64", "x86_64", "aarch64"}


@given(st.lists(st.integers(min_value=-10_000, max_value=10_000), max_size=50))
def test_hypothesis_sorting_invariants(values: list[int]) -> None:
    sorted_vals = sorted(values)
    assert len(sorted_vals) == len(values)
    assert all(a <= b for a, b in zip(sorted_vals, sorted_vals[1:], strict=False))
