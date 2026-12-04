## Outage summary

The outage on **2026-03-14** was caused by the primary database `pg-prod-eu-01` running out of connections after the 14:02 deploy (prod-outage.log L12).

**Timeline**

* **14:02** – Deploy `v2.31.0` rolled out to all regions (prod-outage.log L8).
* **14:05** – Connection pool exhausted; requests fail with `ECONNREFUSED` (prod-outage.log L12–L18).
* **14:11** – Automatic failover to `pg-prod-eu-02` (prod-outage.log, lines 31-33).
* **14:26** – Error rate back below 1% (prod-outage.log L57).

Root cause
---
The deploy raised `max_pool_size` from 20 to 200 per pod, so 40 pods asked for 8,000 connections while the database allows 2,000 (architecture-handbook.md L44).

| Metric | Before | During | After |
|---|---:|---:|---:|
| Error rate | 0.2% | 38.5% | 0.4% |
| p95 latency | 180 ms | 9,400 ms | 210 ms |
| Active connections | 820 | 2,000 | 760 |

**Recommendations:**

1. Cap the pool size per pod in the Helm chart.
2. Add an alert when connections pass 80% of `max_connections`.
3. Rehearse the failover runbook every quarter.

Let me know if you want the exact log lines for the failover.
