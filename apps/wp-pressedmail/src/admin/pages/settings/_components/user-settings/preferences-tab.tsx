"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { __ } from "@wordpress/i18n";
import { useSearchParams } from "react-router-dom";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@kit/ui/plugin";

import {
  SettingsEmptyState,
  SettingsSkeleton,
  SettingsSaveBar,
  useSettingsGuardedAction,
  useSettingsNavigationGuard,
  type SettingsDraftHandle,
} from "@/components/settings-ui";
import {
  PREFERENCE_CATEGORIES,
  PREFERENCE_SECTIONS,
  visiblePreferenceSections,
  type PreferenceCategoryId,
  type PreferenceSection,
} from "../../preferences-sections";
import { useUserPreferences } from "@/hooks/useUserPreferences";
import { useComposerPalettesEnabled } from "@/hooks/useComposerPalettesEnabled";
import { useAIAvailable } from "@/context/ai/AIContext";
import { useSecurity } from "@/context/security";

export function PreferencesTab() {
  // Color palettes are Ultimate-tier; the rest of the sections are build-tier.
  const palettesEnabled = useComposerPalettesEnabled();
  const aiAvailable = useAIAvailable();
  const security = useSecurity();
  // The lazy AI section exposes only the withdrawal control while disconnected.
  const allowWithdrawal = __ENABLE_SPAM_DETECTION__ && Boolean(security.preferences?.check_images?.length);
  const sections = useMemo(
    () =>
      visiblePreferenceSections().filter(
        (section) =>
          (palettesEnabled || section.id !== "color-palettes") &&
          (aiAvailable || allowWithdrawal || section.category !== "ai"),
      ),
    [palettesEnabled, aiAvailable, allowWithdrawal],
  );

  return <PreferencesTabView sections={sections} />;
}

export function PreferencesTabView({
  sections = PREFERENCE_SECTIONS,
}: {
  sections?: PreferenceSection[];
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    error: preferenceError,
    loading: preferencesLoading,
    refetch: refetchPreferences,
  } = useUserPreferences();
  const [hasLoadedPreferences, setHasLoadedPreferences] = useState(
    !preferencesLoading && !preferenceError,
  );
  const [drafts, setDrafts] = useState<Record<string, SettingsDraftHandle>>({});
  const subtab = searchParams.get("subtab");
  const handledSubtabRef = useRef<string | null>(null);
  const categories = useMemo(
    () =>
      PREFERENCE_CATEGORIES.filter((category) =>
        sections.some((section) => section.category === category.id),
      ),
    [sections],
  );
  const subtabCategory = sections.find(
    (section) => section.id === subtab,
  )?.category;
  const categoryParam = searchParams.get("category");
  const routeCategory = categories.find(
    (category) => category.id === categoryParam,
  )?.id;

  const registerDraft = useCallback(
    (key: string, draft: SettingsDraftHandle | null) => {
      setDrafts((current) => {
        if (!draft) {
          if (!(key in current)) {
            return current;
          }
          const next = { ...current };
          delete next[key];
          return next;
        }
        if (current[key] === draft) {
          return current;
        }
        return { ...current, [key]: draft };
      });
    },
    [],
  );

  const draftList = useMemo(() => Object.values(drafts), [drafts]);
  const dirty = draftList.some((draft) => draft.dirty);
  const saving = draftList.some((draft) => draft.saving);

  const saveChanges = useCallback(async () => {
    if (saving) {
      return false;
    }
    for (const draft of draftList) {
      const saved = await draft.save();
      if (!saved) {
        return false;
      }
    }
    return true;
  }, [draftList, saving]);

  const resetChanges = useCallback(() => {
    for (const draft of draftList) {
      draft.cancel();
    }
  }, [draftList]);

  useSettingsNavigationGuard({
    dirty,
    saving,
    onSave: saveChanges,
  });
  const guardedAction = useSettingsGuardedAction();

  const selectedCategory =
    subtabCategory ?? routeCategory ?? categories[0]?.id ?? "inbox";
  const activeSections = useMemo(
    () => sections.filter((section) => section.category === selectedCategory),
    [sections, selectedCategory],
  );

  const selectCategory = useCallback(
    (category: PreferenceCategoryId) => {
      if (category === selectedCategory) return;
      guardedAction(() => {
        const next = new URLSearchParams(searchParams);
        next.delete("subtab");
        next.set("category", category);
        setSearchParams(next);
      });
    },
    [guardedAction, searchParams, selectedCategory, setSearchParams],
  );

  useEffect(() => {
    if (!subtab) {
      handledSubtabRef.current = null;
      return;
    }

    if (handledSubtabRef.current === subtab) return;

    const section = sections.find((candidate) => candidate.id === subtab);
    if (!section) return;

    const target = document.getElementById(`preference-section-${subtab}`);
    if (!target) return;
    target.scrollIntoView({ block: "start" });
    target.focus({ preventScroll: true });
    handledSubtabRef.current = subtab;
  }, [selectedCategory, sections, subtab]);

  useEffect(() => {
    if (!preferencesLoading && !preferenceError) {
      setHasLoadedPreferences(true);
    }
  }, [preferenceError, preferencesLoading]);

  if (sections.length === 0) {
    return (
      <SettingsEmptyState
        title={__("No preference sections yet", "pressedmail")}
        description={__(
          "Inbox, composer, and notification cards will appear here as they ship.",
          "pressedmail",
        )}
      />
    );
  }

  if (preferencesLoading) {
    return (
      <div
        className="@container/preferences-nav w-full min-w-0 space-y-4"
        data-test="preferences-tab"
        data-testid="preferences-tab">
        <SettingsSkeleton label={__("Loading preferences...", "pressedmail")} />
      </div>
    );
  }

  if (preferenceError && !hasLoadedPreferences) {
    return (
      <div
        className="@container/preferences-nav w-full min-w-0 space-y-4"
        data-test="preferences-tab"
        data-testid="preferences-tab">
        <Alert variant="destructive">
          <AlertTitle>
            {__("Preferences could not be loaded", "pressedmail")}
          </AlertTitle>
          <AlertDescription className="space-y-3">
            <p>{preferenceError}</p>
            <Button
              type="button"
              variant="outline"
              className="min-h-11 @3xl/preferences-nav:min-h-9"
              onClick={() => void refetchPreferences()}>
              {__("Retry", "pressedmail")}
            </Button>
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div
      className="@container/preferences-nav w-full min-w-0 space-y-4"
      data-test="preferences-tab"
      data-testid="preferences-tab">
      <div className="space-y-2 @3xl/preferences-nav:hidden">
        <Label htmlFor="preference-category">
          {__("Preference category", "pressedmail")}
        </Label>
        <Select
          value={selectedCategory}
          onValueChange={(value) =>
            selectCategory(value as PreferenceCategoryId)
          }>
          <SelectTrigger id="preference-category" className="w-full min-w-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {categories.map((category) => (
              <SelectItem key={category.id} value={category.id}>
                {category.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <Tabs
        value={selectedCategory}
        onValueChange={(value) => selectCategory(value as PreferenceCategoryId)}
        className="w-full min-w-0 gap-4 @3xl/preferences-nav:grid @3xl/preferences-nav:grid-cols-[12rem_minmax(0,1fr)] @3xl/preferences-nav:items-start @3xl/preferences-nav:gap-6">
        <TabsList
          aria-label={__("Preference categories", "pressedmail")}
          className="flex h-auto w-full flex-col items-stretch gap-1 rounded-lg border border-border/70 bg-card p-1.5 shadow-xs @max-3xl/preferences-nav:hidden">
          {categories.map((category) => (
            <TabsTrigger
              key={category.id}
              value={category.id}
              className="min-h-11 w-full justify-start rounded-md px-3 py-2 text-start text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground data-[state=active]:bg-primary/10 data-[state=active]:font-medium data-[state=active]:text-foreground data-[state=active]:shadow-none @3xl/preferences-nav:min-h-9">
              {category.label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent
          value={selectedCategory}
          className="w-full min-w-0 max-w-5xl space-y-4 outline-none">
          {activeSections.map((section) => {
            const Section = section.Component;
            return (
              <div
                key={section.id}
                id={`preference-section-${section.id}`}
                role="region"
                aria-label={section.title}
                tabIndex={-1}
                className="scroll-mt-4 outline-none"
                data-test={`preference-section-slot-${section.id}`}>
                <Suspense
                  fallback={
                    <SettingsSkeleton
                      label={__("Loading settings...", "pressedmail")}
                      rows={2}
                      dataTest="preference-section-loading"
                    />
                  }>
                  <Section registerDraft={registerDraft} />
                </Suspense>
              </div>
            );
          })}
          <SettingsSaveBar
            dirty={dirty}
            saving={saving}
            status={
              preferenceError ? (
                <span role="alert" className="text-destructive">
                  {preferenceError}.{" "}
                  {__(
                    "Your changes are still unsaved. Try again.",
                    "pressedmail",
                  )}
                </span>
              ) : undefined
            }
            onReset={resetChanges}
            onSave={() => {
              void saveChanges();
            }}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}

export default PreferencesTab;
