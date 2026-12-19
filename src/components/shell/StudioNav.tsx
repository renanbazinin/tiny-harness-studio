import { ChevronDown, LayoutGrid } from "lucide-react";
import { useId, useState } from "react";
import { DEMOS } from "../../../demos/registry";
import { AppIcon } from "../../../demos/kit/AppIcon";
import { ThemeToggle } from "../../../demos/kit/ThemeToggle";
import { useI18n } from "../../i18n";

export function StudioMark() {
  return <svg className="studio-mark" viewBox="0 0 48 48" fill="none" aria-hidden>
    <path fill="#15957d" d="M24 17 45 29 24 41 3 29Z" />
    <path fill="#4acdba" stroke="var(--mark-edge, var(--surface-1))" strokeWidth="2" strokeLinejoin="round" d="M24 10 45 22 24 34 3 22Z" />
    <path fill="#88eed2" stroke="var(--mark-edge, var(--surface-1))" strokeWidth="2" strokeLinejoin="round" d="M24 3 45 15 24 27 3 15Z" />
    <path fill="#0c6054" d="m24 10 9 5-9 5-9-5Z" />
  </svg>;
}

export function StudioBrand() {
  return <div className="studio-brand"><StudioMark /><b dir="ltr">TinyHarness <span>Studio</span></b></div>;
}

export function StudioTools() {
  const { t } = useI18n();
  return <>
    <a className="studio-app-link" href="#/apps" aria-label={t("sidebar.apps")} title={t("sidebar.apps")}>
      <LayoutGrid size={16} aria-hidden /><span>{t("sidebar.apps")}</span>
    </a>
    <ThemeToggle light={t("sidebar.light")} dark={t("sidebar.dark")} />
  </>;
}

export function AppMenu({ current, onNavigate }: {
  current?: string; onNavigate?: () => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const listId = useId();
  return <nav className="studio-menu" aria-label={t("sidebar.apps")}>
    <div className="studio-menu-head">
      <a href="#/apps" aria-current={current === "" ? "page" : undefined} onClick={onNavigate}>
        <LayoutGrid size={17} aria-hidden />{t("sidebar.apps")}<small>{DEMOS.length}</small>
      </a>
      <button type="button" aria-controls={listId} aria-expanded={open} aria-label={t("sidebar.showApps")}
        onClick={() => setOpen(!open)}><ChevronDown size={16} aria-hidden /></button>
    </div>
    <div id={listId} className="studio-menu-list" hidden={!open}>
      {DEMOS.map(({meta}) => <a key={meta.slug} href={"#/apps/" + meta.slug}
        aria-current={current === meta.slug ? "page" : undefined} onClick={onNavigate} title={meta.title}>
        <AppIcon name={meta.icon} /><span dir="ltr" lang="en">{meta.title}</span>
      </a>)}
    </div>
  </nav>;
}
