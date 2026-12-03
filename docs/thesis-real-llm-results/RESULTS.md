# Đo lại số liệu kiểm thử bằng LLM thật (30/11/2026)

Các số liệu trong tài liệu này đều lấy từ những lần chạy thật trên máy của Duy vào ngày 30/11/2026, dùng các mô hình miễn phí gọi qua 9Router cài trên máy. Không dùng LLM kịch bản (`demo-llm` / `mock-llm`) ở bất kỳ phép đo nào. Phép đo nào không thực hiện được thì được ghi rõ là "không đo được" kèm lý do. Tài liệu không chứa khoá API, JWT secret hay mật khẩu quản trị.

## 1. Môi trường

| Thành phần | Giá trị |
|---|---|
| Máy | Intel Core i5-11320H (4 lõi, 8 luồng), RAM 15,7 GB, Windows 11 Pro 10.0.26200 |
| Phần mềm | Node.js 24.22.1; Docker Desktop 29.9.2; PostgreSQL 16.15 (pgvector, container `ai-corp-postgres`); Redis 7.4.12 |
| Mã nguồn | `master` @ `836d676`, kèm **2 chỗ sửa cục bộ chưa commit** trong `apps/api/src/modules/tools/sandbox.executor.ts` (xem mục 7) |
| Cơ sở dữ liệu | Tách riêng, không đụng tới `ai_corp_dev`: `ai_corp_realllm` (phase 6), `ai_corp_realllm_p5`, `ai_corp_realllm_p7`. Các lần chạy hỏng được giữ lại dưới tên `*_gemini_attempt`, `*_opencode_attempt1`, `*_opencode_attempt2`, `*_p5_attempt1`, `*_p7_attempt1`. Kiểm tra lệch lược đồ dùng `ai_corp_realllm_shadow`. |
| Redis | Container riêng `ai-corp-realllm-redis` ở `127.0.0.1:6380` (BullMQ không dùng chung hàng đợi với môi trường dev) |
| Cổng LLM | 9Router v0.5.112 cài trên máy (`%APPDATA%\9router`, các kết nối Gemini, OpenRouter và opencode của Duy). Phase 5/6 dùng cổng `127.0.0.1:20129`. Phase 7 dùng `127.0.0.1:20128`; trong lúc đo container mock `ai-corp-nine-router` được dừng tạm và đã chạy lại sau đó. |
| API | `nest build` rồi chạy `node dist/main.js`. Phase 5/6 chạy ở chế độ dev (`start-api.sh.txt`). Phase 7 và kiểm thử tải chạy ở chế độ production (`phase7/start-api-prod.sh.txt`): `NODE_ENV=production`, `ENABLE_SWAGGER=false`, `CORS_ORIGIN=http://localhost:8080`, JWT secret 64 hex. |
| Chạy kiểm thử QC | Dùng `SANDBOX_ALLOW_LOCAL_RUN=true`, và `DOCKER_HOST=tcp://127.0.0.1:1` để API dùng đường chạy local như thiết lập gốc (máy không có image `node:18-alpine`). Riêng phase 6 chưa đặt biến này nên QC thử chạy bằng Docker và không chạy được (mục 3). |
| Web (phase 7) | `vite build` (`VITE_API_URL=/api`). Máy không có nginx nên dùng `vite preview` với proxy `/api` và `/socket.io` (có WebSocket), bật SPA fallback và tắt `cors`, để thay cho `apps/web/nginx.conf` (`phase7/vite.preview.config.mjs`). |

### Nhà cung cấp và mô hình của từng vai trò

Bảng dưới đây là ba cấu hình đã dùng. Cấu hình phải đổi giữa chừng vì hạn mức miễn phí bị chặn (mục 2).

| Vai trò | Lần thử opencode 2 (`set-models-opencode.sql`) | **Phase 6** (`set-models-mixed.sql`) | **Phase 5, phase 7** (`set-models-final.sql`) |
|---|---|---|---|
| CEO | oc/nemotron-3.5-lightning-free | oc/nemotron-3.5-lightning-free → gemini-3.1-flash-lite từ 10:23Z | gemini/gemini-3.1-flash-lite-preview |
| BA | oc/flint-40b-free | oc/flint-40b-free | gemini/gemini-3.1-flash-lite-preview |
| ARCHITECT | oc/deepseek-v4.1-flash-free | gemini/gemini-3.5-flash-lite | gemini/gemini-3.5-flash-lite |
| PM | oc/nemotron-3.5-super-vl-free | gemini/gemini-3.1-flash-lite-preview | gemini/gemini-3.1-flash-lite-preview |
| DEV | oc/mimo-v2.6-flash-free | gemini/gemini-3.5-flash-lite | gemini/gemini-3.5-flash-lite |
| QC | oc/deepseek-v4.1-flash-free | gemini/gemini-3.1-flash-lite-preview | gemini/gemini-3.1-flash-lite-preview |
| QA | oc/nemotron-3.5-super-vl-free | gemini/gemini-3.5-flash-lite | gemini/gemini-3.5-flash-lite |
| MARKETING | oc/nemotron-3.5-lightning-free | oc/nemotron-3.5-lightning-free → gemini-3.1-flash-lite từ 10:23Z | gemini/gemini-3.1-flash-lite-preview |

Mọi lời gọi đều đi qua 9Router (`provider: opencode`, `NINE_ROUTER_URL`). Tiền tố `oc/` là opencode Zen free, `gemini/` là Gemini API ở gói miễn phí. **Chi phí:** chi phí thực tế bằng 0 USD vì dùng gói miễn phí, và chi phí nền tảng ghi nhận (`ApiUsageLog.actualCost`) cũng bằng 0 vì bảng giá trong `api-usage.service.ts` không có giá cho các mô hình này. Do đó bài đo này không đánh giá được mô hình chi phí.

## 2. Thử nhà cung cấp và giới hạn của gói miễn phí

Phần này ghi lại diễn biến theo thứ tự thời gian (giờ UTC). Log và dữ liệu đầy đủ nằm trong các thư mục được ghi tên.

1. **Gemini (09:14–09:24, `gemini-attempt/`).** Cấu hình: Gemini 3 Flash Preview cho Architect, DEV và QA, Gemini 3.5 Flash-Lite cho các vai trò còn lại. *Shop 1* chạy hết quy trình trong 167 s, với 14 lần gọi và 63 576 token. Ở *Shop 2*, Gemini 3 Flash Preview trả về `429 You exceeded your current quota` ở bước Architect, khiến 4/4 lần thử của bước thất bại và lượt chạy hỏng. Hạn mức của model này không hồi phục trong suốt buổi đo. Lần chạy đầu tiên trước đó đã bị huỷ vì Docker Desktop tự dừng lúc 09:15Z (`attempt1-aborted.txt`), nên sau đó tôi chạy thêm một watchdog để tự khởi động lại Docker.
2. **Thử nhanh 8 model opencode Duy yêu cầu.** Cả 8 đều trả lời một lời nhắc ngắn. Với lời nhắc yêu cầu trả về JSON mô hình miền và `max_tokens = 2500`, có 3 model dùng toàn bộ ngân sách token cho phần suy luận và trả về **nội dung rỗng**: `oc/big-pickle` (2500/2500 token suy luận), `oc/iceman-free` (2497/2500) và `oc/hy4-flash-free` (2500/2500). `oc/nemotron-3.5-lightning-free` bị cắt ở 2500 token, ra JSON không hợp lệ. Các model `oc/deepseek-v4.1-flash`, `oc/mimo-v2.6-flash`, `oc/flint-40b` và `oc/nemotron-3.5-super-vl` trả về JSON hợp lệ.
3. **opencode lần 1 (10:09–10:11, `opencode-attempt1/`).** Lần này Architect dùng `oc/big-pickle`. Bước thiết kế thất bại 4/4 lần với lỗi `OOAD schema validation failed for DomainModel: No valid JSON found in LLM response`, mỗi lần gọi đều chạm `completion_tokens = 2500`. Ba dự án đầu đều thất bại.
4. **opencode lần 2 (10:10–10:12, `opencode-attempt2/`)**, cấu hình ở cột thứ nhất của bảng trên. Sau khoảng 30 lần gọi, opencode trả `429 FreeUsageLimitError: Free usage limit reached` cho deepseek-v4.1-flash, mimo-v2.6-flash và nemotron-3.5-super-vl.
5. **Phase 6 với cấu hình trộn (10:12–10:28).** Giữa chừng lượt chạy, `oc/nemotron-3.5-lightning-free` (lúc 10:2x, trong Shop 7) rồi `oc/flint-40b-free` (Shop 8) cũng hết hạn mức (`FreeUsageLimitError`). Lúc 10:23Z tôi chuyển CEO và Marketing sang Gemini 3.1 Flash-Lite (`model-changes.log`). BA vẫn để model cũ, vì vậy Shop 8 và ba dự án Outage hỏng ngay ở bước BA.
6. **Phase 5 và phase 7** chỉ dùng Gemini Flash-Lite. Không có lần gọi LLM nào bị lỗi hay phải thử lại.

Số lần gọi đếm từ log API:

| Lượt chạy | Gọi thành công | Lần thử lại (retry) | Lời gọi hỏng sau 4 lần thử |
|---|--:|--:|--:|
| Gemini 3 Flash Preview | 18 | 15 | 6 |
| opencode lần 1 | 22 | 0 | 0 (lỗi nằm ở phần JSON trả về, không phải ở HTTP) |
| opencode lần 2 | 7 | 12 | 4 |
| **Phase 6** (cấu hình trộn) | 117 | 63 | 21 |
| Phase 5 lần 1 / lần 2 | 27 / 19 | 0 / 0 | 0 / 0 |
| Phase 7 lần 1 / lần 2 | 35 / 91 | 0 / 0 | 0 / 0 |

Lời gọi LLM được thử lại tối đa 3 lần với thời gian chờ 1, 2 rồi 4 s (`NineRouterProvider`). Nếu cả bước tác tử thất bại, workflow chạy lại bước đó tối đa 4 lần. Ngoài lỗi hạn mức, LLM thật còn gây lỗi kiểm tra lược đồ OOAD. Ví dụ, BA dùng `oc/flint-40b` để thiếu `priority`, thiếu `name` của use case, hoặc trả `postConditions` dạng chuỗi thay vì mảng. Những lỗi này được thử lại và thường qua được ở lần sau.

## 3. (a) Chạy hết quy trình OOAD mặc định cho các dự án

Tất cả dự án dùng template *OOAD software project* (riêng *Library Loans* dùng *OOAD design only*). Phase 5/6 đặt `humanApproval: false`; Clinic Booking và dự án API của phase 5 bật phê duyệt. Số liệu được thu bằng `collect.mjs` (đọc cơ sở dữ liệu và API) và lưu trong `*/collected.json`.

Giải thích các cột:
- **Cổng OOAD**: `gatePassRate` của `/ooad-metrics`.
- **Phủ UC**: độ phủ use case của ma trận truy vết.
- **Kiểm thử QC**: số ca Jest đạt trên tổng số ca của lần QC cuối.
- **Vòng DEV/QA**: số lần DEV chạy / số lần QA rà soát; lớn hơn 1 nghĩa là QA đã trả mã về cho DEV.
- **Thời gian**: thời gian của lượt chạy cấp cao nhất.
- **Gọi LLM, Token**: lấy từ `ApiUsageLog`, chỉ tính các lần gọi thành công.
- **Bước lỗi**: số lần một bước thất bại, kể cả những lần sau đó thử lại thành công.

### Phase 6: cấu hình trộn, QC không chạy được Jest

| Dự án | Kết quả | Thời gian (s) | UC / thực thể / mẫu | Cổng OOAD | Phủ UC | Kiểm thử QC | Vòng DEV/QA | Gọi LLM | Token | Bước lỗi |
|---|---|--:|---|--:|--:|---|---|--:|--:|--:|
| Shop 1 | hoàn tất | 69 | 6/4/5 | 100% | 100% | không chạy được¹ | 1/1 | 14 | 51 974 | 0 |
| Shop 2 | hoàn tất | 68 | 6/5/4 | 100% | 100% | không chạy được¹ | 1/1 | 15 | 53 307 | 1 |
| Shop 3 | hoàn tất | 93 | 6/5/5 | 100% | 100% | không chạy được¹ | 1/1 | 16 | 54 886 | 2 |
| Legacy Billing | hoàn tất | 67 | 5/5/4 | 100% | 100% | không chạy được¹ | 1/1 | 14 | 52 302 | 0 |
| Shop 5 | hoàn tất | 72 | 5/5/5 | 100% | 100% | không chạy được¹ | 1/1 | 14 | 56 668 | 0 |
| Unsafe Portal | hoàn tất | 88 | 5/4/4 | 100% | 100% | không chạy được¹ | 1/1 | 16 | 57 309 | 2 |
| Shop 7 | **thất bại** ở Marketing (hết hạn mức opencode) | 173 | 5/6/5 | 100% | 100% | không chạy được¹ | 1/1 | 14 | 51 876 | 7 |
| Shop 8 | **thất bại** ở BA (hết hạn mức opencode) | 95 | – | – | – | – | 0/0 | 1 | 2 480 | 6 |
| Outage 1–3 | **thất bại** ở BA (hết hạn mức opencode) | 76–85 | – | – | – | – | 0/0 | 1 mỗi dự án | ≈2 450 mỗi dự án | 5 mỗi dự án |

¹ API lúc đó vẫn thấy Docker daemon nên chọn chạy Jest bằng Docker. Máy không có image `node:18-alpine`, nên QC trả về `tests not executed`, và độ phủ UC chỉ được tính dựa trên các tệp kiểm thử có sẵn.

Tổng kết phase 6: 7 trên 11 dự án hoàn tất. Cả 7 dự án đã qua bước thiết kế đều đạt cổng OOAD 100%, và QA chấp thuận ngay vòng đầu. Tổng cộng 107 lần gọi LLM và 388 146 token. Các dự án hoàn tất mất từ 67 đến 93 s mỗi dự án.

### Phase 5 lần 1: Gemini Flash-Lite, QC chưa chạy được Jest (lỗi symlink, mục 7)

| Dự án | Kết quả | Thời gian (s) | Gọi LLM | Token | Ghi chú |
|---|---|--:|--:|--:|---|
| Thư viện số (API) | hoàn tất | 78 | 14 | 54 492 | Dừng chờ phê duyệt sau 5 bước, độ phủ UC 100%, QA chấp thuận ở vòng 1; sau khi được phê duyệt thì hoàn tất |
| Weekly report demo | đang chờ phê duyệt (theo đúng kịch bản) | – | 12 | 49 035 | |

### Phase 7 và phase 5 lần 2: Gemini Flash-Lite, QC chạy Jest thật (sau 2 chỗ sửa ở mục 7)

| Dự án | Kết quả | Thời gian (s) | UC / thực thể / mẫu | Cổng OOAD | Phủ UC | Kiểm thử QC | Vòng DEV/QA | Gọi LLM | Token |
|---|---|--:|---|--:|--:|---|---|--:|--:|
| Online Bookstore | **thất bại**: QA từ chối 3 lần, bộ chống lặp dừng lượt chạy (`node develop visited 4 times`) | 84 | 5/5/4 | 100% | 0% | 0 đạt, 5 bộ không biên dịch được | 3/3 | 16 | 94 304 |
| Legacy Billing | **thất bại**, cùng nguyên nhân | 73 | 5/5/4 | 100% | 0% | 0/0 (Jest không tìm thấy ca nào) | 3/3 | 16 | 103 082 |
| Unsafe Portal | hoàn tất sau 2 lần QA trả mã về | 245 | 5/5/4 | 100% | 100% | **25/25 đạt** | 3/3 | 19 | 110 588 |
| Library Loans (chỉ thiết kế) | hoàn tất | 31 | 5/5/4 | 100% | – | – | – | 9 | 26 961 |
| Clinic Booking (có phê duyệt) | **thất bại** ở build trước khi tới bước phê duyệt, cùng nguyên nhân | 95 | 5/5/4 | 100% | 0% | 0/0 | 3/3 | 17 | 106 393 |
| Thư viện số (API), phase 5 lần 2 | **thất bại** ở build, cùng nguyên nhân | 160 | 5/4/4 | 100% | 0% | 0/0 | 3/3 | 16 | 94 212 |

Sau khi QC chạy được Jest thật, vòng QC → QA → DEV đã phát hiện mã và kiểm thử do LLM sinh ra không chạy được. Có hai nguyên nhân, cả hai đều do LLM sinh ra, không phải lỗi của nền tảng:

1. **DEV ghi đè `jest.config.js` của skeleton.** Template đặt `roots: ['<rootDir>/tests', '<rootDir>/src']` và `testMatch: ['**/*.spec.ts', ...]`. DEV (Gemini 3.5 Flash-Lite) thay bằng `roots: ['<rootDir>/src']` và `testMatch: ['**/*.test.ts']`, nên Jest không tìm thấy các tệp `tests/UC-xxx.spec.ts`. Tình trạng này có ở hầu hết dự án sinh ra trong buổi đo, trong khi các dự án demo cũ (sinh bằng LLM kịch bản) đều còn giữ cấu hình của template.
2. **QC sinh kiểm thử import các mock không tồn tại**, ví dụ `./mocks/MockBookRepository`, khiến cả 5 bộ báo lỗi biên dịch TS2307 (Online Bookstore).

Để tham khảo thêm, tôi chạy lại *ngoài nền tảng* bộ kiểm thử của Online Bookstore ở lần chạy phase 7 thứ nhất, sau khi trả `jest.config.js` về đúng bản của template: 5 bộ, **15/15 ca đạt**. Con số này không thuộc kết quả của nền tảng; nó chỉ cho thấy phần lớn thất bại đến từ cấu hình bị ghi đè.

Lần chạy phase 7 thứ nhất (`phase7-attempt1-no-qc-tests/`, trước chỗ sửa thứ hai) thì QC chưa chạy được Jest. Lần đó Online Bookstore hoàn tất sau 1 lần QA trả mã về (484 s, 18 lần gọi, 81 452 token), và Legacy Billing hoàn tất trong 101 s (14 lần gọi, 56 142 token).

## 4. (b) Thời lượng bước tác tử

Chỉ tính các bước tác tử đã hoàn tất. **Chờ LLM** là tổng `responseTimeMs` của những lần gọi LLM cùng dự án và cùng vai trò, nằm trong khoảng thời gian của bước. **Nền tảng** = thời lượng bước − thời gian chờ LLM. Bảng do `aggregate.mjs` tính.

**Phase 6** (65 bước, QC không chạy Jest), `step-stats-phase6.md`:

| Vai trò | Số bước | p50 tổng (ms) | p95 tổng (ms) | Lớn nhất (ms) | p50 nền tảng (ms) | p95 nền tảng (ms) | Lớn nhất nền tảng (ms) |
|---|--:|--:|--:|--:|--:|--:|--:|
| CEO | 17 | 3 718 | 13 575 | 13 575 | 494 | 1 002 | 1 002 |
| BA | 7 | 13 263 | 23 601 | 23 601 | 573 | 827 | 827 |
| ARCHITECT | 7 | 13 381 | 14 271 | 14 271 | 625 | 960 | 960 |
| PM | 7 | 3 966 | 8 282 | 8 282 | 470 | 750 | 750 |
| DEV | 7 | 7 723 | 11 150 | 11 150 | 598 | 1 143 | 1 143 |
| QC | 7 | 5 688 | 9 648 | 9 648 | 734 | 1 533 | 1 533 |
| QA | 7 | 3 498 | 4 402 | 4 402 | 840 | 894 | 894 |
| MARKETING | 6 | 3 040 | 4 227 | 4 227 | 391 | 452 | 452 |
| **Tất cả** | 65 | 5 154 | 14 076 | 23 601 | 584 | 960 | 1 533 |

**Phase 7 và phase 5 lần 2** (71 bước, QC chạy Jest thật), `step-stats-qc-jest.md`:

| Vai trò | Số bước | p50 tổng (ms) | p95 tổng (ms) | Lớn nhất (ms) | p50 nền tảng (ms) | p95 nền tảng (ms) | Lớn nhất nền tảng (ms) |
|---|--:|--:|--:|--:|--:|--:|--:|
| CEO | 8 | 8 573 | 87 657 | 87 657 | 45 | 1 105 | 1 105 |
| BA | 6 | 3 252 | 58 973 | 58 973 | 48 | 471 | 471 |
| ARCHITECT | 6 | 10 280 | 12 828 | 12 828 | 143 | 736 | 736 |
| PM | 5 | 8 104 | 29 112 | 29 112 | 72 | 595 | 595 |
| DEV | 15 | 6 847 | 9 641 | 9 641 | 202 | 800 | 800 |
| QC | 15 | 6 321 | 17 243 | 17 243 | **3 883** | **7 173** | **7 173** |
| QA | 15 | 2 812 | 3 610 | 3 610 | 123 | 957 | 957 |
| MARKETING | 1 | 1 697 | 1 697 | 1 697 | 98 | 98 | 98 |
| **Tất cả** | 71 | 6 500 | 39 518 | 87 657 | 156 | 6 687 | 7 173 |

**Gộp cả 136 bước, trong đó QC được tách theo việc có chạy Jest hay không** (`split-stats.mjs`). Thời gian chờ LLM mỗi bước: p50 4 450 ms, p95 17 507 ms, lớn nhất 86 552 ms.

| Vai trò | Số bước | p50 nền tảng (ms) | p95 nền tảng (ms) | Lớn nhất (ms) | > 2 s |
|---|--:|--:|--:|--:|--:|
| CEO | 25 | 365 | 1 002 | 1 105 | 0 |
| BA | 13 | 471 | 827 | 827 | 0 |
| ARCHITECT | 13 | 598 | 960 | 960 | 0 |
| PM | 12 | 453 | 750 | 750 | 0 |
| DEV | 22 | 227 | 839 | 1 143 | 0 |
| QC (không chạy Jest) | 7 | 734 | 1 533 | 1 533 | 0 |
| QC (có chạy Jest) | 15 | 3 883 | 7 173 | 7 173 | 11 |
| QA | 22 | 136 | 950 | 957 | 0 |
| MARKETING | 7 | 391 | 452 | 452 | 0 |
| **Tổng** | 136 | 494 | 4 458 | 7 173 | 11 |

Đối chiếu với **yêu cầu phi chức năng "mỗi nút ≤ 2 s, không tính độ trễ LLM"**:
- Mọi bước của CEO, BA, Architect, PM, DEV, QA và Marketing đều đạt; thời gian nền tảng lớn nhất là 1 143 ms (DEV, phase 6).
- QC đạt khi không chạy Jest (lớn nhất 1 533 ms). Khi chạy Jest thật thì QC **không đạt**: 11/15 bước QC vượt 2 s, từ 2,9 đến 7,2 s.
- Phần thời gian vượt là thời gian chạy `jest` với `ts-jest` trên một bản sao của dự án. Đây là công việc của nền tảng chứ không phải độ trễ LLM, nên không thể loại ra khỏi phép đo.
- Luận văn từng ghi QC là nút chậm nhất vì phải chạy Jest. Lần đo này cho thấy, trên máy Windows này, nút QC có chạy Jest không nằm trong giới hạn 2 s.

Thời gian chờ LLM chiếm phần lớn thời gian mỗi bước: p50 của toàn bộ 136 bước là 4,5 s chờ LLM so với 0,5 s xử lý của nền tảng. Một số lần gọi đơn lẻ kéo dài tới 59 s (BA) và 88 s (CEO).

## 5. (c) Ba kịch bản đầu cuối với LLM thật

Có ba hạng mục **không áp dụng** (N/A), vì chúng dựa vào hành vi cố định của LLM kịch bản: các dự án tên "Legacy…" và "Unsafe…" cố tình sinh mã bẩn ở lần đầu, và lệnh `POST /control {failMarketing}` giả lập Marketing ngừng hoạt động. Tôi **không sửa logic kiểm tra** ở bất kỳ script nào. Các bản sao script chỉ khác bản gốc ở thời gian chờ và đường dẫn trên Windows (dùng `diff --strip-trailing-cr` để xem):

| Script | Thay đổi |
|---|---|
| `phase6/e2e.realllm.mjs` | Chờ tối đa 20 phút cho mỗi dự án (bản gốc 2 phút) |
| `phase5/e2e.realllm.mjs` | Chờ tối đa 20 phút; thăm dò trạng thái mỗi 4 s thay vì 0,5 s, để 15 yêu cầu/phút không chạm giới hạn 20 yêu cầu/phút của API key |
| `phase7/e2e.realllm.mjs` | Dùng `fileURLToPath` thay cho `new URL().pathname`; bản gốc không tải được `socket.io-client` trên Windows |

| Kịch bản | Đạt / tổng | Ghi chú |
|---|---|---|
| **Phân tích & chất lượng mã** (phase 6) | **10/21**. Loại 4 hạng mục N/A: còn 9 đạt / 17 áp dụng được | Mục dưới |
| **Bảo mật, kiểm toán, tích hợp** (phase 5), lần 1 | **44/44** | QC chưa chạy Jest; `SIGNUP_ROLE=board_member` (mục dưới) |
| Bảo mật, kiểm toán, tích hợp (phase 5), lần 2 (QC chạy Jest) | **19 đạt, 1 không đạt; 24 hạng mục không chạy tới** | Dự án tạo qua `/api/v1` hỏng ở build nên không có phê duyệt; script dừng với `TypeError` ở dòng 120 |
| **Triển khai / trình diễn** (phase 7, production) | **14/20**. Loại 2 hạng mục N/A: còn 14 đạt / 18 áp dụng được | Mục dưới |

**Phase 6, chi tiết** (`phase6/e2e-output.txt`):
- Đạt:
  - DEV dùng hồi quy (sai số LOO 12%).
  - Dự án đầu không có dự báo.
  - Legacy Billing và Unsafe Portal kết thúc với mã sạch (điểm 100).
  - Phân tích bao phủ 8 vai trò.
  - Bốn hạng mục bất thường: Marketing lỗi liên tiếp được phát hiện là bất thường, có thông báo tới webhook, có ghi vào nhật ký kiểm toán, và cả 5 lượt chạy lỗi đều được thông báo (`workflow.failed`). Các hạng mục này đạt nhờ **sự cố thật**: hết hạn mức opencode ở Shop 7 khiến Marketing lỗi 4 lần liên tiếp. Đây không phải sự cố giả lập như thiết kế ban đầu.
- Không đạt:
  - "8 dự án hoàn tất": 6/8 hoàn tất, do hết hạn mức.
  - Các hạng mục dự báo cần đủ 8 dự án hoặc cần dự án cuối chạy hết: mô hình chỉ có 6 dự án; chỉ 5 dự án có dự báo; Shop 8 không có bước PM.
  - "QA prediction ≥ 8 mẫu": có 7 mẫu, độ chính xác 7/7.
  - "Không có bất thường khi mọi thứ bình thường": thật ra đã có bất thường từ các lỗi ở BA.
- N/A:
  - "Báo cáo ghi rõ phần đã tinh chỉnh": LLM thật không sinh mã bẩn nên không cần tinh chỉnh.
  - "QA từ chối Unsafe Portal".
  - "Chất lượng DEV < 1": QA chấp thuận 7/7 lần.
  - "3 lượt Outage hỏng ở Marketing": script báo đạt, nhưng thực tế các lượt hỏng ở BA vì hết hạn mức, nên không tính là đạt.

**Phase 5, lần 1** (`phase5-attempt1-no-qc-tests/e2e-output.txt`): 44/44.
- Chỉ thay cấu hình: đặt `SIGNUP_ROLE=board_member`. Script phase 5 được viết trước khi tài khoản tự đăng ký mặc định là viewer; nếu không đặt biến này, script dừng ở bước tạo webhook với lỗi 403, trước khi có bất kỳ lời gọi LLM nào (`e2e-output-attempt1-signup-role.txt`).
- Ở lần chạy này dự án đi hết quy trình với LLM thật. Hạng mục API key bị giới hạn tần suất (429 kèm `Retry-After`), webhook có chữ ký hợp lệ, xuất PDF/CSV/JSON, báo cáo tuần và nhật ký kiểm toán đều đạt.

**Phase 7, chi tiết** (`phase7/e2e-output.txt`):
- Đạt:
  - Health, liveness; Swagger tắt; CORS chỉ cho phép `CORS_ORIGIN`; route SPA.
  - Socket.IO nhận token đăng nhập và ngắt kết nối khi token giả.
  - Đủ 5 dự án demo; Online Bookstore có đủ tài liệu OOAD, mã và kiểm thử (48 tệp).
  - Viewer không tạo được dự án; xuất PDF; phân tích bao phủ 8 vai trò.
  - Tài khoản tự đăng ký có vai trò viewer.
  - Provider 9Router được nhập và không trả về khoá.
- Không đạt: tất cả đều là hệ quả của việc QC phát hiện kiểm thử lỗi (mục 3).
  - "4 dự án demo hoàn tất": thực tế 2/5 hoàn tất.
  - "Online Bookstore đạt cổng OOAD và chạy kiểm thử chấp nhận": cổng đạt 100% nhưng 0 ca kiểm thử đạt.
  - "Clinic Booking chờ phê duyệt": lượt chạy hỏng ở build, chưa tới bước phê duyệt.
  - "Nhật ký kiểm toán có `approval.approve`": không có phê duyệt nào để ghi.
- N/A: "Legacy Billing được DEV tinh chỉnh trước QA" và "Unsafe Portal bị trả về đúng 1 lần" (thực tế 3 lần DEV, 3 lần QA).
- Thiết lập production: `prisma migrate deploy` trên cơ sở dữ liệu trống, rồi `prisma migrate diff --exit-code` báo "No difference detected" (không lệch lược đồ).
- Lần chạy e2e thứ hai báo lỗi CORS do `vite preview` tự thêm `Access-Control-Allow-Origin: *`. Đây là lỗi của bản thay thế nginx; sau khi đặt `cors: false` thì hạng mục đạt (`e2e-output-attempt2-preview-cors.txt`).
- Phép kiểm tra cấu hình production khi thiếu biến môi trường và kiểm tra health khi PostgreSQL ngừng (đã ghi trong `docs/phase7-e2e/README.md`) không chạy lại, vì không nằm trong `e2e.mjs` và không liên quan tới LLM.

## 6. (d) Kiểm thử tải: `scripts/perf/load-test.mjs`, chỉ đọc

API chạy ở chế độ production trên `ai_corp_realllm_p7` (5 dự án demo vừa được sinh bằng LLM thật, có thêm tài khoản demo). Bộ sinh tải chạy trên cùng máy. Ngưỡng ngân sách lấy từ `scripts/perf/budgets.json`. Kết quả đầy đủ nằm trong `loadtest/users-1.md` và `loadtest/users-20.md`.

| Kịch bản | Yêu cầu/giây | Lỗi | Kết quả theo ngân sách | p95 cao nhất |
|---|--:|--:|---|---|
| 1 người dùng, 20 s | **130,3** (2 607 yêu cầu) | 0% | 8/8 endpoint trong ngân sách | 21 ms (`/analytics/agents`) |
| 20 người dùng, 30 s | **344,8** (10 363 yêu cầu) | 0% | 8/8 endpoint trong ngân sách | 124 ms (`/health`); `/projects/:id/estimate` p95 109 ms |

So với luận văn (604,8 yêu cầu/giây với 20 người dùng), lần đo này chạy trên một máy Windows 4 lõi dùng chung, nên hai con số không so sánh trực tiếp được; chỉ nên so kết quả theo ngân sách, và ở cả hai lần đều đạt, không có lỗi. **Không chạy kịch bản tạo dự án đồng thời (`--create-every`).** Kịch bản này cho mỗi dự án chạy một workflow LLM thật song song, và sẽ vượt hạn mức miễn phí của Gemini Flash-Lite (vài chục yêu cầu/phút) cũng như opencode (đã hết hạn mức trong buổi đo). Kết quả khi đó chỉ đo được lỗi 429, không đo được hiệu năng của nền tảng.

## 7. Hai lỗi Windows phát hiện khi đo, và cách sửa tạm (chưa commit)

Cả hai lỗi nằm ở đường chạy local của `SandboxExecutor.runLocallyInCopy`, chỗ QC dùng để chạy Jest của dự án sinh ra. Trước khi sửa, trên Windows QC luôn báo "tests not executed".

1. **Symlink `node_modules` kiểu `'dir'`** (`sandbox.executor.ts`, `fsp.symlink(nodeModules, …, 'dir')`). Trên Windows, symlink kiểu này cần quyền admin hoặc bật Developer Mode, nên báo lỗi `EPERM: operation not permitted, symlink …`. **Cách sửa (1 dòng):** đổi sang `'junction'`, kiểu này không cần quyền và các hệ điều hành khác bỏ qua tham số này.
2. **Gọi cứng `spawn('/bin/sh', …)`.** Windows không có `/bin/sh`, nên lệnh trả `exit 127` và báo "no Jest report". **Cách sửa:** thêm hàm `localShell()`. Trên hệ khác Windows vẫn dùng `/bin/sh`. Trên Windows dùng `SANDBOX_SHELL` nếu có đặt, nếu không thì `C:\Program Files\Git\bin\sh.exe`, cuối cùng là `sh` trên PATH.

Sau hai chỗ sửa, lệnh chạy Jest trên Windows hoạt động: khi chạy lại riêng bộ kiểm thử của Online Bookstore (bản phase 7 lần 1, có `jest.config.js` của template), cả 15/15 ca đạt. Thay đổi đang nằm trong working tree (`git diff apps/api/src/modules/tools/sandbox.executor.ts`) và chưa có kiểm thử đơn vị cho trường hợp Windows.

Các phát hiện khác trong buổi đo:
- `apps/web` thiếu gói `@ant-design/x` trong `node_modules`, nên `vite build` báo lỗi "failed to resolve import". Chạy `pnpm install` là đủ; `pnpm-lock.yaml` không thay đổi.
- Ở chế độ production, API không khởi động nếu `apps/api/.env` còn `ANTHROPIC_API_KEY`/`OPENAI_API_KEY` mang giá trị mẫu. Lần chạy này đặt hai biến đó thành rỗng.
- `docs/phase7-e2e/e2e.mjs` dùng `new URL(import.meta.url).pathname`, cách này hỏng trên Windows.
- Docker Desktop tự dừng một lần (09:15Z).

## 8. (e) Bộ kiểm thử tự động và độ bao phủ

Chạy trên working tree, tức là có 2 chỗ sửa ở mục 7. Không phụ thuộc LLM. Log nằm trong `tests/`.

| Bộ kiểm thử | Kết quả |
|---|---|
| API (Jest, `jest --coverage`) | 50 bộ: 47 đạt, **3 không đạt**. 722 ca: **697 đạt, 10 không đạt, 15 bỏ qua**. Thời gian 62,6 s |
| Web (Vitest) | 11 tệp, **44/44 đạt** |

Mười ca không đạt đều liên quan tới môi trường của máy này; không ca nào liên quan tới LLM hay tới phần sửa ở mục 7:
- `qc-verification.spec.ts` (1 ca): máy có Docker daemon nhưng không có image `node:18-alpine` (`No such image`). Ca kiểm thử mong đợi không có Docker và chạy bằng đường local.
- `ooad-artifacts.spec.ts` (1 ca): biểu thức chính quy mong đợi xuống dòng `\n`, nhưng các template `.hbs` trên máy đã bị chuyển sang CRLF vì `git config core.autocrlf=true`.
- `access-http.spec.ts` (8 ca): nhận 401 thay vì 200/403. **Chưa xác định chắc nguyên nhân.** Bộ này tự đặt `JWT_SECRET: 'test-secret'`; khả năng cao là một biến môi trường trên máy làm token ký không khớp, nhưng tôi chưa kiểm chứng.

Luận văn ghi 707 đạt và 0 không đạt, đo trong container Linux không có Docker. Hai lần đo khác nhau về môi trường.

Độ bao phủ: ngưỡng trong `package.json` không báo vi phạm.

| Phạm vi | Dòng | Lệnh | Hàm | Nhánh |
|---|--:|--:|--:|--:|
| Tầng miền (`src/domain`, 74 tệp) | 97,1% | 96,1% | 96,8% | 87,5% |
| Toàn API | 77,31% | 77,21% | 73,21% | 62,51% |

## 9. Các lệnh đã chạy (tóm tắt)

```bash
# 9Router của máy, chỉ nghe trên localhost (dữ liệu: %APPDATA%\9router)
9router -p 20129 -H 127.0.0.1 -n --skip-update -l          # phase 5/6; phase 7: -p 20128
# Cơ sở dữ liệu riêng
docker run -d --name ai-corp-realllm-redis -p 127.0.0.1:6380:6379 redis:7-alpine
psql -c "create database ai_corp_realllm"   # tương tự cho _p5, _p7, _shadow
DATABASE_URL=…/ai_corp_realllm npx prisma migrate deploy && node dist-seed/prisma/seed.js
psql -d ai_corp_realllm < set-models-mixed.sql      # phase 5/7: set-models-final.sql
# API (xem start-api.sh.txt, phase7/start-api-prod.sh.txt)
node dist/main.js
# Kịch bản
node phase6/e2e.realllm.mjs ./out
SIGNUP_ROLE=board_member … node phase5/e2e.realllm.mjs ./out
node scripts/demo/seed-demo.mjs http://localhost:8080/api && node phase7/e2e.realllm.mjs http://localhost:8080 ./out
node collect.mjs <database> <out.json> [apiUrl] [adminPassword];  node aggregate.mjs <collected.json…>
node scripts/perf/load-test.mjs --users 1 --duration 20 …;  … --users 20 --duration 30 …
npx jest --coverage   (apps/api);   npx vitest run   (apps/web)
```

## 10. Các tệp trong thư mục

| Đường dẫn | Nội dung |
|---|---|
| `collect.mjs`, `aggregate.mjs`, `tests/domain-coverage.js` | Script thu số liệu, chỉ đọc |
| `set-models-*.sql`, `model-changes.log` | Cấu hình mô hình cho từng vai trò, và lần đổi model giữa chừng |
| `phase6/`, `phase5/`, `phase7/` | Lần chạy chính: log driver, `collected.json`, log API, thư mục `out/` |
| `gemini-attempt/`, `opencode-attempt1/`, `opencode-attempt2/`, `phase5-attempt1-no-qc-tests/`, `phase7-attempt1-no-qc-tests/` | Các lần chạy thất bại hoặc chạy trước khi sửa, giữ lại làm bằng chứng |
| `step-stats-*.md` | Bảng thời lượng bước |
| `loadtest/`, `tests/` | Kiểm thử tải; Jest và Vitest |

Ngoài thư mục này, buổi đo còn để lại những thứ sau trên máy:
- 8 cơ sở dữ liệu `ai_corp_realllm*` và container Redis `ai-corp-realllm-redis` (đã dừng, chưa xoá).
- 31 thư mục dự án sinh ra trong `apps/api/workspace/projects/`. Thư mục này dùng chung với môi trường dev, và trong đó có cả 5 dự án demo cũ.
- `node_modules` đã được cài thêm `@ant-design/x`.
- Chỗ sửa trong `sandbox.executor.ts`.
