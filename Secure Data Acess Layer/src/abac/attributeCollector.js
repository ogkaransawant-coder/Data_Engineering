import { ValidationError } from '../dal/errors.js';

const VALID_ACTIONS = new Set(['read', 'write', 'delete']);

/**
 * Collects, validates, and normalizes the four ABAC attribute categories:
 * User, Resource, Action, and Environment.
 */
export function collectAttributes({
  user,
  resource,
  action,
  environment = {},
  userOverrides = {},
  resourceOverrides = {}
}) {
  if (!user || typeof user !== 'object') {
    throw new ValidationError('Missing or invalid user attributes.');
  }
  if (!resource || typeof resource !== 'object') {
    throw new ValidationError('Missing or invalid resource attributes.');
  }

  const actionName = typeof action === 'string' ? action.toLowerCase().trim() : action?.name?.toLowerCase().trim();
  if (!actionName || !VALID_ACTIONS.has(actionName)) {
    throw new ValidationError(`Invalid action "${actionName || ''}". Expected one of: read, write, delete.`);
  }

  const normalizedUser = {
    id: user.id,
    name: user.name,
    email: user.email,
    persona: user.persona,
    primaryTenantId: user.primaryTenantId,
    assignedTenants: Array.isArray(user.assignedTenants) ? [...user.assignedTenants] : [],
    department: user.department,
    clearanceLevel: Number(user.clearanceLevel ?? 1),
    mfaVerified: Boolean(user.mfaVerified),
    accountStatus: user.accountStatus || 'active',
    piiAuthorized: Boolean(user.piiAuthorized),
    canAdministerTenant: Boolean(user.canAdministerTenant),
    contractActive: Boolean(user.contractActive ?? false),
    authorizedDatasets: Array.isArray(user.authorizedDatasets) ? [...user.authorizedDatasets] : [],
    ...sanitizeOverrides(userOverrides, ['id'])
  };

  const normalizedResource = {
    id: resource.id,
    name: resource.name,
    tableName: resource.tableName,
    tenantId: resource.tenantId,
    datasetId: resource.datasetId,
    resourceType: resource.resourceType,
    sensitivity: resource.sensitivity,
    minClearance: Number(resource.minClearance ?? 1),
    ownerDepartment: resource.ownerDepartment,
    containsPii: Boolean(resource.containsPii),
    piiFields: Array.isArray(resource.piiFields) ? [...resource.piiFields] : [],
    partnerAccessible: Boolean(resource.partnerAccessible),
    immutable: Boolean(resource.immutable),
    writeProtected: Boolean(resource.writeProtected),
    ...sanitizeOverrides(resourceOverrides, ['id', 'tableName'])
  };

  const now = new Date();
  const parsedHour = environment.hourOfDay !== undefined
    ? Number(environment.hourOfDay)
    : now.getHours();
  const hourOfDay = Number.isFinite(parsedHour) ? Math.max(0, Math.min(23, Math.floor(parsedHour))) : now.getHours();
  const isBusinessHours = environment.isBusinessHours !== undefined
    ? Boolean(environment.isBusinessHours)
    : (hourOfDay >= 8 && hourOfDay <= 19);

  const normalizedEnvironment = {
    timestamp: environment.timestamp || now.toISOString(),
    hourOfDay,
    isBusinessHours,
    networkZone: environment.networkZone || 'corporate_vpn',
    ipAddress: environment.ipAddress || '10.24.88.14',
    deviceTrusted: environment.deviceTrusted !== undefined ? Boolean(environment.deviceTrusted) : true,
    riskScore: environment.riskScore !== undefined ? Number(environment.riskScore) : 15,
    country: environment.country || 'US'
  };

  const normalizedAction = {
    name: actionName,
    isMutating: actionName === 'write' || actionName === 'delete',
    isDestructive: actionName === 'delete',
    requestedFields: Array.isArray(action?.requestedFields) ? [...action.requestedFields] : ['*']
  };

  return {
    user: normalizedUser,
    resource: normalizedResource,
    action: normalizedAction,
    environment: normalizedEnvironment
  };
}

function sanitizeOverrides(overrides, blockedKeys) {
  if (!overrides || typeof overrides !== 'object') {
    return {};
  }
  const safe = {};
  for (const [key, val] of Object.entries(overrides)) {
    if (!blockedKeys.includes(key) && val !== undefined) {
      safe[key] = val;
    }
  }
  return safe;
}
