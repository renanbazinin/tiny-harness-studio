/**
 * File actions of Nerd Mode's setup column (src/components/Sidebar.tsx). Kept out of the .tsx so
 * that module exports only components and Vite's React Fast Refresh can update it in place.
 */
import type { StudioState } from "../hooks/useStudioState";
import { uploadToast } from "./shell/logic";
import type { PushToast } from "./shell/Toasts";

/** The hook's file actions that the setup column uses. */
export type FileActionDeps = Pick<
  StudioState,
  "addFiles" | "handlePasteDocument" | "handleLoadSamples" | "handleDeleteDocument" | "handleClearDocuments"
>;

export type NerdFileActions = {
  /** Add files to the library and to this chat. */
  upload: (files: readonly File[]) => Promise<void>;
  /** Add pasted text as a file of this chat. Rejects (after its toast) so the paste dialog can stay open. */
  paste: (name: string, text: string) => Promise<void>;
  loadSamples: () => Promise<void>;
  remove: (id: string) => Promise<void>;
  clear: () => Promise<void>;
};

/**
 * The setup column's file actions. A failure (browser storage full, an unreadable file…) shows the
 * same translated toast as in the chat view instead of failing silently; every action but `paste`
 * always resolves.
 */
export function nerdFileActions(studio: FileActionDeps, onToast: PushToast): NerdFileActions {
  return {
    upload: async (files) => {
      if (files.length === 0) return;
      try {
        // Same toast as the chat view: one file that could not be added is named with the reason.
        const toast = uploadToast(await studio.addFiles([...files]));
        if (toast) onToast(toast.tone, toast.key, toast.vars);
      } catch {
        onToast("error", "chat.toast.uploadFailed");
      }
    },
    paste: async (name, text) => {
      try {
        await studio.handlePasteDocument(name, text);
      } catch (error) {
        onToast("error", "chat.toast.pasteFailed");
        throw error;
      }
    },
    loadSamples: async () => {
      try {
        await studio.handleLoadSamples();
      } catch {
        onToast("error", "chat.toast.samplesFailed");
      }
    },
    remove: async (id) => {
      try {
        await studio.handleDeleteDocument(id);
      } catch {
        onToast("error", "chat.toast.deleteFailed");
      }
    },
    clear: async () => {
      try {
        await studio.handleClearDocuments();
      } catch {
        onToast("error", "nerd.files.deleteAllFailed");
      }
    },
  };
}
