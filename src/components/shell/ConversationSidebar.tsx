/**
 * Conversation sidebar: New chat, search, chats grouped by date
 * (`time.group.*`), a "⋯" menu per chat (Rename inline · Export as Markdown · Delete with an inline
 * confirm), and the footer (Files, Settings, language, Nerd Mode). Rows come from
 * `conversationSummaries` (stable while a reply streams), so the list does not re-render per token.
 *
 * `SidebarDrawer` is the overlay version for narrow screens: a modal layer with a focus trap that
 * closes on Esc, a backdrop click or a choice, and gives focus back to the ☰ button.
 */
import { Code, Download, Ellipsis, Paperclip, Pencil, Search, Settings, SquarePen, Trash2, X } from "lucide-react";
import {
  memo,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { ConversationSummary } from "../../hooks/useStudioState";
import { useI18n } from "../../i18n";
import { groupConversationsByDate } from "../../state/conversations";
import { getTabbable, IconButton, LanguageMenu, Menu, Spinner, type MenuEntry } from "../ui";
import { isInLayerAbove, isTopLayer, pushLayer } from "../ui/layers";
import { cx, useIsoLayoutEffect } from "../ui/utils";
import { AppMenu, StudioBrand } from "./StudioNav";
import { NEW_CHAT_SHORTCUT } from "./Header";
import { fieldDir, filterSummaries, isolate, nextRowIndex } from "./logic";
import "./shell.css";
import "./ConversationSidebar.css";

/** Current time, refreshed every minute (date groups move at midnight). */
function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

function cssEscape(value: string): string {
  return typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(value) : value.replace(/["\\]/g, "\\$&");
}

export type ConversationSidebarProps = {
  variant: "column" | "drawer";
  summaries: readonly ConversationSummary[];
  activeId: string | null;
  /** Files in the library (the Files button's count). */
  libraryCount: number;
  onSelect: (id: string) => void;
  onNewChat: () => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  onExport: (id: string) => void;
  onOpenLibrary: () => void;
  onOpenSettings: () => void;
  onOpenNerd: () => void;
  /** Drawer only: the close button. */
  onClose: () => void;
};

type RowProps = {
  summary: ConversationSummary;
  active: boolean;
  editing: boolean;
  confirming: boolean;
  onSelect: (id: string) => void;
  onStartRename: (id: string) => void;
  onFinishRename: (id: string, title: string | null, byKeyboard: boolean) => void;
  onAskDelete: (id: string) => void;
  onConfirmDelete: (id: string) => void;
  onCancelDelete: (id: string) => void;
  onExport: (id: string) => void;
};

function ChatRow({
  summary,
  active,
  editing,
  confirming,
  onSelect,
  onStartRename,
  onFinishRename,
  onAskDelete,
  onConfirmDelete,
  onCancelDelete,
  onExport,
}: RowProps): JSX.Element {
  const { t } = useI18n();
  const title = summary.title || t("common.newChat");
  const finished = useRef(false);

  useEffect(() => {
    if (editing) finished.current = false;
  }, [editing]);

  const finish = (value: string | null, byKeyboard: boolean): void => {
    if (finished.current) return;
    finished.current = true;
    onFinishRename(summary.id, value, byKeyboard);
  };

  const items: MenuEntry[] = [
    { id: "rename", label: t("common.rename"), icon: <Pencil size={14} />, onSelect: () => onStartRename(summary.id) },
    { id: "export", label: t("sidebar.export"), icon: <Download size={14} />, onSelect: () => onExport(summary.id) },
    "separator",
    { id: "delete", label: t("common.delete"), icon: <Trash2 size={14} />, danger: true, onSelect: () => onAskDelete(summary.id) },
  ];

  return (
    <li className={cx("cv-side__item", active && "cv-side__item--active", editing && "cv-side__item--editing")}>
      <div className="cv-side__row">
        {editing ? (
          <input
            className="cv-side__rename"
            aria-label={t("sidebar.renameLabel")}
            defaultValue={summary.title}
            maxLength={80}
            dir="auto"
            autoFocus
            onFocus={(event) => event.currentTarget.select()}
            onKeyDown={(event) => {
              // An open IME composition owns Enter / Esc (Safari ends it with keyCode 229, isComposing false).
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
              if (event.key === "Enter") {
                event.preventDefault();
                finish(event.currentTarget.value, true);
              } else if (event.key === "Escape") {
                // Inline editors handle Esc first.
                event.preventDefault();
                event.stopPropagation();
                finish(null, true);
              }
            }}
            onBlur={(event) => finish(event.currentTarget.value, false)}
          />
        ) : (
          <button
            type="button"
            className="cv-side__chat"
            data-chat-id={summary.id}
            aria-current={active ? "page" : undefined}
            onClick={() => onSelect(summary.id)}
          >
            <span className="cv-side__title" dir="auto">
              {title}
            </span>
            {summary.isRunning ? <Spinner size={12} label={t("sidebar.running")} className="cv-side__spinner" /> : null}
          </button>
        )}
        {editing ? null : (
          <Menu
            label={t("sidebar.rowMenu", { title: isolate(title) })}
            align="end"
            items={items}
            trigger={(props) => (
              <IconButton
                {...props}
                size="sm"
                className="cv-side__more"
                label={t("sidebar.rowMenu", { title: isolate(title) })}
                icon={<Ellipsis size={14} />}
              />
            )}
          />
        )}
      </div>
      {confirming ? (
        <div
          className="cv-side__confirm"
          role="group"
          aria-label={t(summary.isRunning ? "sidebar.deleteConfirmRunning" : "sidebar.deleteConfirm")}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            onCancelDelete(summary.id);
          }}
        >
          <p className="cv-side__confirm-text">
            {t(summary.isRunning ? "sidebar.deleteConfirmRunning" : "sidebar.deleteConfirm")}
          </p>
          <div className="cv-side__confirm-actions">
            <button type="button" className="cv-btn cv-btn--danger cv-btn--sm" onClick={() => onConfirmDelete(summary.id)}>
              {t("common.delete")}
            </button>
            <button type="button" className="cv-btn cv-btn--ghost cv-btn--sm" autoFocus onClick={() => onCancelDelete(summary.id)}>
              {t("common.cancel")}
            </button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

function ConversationSidebarImpl({
  variant,
  summaries,
  activeId,
  libraryCount,
  onSelect,
  onNewChat,
  onRename,
  onDelete,
  onExport,
  onOpenLibrary,
  onOpenSettings,
  onOpenNerd,
  onClose,
}: ConversationSidebarProps): JSX.Element {
  const { t, fmt, locale, dir } = useI18n();
  const uid = useId();
  const now = useMinuteClock();
  const [query, setQuery] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const listRef = useRef<HTMLElement | null>(null);
  const newChatRef = useRef<HTMLButtonElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const pendingFocus = useRef<string | null>(null);

  const untitled = t("common.newChat");
  const groups = useMemo(
    () => groupConversationsByDate(filterSummaries(summaries, query, untitled, locale), now),
    [summaries, query, untitled, locale, now],
  );

  // Focus a row (or the first row / New chat) after rename / delete re-rendered the list.
  useEffect(() => {
    const target = pendingFocus.current;
    if (target === null) return;
    pendingFocus.current = null;
    const list = listRef.current;
    const row =
      (target ? list?.querySelector<HTMLButtonElement>(`[data-chat-id="${cssEscape(target)}"]`) : null) ??
      list?.querySelector<HTMLButtonElement>("[data-chat-id]") ??
      newChatRef.current;
    row?.focus();
  });

  const startRename = (id: string): void => {
    setConfirmId(null);
    setEditingId(id);
  };
  const finishRename = (id: string, title: string | null, byKeyboard: boolean): void => {
    if (title !== null) onRename(id, title);
    setEditingId(null);
    if (byKeyboard) pendingFocus.current = id;
  };
  const askDelete = (id: string): void => {
    setEditingId(null);
    setConfirmId(id);
  };
  const confirmDelete = (id: string): void => {
    setConfirmId(null);
    pendingFocus.current = "";
    onDelete(id);
  };
  const cancelDelete = (id: string): void => {
    setConfirmId(null);
    pendingFocus.current = id;
  };

  const onListKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    const target = event.target as HTMLElement;
    if (!target.matches("[data-chat-id]")) return;
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>("[data-chat-id]") ?? []);
    const next = nextRowIndex(rows.indexOf(target as HTMLButtonElement), rows.length, event.key);
    if (next === null) return;
    event.preventDefault();
    rows[next]?.focus();
  };

  const hasChats = summaries.length > 0;
  const noResults = hasChats && groups.length === 0;

  return (
    <div className={cx("cv-side", `cv-side--${variant}`)}>
      <StudioBrand />
      <div className="cv-side__top">
        <button
          ref={newChatRef}
          type="button"
          className="cv-side__new"
          aria-keyshortcuts={NEW_CHAT_SHORTCUT}
          onClick={onNewChat}
        >
          <SquarePen size={16} aria-hidden="true" />
          <span>{t("common.newChat")}</span>
        </button>
        {variant === "drawer" ? <IconButton label={t("sidebar.close")} icon={<X size={16} />} onClick={onClose} /> : null}
      </div>

      <AppMenu onNavigate={onClose} />

      {hasChats ? (
        <div className="cv-side__search">
          <Search size={14} className="cv-side__search-icon" aria-hidden="true" />
          <input
            ref={searchRef}
            type="search"
            className="cv-side__search-input"
            aria-label={t("sidebar.search")}
            placeholder={t("sidebar.search")}
            value={query}
            dir={fieldDir(query, dir)}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              // Esc clears the search first; an empty box lets Esc close the drawer.
              if (event.key === "Escape" && query !== "") {
                event.preventDefault();
                event.stopPropagation();
                setQuery("");
              }
            }}
          />
          {query !== "" ? (
            <IconButton
              size="sm"
              className="cv-side__search-clear"
              label={t("sidebar.searchClear")}
              icon={<X size={14} />}
              onClick={() => {
                setQuery("");
                searchRef.current?.focus();
              }}
            />
          ) : null}
        </div>
      ) : null}

      <nav ref={listRef} className="cv-side__list" aria-label={t("sidebar.label")} onKeyDown={onListKeyDown}>
        {groups.map((group) => (
          <section key={group.key} className="cv-side__group" aria-labelledby={`${uid}-${group.key}`}>
            <h2 id={`${uid}-${group.key}`} className="cv-side__heading eyebrow">
              {t(`time.group.${group.key}`)}
            </h2>
            <ul className="cv-side__items">
              {group.conversations.map((summary) => (
                <ChatRow
                  key={summary.id}
                  summary={summary}
                  active={summary.id === activeId}
                  editing={summary.id === editingId}
                  confirming={summary.id === confirmId}
                  onSelect={onSelect}
                  onStartRename={startRename}
                  onFinishRename={finishRename}
                  onAskDelete={askDelete}
                  onConfirmDelete={confirmDelete}
                  onCancelDelete={cancelDelete}
                  onExport={onExport}
                />
              ))}
            </ul>
          </section>
        ))}
        {!hasChats ? <p className="cv-side__empty">{t("sidebar.empty")}</p> : null}
        {noResults ? <p className="cv-side__empty">{t("sidebar.noResults", { query: isolate(query.trim()) })}</p> : null}
      </nav>

      <div className="cv-side__footer">
        <button type="button" className="cv-side__foot-btn" onClick={onOpenLibrary}>
          <Paperclip size={16} aria-hidden="true" />
          <span className="cv-side__foot-label">{t("sidebar.files")}</span>
          {libraryCount > 0 ? (
            <>
              <span className="cv-side__badge" aria-hidden="true">
                {fmt.number(libraryCount)}
              </span>
              <span className="sr-only">{t("common.files", { count: libraryCount })}</span>
            </>
          ) : null}
        </button>
        <div className="cv-side__foot-row">
          <button type="button" className="cv-side__foot-btn" onClick={onOpenSettings}>
            <Settings size={16} aria-hidden="true" />
            <span className="cv-side__foot-label">{t("common.settings")}</span>
          </button>
          <LanguageMenu compact align="end" className="cv-side__lang" />
        </div>
        <button
          type="button"
          className="cv-side__foot-btn"
          title={t("sidebar.nerdModeHint")}
          aria-describedby={`${uid}-nerd-hint`}
          onClick={onOpenNerd}
        >
          <Code size={16} aria-hidden="true" />
          <span className="cv-side__foot-label">{t("sidebar.nerdMode")}</span>
        </button>
        {/* The description lives outside the button so it is not also part of the button's name. */}
        <span id={`${uid}-nerd-hint`} className="sr-only">
          {t("sidebar.nerdModeHint")}
        </span>
      </div>
    </div>
  );
}

/** The conversation list and footer (memoised: all props are stable while a reply streams). */
export const ConversationSidebar = memo(ConversationSidebarImpl);

export type SidebarDrawerProps = {
  /** DOM id (for the ☰ button's `aria-controls`). */
  id: string;
  label: string;
  onClose: () => void;
  children: ReactNode;
};

/**
 * Overlay drawer for narrow screens: a modal layer (`aria-modal`, focus trap,
 * first control focused, focus restored to the opener), closed by Esc (handled here with
 * preventDefault + stopPropagation), the backdrop or the content's own actions.
 */
export function SidebarDrawer({ id, label, onClose, children }: SidebarDrawerProps): JSX.Element {
  const layerId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useIsoLayoutEffect(() => {
    const removeLayer = pushLayer(layerId);
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = panelRef.current;
    if (panel) (getTabbable(panel)[0] ?? panel).focus();
    return () => {
      removeLayer();
      if (opener && opener.isConnected && opener !== document.body) opener.focus({ preventScroll: true });
    };
  }, [layerId]);

  useEffect(() => {
    const onFocusIn = (event: FocusEvent): void => {
      const panel = panelRef.current;
      if (!panel || !isTopLayer(layerId)) return;
      const target = event.target as Node | null;
      if (!target || panel.contains(target) || isInLayerAbove(target, layerId)) return;
      (getTabbable(panel)[0] ?? panel).focus();
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, [layerId]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape") {
      if (event.defaultPrevented || event.nativeEvent.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current();
      return;
    }
    if (event.key !== "Tab") return;
    const panel = panelRef.current;
    if (!panel) return;
    const tabbable = getTabbable(panel);
    const first = tabbable[0];
    const last = tabbable[tabbable.length - 1];
    if (!first || !last) {
      event.preventDefault();
      panel.focus();
      return;
    }
    const active = document.activeElement;
    const outside = !active || !panel.contains(active);
    if (event.shiftKey) {
      if (active === first || active === panel || outside) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last || outside) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div className="cv-drawer" data-ui-layer={layerId}>
      <div className="cv-drawer__backdrop" aria-hidden="true" onClick={() => onCloseRef.current()} />
      <div
        ref={panelRef}
        id={id}
        className="cv-drawer__panel"
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        {children}
      </div>
    </div>
  );
}
