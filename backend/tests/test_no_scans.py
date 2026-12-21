"""Guard tests ensuring zero DynamoDB table scans in code or IAM policy.

- Uses Python AST inspection (not regex) across backend/ and infra/ so valid
  Query parameters such as `ScanIndexForward=False` are never falsely flagged.
- Parses infra/iam-policy.json as JSON and fails if any Allow statement grants
  `dynamodb:Scan`, `dynamodb:Scan*`, `dynamodb:*`, `*`, or matching wildcards.
"""

from __future__ import annotations

import ast
import fnmatch
import json
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
THIS_FILE = Path(__file__).resolve()
SCAN_TARGET_DIRS = (REPO_ROOT / "backend", REPO_ROOT / "infra")
SKIP_DIRS = frozenset({"__pycache__", ".venv", "venv", ".pytest_cache"})


def _iter_python_files() -> list[Path]:
    files: list[Path] = []
    for target_dir in SCAN_TARGET_DIRS:
        if not target_dir.exists():
            continue
        for path in target_dir.rglob("*.py"):
            if path.resolve() == THIS_FILE:
                continue
            if any(part in SKIP_DIRS for part in path.parts):
                continue
            files.append(path)
    return sorted(files)


def _find_scan_calls(source: str, filepath: Path) -> list[str]:
    tree = ast.parse(source, filename=str(filepath))
    violations: list[str] = []

    for node in ast.walk(tree):
        if not isinstance(node, ast.Call):
            continue

        # Flag `.scan(...)` attribute calls
        if isinstance(node.func, ast.Attribute) and node.func.attr == "scan":
            violations.append(f"{filepath.relative_to(REPO_ROOT)}:{node.lineno}: .scan() call")
            continue

        # Flag `get_paginator("scan")` (positional or operation_name keyword)
        is_paginator = (
            isinstance(node.func, ast.Attribute) and node.func.attr == "get_paginator"
        ) or (isinstance(node.func, ast.Name) and node.func.id == "get_paginator")

        if is_paginator:
            op_node: ast.expr | None = node.args[0] if node.args else None
            if op_node is None:
                for kw in node.keywords:
                    if kw.arg == "operation_name":
                        op_node = kw.value
                        break
            if (
                isinstance(op_node, ast.Constant)
                and isinstance(op_node.value, str)
                and op_node.value.strip().lower() == "scan"
            ):
                violations.append(
                    f"{filepath.relative_to(REPO_ROOT)}:{node.lineno}: get_paginator('scan') call"
                )

    return violations


def test_no_dynamodb_scans_in_code() -> None:
    violations: list[str] = []
    for filepath in _iter_python_files():
        source = filepath.read_text(encoding="utf-8")
        violations.extend(_find_scan_calls(source, filepath))

    assert not violations, "Forbidden DynamoDB scan calls detected:\n" + "\n".join(violations)


def test_iam_policy_denies_dynamodb_scan() -> None:
    policy_path = REPO_ROOT / "infra" / "iam-policy.json"
    policy = json.loads(policy_path.read_text(encoding="utf-8"))

    disallowed_exact = {"*", "dynamodb:*", "dynamodb:scan", "dynamodb:scan*"}
    violations: list[str] = []

    for stmt in policy.get("Statement", []):
        if stmt.get("Effect") != "Allow":
            continue
        actions = stmt.get("Action", [])
        if isinstance(actions, str):
            actions = [actions]
        for action in actions:
            lowered = str(action).strip().lower()
            if lowered in disallowed_exact or fnmatch.fnmatchcase("dynamodb:scan", lowered):
                sid = stmt.get("Sid", "<unnamed>")
                violations.append(f"Statement '{sid}' allows forbidden action '{action}'")

    assert not violations, "IAM policy permits DynamoDB Scan:\n" + "\n".join(violations)
