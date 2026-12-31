import { LogoLoader } from '@/components/house/loader';
import { ProductIcon } from '@/components/house/shell';

/** The product's logo with its heartbeat, for a page or a drawer that is still coming. */
export const ProductLoader = ({ label, size }: { label: string; size?: 'small' }) =>
  <LogoLoader label={label} size={size} mark={<span className={`grid size-full place-items-center bg-[var(--product-mark)] text-white ${size ? '[&>svg]:size-4.5' : '[&>svg]:size-6'}`}><ProductIcon /></span>} />;
