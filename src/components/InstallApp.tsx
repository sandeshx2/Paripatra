import { useEffect, useState } from 'react';
import { Download, Share, SquarePlus, X } from 'lucide-react';
import {
  getInstallState,
  isIOSDevice,
  promptInstall,
  snoozeInstallPrompt,
  subscribeInstallState,
} from '../pwa';

/**
 * "Install app" affordance for the top bar.
 *
 * - Chromium browsers (desktop Chrome/Edge, Android Chrome): shown once
 *   the browser fires `beforeinstallprompt`; clicking it opens the
 *   native install dialog — the same one behind the install icon in
 *   the address bar.
 * - iOS Safari: no install-prompt API exists, so clicking it opens
 *   dismissible "Share → Add to Home Screen" instructions.
 * - Hidden entirely when running as the installed app, and snoozed for
 *   30 days after the user dismisses it.
 */
export function InstallApp() {
  const [state, setState] = useState(getInstallState);
  const [showIosHelp, setShowIosHelp] = useState(false);
  const ios = isIOSDevice();

  useEffect(
    () => subscribeInstallState(() => setState(getInstallState())),
    [],
  );

  if (state.installed || state.snoozed) return null;
  if (!state.canPrompt && !ios) return null;

  const handleClick = () => {
    if (state.canPrompt) {
      void promptInstall();
    } else {
      setShowIosHelp(true);
    }
  };

  return (
    <>
      <button
        type="button"
        className="install-app-btn"
        onClick={handleClick}
        aria-haspopup={ios && !state.canPrompt ? 'dialog' : undefined}
        aria-expanded={ios && !state.canPrompt ? showIosHelp : undefined}
      >
        <Download className="ui-icon" aria-hidden="true" />
        <span>Install app</span>
      </button>

      {showIosHelp && (
        <div className="install-ios-backdrop" role="presentation" onClick={() => setShowIosHelp(false)}>
          <div
            className="install-ios-card"
            role="dialog"
            aria-modal="false"
            aria-labelledby="install-ios-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className="install-ios-close"
              aria-label="Dismiss install instructions"
              onClick={() => {
                setShowIosHelp(false);
                snoozeInstallPrompt();
              }}
            >
              <X className="ui-icon" aria-hidden="true" />
            </button>
            <h2 id="install-ios-title">Install Paripatra</h2>
            <p>Add Paripatra to your home screen like a regular app — it opens full-screen and works offline.</p>
            <ol className="install-ios-steps">
              <li>
                <Share className="ui-icon" aria-hidden="true" />
                <span>Tap the <strong>Share</strong> button in Safari's toolbar.</span>
              </li>
              <li>
                <SquarePlus className="ui-icon" aria-hidden="true" />
                <span>Choose <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</span>
              </li>
            </ol>
            <button
              type="button"
              className="install-ios-done"
              onClick={() => setShowIosHelp(false)}
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
}
