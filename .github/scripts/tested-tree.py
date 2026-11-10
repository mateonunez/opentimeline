"""Say whether a main commit's tree already passed the pull-request gate; any doubt runs the gate again."""
import json
import os
import subprocess
import sys

REPO = os.environ["GITHUB_REPOSITORY"]
PR_WORKFLOW = ".github/workflows/pull-request.yml"


def api(path):
    result = subprocess.run(
        ["gh", "api", "--hostname", "github.com", path],
        text=True, capture_output=True, timeout=30,
    )
    if result.returncode:
        raise RuntimeError(f"GitHub request failed: {path}")
    return json.loads(result.stdout)


def proof(sha):
    tree = api(f"repos/{REPO}/git/commits/{sha}")["tree"]["sha"]
    heads = {pr["head"]["sha"] for pr in api(f"repos/{REPO}/commits/{sha}/pulls") if pr.get("merged_at")}
    artifacts = api(f"repos/{REPO}/actions/artifacts?name=checked-tree-{tree}&per_page=100")["artifacts"]
    for artifact in artifacts:
        head = (artifact.get("workflow_run") or {}).get("head_sha")
        if artifact["expired"] or head not in heads:
            continue
        run = api(f"repos/{REPO}/actions/runs/{artifact['workflow_run']['id']}")
        if run["path"] == PR_WORKFLOW and run["event"] == "pull_request" and run["conclusion"] == "success":
            return f"PR gate run {run['id']} passed tree {tree} at head {head}"
    return None


def main():
    try:
        found = proof(sys.argv[1])
    except Exception as error:
        found = None
        print(f"cannot prove the tree was tested: {error}", file=sys.stderr)
    print(found or "no passed PR gate for this tree; the gate runs", file=sys.stderr)
    print(f"tested={'true' if found else 'false'}")


if __name__ == "__main__":
    main()
