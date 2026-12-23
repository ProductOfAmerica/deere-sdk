# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [3.5.1] - 2026-12-23

### Changed
- Synced with latest John Deere API specifications

## [3.5.0] - 2026-12-18

### Added
- `deere.fields.merge` and `deere.fields.unmerge`, which merge child fields into a parent field and undo it, and `deere.fields.listChildren` and `deere.fields.getParent`, which read what is merged. John Deere requires the MERGE_UNMERGE permission on the organization for the first two.
- `deere.connectionManagement.get(connectionId)`, which returns one connection.

### Changed
- The types of the Assets reads follow John Deere's rewritten document (first seen 2026-12-11). The items of `deere.assets.list` and `listAll` are typed as the asset itself (`id`, `title`, `assetCategory` and so on), where they were typed as the page around it, so code that read `['Asset Details']` from them no longer compiles. An asset location has an `id`, its `geometry` is a string, and its `measurementData` entries have typed fields. A catalog item has an `assetIcon`. No Assets method changed its parameters or the type it returns by name.
- `Types.Assets.components['schemas']` no longer has the schemas John Deere removed from its document, such as `Asset`, `CreateAsset` and `MeasurementData`. No method used them.
- John Deere now describes the response of `deere.assets.getAssetcatalog` as a bare array. Which shape the API sends has not been measured, so its type keeps `values`.

## [3.4.1] - 2026-12-09

### Changed
- Synced with latest John Deere API specifications

## [3.4.0] - 2026-11-25

### Added
- `deere.equipment.getEquipment(id, { embed: 'capabilities.Connectivity' })`, and the same value in `deere.safe.equipment.getEquipmentWithEmbed`. John Deere's Equipment API document now lists `capabilities.Connectivity` where it listed `capabilities` (first seen 2026-11-24).

### Deprecated
- `embed: 'capabilities'` on the same two methods. John Deere's document no longer lists it, and whether the API still accepts it has not been measured, so it stays accepted until 4.0, which removes it. Prefer `'capabilities.Connectivity'`.

## [3.3.0] - 2026-11-13

This release changes behaviour in several places. Read "Changed" before upgrading if you pass `timeout`, `signal`, `defaultHeaders` or ids that are already percent-encoded.

### Security
- The access token is now sent only to an `https` URL on `deere.com` or one of its subdomains, and that is decided in one place for every request. Before, a link taken from a response body in HATEOAS mode received the token whatever host it named. A link the client follows on its own that is not `https` on deere.com is refused instead of followed: a HATEOAS link throws `HateoasError`, and a `nextPage` link throws a `DeereError` with statusText `'UntrustedLink'`. Before, a `nextPage` link on another host was requested without the token but with the headers the caller passed. A URL you pass to `fetchUrl` or `followLink` is still requested as asked, without the token when it is not trusted.
- Generated methods now percent-encode every path parameter into exactly one path segment. Before, a value containing `/`, `?`, `#` or a dot segment changed which resource the request addressed.
- The code generators escape or refuse text from John Deere's specs wherever they write it into source. Before, spec text that ended the string or comment it was written into would become code in the published package.

### Added
- `retryNonIdempotent` client option. It defaults to `true`, which is the behaviour until now. With `false`, a POST or PATCH is retried only after a 429, and is sent once after a 500, 502, 503 or 504, a network error or a timeout, since it may already have been carried out. The default becomes `false` in 4.0.
- `encodePathParam` is exported from the package root, for callers who build a path for `DeereClient.get` and its siblings, which send the path as written. `encodeURIComponent` is not a substitute: it leaves `..` alone.
- `deere.safe.fieldOperations.listAllWithMeasurements`, `listWithMeasurements` and `getWithMeasurements` take `options?: RequestOptions` as their last argument, so a caller can pass a `signal`, a `timeout` and `headers`.

### Changed
- The `timeout` now covers the whole attempt, reading the response body included. A body that outlasts it is retried for a GET, PUT or DELETE, and the call then ends in `DeereError` `'Timeout'`, where it used to wait for the body.
- A POST or PATCH that received a success status is never sent again, whatever `retryNonIdempotent` says. Before, a connection dropped while its response body was read resent it.
- A `timeout` that is not a duration is refused: 0, a negative number, `NaN`, or a value that is not a number or numeric string. The constructor throws, and a per-call value rejects with a `DeereError` with statusText `'InvalidTimeout'` before anything is sent. `Infinity` turns the timeout off. Before, such a value timed out any request not answered at once.
- A call cancelled through `options.signal` rejects with the signal's reason (an `AbortError` by default), not with `DeereError` `'Request timeout'`, and is never retried.
- Path parameters: `$ % & + , ; = [ ] |` in a value are now percent-encoded, so an id passed already percent-encoded is encoded again; pass the id itself. `undefined`, `null`, the empty string, objects, `.` and `..` are refused with a `DeereError` with statusText `'InvalidPathParameter'`; `undefined` used to be sent as the text "undefined".
- An `Authorization` entry in `defaultHeaders` is ignored; pass the header per request. An `http` URL on deere.com no longer receives the token. A caller's `Authorization` header is matched in any letter case and replaces the token.
- A `maxRetries` below zero now makes the one attempt. Nothing produces the statusText `'RetryExhausted'` any more.
- A custom `fetch` is handed the attempt's own signal, not the caller's object, and has to honour it.
- A parameter John Deere adds, removes or retypes on an existing method, or a change of the type a method returns, no longer ships in an automatic patch release. Each method's signature is pinned, and the daily sync stops for a person to look when one changes. What a named schema type contains is not pinned and can still change in a patch. The README's new versioning section says what a version number does and does not promise.
- The daily sync and the release workflow run the whole test suite before anything is committed or published, and `npm version` runs the same checks before it commits and tags.
- The README and the generated environment matrix now say what an environment a spec does not list really does: an API served from fixed hosts throws `UnsupportedEnvironmentError`, and one served from a URL template sends the request to the environment asked for.

### Fixed
- A request given `options.signal` had no timeout at all, and a cancellation was retried and reported as a timeout. In HATEOAS mode the request for the parent resource got neither the signal nor the call's timeout.
- A `timeout` of `Infinity` now means no timeout. Without a signal it used to time out every attempt.
- `deere.mapLayers.updateFileResources(id, options)` sent its `options` to John Deere as the request body and applied none of them. They now take effect, and the request carries no body.
- The generator dropped a whole API class without a word when its spec file was missing. The run now stops and names the spec.

## [3.2.0] - 2026-11-12

### Added
- `UnsupportedEnvironmentError`, `NoServerConfigError` and the `SpecName` type are now exported from the package root. The 2.0.0 entry below and the README said they were, but no release from 2.0.0 through 3.1.4 exported them, so the documented `import { UnsupportedEnvironmentError } from 'deere-sdk'` failed. The errors were thrown all along; only the exports were missing.

### Changed
- The README's Equipment section now says that the Equipment API is available on `api` and `partnerapi` only, and keeps the calls that change data apart from the reads. The HATEOAS section describes how the environment errors surface when `hateoas: true`.
- README examples are type-checked against the SDK in CI, so an example that drifts from the SDK fails the build.

### Fixed
- `UnsupportedEnvironmentError`'s message told every caller to try `apiqa.tal` for testing, including callers of `equipment` and `aemp`, which reject that environment with the same error. The message now names the requested environment and the ones that API supports, and no others. The class and its constructor are unchanged. Code that matches on the old message text needs updating.
- `deere.equipment.listEquipmentmodels({ equipmentModelName })` accepted one string literal only: a sentence of documentation that John Deere publishes as the parameter's `enum`. It now accepts any `string`, for example `'9RX*'`.
- In `Types.Products`, the `key` of `ReferenceProductOverrideStatus_Chemicals` and `ReferenceProductOverrideStatus_Fertilizers` listed `'registration (chemicals and fertilizers only)'` as a value. It is now `'registration'`, the value John Deere's request schema and examples use. A comparison against the old literal no longer compiles.
- README examples that did not compile against the SDK or sent a request body the generated types reject: creating equipment, creating a notification, creating asset locations, and the low-level `DeereClient` example. Examples that passed an optional `id` straight into another call now check it first, as do the JSDoc examples on the package and on the `Deere` class.
- The README said the constructor throws `UnsupportedEnvironmentError` and `NoServerConfigError`. They are thrown by the call that targets the unsupported API. The constructor only rejects an environment name it does not know.

## [3.1.4] - 2026-11-07

### Changed
- Synced with latest John Deere API specifications

## [3.1.3] - 2026-10-30

### Changed
- Synced with latest John Deere API specifications

## [3.1.2] - 2026-10-19

### Changed
- Synced with latest John Deere API specifications

## [3.1.1] - 2026-10-15

### Changed
- Synced with latest John Deere API specifications

## [3.1.0] - 2026-10-01

### Added
- `deere.users.getCurrentUser()`: `GET /users/@currentUser`, the authenticated user's own record (optional `embed` query parameter). Typed as a single user, like `deere.users.get()`.
- `deere.users.listOrganizations(userName)`: `GET /users/{userName}/organizations`, which John Deere now documents in the Users API.

### Deprecated
- `deere.organizations.listOrganizations(userName)`. John Deere moved `GET /users/{userName}/organizations` from the Organizations document to the Users document without changing the operation, so use `deere.users.listOrganizations(userName)` (same arguments and response). The deprecated method keeps working and is removed in 4.0.
- `deere.equipment.listEquipmenttypes` and `deere.equipment.getEquipmenttypes` now carry `@deprecated`, reflecting the `deprecated: true` John Deere already publishes on those operations. Their behavior is unchanged.

### Changed
- Synced with latest John Deere API specifications.

## [3.0.5] - 2026-09-22

### Changed
- Synced with latest John Deere API specifications

## [3.0.4] - 2026-09-21

### Changed
- Synced with latest John Deere API specifications

## [3.0.3] - 2026-09-16

### Changed
- Synced with latest John Deere API specifications

## [3.0.2] - 2026-09-12

### Changed
- Synced with latest John Deere API specifications

## [3.0.1] - 2026-09-07

### Changed
- Synced with latest John Deere API specifications

## [3.0.0] - 2026-08-13

Two published methods were resolving to URLs that do not exist, and a third was
built on an endpoint John Deere had retired. None of it was detectable from
inside this repo, because nothing checked whether a generated URL corresponded
to a real route.

The direct cause of each was the same shape: a value the pipeline guessed, then
presented downstream as though Deere had published it. A missing `servers` block
was filled in with an assumed default. A merge collapsed eight documents with
differing hosts down to one. An endpoint observed once in January 2026 was
injected into the spec with no record of how it was known. All three read as
spec-derived truth by the time they reached generated code.

This release fixes the two broken routes, removes the third, and adds the checks
that would have caught them.

### Removed

- **`OrganizationsApi.listUsers`.** `GET /organizations/{orgId}/users` returns
  404 in every environment and appears in none of the 85 APIs John Deere
  publishes. It reached the SDK through a hand-written injection added in
  January 2026 on a real but unrecorded observation, with nothing watching it,
  so when it broke it stayed broken silently.

  Confirmed retired with a credentialed probe on 2026-08-13: `/users` returns
  404 with a valid token on a gateway that answers 403 for routes it will not
  let you call, so this is absence rather than a permissions failure. The
  successor path `/organizations/{orgId}/staff` exists but returned 403 to an
  application holding full scopes, and no response body has been captured by
  anyone, so it is not shipped in its place. See
  `docs/plans/2026-08-13-routing-guard.md`.

### Fixed

- **`notifications.get` now reaches John Deere.** `GET /notifications/{sourceEvent}`
  is served from `/isg`, not `/platform`, and the SDK was building the
  `/platform` URL, which returns 404 in every environment. Its three sibling
  operations remain on `/platform` and are unchanged.
- **`products.listActiveIngredients` now reaches John Deere.** Same failure,
  different cause: the `active-ingredients` document declares its own servers
  block, and the multi-document merge discarded it in favour of the primary's.
- **Portal slug rename absorbed.** John Deere renamed `field-operations-api` to
  `field-operations` between 2026-08-11 and 2026-08-12. The internal spec name,
  and therefore the public `SpecName` literal, is unchanged.

### Added

- **Per-path routing.** A path can now declare a base URL that differs from its
  spec's, expressed as OpenAPI's own path-level `servers` and consulted at
  request time. Previously there was one host per spec, which cannot represent
  what John Deere actually serves.
- **`scripts/routing-overrides.yaml`.** A committed registry of the places where
  the published spec states the wrong base URL, or none at all. Every entry must
  carry evidence describing what was measured and when; the loader rejects one
  that does not. This replaces the assumed-`/platform` default.
- **`scripts/spec-registry.yaml`.** Records which specs exist, which portal slug
  serves each, and which are knowingly frozen. A spec that cannot be fetched now
  fails the sync instead of being skipped with the run reporting success, which
  is how one spec went three months without being refreshed.
- **A three-layer routing guard.** Hermetic invariants proving no stage
  manufactures routing data; a committed snapshot of all 121 paths and the base
  each resolves to, so a URL change lands as a reviewable diff; and a
  non-blocking daily probe that asks John Deere's gateway whether every shipped
  route exists. The probe re-validates its own discriminator each run and
  reports nothing rather than guessing if it stops holding.

### Changed

- The API health badge now grades on the same rule as the pipeline. It
  previously used its own weaker heuristic and reported a spec as healthy for
  three months while the sync could not consume it.
- Bounded retry on portal fetches for network errors and 5xx. A 404 is a real
  answer and is never retried.

## [2.4.0] - 2026-07-02

The first live multi-document fetch. John Deere's portal returns more than one
OpenAPI document for several API slugs, and the pre-merge fetch kept only one
document per slug, silently dropping the rest. The pipeline now validates and
merges every document, surfacing 56 operations that were always live but never
generated. The same work hardens codegen against the spec-reordering class of
bug that took the daily sync down in June 2026.

### Added

- **56 operations from portal documents the fetch previously dropped.** Each API
  slug can resolve to multiple OpenAPI documents; the multi-document merge now
  folds every one of them into the generated spec instead of keeping a single
  document. By family:
  - **field-operations**: field-operation `measurementTypes` (list, get by type).
  - **files**: `fileTransfers` (list, get, list by org, create).
  - **flags**: `flagCategories` (list, get, create, update, delete) and
    `flagCategoryPreferences` (list, get, update).
  - **machine-locations**: machine `breadcrumbs` (list).
  - **map-layers**: `mapLayers` and `fileResources` CRUD (get, list, create,
    update, delete across both).
  - **products**: `chemicals`, `fertilizers`, `dryBlends`, `tankMixes`,
    `activeIngredients`, product `companies`, and `documents` (list/get plus the
    org-scoped create/update and the associate-to-org / set-overrides actions).
  - **webhook**: `eventSubscriptionDelivery` (list, patch).

### Changed

- **Codegen is now hardened against upstream spec reordering.** Public method
  names are pinned to operation identity (HTTP method + normalized path) in the
  committed `scripts/api-surface.yaml` manifest, so reordering a spec's `paths`
  can no longer rebind a published method to a different endpoint. Multi-document
  slugs are structurally merged (the primary document pinned by a repo-owned
  table so the public type surface never silently renames), raw specs are
  canonicalized to a deterministic key order so a portal reorder produces no
  diff, and every run is classified benign / additive / breaking to gate
  releases (additive auto-cuts a minor; breaking fails for a human to reconcile
  the manifest).

### Fixed

- **The June 2026 daily-sync outage (red since 2026-06-24) is eliminated at its
  root.** John Deere reordered and split the field-operations spec, which
  silently rebound `FieldOperationsApi.get` to a different endpoint because method
  names were assigned by document order; the `src/safe` facade then stopped
  compiling and the sync died at build. Names are now keyed to operation identity,
  so a reorder is inert. (Distinct from the 2026-06-07 equipment build break fixed
  in 2.2.0.)
- **Equipment return types restored against a John Deere doc regression.** JD's
  2026-07 equipment-doc edit dropped the `values.items` `$ref` from two 200
  responses while leaving the target schemas defined, collapsing
  `EquipmentApi.get` to `PaginatedResponse<unknown>` and `EquipmentApi.getEquipment`
  to `unknown`. A guarded `fix-specs` transform restores the refs while the
  schemas exist and no-ops once JD repairs the doc.

## [2.3.1] - 2026-06-19

### Changed
- Synced with latest John Deere API specifications

## [2.3.0] - 2026-06-18

### Changed
- Release artifacts are no longer cosign-signed; the `.tgz.sig` / `.tgz.pem` assets
  are removed from GitHub Releases. Authenticity now comes from npm package provenance
  (`npm audit signatures`) and GitHub build attestations (`gh attestation verify`,
  online by default or offline via `--bundle`). A new "Verifying Releases" section in
  the README documents both paths. This drops a brittle, redundant signing layer
  (cosign v3 broke the legacy `sign-blob` flow, leaving the pipeline pinned to a
  deprecated cosign v2 line); the npm package itself is unchanged.

## [2.2.0] - 2026-06-18

### Fixed
- Repaired the daily `sync-api` workflow, which had failed at the build step since
  2026-06-07, blocking all releases. John Deere dropped the array `items.$ref` from
  two equipment responses, degrading the generated return types to `unknown`, which
  the hand-written `src/safe/` facades could not accept. Facade return types now
  derive from the raw API methods (`ReturnType<...>`) instead of hard-coded schema
  keys, so upstream spec drift can no longer break `tsc`.
- Generated equipment schemas (`equipment`, `equipmentForList`, and others) no longer
  collapse to `never`: `fix-specs` strips the `@type` discriminators whose injected
  literal conflicted with each schema's own `@type` enum.

### Changed
- **Collection return types now use the item type instead of the response wrapper.**
  `list()` / `listAll()` for clients, connection-management, farms, fields,
  machine-engine-hours, machine-hours-of-operation, partnerships, and products now
  return the element type (for example `Variety`) rather than the collection envelope
  (for example `VarietyCollection`), matching the runtime shape. Consumers that
  referenced the old wrapper element type will need to update.
- Collection endpoints whose item type cannot be resolved now return
  `PaginatedResponse<unknown>` instead of a bare `unknown`, preserving the pagination
  envelope.

## [2.1.11] - 2026-05-23

### Changed
- Synced with latest John Deere API specifications

## [2.1.10] - 2026-05-22

### Changed
- Synced with latest John Deere API specifications

## [2.1.9] - 2026-05-21

### Changed
- Synced with latest John Deere API specifications

## [2.1.8] - 2026-05-20

### Changed
- Synced with latest John Deere API specifications

## [2.1.7] - 2026-05-16

### Changed
- Synced with latest John Deere API specifications

## [2.1.6] - 2026-05-15

### Changed
- Bumped `engines.node` from `>=18` to `>=20`. Node 18 hit EOL April 2025, and the
  project's test runner (tsx ≥4.22.0) now uses `Array.prototype.toReversed()` which
  is Node 20+. Installs on Node 18 will warn (`EBADENGINE`) but the published code
  itself remains framework-compatible; using Node 20+ is recommended.

### Fixed
- CI matrix no longer tests against Node 18 (matched the engines bump above).
- `sync-api.yml` no longer races `release.yml` on npm publish. The previous design
  ran a `publish` job via reusable `workflow_call`, which checked out the workflow's
  trigger SHA (pre-bump) and consistently tried to republish the previous version.
  `release.yml` (triggered by the tag push) owns publish + GitHub Release + cosign
  signing exclusively.

### Internal
- Removed eight stale `deere-sdk-*.tgz` tarballs from the repo root. The pre-fix
  sync workflow ran `pnpm pack` before the version bump and `git add .` swept the
  resulting tarball into each sync commit. Added `*.tgz` to `.gitignore`.
- Bumped dev-dependencies (biome, @types/node, fast-check, tsx, typescript, yaml)
  via Dependabot.

## [2.1.5] - 2026-05-15

### Changed
- Synced with latest John Deere API specifications

## [2.1.4] - 2026-05-14

### Changed
- Synced with latest John Deere API specifications

## [2.1.3] - 2026-05-07

### Changed
- Synced with latest John Deere API specifications

## [2.1.2] - 2026-05-02

### Changed
- Synced with latest John Deere API specifications

## [2.1.1] - 2026-04-14

**Patch release completing 2.1.0's intended scope.** 2.1.0 shipped one safe
facade method — `deere.safe.fieldOperations.listAllWithMeasurements` — against
a plan that explicitly deferred `list`/`get` variants and silently omitted any
audit of the rest of the embed surface. A post-ship audit found that the same
silent-zero bug class was still loaded on TWO other field-operations methods,
plus the entire equipment and products families. 2.1.1 fixes that.

Framing as a patch is technically stretched (2.1.1 adds public API surface,
which semver-purists would call a minor), but the work here is completing
2.1.0's promise to kill the embed footgun in the `fieldOperations` family and
extending that guarantee to adjacent families where JD's spec documents narrow
embed enum values. Nothing in 2.1.0 is broken or removed.

### Added

- **`deere.safe.fieldOperations.listWithMeasurements(orgId, fieldId, params?)`** —
  paginated single-page variant. Returns `PaginatedResponse<FieldOperationWithMeasurements>`.
  Forces `embed=measurementTypes`, runtime-verifies every operation on the
  returned page carries the `measurementTypes` array, throws `DeereError` on
  contract violation. Same guarantee contract as `listAllWithMeasurements`.
- **`deere.safe.fieldOperations.getWithMeasurements(operationId, params?)`** —
  single-operation-by-id variant. Returns `FieldOperationIdWithMeasurements`.
  JD treats the list-shape (`FieldOperation`) and get-shape (`FieldOperationId`)
  as separate schemas; 2.1.0's spec patch only covered `FieldOperation`. 2.1.1
  adds a matching patch for `FieldOperationId` so the narrowed return type on
  the single-op path is honest.
- **`FieldOperationIdWithMeasurements`** — new exported type, the narrowed
  variant of `FieldOperationId`.
- **`deere.safe.equipment`** (new facade, `SafeEquipmentApi`) — six methods
  wrapping every embed-accepting raw method on `EquipmentApi`:
  `getWithEmbed`, `getEquipmentWithEmbed`, `listEquipmentmodelsWithEmbed`,
  `listEquipmentisgtypesWithEmbed`, `getEquipmentisgtypesWithEmbed`,
  `getEquipmentisgtypes2WithEmbed`. Each method makes the `embed` parameter
  **required at the type level** — TypeScript refuses to compile a call that
  forgets it. Embed values follow JD's documented enums (`devices`, `equipment`,
  `icon`, `pairingDetails`, `offsets`, `capabilities`, `make`, `type`, `isgType`,
  `equipmentModels`, `recordMetadata`).
- **`deere.safe.products`** (new facade, `SafeProductsApi`) — three methods
  wrapping every embed-accepting raw method on `ProductsApi`: `listWithEmbed`,
  `listAllWithEmbed`, `getWithEmbed`. Embed values are JD's documented enum:
  `documents`, `showMergedProducts`.
- **Spec patch: `FieldOperationId.measurementTypes`** — mirrors the 2.1.0
  patch on `FieldOperation` so both the list-shape and get-shape carry the
  optional array in the generated types. Added via one new `addProperty` entry
  in `scripts/embed-contracts.yaml`.

### Important scope note — what 2.1.1 does NOT cover

Equipment and Products safe facades are **type-level forcing functions only**.
They require the caller to pass `embed`, but they do NOT narrow the return
type and do NOT runtime-verify that response fields are populated. The reason:
we don't yet have empirical wire traces confirming which response fields each
embed value populates on those endpoints. Without that evidence, any type
narrowing or runtime assertion would be guessing. 2.1.0's pattern of spec
patch + narrowed type + runtime verification is deferred for these families
until `field-mcp/scripts/jd-probe-shapes.ts` captures wire traces for
equipment and products. Once captured, a future release can tighten the
wrappers with the same registry-driven mechanism.

The following endpoints also take an `embed` parameter but **remain unwrapped
in 2.1.1** because JD's published OpenAPI spec documents the embed as a bare
`string` with no enum values — we literally cannot know what values the caller
should be forced to pass. These endpoints are still raw-only and still expose
the silent-zero footgun to callers who forget the embed: `boundaries.list`,
`boundaries.listAll`, `boundaries.listBoundaries`, `clients.list`,
`clients.listAll`, `clients.get`, `farms.list`, `farms.listAll`, `farms.get`,
`assets.list`, `assets.listAll`, `assets.get`, `guidance-lines.list`,
`guidance-lines.listAll`, `guidance-lines.get`, `harvest-id.list`,
`harvest-id.listAll`, `harvest-id.get`, `operators.list`, `operators.listAll`,
`operators.get`, `map-layers.list`, `map-layers.listAll`, `users.*`,
`flags.*`, `fields.*`. A proper audit of these requires both empirical wire
traces AND a fix-specs patch to tighten the `embed?: string` type to a
narrow enum, and is tracked as a future work item.

### Migration

If FieldMCP (or any other consumer) calls `fieldOperations.list` or
`fieldOperations.get` and reads measurement data from the response, migrate:

```ts
// Before — silent data loss if embed is forgotten
const page = await deere.fieldOperations.list(orgId, fieldId);
const op = await deere.fieldOperations.get(operationId);

// After — guaranteed measurementTypes, throws on contract drift
const page = await deere.safe.fieldOperations.listWithMeasurements(orgId, fieldId);
const op = await deere.safe.fieldOperations.getWithMeasurements(operationId);
```

For equipment and products, the migration is the same pattern but the safe
wrapper just forces you to pick an embed at compile time:

```ts
// Raw (compiles, will silently miss fields when you forget embed)
const equipmentList = await deere.equipment.get();

// Safe (refuses to compile unless you pass embed)
const equipmentList = await deere.safe.equipment.getWithEmbed({ embed: 'devices' });
```

### Unchanged

- Everything shipped in 2.1.0. `listAllWithMeasurements` is untouched, same
  signature, same guarantee.
- Raw `FieldOperationsApi`, `EquipmentApi`, `ProductsApi` method signatures.
- Error hierarchy, URL resolution, HATEOAS mode.
- The contract registry mechanism and `applyEmbedContracts` patcher.

## [2.1.0] - 2026-04-14

**Minor, additive release.** Kills a footgun on `fieldOperations.listAll` by
introducing a "safe facade" layer (`deere.safe.*`) that forces query params
John Deere's API requires for a complete response but the raw SDK leaves
optional. Also adds a contract registry that lets future SDK patches encode
JD spec gaps in one place instead of across hand-written wrappers.

### Why

John Deere's API documents `embed` as an optional query param on
`GET /organizations/{orgId}/fields/{fieldId}/fieldOperations`, but silently
omits the `measurementTypes` array on every returned FieldOperation unless
the request passes `?embed=measurementTypes`. Downstream consumers that
forget the embed param get objects with zero values for yield, area,
moisture, application rate, and seeding population — and can't tell "missing
data" from "real zero" because JD's OpenAPI spec never documents the
invariant. FieldMCP shipped placeholder data to production three separate
times because of this exact bug. 2.1.0 makes "forget the embed param"
syntactically impossible.

### Added

- **`deere.safe.fieldOperations.listAllWithMeasurements(orgId, fieldId, params?)`**
  — returns `FieldOperationWithMeasurements[]` (non-optional `measurementTypes`
  array). Forces `embed=measurementTypes` on the outgoing request, and verifies
  every returned operation actually carries the array, throwing `DeereError`
  with the operation id on any contract violation. Empty `measurementTypes: []`
  is valid (the operation has no recorded measurements yet); `undefined` is not
  and fails loudly.
- **`SafeFacades` class** on `deere.safe` — composition root for safe facades.
  Adding a new safe wrapper means writing a file under `src/safe/` and adding
  one field + one constructor init to `SafeFacades`. The codegen at
  `scripts/generate-sdk.ts` is deliberately kept dumb about what's inside
  `SafeFacades` — it only emits the wire-up, never the contents.
- **`FieldOperationWithMeasurements`** type — re-exported from the main entry
  for consumers who need to reference the narrowed shape directly.
- **`scripts/embed-contracts.yaml`** — new registry encoding JD's undocumented
  invariants as a list of OpenAPI schema-patch operations. Consumed at codegen
  time by `scripts/fix-specs.ts`'s `applyEmbedContracts()` transform before
  `openapi-typescript` runs, so the generated types include the
  previously-missing fields with JD's own declared schemas as `$ref` targets.
- **Generated type `ApplicationProductTotal`** and optional properties
  `FieldOperation.measurementTypes: FieldOperationMeasurement[]` and
  `FieldOperationMeasurementInFullRelease.applicationProductTotals:
  ApplicationProductTotal[]` — produced by the registry patcher and visible to
  both safe-path and raw-path callers.

### Migration

Replace raw `listAll` calls that read measurement data with the safe variant:

```ts
// Before — silently returns FieldOperation objects without measurementTypes
// unless you remember to pass embed, and the type system doesn't warn you.
const ops = await deere.fieldOperations.listAll(orgId, fieldId);
const yield_ = ops[0].measurementTypes; // ← undefined, silent data loss

// After — always populated, type-guaranteed, throws clearly on drift
const ops = await deere.safe.fieldOperations.listAllWithMeasurements(
  orgId,
  fieldId
);
const yield_ = ops[0].measurementTypes[0]?.averageYield?.value; // typed, narrowed
```

Raw `deere.fieldOperations.listAll` still exists and still works — it's the
right tool for metadata-only callers (calendar UIs, operation listings that
don't consume measurement data). The raw return type now carries
`measurementTypes?: FieldOperationMeasurement[]` as an optional field, so
raw-path consumers can read it when they pass the embed param themselves,
but with a compile-time nudge that it might be absent.

### Unchanged

- `FieldOperationsApi.listAll` signature, behavior, and existing query param
  semantics. No breaking changes.
- All other generated API classes.
- Error hierarchy, HATEOAS mode, URL resolution, retry policy.
- `openapi-typescript` version, generator script structure (aside from the
  three literal-string insertions in `generateMainClass()` that wire up
  `SafeFacades` — see `scripts/generate-sdk.ts` and the `// DO NOT REORDER`
  comment it emits into the generated `deere.ts`).

## [2.0.0] - 2026-04-13

**Major release.** URL resolution is now fully spec-driven. This release fixes
a latent bug where `deere.equipment.*` and `deere.equipmentMeasurement.*`
calls 404'd on every environment because the client prepended a platform
baseUrl to specs that declared a different host. Along the way it replaces
the v1 friendly environment names with the raw JD subdomain names that the
specs actually declare, refactors every `DeereClient` HTTP method to take a
spec name as its first argument, and adds a Bearer-token hostname allowlist
to `fetchUrl` so tokens can't leak to third-party URLs.

### Breaking changes

#### 1. Environment names changed

v2 uses the raw subdomain names that JD's specs declare in their
`servers.variables.environment.enum` blocks. Constructor throws immediately
on v1 names with a migration hint pointing at the v2 replacement.

| v1.x          | v2.0          |
|---------------|---------------|
| `production`  | `api`         |
| `sandbox`     | `sandboxapi`  |
| `partner`     | `partnerapi`  |
| `cert`        | `apicert`     |
| `qa`          | `apiqa.tal`   |

Four new environments are also exposed: `partnerapicert`, `partnerapiqa`,
`sandboxapiqa`, `apidev.tal`. These come directly from templated specs'
declared enums and will auto-update as JD adds regions.

#### 2. `DeereClient` method signatures now require a spec name

```ts
// v1
await client.get('/organizations');

// v2
await client.get('organizations', '/organizations');
```

The first argument is a `SpecName` — the name of the OpenAPI spec that owns
the path. Generated API classes (`deere.organizations.list()` etc.) pass the
spec name internally, so code using the generated accessors needs **no
changes**. Only direct `client.get/post/put/patch/delete/paginate/getAll`
callers must migrate.

#### 3. Absolute URLs use `fetchUrl()`

```ts
// v1 — auto-detected from URL shape
await client.get('https://equipmentapi.deere.com/isg/equipment');

// v2 — explicit escape hatch
await client.fetchUrl('GET', 'https://equipmentapi.deere.com/isg/equipment');
```

`fetchUrl` is the one entry point for absolute-URL requests. It attaches the
Bearer token ONLY to `*.deere.com` hosts; third-party URLs get no
`Authorization` header to prevent token leakage.

#### 4. `config.baseUrl` removed

Per-client base URL no longer exists; each spec declares its own. For
mocking in tests, inject a custom `fetch` implementation instead.

#### 5. `DeereClient.warmLinkCache` now takes a spec name

```ts
// v1
await client.warmLinkCache(['/organizations']);

// v2
await client.warmLinkCache('organizations', ['/organizations']);
```

#### 6. Default environment changed from `'sandbox'` to `'sandboxapi'`

Behaviorally identical (both pointed at the sandbox host) — just the string
value changed to match the v2 naming.

### Fixed

- **`EquipmentApi` and `EquipmentMeasurementApi` now route correctly.** Every
  call in v1 404'd because the client prepended the platform baseUrl
  (`https://api.deere.com/platform`) to specs whose actual host is
  `https://equipmentapi.deere.com/isg`. v2 reads each spec's `servers` block
  at build time via `scripts/generate-api-servers.ts` and routes requests
  to the right host per-spec, per-environment.
- **Trust-boundary safety for equipment-measurement.** `equipment-measurement.yaml`
  declares three static hosts (`-qual`, `-cert`, bare prod). v1 silently
  routed every environment to whatever host the client's scalar `baseUrl`
  pointed at, so sandbox users could nuke prod data. v2 maps each
  environment to a tier via JD's own `x-deere-proxy-info` metadata and
  throws `UnsupportedEnvironmentError` for environments without a matching
  tier (`sandboxapi` and `apidev.tal`) before any HTTP call.
- **`fetchUrl` Bearer token hostname allowlist.** v1's
  `client.get(absoluteUrl)` attached the Bearer token to any URL, risking
  leakage via HATEOAS nextPage links or paste-and-fetch bugs. v2's `fetchUrl`
  only attaches the token to `*.deere.com` hosts.
- **`ENVIRONMENT_URLS` duplication eliminated.** The URL table used to live
  in both `src/client.ts` and `scripts/generate-sdk.ts`. v2 has one source
  of truth: the generated `src/api-servers.generated.ts`.
- **Platform-disguised specs normalized at build time.** Six specs
  (`files.yaml`, `flags.yaml`, `organizations.yaml`, `machine-alerts.yaml`,
  `machine-locations.yaml`, `partnerships.yaml`) hardcoded platform URLs
  without using the `{environment}` template. `scripts/fix-specs.ts` now
  rewrites them to the templated form with the global env enum union, so
  sandbox users don't regress.
- **HATEOAS cross-spec parent resolution.** `HATEOAS_MAP` entries now record
  `parentSpec` — which spec owns the parent resource — so a child in
  `equipment.yaml` whose parent `/organizations/{orgId}` lives in
  `organizations.yaml` fetches the parent via the platform host, not the
  equipment host.

### Added

- `SpecName` type exported from `deere-sdk` — the literal union of all 28
  spec names. Useful for generic wrappers over the SDK.
- `NoServerConfigError` and `UnsupportedEnvironmentError` classes — both
  extend `DeereError`. Thrown from the runtime URL resolver before any HTTP
  call when a spec is unavailable or an env isn't supported for a spec.
- `client.fetchUrl(method, url, body?, options?)` — public escape hatch for
  absolute-URL requests.
- `scripts/generate-api-servers.ts` build step that reads all
  `specs/fixed/*.yaml` and emits `src/api-servers.generated.ts` as the
  single source of truth for URL resolution. Runs as part of `pnpm generate`.

### Internal

- Error hierarchy (`DeereError`, `RateLimitError`, `AuthError`, `HateoasError`)
  moved from `src/client.ts` to new `src/errors.ts` to avoid a circular
  import with the environment resolver. `src/client.ts` re-exports them for
  backward compatibility.
- `yamlFiles.sort()` added to both `fix-specs.ts` and `generate-sdk.ts` main
  loops for deterministic generator output across CI runners.
- Removed orphan `src/api/field-operations.ts` (dead code, never referenced
  from `src/api/index.ts`).

## [1.0.10] - 2026-03-26

### Added
- **HATEOAS mode** — `hateoas: true` enables HAL link traversal for John Deere production certification
- Generated route map with 41 path-to-parent+rel entries from OpenAPI specs
- `HateoasError` class thrown on resolution failure (strict mode)
- `hateoasDebug` option for logging link resolution details
- `clearLinkCache()` and `warmLinkCache()` methods on `DeereClient`

## [1.0.9] - 2026-03-25

### Changed
- Synced with latest John Deere API specifications

## [1.0.8] - 2026-03-25

### Changed
- Synced with latest John Deere API specifications

## [1.0.7] - 2026-03-04

### Changed
- Synced with latest John Deere API specifications

## [1.0.6] - 2026-01-27

### Changed
- Synced with latest John Deere API specifications

## [1.0.5] - 2026-01-14

### Added

- `wrapJsDocText` utility for improved JSDoc formatting in generated SDK code
- Test-specific TypeScript config (`tsconfig.test.json`)
- Shared spec utilities library (`scripts/lib/spec-utils.ts`)
- Unit tests for spec fixing (`tests/fix-specs.test.ts`)
- `CODEOWNERS` file with default ownership rules

### Changed

- Consolidate workflows by linking release workflow to publish workflow
- Update CI workflows to ignore non-essential files (docs, configs)
- Adjust API health workflow schedule
- Refactor `fix-specs.ts` and `generate-types.ts` to use shared spec utilities
- Regenerate SDK with improved JSDoc formatting (line wrapping)

### Fixed

- OpenSSF Scorecard branch protection check now uses fine-grained PAT with `repo_token` parameter

## [1.0.4] - 2026-01-13

### Added

- Property-based fuzz testing with `fast-check` for input validation
- `CONTRIBUTING.md` with coding standards and contribution guidelines
- Sigstore cosign signing for release artifacts (`.sig`, `.pem` files)
- SHA256 checksums file for releases
- OpenSSF Best Practices badge

### Changed

- Convert `scripts/check-api-health.js` to TypeScript
- Add `scripts/tsconfig.json` for IDE support
- Update API health workflow to use `tsx`
- Add fuzz tests to CI pipeline

## [1.0.3] - 2026-01-13

### Fixed

- SDK generator now returns typed responses for POST/PUT/PATCH methods when OpenAPI spec defines a response schema
- Filter out invalid `$ref` pointers that reference responses instead of schemas (fixes TypeScript compilation errors)

### Changed

- `boundaries.create()` now returns `PostBoundary` instead of `void`
- `partnerships.createPermissions()` now returns `PermissionsPost` instead of `void`
- `webhook.create()` now returns `CreatedSubscriptionValues` instead of `void`

## [1.0.2] - 2026-01-13

### Added

- Universal ESM compatibility (Deno, Bun, browsers, Node.js)

### Changed

- Use explicit `.js` file extensions in all imports
- Switch to `"NodeNext"` module resolution for strict ESM compliance
- Update SDK generator to output explicit file extensions

## [1.0.1] - 2026-01-12

### Fixed

- Use barrel import in `deere.ts` and remove invalid Response component
- Update `generate-sdk.ts` to import from `'./api'` barrel instead of individual files
- Fix fix-specs.ts to properly delete invalid components.Response from equipment-measurement spec
- Fix stale refs in `missingRefs` set that were causing Response to be recreated
- API count was outdated in `README.md`
- CI build not firing on unimportant changes
- Wrong `README.md` documentation urls
- Generate clean imports in SDK code generator – only import types that are actually used
- PaginatedResponse only imported for APIs with paginated endpoints
- Components only imported for APIs that reference schema types

### Changed

- Upgrade `@biomejs/biome` to 2.3.11 with migrated config
- Add tsconfig.scripts.json for IDE support of scripts folder

## [1.0.0] - 2026-01-12

### Added

- Biome.js for linting and formatting
- Dependabot for automated dependency updates
- `.nvmrc` for Node.js version pinning

### Changed

- **BREAKING**: First stable release – API is now considered stable
- Fixed `exports` field order in `package.json` (types first for bundler compatibility)
- Updated copyright year in `LICENSE`

## [0.2.0] - 2026-01-11

### Added

- Machine Data APIs (10 new APIs): Machine Locations, Machine Alerts, Engine Hours, Hours of Operation, Device State,
  Notifications, Harvest ID, AEMP, Equipment Measurement, Partnerships
- Total API count now 28 with 123 operations

## [0.1.3] - 2026-01-11

### Changed

- Synced with latest John Deere API specifications

## [0.1.2] - 2026-01-11

### Changed

- Synced with latest John Deere API specifications

## [0.1.1] - 2026-01-11

### Changed

- Synced with latest John Deere API specifications

## [0.1.0] - 2026-01-11

### Added

- Initial release
- TypeScript SDK for John Deere Operations Center API
- Auto-generated types from OpenAPI specifications
- Support for 18 John Deere APIs:
    - Organizations
    - Fields
    - Farms
    - Boundaries
    - Clients
    - Equipment
    - Field Operations
    - Crop Types
    - Products
    - Map Layers
    - Files
    - Flags
    - Guidance Lines
    - Operators
    - Users
    - Assets
    - Webhook
    - Connection Management
- `DeereClient` with automatic pagination support
- Error handling with typed errors (`DeereError`, `RateLimitError`, `AuthError`)
- Support for all John Deere environments (`production`, `sandbox`, `partner`, `cert`)
