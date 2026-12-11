async function requestJson(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const data = await res.json();
  return { status: res.status, ok: res.ok, data };
}

export const api = {
  async getMetadata() {
    const { ok, data } = await requestJson('/api/metadata');
    if (!ok) throw new Error(data.message || 'Failed to load metadata');
    return data;
  },

  async getMetrics() {
    const { ok, data } = await requestJson('/api/metrics');
    if (!ok) throw new Error(data.message || 'Failed to load metrics');
    return data;
  },

  async executeAccessQuery(payload) {
    const { status, ok, data } = await requestJson('/api/access/query', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    if (ok) {
      return { httpStatus: status, ...data };
    }
    if (status === 403 && data.error === 'ABAC_ACCESS_DENIED' && data.details) {
      return {
        httpStatus: 403,
        errorCode: data.error,
        ...data.details,
        data: null
      };
    }
    throw new Error(data.message || 'Access evaluation request failed');
  },

  async getPolicies() {
    const { ok, data } = await requestJson('/api/policies');
    if (!ok) throw new Error(data.message || 'Failed to load policies');
    return data.policies;
  },

  async createPolicy(policy) {
    const { ok, data } = await requestJson('/api/policies', {
      method: 'POST',
      body: JSON.stringify(policy)
    });
    if (!ok) throw new Error(data.message || 'Failed to create policy');
    return data.policy;
  },

  async updatePolicy(id, patch) {
    const { ok, data } = await requestJson(`/api/policies/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    });
    if (!ok) throw new Error(data.message || 'Failed to update policy');
    return data.policy;
  },

  async deletePolicy(id) {
    const { ok, data } = await requestJson(`/api/policies/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    });
    if (!ok) throw new Error(data.message || 'Failed to delete policy');
    return data;
  },

  async resetPolicies() {
    const { ok, data } = await requestJson('/api/policies/reset', { method: 'POST' });
    if (!ok) throw new Error(data.message || 'Failed to reset policies');
    return data.policies;
  },

  async getAuditLogs(filters = {}) {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) {
      if (v !== '' && v !== null && v !== undefined) {
        params.set(k, String(v));
      }
    }
    const { ok, data } = await requestJson(`/api/audit-logs?${params.toString()}`);
    if (!ok) throw new Error(data.message || 'Failed to load audit logs');
    return data;
  },

  async resetSampleData() {
    const { ok, data } = await requestJson('/api/reset-data', { method: 'POST' });
    if (!ok) throw new Error(data.message || 'Failed to reset sample data');
    return data;
  }
};
