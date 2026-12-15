import { Children, type ReactNode } from 'react'
import type { ComponentProps } from 'react'
import { Search } from 'lucide-react'
type Control = ComponentProps<'button'>
function labels(children: ReactNode) {
  return Children.map(children, (child) =>
    typeof child === 'string' ? (
      <span className="truncate">{child}</span>
    ) : (
      child
    ),
  )
}
const base =
  'inline-flex items-center whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:bg-disabled disabled:text-on-disabled [&_.lucide]:size-5'
const variants = {
  primary:
    'bg-primary text-on-primary enabled:hover:bg-primary-hover enabled:active:bg-primary-active focus-visible:outline-on-primary focus-visible:-outline-offset-4',
  ghost:
    'text-on-surface-variant enabled:hover:bg-hover enabled:active:bg-active',
}
type Action = Control & { variant?: keyof typeof variants }
export function Button({
  variant = 'primary',
  className = '',
  children,
  ...props
}: Action) {
  return (
    <button
      className={`${base} ${variants[variant]} min-h-11 max-w-full shrink-0 justify-center gap-2 rounded-full px-5 font-medium ${className}`}
      {...props}
    >
      <span className="flex min-w-0 items-center gap-2 overflow-hidden">
        {labels(children)}
      </span>
    </button>
  )
}
export function IconButton({
  variant = 'ghost',
  size = 'regular',
  className = '',
  title,
  ...props
}: Action & { title: string; size?: 'small' | 'regular' }) {
  return (
    <button
      title={title}
      aria-label={title}
      className={`${base} ${variants[variant]} ${size === 'small' ? 'size-10 desktop:size-8' : 'size-11'} shrink-0 justify-center rounded-full ${className}`}
      {...props}
    />
  )
}
export function ListItem({ className = '', children, ...props }: Control) {
  return (
    <button
      className={`${base} w-full min-w-0 gap-3 rounded-lg px-3 py-2.5 text-left enabled:hover:bg-hover enabled:active:bg-active aria-current:bg-selected aria-current:text-on-primary-container aria-current:enabled:hover:bg-selected ${className}`}
      {...props}
    >
      {labels(children)}
    </button>
  )
}
export function NavigationItem({
  label,
  children,
  ...props
}: Control & { label: string }) {
  return (
    <button
      className="group flex w-full flex-col items-center gap-1 rounded-xl text-xs whitespace-nowrap text-muted aria-current:font-semibold aria-current:text-accent disabled:text-on-disabled"
      {...props}
    >
      <span className="relative grid h-9 w-13 place-items-center rounded-full group-hover:bg-hover group-active:bg-active group-aria-current:bg-selected">
        {children}
      </span>
      {label}
    </button>
  )
}
export function Input({
  search = false,
  children,
  ...props
}: ComponentProps<'input'> & { search?: boolean }) {
  return (
    <div className="flex min-h-11 shrink-0 items-center gap-2 rounded-full bg-surface-variant px-4 text-on-surface-variant hover:ring-1 hover:ring-outline focus-within:ring-2 focus-within:ring-accent has-disabled:bg-disabled">
      {search && <Search size={18} />}
      <input
        aria-label={props.placeholder}
        className="w-full min-w-0 text-base text-on-surface outline-none desktop:text-sm"
        {...props}
      />
      {children}
    </div>
  )
}
export function Header({ children }: ComponentProps<'header'>) {
  return (
    <header className="flex min-h-16 shrink-0 items-center gap-2 bg-surface px-2 text-[17px] font-semibold desktop:min-h-[72px] desktop:px-5">
      {children}
    </header>
  )
}

export function SettingRow({
  title,
  desc,
  checked,
  toggle,
}: {
  title: string
  desc: string
  checked: boolean
  toggle: () => void
}) {
  return (
    <label className="flex items-center justify-between gap-3 p-5 hover:bg-hover active:bg-active">
      <span>
        {title}
        <span className="mt-1 block text-sm text-muted">{desc}</span>
      </span>
      <input
        aria-label={title}
        type="checkbox"
        role="switch"
        className="h-6 w-11 shrink-0 appearance-none rounded-full bg-outline p-1 checked:bg-primary before:block before:size-4 before:rounded-full before:bg-on-primary before:transition-transform checked:before:translate-x-5 focus-visible:outline-offset-2"
        checked={checked}
        onChange={toggle}
      />
    </label>
  )
}
