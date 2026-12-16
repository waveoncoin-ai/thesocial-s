# The Socials performance and load test

## Test environment

Windows workstation, one Uvicorn backend worker, isolated PostgreSQL 18.7 fixture, and a synthetic catalog. The runner and API shared the workstation and the test used a small database. Some diagnostic runs overlapped unrelated build or test activity. The Vercel proxy, Render instance and Supabase network were outside this local test. Browser images, persistent real Web Push traffic, login traffic from many client networks, and provider queues were outside this workload.

The workload visits catalog pages, adds items, places test orders, resubmits the same checkout key, reads order details, confirms test receipts, then accepts, readies and collects orders and opens notification inboxes. A fixture administrator reads analytics periodically. All purchases concentrate on one test shop. To remove mail providers from load metrics, signed-in fixtures are created through a route that exists only on the isolated test server. Start the test backend with a local PostgreSQL `TEST_DATABASE_URL`, then run the guarded script.

```sh
node scripts/load-test.mjs http://127.0.0.1:8000 10 300 --orders
node scripts/load-test.mjs http://127.0.0.1:8000 200 1800 --orders
```

The script requires a loopback target, a dedicated test-server marker and a local database for that marker. It stops on a high request error rate or an order integrity mismatch. Higher user counts require room for test records. The API routes, marker and fixtures never initiate real UPI payments, send real OTPs or notify real customers during this benchmark.

## Observed results

| Run | Elapsed | Requests | Req/s | Errors | Storefront p95 | Menu p95 | Order p95 | Orders / same-ID retries |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 smoke baseline | 16.10 s | 447 | 27.8 | 0 | 178 ms | 26 ms | 64 ms | 15 / 15 |
| 50 diagnostic | 19.20 s | 2541 | 132.4 | 0 | 192 ms | 142 ms | 96 ms | 85 / 85 |
| 100 diagnostic | 19.45 s | 3766 | 193.7 | 0 | 399 ms | 391 ms | 340 ms | 126 / 126 |
| 200 before cache | 22.56 s | 4278 | 189.6 | 0 | 1037 ms | 956 ms | 907 ms | 160 / 160 |
| 200 after cache | 20.07 s | 6460 | 321.8 | 0 | 338 ms | 325 ms | 510 ms | 220 / 220 |
| 10 five-minute smoke | 301.08 s | 8377 | 27.8 | 0 | 8 ms | 5 ms | 30 ms | 288 / 288 |
| 300 spike diagnostic | 25.56 s | 6635 | 259.6 | 0 | 1083 ms | 1124 ms | 1397 ms | 253 / 253 |

No sampled readback returned an incorrect total, wrong shop or a different ID on retry. The 200-user diagnostic initially failed the 500 ms read p95 targets. After a bounded two-second public catalogue cache and local invalidation, the short 200 run passed the read and order p95 thresholds. The 300-user diagnostic missed both read and order thresholds, so escalation to 500 was stopped. A pass in the local 200-user diagnostic is evidence for the optimisation. Sustained production capacity remains unverified.

The short diagnostic was requested at 18 seconds per tier. In-flight operations accounted for the longer elapsed time. The five-minute 10-user smoke completed with zero unexpected responses. Per-route p50, p95, p99, mean and status counts are in [AUDIT_TEST_RESULTS.json](AUDIT_TEST_RESULTS.json).

## Outstanding performance evidence

| Requirement | Status |
| --- | --- |
| 10 users, five minutes | Passed on isolated local PostgreSQL. |
| 50 users for 10 minutes and 100 users for 15 minutes | Short runs above. Sustained runs not verified. |
| 200 users for 30 minutes | Short 200-user runs above. Thirty-minute hosted acceptance not verified. |
| Spike to 300 for 10 minutes | Short spike exceeded latency targets. Ten-minute tail behavior not verified. |
| Stress to 500 | Stopped escalation after the 300-user thresholds failed. |
| 200-user endurance for 1–2 hours | Not verified. |
| CPU, memory, DB connection occupancy, notification queue delay, cold starts and hosting capacity | No reliable measurements from the hosted stack. Local app pool is capped at 10 possible connections per worker. |

Run a separately instrumented Render/Vercel-equivalent stage with representative read/write mixes, SLOs, resource dashboards, push delivery and a durable queue for the long runs. No minimum hosted CPU or RAM size is claimed without those measurements.
