# From a change to a version

A single version covers this monorepo. Conventional Commits describe changes. Release-please owns the release PR, package versions, CHANGELOG and GitHub release. Ordinary changes do not add a changeset or manually edit a version.

```text
PR → reusable checks: Biome, TypeScript, PostgreSQL/API/MCP tests, build
   → artifact naming the exact tested Git tree
merge to main → prove the same tree passed the merged PR gate
              → reuse proof, or run the same checks when proof is absent
              → release-please opens/updates its release PR
release PR merge → the same verified path → version/tag/GitHub release
```

`.github/scripts/tested-tree.py` implements the exact-tree gate. It requires a successful pull-request workflow, a non-expired tree artifact and a head associated with the merged commit. Missing API permission, expired evidence or any mismatch reruns the gate. Similar commit messages or a green check on a different tree are not enough.

The checks are defined once in `checks.yml`. PR cancellation avoids wasting work on superseded heads; main runs are serialized so a release is not cancelled midway. There is no deploy job, automatic image push or extra changeset/version gate.

## Repository setup before the first remote run

1. Create the intended GitHub repository and select main/PR protections and squash-merge policy.
2. Require the reusable quality gate and conventional squash titles in review.
3. Allow GitHub Actions to create pull requests (Settings → Actions → Workflow permissions). The release job uses the workflow token. That token cannot trigger checks on the release PR it opens, so the PR shows none; its merge is still verified on main (no PR proof, so `checks` runs) before release-please tags it. Use a GitHub App token instead if the release PR itself must show checks.
4. Enable Actions and artifact access. Do not set a privileged release secret on untrusted PR jobs; it is referenced only on the verified main path.

The release-please configuration updates root and workspace package manifests. While the version is below 1.0.0, a breaking change (`feat!:`) bumps the minor version rather than the major version. Package metadata supplies API/MCP application versions; the content profile version changes only when its contract changes.

The local checks validate the source and configuration, not GitHub's permissions or a completed release. Once the remote is connected, inspect the first PR gate, exact-tree reuse and release PR before claiming the release loop is operational. Image registry publication and deployment remain a separate explicit delivery path.
