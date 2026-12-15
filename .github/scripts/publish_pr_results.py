import argparse
import json
import os
import re
import urllib.error
import urllib.request
from pathlib import Path

MARKER = "<!-- openhands-test-generation-results -->"


def read_json(path):
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def clean_text(value, limit=1200):
    text = str(value or "")
    text = re.sub(
        r"(?i)\b(api[_-]?key|access[_-]?token|password|passwd|secret|authorization)"
        r"(\s*[:=]\s*)([^\s,;]+)",
        r"\1\2[REDACTED]",
        text,
    )
    text = re.sub(
        r"\b(gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,})\b",
        "[REDACTED]",
        text,
    )
    text = re.sub(r"(?i)\bBearer\s+\S+", "Bearer [REDACTED]", text)
    text = text.replace("@", "@\u200b")
    return "".join(c for c in text if c in "\n\t" or ord(c) >= 32)[:limit]


def inline(value):
    text = clean_text(value, 500)
    for char in ("\\", "`", "*", "_", "[", "]", "<", ">", "|"):
        text = text.replace(char, "\\" + char)
    return text.replace("\n", " ")


def determine_test_status(report, results):
    environment_ready = (
        report.get("environment_ready") is True
        or results.get("environment_ready") is True
    )
    attempted = report.get("test_execution_attempted")
    executed = report.get("test_suite_executed") is True

    if not environment_ready or attempted is False:
        return "NOT EXECUTED"
    if not executed:
        return "UNKNOWN" if attempted is True else "NOT EXECUTED"

    exit_code = report.get(
        "harness_final_exit_code",
        results.get("final_exit_code"),
    )
    if not isinstance(exit_code, int) or isinstance(exit_code, bool):
        return "UNKNOWN"

    return "PASSED" if exit_code == 0 else "FAILED"


def build_comment(report, results, test_cases, artifact_url):
    status = determine_test_status(report, results)

    lines = [
        MARKER,
        "## OpenHands test-generation results",
        "",
        f"**Test execution:** `{status}`",
    ]

    if status == "NOT EXECUTED":
        lines.append(
            "The test suite was not executed. Check environment preparation "
            "and workflow logs for the reason."
        )
    elif status == "UNKNOWN":
        lines.append("The test execution result could not be verified.")
    else:
        command = (
            report.get("validated_test_command")
            or results.get("validated_test_command")
        )
        if command:
            lines.append(f"**Validated test command:** `{inline(command)}`")

    if report.get("report_valid") is False:
        lines.append("\n**Report validation:** Failed.")

    if report.get("application_diff_valid") is False:
        lines.append("\n**Application diff validation:** Failed.")

    changed = report.get("modified_files", [])
    if isinstance(changed, list) and changed:
        lines.extend(["", "### Files identified or modified"])
        lines.extend(f"- `{inline(name)}`" for name in changed[:25])

    blockers = report.get("blockers", [])
    if isinstance(blockers, list) and blockers:
        lines.extend(["", "### Environment and execution blockers"])
        for blocker in blockers[:10]:
            lines.append(f"- {inline(blocker)}")

    failures = report.get("failures", [])
    if isinstance(failures, list) and failures:
        lines.extend(["", "### Reported failures"])
        for failure in failures[:8]:
            if not isinstance(failure, dict):
                continue
            lines.append(
                f"- **{inline(failure.get('category', 'unknown'))}** — "
                f"{inline(failure.get('failing_test', 'Unspecified test'))}"
            )
            for field, label in (
                ("evidence", "Evidence"),
                ("root_cause", "Diagnosis"),
                ("root_cause_evidence", "Diagnosis evidence"),
                ("repair_action", "Suggested action"),
            ):
                value = failure.get(field)
                if value:
                    lines.append(f"  - {label}: {inline(value)}")


    if report.get("runner_error"):
        lines.extend(["", "### Runner error", inline(report["runner_error"])])

    if test_cases.strip():
        # Tilde fences avoid accidental Markdown fence termination.
        safe_cases = clean_text(test_cases, 5500).replace("~~~", "~~\u200b~")
        lines.extend(["", "### Generated test cases", "", "~~~text",
                      safe_cases, "~~~"])
        if len(test_cases) > 5500:
            lines.append(
                "_The document was shortened here. Download the full artifact._"
            )
    else:
        lines.extend(["", "No test-case document was available."])

    if (
        artifact_url.startswith("https://github.com/")
        and not any(char.isspace() for char in artifact_url)
    ):
        lines.extend([
            "",
            f"[Download generated tests, test_cases.txt and reports]({artifact_url})",
        ])

    lines.extend([
        "",
        "_See the workflow artifact and logs for full execution details._",
    ])
    return "\n".join(lines)


def github_request(method, url, token, payload=None):
    data = None if payload is None else json.dumps(payload).encode("utf-8")
    request = urllib.request.Request(
        url,
        data=data,
        method=method,
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "Content-Type": "application/json",
            "User-Agent": "OpenHands-PR-Test-Reporter",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            body = response.read()
            return json.loads(body) if body else {}, response.headers
    except urllib.error.HTTPError as exc:
        error_body = exc.read().decode("utf-8", errors="replace")
        print(f"GitHub API request failed: HTTP {exc.code} {exc.reason}")
        if error_body:
            print("GitHub API response:", clean_text(error_body, 1000))
        raise


def find_owned_comment(comments):
    """Find only this workflow's own comment; never overwrite a user's comment."""
    for comment in comments:
        if not isinstance(comment, dict):
            continue
        user = comment.get("user")
        if (
            MARKER in comment.get("body", "")
            and isinstance(user, dict)
            and user.get("login") == "github-actions[bot]"
        ):
            return comment
    return None


def upsert_comment(repository, pr_number, token, body):
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository):
        raise ValueError("Invalid repository")
    if not pr_number.isdigit():
        raise ValueError("Invalid PR number")

    base = f"https://api.github.com/repos/{repository}"
    url = f"{base}/issues/{pr_number}/comments?per_page=100"
    existing = None

    while url:
        comments, headers = github_request("GET", url, token)
        existing = find_owned_comment(comments)
        if existing:
            break

        link = headers.get("Link", "")
        match = re.search(r'<([^>]+)>;\s*rel="next"', link)
        url = match.group(1) if match else None

    if existing:
        comment_url = f"{base}/issues/comments/{existing['id']}"
        result, _ = github_request(
            "PATCH", comment_url, token, {"body": body}
        )
        print(f"Updated OpenHands comment {result.get('id')}.")
    else:
        result, _ = github_request(
            "POST",
            f"{base}/issues/{pr_number}/comments",
            token,
            {"body": body},
        )
        print(f"Created OpenHands comment {result.get('id')}.")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--artifact-dir", required=True)
    args = parser.parse_args()

    directory = Path(args.artifact_dir)
    report = read_json(directory / "openhands-report.json")
    results = read_json(directory / "openhands-test-results.json")

    try:
        cases = (directory / "test_cases.txt").read_text(encoding="utf-8")
    except OSError:
        cases = ""

    body = build_comment(
        report,
        results,
        cases,
        os.getenv("ARTIFACT_URL", ""),
    )

    token = os.getenv("GITHUB_TOKEN", "")
    if not token:
        raise RuntimeError("Trusted publisher has no GITHUB_TOKEN")

    upsert_comment(
        os.getenv("GITHUB_REPOSITORY", ""),
        os.getenv("PR_NUMBER", ""),
        token,
        body,
    )


if __name__ == "__main__":
    main()
