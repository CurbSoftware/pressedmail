import { __ } from "@wordpress/i18n";
import { useEffect, useState } from "react";
import { ThemedMailLayout } from "@/components/inbox/themed-mail-layout";
import { useAppContext } from "@/context/AppProvider";
import { InboxPaneRestoring } from "@/context/composer/PaneComposeContext";
import Wizard from "@/context/SetupWizardWidget";
import { useInboxSurfaceBoot } from "@/hooks/useInboxSurfaceBoot";
import { useUserPreferences } from "@/hooks/useUserPreferences";
import { useVisibleBodyPrefetch } from "@/hooks/useVisibleBodyPrefetch";
import { AlertCircle, Loader2 } from "lucide-react";

import { Alert, AlertDescription, AlertTitle, Button } from "@kit/ui/plugin";

/** How long the inbox and the wizard wait for the person's settings. */
const SETTINGS_WAIT_MS = 3_000;

export default function MailPage() {
  const {
    accounts,
    onComplete,
    hasCompletedSetup,
    isLoading,
    error,
    isAddAccount,
    reloadAccounts,
  } = useAppContext();

  // Grouping, order and page size come with the person's settings. A list asked
  // for before them is another list: it was thrown away when they came, and the
  // page the person had jumped to with it. If they do not come, the defaults do,
  // and a list that then turns out to be another one is asked for again.
  const settings = useUserPreferences();
  const [hasWaited, setHasWaited] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setHasWaited(true), SETTINGS_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  const settingsKnown = settings.loaded || !settings.loading || hasWaited;
  const isWaiting = isLoading || !settingsKnown;

  // The spinner and the full-page error are for the first load of the account list. Adding, saving or
  // removing an account loads again, and swapping the page for a spinner then threw away the open
  // wizard and everything typed into it. Once the inbox or the wizard has been shown, it stays.
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!isWaiting && !error) setShown(true);
  }, [isWaiting, error]);

  // Single boot point for the admin inbox. Do NOT also call in ThemedMailLayout.
  const { accountImportState, isRestoringPane } = useInboxSurfaceBoot({
    enabled: settingsKnown || shown,
  });

  // Warm the bodies of whatever page is on screen, so opening a message does
  // not wait on IMAP. Boot warms the first few once; this keeps up with paging
  // and folder changes, and stands down whenever the sync driver is working.
  useVisibleBodyPrefetch();

  const showWizard = !hasCompletedSetup || isAddAccount;

  // Show loading state
  if (isWaiting && !shown) {
    return (
      // The boot marker exists so a test can tell a loaded screen from a
      // mounted one. `#pressedmail-plugin` is visible throughout this branch,
      // so a harness that waits for the root and then screenshots captures
      // whatever is here: the visual suite did exactly that, and three phone
      // baselines were committed as empty screens that the product renders
      // perfectly well once the account list arrives.
      <div
        className="flex h-full items-center justify-center bg-background"
        data-test="mail-boot-loading">
        <div className="text-center">
          <Loader2 className="h-12 w-12 animate-spin text-primary mx-auto mb-4" />
          <p className="text-sm text-muted-foreground">
            {__("Loading...", "pressedmail")}
          </p>
        </div>
      </div>
    );
  }

  // Show error state
  if (error && !shown) {
    return (
      <div className="flex h-full items-center justify-center bg-background p-4">
        <Alert variant="destructive" className="max-w-md">
          <AlertCircle className="h-5 w-5" />
          <AlertTitle className="font-semibold">
            {__("Something went wrong", "pressedmail")}
          </AlertTitle>
          <AlertDescription className="mt-2">
            <p className="mb-4">{error}</p>
            <Button onClick={() => window.location.reload()} variant="outline">
              {__("Try Again", "pressedmail")}
            </Button>
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  // Sync progress is non-blocking: the footer status bar shows live
  // "Syncing · N/M folders · X/Y emails · Connected" while the mailbox mirror
  // warms in the background. Users land directly in the inbox and can read,
  // compose, and navigate while counts update. Cancelling setup never reaches
  // here with a phantom account, `leaveSetupWizard` only clears wizard state
  // and never calls `addAccount`, so no blocking UI is shown on cancel.
  return (
    <div
      data-account-import-state={accountImportState}
      className={`relative flex min-h-0 flex-col bg-background ${showWizard ? "h-full overflow-hidden" : "h-full"}`}>
      {/* A later failure shows over the inbox, which stays as it is. The wizard reports its own. */}
      {error && !showWizard ? (
        <div className="pointer-events-none absolute inset-x-0 top-2 z-50 flex justify-center px-4">
          <Alert
            variant="destructive"
            className="pointer-events-auto max-w-md bg-background">
            <AlertCircle className="h-5 w-5" />
            <AlertTitle className="font-semibold">
              {__("Something went wrong", "pressedmail")}
            </AlertTitle>
            <AlertDescription className="mt-2">
              <p className="mb-3">{error}</p>
              <Button onClick={() => void reloadAccounts()} variant="outline">
                {__("Try Again", "pressedmail")}
              </Button>
            </AlertDescription>
          </Alert>
        </div>
      ) : null}
      {showWizard ? (
        <Wizard onComplete={onComplete} isLoading={isLoading} />
      ) : (
        // Messages come from InboxContext. The `mails` prop used to carry a
        // 302-line fixture of invented people, which every layout ignored and
        // the Pro bundle shipped to customers.
        <InboxPaneRestoring.Provider value={isRestoringPane}>
          <ThemedMailLayout accounts={accounts} defaultCollapsed={false} />
        </InboxPaneRestoring.Provider>
      )}
    </div>
  );
}
