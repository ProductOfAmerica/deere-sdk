/**
 * ConnectionManagementApi
 *
 * Auto-generated SDK wrapper for John Deere connection-management API.
 * @generated from connection-management.yaml
 */

import type { SpecName } from '../api-servers.generated.js';
import type { DeereClient, PaginatedResponse, RequestOptions } from '../client.js';
import { encodePathParam } from '../path-pattern.js';
import type { components } from '../types/generated/connection-management.js';

export class ConnectionManagementApi {
  /** The OpenAPI spec this class is generated from. Used by DeereClient to
   * resolve request URLs via API_SERVERS. Typed against SpecName so typos
   * are caught at compile time. */
  private readonly spec: SpecName = 'connection-management';

  constructor(private readonly client: DeereClient) {}

  /**
   * Get list of connections
   * @description Retrieve all of the connections for a CSC based on the client
   * in the token
   * @generated from GET /connections
   */
  async list(
    params?: { createdAfter?: string },
    options?: RequestOptions
  ): Promise<PaginatedResponse<components['schemas']['Connection']>> {
    const query = new URLSearchParams();
    if (params?.createdAfter !== undefined) query.set('createdAfter', String(params.createdAfter));
    const queryString = query.toString();
    const path = `/connections${queryString ? `?${queryString}` : ''}`;
    return this.client.get<PaginatedResponse<components['schemas']['Connection']>>(
      this.spec,
      path,
      options
    );
  }
  /**
   * Get all items (follows pagination automatically)
   * @generated from GET /connections
   */
  async listAll(
    params?: { createdAfter?: string },
    options?: RequestOptions
  ): Promise<components['schemas']['Connection'][]> {
    const query = new URLSearchParams();
    if (params?.createdAfter !== undefined) query.set('createdAfter', String(params.createdAfter));
    const queryString = query.toString();
    const path = `/connections${queryString ? `?${queryString}` : ''}`;
    return this.client.getAll<components['schemas']['Connection']>(this.spec, path, options);
  }

  /**
   * Retrieve a single connection by connection ID
   * @description Retrieve a single connection by ID. Calling client must be
   * associated with the connection to view it.
   * @generated from GET /connections/{connectionId}
   */
  async get(
    connectionId: string,
    options?: RequestOptions
  ): Promise<components['schemas']['ConnectionV2']> {
    const path = `/connections/${encodePathParam('connectionId', connectionId)}`;
    return this.client.get<components['schemas']['ConnectionV2']>(this.spec, path, options);
  }

  /**
   * Delete connection by connection ID
   * @description Remove specific connection by ID
   * @generated from DELETE /connections/{connectionId}
   */
  async delete(connectionId: string, options?: RequestOptions): Promise<void> {
    const path = `/connections/${encodePathParam('connectionId', connectionId)}`;
    await this.client.delete(this.spec, path, options);
  }

  /**
   * Delete all partner connections by Org Id
   * @description Remove all connections between the calling application and the
   * org. This includes all partner connections.
   * @generated from DELETE /organizations/{orgId}/connections
   */
  async deleteConnections(orgId: string, options?: RequestOptions): Promise<void> {
    const path = `/organizations/${encodePathParam('orgId', orgId)}/connections`;
    await this.client.delete(this.spec, path, options);
  }
}

// Re-export types for convenience
export type { components as ConnectionManagementTypes } from '../types/generated/connection-management.js';
