import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { BrandLockup, Button, StatusPill } from '../components/ui/index.js';
import { useStudio } from '../studio/StudioContext.js';
import { ThemeToggle } from '../theme/ThemeContext.js';
import { MiniWorkspacePreviewArtwork } from './PublicShared.js';

type SetupWorkflowChoice = 'capture' | 'datasets' | 'models';

const SETUP_CHOICES: Array<{
  id: SetupWorkflowChoice;
  title: string;
  description: string;
}> = [
  {
    id: 'capture',
    title: 'Capture & inspect',
    description: 'Start with cameras, media intake and visual analysis.'
  },
  {
    id: 'datasets',
    title: 'Build datasets',
    description: 'Collect, annotate and prepare training-ready datasets.'
  },
  {
    id: 'models',
    title: 'Train & deploy models',
    description: 'Manage model experiments, approvals and deployment.'
  }
];

const FOCUS_STORAGE_KEY = 'ci_workspace_focus_v1';

/**
 * 04 · Public Experience / First-run setup (Figma node 10:261).
 * Lets the signed-in operator select an initial workflow destination into the real workspace.
 */
export function FirstRunSetupPage() {
  const { selectedWorkspaceId, selectedProjectId, projects, taskPacks } = useStudio();
  const navigate = useNavigate();
  const [selectedChoice, setSelectedChoice] = useState<SetupWorkflowChoice>('capture');

  function handleContinue() {
    try {
      if (typeof window !== 'undefined' && selectedWorkspaceId) {
        window.localStorage.setItem(`${FOCUS_STORAGE_KEY}:${selectedWorkspaceId}`, selectedChoice);
      }
    } catch {
      // Ignore storage restriction errors in sandboxed browsers
    }

    if (selectedChoice === 'capture') {
      void navigate({ to: '/capture' });
      return;
    }
    if (selectedChoice === 'datasets' && selectedProjectId) {
      void navigate({
        to: '/projects/$projectId/datasets',
        params: { projectId: selectedProjectId }
      });
      return;
    }
    if (selectedChoice === 'models' && selectedProjectId) {
      void navigate({
        to: '/projects/$projectId/models',
        params: { projectId: selectedProjectId }
      });
      return;
    }
    void navigate({ to: '/overview' });
  }

  return (
    <div className="cip-setup-page">
      <header className="cip-public-header">
        <div className="cip-public-header-inner">
          <Link to="/overview" style={{ textDecoration: 'none' }}>
            <BrandLockup size={32} />
          </Link>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <ThemeToggle />
            <StatusPill tone="forest">WORKSPACE SETUP</StatusPill>
          </div>
        </div>
      </header>

      <main className="cip-setup-main">
        <div className="cip-setup-left">
          <div className="cip-eyebrow" style={{ color: 'var(--cip-success)' }}>
            YOUR WORKSPACE IS READY
          </div>
          <h1 className="cip-setup-headline">
            Let’s set up your
            <br />
            inspection workspace.
          </h1>
          <p className="cip-auth-subtitle">
            Choose how you plan to work. You can change these settings at any time.
          </p>

          <fieldset
            className="cip-setup-choices"
            style={{ border: 'none', padding: 0, margin: '32px 0 0 0' }}
          >
            <legend className="cip-sr-only">Initial workflow focus</legend>
            {SETUP_CHOICES.map((choice) => {
              const active = selectedChoice === choice.id;
              return (
                <label
                  key={choice.id}
                  className={`cip-setup-choice ${active ? 'active' : ''}`.trim()}
                >
                  <input
                    type="radio"
                    name="setup-workflow"
                    value={choice.id}
                    checked={active}
                    onChange={() => setSelectedChoice(choice.id)}
                    className="cip-sr-only"
                  />
                  <span className={`cip-setup-radio ${active ? 'active' : ''}`.trim()}>
                    {active && <span className="cip-setup-radio-dot" />}
                  </span>
                  <span style={{ display: 'block' }}>
                    <span className="cip-setup-choice-title" style={{ display: 'block' }}>
                      {choice.title}
                    </span>
                    <span className="cip-setup-choice-desc" style={{ display: 'block' }}>
                      {choice.description}
                    </span>
                  </span>
                </label>
              );
            })}
          </fieldset>

          <div className="cip-setup-actions">
            <Button variant="primary" size="lg" onClick={handleContinue}>
              Continue setup
            </Button>
            <Link to="/overview" className="cip-text-link">
              You can configure the rest later from Workspace settings.
            </Link>
          </div>
        </div>

        <aside className="cip-setup-preview-panel">
          <div className="cip-eyebrow">WORKSPACE SNAPSHOT</div>
          <h2 className="cip-setup-preview-heading">
            A calm place for
            <br />
            complex visual work.
          </h2>
          <MiniWorkspacePreviewArtwork
            projectCount={projects.length}
            taskPackCount={taskPacks.length}
          />
          <p className="small muted" style={{ marginTop: 18 }}>
            A connected workflow. Clear states. Traceable outputs.
          </p>
        </aside>
      </main>
    </div>
  );
}
