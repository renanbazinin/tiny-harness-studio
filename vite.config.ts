import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { cardPaths } from "./acceptance/scoreCard";

const base = process.env.VITE_BASE_PATH || "/";

/** The largest score card the dev server takes (a card is a few hundred kB at most). */
const MAX_CARD_CHARACTERS = 20_000_000;

/**
 * Dev server only: saves the acceptance runner's score cards (acceptance/README.md). A card POSTed
 * to /__acceptance/score is written to acceptance/scores/<model-slug>/<ISO time>.json and to
 * latest.json next to it.
 */
function acceptanceScores(): Plugin {
  return {
    name: "acceptance-scores",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!(req.url ?? "").split("?")[0]?.endsWith("/__acceptance/score")) return next();
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.end("POST a score card.");
          return;
        }
        // This runs before Vite's CORS and host checks. A JSON body needs a CORS preflight from a
        // page on another site, and the preflight gets the 405 above: other sites cannot write here.
        if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) {
          res.statusCode = 415;
          res.end("Send the score card as application/json.");
          return;
        }
        let body = "";
        req.setEncoding("utf8");
        req.on("data", (chunk: string) => {
          body += chunk;
          if (body.length > MAX_CARD_CHARACTERS) req.destroy();
        });
        req.on("end", () => {
          try {
            const card = JSON.parse(body);
            const paths = cardPaths(card);
            const scores = resolve(server.config.root, "acceptance", "scores");
            const file = resolve(server.config.root, paths.file);
            if (!file.startsWith(scores + sep)) throw new Error(`Not under acceptance/scores: ${paths.file}`);
            const text = `${JSON.stringify(card, null, 2)}\n`;
            mkdirSync(dirname(file), { recursive: true });
            writeFileSync(file, text);
            writeFileSync(resolve(server.config.root, paths.latest), text);
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ saved: paths.file }));
          } catch (err) {
            res.statusCode = 400;
            res.end(err instanceof Error ? err.message : String(err));
          }
        });
      });
    },
  };
}

export default defineConfig({
  base,
  plugins: [react(), acceptanceScores()],
  worker: {
    format: "es",
  },
  optimizeDeps: {
    exclude: ["@mlc-ai/web-llm", "keyhole-harness"],
  },
  build: {
    target: "es2022",
  },
});
