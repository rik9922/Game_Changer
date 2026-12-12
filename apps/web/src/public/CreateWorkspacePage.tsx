import { Link, useNavigate } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { BrandLockup, Button, ErrorAlert, StatusPill, TextField } from '../components/ui/index.js';
import { ApiClientError } from '../lib/api.js';
import { getStudioErrorMessage, useStudio } from '../studio/StudioContext.js';
import {
  InlineAuthPasswordField,
  type LegalDocTopic,
  NodeOfflineInlineBanner,
  PublicInfoModal,
  WorkspaceSetupNoticeBanner,
  usePublicFormIds
} from './PublicShared.js';

const PROMISES = [
  {
    index: '01',
    title: 'Your data',
    detail: 'Project-scoped access and explicit training permission.'
  },
  {
    index: '02',
    title: 'Your workflow',
    detail: 'Capture, inspect, review and export in context.'
  },
  {
    index: '03',
    title: 'Your control',
    detail: 'Local-first operation with clear governance.'
  }
];

/**
 * 03 · Public Experience / Create workspace (Figma node 10:220).
 * Connects honestly to `/api/v1/auth/bootstrap-first-owner` during uninitialized local first-run
 * or `POST /api/v1/workspaces` when signed in (DEV-02 / DEV-03).
 */
export function CreateWorkspacePage() {
  const {
    user,
    setupStatus,
    refreshSetupStatus,
    bootstrapOwner,
    createWorkspaceAction,
    healthError,
    refreshHealth
  } = useStudio();
  const navigate = useNavigate();
  const ids = usePublicFormIds('create-ws');

  const [workspaceName, setWorkspaceName] = useState('Materials Research Lab');
  const [displayName, setDisplayName] = useState('Local Owner');
  const [email, setEmail] = useState('operator@local.dev');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [alreadyBootstrapped, setAlreadyBootstrapped] = useState(false);
  const [modalTopic, setModalTopic] = useState<LegalDocTopic>(null);

  const isBootstrapMode = !user && Boolean(setupStatus?.needs_setup);
  const isAuthenticatedMode = Boolean(user);
  const isRestricted = !user && setupStatus !== null && !setupStatus.needs_setup;
  const isSetupStateUnknown = !user && setupStatus === null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    setAlreadyBootstrapped(false);
    if (!workspaceName.trim()) {
      setFormError('Workspace name is required.');
      return;
    }

    setSubmitting(true);
    try {
      if (isBootstrapMode) {
        await bootstrapOwner({
          workspace_name: workspaceName.trim(),
          display_name: displayName.trim(),
          email: email.trim(),
          password
        });
        setPassword('');
        void navigate({ to: '/setup' });
      } else if (isAuthenticatedMode) {
        await createWorkspaceAction(workspaceName.trim());
        void navigate({ to: '/setup' });
      }
    } catch (err) {
      setFormError(getStudioErrorMessage(err));
      if (
        err instanceof ApiClientError &&
        (err.status === 409 || err.code === 'ALREADY_BOOTSTRAPPED')
      ) {
        setAlreadyBootstrapped(true);
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="cip-public-page">
      <header className="cip-public-header">
        <div className="cip-public-header-inner">
          <Link to={user ? '/overview' : '/landing'} style={{ textDecoration: 'none' }}>
            <BrandLockup size={32} />
          </Link>
          <div className="small muted">
            {user ? (
              <Link to="/overview" className="cip-text-link-bold">
                Return to Studio
              </Link>
            ) : (
              <>
                Already have an account?{' '}
                <Link to="/login" className="cip-text-link-bold">
                  Sign in
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="cip-public-main">
        <div className="cip-eyebrow" style={{ color: 'var(--cip-success)' }}>
          GET YOUR WORKSPACE STARTED
        </div>
        <h1 className="cip-create-ws-title">Create your workspace</h1>
        <p className="cip-auth-subtitle">
          A private space for your projects, media and verified results.
        </p>

        <NodeOfflineInlineBanner healthError={healthError} onRetry={() => void refreshHealth()} />

        <div className="cip-create-ws-grid">
          <section className="cip-create-ws-card" aria-label="Workspace creation form">
            {isSetupStateUnknown ? (
              <div className="stack" style={{ gap: 16 }}>
                <ErrorAlert
                  title="Setup status unavailable"
                  message="The local node did not return its first-run setup state. Verify the API is running, then retry."
                  onRetry={() => void refreshSetupStatus()}
                  retryLabel="Retry setup check"
                />
                <Link to="/landing" className="cip-btn cip-btn-secondary cip-btn-lg">
                  Back to overview
                </Link>
              </div>
            ) : isRestricted ? (
              <div className="stack" style={{ gap: 16 }}>
                <WorkspaceSetupNoticeBanner />
                <div className="row">
                  <Link to="/login" className="cip-btn cip-btn-primary cip-btn-lg">
                    Sign in to workspace
                  </Link>
                  <Link to="/landing" className="cip-btn cip-btn-secondary cip-btn-lg">
                    Back to overview
                  </Link>
                </div>
              </div>
            ) : (
              <form
                className="form"
                onSubmit={(e) => void handleSubmit(e)}
                data-testid="setup-form"
              >
                <TextField
                  id={ids.workspaceId}
                  name="workspace_name"
                  label="Workspace name"
                  placeholder="e.g. Materials Research Lab"
                  value={workspaceName}
                  onChange={(e) => setWorkspaceName(e.target.value)}
                  required
                />

                {isBootstrapMode && (
                  <>
                    <div className="two-col">
                      <TextField
                        id={ids.nameId}
                        name="display_name"
                        label="Your full name"
                        placeholder="Your name"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        required
                      />
                      <TextField
                        id={ids.emailId}
                        name="email"
                        label="Work email"
                        type="email"
                        placeholder="name@organisation.com"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        autoComplete="username"
                        required
                      />
                    </div>

                    <InlineAuthPasswordField
                      id={ids.passwordId}
                      name="password"
                      label="Create password"
                      placeholder="At least 8 characters (12+ recommended)"
                      value={password}
                      onChange={setPassword}
                      autoComplete="new-password"
                      minLength={8}
                      required
                    />
                  </>
                )}

                {isAuthenticatedMode && user && (
                  <p className="small muted" style={{ margin: '4px 0 0 0' }}>
                    Creating workspace as signed-in owner <strong>{user.display_name}</strong> (
                    {user.email}).
                  </p>
                )}

                <p className="small muted" style={{ margin: '4px 0 0 0' }}>
                  Your workspace starts private. You can invite collaborators and configure roles
                  later.
                </p>

                {formError && <ErrorAlert message={formError} />}
                {alreadyBootstrapped && (
                  <p className="small" style={{ margin: 0 }}>
                    This node already has an owner account.{' '}
                    <Link to="/login" className="cip-text-link-bold">
                      Sign in instead →
                    </Link>
                  </p>
                )}

                <div style={{ marginTop: 8 }}>
                  <Button type="submit" variant="primary" size="lg" disabled={submitting}>
                    {submitting ? 'Creating workspace...' : 'Create workspace'}
                  </Button>
                </div>

                <div className="cip-legal-links" style={{ marginTop: 12 }}>
                  <span>By continuing, you agree to the</span>
                  <button
                    type="button"
                    className="cip-text-link"
                    onClick={() => setModalTopic('terms')}
                  >
                    Terms
                  </button>
                  <span>and</span>
                  <button
                    type="button"
                    className="cip-text-link"
                    onClick={() => setModalTopic('privacy')}
                  >
                    Privacy Policy
                  </button>
                  <span>.</span>
                </div>
              </form>
            )}
          </section>

          <aside className="cip-create-ws-aside">
            <div>
              <StatusPill tone="dark">PRIVATE BY DEFAULT</StatusPill>
              <h2 className="cip-aside-heading">
                A workspace built
                <br />
                for careful work.
              </h2>
              <p className="cip-aside-copy">
                Keep original media, inspection projects, annotations and model versions organised
                in one place.
              </p>
            </div>

            <div className="cip-promise-list">
              {PROMISES.map((item) => (
                <div key={item.index} className="cip-promise-item">
                  <span className="cip-promise-idx">{item.index}</span>
                  <div>
                    <div className="cip-promise-title">{item.title}</div>
                    <div className="cip-promise-detail">{item.detail}</div>
                  </div>
                </div>
              ))}
            </div>
          </aside>
        </div>
      </main>

      <PublicInfoModal topic={modalTopic} onClose={() => setModalTopic(null)} />
    </div>
  );
}
