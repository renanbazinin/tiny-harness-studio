/** The ten demos, in gallery order. A demo's page code is loaded when its route opens. */
import { lazy, type ComponentType, type LazyExoticComponent } from "react";
import type { DemoMeta } from "./kit/meta.js";
import { meta as skimTest } from "./skim-test/meta.js";
import { meta as haggle } from "./haggle/meta.js";
import { meta as rota } from "./rota/meta.js";
import { meta as quietCaseworker } from "./quiet-caseworker/meta.js";
import { meta as showOnly } from "./show-only/meta.js";
import { meta as paperTrail } from "./paper-trail/meta.js";
import { meta as safenote } from "./safenote/meta.js";
import { meta as sayItForMe } from "./say-it-for-me/meta.js";
import { meta as goldfishGuard } from "./goldfish-guard/meta.js";
import { meta as hundredRobots } from "./hundred-robots/meta.js";

export type DemoEntry = { meta: DemoMeta; Component: LazyExoticComponent<ComponentType> };

export const DEMOS: readonly DemoEntry[] = [
  { meta: skimTest, Component: lazy(() => import("./skim-test/index.js")) },
  { meta: haggle, Component: lazy(() => import("./haggle/index.js")) },
  { meta: rota, Component: lazy(() => import("./rota/index.js")) },
  { meta: quietCaseworker, Component: lazy(() => import("./quiet-caseworker/index.js")) },
  { meta: showOnly, Component: lazy(() => import("./show-only/index.js")) },
  { meta: paperTrail, Component: lazy(() => import("./paper-trail/index.js")) },
  { meta: safenote, Component: lazy(() => import("./safenote/index.js")) },
  { meta: sayItForMe, Component: lazy(() => import("./say-it-for-me/index.js")) },
  { meta: goldfishGuard, Component: lazy(() => import("./goldfish-guard/index.js")) },
  { meta: hundredRobots, Component: lazy(() => import("./hundred-robots/index.js")) },
];
