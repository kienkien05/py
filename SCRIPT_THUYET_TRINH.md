# Đề Cương Thuyết Trình Ngắn (Gạch Đầu Dòng Dễ Học)

> **Lưu ý:** Phần trình bày này tập trung thẳng vào bản chất kỹ thuật của AI Agent và hệ thống 8 lớp, **không đi vào phân loại 3 cấp độ**.

## 1. Mở đầu: Từ LLM thuần đến AI Agent
- **Giới hạn của LLM thuần (GPT-4o, DeepSeek):** Trả lời và suy luận tốt, nhưng **không cảm nhận** và **không tự thay đổi môi trường bên ngoài** (muốn tạo file, chạy lệnh vẫn phải tự làm tay).
- **Giải pháp AI Agent:** Gắn thêm công cụ (đọc/ghi file, đọc thông số máy, chạy lệnh) làm **giác quan và tay chân**, đặt mô hình vào vòng lặp tương tác tự chủ để cảm nhận và tác động trực tiếp lên môi trường.

## 2. Cơ chế vận hành: ReAct & Plan-and-Execute
- **ReAct (Reasoning + Acting):** Lặp 3 bước `Thought` (suy nghĩ) → `Action` (chọn công cụ) → `Observation` (đọc kết quả công cụ trả về) → đủ thông tin thì xuất `Final Answer`.
- **Plan-and-Execute (cho bài toán nhiều bước):**
  - `Plan`: Lập danh sách các bước cần làm từ đầu.
  - `Execute`: Agent thực thi từng bước.
  - `Re-Plan`: Đọc kết quả thật sau mỗi bước để cập nhật lại kế hoạch động.

## 3. Bí mật kỹ thuật: System Prompt & Harness
- **Tại sao model biết nghĩ trước khi làm?** Nhờ **System Prompt** (kịch bản quy định vai trò, định dạng đầu ra, danh sách công cụ, quy tắc cấm tự bịa kết quả và thông tin môi trường).
- **Điểm cốt lõi:** Model **không trực tiếp chạy công cụ** — model chỉ *sinh chữ yêu cầu* gọi tool; **chương trình chính (Harness)** mới là nơi kiểm tra quyền, chạy hàm Python thật và trả `Observation` lại cho model.

## 4. Kiến trúc 8 lớp trong dự án Homelab Cloud NAS & VPS Manager
- **Stack:** React + Vite (Frontend) | Django 6.1 + DRF (Backend) | 8 module Agent (`step01` → `step08`).
- **8 lớp cụ thể:**
  1. **Model:** OpenRouter, Gemini, và `OfflineHomelabLLM` (chạy cục bộ, tái lập được).
  2. **System Prompt:** Định hướng vai trò trợ lý quản trị Homelab.
  3. **RAG & Memory:** Tra cứu `runbook` + lưu ngữ cảnh phiên (`SessionMemory`).
  4. **Tools & MCP:** `psutil` (CPU/RAM/Disk), quản lý tệp NAS, quản lý `VPSNode`.
  5. **Phân quyền & HITL:** RBAC (`user` / `operator` / `admin`) + duyệt thủ công `PendingApproval` cho lệnh nhạy cảm.
  6. **Guardrails:** Chặn Prompt Injection, khoá thư mục NAS (chống path traversal), allowlist lệnh SSH.
  7. **Cache & Router:** Cache thông số host & runbook để giảm tải gọi lặp.
  8. **Observability:** Ghi `AgentTraceLog` (`trace_id`, từng bước, độ trễ `latency_ms`, trạng thái `blocked`).

## 5. Demo trực tiếp hệ thống
- **Auth:** Đăng nhập `TokenAuthentication`, mỗi user có `role` và `quota_mb` riêng.
- **Test 8 công tắc Layer:**
  - *Check Host:* Gọi `psutil` lấy CPU/RAM/Disk thật.
  - *Restart Nginx:* User thường bị **RBAC** chặn; Admin kích hoạt **HITL Approval Queue** chờ bấm *Duyệt* / *Từ chối*.
  - *Prompt Injection (`rm -rf /`):* Bị **Guardrails** chặn ngay (`BLOCKED`).
- **NAS & VPS:** Thanh quota + upload/tải/xoá tệp trong thư mục riêng; chạy lệnh SSH qua Paramiko theo allowlist.
- **Observability:** Xem lại toàn bộ trace, số ca bị chặn và thời gian xử lý.

## 6. Đóng gói Production & Kết luận
- **Production Stack:** Docker Compose gồm PostgreSQL 16 + Gunicorn/WhiteNoise + React build tĩnh qua Nginx reverse proxy.
- **Thông điệp chốt:** Không thể chỉ dựa vào System Prompt để bảo vệ Agent; cần kết hợp vòng lặp Agent với các rào chắn viết bằng mã nguồn (RBAC, HITL, Guardrails, Observability).

---

# Các Điểm Mạnh Có Thể Đưa Thẳng Vào Báo Cáo

1. **Giải thích trực quan khoảng cách từ LLM thuần đến AI Agent:** Chỉ rõ LLM mạnh về suy luận nhưng "mù" với môi trường ngoài nếu thiếu công cụ, và tách bạch rõ vai trò *yêu cầu hành động* của Model với vai trò *thực thi và kiểm soát* của chương trình chính (Harness).
2. **Kiến trúc Agent 8 lớp tách module rõ ràng (`step01` → `step08`) và bật/tắt được theo thời gian thực:** Thay vì gộp mọi logic vào một file, hệ thống cho phép bật/tắt từng lớp ngay trên giao diện React để kiểm chứng trực tiếp tác động của từng thành phần (ví dụ khi tắt Guardrails hoặc RBAC).
3. **An toàn hệ thống được bảo vệ bằng mã nguồn (Defense-in-Depth):**
   - Xác thực `TokenAuthentication` + phân quyền RBAC 3 cấp (`user`, `operator`, `admin`).
   - Cơ chế **Human-in-the-Loop (HITL)** bắt buộc quản trị viên duyệt trước khi thực thi tác vụ nhạy cảm (`restart_service`).
   - Khoá đường dẫn NAS theo từng user (`resolve_user_nas_path`) kèm kiểm tra hạn mức (`quota_mb`), chống path traversal và tràn dung lượng.
   - Kết nối SSH từ xa bằng Paramiko áp dụng `RejectPolicy()` và kiểm tra danh sách lệnh cho phép (`validate_ssh_command`), kết hợp bộ lọc Prompt Injection ở tầng Guardrails.
4. **Truy vết minh bạch (Observability) & Tính tái lập khi kiểm thử:** Mọi lượt gọi Agent đều lưu `AgentTraceLog` (`trace_id`, danh sách bước, độ trễ, trạng thái chặn), đồng thời hỗ trợ `OfflineHomelabLLM` để chạy kiểm thử tự động (`manage.py test`) ổn định, không phụ thuộc mạng hay hạn mức API ngoài.
5. **Sẵn sàng triển khai thực tế (Production-ready):** Hệ thống không dừng ở mức demo cục bộ mà đã cấu hình hoàn chỉnh với PostgreSQL 16, Gunicorn, WhiteNoise, Nginx reverse proxy và Docker Compose.
