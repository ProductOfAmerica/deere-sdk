/**
 * FieldsApi
 *
 * Auto-generated SDK wrapper for John Deere fields API.
 * @generated from fields.yaml
 */

import type { SpecName } from '../api-servers.generated.js';
import type { DeereClient, PaginatedResponse, RequestOptions } from '../client.js';
import { encodePathParam } from '../path-pattern.js';
import type { components } from '../types/generated/fields.js';

export class FieldsApi {
  /** The OpenAPI spec this class is generated from. Used by DeereClient to
   * resolve request URLs via API_SERVERS. Typed against SpecName so typos
   * are caught at compile time. */
  private readonly spec: SpecName = 'fields';

  constructor(private readonly client: DeereClient) {}

  /**
   * View Clients that Own a Field
   * @description View details about the client that owns the field. The
   * response will link to the following resources: fields: View the field the
   * client belongs to. farms: View the farms belonging to the client.
   * owningOrganization: View the org that owns the field.
   * @generated from GET /organizations/{orgID}/fields/{id}/clients
   */
  async listClients(
    orgID: string,
    id: string,
    options?: RequestOptions
  ): Promise<PaginatedResponse<components['schemas']['FieldResponse']>> {
    const path = `/organizations/${encodePathParam('orgID', orgID)}/fields/${encodePathParam('id', id)}/clients`;
    return this.client.get<PaginatedResponse<components['schemas']['FieldResponse']>>(
      this.spec,
      path,
      options
    );
  }

  /**
   * Merge child fields into a parent field
   * @description Merges the child fields provided in the request into the
   * parent field identified by fieldId. Requires the MERGE_UNMERGE permission
   * on the organization, and access to the parent field and to every child
   * field. Note: this path uses field (singular).
   * @generated from POST /organizations/{orgId}/field/{fieldId}/merge
   */
  async merge(
    orgId: string,
    fieldId: string,
    data: components['schemas']['FieldMergeUnmergeRequest'],
    options?: RequestOptions
  ): Promise<components['schemas']['FieldMergeUnmerge']> {
    const path = `/organizations/${encodePathParam('orgId', orgId)}/field/${encodePathParam('fieldId', fieldId)}/merge`;
    return this.client.post<components['schemas']['FieldMergeUnmerge']>(
      this.spec,
      path,
      data,
      options
    );
  }

  /**
   * Unmerge child fields from a parent field
   * @description Unmerges the child fields provided in the request from the
   * parent field identified by fieldId. Requires the MERGE_UNMERGE permission
   * on the organization, and access to the parent field and to every child
   * field. Note: this path uses field (singular).
   * @generated from POST /organizations/{orgId}/field/{fieldId}/unmerge
   */
  async unmerge(
    orgId: string,
    fieldId: string,
    data: components['schemas']['FieldMergeUnmergeRequest'],
    options?: RequestOptions
  ): Promise<components['schemas']['FieldMergeUnmerge']> {
    const path = `/organizations/${encodePathParam('orgId', orgId)}/field/${encodePathParam('fieldId', fieldId)}/unmerge`;
    return this.client.post<components['schemas']['FieldMergeUnmerge']>(
      this.spec,
      path,
      data,
      options
    );
  }

  /**
   * Retrieve all of the Fields for an Organization
   * @generated from GET /organizations/{orgId}/fields
   */
  async list(
    orgId: string,
    params?: {
      clientName?: string;
      farmName?: string;
      fieldName?: string;
      embed?: string[];
      recordFilter?: 'AVAILABLE' | 'ARCHIVED' | 'ALL';
    },
    options?: RequestOptions
  ): Promise<PaginatedResponse<components['schemas']['FieldResponse']>> {
    const query = new URLSearchParams();
    if (params?.clientName !== undefined) query.set('clientName', String(params.clientName));
    if (params?.farmName !== undefined) query.set('farmName', String(params.farmName));
    if (params?.fieldName !== undefined) query.set('fieldName', String(params.fieldName));
    if (params?.embed !== undefined) query.set('embed', String(params.embed));
    if (params?.recordFilter !== undefined) query.set('recordFilter', String(params.recordFilter));
    const queryString = query.toString();
    const path = `/organizations/${encodePathParam('orgId', orgId)}/fields${queryString ? `?${queryString}` : ''}`;
    return this.client.get<PaginatedResponse<components['schemas']['FieldResponse']>>(
      this.spec,
      path,
      options
    );
  }
  /**
   * Get all items (follows pagination automatically)
   * @generated from GET /organizations/{orgId}/fields
   */
  async listAll(
    orgId: string,
    params?: {
      clientName?: string;
      farmName?: string;
      fieldName?: string;
      embed?: string[];
      recordFilter?: 'AVAILABLE' | 'ARCHIVED' | 'ALL';
    },
    options?: RequestOptions
  ): Promise<components['schemas']['FieldResponse'][]> {
    const query = new URLSearchParams();
    if (params?.clientName !== undefined) query.set('clientName', String(params.clientName));
    if (params?.farmName !== undefined) query.set('farmName', String(params.farmName));
    if (params?.fieldName !== undefined) query.set('fieldName', String(params.fieldName));
    if (params?.embed !== undefined) query.set('embed', String(params.embed));
    if (params?.recordFilter !== undefined) query.set('recordFilter', String(params.recordFilter));
    const queryString = query.toString();
    const path = `/organizations/${encodePathParam('orgId', orgId)}/fields${queryString ? `?${queryString}` : ''}`;
    return this.client.getAll<components['schemas']['FieldResponse']>(this.spec, path, options);
  }

  /**
   * Create field for an Organization
   * @description This API is used to create a new field resource within the
   * target organization. In order to do this, the authenticated user must have
   * Locations Level 3 permission within the target organization. The client and
   * farm names in the request body may be either new or existing names. This is
   * to support the following scenarios: * adding a new field to an existing
   * client/farm * adding a new farm and field to an existing client * adding a
   * brand new client/farm/field Client-specified identifiers: * An identifier
   * may be specified for the new field * An identifier may be specified for new
   * clients/farms * If associating to an existing client/farm, the existing
   * guids may be specified in place of the name Note: All fields are created
   * with an 'available' status.
   * @generated from POST /organizations/{orgId}/fields
   */
  async create(
    orgId: string,
    data: Record<string, unknown>,
    options?: RequestOptions
  ): Promise<void> {
    const path = `/organizations/${encodePathParam('orgId', orgId)}/fields`;
    await this.client.post(this.spec, path, data, options);
  }

  /**
   * Get field by organization and fieldId
   * @generated from GET /organizations/{orgId}/fields/{fieldId}
   */
  async get(
    orgId: string,
    fieldId: string,
    params?: { embed?: string[] },
    options?: RequestOptions
  ): Promise<components['schemas']['FieldResponse']> {
    const query = new URLSearchParams();
    if (params?.embed !== undefined) query.set('embed', String(params.embed));
    const queryString = query.toString();
    const path = `/organizations/${encodePathParam('orgId', orgId)}/fields/${encodePathParam('fieldId', fieldId)}${queryString ? `?${queryString}` : ''}`;
    return this.client.get<components['schemas']['FieldResponse']>(this.spec, path, options);
  }

  /**
   * Update field
   * @description Update the field name, the archived status, or the associated
   * client or farm. If the client and/or farm does not exist, it will be
   * created.
   * @generated from PUT /organizations/{orgId}/fields/{fieldId}
   */
  async update(
    orgId: string,
    fieldId: string,
    data: Record<string, unknown>,
    options?: RequestOptions
  ): Promise<void> {
    const path = `/organizations/${encodePathParam('orgId', orgId)}/fields/${encodePathParam('fieldId', fieldId)}`;
    await this.client.put(this.spec, path, data, options);
  }

  /**
   * Delete Field by organization and fieldId
   * @generated from DELETE /organizations/{orgId}/fields/{fieldId}
   */
  async delete(orgId: string, fieldId: string, options?: RequestOptions): Promise<void> {
    const path = `/organizations/${encodePathParam('orgId', orgId)}/fields/${encodePathParam('fieldId', fieldId)}`;
    await this.client.delete(this.spec, path, options);
  }

  /**
   * Get child fields merged into a field
   * @description Returns the child fields that are merged into the parent field
   * identified by fieldId.
   * @generated from GET /organizations/{orgId}/fields/{fieldId}/children
   */
  async listChildren(
    orgId: string,
    fieldId: string,
    options?: RequestOptions
  ): Promise<PaginatedResponse<components['schemas']['FieldDisplay']>> {
    const path = `/organizations/${encodePathParam('orgId', orgId)}/fields/${encodePathParam('fieldId', fieldId)}/children`;
    return this.client.get<PaginatedResponse<components['schemas']['FieldDisplay']>>(
      this.spec,
      path,
      options
    );
  }

  /**
   * Get Farm by organization and fieldId
   * @description This api is designed to get farms within an organization and
   * for provided fieldId
   * @generated from GET /organizations/{orgId}/fields/{fieldId}/farms
   */
  async listFarms(
    orgId: string,
    fieldId: string,
    params?: { embed?: string[] },
    options?: RequestOptions
  ): Promise<PaginatedResponse<components['schemas']['GetFarm']>> {
    const query = new URLSearchParams();
    if (params?.embed !== undefined) query.set('embed', String(params.embed));
    const queryString = query.toString();
    const path = `/organizations/${encodePathParam('orgId', orgId)}/fields/${encodePathParam('fieldId', fieldId)}/farms${queryString ? `?${queryString}` : ''}`;
    return this.client.get<PaginatedResponse<components['schemas']['GetFarm']>>(
      this.spec,
      path,
      options
    );
  }

  /**
   * Get the parent field of a merged child field
   * @description Returns the parent field that the child field identified by
   * fieldId is merged into.
   * @generated from GET /organizations/{orgId}/fields/{fieldId}/parent
   */
  async getParent(
    orgId: string,
    fieldId: string,
    options?: RequestOptions
  ): Promise<components['schemas']['ParentFieldResponse']> {
    const path = `/organizations/${encodePathParam('orgId', orgId)}/fields/${encodePathParam('fieldId', fieldId)}/parent`;
    return this.client.get<components['schemas']['ParentFieldResponse']>(this.spec, path, options);
  }
}

// Re-export types for convenience
export type { components as FieldsTypes } from '../types/generated/fields.js';
