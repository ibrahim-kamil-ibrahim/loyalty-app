'use client';

import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useAuth } from '@/lib/auth/auth-provider';
import type { Me } from '@/lib/api/types';

type OwnedBusiness = Me['ownedBusinesses'][number];

type BusinessContextValue = {
  businesses: OwnedBusiness[];
  /** Selected business id, or '' when the owner has none. */
  businessId: string;
  selectBusiness: (id: string) => void;
};

const BusinessContext = createContext<BusinessContextValue | null>(null);

/**
 * Owner portal scoping: the businesses come from /me (the backend only returns
 * the ones this owner owns), and every API call is made for the selected id.
 * The API re-checks ownership on every request, so switching ids in the UI can
 * never expose another business's data.
 */
export function BusinessProvider({ children }: { children: ReactNode }) {
  const { me } = useAuth();
  const businesses = useMemo(() => me?.ownedBusinesses ?? [], [me]);
  const [selected, setSelected] = useState('');

  const businessId = businesses.some((business) => business.id === selected)
    ? selected
    : (businesses[0]?.id ?? '');

  const value = useMemo<BusinessContextValue>(
    () => ({ businesses, businessId, selectBusiness: setSelected }),
    [businesses, businessId],
  );

  return <BusinessContext.Provider value={value}>{children}</BusinessContext.Provider>;
}

export function useBusiness(): BusinessContextValue {
  const context = useContext(BusinessContext);
  if (!context) throw new Error('useBusiness must be used inside <BusinessProvider>');
  return context;
}
