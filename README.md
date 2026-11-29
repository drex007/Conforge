# Conforge

Conforge is a Jira release-readiness and decision-history app. It combines Jira release
work, blockers, required verification, linked pull requests, and prior rollout outcomes
into a single review.

## Repository layout

- `apps/frontend` — React Custom UI rendered in the Jira project page.
- `apps/api` — remote Node.js API for integrations, business logic, and persistence.
- `packages/contracts` — request and response contracts shared by the applications.
- `packages/readiness` — deterministic release-readiness rules.
- `tests` — repository-level tests and future integration fixtures.

## Requirements

- Node.js 22 or newer
- npm 11 or newer

## Development commands

```bash
npm install
npm run check
```

Useful individual commands:

```bash
npm run build
npm run format
npm run lint
npm run test
npm run typecheck
```

Local PostgreSQL and Forge configuration will be added in the next implementation
milestones.
