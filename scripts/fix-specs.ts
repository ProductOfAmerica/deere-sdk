#!/usr/bin/env tsx
/**
 * Fixes broken John Deere OpenAPI specs so they can be parsed by openapi-typescript.
 *
 * Common issues in John Deere specs:
 * 1. Missing $ref targets - schemas referenced but never defined
 * 2. Invalid types - "GUID", "datetime", "Asset array" instead of standard types
 * 3. Invalid fields - "contentType", "note", "headers" at wrong level
 * 4. `required` as boolean instead of array
 *
 * Usage: pnpm fix-specs
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as yaml from 'yaml';
import { applyEmbedContracts, type EmbedContract, loadEmbedContracts } from './embed-contracts.js';
import {
  findSpecOverride,
  loadRoutingOverrides,
  type RoutingOverrides,
} from './lib/routing-overrides.js';
import { restoreAssetSchemas } from './lib/spec-asset-schemas.js';
import { redactSpecContent } from './lib/spec-redactor.js';
import { applyRelocations, RELOCATIONS } from './lib/spec-relocations.js';
import { retainEnumValues } from './lib/spec-retained-enums.js';
import {
  fixParameterNames,
  fixProseEnums,
  isDocumentationKey,
  isRecord,
  refName,
  restoreEquipmentItemRefs,
  sanitizePropertyKey,
  stripDocumentationMarkup,
  stripTypeDiscriminators,
} from './lib/spec-utils.js';

const SPECS_DIR = join(process.cwd(), 'specs', 'raw');
const OUTPUT_DIR = join(process.cwd(), 'specs', 'fixed');

// Map invalid types to valid OpenAPI types
const TYPE_FIXES: Record<
  string,
  { type: string; format?: string; items?: Record<string, unknown> }
> = {
  GUID: { type: 'string', format: 'uuid' },
  guid: { type: 'string', format: 'uuid' },
  datetime: { type: 'string', format: 'date-time' },
  'date-time': { type: 'string', format: 'date-time' },
  'Asset array': { type: 'array', items: { type: 'object' } },
  'array of Link objects': { type: 'array', items: { type: 'object' } },
  'Location object': { type: 'object' },
  // Deere's type for `@type` itself, whose values are names such as "Link".
  type: { type: 'string' },
  '<a href= "#measurement-data">Measurement Data</a> array': {
    type: 'array',
    items: { type: 'object' },
  },
};

// Invalid fields that should be removed from their contexts
const INVALID_PATH_FIELDS = ['contentType', 'note', 'headers'];
const INVALID_OPERATION_FIELDS = ['note'];

interface RefUsage {
  path: string;
  ref: string;
}

function collectRefs(obj: unknown, path = ''): RefUsage[] {
  const refs: RefUsage[] = [];

  if (obj && typeof obj === 'object') {
    if ('$ref' in obj && typeof (obj as Record<string, unknown>).$ref === 'string') {
      refs.push({ path, ref: (obj as Record<string, unknown>).$ref as string });
    }

    for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
      refs.push(...collectRefs(value, `${path}/${key}`));
    }
  }

  return refs;
}

function getDefinedSchemas(spec: Record<string, unknown>): Set<string> {
  const schemas = new Set<string>();
  const components = spec.components as Record<string, unknown> | undefined;

  if (components?.schemas && typeof components.schemas === 'object') {
    for (const key of Object.keys(components.schemas as Record<string, unknown>)) {
      schemas.add(`#/components/schemas/${key}`);
    }
  }

  if (components?.responses && typeof components.responses === 'object') {
    for (const key of Object.keys(components.responses as Record<string, unknown>)) {
      schemas.add(`#/components/responses/${key}`);
    }
  }

  if (components?.parameters && typeof components.parameters === 'object') {
    for (const key of Object.keys(components.parameters as Record<string, unknown>)) {
      schemas.add(`#/components/parameters/${key}`);
    }
  }

  if (components?.requestBodies && typeof components.requestBodies === 'object') {
    for (const key of Object.keys(components.requestBodies as Record<string, unknown>)) {
      schemas.add(`#/components/requestBodies/${key}`);
    }
  }

  return schemas;
}

function createStubSchema(refPath: string): Record<string, unknown> {
  const name = refName(refPath) || 'Unknown';

  if (name.endsWith('Collection') || name.endsWith('List')) {
    return {
      type: 'object',
      description: `Stub schema for ${name} (auto-generated)`,
      'x-generated': true,
      properties: {
        values: { type: 'array', items: { type: 'object' } },
        links: { type: 'array', items: { type: 'object' } },
        total: { type: 'integer' },
      },
    };
  }

  if (name.includes('Error') || name.match(/^\d{3}/)) {
    return {
      type: 'object',
      description: `Error response schema for ${name} (auto-generated)`,
      'x-generated': true,
      properties: {
        message: { type: 'string' },
        errors: { type: 'array', items: { type: 'object' } },
      },
    };
  }

  if (name.includes('Link')) {
    return {
      type: 'object',
      description: `Link schema for ${name} (auto-generated)`,
      'x-generated': true,
      properties: {
        '@type': { type: 'string' },
        rel: { type: 'string' },
        uri: { type: 'string', format: 'uri' },
      },
    };
  }

  return {
    type: 'object',
    description: `AUTO-GENERATED STUB SCHEMA for ${name}. Original definition missing from Deere spec.`,
    'x-generated': true,
    additionalProperties: true,
  };
}

function fixTypes(obj: unknown): unknown {
  if (obj === null || obj === undefined) return obj;

  if (Array.isArray(obj)) {
    return obj.map(fixTypes);
  }

  if (typeof obj === 'object') {
    const result: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
      if (INVALID_OPERATION_FIELDS.includes(key) && typeof value === 'string') {
        continue;
      }

      if (key === 'type' && typeof value === 'string') {
        const fix = TYPE_FIXES[value];
        if (fix) {
          result.type = fix.type;
          if (fix.format) {
            result.format = fix.format;
          }
          continue;
        }
      }

      if (key === 'required' && typeof value === 'boolean') {
        result['x-required-boolean'] = value;
        continue;
      }

      if (key === 'properties' && value && typeof value === 'object') {
        const fixedProps: Record<string, unknown> = {};

        for (const [propKey, propValue] of Object.entries(value as Record<string, unknown>)) {
          // Drop documentation-only grouping keys like "<b>Location</b>"
          if (isDocumentationKey(propKey)) {
            continue;
          }

          // Drop invalid string-only properties instead of inventing enums
          if (typeof propValue === 'string') {
            console.warn(`  Dropping invalid property "${propKey}" (string value)`);
            continue;
          }

          // Sanitize property keys containing HTML (e.g., "referenceId<sup>DEPRECATED</sup>")
          const sanitizedKey = sanitizePropertyKey(propKey);
          if (sanitizedKey !== propKey) {
            console.log(`  Sanitizing property key: "${propKey}" → "${sanitizedKey}"`);
          }

          fixedProps[sanitizedKey] = fixTypes(propValue);
        }

        result[key] = fixedProps;
        continue;
      }

      result[key] = fixTypes(value);
    }

    return result;
  }

  if (typeof obj === 'string') {
    // Normalizes JD spec descriptions for YAML output (parsed by openapi-typescript). Not HTML-rendered.
    return stripDocumentationMarkup(obj, {
      dropTagContent: ['sup', 'a', 'span'],
      replaceTags: { br: '\n', p: '\n' },
    })
      .replace(/\s+/g, ' ') // Normalize spaces
      .trim();
  }

  return obj;
}

function removeInvalidFields(spec: Record<string, unknown>): void {
  const paths = spec.paths as Record<string, unknown> | undefined;

  if (paths) {
    for (const [, pathValue] of Object.entries(paths)) {
      if (pathValue && typeof pathValue === 'object') {
        const pathObj = pathValue as Record<string, unknown>;

        for (const field of INVALID_PATH_FIELDS) {
          delete pathObj[field];
        }

        for (const method of ['get', 'post', 'put', 'patch', 'delete', 'options', 'head']) {
          const operation = pathObj[method] as Record<string, unknown> | undefined;
          if (operation) {
            for (const field of [...INVALID_PATH_FIELDS, ...INVALID_OPERATION_FIELDS]) {
              delete operation[field];
            }

            if (operation.headers && !operation.responses) {
              operation.headers = undefined;
            }
          }
        }
      }
    }
  }
}

// ============================================================================
// Platform-disguise normalization
// ============================================================================
//
// Five specs on main hardcode platform URLs without using the `{environment}`
// template (files.yaml, organizations.yaml, machine-alerts.yaml,
// machine-locations.yaml, partnerships.yaml). In v1 the client's scalar
// baseUrl ignored the spec's servers list entirely, so this worked by
// coincidence. In v2.0 with spec-driven URL resolution, leaving these
// hardcoded would break sandbox users: generate-api-servers would see
// `https://api.deere.com/platform`, classify the spec as static, and map only
// the production environments to it, throwing UnsupportedEnvironmentError for
// every other.
//
// Fix: detect specs whose server list is entirely made of static JD platform
// URLs and rewrite them to the templated form with the global enum union.
// After this pass runs, generate-api-servers sees a uniform templated shape
// and a URL is built for every environment. The union is this script's, not
// a statement by John Deere about these specs: whether each of them is served
// in each environment has not been measured.

interface OpenAPIServer {
  url: string;
  description?: string;
  variables?: Record<string, { default?: string; enum?: string[] }>;
}

const PLATFORM_URL_PATTERN = /^https:\/\/([a-z0-9.-]+)\.deere\.com\/platform$/i;

/**
 * Read every raw spec, extract the `environment` variable enum from templated
 * servers blocks, and return the union of all values. This is the enum we
 * inject into normalized specs so they declare the same env coverage as the
 * rest of the SDK.
 */
function collectGlobalEnvEnum(specsDir: string): string[] {
  const union = new Set<string>();
  const files = readdirSync(specsDir).filter((f) => f.endsWith('.yaml'));
  for (const file of files) {
    let spec: Record<string, unknown>;
    try {
      spec = yaml.parse(readFileSync(join(specsDir, file), 'utf-8')) as Record<string, unknown>;
    } catch {
      continue;
    }
    const servers = spec.servers as OpenAPIServer[] | undefined;
    const first = servers?.[0];
    if (!first?.url.includes('{environment}')) continue;
    const envVar = first.variables?.environment;
    if (Array.isArray(envVar?.enum)) {
      for (const value of envVar.enum) {
        if (typeof value === 'string') union.add(value);
      }
    }
  }
  // Production-first ordering — deterministic.
  const ordered = ['api', 'sandboxapi', 'partnerapi', 'apicert', 'apiqa.tal'];
  const result: string[] = [];
  for (const known of ordered) {
    if (union.has(known)) {
      result.push(known);
      union.delete(known);
    }
  }
  // Any remaining values (future regions) get appended in sorted order for stability.
  result.push(...[...union].sort());
  return result;
}

/**
 * A spec is "platform-disguised" when every entry in its servers list is a
 * static `https://<subdomain>.deere.com/platform` URL with no `{` template
 * and no `variables` block. These are the 5 specs we need to normalize.
 */
function isPlatformDisguised(servers: OpenAPIServer[] | undefined): boolean {
  if (!servers || servers.length === 0) return false;
  for (const server of servers) {
    if (typeof server.url !== 'string') return false;
    if (server.url.includes('{')) return false; // already templated
    if (server.variables) return false; // already has variables → not disguised
    if (!PLATFORM_URL_PATTERN.test(server.url)) return false;
  }
  return true;
}

/**
 * Rewrites a platform-disguised spec's servers block to the templated form
 * with the global env enum union. No-op for specs that aren't disguised.
 */
function normalizePlatformDisguise(
  spec: Record<string, unknown>,
  globalEnumUnion: string[]
): boolean {
  const servers = spec.servers as OpenAPIServer[] | undefined;
  if (!isPlatformDisguised(servers)) return false;

  spec.servers = buildTemplatedPlatformServers(globalEnumUnion);
  return true;
}

/**
 * Apply scripts/routing-overrides.yaml to one spec.
 *
 * Replaces the previous `injectDefaultServers`, which assumed
 * `https://{environment}.deere.com/platform` for any spec declaring no servers
 * block and stamped nothing to say the value was manufactured. That guess was
 * right for three of notifications' four paths and wrong for the fourth, and
 * nothing downstream could tell it apart from a block Deere had published.
 *
 * Two kinds of override, both requiring recorded evidence in the registry:
 *
 *   - a spec-level `servers`, for a spec that declares none upstream. Applied
 *     only when the spec really has none; if Deere starts publishing one, this
 *     throws rather than silently overriding it, because the registry entry has
 *     become a claim about something that is no longer true.
 *   - a path-level `servers`, written as OpenAPI's own path-item `servers` so
 *     the fixed spec states the truth in standard vocabulary rather than in a
 *     side channel. A pattern matching no path throws, for the same reason.
 *
 * Returns a list of human-readable descriptions of what was applied.
 */
function applyRoutingOverrides(
  spec: Record<string, unknown>,
  specName: string,
  overrides: RoutingOverrides,
  globalEnumUnion: string[]
): string[] {
  const entry = findSpecOverride(overrides, specName);
  if (!entry) return [];

  const applied: string[] = [];

  if (entry.urlTemplate !== null) {
    const existing = spec.servers as unknown;
    if (Array.isArray(existing) && existing.length > 0) {
      throw new Error(
        `fix-specs: ${specName} declares a servers block upstream, but ` +
          `scripts/routing-overrides.yaml still carries a spec-level "servers" override for ` +
          `it. That override exists to fill an upstream gap that has now been filled. ` +
          `Re-measure and either delete the override or convert it to a path-level one.`
      );
    }
    spec.servers = buildTemplatedServers(entry.urlTemplate, globalEnumUnion);
    applied.push(`spec-level servers ${entry.urlTemplate}`);
  }

  const paths = spec.paths as Record<string, unknown> | undefined;
  for (const override of entry.paths) {
    const pathItem = paths?.[override.pattern];
    if (!isRecord(pathItem)) {
      throw new Error(
        `fix-specs: ${specName} has no path "${override.pattern}", but ` +
          `scripts/routing-overrides.yaml declares a routing override for it. The path was ` +
          `renamed or removed upstream; re-measure and update or delete the override rather ` +
          `than leaving one that silently applies to nothing.`
      );
    }
    pathItem.servers = buildTemplatedServers(override.urlTemplate, globalEnumUnion);
    applied.push(`${override.pattern} -> ${override.urlTemplate}`);
  }

  return applied;
}

function buildTemplatedPlatformServers(globalEnumUnion: string[]): OpenAPIServer[] {
  return buildTemplatedServers('https://{environment}.deere.com/platform', globalEnumUnion);
}

function buildTemplatedServers(urlTemplate: string, globalEnumUnion: string[]): OpenAPIServer[] {
  return [
    {
      url: urlTemplate,
      variables: {
        environment: {
          default: 'api',
          enum: globalEnumUnion,
        },
      },
    },
  ];
}

/**
 * Repair jammed-together URLs where a spec author pasted multiple URLs into
 * one `servers[0].url` string separated by literal text like `<br/>GET` or
 * `(sandbox) GET`. aemp.yaml is the canonical case:
 *
 *   'https://sandboxaemp.deere.com/Fleet/{pageNumber} (sandbox)<br/>GET
 *    https://partneraemp.deere.com/Fleet/{pageNumber} (live)'
 *
 * This extracts the actual URL substrings via regex, strips everything
 * after the hostname (the `/Fleet/{pageNumber}` suffix is documentation that
 * duplicates the spec's declared path), and rewrites to multiple clean
 * server entries.
 *
 * Returns true if the spec was modified.
 */
function repairJammedServers(spec: Record<string, unknown>): boolean {
  const servers = spec.servers as OpenAPIServer[] | undefined;
  if (!servers || servers.length === 0) return false;

  const first = servers[0];
  if (typeof first?.url !== 'string') return false;

  // Detect the jammed shape: whitespace + GET + whitespace + http(s), or
  // <br/>GET + whitespace + http(s). Both signatures indicate the URL
  // field contains multiple documentation-style URLs concatenated.
  const isJammed =
    /\s+GET\s+https?:\/\//i.test(first.url) || /<br\/?>GET\s+https?:\/\//i.test(first.url);
  if (!isJammed) return false;

  // Extract every http(s) URL substring. Regex stops at whitespace, `<`, or
  // `(` so documentation suffixes like "(sandbox)" are excluded. Braces
  // like `{pageNumber}` are allowed in the match.
  const urlMatches = first.url.match(/https?:\/\/[^\s<()]+/g);
  if (!urlMatches || urlMatches.length < 2) return false;

  // Reduce each URL to its base (protocol + host). The suffix after the
  // host is typically a documentation-style path that duplicates the
  // spec's declared `paths:` entries.
  const baseUrls: string[] = [];
  for (const u of urlMatches) {
    try {
      const parsed = new URL(u);
      baseUrls.push(`${parsed.protocol}//${parsed.host}`);
    } catch {
      // Skip unparseable fragments
    }
  }
  if (baseUrls.length < 2) return false;

  // Dedupe while preserving order
  const unique = [...new Set(baseUrls)];

  spec.servers = unique.map((url) => ({ url }));
  return true;
}

function addMissingSchemas(spec: Record<string, unknown>, missingRefs: Set<string>): void {
  if (!spec.components) {
    spec.components = {};
  }
  const components = spec.components as Record<string, unknown>;

  for (const ref of missingRefs) {
    const parts = ref.split('/');

    if (parts.length >= 4 && parts[1] === 'components') {
      const category = parts[2];
      const name = parts[3];

      if (!components[category]) {
        components[category] = {};
      }

      const categoryObj = components[category] as Record<string, unknown>;

      if (!categoryObj[name]) {
        if (category === 'schemas') {
          categoryObj[name] = createStubSchema(ref);
        } else if (category === 'responses') {
          categoryObj[name] = {
            description: `Stub response for ${name} (auto-generated)`,
            content: {
              'application/json': {
                schema: { type: 'object' },
              },
            },
          };
        } else if (category === 'parameters') {
          categoryObj[name] = {
            name: name.toLowerCase(),
            in: 'query',
            description: `Stub parameter for ${name} (auto-generated)`,
            schema: { type: 'string' },
          };
        } else if (category === 'requestBodies') {
          categoryObj[name] = {
            description: `Stub request body for ${name} (auto-generated)`,
            content: {
              'application/json': {
                schema: { type: 'object' },
              },
            },
          };
        }
      }
    }
  }
}

// ============================================================================
// Undocumented but working endpoints to inject
// These endpoints exist in the API but aren't in the public OpenAPI specs
// ============================================================================

// ============================================================================
// Fix external $refs that point to non-existent files
// These need to be converted to local refs with stub schemas
// ============================================================================

function fixExternalRefs(obj: unknown, addedSchemas: Set<string>): unknown {
  if (obj === null || obj === undefined) return obj;

  if (Array.isArray(obj)) {
    return obj.map((item) => fixExternalRefs(item, addedSchemas));
  }

  if (typeof obj === 'object') {
    const result: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
      if (key === '$ref' && typeof value === 'string') {
        let fixedValue = value;

        // Fix external refs like "common-schemas.yaml#/components/schemas/Error"
        if (value.includes('.yaml') || value.includes('.json')) {
          const match = value.match(/#\/components\/schemas\/(\w+)$/);
          if (match) {
            const schemaName = match[1];
            console.log(`  Fixing external ref: ${value} → #/components/schemas/${schemaName}`);
            fixedValue = `#/components/schemas/${schemaName}`;
            addedSchemas.add(schemaName);
          }
        }

        // Fix singular "Response" to plural "responses" (equipment-measurement spec bug)
        if (fixedValue.includes('#/components/Response/')) {
          const corrected = fixedValue.replace('#/components/Response/', '#/components/responses/');
          console.log(`  Fixing singular Response: ${fixedValue} → ${corrected}`);
          fixedValue = corrected;
        }

        result[key] = fixedValue;
      } else {
        result[key] = fixExternalRefs(value, addedSchemas);
      }
    }

    return result;
  }

  return obj;
}

function fixSpec(
  content: string,
  filename: string,
  globalEnumUnion: string[],
  embedContracts: EmbedContract[],
  routingOverrides: RoutingOverrides,
  relocationSources: ReadonlyMap<string, Record<string, unknown>>
): string {
  console.log(`\nProcessing: ${filename}`);
  const specName = filename.replace(/\.yaml$/, '');

  const redactedContent = redactSpecContent(content);
  let spec: Record<string, unknown>;
  try {
    spec = yaml.parse(redactedContent) as Record<string, unknown>;
  } catch (e) {
    console.log(`  Failed to parse YAML: ${e}`);
    return redactedContent;
  }

  // Fix a misnamed version key (notifications.yaml declares "swagger: '3.0.0'"
  // where it means "openapi: '3.0.0'"). Guarded on the VALUE, not just the key:
  // this repairs a mislabel, it is not a 2.0-to-3.0 migration. A genuine
  // `swagger: "2.0"` document falls through to the check below and is rejected,
  // because relabelling one as 3.0.0 would feed v2 shape (definitions, host,
  // basePath, v2 parameters) to a pipeline that assumes v3.
  if (typeof spec.swagger === 'string' && spec.swagger.startsWith('3.') && !spec.openapi) {
    console.log(`  Fixing misnamed version key: swagger: "${spec.swagger}" → openapi: "3.0.0"`);
    // Reconstruct spec with openapi at the beginning (YAML preserves key order)
    const { swagger, ...rest } = spec;
    spec = { openapi: '3.0.0', ...rest };
  }

  if (!spec?.openapi) {
    console.log('  Not a valid OpenAPI spec');
    return content;
  }

  // Copy operations Deere moved to another document back into the spec that
  // owns their published method (scripts/lib/spec-relocations.ts). Runs first,
  // on the raw parse, so every transform below treats the copy exactly like a
  // native operation and its refs never reach the missing-ref stubbing.
  for (const applied of applyRelocations(spec, specName, relocationSources)) {
    console.log(`  Relocated: ${applied}`);
  }

  const refs = collectRefs(spec);
  console.log(`  Found ${refs.length} $ref usages`);

  const defined = getDefinedSchemas(spec);
  console.log(`  Found ${defined.size} defined components`);

  const missingRefs = new Set<string>();
  for (const { ref } of refs) {
    if (ref.startsWith('#/') && !defined.has(ref)) {
      missingRefs.add(ref);
    }
  }

  if (missingRefs.size > 0) {
    console.log(`  Missing refs: ${missingRefs.size}`);
  }

  removeInvalidFields(spec);
  spec = fixTypes(spec) as Record<string, unknown>;

  // Fix external $refs and collect schemas to add
  const externalSchemas = new Set<string>();
  spec = fixExternalRefs(spec, externalSchemas) as Record<string, unknown>;
  for (const schemaName of externalSchemas) {
    missingRefs.add(`#/components/schemas/${schemaName}`);
  }

  // Fix singular "Response" to plural "responses" in missingRefs (equipment-measurement spec bug)
  for (const ref of [...missingRefs]) {
    if (ref.includes('#/components/Response/')) {
      const fixed = ref.replace('#/components/Response/', '#/components/responses/');
      missingRefs.delete(ref);
      missingRefs.add(fixed);
    }
  }

  // Fix singular "Response" to plural "responses" in components (equipment-measurement spec bug)
  const components = spec.components as Record<string, unknown> | undefined;
  if (components?.Response) {
    console.log('  Removing invalid components.Response (merged to responses)');
    if (!components.responses) {
      components.responses = components.Response;
    } else {
      // Merge Response into existing responses
      const responses = components.responses as Record<string, unknown>;
      const response = components.Response as Record<string, unknown>;
      for (const [key, value] of Object.entries(response)) {
        if (!responses[key]) {
          responses[key] = value;
        }
      }
    }
    delete components.Response;
  }

  addMissingSchemas(spec, missingRefs);

  // Apply embed contracts from scripts/embed-contracts.yaml. Runs AFTER
  // addMissingSchemas (the last transform that touches components.schemas) and
  // BEFORE the server-level transforms below (which only touch `servers`). If a
  // future transform starts mutating components.schemas above this point,
  // re-check the ordering.
  const embedPatchCount = applyEmbedContracts(spec, specName, embedContracts);
  if (embedPatchCount > 0) {
    console.log(`  Applied ${embedPatchCount} embed-contract patch(es)`);
  }

  // Drop `@type` discriminators so openapi-typescript stops injecting a literal
  // `"@type": "<schemaName>"` that conflicts with each child's own `@type` enum
  // and collapses the generated schema to `never`. Runs after embed contracts
  // (the last schema-mutating pass) and before the server-block transforms.
  const strippedDiscriminators = stripTypeDiscriminators(spec);
  if (strippedDiscriminators > 0) {
    console.log(`  Stripped ${strippedDiscriminators} @type discriminator(s)`);
  }

  // Restore the two equipment list-envelope item refs that JD's 2026-07
  // equipment-doc edit dropped (GetEquipment -> equipmentForList,
  // GetEquipmentById -> equipment), which collapsed EquipmentApi.get and
  // getEquipment returns to unknown. Guarded to equipment.yaml and
  // self-neutralizing (see restoreEquipmentItemRefs); no-ops once JD repairs
  // the doc or removes the target schemas. Runs in the schema-mutation region,
  // after the discriminator strip and before the server-block transforms.
  if (specName === 'equipment') {
    const restoredItemRefs = restoreEquipmentItemRefs(spec);
    if (restoredItemRefs > 0) {
      console.log(`  Restored ${restoredItemRefs} equipment list-envelope item ref(s)`);
    }
  }

  // Keep the published types of three Assets reads whose schemas Deere rewrote
  // (scripts/lib/spec-asset-schemas.ts). After fixTypes, whose type names it
  // relies on.
  if (specName === 'assets') {
    for (const applied of restoreAssetSchemas(spec)) {
      console.log(`  Restored: ${applied}`);
    }
  }

  // Correct misprinted query parameter names (PARAMETER_NAME_FIXES in
  // spec-utils): the name is what a generated method sends.
  const fixedParameterNames = fixParameterNames(spec, specName);
  if (fixedParameterNames > 0) {
    console.log(`  Fixed ${fixedParameterNames} parameter name(s)`);
  }

  // Drop or replace enum values that are documentation text (PROSE_ENUM_FIXES
  // in spec-utils). Keyed by spec name and exact location, so it is a no-op for
  // every other spec. In the schema-mutation region with the transforms above,
  // after fixTypes has normalized whitespace in every string.
  const fixedProseEnums = fixProseEnums(spec, specName);
  if (fixedProseEnums > 0) {
    console.log(`  Fixed ${fixedProseEnums} prose enum value(s)`);
  }

  // Put back enum values John Deere stopped listing that the published types
  // keep until a planned major (scripts/lib/spec-retained-enums.ts). After the
  // prose fixes, so it sees each enum in its final shape.
  const retainedEnumValues = retainEnumValues(spec, specName);
  if (retainedEnumValues > 0) {
    console.log(`  Kept ${retainedEnumValues} enum value(s) John Deere no longer lists`);
  }

  // Repair jammed-together server URLs (aemp.yaml has multiple URLs
  // concatenated with literal "GET" separators). Runs BEFORE
  // normalizePlatformDisguise because it has to fix the shape first.
  if (repairJammedServers(spec)) {
    console.log(`  Repaired jammed servers URL`);
  }

  // Rewrite platform-disguised servers blocks (files.yaml, organizations.yaml,
  // machine-alerts.yaml, machine-locations.yaml, partnerships.yaml) to templated
  // form. This must run before yaml.stringify so the emitted spec has the new
  // shape. Downstream generate-api-servers.ts sees a uniform templated input.
  if (normalizePlatformDisguise(spec, globalEnumUnion)) {
    console.log(
      `  Normalized platform-disguised servers (enum union: ${globalEnumUnion.join(', ')})`
    );
  }

  // Apply committed, evidence-backed routing overrides: a spec-level servers
  // block for a spec that declares none upstream, and path-level servers for
  // operations Deere serves from a different base than its own spec states.
  // Runs last in the server region so it sees the normalized shape, and is the
  // only pass allowed to state a base URL Deere did not publish.
  for (const applied of applyRoutingOverrides(spec, specName, routingOverrides, globalEnumUnion)) {
    console.log(`  Applied routing override: ${applied}`);
  }

  return yaml.stringify(spec, {
    lineWidth: 0,
    defaultKeyType: 'PLAIN',
    defaultStringType: 'QUOTE_DOUBLE',
  });
}

async function main() {
  console.log('Fixing John Deere OpenAPI specs...\n');

  if (!existsSync(SPECS_DIR)) {
    console.error(`Specs directory not found: ${SPECS_DIR}`);
    console.error('Run `pnpm fetch-specs` first.');
    process.exit(1);
  }

  if (!existsSync(OUTPUT_DIR)) {
    mkdirSync(OUTPUT_DIR, { recursive: true });
  }

  const yamlFiles = readdirSync(SPECS_DIR)
    .filter((f) => f.endsWith('.yaml'))
    .sort();
  console.log(`Found ${yamlFiles.length} specs to fix`);

  // Pre-pass: collect the union of `environment` enum values across every
  // already-templated spec. Used by normalizePlatformDisguise to inject the
  // same enum breadth into specs whose servers block was hardcoded. Without
  // this, sandbox users of files/organizations/etc. would regress in v2.0.
  const globalEnumUnion = collectGlobalEnvEnum(SPECS_DIR);
  console.log(`Global environment enum union: ${globalEnumUnion.join(', ')}`);

  // Load embed-contract registry once. Fails loudly if the file is missing,
  // malformed, or references unknown patch ops — stale registries should not
  // silently slip through.
  const embedContracts = loadEmbedContracts();
  console.log(
    `Loaded ${embedContracts.length} embed contract(s): ${embedContracts.map((c) => c.spec).join(', ') || '(none)'}`
  );

  // Loaded once, outside the loop, for the same reason as embed contracts: a
  // malformed registry is a config error and must abort before any spec is
  // written, not fail one spec at a time.
  const routingOverrides = loadRoutingOverrides();
  console.log(
    `Loaded routing overrides for ${routingOverrides.specs.length} spec(s): ` +
      `${routingOverrides.specs.map((s) => s.spec).join(', ') || '(none)'}`
  );

  // Raw documents that relocations copy operations out of, redacted and parsed
  // the same way fixSpec treats its own input. Loaded once, before any spec is
  // written: a missing or unparseable source is a config error.
  const relocationSources = new Map<string, Record<string, unknown>>();
  for (const from of new Set(RELOCATIONS.map((r) => r.from))) {
    const sourcePath = join(SPECS_DIR, `${from}.yaml`);
    if (!existsSync(sourcePath)) {
      throw new Error(`fix-specs: relocation source ${sourcePath} does not exist.`);
    }
    const parsed = yaml.parse(redactSpecContent(readFileSync(sourcePath, 'utf-8')));
    if (!isRecord(parsed)) {
      throw new Error(`fix-specs: relocation source ${sourcePath} is not a YAML mapping.`);
    }
    relocationSources.set(from, parsed);
  }
  console.log(
    `Loaded ${RELOCATIONS.length} relocation(s): ` +
      `${RELOCATIONS.map((r) => `${r.from} -> ${r.into}`).join(', ') || '(none)'}`
  );

  let fixed = 0;
  let failed = 0;

  for (const yamlFile of yamlFiles) {
    const inputPath = join(SPECS_DIR, yamlFile);
    const outputPath = join(OUTPUT_DIR, yamlFile);

    try {
      const content = readFileSync(inputPath, 'utf-8');
      const fixedContent = fixSpec(
        content,
        yamlFile,
        globalEnumUnion,
        embedContracts,
        routingOverrides,
        relocationSources
      );
      writeFileSync(outputPath, fixedContent);
      fixed++;
    } catch (error) {
      console.log(`  Failed: ${error}`);
      failed++;
    }
  }

  console.log(`\nFixed ${fixed} specs, ${failed} failed`);
  if (failed > 0) {
    console.error(
      `fix-specs: ${failed} spec(s) failed to process; failing the run so CI cannot ship stale fixed specs.`
    );
    process.exitCode = 1;
  }
  console.log(`Output: ${OUTPUT_DIR}`);
  console.log('\nNext: Run `pnpm generate-types` to generate TypeScript types');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
