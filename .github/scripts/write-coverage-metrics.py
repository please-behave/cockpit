"""Write combined Rust and TypeScript line coverage for the Statistics workflow."""

import json
import sys
from pathlib import Path
from typing import TypedDict, cast

ARGUMENT_COUNT = 4


class LineCounts(TypedDict):
    count: int
    covered: int


def line_coverage(rust_summary_path: Path, vitest_summary_path: Path) -> float:
    rust_summary = cast("dict[str, list[dict[str, dict[str, LineCounts]]]]", json.loads(rust_summary_path.read_text(encoding="utf-8")))
    vitest_summary = cast("dict[str, dict[str, dict[str, int]]]", json.loads(vitest_summary_path.read_text(encoding="utf-8")))
    rust_lines = rust_summary["data"][0]["totals"]["lines"]
    vitest_lines = vitest_summary["total"]["lines"]
    if not rust_lines["count"] or not vitest_lines["total"]:
        message = "Both coverage reports must contain measurable lines"
        raise ValueError(message)
    covered = rust_lines["covered"] + vitest_lines["covered"]
    total = rust_lines["count"] + vitest_lines["total"]
    return round(100 * covered / total, 2)


def write_metrics(rust_summary_path: Path, vitest_summary_path: Path, output_dir: Path) -> None:
    output_dir.mkdir(parents=True, exist_ok=True)
    metric = {
        "id": "coverage",
        "label": "coverage",
        "value": line_coverage(rust_summary_path, vitest_summary_path),
        "kind": "percent",
        "badge": True,
    }
    _ = (output_dir / "coverage.json").write_text(json.dumps(metric, indent=2) + "\n", encoding="utf-8")


def main(argv: list[str]) -> int:
    if len(argv) != ARGUMENT_COUNT:
        print("Usage: write-coverage-metrics.py <llvm-cov-summary.json> <coverage-summary.json> <output-dir>", file=sys.stderr)
        return 2
    write_metrics(Path(argv[1]), Path(argv[2]), Path(argv[3]))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv))
    except Exception as error:
        print(f"ERROR: {type(error).__name__}: {error}", file=sys.stderr)
        sys.exit(2)
