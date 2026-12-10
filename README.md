# Muvie · Gánh hát ô hợp (草台班子) — App dẫn game

Web app dùng để chạy kịch bản 《Gánh hát ô hợp》 theo đúng DM book. Gồm 2 phần, chạy trên trình duyệt điện thoại, không cần cài đặt:

| Đường dẫn | Dành cho | Chức năng |
|---|---|---|
| `/dm` | DM | Tạo phòng / vào lại phòng · Kịch bản từng bước theo DM book · Mở các giai đoạn · Quản lý fan · Phát nhạc nền & âm cảm xúc · Quản lý người chơi |
| `/play` | Người chơi | Nhập mã phòng, chọn nhân vật · “Mạng xã hội đoàn phim”: Trang chủ, Tin nhắn, Đăng bài, Của tôi |
| `/h` | Bạn bè người chơi | Trang trợ lực (+100 fan, tối đa 3 lần) |
| `/print` | DM | In mã QR cho 6 kịch bản nhân vật và 12 thẻ quảng cáo |

## Deploy to Vercel + Supabase

This deployment uses Next.js Route Handlers on Vercel, Supabase Postgres for room state, and Supabase Realtime for updates. The original Python engine is retained for reference and local regression tests; Vercel does not run it.

1. For a new Supabase project, run the SQL migrations in `supabase/migrations/` in filename order in the SQL Editor. For a project that already has `game_rooms`, run only the migrations it has not run yet (`202612090001_room_codes_eight_digits.sql`, then `202612100001_room_presence.sql`); do not rerun the original migration. Without `202612100001_room_presence.sql` the game still works, but every player shows as offline and switching phones always needs the DM to press **Giải phóng**.
2. Enable private Realtime channels for the project.
3. Set these Vercel environment variables for Production, Preview, and Development:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` (the publishable/anon key)
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY` (server only; never use a `NEXT_PUBLIC_` name)
   - `SUPABASE_JWT_SECRET` (the project's JWT signing secret; server only)
4. Import the repository in Vercel. If prompted for the root directory, select `muvie-ganhhatohop`. Keep the Next.js framework preset and default build command. The deployment region is set to Singapore (`sin1`) in `vercel.json`.
5. After deployment, check `/api/health`, then create a room at `/dm` and join it from `/play` on another device to verify room synchronization.

For local development, copy `.env.example` to `.env.local`, fill in the Supabase values, then run `npm ci` and `npm run dev`. Run the retained Python engine regression flow with `python -m tests.test_flow` after installing `requirements.txt`.

Room snapshots are only read and written by the server-side service role. The SQL RPC validates room tokens and applies optimistic concurrency checks. Realtime uses short-lived room-scoped JWTs and private topics. `.gitignore` and `.vercelignore` keep local secrets, build output, and the unused Python engine artifacts out of source control or the Vercel upload.
## Cách vận hành một buổi chơi

1. **DM** mở `/dm` → **Tạo phòng** → đặt mã PIN DM (4–8 số). App cấp mã phòng ngẫu nhiên gồm **8 chữ số**.
2. **Người chơi** mở `/play` (hoặc quét QR in trong kịch bản) → nhập mã phòng → chọn nhân vật. Trước Màn 2, app chỉ hiện “sảnh chờ” với vai của họ, không lộ chuyện đoàn phim.
3. DM đi theo tab **Kịch bản**. Mỗi bước có lời thoại, ghi chú, nút phát BGM và nút **Mở giai đoạn** đúng thời điểm trong DM book:
   Công bố fan → Trò 2 Đố cảnh lộ lỗi → Lời đồn hàng xóm → Trò 3 Kịch câm → Trò 4 Kịch bản chuyển BGM → Đổi vai (1) → Trò 5 Chèn quảng cáo → Đổi vai (2) → Doanh thu quảng cáo → Trao giải → Vĩ thanh → Đóng game.
4. Tab **Chủ trì** có bảng điều khiển riêng cho từng giai đoạn: bộ đếm điểm, lập nhóm, ghi vai, gán quảng cáo, chọn giải, đáp án.
5. Tab **Fan** dùng để cộng/trừ fan tay. Có chọn lý do (người chơi thấy trong tin nhắn “Trợ lý fan”), chọn bước 50–500, sửa thẳng con số, xem nhật ký và **hoàn tác**.

### Vào lại khi bị out
- **Người chơi:** mở lại `/play` là tự vào lại (phiên lưu trong trình duyệt). Đổi máy hoặc xóa dữ liệu trình duyệt: nhập mã phòng, chọn **đúng nhân vật cũ** (nhãn “Vào lại”). Fan, tin nhắn, bài đăng vẫn còn nguyên.
  - Nếu máy cũ vẫn đang online giữ vai đó, DM vào tab **Phòng** → **Giải phóng** để máy mới vào được.
- **DM:** mở `/dm`. Phòng đã tạo trên máy này nằm trong danh sách **Vào lại**. Ở máy khác (hoặc khi đổi DM giữa chừng): **Vào lại phòng bằng mã PIN**.

## Nhạc & video (cần tự chép vào)

Bộ tài liệu hiện chỉ có file in, chưa có file nhạc/video, nên các file này **chưa có sẵn**. Hãy chép vào đúng tên file theo danh sách:

- `public/media/bgm/` — BGM 1–20, xem `DANH-SACH-FILE.txt`
- `public/media/emotion/` — 3 âm cảm xúc: Bi thương / Cười lớn / Căng thẳng
- `public/media/video/` — 6 video kịch câm + 3 video hướng dẫn vở diễn

App DM hiện nhãn **“thiếu file”** cạnh nút phát nhạc nào chưa có file. Người chơi mở video chưa có sẽ thấy thông báo nhờ DM.

## Tùy chỉnh nội dung

Toàn bộ nội dung tiếng Việt và luật số nằm trong **`content/game.json`**: nhân vật, fan ban đầu, BGM, lời đồn, đáp án, vai và mức fan Trò 4, bảng fan đổi vai, 12 quảng cáo, kịch bản Màn 4, các bước dẫn DM, cấu hình (`fanPerLike`, `swapSeconds`, `adRevenueMin/Max`…). Sửa xong thì khởi động lại server.

### Những chỗ đang là giả định — cần đối chiếu với tài liệu gốc
| Mục | Hiện đặt | Ghi chú |
|---|---|---|
| Fan theo vai Trò 4 | Lấy theo mức “lời khen” trong DM book (Hoàng hậu 200, Tử Vi 300…) | Cần đối chiếu **Thẻ kiểm tra diễn xuất** |
| Vai thứ 4 của 《Mẹ kế ác độc》 | “Lý ma ma” (đọc từ ảnh chụp app gốc, mờ) | Kiểm tra lại kịch bản in |
| Quảng cáo QC06–QC12 | Nhãn hàng tự đặt tạm | Bản dịch mới đọc được 4/12 thẻ. QC05 dùng “Giang Đại Bạch” |
| Fan mỗi lượt like | +10 | DM book không ghi số |
| Bảng fan đổi vai lần 2 | Giống lần 1 (1000/900/800/700/600/500) | |
| Doanh thu quảng cáo | Ngẫu nhiên 5.000–6.000 mỗi người | |
| Gán quảng cáo vào vị trí [1]–[12] | Theo thứ tự quét thẻ | DM xem được ai đọc ở vị trí nào |
| Giải nam/nữ được yêu thích | Tự chọn người nhiều fan nhất, DM sửa được | Văn Minh có thể nhận cả giải nam lẫn Ảnh đế. Muốn khác thì DM đổi trong danh sách |

## Cấu trúc

```
app/               Next.js App Router, API kiểm tra và trang chủ
lib/supabaseAdmin.ts Supabase server-only client
supabase/migrations schema lưu snapshot state JSONB
server/engine.py   luật game: phòng, giai đoạn, fan, tin nhắn, bài đăng, đổi vai, quảng cáo, giải
server/app.py      HTTP API + WebSocket cho engine hiện hữu
server/supabase_store.py adapter lưu phòng trên Supabase
content/game.json  nội dung & cấu hình
public/legacy/     giao diện HTML/CSS/JS cũ được giữ nguyên để chuyển đổi dần
public/            tài nguyên hình, âm thanh, CSS và JS
tests/test_flow.py mô phỏng trọn buổi chơi
```

Hình ảnh nhân vật lấy từ bộ poster của nhà phát hành (北京萝卜头文化), chỉ dùng nội bộ cho cửa hàng.
