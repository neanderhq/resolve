import { wakeDeferredSla } from './sla.ts';

if (process.env.DATABASE_URL) wakeDeferredSla();
