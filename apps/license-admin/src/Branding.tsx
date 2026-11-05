import { ShieldCheck } from 'lucide-react';
import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { get } from './lib/api';

export interface Company {
  name: string;
  tagline: string;
  supportEmail: string;
  website: string;
  logo: string | null;
}
export const DEFAULT_COMPANY: Company = {
  name: 'PharmaPro',
  tagline: 'Pharmacy software & licensing',
  supportEmail: '',
  website: '',
  logo: null,
};
const Context = createContext({ company: DEFAULT_COMPANY, update: (_company: Company) => {} });
export const useCompany = () => useContext(Context);
export function CompanyProvider({ children }: { children: ReactNode }) {
  const [company, update] = useState(DEFAULT_COMPANY);
  useEffect(() => {
    let alive = true;
    void get<Company>('/vendor/v1/company')
      .then((c) => {
        if (alive) update(c);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    document.title = `${company.name} · Admin`;
  }, [company.name]);
  return <Context.Provider value={{ company, update }}>{children}</Context.Provider>;
}
export function Brand({ dark = false }: { dark?: boolean }) {
  const { company } = useCompany();
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-emerald-500 text-white shadow-sm">
        {company.logo ? (
          <img
            className="size-full object-contain bg-white"
            src={company.logo}
            alt={`${company.name} logo`}
          />
        ) : (
          <ShieldCheck className="size-6" aria-hidden />
        )}
      </span>
      <div className="min-w-0">
        <p
          className={`truncate text-lg font-semibold tracking-tight ${dark ? 'text-white' : 'text-ink'}`}
        >
          {company.name}
        </p>
        <p className={`truncate text-xs ${dark ? 'text-slate-400' : 'text-ink-subtle'}`}>
          Administration console
        </p>
      </div>
    </div>
  );
}
