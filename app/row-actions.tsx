'use client';
import { DropdownMenu } from 'radix-ui';
import { RowMenu, menuRow } from '@/components/ui/row-menu';
import { ActionForm } from './forms';

/** The menu of one row. Every choice sends its own small form. */
export function RowActions({ id, label, actions }: { id: string; label: string; actions: { label: string; operation: string; fields: Record<string, string | number> }[] }) {
  const key = (index: number) => `${id}-action-${index}`;
  return <div className="flex flex-col items-end">
    <RowMenu label={label}>{actions.map((action, index) => <DropdownMenu.Item key={action.label} className={menuRow} onSelect={() => document.getElementById(key(index))?.click()}>{action.label}</DropdownMenu.Item>)}</RowMenu>
    {actions.map((action, index) => <ActionForm key={action.label} operation={action.operation} className="gap-0" stay>
      {Object.entries(action.fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}<button id={key(index)} hidden /></ActionForm>)}
  </div>;
}
