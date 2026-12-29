import { MessagesSquare } from "lucide-react"

// Nothing here belongs to one page: the product's name and icon, in the shell and on account screens.
export const productName = "Neander Customer Help Desk"
export function ProductIcon() { return <MessagesSquare aria-hidden="true" /> }

export function AuthBrand() {
  return (
    <div data-ui="auth-brand">
      <span data-ui="brand-mark" aria-hidden="true" className="rounded-full bg-[var(--product-mark)] text-white"><ProductIcon /></span>
      <span data-ui="brand-name">{productName}</span>
    </div>
  )
}
