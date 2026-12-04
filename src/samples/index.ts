import { estimateTokens } from "../harness/tokens.js";

export type SampleFileSpec = {
  id: string;
  name: string;
  mimeType: string;
  description: string;
  text: string;
  estimatedTokens: number;
  lines: number;
  expectedPlacement: "inline" | "card";
};

/** Deterministic Mulberry32 PRNG for reproducible sample files. */
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function pad3(n: number): string {
  return String(n).padStart(3, "0");
}

function formatIso(baseMs: number, offsetSec: number, ms = 0): string {
  const d = new Date(baseMs + offsetSec * 1000 + ms);
  return d.toISOString();
}

/**
 * Generates `prod-outage.log` (~45,000 tokens, >5K -> Harness Card).
 * Contains microservices INFO/WARN traffic, repeated ERROR timeouts for grouping,
 * a buried FATAL primary PostgreSQL failover + root cause, and a post-recovery tail.
 */
function generateProdOutageLog(): string {
  const rng = createRng(20261118);
  const baseMs = Date.parse("2026-11-18T02:00:00.000Z");
  const lines: string[] = [];

  const services = ["api-gateway", "checkout-svc", "auth-proxy", "inventory-worker", "ledger-sync"];
  const regions = ["eu-west-1a", "eu-west-1b", "eu-west-1c"];
  const endpoints = ["/v2/orders", "/v2/payments/authorize", "/v2/cart/sync", "/v2/inventory/reserve", "/v2/session/verify"];

  // ~560 lines produces ~45,000 weighted tokens (timestamps/IPs/IDs are digit-dense).
  const totalLines = 560;
  let offsetSec = 0;

  for (let i = 0; i < totalLines; i++) {
    offsetSec += 1 + Math.floor(rng() * 5);
    const ts = formatIso(baseMs, offsetSec, Math.floor(rng() * 999));
    const svc = services[i % services.length]!;
    const az = regions[i % regions.length]!;
    const ep = endpoints[i % endpoints.length]!;
    const reqId = `0x${(0x100000000000 + Math.floor(rng() * 0xefffffffffff)).toString(16)}`;
    const ordId = `ord_${10000 + Math.floor(rng() * 89999)}`;
    const sessId = `sess_${100000 + Math.floor(rng() * 899999)}`;
    const nodeOctet = 10 + (i % 14);
    const latency = 18 + Math.floor(rng() * 95);

    // Buried FATAL primary DB failover + recovery timeline around lines 366..373
    if (i === 365) {
      lines.push(
        `${ts} WARN [db-router] az=${az} pool=pg-primary-rw active=198/200 waiting=47 msg="Connection pool saturated; query queue depth rising"`,
      );
      continue;
    }
    if (i === 366) {
      lines.push(
        `${ts} ERROR [db-health] node=pg-prod-eu-01 ip=10.24.4.11:5432 rtt_ms=12400 msg="Heartbeat probe missed 3 consecutive intervals"`,
      );
      continue;
    }
    if (i === 367) {
      lines.push(
        `${ts} FATAL [db-router] incident=INC-4921 node=pg-prod-eu-01 replication_lag_ms=48200 threshold_ms=10000 msg="Primary PostgreSQL node pg-prod-eu-01 lost quorum: NVMe controller firmware stall on /dev/nvme0n1 caused fsync stall"`,
      );
      continue;
    }
    if (i === 368) {
      lines.push(
        `${ts} WARN [patroni-leader] incident=INC-4921 action=fence_old_primary target=pg-prod-eu-01 msg="STONITH fence issued via IPMI; demoting stalled primary"`,
      );
      continue;
    }
    if (i === 369) {
      lines.push(
        `${ts} INFO [patroni-leader] incident=INC-4921 action=promote_standby candidate=pg-prod-eu-02 wal_lsn=84/F3A01920 msg="Promoted standby pg-prod-eu-02 to new primary in 11.4s"`,
      );
      continue;
    }
    if (i === 370) {
      lines.push(
        `${ts} INFO [pgbouncer] incident=INC-4921 pool=pg-primary-rw target=pg-prod-eu-02:5432 drained=198 msg="Drained stale sockets and switched write VIP to pg-prod-eu-02"`,
      );
      continue;
    }
    if (i === 371) {
      lines.push(
        `${ts} INFO [circuit-breaker] incident=INC-4921 service=payment-svc state=CLOSED error_rate=0.004 msg="Circuit breaker closed after 30 consecutive healthy DB writes"`,
      );
      continue;
    }
    if (i === 372) {
      lines.push(
        `${ts} INFO [incident-bot] incident=INC-4921 status=MITIGATED recovery_seconds=43 msg="Full service recovery confirmed on pg-prod-eu-02; p99 latency returned to 41ms"`,
      );
      continue;
    }

    // Tail lines: clean post-recovery status
    if (i >= totalLines - 6) {
      if (i === totalLines - 1) {
        lines.push(
          `${ts} INFO [cluster-audit] az=eu-west-1a primary=pg-prod-eu-02 replication_lag_ms=3 open_incidents=0 status=RECOVERED msg="Post-incident steady state verified; all SLOs green"`,
        );
      } else {
        lines.push(
          `${ts} INFO [${svc}] az=${az} req=${reqId} route=${ep} status=200 latency_ms=${19 + (i % 15)} pool_used=24/200 msg="Request completed normally"`,
        );
      }
      continue;
    }

    // Elevated incident window between lines 315 and 385
    const inIncidentWindow = i >= 315 && i <= 385;
    const roll = rng();

    if ((inIncidentWindow && roll < 0.42) || (!inIncidentWindow && roll < 0.08)) {
      const errorKind = i % 3;
      if (errorKind === 0) {
        lines.push(
          `${ts} ERROR [${svc}] az=${az} req=${reqId} upstream=10.24.8.${nodeOctet}:8443 timeout_ms=${2500 + (i % 7) * 500} msg="Upstream timeout connecting to payment-svc at 10.24.8.${nodeOctet}:8443"`,
        );
      } else if (errorKind === 1) {
        lines.push(
          `${ts} ERROR [auth-proxy] az=${az} req=${reqId} key=${sessId} timeout_ms=${800 + (i % 5) * 150} msg="Redis read timeout waiting for session key ${sessId}"`,
        );
      } else {
        lines.push(
          `${ts} ERROR [checkout-svc] az=${az} req=${reqId} order=${ordId} attempts=3 msg="Retry budget exhausted for order ${ordId} against pg-primary-rw"`,
        );
      }
    } else if ((inIncidentWindow && roll < 0.68) || (!inIncidentWindow && roll < 0.16)) {
      lines.push(
        `${ts} WARN [${svc}] az=${az} req=${reqId} route=${ep} latency_ms=${420 + Math.floor(rng() * 880)} queue_depth=${12 + (i % 35)} msg="Slow downstream response detected"`,
      );
    } else {
      lines.push(
        `${ts} INFO [${svc}] az=${az} req=${reqId} route=${ep} status=200 latency_ms=${latency} bytes=${512 + (i % 8) * 128} msg="Handled request cleanly"`,
      );
    }
  }

  return lines.join("\n");
}

/**
 * Generates `sales-2026.csv` (~25,000 tokens, >5K -> Harness Card).
 * 1,240 deterministic rows for exact `aggregate_table` verification.
 */
function generateSalesCsv(): string {
  const rng = createRng(20260401);
  const regions = ["North America", "Europe", "APAC", "LATAM"] as const;
  const quarters = ["Q1", "Q2", "Q3", "Q4"] as const;
  const products = [
    { name: "EdgeGateway", price: 420 },
    { name: "VectorCache", price: 290 },
    { name: "HarnessPro", price: 650 },
    { name: "StreamCore", price: 180 },
  ] as const;
  const channels = ["Direct", "Partner", "Self-Serve"] as const;

  const lines: string[] = [
    "order_id,region,quarter,product,units,revenue,channel",
  ];

  const rowCount = 1220;
  for (let i = 1; i <= rowCount; i++) {
    const region = regions[i % regions.length]!;
    const quarterIdx = Math.floor((i - 1) / (rowCount / 4)) % 4;
    const quarter = quarters[quarterIdx]!;
    const product = products[(i + Math.floor(rng() * 4)) % products.length]!;
    const units = 1 + Math.floor(rng() * 14);
    const revenue = units * product.price;
    const channel = channels[(i + units) % channels.length]!;
    const orderId = `O${i}`;

    lines.push(
      `${orderId},${region},${quarter},${product.name},${units},${revenue},${channel}`,
    );
  }

  return lines.join("\n");
}

/**
 * Generates `architecture-handbook.md` (~18,000 tokens, >5K -> Harness Card).
 * Multi-chapter technical specification with headings and specific buried SLO,
 * rate-limit, and retry constraints.
 */
function generateArchitectureHandbook(): string {
  const sections: string[] = [];

  sections.push(`# Atlas Distributed Platform — Architecture Handbook (v4.2)

Document Status: Approved Production Specification
Owner: Core Platform Architecture Group
Last Updated: 2026-10-12

This handbook defines the service topology, storage contracts, reliability SLOs, rate limiting, retry semantics, observability standards, and operational runbooks for the Atlas Distributed Platform.`);

  sections.push(`## 1. System Overview & Control Plane

Atlas serves multi-tenant real-time inference, ingestion, and analytical workloads across three active availability zones per region (\`eu-west-1\`, \`us-east-1\`, \`ap-southeast-1\`). Every stateless edge service communicates over mutual TLS (mTLS 1.3) using gRPC with Protobuf v3 schemas and strict deadline propagation.

### 1.1 Core Services
- **api-gateway**: Envoy-based L7 ingress performing JWT verification, tenant routing, and token-bucket rate enforcement.
- **checkout-svc**: Transactional order coordinator backed by PostgreSQL serializable isolation and outbox event publishing.
- **payment-svc**: Idempotent payment gateway adapter isolating third-party acquirer latency behind adaptive circuit breakers.
- **auth-proxy**: Low-latency session resolver backed by clustered Redis with read-through fallback to the identity store.
- **ledger-sync**: Asynchronous double-entry reconciliation consumer reading from Kafka topic \`atlas.ledger.events.v2\`.

### 1.2 Request Lifecycle
1. Client sends HTTPS/2 request to Edge Anycast VIP.
2. \`api-gateway\` validates the OAuth2 bearer token against cached JWKS keys (rotated every 6 hours, 24-hour grace overlap).
3. Request enters tenant admission control and receives an \`X-Atlas-Trace-Id\` header plus a 1,500ms default deadline budget.
4. Downstream RPCs subtract elapsed transport time from the remaining deadline before issuing sub-calls.
5. Responses emit structured audit telemetry and Prometheus histogram observations before connection release.`);

  // Add rich architectural detail across chapters to reach ~18K tokens cleanly
  const subsystems = [
    {
      num: "2",
      title: "Service Mesh, Ingress & Traffic Management",
      intro:
        "All east-west traffic traverses the Envoy sidecar mesh with automatic SPIFFE workload identities. Direct pod-to-pod plaintext connections are blocked by Cilium NetworkPolicy rules at the kernel eBPF layer.",
      topics: [
        "mTLS Certificate Rotation & Trust Bundles",
        "Locality-Weighted Load Balancing & Outlier Detection",
        "Canary Traffic Splitting & Shadow Mirroring",
        "Header Propagation & Baggage Constraints",
        "gRPC Keepalive, Flow Control & Connection Draining",
        "Ingress TLS Termination & Cipher Suite Policy",
      ],
    },
    {
      num: "3",
      title: "Storage Engine, Replication & Failover",
      intro:
        "Durable state is partitioned between primary PostgreSQL clusters (managed by Patroni + etcd consensus) and ephemeral Redis session shards. Cross-AZ synchronous WAL replication guarantees zero committed transaction loss during single-AZ faults.",
      topics: [
        "PostgreSQL Primary-Standby WAL Streaming & Quorum Commit",
        "PgBouncer Transaction Pooling & Prepared Statement Rules",
        "Automated Patroni Leader Election & STONITH Fencing",
        "NVMe I/O Latency Watchdogs & Disk Stall Detection",
        "Redis Cluster Hash Slots, AOF Persistence & Eviction Policy",
        "Point-in-Time Recovery (PITR) & Automated Backup Verification",
      ],
    },
  ];

  for (const sub of subsystems) {
    const parts: string[] = [`## ${sub.num}. ${sub.title}\n\n${sub.intro}`];
    sub.topics.forEach((topic, idx) => {
      parts.push(`### ${sub.num}.${idx + 1} ${topic}

In production clusters, ${topic.toLowerCase()} is enforced via declarative GitOps manifests validated in CI prior to rollout. Operators must never mutate live cluster configuration out-of-band without filing an emergency change record.

Key operational invariants for ${topic}:
- Configuration drift detection runs every 60 seconds via ArgoCD reconciliation loops with automated Slack alerting on divergence.
- All stateful nodes export kernel block-device queues, socket buffer occupancy, and per-tenant CPU throttling metrics at 10-second scrape granularity.
- Connection pools enforce strict upper bounds so a single stalled shard cannot exhaust file descriptors across healthy worker processes.
- Health probes distinguish liveness (process deadlock requiring container restart) from readiness (dependency saturation requiring traffic shedding).
- Every schema or protocol revision maintains backward wire compatibility across at least two minor releases (N and N-1) to enable zero-downtime rolling upgrades.

\`\`\`yaml
atlasPolicy:
  subsystem: "${topic.toLowerCase().replace(/[^a-z0-9]+/g, "-")}"
  reconcileIntervalSeconds: 60
  strictValidation: true
  maxSkewSeconds: 5
  auditTrail: required
\`\`\``);
    });
    sections.push(parts.join("\n\n"));
  }

  // Chapter 4: Buried concrete SLOs, Rate Limits, and Retry Policies
  sections.push(`## 4. Reliability, SLOs, Rate Limits & Retry Policy

This section defines the authoritative numerical reliability contracts for Atlas v4.2. All client SDKs and gateway policies MUST adhere to these exact limits.

### 4.1 Service Level Objectives (SLOs)
| Tier / Operation | Monthly Availability SLO | Latency Target (p99) | Error Budget (30d) |
| --- | --- | --- | --- |
| Tier-0 Core Read APIs | 99.95% | p99 <= 180ms | 21.6 minutes |
| Tier-0 Mutating Write APIs | 99.95% | p99 <= 420ms | 21.6 minutes |
| Async Event Pipeline | 99.90% | end-to-end <= 5,000ms | 43.2 minutes |
| Batch Export & Reporting | 99.50% | completion <= 15 minutes | 3.6 hours |

### 4.2 Tenant Rate Limits
- **Standard Tenant Quota**: \`1,200 req/min\` sustained per tenant ID, enforced via distributed Redis token bucket at \`api-gateway\`.
- **Burst Allowance**: Up to \`150\` concurrent burst tokens above the sustained rate within any 10-second window.
- **Enterprise Dedicated Quota**: \`12,000 req/min\` sustained with \`1,500\` burst tokens (requires signed capacity addendum).
- **Rate-Limit Response Contract**: Exceeded requests immediately return HTTP \`429 Too Many Requests\` with \`Retry-After\` header (in integer seconds) and \`X-RateLimit-Remaining: 0\`.

### 4.3 Client & Inter-Service Retry Constraints
- **Maximum Retry Attempts**: \`3\` retries after the initial attempt (4 total executions maximum).
- **Backoff Schedule**: Exponential backoff starting at \`250ms\` base delay, multiplied by \`2^attempt\`, capped at \`4,000ms\` maximum single delay.
- **Jitter Requirement**: Full equal-jitter of \`±25%\` MUST be applied to every retry delay to prevent thundering-herd synchronized waves.
- **Retryable Status Codes**: Retry ONLY on HTTP \`408\`, \`429\`, \`502\`, \`503\`, \`504\`, or transient TCP connect reset before request body transmission. Never retry \`400\`, \`401\`, \`403\`, \`404\`, or \`422\`.
- **Idempotency Keys**: All mutating \`POST\`/\`PUT\` requests MUST include \`Idempotency-Key\` (UUIDv4), retained by \`checkout-svc\` and \`payment-svc\` for \`24 hours\`.
- **Circuit Breaker Trip Threshold**: Open circuit for \`30 seconds\` when rolling 20-request failure rate exceeds \`50%\` or consecutive timeouts reach \`10\`.`);

  // Chapters 5-7: Observability, Security, Deployment
  const trailing = [
    {
      num: "5",
      title: "Observability, Tracing & Incident Runbooks",
      topics: [
        "OpenTelemetry Span Conventions & Sampling Rates",
        "Structured JSON Logging & PII Redaction Filters",
        "Alert Severity Matrix (SEV-1 through SEV-4)",
        "Database Quorum Loss & Failover Verification Checklist",
        "Post-Incident Blameless Review & Action Item SLA",
      ],
    },
    {
      num: "6",
      title: "Security, Identity & Data Governance",
      topics: [
        "OAuth2 Scopes, Tenant Isolation & Row-Level Security",
        "Envelope Encryption with KMS & Key Rotation",
        "Webhook HMAC-SHA256 Signature Verification",
        "Audit Log Immutability & 7-Year Retention Archive",
        "Vulnerability Disclosure & Dependency Patch Windows",
      ],
    },
    {
      num: "7",
      title: "Deployment, Progressive Delivery & Rollback",
      topics: [
        "Immutable Container Artifacts & SBOM Attestation",
        "Blue-Green Database Migrations (Expand/Contract Pattern)",
        "Automated Canary Rollback Gates on Error Budget Burn",
        "Feature Flag Kill Switches & Degradation Modes",
        "Disaster Recovery GameDay Cadence & RPO/RTO Audits",
      ],
    },
  ];

  for (const sec of trailing) {
    const parts: string[] = [`## ${sec.num}. ${sec.title}`];
    sec.topics.forEach((topic, idx) => {
      parts.push(`### ${sec.num}.${idx + 1} ${topic}

Every engineering team operating services on Atlas is responsible for maintaining automated compliance checks for ${topic.toLowerCase()}. Deviations require written sign-off from the Staff Architecture Review Board and expire automatically after 90 days.

Standard verification requirements:
1. Automated synthetic probes validate end-to-end behavior in staging and canary rings before promoting traffic past 5%.
2. Dashboards track baseline latency distributions (p50, p95, p99), saturation ratios, and error classifications segmented by tenant tier.
3. Runbooks list exact diagnostic commands, rollback toggles, escalation contacts, and safe blast-radius boundaries.
4. Quarterly game-day drills inject controlled faults (packet loss, clock skew, primary node stall, Redis eviction storm) to confirm recovery automation behaves within documented bounds.
5. All telemetry fields follow canonical snake_case naming (\`trace_id\`, \`tenant_id\`, \`service_name\`, \`status_code\`, \`duration_ms\`) so cross-service log correlation remains deterministic during incident triage.`);
    });
    sections.push(parts.join("\n\n"));
  }

  // Pad with detailed Architecture Decision Records (ADRs) so total size hits ~18,000 tokens
  const adrs = [
    ["ADR-014", "Adopt PgBouncer Transaction Pooling Over Session Pooling", "Reduces primary PostgreSQL backend memory footprint by 78% under bursty microservice fanout."],
    ["ADR-019", "Enforce Client-Side Jittered Backoff with Deadline Propagation", "Prevents cascading retry storms during downstream brownouts while bounding tail latency."],
    ["ADR-023", "Isolate Analytical Table Scans From OLTP Primary Replicas", "Routes heavy CSV/reporting queries to dedicated read replicas with 30-second statement timeouts."],
    ["ADR-027", "Mandate Idempotency Keys on All Financial Mutation Endpoints", "Eliminates duplicate charges during client network drops and gateway 504 retries."],
    ["ADR-031", "Standardize Structured Error Classification Across Gateway Adapters", "Distinguishes context overflow, rate limits, quota exhaustion, auth failure, and upstream timeouts."],
    ["ADR-035", "Replace Ad-Hoc Log Grep Scripts With Template-Grouped Incident Profiles", "Normalizes IPs, UUIDs, and numeric latencies into canonical shapes for rapid triage."],
    ["ADR-038", "Adopt Zero-Trust SPIFFE Workload Identities Across All Regions", "Eliminates static long-lived service API keys between internal microservices."],
    ["ADR-042", "Use Deterministic Stand-In Masking for Long Agent Tool Histories", "Preserves cited line ranges and exact counts without lossy LLM summarization."],
  ] as const;

  const adrLines: string[] = ["## 8. Appendix — Architecture Decision Records (ADRs)"];
  for (const [id, title, summary] of adrs) {
    adrLines.push(`### ${id}: ${title}

- **Decision**: ${summary}
- **Context**: As request volume grew past 40,000 RPS across multi-AZ clusters, uncoordinated retries, unbounded connection pools, and opaque failure modes caused correlated incidents.
- **Consequences**: All service teams adopt shared client middleware, automated CI policy checks, and standardized runbook instrumentation. Operational overhead drops while p99 tail predictability improves under 3x traffic spikes.
- **Verification**: Validated through chaos engineering fault injection in \`staging-eu-west-1\` and continuous production canary telemetry.`);
  }
  sections.push(adrLines.join("\n\n"));

  // Expand ADR notes slightly if needed to ensure ~18K tokens
  const doc = sections.join("\n\n");
  const currentTokens = estimateTokens(doc);
  if (currentTokens < 16500) {
    const appendixRows: string[] = [
      "## 9. Appendix — Service Port, Timeout & Budget Matrix",
      "| Service | Protocol | Port | Connect Timeout | Request Timeout | Max Retries | Circuit Breaker | Owner Team |",
      "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ];
    const svcNames = [
      "api-gateway",
      "auth-proxy",
      "checkout-svc",
      "payment-svc",
      "inventory-worker",
      "ledger-sync",
      "billing-aggregator",
      "notification-hub",
      "search-indexer",
      "audit-collector",
      "rate-limiter",
      "feature-flags",
      "tenant-registry",
      "quota-enforcer",
      "webhook-dispatcher",
      "report-exporter",
      "stream-ingestor",
      "cache-warmer",
      "key-rotator",
      "health-sentinel",
    ];
    for (let r = 0; r < 140; r++) {
      const s = svcNames[r % svcNames.length]!;
      const shard = pad3(r + 1);
      appendixRows.push(
        `| ${s}-v${(r % 3) + 1}-${shard} | gRPC/mTLS | ${8000 + (r % 50)} | ${150 + (r % 4) * 50}ms | ${1200 + (r % 6) * 300}ms | 3 | 50%/30s | platform-core-${(r % 4) + 1} |`,
      );
    }
    return `${doc}\n\n${appendixRows.join("\n")}`;
  }
  return doc;
}

/**
 * Generates `tiny-note.txt` (~380 tokens, <=5K -> Inline!).
 * Short release note demonstrating inline placement below the 5,000-token threshold.
 */
function generateTinyNote(): string {
  return [
    "TinyHarness Studio — Release Note v2.14.0",
    "Date: 2026-11-28",
    "Environment: Browser-Native Local AI Studio (Production)",
    "On-Call Owner: SRE-Platform / Maya Chen (maya.chen@atlas.example)",
    "Rollback Flag: FF_HARNESS_V2=false (reverts context planner to legacy mode)",
    "",
    "Summary of Changes:",
    "1. Lowered the default inline document threshold to 5,000 tokens so short notes and configs stay directly in the prompt while larger logs, CSV tables, and technical handbooks automatically switch to compact Harness Cards (~200-350 tokens each) paired with search, read, and exact aggregation tools.",
    "2. Added isolated Blob Web Worker JS Sandbox execution (run_js_sandbox) with a hard 2-second timeout and zero DOM or network access.",
    "3. Enabled deterministic stand-in masking after 2 full tool rounds, repeated-call pointer deduplication, and automatic (filename Lnnn) citation verification against tool evidence.",
    "4. Verified all Tier-0 service budgets remain within the 8,192-token small-model context window with at least 2,048 tokens reserved for generation.",
    "",
    "Deployment Window: Saturday 03:00-03:20 UTC (zero downtime, client-side static bundle).",
    "Next Maintenance: 2026-12-05 — WebGPU shader cache warm-up optimization for Qwen2.5-3B-Instruct.",
  ].join("\n");
}

function makeSpec(
  id: string,
  name: string,
  mimeType: string,
  description: string,
  text: string,
): SampleFileSpec {
  const estimatedTokens = estimateTokens(text);
  const lines = text.split("\n").length;
  return {
    id,
    name,
    mimeType,
    description,
    text,
    estimatedTokens,
    lines,
    expectedPlacement: estimatedTokens <= 5_000 ? "inline" : "card",
  };
}

/**
 * Ids of the sample documents, in `buildSampleFiles` order, for code that only needs to recognise
 * them: building the files generates about 200,000 characters of text.
 */
export const SAMPLE_FILE_IDS: readonly string[] = [
  "sample-prod-outage",
  "sample-sales-2026",
  "sample-arch-handbook",
  "sample-tiny-note",
];

/**
 * Builds the 4 deterministic sample documents demonstrating the 5,000-token
 * inline-vs-card split across logs, CSV tables, Markdown handbooks, and short notes.
 */
export function buildSampleFiles(): SampleFileSpec[] {
  return [
    makeSpec(
      "sample-prod-outage",
      "prod-outage.log",
      "text/plain",
      "Microservices outage log (~45K tokens) with ERROR noise and a buried FATAL primary DB failover.",
      generateProdOutageLog(),
    ),
    makeSpec(
      "sample-sales-2026",
      "sales-2026.csv",
      "text/csv",
      "1,240-row 2026 regional & product sales table (~25K tokens) for exact SQL-free CSV aggregation.",
      generateSalesCsv(),
    ),
    makeSpec(
      "sample-arch-handbook",
      "architecture-handbook.md",
      "text/markdown",
      "Multi-chapter Atlas Platform technical handbook (~18K tokens) with buried SLO, rate-limit, and retry specs.",
      generateArchitectureHandbook(),
    ),
    makeSpec(
      "sample-tiny-note",
      "tiny-note.txt",
      "text/plain",
      "Short release note (~380 tokens, <=5K) sent INLINE alongside large Harness Cards.",
      generateTinyNote(),
    ),
  ];
}
