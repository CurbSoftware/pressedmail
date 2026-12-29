import {
  getPrincipalStorageItem,
  setPrincipalStorageItem,
} from "@/lib/principal-storage";
/**
 * Per-account folder persistence in localStorage.
 * Remembers which folder the user was viewing so it can be restored on page refresh.
 */

import { getUserPreferencesSnapshot } from "@/hooks/useUserPreferences";

const STORAGE_KEY = "pressedmail-selected-folder";

/**
 * "Remember last folder" is off: the folder picked on a phone, for the mailbox
 * in view and until the page reloads. A phone has the inbox and the folder list
 * on separate screens and opens the inbox again after each pick, so with
 * nothing kept at all every pick landed back in Inbox.
 */
let phonePick: { account: string; folder: string } | null = null;
let picking = false;

/** Run a folder selection made on a phone. Desktop never does. */
export function pickFolderOnPhone(select: () => void): void {
  picking = true;
  try {
    select();
  } finally {
    picking = false;
  }
}

/** Save the selected folder for an account. */
export function saveSelectedFolder(accountEmail: string, folder: string): void {
  if (!getUserPreferencesSnapshot().email_list_remember_folder) {
    // Another mailbox came into view: that one starts at Inbox, and so does this.
    phonePick =
      picking || phonePick?.account === accountEmail
        ? { account: accountEmail, folder }
        : null;
    return;
  }
  phonePick = null;
  try {
    const data = readAll();
    data[accountEmail] = folder;
    setPrincipalStorageItem("local", STORAGE_KEY, JSON.stringify(data));
  } catch {
    // localStorage may be full or unavailable
  }
}

/** Forget the saved folder for an account (used when the account is removed). */
export function removeSelectedFolder(accountEmail: string): void {
  if (phonePick?.account === accountEmail) phonePick = null;
  try {
    const data = readAll();
    if (accountEmail in data) {
      delete data[accountEmail];
      setPrincipalStorageItem("local", STORAGE_KEY, JSON.stringify(data));
    }
  } catch {
    // localStorage may be unavailable.
  }
}

/** Get the previously selected folder for an account. Returns null if none saved. */
export function getSelectedFolder(accountEmail: string): string | null {
  if (!getUserPreferencesSnapshot().email_list_remember_folder) {
    return phonePick?.account === accountEmail ? phonePick.folder : null;
  }
  try {
    const data = readAll();
    return data[accountEmail] ?? null;
  } catch {
    return null;
  }
}

function readAll(): Record<string, string> {
  try {
    const raw = getPrincipalStorageItem("local", STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}
