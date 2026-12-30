import { API_URL, backend, errorFromResponse, getAccessToken, unwrap, withReauth } from './client';
import type { Business, Page, Report, Subscription } from './types';

/**
 * Business-owner endpoints. Every call is scoped to one business id, and the
 * backend re-checks ownership (TenantGuard + TenancyService) on each request.
 */

export type CoinRule = {
  id: string;
  businessId: string;
  etbPerCoin: string;
  bonusMultiplier: string;
  coinExpiryDays: number;
  dailyLimitPerCustomer: number;
  /** Optional earn limits & redeem threshold; null = no limit / no threshold. */
  minPurchaseEtb: string | null;
  maxCoinsPerTransaction: number | null;
  maxWalletBalance: number | null;
  redeemActivationCoins: number | null;
  joinBonusCoins: number;
  active: boolean;
  createdAt: string;
};

export type Service = {
  id: string;
  businessId: string;
  name: string;
  description: string | null;
  priceCoins: number;
  stock: number | null;
  imageUrl: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  createdAt: string;
};

export type StaffMember = {
  id: string;
  businessId: string;
  status: 'ACTIVE' | 'SUSPENDED';
  createdAt: string;
  user: {
    id: string;
    phone: string;
    email: string | null;
    language: 'EN' | 'AM' | 'OM' | 'SO';
    status: 'ACTIVE' | 'SUSPENDED';
  };
};

export type CustomerWalletState = {
  balance: number;
  activated: boolean;
  threshold: number | null;
  coinsToActivate: number | null;
};

export type CustomerWallet = {
  customer: {
    id: string;
    phone: string;
    fullName: string | null;
    displayName: string;
    email: string | null;
    language: 'EN' | 'AM' | 'OM' | 'SO';
    claimed: boolean;
    smsOptOut: boolean;
  };
  customerCode: string | null;
  balance: number;
  joinedAt: string;
  wallet: CustomerWalletState;
};

export type CustomerSortOption =
  | 'newest'
  | 'oldest'
  | 'highest_balance'
  | 'lowest_balance'
  | 'name_asc';

export type CustomerFrequencyOption = 'WEEKLY' | 'MONTHLY' | 'INACTIVE';

export type CustomerListFilters = {
  search?: string;
  status?: 'ACTIVE' | 'LOCKED';
  claimed?: 'CLAIMED' | 'UNCLAIMED';
  language?: 'EN' | 'AM' | 'OM' | 'SO';
  smsOptOut?: 'ENABLED' | 'OPTED_OUT';
  minBalance?: number;
  maxBalance?: number;
  from?: string;
  to?: string;
  sort?: CustomerSortOption;
  frequency?: CustomerFrequencyOption;
  cursor?: string;
  limit?: number;
};

export type CustomerAnalytics = {
  totalCustomers: number;
  activeWallets: number;
  lockedWallets: number;
  claimedCustomers: number;
  unclaimedCustomers: number;
  smsEnabledCount: number;
  smsOptOutCount: number;
  totalCoins: number;
  avgBalance: number;
  newLast7Days: number;
  newLast30Days: number;
  languages: { EN: number; OM: number; AM: number; SO: number };
  topCustomers: Array<{
    id: string;
    displayName: string;
    phone: string;
    customerCode: string | null;
    balance: number;
    activated: boolean;
  }>;
};

export type LedgerRow = {
  id: string;
  type: 'EARN' | 'REDEEM' | 'ADJUST' | 'EXPIRE';
  coins: number;
  amountEtb: string | null;
  customer: { id: string; phone: string };
  staff: { id: string; phone: string } | null;
  referenceId: string | null;
  createdAt: string;
};

export type Campaign = {
  id: string;
  businessId: string;
  type: 'MULTIPLIER' | 'BONUS_COINS';
  multiplier: string;
  startsAt: string;
  endsAt: string;
  status: 'DRAFT' | 'ACTIVE' | 'ENDED';
  createdAt: string;
};

export type LedgerFilters = {
  from?: string;
  to?: string;
  type?: LedgerRow['type'];
  staffId?: string;
  customerId?: string;
};

// --- business profile -------------------------------------------------------

export function getBusiness(businessId: string): Promise<Business> {
  return withReauth(async () =>
    unwrap<Business>(
      await backend.GET('/api/v1/businesses/{businessId}', {
        params: { path: { businessId } },
      }),
    ),
  );
}

export function updateBusiness(
  businessId: string,
  input: {
    name?: string;
    logoUrl?: string;
    category?: string;
    description?: string;
    address?: string;
    city?: string;
  },
): Promise<Business> {
  return withReauth(async () =>
    unwrap<Business>(
      await backend.PATCH('/api/v1/businesses/{businessId}', {
        params: { path: { businessId } },
        body: input,
      }),
    ),
  );
}

// --- coin rules -------------------------------------------------------------

export function listCoinRules(businessId: string): Promise<CoinRule[]> {
  return withReauth(async () =>
    unwrap<CoinRule[]>(
      await backend.GET('/api/v1/businesses/{businessId}/coin-rules', {
        params: { path: { businessId } },
      }),
    ),
  );
}

/** Optional earn limits & threshold shared by create/update; omit (or null) = none. */
export type CoinRuleLimitsInput = {
  minPurchaseEtb?: string | null;
  maxCoinsPerTransaction?: number | null;
  maxWalletBalance?: number | null;
  redeemActivationCoins?: number | null;
  joinBonusCoins?: number;
};

export function createCoinRule(
  businessId: string,
  input: {
    etbPerCoin: string;
    bonusMultiplier?: string;
    coinExpiryDays?: number;
    dailyLimitPerCustomer?: number;
    active?: boolean;
  } & CoinRuleLimitsInput,
): Promise<CoinRule> {
  return withReauth(async () =>
    unwrap<CoinRule>(
      await backend.POST('/api/v1/businesses/{businessId}/coin-rules', {
        params: { path: { businessId } },
        body: { ...input, active: input.active ?? true },
      }),
    ),
  );
}

export function updateCoinRule(
  businessId: string,
  ruleId: string,
  input: {
    etbPerCoin?: string;
    bonusMultiplier?: string;
    coinExpiryDays?: number;
    dailyLimitPerCustomer?: number;
    active?: boolean;
  } & CoinRuleLimitsInput,
): Promise<CoinRule> {
  return withReauth(async () =>
    unwrap<CoinRule>(
      await backend.PATCH('/api/v1/businesses/{businessId}/coin-rules/{ruleId}', {
        params: { path: { businessId, ruleId } },
        body: input,
      }),
    ),
  );
}

export async function deleteCoinRule(businessId: string, ruleId: string): Promise<void> {
  await withReauth(async () => {
    const { response } = await backend.DELETE(
      '/api/v1/businesses/{businessId}/coin-rules/{ruleId}',
      { params: { path: { businessId, ruleId } } },
    );
    if (!response.ok) throw await errorFromResponse(response);
  });
}

// --- services ---------------------------------------------------------------

export function listServices(
  businessId: string,
  query: { status?: Service['status']; search?: string; cursor?: string; limit?: number } = {},
): Promise<Page<Service>> {
  return withReauth(async () =>
    unwrap<Page<Service>>(
      await backend.GET('/api/v1/businesses/{businessId}/services', {
        params: { path: { businessId }, query },
      }),
    ),
  );
}

export function createService(
  businessId: string,
  input: {
    name: string;
    description?: string;
    priceCoins: number;
    stock?: number | null;
    status?: Service['status'];
  },
): Promise<Service> {
  const { stock, status, ...rest } = input;
  return withReauth(async () =>
    unwrap<Service>(
      await backend.POST('/api/v1/businesses/{businessId}/services', {
        params: { path: { businessId } },
        body: {
          ...rest,
          // null means unlimited; the field is omitted (the DB default) when so.
          ...(stock === null || stock === undefined ? {} : { stock }),
          status: status ?? 'ACTIVE',
        },
      }),
    ),
  );
}

export function updateService(
  businessId: string,
  serviceId: string,
  input: {
    name?: string;
    description?: string;
    priceCoins?: number;
    stock?: number | null;
    status?: Service['status'];
  },
): Promise<Service> {
  return withReauth(async () =>
    unwrap<Service>(
      await backend.PATCH('/api/v1/businesses/{businessId}/services/{serviceId}', {
        params: { path: { businessId, serviceId } },
        body: input,
      }),
    ),
  );
}

export async function deleteService(businessId: string, serviceId: string): Promise<void> {
  await withReauth(async () => {
    const { response } = await backend.DELETE(
      '/api/v1/businesses/{businessId}/services/{serviceId}',
      { params: { path: { businessId, serviceId } } },
    );
    if (!response.ok) throw await errorFromResponse(response);
  });
}

/** Multipart upload (the generated client only types JSON bodies). */
export async function uploadServiceImage(
  businessId: string,
  serviceId: string,
  file: File,
): Promise<Service> {
  return withReauth(async () => {
    const form = new FormData();
    form.append('file', file);

    const token = getAccessToken();
    const response = await fetch(
      `${API_URL}/api/v1/businesses/${businessId}/services/${serviceId}/image`,
      {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: form,
      },
    );
    if (!response.ok) throw await errorFromResponse(response);
    return (await response.json()) as Service;
  });
}

// --- staff ------------------------------------------------------------------

export function listStaff(
  businessId: string,
  query: { cursor?: string; limit?: number } = {},
): Promise<Page<StaffMember>> {
  return withReauth(async () =>
    unwrap<Page<StaffMember>>(
      await backend.GET('/api/v1/businesses/{businessId}/staff', {
        params: { path: { businessId }, query },
      }),
    ),
  );
}

export function createStaff(
  businessId: string,
  input: { phone: string; email?: string; language?: StaffMember['user']['language'] },
): Promise<StaffMember & { temporaryPassword: string }> {
  return withReauth(async () =>
    unwrap<StaffMember & { temporaryPassword: string }>(
      await backend.POST('/api/v1/businesses/{businessId}/staff', {
        params: { path: { businessId } },
        body: { ...input, language: input.language ?? 'EN' },
      }),
    ),
  );
}

export function setStaffStatus(
  businessId: string,
  staffId: string,
  status: StaffMember['status'],
): Promise<StaffMember> {
  return withReauth(async () =>
    unwrap<StaffMember>(
      await backend.PATCH('/api/v1/businesses/{businessId}/staff/{staffId}', {
        params: { path: { businessId, staffId } },
        body: { status },
      }),
    ),
  );
}

export function resetStaffPassword(
  businessId: string,
  staffId: string,
): Promise<{ temporaryPassword: string }> {
  return withReauth(async () =>
    unwrap<{ temporaryPassword: string }>(
      await backend.POST('/api/v1/businesses/{businessId}/staff/{staffId}/reset-password', {
        params: { path: { businessId, staffId } },
      }),
    ),
  );
}

// --- customers / ledger -----------------------------------------------------

export function listBusinessCustomers(
  businessId: string,
  query: CustomerListFilters = {},
): Promise<Page<CustomerWallet>> {
  return withReauth(async () => {
    const params = new URLSearchParams();
    for (const [key, val] of Object.entries(query)) {
      if (val !== undefined && val !== '') params.set(key, String(val));
    }
    const qs = params.toString();
    const token = getAccessToken();
    const response = await fetch(
      `${API_URL}/api/v1/businesses/${businessId}/customers${qs ? `?${qs}` : ''}`,
      { headers: token ? { Authorization: `Bearer ${token}` } : {} },
    );
    if (!response.ok) throw await errorFromResponse(response);
    return (await response.json()) as Page<CustomerWallet>;
  });
}

export async function addBusinessCustomer(
  businessId: string,
  input: {
    phone: string;
    fullName?: string;
    initialCoins?: number;
    language?: 'EN' | 'AM' | 'OM' | 'SO';
  },
): Promise<CustomerWallet> {
  return withReauth(async () => {
    const token = getAccessToken();
    const response = await fetch(`${API_URL}/api/v1/businesses/${businessId}/customers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(input),
    });
    if (!response.ok) throw await errorFromResponse(response);
    return (await response.json()) as CustomerWallet;
  });
}

export function getBusinessCustomerAnalytics(businessId: string): Promise<CustomerAnalytics> {
  return withReauth(async () => {
    const token = getAccessToken();
    const response = await fetch(
      `${API_URL}/api/v1/businesses/${businessId}/customers/analytics`,
      { headers: token ? { Authorization: `Bearer ${token}` } : {} },
    );
    if (!response.ok) throw await errorFromResponse(response);
    return (await response.json()) as CustomerAnalytics;
  });
}

export function activateCustomerWallet(
  businessId: string,
  customerId: string,
  reason: string,
): Promise<CustomerWallet> {
  return withReauth(async () =>
    unwrap<CustomerWallet>(
      await backend.POST('/api/v1/businesses/{businessId}/customers/{customerId}/activate-wallet', {
        params: { path: { businessId, customerId } },
        body: { reason },
      }),
    ),
  );
}

export async function setCustomerSmsOptOut(
  businessId: string,
  customerId: string,
  optOut: boolean,
): Promise<CustomerWallet> {
  return withReauth(async () => {
    const token = getAccessToken();
    const response = await fetch(
      `${API_URL}/api/v1/businesses/${businessId}/customers/${customerId}/sms-opt-out`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ optOut }),
      },
    );
    if (!response.ok) throw await errorFromResponse(response);
    return (await response.json()) as CustomerWallet;
  });
}

export function listBusinessTransactions(
  businessId: string,
  query: LedgerFilters & { cursor?: string; limit?: number } = {},
): Promise<Page<LedgerRow>> {
  return withReauth(async () =>
    unwrap<Page<LedgerRow>>(
      await backend.GET('/api/v1/businesses/{businessId}/transactions', {
        params: { path: { businessId }, query },
      }),
    ),
  );
}

export async function exportBusinessTransactionsCsv(
  businessId: string,
  filters: LedgerFilters,
): Promise<string> {
  return withReauth(async () => {
    const { data, response } = await backend.GET(
      '/api/v1/businesses/{businessId}/transactions',
      {
        params: { path: { businessId }, query: { ...filters, format: 'csv' } },
        parseAs: 'text',
      },
    );
    if (!response.ok) throw await errorFromResponse(response);
    return (data as unknown as string) ?? '';
  });
}

// --- campaigns --------------------------------------------------------------

export function listCampaigns(
  businessId: string,
  query: { status?: Campaign['status']; cursor?: string; limit?: number } = {},
): Promise<Page<Campaign>> {
  return withReauth(async () =>
    unwrap<Page<Campaign>>(
      await backend.GET('/api/v1/businesses/{businessId}/campaigns', {
        params: { path: { businessId }, query },
      }),
    ),
  );
}

export function createCampaign(
  businessId: string,
  input: {
    type: Campaign['type'];
    multiplier: string;
    startsAt: string;
    endsAt: string;
    status?: Campaign['status'];
  },
): Promise<Campaign> {
  return withReauth(async () =>
    unwrap<Campaign>(
      await backend.POST('/api/v1/businesses/{businessId}/campaigns', {
        params: { path: { businessId } },
        body: { ...input, status: input.status ?? 'DRAFT' },
      }),
    ),
  );
}

export function updateCampaign(
  businessId: string,
  campaignId: string,
  input: {
    type?: Campaign['type'];
    multiplier?: string;
    startsAt?: string;
    endsAt?: string;
    status?: Campaign['status'];
  },
): Promise<Campaign> {
  return withReauth(async () =>
    unwrap<Campaign>(
      await backend.PATCH('/api/v1/businesses/{businessId}/campaigns/{campaignId}', {
        params: { path: { businessId, campaignId } },
        body: input,
      }),
    ),
  );
}

export async function deleteCampaign(businessId: string, campaignId: string): Promise<void> {
  await withReauth(async () => {
    const { response } = await backend.DELETE(
      '/api/v1/businesses/{businessId}/campaigns/{campaignId}',
      { params: { path: { businessId, campaignId } } },
    );
    if (!response.ok) throw await errorFromResponse(response);
  });
}

// --- reports / subscription -------------------------------------------------

export function getBusinessReport(
  businessId: string,
  query: { period?: 'daily' | 'weekly' | 'monthly'; from?: string; to?: string } = {},
): Promise<Report> {
  return withReauth(async () =>
    unwrap<Report>(
      await backend.GET('/api/v1/businesses/{businessId}/reports', {
        params: { path: { businessId }, query },
      }),
    ),
  );
}

export async function getBusinessReportCsv(
  businessId: string,
  query: { period?: 'daily' | 'weekly' | 'monthly'; from?: string; to?: string } = {},
): Promise<string> {
  return withReauth(async () => {
    const { data, response } = await backend.GET('/api/v1/businesses/{businessId}/reports', {
      params: { path: { businessId }, query: { ...query, format: 'csv' } },
      parseAs: 'text',
    });
    if (!response.ok) throw await errorFromResponse(response);
    return (data as unknown as string) ?? '';
  });
}

export function listBusinessSubscriptions(businessId: string): Promise<Subscription[]> {
  return withReauth(async () =>
    unwrap<Subscription[]>(
      await backend.GET('/api/v1/businesses/{businessId}/subscriptions', {
        params: { path: { businessId } },
      }),
    ),
  );
}

// --- owner income / expense manager ----------------------------------------

export type IncomeExpenseAccount = {
  id: string;
  scope: 'PERSONAL' | 'BUSINESS';
  name: string;
  businessId: string | null;
};

export type IncomeExpenseEntry = {
  id: string;
  accountId: string;
  type: 'INCOME' | 'EXPENSE';
  amountEtb: string;
  category: string;
  note: string | null;
  entryDate: string;
  createdAt: string;
  updatedAt: string;
};

export type IncomeExpenseEntryInput = {
  accountId: string;
  type: 'INCOME' | 'EXPENSE';
  amountEtb: string;
  category: string;
  note?: string | null;
  entryDate: string;
};

export type IncomeExpenseQuery = {
  accountId: string;
  type?: 'INCOME' | 'EXPENSE';
  category?: string;
  from?: string;
  to?: string;
  month?: string;
  search?: string;
  cursor?: string;
  limit?: number;
};

export type IncomeExpenseSummary = {
  accountId: string;
  month: string;
  incomeEtb: string;
  expenseEtb: string;
  netEtb: string;
  categories: Array<{
    type: 'INCOME' | 'EXPENSE';
    category: string;
    totalEtb: string;
    count: number;
  }>;
};

export type IncomeExpenseHistory = {
  id: string;
  entryId: string;
  action: 'CREATE' | 'UPDATE' | 'DELETE';
  snapshot: Record<string, unknown>;
  changedBy: string;
  createdAt: string;
};

function incomeExpenseQueryString(query: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

async function incomeExpenseFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  return withReauth(async () => {
    const token = getAccessToken();
    const response = await fetch(`${API_URL}/api/v1/owner/income-expense${path}`, {
      ...init,
      headers: {
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init.headers ?? {}),
      },
    });
    if (!response.ok) throw await errorFromResponse(response);
    return (await response.json()) as T;
  });
}

export function listIncomeExpenseAccounts(): Promise<IncomeExpenseAccount[]> {
  return incomeExpenseFetch<IncomeExpenseAccount[]>('/accounts');
}

export function listIncomeExpenseEntries(
  query: IncomeExpenseQuery,
): Promise<Page<IncomeExpenseEntry>> {
  return incomeExpenseFetch<Page<IncomeExpenseEntry>>(
    `/entries${incomeExpenseQueryString(query)}`,
  );
}

export function getIncomeExpenseSummary(
  accountId: string,
  month: string,
): Promise<IncomeExpenseSummary> {
  return incomeExpenseFetch<IncomeExpenseSummary>(
    `/summary${incomeExpenseQueryString({ accountId, month })}`,
  );
}

export function createIncomeExpenseEntry(
  input: IncomeExpenseEntryInput,
): Promise<IncomeExpenseEntry> {
  return incomeExpenseFetch<IncomeExpenseEntry>('/entries', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateIncomeExpenseEntry(
  entryId: string,
  input: IncomeExpenseEntryInput,
): Promise<IncomeExpenseEntry> {
  return incomeExpenseFetch<IncomeExpenseEntry>(`/entries/${entryId}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function deleteIncomeExpenseEntry(entryId: string): Promise<{ deleted: true }> {
  return incomeExpenseFetch<{ deleted: true }>(`/entries/${entryId}`, { method: 'DELETE' });
}

export function getIncomeExpenseHistory(entryId: string): Promise<IncomeExpenseHistory[]> {
  return incomeExpenseFetch<IncomeExpenseHistory[]>(`/entries/${entryId}/history`);
}

export async function exportIncomeExpenseCsv(query: IncomeExpenseQuery): Promise<string> {
  return withReauth(async () => {
    const token = getAccessToken();
    const response = await fetch(
      `${API_URL}/api/v1/owner/income-expense/entries/export.csv${incomeExpenseQueryString(query)}`,
      { headers: token ? { Authorization: `Bearer ${token}` } : {} },
    );
    if (!response.ok) throw await errorFromResponse(response);
    return response.text();
  });
}
