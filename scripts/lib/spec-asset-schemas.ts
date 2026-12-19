/**
 * Keeps the published return types of the Assets reads, applied by
 * scripts/fix-specs.ts.
 *
 * On 2026-12-11 John Deere's Assets document changed how it describes three
 * responses, while every example in it stayed the same. Read as published, two
 * methods would return `PaginatedResponse<unknown>` and a third a type with
 * another name and without `lastKnownLocation`.
 *
 * Each repair applies only to the exact shape described at it, so it stops
 * applying when Deere changes that part again. Nothing here throws: a shape it
 * does not know leaves the method with another signature than the one pinned in
 * scripts/api-surface.yaml, and generate-sdk stops on that.
 */

import { isDeepStrictEqual } from 'node:util';
import { isRecord } from './spec-utils.js';

const MEDIA_TYPE = 'application/vnd.deere.axiom.v3+json';

const schemaRef = (name: string) => ({ $ref: `#/components/schemas/${name}` });

function dig(node: unknown, ...keys: string[]): unknown {
  let found = node;
  for (const key of keys) found = isRecord(found) ? found[key] : undefined;
  return found;
}

/**
 * GET /assetCatalog is now documented as a bare array. Which one the API sends
 * is not measured, so the published `{ values }` stays. Deere's "array" is no
 * proof: the products document gives productCompanies one too, above an example
 * with links, total and values.
 */
function keepCatalogEnvelope(spec: Record<string, unknown>): boolean {
  const media = dig(
    spec,
    ...['paths', '/assetCatalog', 'get', 'responses', '200', 'content', MEDIA_TYPE]
  );
  const items = schemaRef('AssetCatalogGet');
  if (!isRecord(media) || !isDeepStrictEqual(media.schema, { type: 'array', items })) return false;

  media.schema = { type: 'object', properties: { values: { type: 'array', items } } };
  return true;
}

/**
 * GET /assets/{assetId}/locations: `AssetIdValue` named one location. It now
 * names the whole page, with the location written inline, where the generator
 * finds no name for it. The page moves back to the response and the name to the
 * location.
 */
function nameLocationItem(spec: Record<string, unknown>): boolean {
  const schemas = dig(spec, 'components', 'schemas');
  const media = dig(spec, 'components', 'responses', 'AssetIdGet', 'content', MEDIA_TYPE);
  const page = dig(schemas, 'AssetIdValue', 'properties');
  const item = dig(page, 'values', 'items');
  if (!isRecord(schemas) || !isRecord(media) || !isRecord(page) || !isRecord(item)) return false;
  if (!isDeepStrictEqual(media.schema, schemaRef('AssetIdValue'))) return false;
  if (!isRecord(item.properties)) return false;

  // Deere writes type names of its own here ("ContributedAssetLocation",
  // "BasicMeasurement") and leaves `type` off the array.
  const properties = { ...item.properties };
  const { measurementData } = properties;
  if (isRecord(measurementData) && isRecord(measurementData.items)) {
    properties.measurementData = {
      ...measurementData,
      type: 'array',
      items: { ...measurementData.items, type: 'object' },
    };
  }
  schemas.AssetIdValue = { type: 'object', properties };
  media.schema = {
    type: 'object',
    properties: { ...page, values: { type: 'array', items: schemaRef('AssetIdValue') } },
  };
  return true;
}

/**
 * GET /assets/{assetId} now shares the list's `AssetCollectionGetValue`, and
 * `AssetGetValues`, the published name of its type, is gone.
 */
function keepAssetName(spec: Record<string, unknown>): boolean {
  const schemas = dig(spec, 'components', 'schemas');
  const media = dig(spec, 'components', 'responses', 'AssetGet', 'content', MEDIA_TYPE);
  if (!isRecord(schemas) || !isRecord(media) || 'AssetGetValues' in schemas) return false;
  if (!isDeepStrictEqual(media.schema, schemaRef('AssetCollectionGetValue'))) return false;

  schemas.AssetGetValues = schemaRef('AssetCollectionGetValue');
  media.schema = schemaRef('AssetGetValues');
  return true;
}

/**
 * The asset schema lost `lastKnownLocation`, while the `embed` parameter still
 * says that `embed=lastKnownLocation` returns it.
 */
function keepLastKnownLocation(spec: Record<string, unknown>): boolean {
  const properties = dig(
    spec,
    ...['components', 'schemas', 'AssetCollectionGetValue', 'properties']
  );
  const embed = dig(spec, 'components', 'parameters', 'Embed', 'schema', 'example');
  // `assetCategory` tells the asset from the page the same name used to describe.
  if (!isRecord(properties) || !('assetCategory' in properties)) return false;
  if ('lastKnownLocation' in properties || embed !== 'lastKnownLocation') return false;

  properties.lastKnownLocation = {
    type: 'object',
    description: 'The most recent asset location. Included if embed is requested.',
  };
  return true;
}

/** Apply the repairs to the `assets` spec. Returns a line for each one that applied. */
export function restoreAssetSchemas(spec: Record<string, unknown>): string[] {
  const applied: string[] = [];
  if (keepCatalogEnvelope(spec)) applied.push('GET /assetCatalog keeps its values envelope');
  if (nameLocationItem(spec)) applied.push('AssetIdValue names one asset location');
  if (keepAssetName(spec)) applied.push('GET /assets/{assetId} returns AssetGetValues');
  if (keepLastKnownLocation(spec)) applied.push('the asset keeps lastKnownLocation');
  return applied;
}
