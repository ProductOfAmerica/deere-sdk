/**
 * Pure helpers for scripts/generate-sdk.ts.
 *
 * Extracted into a side-effect-free module so they can be unit-tested without
 * importing the generator entrypoint, which runs `main()` (and writes files)
 * on import. See tests/generate-sdk.test.ts.
 */

import { jsDocText, tsStringLiteral } from './emit.js';
import { refName, stripDocumentationMarkup } from './spec-utils.js';

/** Minimal structural shape of an OpenAPI schema, enough for wrapper detection. */
export interface SchemaLike {
  $ref?: string;
  items?: SchemaLike;
  properties?: Record<string, SchemaLike>;
  allOf?: SchemaLike[];
}

/** What a schema is, for collection-unwrap purposes. */
interface CollectionShape {
  /** True if a `values` array property was found (directly or through allOf). */
  isWrapper: boolean;
  /** The item schema name, if `values.items` carried a resolvable `$ref`. */
  itemRef?: string;
}

/**
 * Walk a schema (and any `allOf` members, including `$ref`'d bases like
 * `CollectionBase`) for a `values` property. Reports whether the schema is a
 * collection wrapper and, if so, the item schema name when `values.items`
 * carries a `$ref`. Cycle-guarded via `seen`.
 */
function findCollectionShape(
  schema: SchemaLike | undefined,
  schemas: Record<string, SchemaLike>,
  seen: Set<string>
): CollectionShape {
  if (!schema || typeof schema !== 'object') return { isWrapper: false };

  const values = schema.properties?.values;
  if (values) {
    const ref = values.items?.$ref;
    return { isWrapper: true, itemRef: ref?.includes('/schemas/') ? refName(ref) : undefined };
  }

  if (Array.isArray(schema.allOf)) {
    for (const member of schema.allOf) {
      if (member?.$ref) {
        const name = refName(member.$ref);
        if (!seen.has(name)) {
          seen.add(name);
          const shape = findCollectionShape(schemas[name], schemas, seen);
          if (shape.isWrapper) return shape;
        }
      } else {
        const shape = findCollectionShape(member, schemas, seen);
        if (shape.isWrapper) return shape;
      }
    }
  }

  return { isWrapper: false };
}

/**
 * If `schemaName` names a collection wrapper (a schema with a `values` array
 * whose items have a `$ref`, directly or through `allOf` / a referenced base
 * like `CollectionBase`), return the item schema name. Otherwise undefined.
 *
 * John Deere models most list responses as a direct `$ref` to a named wrapper
 * (e.g. `VarietyCollection = { values: Variety[] }`). The generated SDK needs
 * the ITEM type (`Variety`) for `PaginatedResponse<T>` / `getAll<T>`, not the
 * wrapper. Callers gate this on collection context so single-resource endpoints
 * that happen to return a values-shaped wrapper (e.g. `GET /partnerships/{token}`)
 * are left alone.
 */
export function unwrapCollectionItemRef(
  schemaName: string,
  schemas: Record<string, SchemaLike> | undefined
): string | undefined {
  if (!schemas) return undefined;
  return findCollectionShape(schemas[schemaName], schemas, new Set([schemaName])).itemRef;
}

/**
 * Resolve the schema name a response/request content `schema` refers to, with
 * collection-wrapper unwrapping. Two branches, kept deliberately distinct:
 *
 * 1. Direct `$ref` to a named schema: that name, EXCEPT when `isCollection` and
 *    the named schema is a collection wrapper. A wrapper with a resolvable item
 *    `$ref` unwraps to the item; a values-shaped wrapper whose item `$ref` is
 *    NOT resolvable (inline items, or no items) returns undefined so the caller
 *    degrades to `PaginatedResponse<unknown>` instead of double-nesting the
 *    envelope. The collection gate keeps single-resource endpoints whose `$ref`
 *    is a values-shaped wrapper (e.g. `GET /partnerships/{token}`) untouched.
 * 2. Inline `values.items.$ref`: the item name, UNCONDITIONALLY (single-resource
 *    endpoints like `GET /equipment/{id}` rely on this; it must NOT be gated on
 *    `isCollection`).
 *
 * Returns undefined when the schema names nothing in `components/schemas`.
 */
export function resolveContentSchemaRef(
  schema: SchemaLike | undefined,
  schemas: Record<string, SchemaLike> | undefined,
  isCollection: boolean
): string | undefined {
  if (!schema) return undefined;

  if (schema.$ref?.includes('/schemas/')) {
    const name = refName(schema.$ref);
    if (isCollection && schemas) {
      const shape = findCollectionShape(schemas[name], schemas, new Set([name]));
      if (shape.itemRef) return shape.itemRef;
      if (shape.isWrapper) return undefined;
    }
    return name;
  }

  const inlineItem = schema.properties?.values?.items?.$ref;
  if (inlineItem?.includes('/schemas/')) return refName(inlineItem);

  return undefined;
}

/** Operation fields needed to decide a generated method's return type. */
export interface ReturnTypeOp {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  isCollection: boolean;
  responseSchemaRef?: string;
}

/**
 * The TypeScript type of a named schema in the generated `components`. The
 * name comes from a `$ref` in the spec, so it is written as an escaped literal.
 */
export function schemaTypeRef(schemaName: string): string {
  return `components['schemas'][${tsStringLiteral(schemaName)}]`;
}

/**
 * The body of the template literal a generated method builds its path from:
 * the path key with each `{name}` replaced by a call that encodes the
 * argument of that name (src/path-pattern.ts). Written between backticks by
 * the caller.
 *
 * The path must already have passed assertPathKey. That is what makes its
 * literal parts safe inside a template literal and its parameter names usable
 * as identifiers, each at most once.
 */
export function buildPathTemplate(path: string): string {
  // A function, not a replacement string: in a string, `$` starts a pattern.
  return path.replace(
    /\{([^}]+)\}/g,
    (_match, name: string) => `\${encodePathParam(${tsStringLiteral(name)}, ${name})}`
  );
}

/**
 * The element type for a collection GET: the resolved item schema, or `unknown`
 * when no item schema could be resolved. Shared by `computeReturnType` (for the
 * `PaginatedResponse<T>` of the single-page method) and the `listAll` generator
 * (`T[]` / `getAll<T>`), so the two cannot drift.
 */
export function collectionItemType(op: ReturnTypeOp): string {
  return op.responseSchemaRef ? schemaTypeRef(op.responseSchemaRef) : 'unknown';
}

/**
 * The inner type of a generated method's `Promise<...>` return.
 *
 * A collection GET with no resolvable item schema degrades to
 * `PaginatedResponse<unknown>` (the pagination envelope survives) rather than a
 * bare `unknown`, so an upstream-dropped item `$ref` cannot silently erase the
 * envelope type for consumers.
 */
export function computeReturnType(op: ReturnTypeOp): string {
  if (op.method === 'delete') return 'void';
  if (op.isCollection && op.method === 'get') return `PaginatedResponse<${collectionItemType(op)}>`;
  if (op.responseSchemaRef) return schemaTypeRef(op.responseSchemaRef);
  if (op.method === 'post' || op.method === 'put' || op.method === 'patch') return 'void';
  return 'unknown';
}

/** One query parameter, as far as a method's parameter list needs it. */
export interface QueryParamLike {
  /** The member's name in the method's `params` object. */
  safeName: string;
  required: boolean;
  /** The TypeScript type, when the parameter is not an enum. */
  type: string;
  /** Spec text. Each value is written as an escaped literal. */
  enumValues?: readonly unknown[];
}

/** Operation fields a generated method's parameter list is built from. */
export interface ParamListOp extends ReturnTypeOp {
  pathParams: ReadonlyArray<{ name: string }>;
  queryParams: readonly QueryParamLike[];
  hasRequestBody: boolean;
  requestBodySchemaRef?: string;
}

/** The type of a method's `data` parameter. */
function bodyParam(op: ParamListOp): string {
  const type = op.requestBodySchemaRef
    ? schemaTypeRef(op.requestBodySchemaRef)
    : 'Record<string, unknown>';
  return `data: ${type}`;
}

/**
 * One member of a method's `params` object type. `sorted` puts an enum's
 * values in a fixed order: the emitter keeps the order John Deere declares
 * them in, the signature does not depend on it.
 */
function queryParamMember(qp: QueryParamLike, sorted = false): string {
  let type = qp.type;
  if (qp.enumValues) {
    // The markup is stripped because the value is written as source, not HTML.
    const literals = qp.enumValues.map((v) => tsStringLiteral(stripDocumentationMarkup(String(v))));
    type = (sorted ? [...literals].sort() : literals).join(' | ');
  }
  return `${qp.safeName}${qp.required ? '' : '?'}: ${type}`;
}

/**
 * The parameter list of a generated method, one entry per parameter: the path
 * parameters, then the body, then the query parameters as one `params`
 * object, then `options`.
 */
export function buildMethodParams(op: ParamListOp): string[] {
  const params = op.pathParams.map((pp) => `${pp.name}: string`);
  if (op.hasRequestBody) params.push(bodyParam(op));
  if (op.queryParams.length > 0) {
    params.push(`params?: { ${op.queryParams.map((qp) => queryParamMember(qp)).join('; ')} }`);
  }
  params.push('options?: RequestOptions');
  return params;
}

/**
 * A method's parameters and return type as one line of text, for
 * scripts/api-surface.yaml to pin. It is put together from the same pieces as
 * the emitted method, so it changes exactly when what a caller writes against
 * changes: an argument added, removed or moved, a body or query member whose
 * type changed, a member that became required, a different return type.
 *
 * Three things a caller cannot see are left out on purpose, so that upstream
 * churn in them does not stop the sync:
 *   - a path parameter's name (each is a bare `string`; a rename is absorbed,
 *     as it is for the operation's identity);
 *   - the order query parameters are declared in;
 *   - the order an enum's values are declared in.
 *
 * What a named schema contains is not part of it either. A field added to or
 * dropped from `components['schemas'][...]` leaves every signature as it was.
 */
export function methodSignature(op: ParamListOp): string {
  const params = op.pathParams.map(() => 'string');
  if (op.hasRequestBody) params.push(bodyParam(op));
  if (op.queryParams.length > 0) {
    const members = op.queryParams.map((qp) => queryParamMember(qp, true)).sort();
    params.push(`params?: { ${members.join('; ')} }`);
  }
  params.push('options?: RequestOptions');
  return `(${params.join(', ')}) => ${computeReturnType(op)}`;
}

/**
 * The arguments of the client call a generated method ends with, in order.
 *
 * DeereClient's get and delete take (spec, path, options). Its post, put and
 * patch take a body between the path and the options, so a write that has no
 * body to send passes `undefined` there. The slot used to be left out for such
 * a method, and the caller's options then landed in the body's place: they
 * were sent as the request body, and none of them was applied.
 *
 * A get or delete that declares a request body has nowhere to put it. That is
 * refused here, naming the operation, where it used to fail later and less
 * clearly, when the generated call did not compile. `where` says which
 * operation, for that message.
 */
export function clientCallArguments(op: ParamListOp, where: string): string[] {
  const takesBody = op.method === 'post' || op.method === 'put' || op.method === 'patch';
  if (takesBody) {
    return ['this.spec', 'path', op.hasRequestBody ? 'data' : 'undefined', 'options'];
  }
  if (op.hasRequestBody) {
    throw new Error(
      `${where}: a ${op.method.toUpperCase()} operation declares a request body, and ` +
        `DeereClient.${op.method} has no parameter to carry one. If John Deere really ` +
        `publishes this, the client and the generator both have to learn it before the ` +
        `method can be emitted.`
    );
  }
  return ['this.spec', 'path', 'options'];
}

/**
 * Letters, digits and underscores, in parts joined by single dots or hyphens.
 * Every query parameter of the committed specs fits (measured 2026-12-18).
 */
const QUERY_PARAMETER_NAME = /^[A-Za-z0-9_]+([.-][A-Za-z0-9_]+)*$/;

/**
 * Throws unless `name`, a query parameter as it will be sent, looks like one.
 *
 * The member of `params` a caller writes is the name without its punctuation,
 * and only that member is in the pinned signature. So when Deere published
 * "createdAfter," the signature stayed the same, and the filter would have been
 * sent under the misprinted name by a release nobody looked at.
 */
export function assertQueryParameterName(name: string, where: string): void {
  if (QUERY_PARAMETER_NAME.test(name)) return;
  throw new Error(
    `${where}: query parameter name ${JSON.stringify(name)} has characters a name should not ` +
      `have, and the generated method would send it as it stands. If it is a misprint, correct it ` +
      `in PARAMETER_NAME_FIXES (scripts/lib/spec-utils.ts); if John Deere really publishes this, ` +
      `widen QUERY_PARAMETER_NAME in scripts/lib/sdk-gen-utils.ts.`
  );
}

/**
 * GETs that return one item although their path ends in a plain word, with
 * path parameter names left out. Nothing in a path tells these from a list, and
 * a method published as a list can only be corrected in a major version.
 */
const SINGLE_ITEM_PATHS: ReadonlySet<string> = new Set([
  // Documented with one field as its schema and its example, and with a 404
  // when the field has no parent.
  '/organizations/{}/fields/{}/parent',
]);

/**
 * Whether a GET addresses a collection (paginated list) rather than one item.
 *
 * A last segment that is a `{param}` is item access. So is a literal last
 * segment that the operation itself declares as an `in: path` parameter: Deere
 * models aliases such as `GET /users/@currentUser` that way (a literal stand-in
 * for `{username}`), and treating them as collections would type a single
 * resource as `PaginatedResponse` and name its method `list...`. The rest are
 * listed in SINGLE_ITEM_PATHS.
 */
export function isCollectionEndpoint(
  path: string,
  method: string,
  declaredPathParamNames: readonly string[] = []
): boolean {
  if (method !== 'get') return false;
  const lastSegment = path.split('/').pop() || '';
  if (lastSegment.startsWith('{')) return false;
  if (SINGLE_ITEM_PATHS.has(path.replace(/\{[^}]*\}/g, '{}'))) return false;
  return !declaredPathParamNames.includes(lastSegment);
}

/**
 * Word-wrap `text` into JSDoc lines. The first line starts with `prefix`;
 * continuation lines start with `   * `. The text cannot close the comment
 * (see jsDocText); wrapping cannot undo that, since it only ever inserts
 * whitespace between words.
 */
export function wrapJsDocText(text: string, prefix: string, maxWidth = 80): string[] {
  const words = jsDocText(text).replace(/\s+/g, ' ').trim().split(' ');
  const lines: string[] = [];
  let currentLine = prefix;

  for (const word of words) {
    if (currentLine.length + word.length + 1 > maxWidth && currentLine !== prefix) {
      lines.push(currentLine);
      currentLine = `   * ${word}`;
    } else {
      currentLine += (currentLine === prefix ? '' : ' ') + word;
    }
  }

  if (currentLine !== prefix) {
    lines.push(currentLine);
  }

  return lines;
}

/** Operation fields a generated method's JSDoc is built from. */
export interface JsDocOp {
  method: string;
  path: string;
  summary?: string;
  description?: string;
  /** OpenAPI `deprecated: true`. */
  deprecated?: boolean;
  /** Why, and what to use instead; falls back to a generic note. */
  deprecationNote?: string;
}

/** Note used when an operation is deprecated without saying why. */
export const DEFAULT_DEPRECATION_NOTE = 'John Deere marks this operation deprecated.';

/** The `@deprecated` lines for an operation, or none when it is not deprecated. */
export function deprecatedJsDocLines(op: JsDocOp): string[] {
  if (!op.deprecated) return [];
  return wrapJsDocText(op.deprecationNote || DEFAULT_DEPRECATION_NOTE, '   * @deprecated ');
}

/** The full JSDoc block (opening and closing lines included) for a generated method. */
export function buildMethodJsDoc(op: JsDocOp): string[] {
  const jsdoc: string[] = ['  /**'];
  if (op.summary) {
    jsdoc.push(`   * ${jsDocText(op.summary)}`);
  }
  if (op.description && op.description !== op.summary) {
    jsdoc.push(...wrapJsDocText(op.description, '   * @description '));
  }
  jsdoc.push(...deprecatedJsDocLines(op));
  jsdoc.push(`   * @generated from ${op.method.toUpperCase()} ${jsDocText(op.path)}`);
  jsdoc.push('   */');
  return jsdoc;
}

/**
 * Whether any operation needs the `PaginatedResponse` import. True for every
 * collection GET, including the `PaginatedResponse<unknown>` fallback above,
 * which would otherwise reference an unimported type and fail to compile.
 */
export function usesPaginatedResponse(ops: ReturnTypeOp[]): boolean {
  return ops.some((op) => op.isCollection && op.method === 'get');
}
