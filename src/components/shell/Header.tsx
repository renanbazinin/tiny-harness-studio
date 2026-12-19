import { StudioTools } from "./StudioNav";
/**
 * Chat header: sidebar, model picker, apps, theme, and New chat.
 * New chat shows only when the sidebar's own button is not on screen and the open chat is not
 * already the empty draft. No Settings / Nerd Mode buttons here (they live in the sidebar footer).
 */
import { PanelLeft, SquarePen } from "lucide-react";
import type { JSX, RefObject } from "react";
import type { StudioState } from "../../hooks/useStudioState";
import { useI18n } from "../../i18n";
import { ModelPill } from "../model/ModelPill";
import { IconButton } from "../ui";
import "./Header.css";

/** Keyboard shortcut of "New chat" (handled globally by ChatView). */
export const NEW_CHAT_SHORTCUT = "Control+Shift+O Meta+Shift+O";

export type HeaderProps = {
  studio: StudioState;
  sidebarShown: boolean;
  /** DOM id of the sidebar / drawer for `aria-controls` (only while it is shown). */
  sidebarId: string;
  showNewChat: boolean;
  /** Screen-reader heading of the open chat (null: the empty state renders its own h1). */
  heading: string | null;
  menuButtonRef: RefObject<HTMLButtonElement | null>;
  onToggleSidebar: () => void;
  onOpenModelPicker: () => void;
  onNewChat: () => void;
};

export function Header({
  studio,
  sidebarShown,
  sidebarId,
  showNewChat,
  heading,
  menuButtonRef,
  onToggleSidebar,
  onOpenModelPicker,
  onNewChat,
}: HeaderProps): JSX.Element {
  const { t } = useI18n();
  return (
    <header className="cv-header">
      {heading !== null ? (
        <h1 className="sr-only" dir="auto">
          {heading}
        </h1>
      ) : null}
      <IconButton
        ref={menuButtonRef}
        label={sidebarShown ? t("sidebar.close") : t("sidebar.open")}
        icon={<PanelLeft size={16} className="flip-rtl" />}
        aria-expanded={sidebarShown}
        aria-controls={sidebarShown ? sidebarId : undefined}
        onClick={onToggleSidebar}
      />
      <div className="cv-header__pill">
        <ModelPill studio={studio} onClick={onOpenModelPicker} />
      </div>
      <div className="cv-header__spacer" />
      <StudioTools />
      {showNewChat ? (
        <IconButton
          label={t("common.newChat")}
          icon={<SquarePen size={16} />}
          aria-keyshortcuts={NEW_CHAT_SHORTCUT}
          onClick={onNewChat}
        />
      ) : null}
    </header>
  );
}
