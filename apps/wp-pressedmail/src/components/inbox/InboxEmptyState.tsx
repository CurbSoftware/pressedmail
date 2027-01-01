import { memo } from "react";
import { __, sprintf } from "@wordpress/i18n";
import {
  AlertCircle,
  Clock,
  Inbox,
  SearchX,
  SendHorizonal,
} from "lucide-react";

import { Button } from "@kit/ui/plugin";
import { EmailRefreshIcon } from "@/components/icons/MailActionIcons";
import { MailListSkeleton } from "@/components/inbox/mail-list-skeleton";
import { useInbox, useInboxState } from "@/context/InboxContext";
import { cn } from "@/lib/utils";

export type InboxEmptyStateVariant = "empty" | "error" | "search";

interface InboxEmptyStateProps {
  className?: string;
  /** Title override (e.g. an error heading). Defaults to "No messages". */
  title?: string;
  /** Subtitle override. */
  description?: string;
  /** Current folder, so the copy matches what the user is looking at. */
  folder?: string;
  /** What kind of nothing this is. */
  variant?: InboxEmptyStateVariant;
  /** Reason the load failed, shown for the error variant. */
  error?: string;
  /** Search term, shown for the search variant. */
  searchTerm?: string;
  /** Retry handler for the error variant. Falls back to the inbox's own. */
  onRetry?: () => void;
}

/**
 * Folders PressedMail keeps locally: there is no server to fetch them from.
 * Both are Pro. In Free a Snoozed folder left behind by Pro is an ordinary
 * IMAP folder, so the set is empty there.
 */
const LOCAL_FOLDERS = new Set<string>([
  ...(__ENABLE_SNOOZE__ ? ["snoozed"] : []),
  ...(__ENABLE_SCHEDULED_EMAILS__ ? ["scheduled"] : []),
]);

function isLocalFolder(folder?: string): boolean {
  return LOCAL_FOLDERS.has((folder ?? "").trim().toLowerCase());
}

/**
 * Shared empty-state for the message list across every layout variant.
 *
 * The copy follows the folder, because "This folder is empty · Get emails" was
 * wrong nearly everywhere it appeared: Snoozed and Scheduled hold local queues
 * with nothing to fetch, a search that matched nothing is not an empty folder,
 * and a failed load is not an empty folder either. That last one was the worst
 * of them: people were told their mail was gone when the server had simply not
 * answered. So while no answer has come this is the loading list, whoever
 * draws it.
 */
export const InboxEmptyState = memo(function InboxEmptyState({
  className,
  title,
  description,
  folder,
  variant = "empty",
  error,
  searchTerm,
  onRetry,
}: InboxEmptyStateProps) {
  // Straight from the inbox: useMailOperations only forwards this refresh, and
  // reaching it required a composer provider that an empty message list has no
  // business needing.
  const { refreshMessages, retryInit } = useInbox();
  const { emptyListMeans } = useInboxState();
  const normalizedFolder = (folder ?? "").trim().toLowerCase();
  const isError = variant === "error" || emptyListMeans === "failed";

  if (!isError && emptyListMeans === "loading") {
    return <MailListSkeleton count={10} />;
  }

  const copy = (() => {
    if (isError) {
      return {
        Icon: AlertCircle,
        title: title ?? __("We could not load this folder", "pressedmail"),
        description:
          error ??
          description ??
          __("Check your connection and try again.", "pressedmail"),
      };
    }

    if (variant === "search") {
      return {
        Icon: SearchX,
        title: title ?? __("No results", "pressedmail"),
        description:
          description ??
          (searchTerm
            ? sprintf(
                /* translators: %s: the search term. */
                __("No messages match %s.", "pressedmail"),
                searchTerm,
              )
            : __("No messages match this search.", "pressedmail")),
      };
    }

    if (__ENABLE_SNOOZE__ && normalizedFolder === "snoozed") {
      return {
        Icon: Clock,
        title: title ?? __("Nothing snoozed", "pressedmail"),
        description:
          description ??
          __(
            "Snooze a message and it waits here until the time you pick.",
            "pressedmail",
          ),
      };
    }

    if (__ENABLE_SCHEDULED_EMAILS__ && normalizedFolder === "scheduled") {
      return {
        Icon: SendHorizonal,
        title: title ?? __("Nothing scheduled", "pressedmail"),
        description:
          description ??
          __("Messages you schedule to send later wait here.", "pressedmail"),
      };
    }

    return {
      Icon: Inbox,
      title: title ?? __("No messages", "pressedmail"),
      description: description ?? __("This folder is empty", "pressedmail"),
    };
  })();

  // Fetching makes sense for one case only: a real mailbox folder that came
  // back empty. Not for a local queue with no server behind it, not for a
  // search that matched nothing, and not for a load that failed.
  const showRefresh = variant === "empty" && !isLocalFolder(normalizedFolder);
  const Icon = copy.Icon;

  return (
    <div
      className={cn(
        "flex h-full flex-col items-center justify-center gap-3 p-8 text-center",
        className,
      )}
      // The e2e suite addresses a failed load and an empty folder separately,
      // because they are separate things.
      data-test={isError ? "inbox-error" : "inbox-empty"}
      data-testid={isError ? "inbox-error" : "inbox-empty"}
      data-variant={variant}
      role={isError ? "alert" : undefined}>
      <div
        className={cn(
          "flex h-14 w-14 items-center justify-center rounded-full",
          isError ? "bg-destructive/10" : "bg-muted",
        )}>
        <Icon
          className={cn(
            "h-6 w-6",
            isError ? "text-destructive" : "text-muted-foreground",
          )}
          aria-hidden="true"
        />
      </div>
      <div className="space-y-1">
        <h3 className="font-medium text-sm">{copy.title}</h3>
        <p className="text-xs text-muted-foreground">
          {copy.description}
        </p>
      </div>
      {isError ? (
        <Button
          variant="outline"
          size="sm"
          onClick={() => (onRetry ?? retryInit)()}
          className="h-7 text-xs pointer-coarse:min-h-11"
          data-test="empty-state-retry">
          {__("Try again", "pressedmail")}
        </Button>
      ) : showRefresh ? (
        <Button
          variant="outline"
          size="sm"
          onClick={() => void refreshMessages({ sync: true })}
          className="h-7 text-xs pointer-coarse:min-h-11"
          data-test="empty-state-refresh">
          <EmailRefreshIcon className="h-3 w-3 mr-1" aria-hidden="true" />
          {__("Get emails", "pressedmail")}
        </Button>
      ) : null}
    </div>
  );
});

/**
 * Tells a screen reader, once, that the list is loading or empty. Every layout
 * draws that in its own way, and none of them says it. A failure is an alert of
 * its own, and rows speak for themselves.
 */
export function ListStatus() {
  const { messages, emptyListMeans } = useInboxState();
  return (
    <p role="status" className="sr-only" data-test="list-status">
      {messages.length > 0 || emptyListMeans === "failed"
        ? null
        : emptyListMeans === "loading"
          ? __("Loading messages...", "pressedmail")
          : __("No messages", "pressedmail")}
    </p>
  );
}

export default InboxEmptyState;
