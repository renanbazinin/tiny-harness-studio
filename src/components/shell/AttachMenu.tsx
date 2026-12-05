/**
 * The composer's "+" menu: Upload files · Paste text · From library (n).
 * Uses the shared `Menu` primitive (keyboard, RTL arrows, Esc, focus restore).
 */
import { ClipboardPaste, Library, Plus, Upload } from "lucide-react";
import type { JSX } from "react";
import { useI18n } from "../../i18n";
import { IconButton, Menu, type MenuEntry } from "../ui";

export type AttachMenuProps = {
  /** Files in the library (the "From library" count; disabled when 0). */
  libraryCount: number;
  onUpload: () => void;
  onPaste: () => void;
  onLibrary: () => void;
};

export function AttachMenu({ libraryCount, onUpload, onPaste, onLibrary }: AttachMenuProps): JSX.Element {
  const { t } = useI18n();
  const items: MenuEntry[] = [
    { id: "upload", label: t("composer.attach.upload"), icon: <Upload size={14} />, onSelect: onUpload },
    { id: "paste", label: t("composer.attach.paste"), icon: <ClipboardPaste size={14} />, onSelect: onPaste },
    "separator",
    {
      id: "library",
      label: t("composer.attach.library", { count: libraryCount }),
      icon: <Library size={14} />,
      onSelect: onLibrary,
      disabled: libraryCount === 0,
    },
  ];
  return (
    <Menu
      label={t("common.attach")}
      align="start"
      items={items}
      trigger={(props) => (
        <IconButton {...props} label={t("common.attach")} icon={<Plus size={16} />} className="cv-composer__attach" />
      )}
    />
  );
}
