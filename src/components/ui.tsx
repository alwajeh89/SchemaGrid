import { ButtonHTMLAttributes, InputHTMLAttributes, PropsWithChildren, SelectHTMLAttributes } from 'react'

export function Button({ className = '', variant = 'default', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'default'|'ghost'|'danger'|'primary' }) {
  return <button className={`btn btn-${variant} ${className}`} {...props} />
}
export function IconButton({ label, children, ...props }: PropsWithChildren<ButtonHTMLAttributes<HTMLButtonElement> & { label: string }>) { return <button className="icon-btn" aria-label={label} title={label} {...props}>{children}</button> }
export function Input({ className = '', ...props }: InputHTMLAttributes<HTMLInputElement>) { return <input className={`input ${className}`} {...props} /> }
export function Select({ className = '', ...props }: SelectHTMLAttributes<HTMLSelectElement>) { return <select className={`input ${className}`} {...props} /> }
export function Badge({ children, tone = 'neutral' }: PropsWithChildren<{ tone?: 'neutral'|'teal'|'amber'|'red'|'blue'|'provenance' }>) { return <span className={`badge badge-${tone}`}>{children}</span> }
export function EmptyState({ icon, title, body }: { icon?: React.ReactNode; title: string; body: string }) { return <div className="empty-state"><div className="empty-icon">{icon}</div><h3>{title}</h3><p>{body}</p></div> }
export function Field({ label, children }: PropsWithChildren<{ label: string }>) { return <label className="field"><span>{label}</span>{children}</label> }
