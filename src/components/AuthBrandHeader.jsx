export default function AuthBrandHeader({ title, sub = '' }) {
  return (
    <header className="auth-header">
      <div className="auth-brand-row">
        <picture className="auth-logo">
          <source srcSet="/daily20-logo-dark.png" media="(prefers-color-scheme: dark)" />
          <img src="/daily20-logo.png" alt="Step20" width="481" height="140" />
        </picture>
        <span className="auth-brand-divider" aria-hidden="true" />
        <h1 className="auth-title">{title}</h1>
      </div>
      {sub && <p className="auth-sub">{sub}</p>}
    </header>
  )
}
