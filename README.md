# Khóa Cửa Thông Minh — ESP32 + Web/App tự làm (không Blynk)

Đồ án khóa cửa ESP32 (PIN + RFID RC522 + vân tay AS608 + servo + cảm biến cửa + PIR)
với **web/app PWA tự làm miễn phí** thay thế Blynk, thêm các tính năng:

- Mở/khóa cửa từ xa, xem trạng thái cửa realtime
- **Lịch sử mở cửa** đầy đủ (ai mở, bằng cách nào, lúc mấy giờ, từ chối truy cập, cảnh báo...)
- **Đổi PIN cửa / PIN admin** từ app
- **Thêm/xóa/bật/tắt/đặt tên thẻ từ** (thêm bằng cách quét thẻ trực tiếp trên đầu đọc)
- **Thêm/xóa/bật/tắt/đặt tên vân tay** (ghi danh 2 lần chạm ngay trên cảm biến)
- Khởi động lại ESP32, mở cổng WiFi cài đặt từ xa
- PWA cài được lên màn hình chính điện thoại như app thật (Android + iOS)

## Kiến trúc

```
Điện thoại/PC (PWA)  ──HTTPS──►  Server Node.js (Render free)
                                   │  ▲
                              MQTT │  │ HTTP POST lịch sử (có hàng đợi offline)
                                   ▼  │
                              EMQX Serverless (MQTT free, TLS)
                                   ▲
                                   │ MQTT/TLS
                                ESP32 (khóa cửa)
```

- **Lệnh** (mở cửa, thêm thẻ...): App → server → MQTT → ESP32, phản hồi tức thì.
- **Lịch sử**: ESP32 xếp hàng sự kiện và gửi HTTP về server (chống trùng bằng uid),
  lưu vào **Turso** (SQLite free). Mất mạng/server ngủ → sự kiện được giữ lại và gửi bù.
- **Trạng thái realtime**: ESP32 publish MQTT retained → server → SSE đẩy xuống app.
- Danh sách thẻ/vân tay/PIN vẫn nằm trong ESP32 (Preferences + AS608) như code cũ —
  server chỉ cache để hiển thị, không mất dữ liệu khi server chết.

## Cấu trúc thư mục

```
firmware/KhoaCuaSmartDoor/   Code ESP32 (Arduino IDE)
  KhoaCuaSmartDoor.ino       Firmware chính (đã bỏ Blynk)
  config.h                   ĐIỀN THÔNG TIN MQTT + SERVER CỦA BẠN VÀO ĐÂY
server/                      Backend Node.js + PWA
  src/                       API, MQTT, database, xác thực
  public/                    Giao diện web/app (PWA)
  tools/sim-device.js        Giả lập ESP32 để thử web khi chưa có phần cứng
  .env.example               Mẫu biến môi trường
```

## Bước 1 — Tạo MQTT broker miễn phí (EMQX Serverless)

1. Đăng ký <https://www.emqx.com/en/cloud/serverless-mqtt> → tạo **Serverless deployment** (free).
2. Lấy địa chỉ host, dạng `xxxxxx.emqxsl.cn`, cổng **8883** (TLS).
3. Vào mục **Authentication** → tạo username/password (ví dụ `khoa-cua` / mật khẩu mạnh).
4. Free tier: 1 triệu session-minutes/tháng — thừa cho 1 thiết bị kết nối 24/7.

## Bước 2 — Tạo database miễn phí (Turso)

1. Đăng ký <https://turso.tech> → tạo database (free).
2. Lấy **Database URL** (`libsql://...turso.io`) và **Auth Token**.

## Bước 3 — Deploy server lên Render (free)

1. Đẩy thư mục `server/` lên một GitHub repo (có thể để cả repo đồ án, đặt Root Directory = `server`).
2. <https://render.com> → **New → Web Service** → chọn repo → cấu hình:
   - Runtime: **Node**, Build command: `npm install`, Start command: `npm start`
   - Instance type: **Free**
3. Thêm **Environment Variables** (theo `.env.example`):

   | Biến | Giá trị |
   |---|---|
   | `TURSO_DATABASE_URL` | libsql://...turso.io |
   | `TURSO_AUTH_TOKEN` | token Turso |
   | `MQTT_URL` | `mqtts://xxxxxx.emqxsl.cn:8883` |
   | `MQTT_USER` / `MQTT_PASS` | từ bước 1 |
   | `DEVICE_ID` | `cua-nha-1` (tự đặt, trùng firmware) |
   | `DEVICE_KEY` | chuỗi bí mật ngẫu nhiên dài (tự đặt, trùng firmware) |
   | `ADMIN_PASSWORD` | mật khẩu đăng nhập app ban đầu |
   | `JWT_SECRET` | chuỗi ngẫu nhiên: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |

4. Deploy → được địa chỉ dạng `https://khoa-cua.onrender.com`. Mở địa chỉ đó để dùng app.

> **Lưu ý Render free:** server "ngủ" sau 15 phút không có traffic; lần truy cập đầu
> mất ~30-60 giây để thức dậy. ESP32 tự gửi bù lịch sử nên **không mất sự kiện**.
> Mẹo giữ server luôn thức: dùng dịch vụ ping miễn phí (cron-job.org) gọi
> `/api/health` mỗi 10 phút — vẫn nằm trong 750 giờ free/tháng.

## Bước 4 — Nạp firmware ESP32

1. Cài các thư viện trong Arduino IDE (Library Manager):
   `MFRC522`, `Keypad`, `LiquidCrystal I2C`, `ESP32Servo`,
   `Adafruit Fingerprint Sensor Library`, `WiFiManager` (tzapu),
   `PubSubClient` (knolleary), `ArduinoJson` (bblanchon, bản 6.x).
2. Mở `firmware/KhoaCuaSmartDoor/KhoaCuaSmartDoor.ino`, sửa **`config.h`**:
   - `MQTT_HOST`, `MQTT_USER`, `MQTT_PASS` ← bước 1
   - `SERVER_URL` ← địa chỉ Render bước 3
   - `DEVICE_ID`, `DEVICE_KEY` ← trùng biến trên Render
3. Nạp cho ESP32. Lần đầu chưa có WiFi: kết nối WiFi **`KhoaCua-CaiDat`** (pass `12345678`),
   trang cấu hình tự hiện hoặc mở `192.168.4.1`.
4. Mở Serial Monitor 115200: thấy `Da ket noi MQTT broker` là thành công.

> Firmware chiếm ~98% flash ở partition mặc định (đã test biên dịch với ESP32 core 4.0.0).
> Nếu sau này thêm code bị tràn flash: Arduino IDE → Tools → Partition Scheme →
> **"Huge App (3MB No OTA)"** (đánh đổi: không update OTA qua partition, nhưng đồ án này
> không dùng OTA nên không sao).

## Bước 5 — Dùng app

1. Mở `https://<app>.onrender.com` trên điện thoại, đăng nhập bằng tài khoản **admin**
   (tên đăng nhập `admin`, mật khẩu = `ADMIN_PASSWORD` lúc deploy).
2. **Cài như app thật:**
   - Android/Chrome: menu ⋮ → "Thêm vào màn hình chính" / "Cài đặt ứng dụng".
   - iOS/Safari: nút Chia sẻ → "Thêm vào MH chính".
3. Đổi mật khẩu đăng nhập trong tab **Cài đặt** (khác với PIN cửa/PIN admin trên keypad).

### Nhiều người dùng & phân quyền

| Thao tác | Admin | Người dùng |
|---|---|---|
| Xem trạng thái, lịch sử | ✔ | ✔ |
| Mở / khóa cửa | ✔ | ✔ |
| Thêm/xóa/bật/tắt/đổi tên thẻ từ, vân tay | ✔ | ✘ |
| Đổi PIN cửa, PIN admin | ✔ | ✘ |
| Đổi mật khẩu đăng nhập, restart, cổng WiFi | ✔ | ✘ |
| Tạo/xóa tài khoản, đặt lại mật khẩu người khác | ✔ | ✘ |

- Admin tạo tài khoản cho người nhà trong **Cài đặt → Người dùng** (vai trò `user`).
- Đổi **PIN admin** bắt buộc nhập **PIN admin hiện tại** (xác thực ngay trên ESP32).
- Đổi mật khẩu đăng nhập của chính mình bắt buộc nhập mật khẩu cũ; chỉ admin được đổi.
- Người dùng thường không tự đổi được mật khẩu — admin đặt lại giúp trong mục Người dùng.
- Không thể xóa chính mình hoặc xóa admin cuối cùng.

### Thử không cần phần cứng

```bash
cd server
npm install
cp .env.example .env        # sửa MQTT_URL=mqtt://broker.emqx.io:1883 để thử nhanh
npm start                   # terminal 1
node tools/sim-device.js    # terminal 2 — giả lập ESP32 (mở cửa, thêm thẻ, vân tay...)
```

Mở <http://localhost:3000>, đăng nhập `admin` / `123456`.

## Bảo mật (đọc trước khi dùng thật)

- Đổi `DEVICE_KEY`, `ADMIN_PASSWORD`, `JWT_SECRET`, mật khẩu MQTT khỏi giá trị mẫu.
- Firmware đang dùng `setInsecure()` (TLS không xác thực chứng chỉ) cho đơn giản.
  Muốn chặt chẽ hơn: tải CA cert của EMQX/Render và dùng `setCACert()` thay vì `setInsecure()`.
- Token đăng nhập hết hạn sau 12 giờ; sai mật khẩu 8 lần bị chặn 5 phút.
- PIN không bao giờ được ghi vào lịch sử (chỉ ghi "đã đổi PIN cửa/admin").
- **Token Blynk cũ đã lộ trong code cũ** — nếu còn dùng Blynk ở đâu, hãy xóa/regenerate token đó.

## Khắc phục sự cố

| Triệu chứng | Kiểm tra |
|---|---|
| App báo "Thiết bị offline" | Serial ESP32: WiFi/MQTT có kết nối? `MQTT_HOST/USER/PASS` đúng? EMQX còn hạn mức free? |
| Lệnh báo timeout | ESP32 mất MQTT (sẽ tự reconnect sau 10s); thử lệnh `sync` |
| Lịch sử thiếu sự kiện | ESP32 giữ tối đa 64 sự kiện chờ gửi; server Render ngủ quá lâu + ESP32 mất điện thì mất phần chưa gửi |
| Giờ sự kiện sai | ESP32 lấy giờ NTP (GMT+7) khi có WiFi; sự kiện lúc mới boot chưa có giờ sẽ dùng giờ server nhận |
| Vân tay không thêm được | AS608 cần nguồn ổn định (relay đầu đọc), đặt ngón tay 2 lần trong 30 giây |