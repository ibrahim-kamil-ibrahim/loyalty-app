/**
 * Resource shapes returned by the API.
 *
 * The generated `schema.d.ts` types request bodies and the endpoints the
 * backend annotates with response DTOs. Several list endpoints return an
 * untyped envelope, so these interfaces mirror the backend response DTOs
 * exactly (see backend/src/**\/dto/*.response.ts) and are applied at the API
 * boundary in `admin.ts` / `auth.ts`.
 */

export type Page<T> = { data: T[]; nextCursor: string | null };

export type Role = 'CLIENT' | 'STAFF' | 'OWNER' | 'SUPER_ADMIN';
export type Language = 'EN' | 'AM' | 'OM' | 'SO';

export type Business = {
  id: string;
  ownerId: string;
  name: string;
  logoUrl: string | null;
  category: string | null;
  description: string | null;
  address: string | null;
  city: string | null;
  status: 'PENDING' | 'ACTIVE' | 'SUSPENDED';
  customerIdPrefix: string | null;
  createdAt: string;
};

export type AdminCustomer = {
  id: string;
  phone: string;
  email: string | null;
  fullName: string | null;
  role: 'CLIENT' | 'STAFF' | 'OWNER' | 'SUPER_ADMIN';
  language: Language;
  status: 'ACTIVE' | 'SUSPENDED';
  createdAt: string;
  wallets: number;
  totalCoins: number;
};

export type FraudFlag = {
  id: string;
  businessId: string;
  customerId: string;
  staffId: string | null;
  transactionId: string | null;
  type: 'EARN_VELOCITY' | 'HIGH_EARN_AMOUNT';
  metadata: Record<string, unknown>;
  resolvedAt: string | null;
  resolvedBy: string | null;
  resolution: string | null;
  createdAt: string;
};

export type AuditLog = {
  id: string;
  actorId: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export type Subscription = {
  id: string;
  businessId: string;
  plan: 'FREE' | 'STANDARD' | 'PREMIUM';
  startsAt: string;
  endsAt: string;
  status: 'ACTIVE' | 'EXPIRED' | 'CANCELLED';
  createdAt: string;
};

export type AdminStats = {
  businesses: { total: number; pending: number; active: number; suspended: number };
  users: { total: number; clients: number; staff: number; owners: number; superAdmins: number };
  coins: { issued: number; redeemed: number; expired: number; outstanding: number };
  redemptions: { pending: number; used: number; cancelled: number; expired: number };
  fraudFlags: { open: number; resolved: number };
};

export type ReportBucket = {
  bucket: string;
  coinsIssued: number;
  coinsRedeemed: number;
  activeCustomers: number;
};

export type TopService = {
  serviceId: string;
  name: string;
  redemptions: number;
  coins: number;
};

export type Report = {
  period: 'daily' | 'weekly' | 'monthly';
  from: string;
  to: string;
  buckets: ReportBucket[];
  totals: { coinsIssued: number; coinsRedeemed: number; activeCustomers: number; amountEtb: string };
  topServices: TopService[];
};

export type Me = {
  id: string;
  phone: string;
  email: string | null;
  role: Role;
  status: 'ACTIVE' | 'SUSPENDED';
  language: Language;
  createdAt: string;
  ownedBusinesses: { id: string; name: string; status: string }[];
  staffBusinessId: string | null;
};
