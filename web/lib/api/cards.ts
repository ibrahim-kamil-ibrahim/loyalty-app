import { API_URL, errorFromResponse, getAccessToken, withReauth } from './client';

export type CardDesignTemplate = 'navy-gold' | 'emerald-gold' | 'obsidian-gold';
export type PhysicalCardStatus = 'GENERATED' | 'ACTIVE' | 'DISABLED';

export type PhysicalCard = {
  id: string;
  businessId: string;
  businessName: string;
  cardCode: string;
  qrToken: string;
  designTemplate: CardDesignTemplate;
  status: PhysicalCardStatus;
  customerId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  walletBalance: number | null;
  assignedAt: string | null;
  createdAt: string;
};

export type AssignCardResult = {
  card: PhysicalCard;
  coinsLoaded: number;
  walletBalance: number;
  smsStatus: string;
};

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  return withReauth(async () => {
    const token = getAccessToken();
    const res = await fetch(`${API_URL}/api/v1${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init?.headers ?? {}),
      },
    });
    if (!res.ok) {
      throw await errorFromResponse(res);
    }
    return (await res.json()) as T;
  });
}

export function listAdminCards(businessId: string): Promise<PhysicalCard[]> {
  return apiJson<PhysicalCard[]>(`/admin/businesses/${businessId}/cards`);
}

export function generateAdminCards(
  businessId: string,
  input: { count: number; designTemplate: CardDesignTemplate },
): Promise<PhysicalCard[]> {
  return apiJson<PhysicalCard[]>(`/admin/businesses/${businessId}/cards/generate`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function listOwnerCards(businessId: string): Promise<PhysicalCard[]> {
  return apiJson<PhysicalCard[]>(`/businesses/${businessId}/cards`);
}

export function assignOwnerCard(
  businessId: string,
  input: { cardCode: string; fullName: string; phone: string; amountEtb: string },
): Promise<AssignCardResult> {
  return apiJson<AssignCardResult>(`/businesses/${businessId}/cards/assign`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateCardStatus(
  businessId: string,
  cardId: string,
  status: 'ACTIVE' | 'DISABLED',
): Promise<PhysicalCard> {
  return apiJson<PhysicalCard>(`/businesses/${businessId}/cards/${cardId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}
