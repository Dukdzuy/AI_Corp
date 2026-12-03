# Load test 2026-11-30T14:55:04.855Z

1 virtual users for 20 s against `http://localhost:3000/api`: **2607 requests, 130.3 req/s, error rate 0.00 %** (budget 1 %).

| Endpoint | Requests | p50 ms | p95 ms | p99 ms | Budget p50/p95/p99 | Errors | Result |
|----------|---------:|-------:|-------:|-------:|--------------------|-------:|--------|
| `GET /analytics/agents` | 269 | 16 | 21 | 27 | 300/1500/3000 | 0 | within budget |
| `GET /health` | 149 | 8 | 10 | 12 | 100/500/1000 | 0 | within budget |
| `GET /projects` | 598 | 5 | 7 | 8 | 100/500/1000 | 0 | within budget |
| `GET /projects/:id` | 535 | 8 | 10 | 12 | 100/500/1000 | 0 | within budget |
| `GET /projects/:id/code-quality` | 274 | 3 | 4 | 126 | 300/1500/3000 | 0 | within budget |
| `GET /projects/:id/estimate` | 279 | 9 | 13 | 17 | 300/1500/3000 | 0 | within budget |
| `GET /reports/projects/:id/cost` | 247 | 7 | 9 | 11 | 100/500/1000 | 0 | within budget |
| `GET /tasks?projectId` | 256 | 4 | 6 | 8 | 100/500/1000 | 0 | within budget |
