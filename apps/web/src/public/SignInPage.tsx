import { Link, useNavigate } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { BrandMark, Button, ErrorAlert, TextField } from '../components/ui/index.js';
import { useStudio } from '../studio/StudioContext.js';
import { ThemeToggle } from '../theme/ThemeContext.js';
import {
  AuthSamplePreviewCard,
  InlineAuthPasswordField,
  type LegalDocTopic,
  NodeOfflineInlineBanner,
  PublicInfoModal,
  usePublicFormIds
} from './PublicShared.js';

/**
 * 02 · Public Experience / Sign in (Figma node 10:165).
 * Split-screen forest brand panel + session authentication form with password toggle
 * and honest local password-recovery instructions.
 */
export function SignInPage() {
  const { loginUser, authError, authLoading, setupStatus, healthError, refreshHealth } =
    useStudio();
  const navigate = useNavigate();
  const ids = usePublicFormIds('signin');

  const [email, setEmail] = useState('operator@local.dev');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [modalTopic, setModalTopic] = useState<LegalDocTopic>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      await loginUser(email.trim(), password);
      setPassword('');
      void navigate({ to: '/overview' });
    } catch {
      // Error surfaced via StudioContext authError
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="cip-auth-split">
      <aside className="cip-auth-left">
        <div>
          <BrandMark size={37} variant="inverted" />
          <div className="cip-auth-brand-title">
            CAMERA
            <br />
            INTELLIGENCE
          </div>
          <h2 className="cip-auth-statement">
            A clear view of your
            <br />
            visual evidence.
          </h2>
          <p className="cip-auth-detail">
            Sign in to your workspace and continue where your team left off.
          </p>
          <AuthSamplePreviewCard />
        </div>

        <p className="cip-auth-footer-note">
          Your source media remains yours. Your evidence stays connected.
        </p>
      </aside>

      <main className="cip-auth-right">
        <div className="cip-auth-form-wrap">
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              marginBottom: 24
            }}
          >
            <Link to="/landing" className="cip-text-link small">
              ← Back to platform overview
            </Link>
            <ThemeToggle />
          </div>

          <h1 className="cip-auth-heading">Welcome back</h1>
          <p className="cip-auth-subtitle">Sign in to continue to your workspace.</p>

          <NodeOfflineInlineBanner healthError={healthError} onRetry={() => void refreshHealth()} />

          {setupStatus?.needs_setup && (
            <div style={{ marginTop: 12 }}>
              <ErrorAlert
                title="First-run setup needed"
                message="No local user accounts exist yet on this node."
              />
            </div>
          )}

          <form
            className="cip-auth-form"
            onSubmit={(e) => void handleSubmit(e)}
            data-testid="login-form"
          >
            <TextField
              id={ids.emailId}
              name="email"
              label="Work email"
              type="email"
              placeholder="name@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="username"
              required
            />

            <div>
              <InlineAuthPasswordField
                id={ids.passwordId}
                name="password"
                label="Password"
                placeholder="••••••••••••"
                value={password}
                onChange={setPassword}
                autoComplete="current-password"
                required
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                <button
                  type="button"
                  className="cip-text-link"
                  onClick={() => setModalTopic('recovery')}
                >
                  Forgot password?
                </button>
              </div>
            </div>

            {authError && <ErrorAlert message={authError} />}

            <Button
              type="submit"
              variant="primary"
              className="cip-btn-auth-submit"
              disabled={submitting || authLoading}
            >
              {submitting ? 'Signing in...' : 'Sign in to workspace'}
            </Button>
          </form>

          <div className="cip-auth-alt-row">
            <span className="muted">New to Camera Intelligence?</span>
            <Link to="/create-workspace" className="cip-text-link-bold">
              {setupStatus?.needs_setup ? 'Create owner workspace' : 'Create workspace'}
            </Link>
          </div>

          <div className="cip-hairline" style={{ margin: '28px 0 20px 0' }} />

          <div className="cip-eyebrow">SECURE WORKSPACE ACCESS</div>
          <p className="small muted" style={{ marginTop: 8 }}>
            Session-based authentication · Role-aware access · Local-first operation
          </p>

          <footer className="cip-legal-links" style={{ marginTop: 40 }}>
            <Link to="/legal/$topic" params={{ topic: 'terms' }} className="cip-text-link">
              Terms
            </Link>
            <span aria-hidden="true">·</span>
            <Link to="/legal/$topic" params={{ topic: 'privacy' }} className="cip-text-link">
              Privacy
            </Link>
            <span aria-hidden="true">·</span>
            <Link to="/docs" className="cip-text-link">
              Help &amp; Docs
            </Link>
          </footer>
        </div>
      </main>

      <PublicInfoModal topic={modalTopic} onClose={() => setModalTopic(null)} />
    </div>
  );
}
