import { ArrowUpRight, Search } from "lucide-react";
import { useState } from "react";
import { AppIcon } from "./kit/AppIcon.js";
import { EngineBar, EngineMeter } from "./kit/EngineBar.js";
import { useAppSession } from "./kit/EngineContext.js";
import { ThemeToggle } from "./kit/ThemeToggle.js";
import { AUDIENCE_LABEL, type Audience } from "./kit/meta.js";
import { DEMOS } from "./registry.js";
import "./gallery.css";

const summaries: Record<string, string> = {
  "skim-test": "Test what a hurried reader misses in a notice, then compare a clearer rewrite.",
  haggle: "Bargain with a shopkeeper over six rounds. Find out which tactics lower the price.",
  rota: "Turn a team chat into a weekly schedule and trace each shift back to a message.",
  "quiet-caseworker": "Match a story to a fictional city’s benefit rules and draft a letter.",
  "show-only": "Share proof of income or rent while hiding unrelated bank transactions.",
  "paper-trail": "Build a timeline of requests, promises and delays from a chat export.",
  safenote: "Translate a short note with a phrasebook and review each line before sharing.",
  "say-it-for-me": "Tap a few words, choose a sentence and have your device speak it aloud.",
  "goldfish-guard": "Distract a forgetful vault guard until his orders slip out of memory.",
  "hundred-robots": "Poll a hundred robot personas and guess their most popular answers.",
};
const groups: Audience[] = ["business", "personal", "access", "fun"];

export function Gallery({ embedded = false }: { embedded?: boolean }) {
  const [category, setCategory] = useState<Audience | "all">("all");
  const [query, setQuery] = useState("");
  const { engine } = useAppSession();
  const matches = DEMOS.filter(({meta}) =>
    (category === "all" || category === meta.audience) &&
    [meta.title, summaries[meta.slug], meta.tagline, AUDIENCE_LABEL[meta.audience]].join(" ")
      .toLowerCase().includes(query.trim().toLowerCase())
  );
  return (
    <div className="kit-page gallery">
      {!embedded && <header className="kit-top">
        <strong>TinyHarness Studio</strong>
        <div className="kit-tools"><EngineBar /><ThemeToggle /></div>
      </header>}
      <main>
        <div className="gallery-title">
          <div>
            <h1>Apps</h1>
            <p>{engine.kind === "scripted" ? "Try a built-in sample or choose a model for live replies." : "Use the example data or bring your own."}</p>
          </div>
          <label className="gallery-search">
            <Search size={17} aria-hidden />
            <input type="search" placeholder="Search apps" aria-label="Search apps" value={query}
              onChange={event => setQuery(event.target.value)} />
          </label>
        </div>
        <div className="gallery-filters" role="group" aria-label="Filter by category">
          <button aria-pressed={category === "all"} onClick={() => setCategory("all")}>All apps · {DEMOS.length}</button>
          {groups.map(group => <button key={group} aria-pressed={category === group} onClick={() => setCategory(group)}>
            {AUDIENCE_LABEL[group]}
          </button>)}
        </div>
        <div className="gallery-cards">
          {matches.map(({meta}) => (
            <a className="gallery-card" href={(embedded ? "#/apps/" : "#/") + meta.slug} key={meta.slug}
              data-group={meta.audience} aria-label={meta.title}>
              <div className="gallery-cover">
                <span><AppIcon name={meta.icon} size={28} /></span>
                <ArrowUpRight size={18} aria-hidden />
              </div>
              <h2>{meta.title}</h2>
              <p>{summaries[meta.slug] ?? meta.tagline}</p>
              <small>{AUDIENCE_LABEL[meta.audience]}{meta.status === "mock" && " · Partly staged"}</small>
            </a>
          ))}
        </div>
        {!matches.length && <div className="gallery-empty" role="status">
          No matching apps. <button className="kit-link" onClick={() => { setQuery(""); setCategory("all"); }}>Clear filters</button>
        </div>}
      </main>
      <footer className="kit-foot"><EngineMeter /></footer>
    </div>
  );
}
