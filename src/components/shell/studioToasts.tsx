/**
 * The toast stack's items, shared by the chat view and Nerd Mode: the state hook's
 * toasts, translated by code, then the view's own local toasts (`useLocalToasts`).
 * "Model ready" names the model (and offers Switch while the scripted demo is active), "load failed"
 * offers Choose a model, or Reload page when the load failed because the app was updated (every
 * model fails the same way until the page reloads); every other code is `toasts.<code>` with the
 * toast's params. Toasts time out in the UI (`Toasts`), which calls the hook's `dismissToast` or the
 * local dismiss.
 */
import type { StudioState } from "../../hooks/useStudioState";
import { Ltr, useI18n } from "../../i18n";
import { reloadApp } from "../../lib/appUpdate";
import type { LocalToast, ToastView } from "./Toasts";

export function useStudioToastViews(
  studio: StudioState,
  localToasts: readonly LocalToast[],
  dismissLocalToast: (id: string) => void,
): ToastView[] {
  const { t, rich, fmt } = useI18n();
  const { toasts, loadProgress: download, backendTab, dismissToast, switchToWebGpu, openModelPicker } = studio;

  const items = toasts.map((toast): ToastView => {
    const base = { id: toast.id, tone: toast.tone, at: toast.at, onDismiss: () => dismissToast(toast.id) };
    const model = String(toast.params?.model ?? "");
    if (toast.code === "model-ready") {
      const seconds = Number(toast.params?.seconds ?? 0);
      // The template shows {duration}: durations go through fmt.duration ("41s", "5m 13s").
      const duration = fmt.duration(seconds * 1000);
      return {
        ...base,
        message: rich("toasts.model-ready", { model: <Ltr>{model}</Ltr>, duration }),
        detail: download?.downloadSeen && !download.cached ? t("chat.toast.nextTime") : undefined,
        action:
          backendTab === "demo"
            ? {
                label: t("chat.toast.switch"),
                onClick: () => {
                  switchToWebGpu();
                  dismissToast(toast.id);
                },
              }
            : undefined,
      };
    }
    if (toast.code === "load-failed") {
      return {
        ...base,
        message: rich("toasts.load-failed", { model: <Ltr>{model}</Ltr> }),
        // The model engine's code is gone after a newer deploy: no other model can load either.
        action:
          toast.params?.code === "app-updated"
            ? { label: t("common.reloadPage"), onClick: reloadApp }
            : {
                label: t("chat.toast.chooseModel"),
                onClick: () => {
                  dismissToast(toast.id);
                  openModelPicker("webgpu");
                },
              },
      };
    }
    return { ...base, message: t(`toasts.${toast.code}`, toast.params) };
  });

  for (const toast of localToasts) {
    items.push({
      id: toast.id,
      tone: toast.tone,
      at: toast.at,
      message: t(toast.key, toast.vars),
      onDismiss: () => dismissLocalToast(toast.id),
    });
  }
  return items;
}
