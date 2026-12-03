# Load test 2026-11-30T14:55:40.410Z

20 virtual users for 30 s against `http://localhost:3000/api`: **10363 requests, 344.8 req/s, error rate 0.00 %** (budget 1 %).

| Endpoint | Requests | p50 ms | p95 ms | p99 ms | Budget p50/p95/p99 | Errors | Result |
|----------|---------:|-------:|-------:|-------:|--------------------|-------:|--------|
| `GET /analytics/agents` | 1016 | 63 | 83 | 100 | 300/1500/3000 | 0 | within budget |
| `GET /health` | 514 | 89 | 124 | 171 | 100/500/1000 | 0 | within budget |
| `GET /projects` | 2621 | 49 | 67 | 86 | 100/500/1000 | 0 | within budget |
| `GET /projects/:id` | 2070 | 53 | 72 | 86 | 100/500/1000 | 0 | within budget |
| `GET /projects/:id/code-quality` | 1028 | 31 | 48 | 150 | 300/1500/3000 | 0 | within budget |
| `GET /projects/:id/estimate` | 1037 | 83 | 109 | 124 | 300/1500/3000 | 0 | within budget |
| `GET /reports/projects/:id/cost` | 1047 | 65 | 89 | 107 | 100/500/1000 | 0 | within budget |
| `GET /tasks?projectId` | 1030 | 48 | 66 | 81 | 100/500/1000 | 0 | within budget |
