# AGENTS.md

## Repository Purpose
This repository owns the Rising World manager backend.

It is a standalone TypeScript/Express service and must not depend on workspace-root orchestration files for development, validation, release, or deployment.

## Ownership
Owns:
- REST API behavior
- Express routing, handlers, DTOs, validation, services, mappers, and database adapters
- Docker deployment behavior for the backend
- backend runtime, persistence, and test coverage rules

Does not own:
- in-game Rising World plugin behavior
- frontend UI workflows
- workspace-root orchestration rules

## Mandatory Workflow Rules
- Use Yarn, not npm or pnpm.
- Preserve the configured Node.js LTS baseline and keep `package.json`, Docker, CI, and docs aligned when runtime changes.
- Preserve the existing source layering: router, handler, DTO, validator, service, mapper, database adapter, interfaces, utils.
- Keep TypeScript files in kebab-case.
- Follow `.codex/agents/*.toml` for local agent roles, task classes, context loading, and escalation.
- Follow `docs/policies/repository-policy.md` for reusable governance rules.
- Keep `README.md`, `CHANGELOG.md` when present, and `PLANS.md` aligned with behavior or structure changes.

## Validation
- Run `yarn build` for build-impacting changes.
- Run `yarn test` when tests are present or behavior changes.
- Review Docker and CI when runtime, packaging, or deployment behavior changes.

## CodeMap

For unfamiliar modules and cross-repository impact, start at [the local CodeMap](.codemap/README.md) and use the [CodeMap skill](.agents/skills/codemap/SKILL.md). Verify relevant source and update and validate affected entries when indexed information changes.

## Temporary resources — definition of done

- Every agent owns its scratch files, processes and delegated work. Pass these
  rules to every delegate. Use a private `mktemp -d` run under an absolute
  `RW_TEMP_ROOT` (default `${XDG_CACHE_HOME:-$HOME/.cache}/risingworld/runs`)
  outside Git or explicitly ignored. Record task, owner and state in RUN,
  assign unique subdirectories and track shared users until the last exits.
- Reuse safe persistent Maven, Yarn and npm caches. Serialize conflicting
  installs or isolate divergent artifacts, SNAPSHOTs and clean verification.
  Never routinely copy whole caches. Remove temporary stores after use.
- At last use, including failure or cancellation, stop owned services and
  remove disposable outputs. Use teardown where safe. Automate deletion only
  inside verified owned scratch areas. Never sweep TMPDIR, shared caches,
  active or foreign runs, or delete by age. Before removing clones or worktrees
  verify delivery, dirty files, local-only history and other users. Preserve
  needed work and branches. Use `git worktree remove`, never recursive deletion
  of registered trees. Review stale registrations before pruning.
- Verify delegates finished, cleanup and Git registrations before closing.
  Report cleanup even if empty. List each required recovery item or blocker
  with absolute path, task, owner, reason, approximate size and cleanup date
  or trigger. Recheck at that point. Unresolved cleanup stays open.
