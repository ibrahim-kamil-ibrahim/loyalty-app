import {
  API_URL,
  backend,
  errorFromResponse,
  getAccessToken,
  unwrap,
  withReauth,
} from './client';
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
  customerIdPrefix?: string;
  category?: string;
  description?: string;
  address?: string;
  city?: string;
}): Promise<Business> {
  return withReauth(async () =>
    unwrap<Business>(await backend.POST('/api/v1/admin/businesses', { body: input })),
  );
}

export type OwnerCreated = {
  id: string;
  phone: string;
  fullName: string | null;
  temporaryPassword?: string;
};

export function registerOwner(input: {
  fullName: string;
  phone: string;
  email: string;
  password?: string;
}): Promise<OwnerCreated> {
  return withReauth(async () =>
    unwrap<OwnerCreated>(await backend.POST('/api/v1/admin/owners', { body: input })),
  );
}

export function updateOwner(
  ownerId: string,
  input: { fullName?: string; phone?: string; email?: string; password?: string },
): Promise<{ id: string }> {
  return withReauth(async () =>
    unwrap<{ id: string }>(
      await backend.PATCH('/api/v1/admin/owners/{ownerId}', {
        params: { path: { ownerId } },
        body: input,
      }),
    ),
  );
}

export function deleteOwner(ownerId: string): Promise<void> {
  return withReauth(async () =>
    unwrap<void>(
      await backend.DELETE('/api/v1/admin/owners/{ownerId}', {
        params: { path: { ownerId } },
      }),
    ),
  );
}

/** Generates a new password for an owner; it is returned once. */
export function resetOwnerPassword(ownerId: string): Promise<{ temporaryPassword: string }> {
  return withReauth(async () =>
    unwrap<{ temporaryPassword: string }>(
      await backend.POST('/api/v1/admin/owners/{ownerId}/reset-password', {
        params: { path: { ownerId } },
      }),
    ),
  );
}

/** Registers a customer with the phone number alone; customers have no password. */
export function registerCustomer(input: {
  phone: string;
  fullName?: string;
  email?: string;
}): Promise<OwnerCreated> {
  return withReauth(async () =>
    unwrap<OwnerCreated>(await backend.POST('/api/v1/admin/customers', { body: input })),
  );
}

export function updateCustomer(
  customerId: string,
  input: {
    fullName?: string;
    phone?: string;
    email?: string;
    password?: string;
    status?: 'ACTIVE' | 'SUSPENDED';
  },
): Promise<{ id: string }> {
  return withReauth(async () =>
    unwrap<{ id: string }>(
      await backend.PATCH('/api/v1/admin/customers/{customerId}', {
        params: { path: { customerId } },
        body: input,
      }),
    ),
  );
}

export function resetCustomerPassword(
  customerId: string,
): Promise<{ temporaryPassword: string }> {
  return withReauth(async () =>
    unwrap<{ temporaryPassword: string }>(
      await backend.POST('/api/v1/admin/customers/{customerId}/reset-password', {
        params: { path: { customerId } },
      }),
    ),
  );
}

export function deleteCustomer(customerId: string): Promise<void> {
  return withReauth(async () =>
    unwrap<void>(
      await backend.DELETE('/api/v1/admin/customers/{customerId}', {
        params: { path: { customerId } },
      }),
    ),
  );
}

export function updateBusiness(
  businessId: string,
  input: {
    name?: string;
    customerIdPrefix?: string;
    logoUrl?: string;
    category?: string;
    description?: string;
    address?: string;
    city?: string;
  },
): Promise<Business> {
  return withReauth(async () =>
    unwrap<Business>(
      await backend.PATCH('/api/v1/admin/businesses/{businessId}', {
        params: { path: { businessId } },
        body: input,
      }),
    ),
  );
}

export function deleteBusiness(businessId: string): Promise<void> {
  return withReauth(async () =>
    unwrap<void>(
      await backend.DELETE('/api/v1/admin/businesses/{businessId}', {
        params: { path: { businessId } },
      }),
    ),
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
  role?: AdminCustomer['role'];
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

// --- EBirr automatic payment monitoring ------------------------------------

export type EbirrEvidenceStatus =
  | 'NOT_PROVIDED'
  | 'PENDING'
  | 'PROCESSING'
  | 'MATCHED'
  | 'MISMATCHED'
  | 'MANUAL_REVIEW'
  | 'OCR_FAILED';

export type EbirrPaymentSummary = {
  autoVerified: number;
  autoRewarded: number;
  pendingReview: number;
  unmatchedCustomers: number;
  duplicates: number;
  failed: number;
  noReward: number;
  rewardFailed: number;
  evidenceMatched: number;
  evidenceMismatched: number;
  totalRevenueEtb: string;
  totalCoinsDistributed: number;
};

export type EbirrPaymentRow = {
  id: string;
  businessId: string;
  businessName: string;
  transactionRef: string | null;
  amountEtb: string;
  transactionAt: string;
  createdAt: string;
  status: string;
  verificationStatus: string;
  matchStatus: string;
  rewardStatus: string;
  rewardReason: string | null;
  evidenceStatus: EbirrEvidenceStatus;
  evidenceCount: number;
  failureReason: string | null;
  coinsAwarded: number;
  customerName: string | null;
  customerPhone: string | null;
  workflowStage: string | null;
  fsNo?: string | null;
  fsOrderId?: string | null;
  autoVerified: boolean;
  autoRewarded: boolean;
  verificationReason: string | null;
};

export type PaymentMonitoringProvider = 'ebirr' | 'telebirr';

export function getEbirrSummary(
  providerId: PaymentMonitoringProvider = 'ebirr',
): Promise<EbirrPaymentSummary> {
  return withReauth(async () => {
    const token = getAccessToken();
    const response = await fetch(`${API_URL}/api/v1/admin/${providerId}-payments/summary`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) throw await errorFromResponse(response);
    return (await response.json()) as EbirrPaymentSummary;
  });
}

export type EbirrEvidenceDetail = {
  id: string;
  paymentId: string;
  businessId: string;
  evidenceRole?: 'CUSTOMER_PAYER_EVIDENCE' | 'OWNER_RECEIVER_EVIDENCE' | null;
  evidenceMatchStatus: EbirrEvidenceStatus;
  imageUrl: string;
  imageMimeType: string;
  imageSize: number;
  imageHash: string;
  ocrExtractedData: Record<string, unknown> | null;
  ocrConfidence: number | null;
  mismatchReasons: string[];
  missingFields: string[];
  comparisonResults: Array<{
    field: string;
    expected: string | null;
    actual: string | null;
    matched: boolean | null;
    reason: string | null;
  }>;
  createdAt: string;
  updatedAt: string;
};

export type EbirrPaymentDetail = {
  payment: {
    id: string;
    businessId: string;
    businessName: string;
    transactionRef: string | null;
    amountEtb: string;
    transactionAt: string;
    receivedAt: string;
    createdAt: string;
    status: string;
    verificationStatus: string;
    matchStatus: string;
    rewardStatus: string;
    rewardReason: string | null;
    evidenceStatus: EbirrEvidenceStatus;
    coinsAwarded: number;
    failureReason: string | null;
    fsOrderId?: string | null;
    fsNo?: string | null;
    workflowStage?: string | null;
    ownerEvidenceTrusted?: boolean | null;
    customerEvidenceMatched?: boolean | null;
    ownerSms: {
      senderId: string;
      customerPhone: string | null;
      customerName: string | null;
      receiverName: string | null;
      receiverAccountMasked: string | null;
      classification: string | null;
      parserTemplate: string | null;
      parserConfidence: number | null;
      source: string;
    };
  };
  evidence: EbirrEvidenceDetail[];
  auditHistory: Array<{
    id: string;
    actorId: string | null;
    action: string;
    entity: string;
    entityId: string | null;
    metadata: Record<string, unknown>;
    createdAt: string;
  }>;
};

export function getEbirrPaymentDetail(
  paymentId: string,
  providerId: PaymentMonitoringProvider = 'ebirr',
): Promise<EbirrPaymentDetail> {
  return withReauth(async () => {
    const token = getAccessToken();
    const response = await fetch(
      `${API_URL}/api/v1/admin/${providerId}-payments/${paymentId}`,
      {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      },
    );
    if (!response.ok) throw await errorFromResponse(response);
    return (await response.json()) as EbirrPaymentDetail;
  });
}

export function uploadAdminPaymentEvidence(
  businessId: string,
  paymentId: string,
  file: File,
): Promise<{ evidence: { id: string; evidenceMatchStatus: string }; duplicate: boolean }> {
  return withReauth(async () => {
    const token = getAccessToken();
    const form = new FormData();
    form.append('file', file);
    const response = await fetch(
      `${API_URL}/api/v1/businesses/${businessId}/payments/${paymentId}/evidence`,
      {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: form,
      },
    );
    if (!response.ok) throw await errorFromResponse(response);
    return (await response.json()) as {
      evidence: { id: string; evidenceMatchStatus: string };
      duplicate: boolean;
    };
  });
}

export function processAdminPaymentEvidence(
  businessId: string,
  paymentId: string,
  evidenceId: string,
): Promise<{ id: string; evidenceMatchStatus: string }> {
  return withReauth(async () => {
    const token = getAccessToken();
    const response = await fetch(
      `${API_URL}/api/v1/businesses/${businessId}/payments/${paymentId}/evidence/process`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ evidenceId }),
      },
    );
    if (!response.ok) throw await errorFromResponse(response);
    return (await response.json()) as { id: string; evidenceMatchStatus: string };
  });
}

export function getAdminEvidenceBlob(imageUrl: string): Promise<Blob> {
  return withReauth(async () => {
    const token = getAccessToken();
    const response = await fetch(
      imageUrl.startsWith('http') ? imageUrl : `${API_URL}${imageUrl}`,
      { headers: token ? { Authorization: `Bearer ${token}` } : {} },
    );
    if (!response.ok) throw await errorFromResponse(response);
    return response.blob();
  });
}

export function listEbirrPayments(query: {
  tab?: string;
  status?: string;
  evidenceStatus?: string;
  search?: string;
  cursor?: string;
  limit?: number;
  providerId?: PaymentMonitoringProvider;
} = {}): Promise<Page<EbirrPaymentRow>> {
  return withReauth(async () => {
    const providerId = query.providerId ?? 'ebirr';
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (key === 'providerId') continue;
      if (value !== undefined && value !== '') params.set(key, String(value));
    }
    const qs = params.toString();
    const token = getAccessToken();
    const response = await fetch(
      `${API_URL}/api/v1/admin/${providerId}-payments${qs ? `?${qs}` : ''}`,
      { headers: token ? { Authorization: `Bearer ${token}` } : {} },
    );
    if (!response.ok) throw await errorFromResponse(response);
    return (await response.json()) as Page<EbirrPaymentRow>;
  });
}

// --- FS No (hotel Order ID) registry ---------------------------------------

export type AdminFsOrderRow = {
  id: string;
  businessId: string;
  businessName: string;
  fsNo: string;
  customerId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  guestName: string | null;
  orderInfo: string | null;
  orderStatus: string;
  active: boolean;
  eligible: boolean;
  externalSource: string;
  externalReference: string | null;
  linkedPayment: {
    id: string;
    status: string;
    verificationStatus: string;
    rewardStatus: string;
    transactionRef: string | null;
    amountEtb: string;
    customerId: string | null;
    customerName: string | null;
    customerPhone: string | null;
    coinsAwarded: number;
    createdAt: string;
  } | null;
  createdAt: string;
  updatedAt: string;
};

export type AdminFsOrderDetail = AdminFsOrderRow & {
  audit: Array<{
    id: string;
    action: string;
    entity: string;
    entityId: string | null;
    metadata: Record<string, unknown> | null;
    createdAt: string;
  }>;
};

export function listAdminFsOrders(query: {
  businessId?: string;
  search?: string;
  active?: boolean;
  status?: string;
  limit?: number;
} = {}): Promise<{ data: AdminFsOrderRow[] }> {
  return withReauth(async () => {
    const token = getAccessToken();
    const params = new URLSearchParams();
    if (query.businessId) params.set('businessId', query.businessId);
    if (query.search) params.set('search', query.search);
    if (query.active !== undefined) params.set('active', String(query.active));
    if (query.status) params.set('status', query.status);
    if (query.limit) params.set('limit', String(query.limit));
    const qs = params.toString();
    const response = await fetch(`${API_URL}/api/v1/admin/fs-orders${qs ? `?${qs}` : ''}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) throw await errorFromResponse(response);
    return (await response.json()) as { data: AdminFsOrderRow[] };
  });
}

export function getAdminFsOrderDetail(orderId: string): Promise<AdminFsOrderDetail> {
  return withReauth(async () => {
    const token = getAccessToken();
    const response = await fetch(`${API_URL}/api/v1/admin/fs-orders/${orderId}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) throw await errorFromResponse(response);
    return (await response.json()) as AdminFsOrderDetail;
  });
}

export function createAdminFsOrder(input: {
  businessId: string;
  fsNo: string;
  guestName?: string;
  customerId?: string;
  orderInfo?: string;
  orderStatus?: string;
  active?: boolean;
  externalSource?: string;
  externalReference?: string;
}): Promise<AdminFsOrderRow> {
  return withReauth(async () => {
    const token = getAccessToken();
    const response = await fetch(`${API_URL}/api/v1/admin/fs-orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(input),
    });
    if (!response.ok) throw await errorFromResponse(response);
    return (await response.json()) as AdminFsOrderRow;
  });
}

export function importAdminFsOrders(input: {
  businessId: string;
  orders: Array<{
    fsNo: string;
    guestName?: string;
    orderInfo?: string;
    orderStatus?: string;
    active?: boolean;
    externalSource?: string;
    externalReference?: string;
  }>;
}): Promise<{ created: number; updated: number; total: number }> {
  return withReauth(async () => {
    const token = getAccessToken();
    const response = await fetch(`${API_URL}/api/v1/admin/fs-orders/import`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(input),
    });
    if (!response.ok) throw await errorFromResponse(response);
    return (await response.json()) as { created: number; updated: number; total: number };
  });
}

export function updateAdminFsOrder(
  orderId: string,
  input: { active?: boolean; orderStatus?: string; guestName?: string; orderInfo?: string },
): Promise<AdminFsOrderRow> {
  return withReauth(async () => {
    const token = getAccessToken();
    const response = await fetch(`${API_URL}/api/v1/admin/fs-orders/${orderId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(input),
    });
    if (!response.ok) throw await errorFromResponse(response);
    return (await response.json()) as AdminFsOrderRow;
  });
}
