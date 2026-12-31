'use client';
import { createContext, use, type ReactNode } from 'react';

type Company = { name: string; logo: string } | null;
const CompanyContext = createContext<Company>(null);
/** Lets the signed-out pages show whose help desk this is, once the company has a logo. */
export function CompanyProvider({ company, children }: { company: Company; children: ReactNode }) { return <CompanyContext value={company}>{children}</CompanyContext>; }
export const useCompany = () => use(CompanyContext);
