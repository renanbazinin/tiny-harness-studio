/** The front page: the ten demos, and what a free, private model in a web page changes. */
import {
  CalendarDays,
  EyeOff,
  Fish,
  HandCoins,
  Languages,
  Milestone,
  Scale,
  ScanEye,
  Sparkles,
  Speech,
  Users,
  type LucideIcon,
} from "lucide-react";
import { EngineBar, EngineMeter } from "./kit/EngineBar.js";
import { AUDIENCE_LABEL, type Audience } from "./kit/meta.js";
import { DEMOS } from "./registry.js";

const ICONS: Record<string, LucideIcon> = {
  CalendarDays,
  EyeOff,
  Fish,
  HandCoins,
  Languages,
  Milestone,
  Scale,
  ScanEye,
  Speech,
  Users,
};

const ORDER: Audience[] = ["business", "personal", "access", "fun"];

/** What holds when the model runs in the tab. With "your own server" the text goes to that server. */
const PROPERTIES = [
  "No API bill per call",
  "In-browser model: nothing leaves the tab",
  "Works offline after one download",
  "No account, no server of ours",
  "Runs on the visitor's own device",
];

export function Gallery() {
  return (
    <div className="kit-page">
      <header className="kit-top">
        <span className="kit-back">TinyHarness Studio · use cases</span>
        <EngineBar />
      </header>
      <div className="gal-hero">
        <h1>Ten things a free, private model in a web page can do</h1>
        <p>
          Each demo gives a small model one tiny language job at a time, and leaves everything that must be right
          (sums, dates, prices, rules, citations) to code. They open with a scripted stand-in (hand-written rules
          in place of the model), so they run at once with no download. Pick a real model in the pill at the top
          right to see real replies.
        </p>
        <div className="gal-props">
          {PROPERTIES.map((text) => (
            <span key={text} className="badge badge-quiet">
              {text}
            </span>
          ))}
        </div>
      </div>
      {ORDER.map((audience) => {
        const entries = DEMOS.filter((entry) => entry.meta.audience === audience);
        if (entries.length === 0) return null;
        return (
          <section key={audience}>
            <h2 className="gal-section">{AUDIENCE_LABEL[audience]}</h2>
            <div className="gal-grid">
              {entries.map(({ meta }) => {
                const Icon = ICONS[meta.icon] ?? Sparkles;
                return (
                  <a key={meta.slug} className="gal-card" href={`#/${meta.slug}`}>
                    <div className="gal-card-top">
                      <span className="gal-card-icon">
                        <Icon size={18} aria-hidden />
                      </span>
                      <span className={`badge kit-aud-${meta.audience}`}>{AUDIENCE_LABEL[meta.audience]}</span>
                      {meta.status === "mock" ? <span className="badge badge-amber">Partly staged</span> : null}
                      <span className="gal-card-num mono">
                        {String(DEMOS.findIndex((entry) => entry.meta.slug === meta.slug) + 1).padStart(2, "0")}
                      </span>
                    </div>
                    <h2>{meta.title}</h2>
                    <p>{meta.tagline}</p>
                    <div className="gal-card-new">
                      <strong>What differs:</strong> {meta.newHere}
                    </div>
                  </a>
                );
              })}
            </div>
          </section>
        );
      })}
      <footer className="kit-foot">
        <EngineMeter />
        <span>
          Built on <a href="https://github.com/renanbazinin/keyhole-harness">keyhole-harness</a>. No server of ours.
        </span>
      </footer>
    </div>
  );
}
