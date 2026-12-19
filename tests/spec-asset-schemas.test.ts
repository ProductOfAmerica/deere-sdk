import assert from 'node:assert';
import { describe, it } from 'node:test';
import { restoreAssetSchemas } from '../scripts/lib/spec-asset-schemas.js';

// Fixtures only: the committed document changes whenever John Deere's does, and
// a fact about it pinned here would stop the sync on that day.

const MEDIA_TYPE = 'application/vnd.deere.axiom.v3+json';
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const response = (schema: unknown) => ({ content: { [MEDIA_TYPE]: { schema } } });

/** The parts of the Assets document the repairs read, as published since 2026-12-11. */
const published = () => ({
  paths: {
    '/assetCatalog': {
      get: { responses: { '200': response({ type: 'array', items: ref('AssetCatalogGet') }) } },
    },
  },
  components: {
    parameters: { Embed: { name: 'embed', schema: { example: 'lastKnownLocation' } } },
    responses: {
      AssetGet: response(ref('AssetCollectionGetValue')),
      AssetIdGet: response(ref('AssetIdValue')),
    },
    schemas: {
      AssetCatalogGet: { properties: { assetIcon: { type: 'string' } } },
      AssetCollectionGetValue: { properties: { assetCategory: { type: 'string' } } },
      AssetIdValue: {
        properties: {
          total: { type: 'integer' },
          values: {
            items: {
              type: 'ContributedAssetLocation',
              properties: {
                geometry: { type: 'string' },
                measurementData: {
                  items: { type: 'BasicMeasurement', properties: { unit: { type: 'string' } } },
                },
              },
            },
          },
        },
      },
    } as Record<string, unknown>,
  },
});

type Spec = ReturnType<typeof published>;
const schemaOf = (node: ReturnType<typeof response>) => node.content[MEDIA_TYPE].schema;
const catalogSchema = (spec: Spec) =>
  schemaOf(spec.paths['/assetCatalog'].get.responses['200'] as ReturnType<typeof response>);

describe('restoreAssetSchemas', () => {
  it('applies all four repairs to the document as published, and none a second time', () => {
    const spec = published();
    assert.strictEqual(restoreAssetSchemas(spec).length, 4);
    const once = structuredClone(spec);
    assert.deepStrictEqual(restoreAssetSchemas(spec), []);
    assert.deepStrictEqual(spec, once);
  });

  it('keeps the values envelope of the catalog', () => {
    const spec = published();
    restoreAssetSchemas(spec);
    assert.deepStrictEqual(catalogSchema(spec), {
      type: 'object',
      properties: { values: { type: 'array', items: ref('AssetCatalogGet') } },
    });
  });

  it('gives AssetIdValue back to one location and moves the page to the response', () => {
    const spec = published();
    restoreAssetSchemas(spec);
    assert.deepStrictEqual(spec.components.schemas.AssetIdValue, {
      type: 'object',
      properties: {
        geometry: { type: 'string' },
        measurementData: {
          type: 'array',
          items: { type: 'object', properties: { unit: { type: 'string' } } },
        },
      },
    });
    assert.deepStrictEqual(schemaOf(spec.components.responses.AssetIdGet), {
      type: 'object',
      properties: {
        total: { type: 'integer' },
        values: { type: 'array', items: ref('AssetIdValue') },
      },
    });
  });

  it('keeps the name AssetGetValues, and lastKnownLocation on the asset both reads share', () => {
    const spec = published();
    restoreAssetSchemas(spec);
    const { schemas, responses } = spec.components;
    assert.deepStrictEqual(schemaOf(responses.AssetGet), ref('AssetGetValues'));
    assert.deepStrictEqual(schemas.AssetGetValues, ref('AssetCollectionGetValue'));
    const asset = schemas.AssetCollectionGetValue as { properties: Record<string, unknown> };
    assert.deepStrictEqual(Object.keys(asset.properties), ['assetCategory', 'lastKnownLocation']);
  });

  it('leaves lastKnownLocation out once the embed parameter stops documenting it', () => {
    const spec = published();
    spec.components.parameters.Embed.schema.example = 'somethingElse';
    assert.strictEqual(restoreAssetSchemas(spec).length, 3);
    assert.ok(
      !JSON.stringify(spec.components.schemas.AssetCollectionGetValue).includes('lastKnownLocation')
    );
  });

  it('leaves shapes it does not know alone, for the pinned signatures to stop on', () => {
    const spec = published();
    const other = { type: 'array', items: ref('SomethingElse') };
    spec.paths['/assetCatalog'].get.responses['200'] = response(other) as never;
    spec.components.responses.AssetGet = response(ref('SomethingElse'));
    spec.components.responses.AssetIdGet = response(ref('SomethingElse'));
    spec.components.parameters.Embed.schema.example = '';
    const before = structuredClone(spec);
    assert.deepStrictEqual(restoreAssetSchemas(spec), []);
    assert.deepStrictEqual(spec, before);
  });

  it('does nothing to a document without any of it', () => {
    assert.deepStrictEqual(restoreAssetSchemas({}), []);
  });
});
