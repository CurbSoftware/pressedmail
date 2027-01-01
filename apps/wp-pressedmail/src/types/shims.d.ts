import type { EffectiveWhitelabelRuntime } from "./whitelabel";
import type { ManagedDomainSetupRuntime } from "./domain-policy";

declare module "tailwindcss/types/config" {
  export interface Config {
    [key: string]: unknown;
  }

  export type TailwindConfig = Config;

  const config: Config;
  export default config;
}

declare module "tailwindcss/types/generated/default-theme" {
  export interface DefaultTheme {
    [key: string]: unknown;
  }

  const theme: DefaultTheme;
  export default theme;
}

declare module "lodash" {
  export type DebouncedFunc<
    T extends (...args: any[]) => any = (...args: any[]) => any,
  > = (...args: Parameters<T>) => ReturnType<T>;

  const lodash: any;
  export default lodash;
}

// SVG types are declared in src/vite-env.d.ts

interface PressedMailPluginGlobal {
  emailCacheEnabled?: boolean;
  /**
   * True on a host that can run two requests at once: the sync driver then downloads message
   * content beside the mailbox advance instead of after it. Off unless the site sets it, because
   * a shared host with two PHP workers needs one free for the page.
   */
  parallelSync?: boolean;
  apiUrl?: string;
  adminAjaxUrl?: string;
  restNamespace?: string;
  assetsUrl?: string;
  /** Effective plugin-scoped UI locale ('' on first run → browser detect). */
  locale?: string;
  /** WordPress site timezone used for shared notification policy. */
  siteTimezone?: string;
  isAdmin?: boolean;
  canManageSettings?: boolean;
  /**
   * Administrator capability, which the WordPress-email surfaces need: their
   * REST routes are guarded by `manage_options` alone, so the delegated
   * settings grant that opens the rest of the settings UI is not enough.
   */
  canManageWpMail?: boolean;
  /**
   * Administrator capability, which the Roles and Users tabs of Access Control
   * need: their REST routes are guarded by `manage_options` alone.
   */
  canManageAccess?: boolean;
  /**
   * Administrator capability, which Branding & Appearance needs: the
   * whitelabel routes are guarded by `manage_options` alone.
   */
  canManageBranding?: boolean;
  /**
   * Pro: whether the signed-in user may use each feature, as an administrator
   * set it under Access Control (FeatureAccess). Read through featureAllowed().
   */
  featureAccess?: { campaigns: boolean; templates: boolean; forms: boolean };
  canAccessPressedMail?: boolean;
  /**
   * True when this browser signed a user out and still holds that session's
   * mailbox data. PHP consumes the marker as it reports it, so this is true on
   * exactly one page load.
   */
  purgeBrowserStorage?: boolean;
  /**
   * True when WordPress has not approved this site for unattended mailbox work
   * (a copied or restored site, until an administrator confirms it). Read-only
   * sync still runs, so mail keeps arriving, but sending, rules and campaigns do
   * not. Injected by PHP at boot. Before this was read, the pause had exactly one
   * surface, a notice on the Plugins screen, so a customer whose site was paused
   * saw an inbox that simply stopped moving and no reason for it.
   */
  automationPaused?: boolean;
  /** Where an administrator confirms the site, empty for a non-administrator. */
  automationReviewUrl?: string;
  /**
   * Administrators only: how to answer the pause from inside the app. A form
   * POST to `url` with `action`, `_wpnonce` (the nonce) and `decision`
   * (`resume` or `pause`); the server redirects back afterwards.
   */
  automationReview?: { url: string; action: string; nonce: string };
  isPro?: boolean | string;
  isLicensed?: boolean;
  /** Pro: a plugin fills `pressedmail_unsubscribe_url` at send time. */
  unsubscribeProvider?: boolean | string;
  /** Pro: the Contacts & Calendars plugin turned on contacts and calendar sync. */
  providerSync?: boolean | string;
  /** Pro: the Campaigns plugin turned on email campaigns. */
  campaignsPlugin?: boolean | string;
  /** Pro: a companion offers a writing provider (`pressedmail_ai_writing_provider`). */
  hasWritingProvider?: boolean | string;
  /** Server-resolved custom_themes entitlement for the theme provider. */
  customThemesEnabled?: boolean | string;
  /**
   * Synchronous security-block status (admin user-switching / impersonation).
   * Injected by PHP at boot so the SPA can render a graceful notice and load
   * no folders instead of cascading IMAP-backed 403/404/500s. `access_allowed`
   * already folds in the user's protection setting.
   */
  impersonation?: {
    access_allowed?: boolean;
    is_user_switching?: boolean;
    blocked_reason?: string | null;
    blocked_message?: string;
  };
  /**
   * Synchronous PressedMail Lock status for the CURRENT browser session.
   * Injected by PHP at boot so a locked session renders the LockGate on
   * first paint (no flash, no status round-trip).
   */
  lock?: {
    enabled?: boolean;
    locked?: boolean;
    timeout_seconds?: number;
    migration_prompt?: boolean;
  };
  licenseStatus?: "active" | "inactive" | "expired" | "no_license";
  /**
   * Why the license is currently invalid (server reason code + message),
   * persisted when a signed rejection deactivates the license. Empty object
   * or absent while licensed.
   */
  licenseReason?: {
    code?: string;
    message?: string;
  };
  /**
   * Synchronous site-move state, injected by PHP at boot for administrators on
   * a Pro build: the licence instance this subsite holds is still bound to
   * another address. Per subsite, like every licence option. Null for anyone
   * who cannot run the move.
   */
  siteMove?: {
    required: boolean;
    issuedTo: string;
    domain: string;
    hasStoredKey: boolean;
  } | null;
  version?: string;
  userInfo?: {
    username: string;
    avatar: string;
    userId: number;
    displayName: string;
    email: string;
  };
  wpApiSettings?: {
    root: string;
    nonce: string;
  };
  userCapabilities?: string[];
  whitelabel?: EffectiveWhitelabelRuntime | null;
  useCustomUpdates?: boolean;
  managedDomainSetup?: ManagedDomainSetupRuntime;
  providerGate?: {
    gmailOAuth?: boolean;
    comingSoonProviders?: string[];
  };
  /** Set by a companion plugin that supplies its own Add Account form. */
  providerExtensions?: {
    protonmail?: { restBase?: string; canManage?: boolean };
  };
  /** Set by the Woo Bridge companion: where its own REST routes live, once it is active. */
  wooBridge?: {
    active?: boolean;
    restBase?: string;
    canManage?: boolean;
  };
  /**
   * Pro: the companion plugins this user may see, as Companions\Registry
   * declared them, slots cut to the user's access. Read through
   * `src/companions/registry.ts`, which checks the shape.
   */
  companions?: Array<{
    id: string;
    name: string;
    slots: Record<string, Record<string, unknown>>;
    data: unknown;
    /** The companion's stylesheets, loaded the first time one of its slots mounts. */
    styles?: string[];
  }>;
  /** Every merge-field namespace the server's token grammar reads, built-ins first. */
  templateNamespaces?: string[];
  /**
   * Pro: the Plugins screen, for a user who may activate plugins; empty for
   * anyone else (Companions\Registry). The app adds a search for a companion.
   */
  pluginsUrl?: string;
  /** Pro: whether the Proton Bridge companion plugin is installed and active. */
  protonCompanion?: {
    installed?: boolean;
    active?: boolean;
    /** Plugins screen filtered to the companion, for users who may activate it. */
    activateUrl?: string;
  };
  systemDiagnostics?: {
    warnings: string[];
    imapDriver: {
      driver: string;
      native_available: boolean;
      description: string;
    };
    extensions: Record<
      string,
      {
        name: string;
        required: boolean;
        loaded: boolean;
        description: string;
        install_cmd: string;
      }
    >;
    phpVersion: {
      current: string;
      required: string;
      is_met: boolean;
    };
    wpVersion: {
      current: string;
      required: string;
      is_met: boolean;
    };
    memory: {
      current: string;
      recommended: string;
      is_adequate: boolean;
    };
    /**
     * PHP runtime limits. Every field is optional: the server reports the ones
     * the ini actually sets, and the panel omits a row it has no value for
     * rather than printing a blank one.
     */
    phpLimits?: {
      memory_usage?: string;
      memory_limit?: string;
      execution_time?: string;
      max_execution_time?: string;
      post_max_size?: string;
      upload_max_filesize?: string;
    };
    /**
     * Background-sync cadence. Absent on a partial upgrade (new bundle beside
     * an older server payload), so the panel must render without it.
     */
    syncSchedule?: {
      mode?: "scheduled" | "manual" | "visits";
      timedWake?: {
        enabled: boolean;
        public: boolean;
        reason: string;
        lastWake: number;
      } | null;
      intervalMinutes?: number;
      nextRun?: number;
      lastRun?: number;
      overdue?: boolean;
    };
    /** Per-worker schedule health plus the plugin's own wp-cron heartbeat. */
    cronHealth?: {
      workers?: Array<{
        hook: string;
        nextRun: number;
        intervalSeconds: number;
        events: number;
        overdue?: boolean;
        /** 0 means this worker has no completed run on record. */
        lastRun?: number;
      }>;
      wpCronDisabled?: boolean;
      dispatch?: {
        /** 0 means no pass has completed yet. */
        lastRun?: number;
        /** 0 means no recurrence is armed. */
        nextRun?: number;
        /**
         * Whether the site could reach its own WordPress address, or null when
         * the server had no reason to probe. False is the one state that means
         * wp-cron cannot start on a visit rather than "nobody visited".
         */
        loopback?: boolean | null;
        /** False means the scheduler is intentionally idle until a mailbox is connected. */
        hasMailbox?: boolean;
      };
    };
  };
}

interface PressedMailFrontendGlobal {
  apiUrl?: string;
  nonce?: string;
  user_id?: number;
  routePrefix?: string;
  isRTL?: boolean;
  locale?: string;
  i18n?: Record<string, unknown>;
  isPro?: boolean | string;
}

declare global {
  interface Window {
    pressedmailPlugin?: PressedMailPluginGlobal;
    pressedmail?: PressedMailFrontendGlobal;
    /**
     * REST answers PHP printed with the page, by route (`user/preferences`).
     * `apiFetch` takes each one once; nothing else reads them.
     */
    pressedmailPrepared?: Record<string, unknown>;
    /**
     * Companion bundles push their registrations here
     * (`registerPressedMailCompanion()` in the SDK). PressedMail drains it and
     * replaces `push`, so what arrives later registers at once.
     */
    pressedmailCompanions?: unknown[];
    /**
     * Ids of companion bundles that failed to load. Each bundle's tag pushes
     * its own (Companions\Registry::report_load_failure()), even before the
     * app starts; the app drains it and replaces `push` the same way.
     */
    pressedmailCompanionFailures?: unknown[];
    /** Server-injected Jed locale-data for the active plugin locale. */
  }
}

export {};
