# Security Model

This document describes how Dethernety protects itself and user data. It covers the security architecture, defaults, and known trade-offs. For reporting vulnerabilities, see [SECURITY.md](../SECURITY.md).

---

## Overview

Dethernety uses a defense-in-depth approach with four independent layers: authentication, API protection, module security, and data protection. Each layer operates independently -- a bypass in one layer is caught by the next. This is an intentional design choice documented in [ADR-006](architecture/decisions/006-defense-in-depth-security.md).

---

## Authentication

The platform delegates authentication to an external OIDC identity provider. It does not store passwords or manage user accounts.

**How it works:**

1. The frontend initiates an OAuth2 Authorization Code flow with PKCE (RFC 7636). PKCE is used because the frontend is a public SPA that cannot securely store client secrets.
2. The identity provider authenticates the user and returns an authorization code.
3. The frontend exchanges the code for JWT tokens (ID token + access token).
4. Every request to the backend includes the JWT in the `Authorization` header.
5. The backend validates the JWT signature against the provider's JWKS endpoint using RS256.

**Provider support:** Cognito, Keycloak, Auth0, Zitadel, and any generic OIDC-compliant provider. Provider presets auto-configure endpoint paths and token claim names. See the [Configuration guide](CONFIGURATION_GUIDE.md) for setup.

**JWKS caching:** The backend caches JWKS keys and refreshes them on a rate-limited schedule to avoid overwhelming the identity provider during key rotation.

**Development mode:** OIDC can be disabled for local development. In production, the environment validation (`environment.validation.ts`) requires all OIDC variables to be configured.

---

## Authorization

Every node type in the platform schema carries the `@authentication` directive, and so does every root query and mutation the schema defines with its own resolver or `@cypher` statement. The directive refuses a request without a verified JWT. The `@neo4j/graphql` library applies it: to generated operations, through their node type's directive, and to `@cypher` fields while it translates the request; and to the root fields the platform resolves itself through the resolver composition it builds for each root type. The platform installs `@neo4j/graphql` 7.2.0 with a patch (`patches/@neo4j__graphql@7.2.0.patch`) that makes that composition cover every such field.

dt-ws adds its own gate in front of every `Query` and `Mutation` field of the composed schema: the platform's own, the ones modules contribute, and the generated ones. A request without a verified user is refused with `UNAUTHENTICATED` before the field's resolver runs, unless authentication is off (below). The resolvers' own checks, such as the admin-only operations, still run inside it, and every module resolver also keeps the same check of its own. Subscriptions are outside this gate; on the default SSE transport they go through the `JwtAuthGuard` described next.

The report-details fields (`reportDetails`, `suggestReportDetails`, `setReportDetails`), which read and set an analysis's report details (the client, author, project and custom fields its reports print), carry `@authentication` and sit behind this gate; their resolver also checks for a verified user itself and then asks the authorization service. That check is for the requested analysis only, while `suggestReportDetails` also reads the other analyses of the same element(s) and returns their client, author, project and custom fields. Today the authorization service allows every request that reaches it, so the suggestion returns nothing the user could not read anyway; a per-analysis authorization added later must also cover the analyses the suggestion reads.

Separately, the NestJS `JwtAuthGuard` protects HTTP-level endpoints -- the SSE subscription controller and the module bundle route (see [Module frontends](#module-frontends)). This means authentication is enforced at three layers: the schema's `@authentication`, dt-ws's root-field gate, and the guard on those HTTP routes.

A few HTTP routes need no sign-in by design: `GET /config`, which the browser reads before it can sign in, the health and readiness probes, and the installation's logo (see [Installation branding](#installation-branding)).

In production, the environment validation refuses to start without OIDC configuration. Outside production with no OIDC configured, the GraphQL context factory and the guard give each request a development user with the admin role (on the GraphQL transports, if the deployment allowlist admits it), so the checks above pass and the request runs as that user. Authentication is off only when, in addition, `ENABLE_NOAUTH=true`: dt-ws's gates are then skipped, and the schema is loaded from its generated copy without `@authentication`. If that copy is missing, dt-ws loads the regular schema with a warning, and the library's check still runs (see [Auth-Disabled Mode](CONFIGURATION_GUIDE.md#auth-disabled-mode-single-user--development)).

---

## Deployment access control

Beyond authenticating users, a deployment can restrict *which* authenticated users it serves. This matters when several deployments share one multi-tenant identity provider: every user in the pool holds a signature-valid token, but a given deployment should serve only its own users.

- **Access allowlist.** `DEPLOYMENT_ALLOWLIST` is a set of token `sub` values the deployment serves (empty/unset = unrestricted, the default — existing deployments are unaffected). A validated-but-unlisted user is rejected on every transport: the GraphQL context factory withholds the credential on the HTTP/WS path, and the `JwtAuthGuard` throws the same `401` as an invalid token on the SSE/REST path — so rejection is indistinguishable from an invalid token (no oracle). Because the schema-layer `@authentication` re-verifies a raw bearer by signature alone as a fallback, the factory clears the raw token, not just the decoded user. On the GraphQL transports the refusal is answered with `extensions.code: UNAUTHENTICATED` — the same code a missing, invalid or expired credential gets — rather than as an internal error, which production masking would otherwise have made it (see [Error handling in production](#error-handling-in-production)). The API's answer is therefore the same for every refused credential; the SPA distinguishes them client-side: a refusal of a token the browser believes current is answered with a forced token refresh and one retry, and only a freshly issued token that is refused again is shown as a "not admitted" page rather than a sign-in prompt. A failed refresh is the ordinary sign-in.
- **Fail-closed bootstrap.** A deployment declared against a shared / multi-tenant IdP (`OIDC_SHARED_POOL=true`) refuses to start if it is network-reachable (`DEPLOYMENT_EXPOSURE=network`) with an empty allowlist, or if `OIDC_AUDIENCE` is unset (without an audience, token validation is signature-only and cannot reject a token minted for another deployment). A loopback-only or auth-disabled development deployment is exempt. See the [Configuration guide](CONFIGURATION_GUIDE.md#deployment-access-multi-tenant-idp).

---

## API protection

### Query limits

GraphQL's flexibility is also an attack vector -- a deeply nested or computationally expensive query can exhaust server resources. The platform enforces:

| Protection | Default | Configurable |
|------------|---------|--------------|
| Query depth limit | 10 | `GQL_QUERY_DEPTH_LIMIT` (1--50) |
| Query complexity limit | 1,000 | `GQL_QUERY_COMPLEXITY_LIMIT` (100--10,000) |
| Request body size | 1 MB | NestJS body parser config |
| `single` filter on an interface or union relationship | Refused | Not configurable |
| Filter budget | 300 | Not configurable |
| Input objects in a request's `where` arguments | 1,000 | Not configurable |
| Input objects in all of a request's arguments | 2,500 | Not configurable |
| Relationship operands in a request's mutation inputs | 640 | Not configurable |
| Scalar size of a request's arguments | 4,000,000 characters | Not configurable |
| Input nesting depth | 64 | Not configurable |
| Selections after fragment expansion | 10,000 | Not configurable |

These defaults are conservative. Deployments with complex modules may need to increase the complexity limit.

**The guards run on every GraphQL transport.** `/graphql` (HTTP), `/graphql/stream` (SSE) and, when `SUBSCRIPTION_TRANSPORT=ws` is set, the graphql-ws WebSocket transport all run the depth rules, the relationship-filter limits and the complexity limit, from one implementation in `apps/dt-ws/src/gql/utils/query-guards.ts`. graphql-ws carries queries and mutations as well as subscriptions, so it runs them for every operation it carries.

**The depth limit is dt-ws's own rule, `depthLimitRule`.** It counts a top-level field at depth 0, a field's selections one level below it, a fragment's selections at the level where it is spread, and does not follow introspection fields. It measures each fragment once, however often the fragment is spread, so validating a document is a single traversal of it and deeply nested fragment spreads cost no more than their size. Every transport validates the operation first, then runs the per-request guards in one shared sequence (`assertRequestGuards`): the relationship-filter limits, then the complexity limit.

**Relationship-filter limits.** `@neo4j/graphql` renders a relationship filter as one predicate per type the relationship can lead to, so a filter on the `Element` interface (28 member types) renders 28 predicates where a filter on a concrete type renders one. It translates a request into Cypher on dt-ws's event loop, on either engine, so a request whose arguments make it write a large statement stalls every other request while it is translated. `assertRelationshipFiltersWithinLimits` checks the operation a request runs, per request and with the variables that operation declares, before execution, on either engine. It selects the operation by `operationName` as execution does, and a request that selects no single operation, because it holds several operations and no `operationName` or because no operation has the `operationName` it names, is refused with `BAD_USER_INPUT` and HTTP status 400. It reads each argument once, however often its fragment is spread:

- **`single` on an interface or union relationship is refused.** `single` there renders as a XOR of one predicate per member type, and Neo4j's planner rewrites a XOR chain into a form that grows exponentially with its length. On a relationship to `Element`, one such request exhausts the database's heap while the query is still being planned, and the database answers nothing until it is restarted. The deprecated `<field>_SINGLE` / `<field>Connection_SINGLE` fields are refused the same way. `some`, `all` and `none` render as an OR or an AND, which grows linearly, and stay allowed. Ids are unique, so `some` on an `id` matches what `single` was meant to.
- **The filter budget is 300.** Each relationship or connection filter quantifier (`some`, `all`, `none`, or a deprecated `_SOME` … form) costs the number of types it can match (28 on `Element`, 1 on a concrete type); `all` costs twice that. An aggregate filter costs what a `some` on the same relationship does. A filter on a `@cypher` field costs 2, or 10 when the field's statement walks a variable-length path. A condition on a stored property, `in` lists included, costs nothing. The largest any platform client sends is 58, and no client's cost grows with a list it sends.
- **A request's arguments may hold at most 2,500 input objects, at most 1,000 of them in its `where` arguments.** A platform client's request grows only with links that carry a justification, about 5 objects each (a countermeasure create reaches 2,500 at 495 technique links), and sends at most 42 in `where`.
- **A request's mutation inputs may hold at most 640 relationship operands.** Each item of a connect, disconnect, create, update or delete under a relationship is one operand, counted once per type its target can be (28 on `Element`), and renders subqueries of its own. A platform client's operands grow only with the same justified links, one each; where a link carries nothing but its target, dt-core sends all the ids in one operand's `in` list.
- **A request's scalar values may come to at most 4,000,000 characters.** A string counts its length, any other scalar one, and a list or JSON value its entries summed. A value counts once for every place it is used: `@neo4j/graphql` writes a value into a Cypher parameter of its own each time a variable is referenced, so one large list referenced from many places counts many times.
- **Input may nest at most 64 levels deep**, and **the walk visits at most 10,000 selections** once fragments are expanded, which bounds the check's own cost.

A request that breaks these limits can be small, well within the depth and complexity limits, which is why they need a check of their own. Everything under a filter or an operand on an interface or union counts once per member type (28 times on `Element`), and under `all` twice that, as the library renders it that many times. A fragment counts once for every place it is spread; a filter is checked whether it is written in the query or sent in a variable; a variable's default value is checked as execution applies it. A literal that does not coerce to its argument's type, a variable that holds something other than an object where an input object is expected, and an object with a field its input type does not define are refused (`BAD_USER_INPUT`, HTTP status 400), as execution and variable coercion refuse them. An argument whose variable the request leaves out is left out. A null entry in a list of input objects counts as one input object against the 2,500 limit.

A refusal names the limit, or the path of the refused filter (with "use `some`" for a `single`). A complexity-limit refusal takes the same form. On `/graphql` it is a GraphQL error with code `BAD_USER_INPUT` and HTTP status 400; in production the message is masked like any other and the `BAD_USER_INPUT` code is kept (see [Error handling in production](#error-handling-in-production)). On `/graphql/stream` it is a 400 whose error carries the message. On the WebSocket transport it is GraphQL errors, sent with nothing run.

### Input validation

A global NestJS validation pipe runs on all incoming requests with `whitelist: true`, stripping unexpected properties. Individual resolvers validate parameters (UUID format for IDs, string length limits, enum membership).

### HTTP security headers

The backend sets the following headers, in every environment:

| Header | Value | Applies |
|--------|-------|---------|
| Content-Security-Policy | `default-src 'self'; script-src 'self' blob: 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self' <OIDC origins>; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'; worker-src 'none'` | always, except the GraphQL playground page (see below) |
| X-Frame-Options | `DENY` | always |
| X-Content-Type-Options | `nosniff` | always |
| Referrer-Policy | `strict-origin-when-cross-origin` | always |
| Permissions-Policy | `geolocation=(), microphone=(), camera=()` | always |
| Strict-Transport-Security | `max-age=31536000; includeSubDomains` | production only |

`connect-src` is assembled at startup from `OIDC_ISSUER` and `OIDC_DOMAIN`, so the
identity provider's origin is permitted without widening the policy for anything else.

**HSTS is deliberately production-only.** Asserting it from a deployment reachable over
plain HTTP achieves nothing, and pins the hostname if that host later gets TLS. Every
other header applies everywhere, including single-host and self-hosted installs.

**Known trade-offs.** Three directives are wider than they look, each for a concrete
reason:

- `'unsafe-inline'` in `style-src`, because Vuetify injects inline styles at runtime.
  Removing it would need a Vuetify configuration change or a nonce-based policy.
- `blob:` in `script-src`, because the frontend fetches each module's UI bundle from
  the bundle route with the bearer token, then imports it from a blob URL. A
  `<script>` or `import()` of the route's URL cannot carry that header. This is a real
  weakening — the application executes server-supplied JavaScript by design. Dropping
  `blob:` needs a same-origin bundle route that authenticates without a bearer token.
  Without `blob:` the application loads with no module UIs at all.
- `'unsafe-eval'` in `script-src`, because the dynamic-form layer compiles JSON Schema
  validators with the `Function` constructor at runtime. Schemas arrive from modules at
  runtime, so they cannot be precompiled during the build, and the validator is not
  pluggable. Without it, every schema-driven form — element attributes, module
  configuration, issue detail — fails while being constructed and renders empty.

What the policy still buys with those three in place: no external script hosts, no
inline `<script>`, no plugins or objects, no framing, no off-origin form submission, and
network access restricted to the application's own origin plus the identity provider.

`worker-src 'none'` is explicit because `worker-src` falls back to `script-src`, which
would otherwise inherit `blob:` and permit blob-backed workers. The application uses
none.

**The GraphQL playground page**, served only when the playground is enabled, is exempt
from the CSP header alone. It ships a nonce-less inline script and loads its bundle from
a CDN, so admitting it would require `'unsafe-inline'` on every other route. The
remaining headers still apply to it. The exemption follows the playground's own
configuration flag, so it cannot outlive the page it exists for.

**`SECURITY_HEADERS_CSP`** controls delivery of the CSP only: `enforce` (default),
`report-only` (send `Content-Security-Policy-Report-Only` instead, so violations are
visible in the browser console without blocking), or `off`. It exists because a policy
that blocks a needed script produces an empty page with no server-side signal, and an
install without an update channel would otherwise need a full image rebuild to recover.
An unrecognised value falls back to `enforce`. The other headers are unconditional.

---

## Module security

Modules are executable code loaded into the server process. The following controls constrain what gets loaded:

- **Allowlist:** The `ALLOWED_MODULES` environment variable specifies which modules can be loaded. Supports exact names, prefix patterns (`mitre-*`), or `*` (wildcard, not recommended in production). Required in production.
- **File permission checks:** The module loader rejects world-writable module files.
- **Size limit:** 10 MB per module.
- **Load timeout:** Configurable (default 30s, `MODULE_LOAD_TIMEOUT`). Modules that take longer to initialize are rejected.
- **Interface validation:** Loaded modules must implement the `DTModule` interface. The registry validates method signatures before registration.

Modules run in the same Node.js process as the server. There is no process-level sandboxing. The allowlist and file checks are the primary defense -- only load modules you trust.

### Module frontends

A module can ship a frontend: `frontend/bundle.js` and `frontend/frontend-manifest.json`. dt-ws reads both once, when it loads or reloads the module, and serves the held bytes from `GET /module-bundles/:name/:hash/bundle.js`, where `:hash` is the bundle's sha256. The manifest query (`getFrontendModuleManifest`, `@authentication`) gives the browser each bundle's URL and hash. See [Dynamic Module System](architecture/frontend/LLD/MODULE_SYSTEM.md) for the flow.

**Trust.** A module frontend is trusted code. It runs in the application's page with full page privilege: it can read the DOM, call the API with the user's token through the host's client, and reach every host dependency. Each module's `install()` gets a component registry scoped to the keys it owns: keys its manifest declares and no other module declares. That prevents two modules colliding by accident and is **not** isolation.

**Route authentication.** In order:

1. `JwtAuthGuard`: a valid JWT, then the deployment access allowlist (`DEPLOYMENT_ALLOWLIST`), as on the SSE route. When no OIDC is configured and `NODE_ENV` is not `production`, the guard admits every request as the development user described under [Authorization](#authorization), so the bundle route is open there too.
2. An unknown module, a module without a frontend, or a module not on the module allow-list (`ALLOWED_MODULES`) answers `404`.
3. A module that is unhealthy answers `503`, whatever the hash.
4. A hash that is not the current bundle's sha256 answers `404`. Otherwise the answer is `200`.

Requests never read the disk, so a URL carrying an old hash is never answered with new bytes, and nothing on the route resolves a path from request input.

**Loading the frontend.** dt-ws refuses a bundle without a valid manifest, a `frontend/` that is not a directory, a file that is not a regular file (it opens without following symlinks), and a manifest over 64 KiB or a bundle over 32 MiB, and logs the refusal by module name. The module itself stays loaded.

**The bearer token stays on the API origin.** The browser fetches a bundle only from a URL with the API server's origin and a path under `/module-bundles/`, and refuses redirects, so the `Authorization` header is never sent elsewhere.

**Integrity check.** The browser compares the bytes' sha256 with the manifest's hash before importing them. The check needs `crypto.subtle`, which exists only in a secure context: over plain HTTP on a host other than `localhost` or a loopback address, it is skipped. The route then still serves only the held, hash-addressed bytes, but nothing in the browser detects bytes altered in transit.

**Caching.** A bundle is answered with `Cache-Control: private, max-age=31536000, immutable`, `Vary: Accept-Encoding` and an ETag per encoding. Consequences:

- The cache is per browser profile, not per user. That is fine while bundles are deployment-wide, as they are today, but it would bypass any future per-user authorization of bundles: a second user of the same profile gets the cached bundle without the server being asked.
- Logout or token revocation does not purge cached bundles, and the browser serves a cached URL without sending a token.
- A CDN or reverse proxy in front of dt-ws must honour `private` and must not cache `/module-bundles/` by path. One that does serves the bundle to anyone who has the URL, without authentication.

---

## Input validation and data protection

### Path confinement

File operations (model export, model import, MCP file tools) validate that paths resolve within allowed directories. Path traversal attempts (`../`) are rejected.

### Installation branding

`BRANDING_FILE` names a `brand.json`, which may name a logo file in the same folder (format: [Configuration guide](CONFIGURATION_GUIDE.md#report-branding)). Whoever runs the installation supplies both; no API writes them.

**Public by design.** `GET /config` carries the brand as `branding`, and the logo is served at `GET /branding/logo/<sha256>`. Like the rest of `/config`, neither needs a sign-in: the brand is meant to be seen, and the logo is meant for report exports, which embed it as a `data:` image. Anyone who can reach the server can read both, so nothing confidential belongs in them.

**What dt-ws accepts.** dt-ws reads both files once, at startup:

- Each must be a regular file. A file that is itself a symbolic link is refused (it is opened without following one), and its type and size are checked on the open handle; the read stops past the size cap, so a file swapped or grown after the check gets past neither.
- `brand.json` is at most 8 KiB; the logo at most 256 KiB.
- `logo` must be a plain file name (no `/`, no `\`, no leading `.`), so it cannot reach outside the brand file's folder.
- The logo's type comes from its first bytes, never from its file name: PNG, JPEG or WebP only. SVG and every other format are refused, so the logo carries no script. The pixel size its header declares must be at most 2048×2048, because a small file can declare a huge image.
- Text values refuse control and text-direction characters; `url` must be `https` and carry no user name or password.

**Served from memory, by hash.** The logo route answers only the current logo's sha256; any other or malformed hash is `404`. The bytes come from memory, never from a path the request names, with the detected `Content-Type`, `Cache-Control: public, max-age=31536000, immutable` and the hash as ETag (`304` on a match). A changed logo has a new hash, and so a new URL.

**A bad file never stops the start.** A missing, unreadable or refused brand file is logged once and reports carry the default Dethernety brand; a refused logo drops only the logo. A change applies on restart.

### Element ID validation

Element IDs are validated as UUID format before use in Cypher queries. This prevents injection through ID parameters.

### Error handling in production

In production (`NODE_ENV=production`), error responses are masked:
- Error messages are replaced with "Internal server error"
- Stack traces are not included
- Internal file paths are not exposed
- Extension codes are included for client-side error handling. The code is classified rather than copied (`apps/dt-ws/src/gql/utils/masked-error-code.ts`, shared by the HTTP `formatError` and the SSE masking): an error that carries its own code keeps it, and the `@neo4j/graphql` library's own authentication and authorization refusals — which carry none, so Apollo labels them `INTERNAL_SERVER_ERROR` — are answered as `UNAUTHENTICATED` and `FORBIDDEN`, so a refused caller is not indistinguishable from a crash. A real crash keeps `INTERNAL_SERVER_ERROR`; an error with no code at all is `INTERNAL_ERROR`.

In development, full error details are returned to aid debugging.

---

## CI/CD security

The GitHub repository runs automated security checks on every pull request:

- **CodeQL analysis** -- Static analysis for common vulnerability patterns (injection, XSS, unsafe deserialization)
- **Dependency auditing** -- `pnpm audit` checks for known vulnerabilities in dependencies
- **Security review workflow** -- Automated review triggered on PRs that touch security-relevant files (guards, auth, validation, environment config)

---

## Pre-release security assessment

Before the initial OSS release, the codebase went through 12 iterations of security assessment covering authentication, GraphQL API, MCP/file operations, frontend, module system, and infrastructure configuration. These assessments identified and fixed 67+ issues across severity levels.

The assessment process combined pattern-based scanning (secret detection, static analysis) with targeted code review of each security layer. Assessment reports are maintained internally and inform ongoing security improvements.

---

## Reporting vulnerabilities

See [SECURITY.md](../SECURITY.md) for how to report vulnerabilities, response timelines, and scope.
