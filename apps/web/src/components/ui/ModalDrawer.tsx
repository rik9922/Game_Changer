import { type ReactNode, useEffect } from 'react';
import { Button } from './Button.js';

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
}

/** Accessible centered dialog styled with Figma #FFFFFF surface & #E1E6DF hairline borders. */
export function Modal({ open, onClose, title, subtitle, children, footer }: DialogProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="cip-overlay">
      <button
        type="button"
        className="cip-overlay-backdrop"
        aria-label="Close modal"
        onClick={onClose}
      />
      <dialog open className="cip-modal" aria-label={title}>
        <div className="cip-modal-header">
          <div>
            <h2 className="cip-h2">{title}</h2>
            {subtitle && <p className="cip-page-subtitle">{subtitle}</p>}
          </div>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close dialog">
            ✕
          </Button>
        </div>
        <div className="cip-modal-body">{children}</div>
        {footer && <div className="cip-modal-footer">{footer}</div>}
      </dialog>
    </div>
  );
}

/** Slide-over side drawer for inspector/configuration details. */
export function Drawer({ open, onClose, title, subtitle, children, footer }: DialogProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="cip-overlay cip-overlay-drawer">
      <button
        type="button"
        className="cip-overlay-backdrop"
        aria-label="Close drawer"
        onClick={onClose}
      />
      <dialog open className="cip-drawer" aria-label={title}>
        <div className="cip-modal-header">
          <div>
            <h2 className="cip-h2">{title}</h2>
            {subtitle && <p className="cip-page-subtitle">{subtitle}</p>}
          </div>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close drawer">
            ✕
          </Button>
        </div>
        <div className="cip-modal-body">{children}</div>
        {footer && <div className="cip-modal-footer">{footer}</div>}
      </dialog>
    </div>
  );
}
