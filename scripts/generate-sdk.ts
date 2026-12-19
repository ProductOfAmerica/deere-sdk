#!/usr/bin/env tsx
/**
 * Generates SDK wrapper classes from John Deere OpenAPI specs.
 *
 * This script reads the fixed OpenAPI YAML specs and generates:
 * 1. Typed API wrapper classes (e.g., FarmsApi, FieldsApi)
 * 2. Updated Deere main class with all APIs
 * 3. Index file exporting everything
 *
 * Usage: pnpm generate-sdk
 *        pnpm accept-signatures   (the same run, re-pinning method signatures
 *                                  in scripts/api-surface.yaml on the way)
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import * as yaml from 'yaml';
import {
  acceptSignatures,
  buildSyncReport,
  displayOp,
  loadApiSurface,
  normalizePathPattern,
  resolveSurface,
  serializeApiSurface,
  stopReasons,
} from './lib/api-surface.js';
import { assertPathKey, jsDocText, tsStringLiteral } from './lib/emit.js';
import {
  assertQueryParameterName,
  buildMethodJsDoc,
  buildMethodParams,
  buildPathTemplate,
  clientCallArguments,
  collectionItemType,
  computeReturnType,
  deprecatedJsDocLines,
  isCollectionEndpoint,
  methodSignature,
  resolveContentSchemaRef,
  usesPaginatedResponse,
} from './lib/sdk-gen-utils.js';
import { DEPRECATED_REPLACEMENT_KEY } from './lib/spec-relocations.js';
import { refName, stripDocumentationMarkup, toCamelCase, toPascalCase } from './lib/spec-utils.js';

// ============================================================================
// Configuration
// ============================================================================

const SPECS_DIR = join(process.cwd(), 'specs', 'fixed');
const OUTPUT_DIR = join(process.cwd(), 'src', 'api');
const SRC_DIR = join(process.cwd(), 'src');
/** Passed by `pnpm accept-signatures`. See its use in main(). */
const ACCEPT_SIGNATURES_FLAG = '--accept-signatures';

// ============================================================================
// Types
// ============================================================================

interface OpenAPISpec {
  openapi: string;
  info: { title: string; description?: string };
  paths: Record<string, PathItem>;
  components?: {
    schemas?: Record<string, SchemaObject>;
    parameters?: Record<string, ParameterObject>;
    responses?: Record<string, ResponseObject>;
    requestBodies?: Record<string, RequestBodyObject>;
  };
}

interface PathItem {
  get?: OperationObject;
  post?: OperationObject;
  put?: OperationObject;
  patch?: OperationObject;
  delete?: OperationObject;
  parameters?: ParameterObject[];
}

interface OperationObject {
  operationId?: string;
  summary?: string;
  description?: string;
  parameters?: ParameterObject[];
  requestBody?: RequestBodyObject | { $ref: string };
  responses?: Record<string, ResponseObject | { $ref: string }>;
  deprecated?: boolean;
  /** Stamped by fix-specs on relocated operations (scripts/lib/spec-relocations.ts). */
  [DEPRECATED_REPLACEMENT_KEY]?: string;
}

interface ParameterObject {
  name: string;
  in: 'path' | 'query' | 'header' | 'cookie';
  required?: boolean;
  schema?: SchemaObject;
  description?: string;
  $ref?: string;
}

interface SchemaObject {
  type?: string;
  format?: string;
  $ref?: string;
  items?: SchemaObject;
  properties?: Record<string, SchemaObject>;
  enum?: string[];
  allOf?: SchemaObject[];
}

interface ResponseObject {
  description?: string;
  content?: Record<string, { schema?: SchemaObject }>;
}

interface RequestBodyObject {
  description?: string;
  content?: Record<string, { schema?: SchemaObject }>;
  required?: boolean;
}

interface ParsedOperation {
  operationId: string;
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  path: string;
  summary?: string;
  description?: string;
  pathParams: PathParam[];
  queryParams: QueryParam[];
  hasRequestBody: boolean;
  requestBodySchemaRef?: string;
  responseSchemaRef?: string;
  isCollection: boolean;
  deprecated: boolean;
  deprecationNote?: string;
  /** The method's parameters and return type, for the manifest to pin. */
  signature: string;
  /** What the method hands the client, in order. See clientCallArguments. */
  callArguments: string[];
}

interface PathParam {
  name: string;
  description?: string;
}

interface QueryParam {
  name: string;
  safeName: string;
  required: boolean;
  type: string;
  enumValues?: string[];
  description?: string;
}

interface GeneratedApi {
  specName: string;
  className: string;
  resourceName: string;
  typesImportPath: string;
  operations: ParsedOperation[];
}

// ============================================================================
// Parsing Utilities
// ============================================================================

// Input is trusted JD spec param names; output is a TS identifier, not HTML. Stripping tags is safe here.
function toSafeIdentifier(str: string): string {
  const stripped = stripDocumentationMarkup(str);
  return stripped
    .split(/[.\-\s]/)
    .map((part, i) => (i === 0 ? part : part.charAt(0).toUpperCase() + part.slice(1)))
    .join('')
    .replace(/[^a-zA-Z0-9_]/g, '');
}

// Output flows to emitted TS source (type unions, URLSearchParams keys), not HTML.
function cleanParamName(str: string): string {
  return stripDocumentationMarkup(str);
}

function toClassName(specName: string): string {
  const name = specName.replace(/-api$/, '');
  return `${toPascalCase(name)}Api`;
}

function toResourceName(specName: string): string {
  const name = specName.replace(/-api$/, '');
  return toCamelCase(name);
}

function extractPathParams(path: string): string[] {
  const matches = path.match(/\{([^}]+)}/g) || [];
  return matches.map((m) => m.slice(1, -1));
}

function getSchemaType(schema: SchemaObject | undefined): string {
  if (!schema) return 'unknown';

  if (schema.$ref) {
    return 'string';
  }

  if (schema.type === 'array' && schema.items) {
    const itemType = getSchemaType(schema.items);
    if (itemType === 'string' || itemType === 'number' || itemType === 'boolean') {
      return `${itemType}[]`;
    }
    return 'string[]';
  }

  if (schema.type === 'string' && schema.enum) {
    return schema.enum.map((e) => tsStringLiteral(cleanParamName(String(e)))).join(' | ');
  }

  switch (schema.type) {
    case 'string':
      return 'string';
    case 'integer':
    case 'number':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'object':
      return 'Record<string, unknown>';
    case 'array':
      return 'unknown[]';
    default:
      return 'unknown';
  }
}

// ============================================================================
// Schema Resolution Helpers
// ============================================================================

/**
 * Extracts the schema name referenced by response/requestBody content.
 * Delegates the branch logic (direct `$ref`, collection-scoped wrapper unwrap,
 * inline `values.items.$ref`) to the unit-tested `resolveContentSchemaRef`.
 * `isCollection` gates only the named-wrapper unwrap; the inline path is
 * unconditional. Request bodies pass `isCollection: false`.
 */
function extractSchemaFromContent(
  content: Record<string, { schema?: SchemaObject }> | undefined,
  schemas: Record<string, SchemaObject> | undefined,
  isCollection: boolean
): string | undefined {
  const c = content?.['application/vnd.deere.axiom.v3+json'] || content?.['application/json'];
  return resolveContentSchemaRef(c?.schema, schemas, isCollection);
}

/**
 * Resolves response schema, handling both $ref responses and inline responses.
 * `isCollection` enables named-collection-wrapper unwrapping (see
 * resolveContentSchemaRef).
 */
function resolveResponseSchema(
  response: ResponseObject | { $ref: string },
  spec: OpenAPISpec,
  isCollection: boolean
): string | undefined {
  // If it's a $ref, resolve it from components.responses
  if ('$ref' in response && response.$ref) {
    const responseName = refName(response.$ref);
    const resolved = spec.components?.responses?.[responseName];
    if (!resolved) return undefined;
    return extractSchemaFromContent(resolved.content, spec.components?.schemas, isCollection);
  }

  // If it's an inline response
  return extractSchemaFromContent(
    (response as ResponseObject).content,
    spec.components?.schemas,
    isCollection
  );
}

/**
 * Resolves request body schema, handling both $ref and inline requestBodies.
 * Never a collection context, so wrapper unwrapping is disabled.
 */
function resolveRequestBodySchema(
  requestBody: RequestBodyObject | { $ref: string },
  spec: OpenAPISpec
): string | undefined {
  // If it's a $ref, resolve it from components.requestBodies
  if ('$ref' in requestBody && requestBody.$ref) {
    const name = refName(requestBody.$ref);
    const resolved = spec.components?.requestBodies?.[name];
    if (!resolved) return undefined;
    return extractSchemaFromContent(resolved.content, spec.components?.schemas, false);
  }

  // If it's an inline request body
  return extractSchemaFromContent(
    (requestBody as RequestBodyObject).content,
    spec.components?.schemas,
    false
  );
}

// ============================================================================
// OpenAPI Spec Parser
// ============================================================================

function parseSpec(specPath: string): GeneratedApi | null {
  const content = readFileSync(specPath, 'utf-8');
  let spec: OpenAPISpec;

  try {
    spec = yaml.parse(content) as OpenAPISpec;
  } catch (e) {
    console.error(`  Failed to parse ${specPath}: ${e}`);
    return null;
  }

  if (!spec?.openapi || !spec.paths) {
    console.error(`  Invalid OpenAPI spec: ${specPath}`);
    return null;
  }

  const specName = basename(specPath, '.yaml');
  const operations: ParsedOperation[] = [];

  for (const [path, pathItem] of Object.entries(spec.paths)) {
    // Everything emitted from this path relies on the check: its parameter
    // names become identifiers, and the path itself is written unescaped into
    // a template literal in generateMethod.
    assertPathKey(path, `${specName}.yaml`);

    const methods: Array<'get' | 'post' | 'put' | 'patch' | 'delete'> = [
      'get',
      'post',
      'put',
      'patch',
      'delete',
    ];

    for (const method of methods) {
      const operation = pathItem[method];
      if (!operation) continue;

      const pathParamNames = extractPathParams(path);
      const pathParams: PathParam[] = pathParamNames.map((name) => {
        const param =
          operation.parameters?.find((p) => 'name' in p && p.name === name && p.in === 'path') ||
          pathItem.parameters?.find((p) => 'name' in p && p.name === name && p.in === 'path');
        return {
          name,
          description: param && 'description' in param ? param.description : undefined,
        };
      });

      const queryParams: QueryParam[] = [];
      const allParams = [...(pathItem.parameters || []), ...(operation.parameters || [])];

      for (const param of allParams) {
        if ('$ref' in param && param.$ref) {
          const paramName = refName(param.$ref);
          const resolved = spec.components?.parameters?.[paramName];
          if (resolved && resolved.in === 'query') {
            queryParams.push({
              name: resolved.name,
              safeName: toSafeIdentifier(resolved.name),
              required: resolved.required || false,
              type: getSchemaType(resolved.schema),
              enumValues: resolved.schema?.enum,
              description: resolved.description,
            });
          }
        } else if ('in' in param && param.in === 'query') {
          queryParams.push({
            name: param.name,
            safeName: toSafeIdentifier(param.name),
            required: param.required || false,
            type: getSchemaType(param.schema),
            enumValues: param.schema?.enum,
            description: param.description,
          });
        }
      }

      for (const { name } of queryParams) {
        assertQueryParameterName(
          cleanParamName(name),
          `${specName}.yaml ${method.toUpperCase()} ${path}`
        );
      }

      // Extract request body schema reference
      let hasRequestBody = false;
      let requestBodySchemaRef: string | undefined;
      if (operation.requestBody) {
        hasRequestBody = true;
        requestBodySchemaRef = resolveRequestBodySchema(operation.requestBody, spec);
      }

      // Names of every `in: path` parameter the operation declares, inline or
      // via $ref, including literal aliases like `@currentUser`.
      const declaredPathParamNames: string[] = [];
      for (const param of allParams) {
        const resolved =
          '$ref' in param && param.$ref
            ? spec.components?.parameters?.[refName(param.$ref)]
            : (param as ParameterObject);
        if (resolved?.in === 'path' && typeof resolved.name === 'string') {
          declaredPathParamNames.push(resolved.name);
        }
      }

      const isCollection = isCollectionEndpoint(path, method, declaredPathParamNames);

      // Extract response schema reference (handles both $ref and inline
      // responses, and unwraps named collection wrappers to their item type
      // when this is a collection endpoint).
      let responseSchemaRef: string | undefined;
      const response200 = operation.responses?.['200'] || operation.responses?.['201'];
      if (response200) {
        responseSchemaRef = resolveResponseSchema(response200, spec, isCollection);
      }

      const shape = {
        method,
        pathParams,
        queryParams,
        hasRequestBody,
        requestBodySchemaRef,
        responseSchemaRef,
        isCollection,
      };
      operations.push({
        ...shape,
        operationId: operation.operationId || `${method}${path.replace(/[^a-zA-Z]/g, '')}`,
        path,
        summary: operation.summary,
        description: operation.description,
        deprecated: operation.deprecated === true,
        deprecationNote: operation[DEPRECATED_REPLACEMENT_KEY],
        signature: methodSignature(shape),
        // Worked out here, not when the method is written: it refuses an
        // operation it has no call for, and that has to stop the run before
        // the manifest or any class is written.
        callArguments: clientCallArguments(
          shape,
          `${specName}.yaml ${method.toUpperCase()} ${path}`
        ),
      });
    }
  }

  return {
    specName,
    className: toClassName(specName),
    resourceName: toResourceName(specName),
    typesImportPath: specName,
    operations,
  };
}

// ============================================================================
// Code Generation
// ============================================================================

function generateMethod(op: ParsedOperation, methodName: string): string {
  // The parameter list comes from the helper the pinned signature is built
  // from too (methodSignature), so the two cannot describe different methods.
  const params = buildMethodParams(op);

  // Return-type decision lives in the unit-tested sdk-gen-utils helper. A
  // collection GET whose item schema can't be resolved degrades to
  // PaginatedResponse<unknown>, not bare unknown.
  const returnType = computeReturnType(op);

  const pathTemplate = buildPathTemplate(op.path);

  const lines: string[] = [];

  if (op.queryParams.length > 0) {
    lines.push('    const query = new URLSearchParams();');
    for (const qp of op.queryParams) {
      const cleanName = cleanParamName(qp.name);
      lines.push(
        `    if (params?.${qp.safeName} !== undefined) query.set(${tsStringLiteral(cleanName)}, String(params.${qp.safeName}));`
      );
    }
    lines.push('    const queryString = query.toString();');
    lines.push(`    const path = \`${pathTemplate}\${queryString ? \`?\${queryString}\` : ''}\`;`);
  } else {
    lines.push(`    const path = \`${pathTemplate}\`;`);
  }

  // v2.0: every generated method passes `this.spec` as the first arg so
  // DeereClient can resolve the request URL via API_SERVERS[spec]. What comes
  // after the path differs by client method; see clientCallArguments.
  const callArguments = op.callArguments.join(', ');
  if (returnType === 'void') {
    lines.push(`    await this.client.${op.method}(${callArguments});`);
  } else {
    lines.push(`    return this.client.${op.method}<${returnType}>(${callArguments});`);
  }

  const jsdoc = buildMethodJsDoc(op);

  let listAllMethod = '';
  if (op.isCollection && op.method === 'get' && methodName === 'list') {
    const itemType = collectionItemType(op);

    const getAllLines = [...lines];
    getAllLines[getAllLines.length - 1] =
      `    return this.client.getAll<${itemType}>(this.spec, path, options);`;

    const listAllDoc = [
      '  /**',
      '   * Get all items (follows pagination automatically)',
      ...deprecatedJsDocLines(op),
      `   * @generated from ${op.method.toUpperCase()} ${jsDocText(op.path)}`,
      '   */',
    ].join('\n');
    listAllMethod = `
${listAllDoc}
  async listAll(${params.join(', ')}): Promise<${itemType}[]> {
${getAllLines.join('\n')}
  }`;
  }

  return `${jsdoc.join('\n')}
  async ${methodName}(${params.join(', ')}): Promise<${returnType}> {
${lines.join('\n')}
  }${listAllMethod}`;
}

function generateApiClass(api: GeneratedApi, names: Map<string, string>): string {
  // The ops array drives emission order (stable, same as the spec's paths
  // block); the names map is only ever consulted by key, never iterated,
  // because its iteration order is not canonical.
  const emitted = new Set<string>();
  const methods = api.operations
    .map((op) => {
      // resolveMethodNames keys its map by each op's raw display string
      // (`METHOD /path` with real param names), NOT the normalized opKey.
      // displayOp is the shared builder of that exact key.
      const key = displayOp(op);
      const methodName = names.get(key);
      if (!methodName) {
        throw new Error(
          `generate-sdk: no resolved method name for ${key} in spec "${api.specName}". ` +
            `resolveMethodNames must return a name for every operation it is handed.`
        );
      }
      if (emitted.has(methodName)) {
        throw new Error(
          `generate-sdk: method name "${methodName}" would be emitted twice in class ${api.className} ` +
            `(second occurrence at ${key}); public method names must be unique within a class.`
        );
      }
      emitted.add(methodName);
      return generateMethod(op, methodName);
    })
    .join('\n\n');

  // Determine which imports are actually used. PaginatedResponse is needed by
  // EVERY collection GET, including the PaginatedResponse<unknown> fallback for
  // ones whose item schema didn't resolve, which would otherwise reference an
  // unimported type and fail to compile.
  const needsPaginatedResponse = usesPaginatedResponse(api.operations);
  const usesComponents = api.operations.some(
    (op) => op.requestBodySchemaRef || op.responseSchemaRef
  );

  // Build client imports (only include what's used)
  const clientImports = ['DeereClient', 'RequestOptions'];
  if (needsPaginatedResponse) {
    clientImports.push('PaginatedResponse');
  }

  // Build import lines. The SpecName import is always needed for the typed
  // `spec` field on the generated class — gives us compile-time typo
  // protection against renamed specs.
  const imports = [
    `import type { ${clientImports.join(', ')} } from '../client.js';`,
    `import type { SpecName } from '../api-servers.generated.js';`,
  ];
  // The one value import a generated class has: every `{param}` in a path is
  // filled in through it. Skipped for a class with none, where it would be an
  // unused import.
  if (api.operations.some((op) => op.pathParams.length > 0)) {
    imports.push(`import { encodePathParam } from '../path-pattern.js';`);
  }
  if (usesComponents) {
    imports.push(`import type { components } from '../types/generated/${api.typesImportPath}.js';`);
  }

  return `/**
 * ${api.className}
 *
 * Auto-generated SDK wrapper for John Deere ${api.specName} API.
 * @generated from ${api.specName}.yaml
 */

${imports.join('\n')}

export class ${api.className} {
  /** The OpenAPI spec this class is generated from. Used by DeereClient to
   * resolve request URLs via API_SERVERS. Typed against SpecName so typos
   * are caught at compile time. */
  private readonly spec: SpecName = ${tsStringLiteral(api.specName)};

  constructor(private readonly client: DeereClient) {}

${methods}
}

// Re-export types for convenience
export type { components as ${toPascalCase(api.specName)}Types } from '../types/generated/${api.typesImportPath}.js';
`;
}

function generateApiIndex(apis: GeneratedApi[]): string {
  const imports = apis
    .map((api) => `export { ${api.className} } from './${api.specName}.js';`)
    .join('\n');

  const typeExports = apis
    .map((api) => `export type { ${toPascalCase(api.specName)}Types } from './${api.specName}.js';`)
    .join('\n');

  return `/**
 * John Deere API Modules
 *
 * Auto-generated SDK wrappers for all John Deere APIs.
 * @generated
 */

${imports}

${typeExports}
`;
}

function generateMainClass(apis: GeneratedApi[]): string {
  const classNames = apis.map((api) => api.className).join(',\n  ');

  const properties = apis
    .map(
      (api) =>
        `  /** ${api.specName.replace(/-/g, ' ')} API */
  readonly ${api.resourceName}: ${api.className};`
    )
    .join('\n\n');

  const assignments = apis
    .map((api) => `    this.${api.resourceName} = new ${api.className}(this.client);`)
    .join('\n');

  return `/**
 * John Deere SDK
 *
 * High-level SDK that combines all API resources.
 * @generated
 */

import { DeereClient, type DeereClientConfig } from './client.js';
import {
  ${classNames},
} from './api/index.js';
import { SafeFacades } from './safe/index.js';

/**
 * John Deere SDK
 *
 * Provides typed access to all John Deere Operations Center APIs.
 *
 * @example
 * \`\`\`typescript
 * import { Deere } from 'deere-sdk';
 *
 * const deere = new Deere({
 *   accessToken: 'your-token',
 *   environment: 'sandboxapi',
 * });
 *
 * const orgs = await deere.organizations.listAll();
 * const orgId = orgs[0]?.id;
 * if (!orgId) throw new Error('No organization available for this token');
 *
 * const farms = await deere.farms.listAll(orgId);
 * const fields = await deere.fields.listAll(orgId);
 * const fieldId = fields[0]?.id;
 * if (!fieldId) throw new Error('This organization has no fields');
 *
 * // Safe facades force query params that JD's API requires for a complete
 * // response but the raw SDK leaves optional. See src/safe/ and
 * // scripts/embed-contracts.yaml for the contract invariants they enforce.
 * const ops = await deere.safe.fieldOperations.listAllWithMeasurements(orgId, fieldId);
 * \`\`\`
 */
export class Deere {
  /** Raw HTTP client for custom requests */
  readonly client: DeereClient;

${properties}

  /**
   * Safe facades that force query params the raw API leaves optional (e.g.
   * \`embed=measurementTypes\`). See src/safe/ and scripts/embed-contracts.yaml.
   */
  readonly safe: SafeFacades;

  constructor(config: DeereClientConfig) {
    this.client = new DeereClient(config);
${assignments}
    // DO NOT REORDER: SafeFacades reads generated API fields (e.g.
    // \`this.fieldOperations\`), so it MUST run AFTER every API field has
    // been initialized above. The runtime guard in SafeFacades' constructor
    // fires loudly if this line ever moves ahead of the generated field
    // inits. See scripts/generate-sdk.ts generateMainClass() for the source.
    this.safe = new SafeFacades(this);
  }
}

/**
 * Create a John Deere SDK instance
 */
export function createDeere(config: DeereClientConfig): Deere {
  return new Deere(config);
}
`;
}

interface HateoasEntry {
  parentPath: string;
  rel: string;
  parentSpec: string;
}

/**
 * Build a reverse index mapping every declared path pattern to the spec that
 * owns it. Used by generateHateoasMap to record `parentSpec` per entry —
 * critical for cross-spec HATEOAS flows (e.g. equipment.yaml declares
 * `/organizations/{orgId}/equipment`, but the parent `/organizations/{orgId}`
 * is declared in organizations.yaml, which routes to a different host).
 *
 * Keyed by NORMALIZED path (param names replaced with `{_}`) so
 * `/organizations/{orgId}` and `/organizations/{organizationId}` both resolve
 * to the same entry. First-write-wins is stable because main() sorts
 * yamlFiles before parsing.
 */
function buildPathOwnerIndex(apis: GeneratedApi[]): Map<string, string> {
  const owners = new Map<string, string>();
  for (const api of apis) {
    for (const op of api.operations) {
      const key = normalizePathPattern(op.path);
      if (!owners.has(key)) {
        owners.set(key, api.specName);
      }
    }
  }
  return owners;
}

function generateHateoasMap(apis: GeneratedApi[]): string {
  const entries: Record<string, HateoasEntry> = {};
  const pathOwners = buildPathOwnerIndex(apis);
  const skippedSynthesizedParents: string[] = [];

  for (const api of apis) {
    for (const op of api.operations) {
      const segments = op.path.split('/').filter(Boolean);

      // Only nested paths need HATEOAS entries (3+ segments ending with a resource name)
      if (segments.length < 2) continue;

      const lastSegment = segments[segments.length - 1];

      // Skip if last segment is a path parameter (item access — direct)
      if (lastSegment.startsWith('{')) continue;

      const rel = lastSegment;
      const parentPath = `/${segments.slice(0, -1).join('/')}`;

      // The HATEOAS generator creates parent paths by stripping the last
      // segment. That synthesis only produces a VALID parent when the
      // stripped path is a real declared endpoint somewhere. For cases like
      // `/organizations/{orgId}/equipment/{principalId}/measurements`, the
      // stripped parent `/organizations/{orgId}/equipment/{principalId}` is
      // NOT a declared endpoint in any spec, so the HATEOAS walk would 404
      // at runtime. Skip these entries — resolveHateoasUrl falls back to
      // direct URL resolution for paths without a map match, which is the
      // correct behavior.
      const parentSpec = pathOwners.get(normalizePathPattern(parentPath));
      if (!parentSpec) {
        skippedSynthesizedParents.push(op.path);
        continue;
      }

      // Deduplicate — multiple HTTP methods on the same path share one entry
      if (!entries[op.path]) {
        entries[op.path] = { parentPath, rel, parentSpec };
      }
    }
  }

  if (skippedSynthesizedParents.length > 0) {
    console.log(
      `  HATEOAS: skipped ${skippedSynthesizedParents.length} entries with synthesized parents that aren't declared endpoints:`
    );
    for (const path of skippedSynthesizedParents) {
      console.log(`    ${path}`);
    }
    console.log(
      `  (Runtime resolveHateoasUrl falls back to direct URL resolution for these paths.)`
    );
  }

  // Build-time collision check: ensure no two patterns would match the same concrete path
  const patterns = Object.keys(entries);
  for (let i = 0; i < patterns.length; i++) {
    for (let j = i + 1; j < patterns.length; j++) {
      const a = patterns[i].split('/').filter(Boolean);
      const b = patterns[j].split('/').filter(Boolean);
      if (a.length !== b.length) continue;
      const couldCollide = a.every(
        (seg, idx) => seg === b[idx] || seg.startsWith('{') || b[idx].startsWith('{')
      );
      if (couldCollide) {
        console.warn(
          `  HATEOAS map collision warning: "${patterns[i]}" and "${patterns[j]}" could match the same path`
        );
      }
    }
  }

  // Code-unit order, not localeCompare: collation follows the machine's locale
  // and ICU version, so the committed map could reorder on a contributor's
  // machine or a Node upgrade and fail codegen-drift for no real change.
  const mapEntries = Object.entries(entries)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(
      ([path, entry]) =>
        `  ${tsStringLiteral(path)}: { parentPath: ${tsStringLiteral(entry.parentPath)}, rel: ${tsStringLiteral(entry.rel)}, parentSpec: ${tsStringLiteral(entry.parentSpec)} },`
    )
    .join('\n');

  return `/**
 * HATEOAS Route Map
 *
 * Maps API path patterns to their parent resource and link relation name.
 * Used by DeereClient to resolve URLs via HAL link traversal when hateoas mode is enabled.
 *
 * @generated by generate-sdk.ts — do not edit manually
 */

import type { SpecName } from './api-servers.generated.js';

export interface HateoasRoute {
  /** Path pattern of the parent resource (with parameter placeholders) */
  parentPath: string;
  /** HAL link relation name to follow from the parent response */
  rel: string;
  /**
   * Which OpenAPI spec declares the parent resource. Required for cross-spec
   * HATEOAS: if a child lives in equipment.yaml but its parent
   * /organizations/{orgId} is declared in organizations.yaml, the client
   * must fetch the parent via organizations.yaml's host (platform) not
   * equipment.yaml's host (equipmentapi.deere.com/isg).
   */
  parentSpec: SpecName;
}

export const HATEOAS_MAP: Record<string, HateoasRoute> = {
${mapEntries}
};
`;
}

function generateTypesIndex(apis: GeneratedApi[]): string {
  const exports = apis
    .map(
      (api) =>
        `export * as ${toPascalCase(api.specName)} from './generated/${api.typesImportPath}.js';`
    )
    .join('\n');

  return `/**
 * John Deere API Types
 *
 * Re-exports all generated OpenAPI types.
 * @generated
 */

${exports}
`;
}

// ============================================================================
// Main
// ============================================================================

async function main() {
  console.log('Generating SDK wrappers from OpenAPI specs...\n');

  if (!existsSync(SPECS_DIR)) {
    console.error(`Specs directory not found: ${SPECS_DIR}`);
    console.error('Run `pnpm fetch-specs` and `pnpm fix-specs` first.');
    process.exit(1);
  }

  if (!existsSync(OUTPUT_DIR)) {
    mkdirSync(OUTPUT_DIR, { recursive: true });
  }

  const typesDir = join(SRC_DIR, 'types');
  if (!existsSync(typesDir)) {
    mkdirSync(typesDir, { recursive: true });
  }

  // Sort for determinism: first-write-wins in the HATEOAS path-owner index
  // depends on iteration order, and readdirSync returns filesystem-inode
  // order on Linux (non-deterministic across CI runners).
  const yamlFiles = readdirSync(SPECS_DIR)
    .filter((f) => f.endsWith('.yaml'))
    .sort();
  console.log(`Found ${yamlFiles.length} OpenAPI specs\n`);

  const apis: GeneratedApi[] = [];
  const parseFailures: string[] = [];

  for (const yamlFile of yamlFiles) {
    const specPath = join(SPECS_DIR, yamlFile);
    process.stdout.write(`Parsing ${yamlFile}...`);

    const api = parseSpec(specPath);
    if (api) {
      apis.push(api);
      console.log(` OK (${api.operations.length} operations)`);
    } else {
      console.log(' FAILED');
      parseFailures.push(yamlFile);
    }
  }

  // A spec that fails to parse silently vanishes from generation AND from the
  // missing-operation detector below (its manifest entries are never checked),
  // so a corrupt fixed spec could auto-publish an SDK missing an entire API
  // class without ever tripping the breaking classification. Fail loudly and
  // immediately, before any name resolution, manifest write, or file emission.
  if (parseFailures.length > 0) {
    console.error(
      `\ngenerate-sdk: ${parseFailures.length} spec(s) failed to parse; aborting before generation so a dropped spec cannot silently ship:`
    );
    for (const file of parseFailures) {
      console.error(`  ${file}`);
    }
    process.exit(1);
  }

  console.log(
    `\nParsed ${apis.length} APIs with ${apis.reduce((sum, a) => sum + a.operations.length, 0)} operations\n`
  );

  // Resolve every public method name from the committed operation-identity
  // manifest. loadApiSurface hard-fails when the manifest is absent: the
  // generator never auto-seeds, because seeding from freshly fetched specs is
  // the exact incident this pipeline exists to prevent.
  let surface = loadApiSurface();

  // `pnpm accept-signatures`. Without it, a method whose signature is not the
  // one the manifest pins stops the run below; with it, the manifest is
  // re-pinned to what the specs say now. Nothing else re-pins a signature.
  const acceptingSignatures = process.argv.includes(ACCEPT_SIGNATURES_FLAG);

  const { namesBySpec, perSpec } = resolveSurface(surface, apis);

  // The workflow's classify step reads sync-report.json unconditionally, so
  // write it on EVERY run, before any generated file or the manifest. It
  // describes the manifest as it was loaded, also on a run that goes on to
  // accept the signatures it lists.
  const report = buildSyncReport(perSpec);
  const reportPath = join(process.cwd(), 'sync-report.json');
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(`Sync classification: ${report.classification} (wrote ${reportPath})\n`);

  // The decision is stopReasons' (scripts/lib/api-surface.ts), where it is
  // tested. What follows only reports it. Earlier stages have already run by
  // now, so "no class was written" is as far as either message can go: the
  // types and the server table may have been regenerated.
  const { missing: stoppedByMissing, signatures: stoppedBySignatures } = stopReasons(report, {
    acceptSignatures: acceptingSignatures,
  });

  if (stoppedByMissing) {
    console.error(
      'BREAKING: manifest operations are missing upstream. No API class was written, ' +
        'and the manifest was left untouched.\n'
    );
    const absent = new Set(report.absentSpecs);
    if (absent.size > 0) {
      console.error(
        'scripts/api-surface.yaml has entries for these specs and specs/fixed has no file ' +
          `for them, so every one of their operations is missing: ${report.absentSpecs.join(', ')}\n`
      );
    }
    const remediation =
      "upstream renamed the path: edit this entry's op: in scripts/api-surface.yaml " +
      'to the new path to keep the name; endpoint removed upstream: delete the entry, ' +
      'understanding the public method disappears, a major-version consideration';
    // Editing the entry is the wrong fix when the whole spec file is gone.
    const absentRemediation = (spec: string) =>
      `the spec file is gone, not the operation: restore specs/raw/${spec}.yaml and rerun ` +
      'the offline stages, which write specs/fixed from it; or remove the API, a ' +
      `major-version decision: delete specs/raw/${spec}.yaml (left in place, it brings the ` +
      `spec back under new method names), specs/fixed/${spec}.yaml, src/api/${spec}.ts, ` +
      `src/types/generated/${spec}.ts, the "${spec}" key in scripts/api-surface.yaml and its ` +
      'entry in scripts/spec-registry.yaml, run the offline stages and then ' +
      'pnpm generate-routing-snapshot, and lower the spec-count floor in ' +
      'tests/generate-api-servers.test.ts (see "The api-surface manifest" in .claude/rules/codegen.md)';
    for (const op of report.missingOperations) {
      console.error(`  ${op.spec}: ${op.method} ${op.path}`);
      console.error(`    bound method name: ${op.name}`);
      console.error(
        `    remediation: ${absent.has(op.spec) ? absentRemediation(op.spec) : remediation}`
      );
    }
  }

  if (stoppedBySignatures) {
    console.error(
      `${stoppedByMissing ? '\n' : ''}BREAKING: method signatures are not the ones pinned in ` +
        'scripts/api-surface.yaml. No API class was written, and the manifest was left untouched.\n'
    );
    for (const change of report.changedSignatures) {
      console.error(`  ${change.spec}: ${change.method} ${change.path}`);
      console.error(`    method name: ${change.name}`);
      console.error(`    pinned:  ${change.pinned ?? '(none pinned)'}`);
      console.error(`    current: ${change.current}`);
    }
    console.error(
      '\n  What to do, whichever applies:\n' +
        '    The spec is wrong (it documents a parameter or a type the API does not have):\n' +
        '      repair it in scripts/fix-specs.ts, with a test. The signature then matches again.\n' +
        '    The change is real: run `pnpm accept-signatures`, review the diff of\n' +
        '      scripts/api-surface.yaml, commit it with the regenerated output, and release by\n' +
        '      hand at the level the change calls for.\n' +
        '    An enum value was replaced and nobody can measure which one the API accepts: keep\n' +
        '      the old one in scripts/lib/spec-retained-enums.ts, then accept the widened signature.\n' +
        '    You changed the generator: run `pnpm accept-signatures` and commit the manifest\n' +
        '      with the regenerated output.'
    );
  }

  if (stoppedByMissing || stoppedBySignatures) {
    process.exit(1);
  }

  // What this run writes into the manifest, if anything. The flag is asked
  // again here, though a plain run with a changed signature has already
  // exited: re-pinning must not come to depend on that exit alone.
  const accepted = acceptingSignatures ? perSpec.filter((r) => r.changedSignatures.length > 0) : [];
  if (accepted.length > 0) {
    console.log('Accepting changed signatures; updating scripts/api-surface.yaml:');
    for (const { specName, changedSignatures } of accepted) {
      for (const change of changedSignatures) {
        console.log(`  ${specName}: ${change.op} (${change.name})`);
        console.log(`    was: ${change.pinned ?? '(none pinned)'}`);
        console.log(`    now: ${change.current}`);
      }
    }
    surface = acceptSignatures(surface, accepted);
  }

  // Additive: fold newly discovered operations into the manifest, so their
  // proposed names, and their signatures, become pinned from now on. A
  // brand-new spec file gets its key created here.
  const additive = perSpec.filter((r) => r.newEntries.length > 0);
  if (additive.length > 0) {
    console.log('New operations discovered; updating scripts/api-surface.yaml:');
    for (const { specName, newEntries } of additive) {
      surface.specs[specName] = [...(surface.specs[specName] ?? []), ...newEntries];
      for (const entry of newEntries) {
        console.log(`  ${specName}: ${entry.op} -> ${entry.name}`);
      }
    }
  }

  if (accepted.length > 0 || additive.length > 0) {
    const surfacePath = join(process.cwd(), 'scripts', 'api-surface.yaml');
    writeFileSync(surfacePath, serializeApiSurface(surface));
    console.log(`  Wrote ${surfacePath}\n`);
  }

  console.log('Generating API wrapper classes...');
  for (const api of apis) {
    const names = namesBySpec.get(api.specName);
    if (!names) {
      throw new Error(`generate-sdk: no resolved names for spec "${api.specName}"`);
    }
    const code = generateApiClass(api, names);
    const outputPath = join(OUTPUT_DIR, `${api.specName}.ts`);
    writeFileSync(outputPath, code);
    console.log(`  ${api.className} -> ${api.specName}.ts`);
  }

  console.log('\nGenerating index files...');
  const apiIndex = generateApiIndex(apis);
  writeFileSync(join(OUTPUT_DIR, 'index.ts'), apiIndex);
  console.log('  api/index.ts');

  const typesIndex = generateTypesIndex(apis);
  writeFileSync(join(SRC_DIR, 'types', 'index.ts'), typesIndex);
  console.log('  types/index.ts');

  const mainClass = generateMainClass(apis);
  writeFileSync(join(SRC_DIR, 'deere.ts'), mainClass);
  console.log('  deere.ts');

  console.log('\nGenerating HATEOAS route map...');
  const hateoasMap = generateHateoasMap(apis);
  writeFileSync(join(SRC_DIR, 'hateoas-map.ts'), hateoasMap);
  const hateoasEntryCount = (hateoasMap.match(/parentPath:/g) || []).length;
  console.log(`  hateoas-map.ts (${hateoasEntryCount} route entries)`);

  console.log('\nSDK generation complete!');
  console.log(`\nGenerated ${apis.length} API wrappers:`);
  for (const api of apis) {
    console.log(
      `  - ${api.className} (${api.operations.length} methods) -> deere.${api.resourceName}`
    );
  }

  console.log('\nNext: Run `pnpm build` to compile TypeScript');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
