import { backend, unwrap, withReauth } from './client';
import type {
  AdminCustomer,
  AdminStats,
  AuditLog,
  Business,
  FraudFlag,
  Page,
  Report,
  Subscription,
} from './types';

// Super Admin endpoints. Responses the backend does not yet annotate in
// Swagger are typed with the interfaces from ./types at this boundary.

export function getStats(): Promise<AdminStats> {
  return withReauth(async () => unwrap<AdminStats>(await backend.GET('/api/v1/admin/stats')));
}

export function listBusinesses(query: {
  status?: Business['status'];
  search?: string;
  cursor?: string;
  limit?: number;
} = {}): Promise<Page<Business>> {
  return withReauth(async () =>
    unwrap<Page<Business>>(await backend.GET('/api/v1/admin/businesses', { params: { query } })),
  );
}

export function registerBusiness(input: {
  ownerId: string;
  name: string;
  category?: string;
  description?: string;
  address?: string;
  city?: string;
}): Promise<Business> {
  return withReauth(async () =>
    unwrap<Business>(await backend.POST('/api/v1/admin/businesses', { body: input })),
  );
}

export function approveBusiness(businessId: string): Promise<Business> {
  return withReauth(async () =>
    unwrap<Business>(
      await backend.POST('/api/v1/admin/businesses/{businessId}/approve', {
        params: { path: { businessId } },
      }),
    ),
  );
}

export function suspendBusiness(businessId: string): Promise<Business> {
  return withReauth(async () =>
    unwrap<Business>(
      await backend.POST('/api/v1/admin/businesses/{businessId}/suspend', {
        params: { path: { businessId } },
      }),
    ),
  );
}

export function listCustomers(query: {
  search?: string;
  cursor?: string;
  limit?: number;
} = {}): Promise<Page<AdminCustomer>> {
  return withReauth(async () =>
    unwrap<Page<AdminCustomer>>(
      await backend.GET('/api/v1/admin/customers', { params: { query } }),
    ),
  );
}

export function listSubscriptions(businessId: string): Promise<Subscription[]> {
  return withReauth(async () =>
    unwrap<Subscription[]>(
      await backend.GET('/api/v1/admin/businesses/{businessId}/subscriptions', {
        params: { path: { businessId } },
      }),
    ),
  );
}

export function createSubscription(
  businessId: string,
  input: { plan: Subscription['plan']; startsAt: string; endsAt: string },
): Promise<Subscription> {
  return withReauth(async () =>
    unwrap<Subscription>(
      await backend.POST('/api/v1/admin/businesses/{businessId}/subscriptions', {
        params: { path: { businessId } },
        body: input,
      }),
    ),
  );
}

export function updateSubscription(
  subscriptionId: string,
  input: { plan?: Subscription['plan']; endsAt?: string; status?: Subscription['status'] },
): Promise<Subscription> {
  return withReauth(async () =>
    unwrap<Subscription>(
      await backend.PATCH('/api/v1/admin/subscriptions/{subscriptionId}', {
        params: { path: { subscriptionId } },
        body: input,
      }),
    ),
  );
}

export function listFraudFlags(query: {
  type?: FraudFlag['type'];
  resolved?: boolean;
  businessId?: string;
  cursor?: string;
  limit?: number;
} = {}): Promise<Page<FraudFlag>> {
  const { resolved, ...rest } = query;
  return withReauth(async () =>
    unwrap<Page<FraudFlag>>(
      await backend.GET('/api/v1/admin/fraud-flags', {
        params: {
          query: { ...rest, ...(resolved === undefined ? {} : { resolved: String(resolved) }) },
        },
      }),
    ),
  );
}

export function resolveFraudFlag(flagId: string, resolution?: string): Promise<FraudFlag> {
  return withReauth(async () =>
    unwrap<FraudFlag>(
      await backend.PATCH('/api/v1/admin/fraud-flags/{flagId}/resolve', {
        params: { path: { flagId } },
        body: resolution ? { resolution } : {},
      }),
    ),
  );
}

export function listAuditLogs(query: {
  action?: string;
  entity?: string;
  actorId?: string;
  cursor?: string;
  limit?: number;
} = {}): Promise<Page<AuditLog>> {
  return withReauth(async () =>
    unwrap<Page<AuditLog>>(await backend.GET('/api/v1/admin/audit-logs', { params: { query } })),
  );
}

export function broadcastNotification(input: {
  title: string;
  body: string;
  role?: 'CLIENT' | 'STAFF' | 'OWNER' | 'SUPER_ADMIN';
}): Promise<{ sent: number }> {
  return withReauth(async () =>
    unwrap<{ sent: number }>(
      await backend.POST('/api/v1/admin/notifications/broadcast', { body: input }),
    ),
  );
}

export function getReport(query: {
  period?: 'daily' | 'weekly' | 'monthly';
  from?: string;
  to?: string;
}): Promise<Report> {
  return withReauth(async () =>
    unwrap<Report>(await backend.GET('/api/v1/admin/reports', { params: { query } })),
  );
}

/** CSV export: returns the raw CSV text (the endpoint ignores JSON typing). */
export async function getReportCsv(query: {
  period?: 'daily' | 'weekly' | 'monthly';
  from?: string;
  to?: string;
}): Promise<string> {
  return withReauth(async () => {
    const { data, response } = await backend.GET('/api/v1/admin/reports', {
      params: { query: { ...query, format: 'csv' } },
      parseAs: 'text',
    });
    if (!response.ok) throw new Error(`Report export failed (${response.status}).`);
    return (data as unknown as string) ?? '';
  });
}
