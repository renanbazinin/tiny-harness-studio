/** What the gallery and the page shell say about a demo. Each demo exports one from its meta.ts. */
export type Audience = "business" | "personal" | "fun" | "access";

export type DemoMeta = {
  /** The folder name and the route: #/<slug>. */
  slug: string;
  title: string;
  /** One sentence: what it does for whom. */
  tagline: string;
  audience: Audience;
  /** A lucide-react icon name the gallery knows (see gallery.tsx ICONS). */
  icon: string;
  /** Why a free, private model inside the page is what makes this possible. */
  whyLocal: string;
  /** The small language job the model does in one call. */
  modelJob: string;
  /** What code does exactly, and guarantees. */
  codeJob: string;
  /** What exists already, and what is new here. */
  newHere: string;
  /**
   * "works": with a real model loaded, every step is real. "mock": parts are staged to show what
   * would happen (the page says which).
   */
  status: "works" | "mock";
};

export const AUDIENCE_LABEL: Record<Audience, string> = {
  business: "Small business",
  personal: "Private life",
  fun: "Fun",
  access: "Access and language",
};
