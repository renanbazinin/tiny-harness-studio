/**
 * Markdown images never load (spec §7 Safety, critique render#1): an attached file could make the
 * model write an image URL that carries document text, and the browser would fetch it silently.
 * Instead an inert chip shows the alt text and the host; it is a link that opens the image in a new
 * tab only when clicked. Without a usable URL (relative, data:, javascript:) it is plain text.
 */
import { ImageOff, Image as ImageIcon } from "lucide-react";
import type { JSX } from "react";
import { useI18n } from "../../i18n";
import { isolate } from "../../lib/bidi";
import { truncateGraphemes } from "./graphemes";

const MAX_ALT = 60;

function hostOf(src: string | undefined): string {
  if (!src || !/^https?:\/\//i.test(src)) return "";
  try {
    return new URL(src).hostname;
  } catch {
    return "";
  }
}

export function ImageChip({ src, alt }: { src?: string; alt?: string }): JSX.Element {
  const { t } = useI18n();
  const written = (alt ?? "").trim();
  const name = truncateGraphemes(written || t("markdown.image.label"), MAX_ALT);
  const host = hostOf(src);
  if (src && host) {
    return (
      <a
        className="md-img-chip"
        href={src}
        target="_blank"
        rel="noopener noreferrer"
        referrerPolicy="no-referrer"
        title={t("markdown.image.privacy")}
        aria-label={t("markdown.image.open", { name: `${name} · ${host}` })}
      >
        <ImageIcon size={14} aria-hidden="true" className="md-img-chip__icon" />
        <bdi dir="auto" className="md-img-chip__alt">
          {name}
        </bdi>
        <span className="md-img-chip__host" dir="ltr">
          {host}
        </span>
      </a>
    );
  }
  return (
    <span className="md-img-chip md-img-chip--blocked" title={t("markdown.image.blocked", { name: isolate(name) })}>
      <ImageOff size={14} aria-hidden="true" className="md-img-chip__icon" />
      <bdi dir="auto" className="md-img-chip__alt">
        {name}
      </bdi>
    </span>
  );
}
