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
- PostgreSQL 17 or a compatible supported PostgreSQL version

## Development commands

```bash
npm install
npm run check
```

Copy `.env.example` to `.env` and replace the example PostgreSQL credentials with your
local development and test database credentials. The API requires `DATABASE_URL`; it
does not create or administer the database server.

You can verify the configured database connection from the API workspace:

```bash
set -a
source .env
set +a
npm run db:check --workspace @conforge/api
```

Database schema changes use generated, reviewable Drizzle migrations:

```bash
npm run db:generate --workspace @conforge/api -- --name=describe_change
npm run db:migrations:check --workspace @conforge/api
npm run db:migrate --workspace @conforge/api
```

Always review generated SQL in `migrations` before applying it. The initial
`app_installations` table establishes the tenant boundary using the trusted Forge
installation ID; application tables will reference its internal UUID.

Start the remote API after exporting the variables from `.env`:

```bash
npm run dev --workspace @conforge/api
```

`GET /health` reports whether the API process is running. `GET /ready` additionally
checks PostgreSQL and returns `503` when the database is unavailable. API logs are
structured JSON and redact Forge authentication headers.

Useful individual commands:

```bash
npm run build
npm run format
npm run lint
npm run test
npm run typecheck
```

Forge configuration will be added in a later implementation milestone.
