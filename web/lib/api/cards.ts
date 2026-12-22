import { API_URL, errorFromResponse, getAccessToken, withReauth } from './client';

export type CardDesignTemplate = 'navy-gold' | 'emerald-gold' | 'obsidian-gold';
export type PhysicalCardStatus = 'GENERATED' | 'ACTIVE' | 'DISABLED';

export type PhysicalCard = {
  id: string;
  businessId: string;
  businessName: string;
  businessLogoUrl: string | null;
  cardCode: string;
  qrToken: string;
  designTemplate: CardDesignTemplate;
  frontImageUrl: string | null;
  backImageUrl: string | null;
  etbPerCoin: string;
  bonusMultiplier: string;
  status: PhysicalCardStatus;
  customerId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  walletBalance: number | null;
  loadedAmountEtb: string | null;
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
  input: {
    count: number;
    designTemplate: CardDesignTemplate;
    frontImageUrl?: string | null;
    backImageUrl?: string | null;
    etbPerCoin?: string;
    bonusMultiplier?: string;
  },
): Promise<PhysicalCard[]> {
  return apiJson<PhysicalCard[]>(`/admin/businesses/${businessId}/cards/generate`, {
    method: 'POST',
    body: JSON.stringify({
      count: input.count,
      designTemplate: input.designTemplate,
      ...(input.frontImageUrl ? { frontImageUrl: input.frontImageUrl } : {}),
      ...(input.backImageUrl ? { backImageUrl: input.backImageUrl } : {}),
      ...(input.etbPerCoin ? { etbPerCoin: input.etbPerCoin } : {}),
      ...(input.bonusMultiplier ? { bonusMultiplier: input.bonusMultiplier } : {}),
    }),
  });
}

export async function uploadCardDesignImage(file: File): Promise<{ imageUrl: string }> {
  return withReauth(async () => {
    const token = getAccessToken();
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`${API_URL}/api/v1/admin/cards/upload-design`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      body: form,
    });
    if (!res.ok) {
      throw await errorFromResponse(res);
    }
    return (await res.json()) as { imageUrl: string };
  });
}

export function updateAdminCard(
  businessId: string,
  cardId: string,
  input: {
    designTemplate?: CardDesignTemplate;
    frontImageUrl?: string | null;
    backImageUrl?: string | null;
    status?: PhysicalCardStatus;
    etbPerCoin?: string;
    bonusMultiplier?: string;
  },
): Promise<PhysicalCard> {
  return apiJson<PhysicalCard>(`/admin/businesses/${businessId}/cards/${cardId}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function updateAdminBusinessLogo(
  businessId: string,
  logoUrl: string | null,
): Promise<{ logoUrl: string | null }> {
  return apiJson<{ logoUrl: string | null }>(`/admin/businesses/${businessId}/cards/logo`, {
    method: 'PATCH',
    body: JSON.stringify({ logoUrl }),
  });
}

export function deleteAdminCard(
  businessId: string,
  cardId: string,
): Promise<{ deletedCount: number }> {
  return apiJson<{ deletedCount: number }>(`/admin/businesses/${businessId}/cards/${cardId}`, {
    method: 'DELETE',
  });
}

export function deleteAllAdminCards(businessId: string): Promise<{ deletedCount: number }> {
  return apiJson<{ deletedCount: number }>(`/admin/businesses/${businessId}/cards`, {
    method: 'DELETE',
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

export type UpdateCardAmountResult = {
  card: PhysicalCard;
  /** Signed coin change applied to the customer wallet (0 when unchanged). */
  coinsDelta: number;
};

export function updateCardAmount(
  businessId: string,
  cardId: string,
  amountEtb: string,
): Promise<UpdateCardAmountResult> {
  return apiJson<UpdateCardAmountResult>(`/businesses/${businessId}/cards/${cardId}/amount`, {
    method: 'PATCH',
    body: JSON.stringify({ amountEtb }),
  });
}
