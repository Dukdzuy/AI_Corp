# AI-CORP

Nền tảng đa tác tử tự động hoá quy trình phát triển phần mềm theo hướng đối tượng. Mỗi dự án do nền tảng tạo ra đều đi qua cùng một chuỗi OOAD: đặc tả use case (BA), mô hình miền và sơ đồ UML (Architect), khung mã bốn tầng, mã nguồn (DEV), kiểm thử chấp nhận theo use case và ma trận truy vết (QC), rà soát mã (QA). Chuỗi này được giám sát bởi cổng chất lượng OOAD, phân tích tĩnh và việc thực thi kiểm thử.

Đây là mã nguồn của khoá luận tốt nghiệp *Thiết kế và phát triển nền tảng đa tác tử tự động hoá quy trình doanh nghiệp theo hướng đối tượng*.

## Cấu trúc kho mã

```
.
├── src/                      Mã nguồn chương trình (monorepo pnpm + Turborepo)
│   ├── apps/api/             Máy chủ API NestJS (tầng miền, ứng dụng, hạ tầng, trình bày)
│   ├── apps/web/             Ứng dụng web React + Ant Design
│   ├── packages/shared-types Kiểu dữ liệu và bảng quyền dùng chung
│   ├── scripts/              Script cài đặt, dữ liệu demo, kiểm thử tải, kết xuất sơ đồ
│   ├── docker-compose.yml    PostgreSQL + Redis cho môi trường phát triển
│   └── docker-compose.prod.yml  Triển khai production (API + web + nginx)
├── references/               Tài liệu tham khảo (PDF) và danh mục trích dẫn
├── docs/                     Tài liệu yêu cầu, thiết kế, 39 sơ đồ PlantUML, kết quả kiểm thử đầu cuối
└── README.md
```

Mọi lệnh bên dưới chạy trong thư mục `src/` trừ khi ghi khác.

## Yêu cầu môi trường

- Git, Node.js 20 trở lên (khuyến nghị 22 LTS), pnpm 8 (`npm install -g pnpm@8`)
- Docker Desktop hoặc Docker Engine (để chạy PostgreSQL có pgvector và Redis)
- Một LLM gateway tương thích OpenAI, mặc định là 9Router chạy tại `http://127.0.0.1:20128/v1`. Có thể thay bằng LLM giả lập theo kịch bản ở bước 5 để chạy không cần mạng.
- Trên Windows, clone bằng `git clone -c core.autocrlf=input ...`

## Cài đặt và chạy thử

```bash
cd src

# 1. Khởi động PostgreSQL (pgvector) và Redis
docker compose up -d postgres redis

# 2. Cài thư viện
pnpm install

# 3. Cấu hình môi trường
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
# Sửa apps/api/.env: NINE_ROUTER_URL, NINE_ROUTER_API_KEY, JWT_SECRET

# 4. Khởi tạo cơ sở dữ liệu
cd apps/api
npx prisma migrate deploy
pnpm db:seed            # tạo tài khoản admin@aicorp.com / admin123 và 8 tác tử
cd ../..

# 5. (Tuỳ chọn) LLM giả lập theo kịch bản cho chạy không cần mạng, cổng 20128
node scripts/demo/demo-llm.cjs

# 6. Chạy API (:3000) và web (:5173)
pnpm dev
```

Mở http://localhost:5173 và đăng nhập bằng `admin@aicorp.com` / `admin123`. Có thể thêm nhà cung cấp LLM (OpenAI hoặc Anthropic tương thích) ở trang **LLM Providers**; khoá API được mã hoá trong cơ sở dữ liệu.

## Demo

1. Đăng nhập, chọn **Tạo dự án**, nhập tên, mục tiêu nghiệp vụ (ít nhất 20 ký tự) và chọn mẫu quy trình *OOAD software project*.
2. Theo dõi quy trình ở trang dự án: BA viết use case, Architect dựng mô hình miền và sơ đồ UML, cổng OOAD kiểm tra, PM lập công việc, DEV hiện thực mã, QC sinh và thực thi kiểm thử, QA rà soát.
3. Mở tab sản phẩm của dự án để xem `docs/use-cases.md`, các tệp `.puml`, mã nguồn bốn tầng, `tests/UC-xxx.spec.ts` và `docs/traceability-matrix.md`. Tệp của mỗi dự án nằm ở `apps/api/workspace/projects/<projectId>/`.

Dữ liệu demo có sẵn (hai tài khoản, năm dự án) được nạp bằng `node scripts/demo/seed-demo.mjs`; script có tính luỹ đẳng, chạy lại không tạo dữ liệu trùng. Kịch bản trình diễn chi tiết nằm ở `docs/demo/DEMO_SCRIPT.md`.

## Triển khai (production)

```bash
cd src
cp .env.production.example .env.production   # thay mọi giá trị CHANGE_ME
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
```

Ứng dụng web được phục vụ qua nginx ở cổng `WEB_PORT` (mặc định 8080). API từ chối khởi động nếu thiếu bí mật hoặc JWT secret ngắn hơn 32 ký tự.

## Kiểm thử

```bash
cd src
pnpm --filter @ai-corp/shared-types build
cd apps/api && npx prisma generate && npx jest      # 707 ca đạt, 15 ca sandbox Docker bỏ qua khi máy không có Docker
npm run test:cov                                    # độ bao phủ, báo lỗi nếu dưới ngưỡng
cd ../web && npx vitest run && npx tsc --noEmit     # 44 ca kiểm thử giao diện
```

Script và kết quả các lượt kiểm thử đầu cuối với LLM thật nằm trong `docs/phase*-e2e/`.

## Tài liệu

- `docs/requirements/`: đặc tả use case và ma trận truy vết yêu cầu
- `docs/design/`, `docs/diagrams/`: bản ghi quyết định kiến trúc và sơ đồ PlantUML (kết xuất bằng `scripts/docs/render-diagrams.sh`)
- `docs/API.md`: tài liệu REST và WebSocket API
- `docs/USER_GUIDE.md`: hướng dẫn sử dụng
- `references/`: tài liệu tham khảo

## Cổng dịch vụ

| Dịch vụ | Cổng |
|---|---|
| Web (dev) | 5173 |
| API | 3000 |
| PostgreSQL | 5432 |
| Redis | 6379 |
| LLM gateway (9Router) | 20128 |
