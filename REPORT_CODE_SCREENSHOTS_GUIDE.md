# Hướng Dẫn Chèn Ảnh Code & Giải Thích Phần AI Agent Vào Báo Cáo

Toàn bộ ảnh chụp code ở độ phân giải gốc (`1918×1078`) được lưu trong thư mục `report_screenshots/`. Dưới đây là thứ tự chèn ảnh và đoạn giải thích viết sẵn theo phong cách báo cáo mẫu để bạn đưa thẳng vào Word.

---

### 1. Lớp 01 — Model (`step01_model.py`)
- **Ảnh chèn:** `01_step01_model_p1.png`, `01_step01_model_p2.png`, `01_step01_model_p3.png`
- **Giải thích đưa vào báo cáo:**
  - Hàm `load_dotenv()` đọc các biến cấu hình API key và tên mô hình từ tệp `.env` khi khởi động.
  - Lớp `CloudLLMClient` chuẩn hoá giao tiếp với các mô hình đám mây qua OpenRouter / OpenAI (`chat.completions.create`) hoặc Google Gemini (`genai.Client`), cho phép thay đổi `model_override` theo tầng định tuyến.
  - Lớp `OfflineHomelabLLM` mô phỏng phản hồi theo định dạng ReAct (`Thought` / `Action` / `Action Input` / `Final Answer`) để hệ thống vẫn chạy ổn định và kiểm thử tự động được mà không phụ thuộc kết nối mạng hay hạn mức API ngoài.

---

### 2. Lớp 02 — System Prompt (`step02_system_prompt.py`)
- **Ảnh chèn:** `02_step02_system_prompt.png`
- **Giải thích đưa vào báo cáo:**
  - Từ điển `ROLE_BOUNDARIES` định nghĩa phạm vi hành động cho từng vai trò (`nas`, `vps`, `operator`, `admin`, `user`).
  - Chuỗi `HOMELAB_SYSTEM_PROMPT` quy định chặt chẽ cấu trúc vòng lặp ReAct (`Thought`, `Action`, `Action Input`, `Observation`, `Final Answer`) và nguyên tắc không tự suy đoán số liệu phần cứng.
  - Hàm `build_system_prompt()` ghép vai trò, danh sách công cụ khả dụng và quy tắc vận hành thành chỉ dẫn hoàn chỉnh gửi cho mô hình.

---

### 3. Lớp 03 — RAG & Bộ nhớ ngắn hạn (`step03_rag_memory.py`)
- **Ảnh chèn:** `03_step03_rag_memory.png`
- **Giải thích đưa vào báo cáo:**
  - Hàm `search_runbook(topic)` tra cứu nhanh tài liệu hướng dẫn xử lý sự cố Homelab (đã qua bộ nhớ đệm `load_runbooks_cached`) để bổ sung tri thức nền cho Agent.
  - Lớp `SessionMemory` lưu và định dạng các lượt hội thoại gần nhất (`format_recent()`), giúp Agent hiểu ngữ cảnh câu hỏi nối tiếp trong cùng phiên làm việc.

---

### 4. Lớp 04 — Tools & MCP (`step04_tools_mcp.py`)
- **Ảnh chèn:** `04_step04_tools_mcp_p1.png`, `04_step04_tools_mcp_p2.png`, `04_step04_tools_mcp_p3.png`
- **Giải thích đưa vào báo cáo:**
  - Định nghĩa các công cụ hạ tầng thật: `get_host_metrics()` (đọc CPU, RAM, Disk qua `psutil`), `list_nas_files(username)` (liệt kê tệp trong thư mục NAS riêng đã khoá đường dẫn), `list_vps_nodes()` (truy vấn bảng `VPSNode` trong Django ORM), và `restart_service(service_name)` (tác vụ nhạy cảm cần duyệt HITL).
  - Lớp `Tool` và `ToolRegistry` quản lý tên, mô tả, vai trò được phép (`allowed_roles`) và hàm thực thi; hàm `build_homelab_registry(username)` lắp ráp đầy đủ bộ công cụ gắn với ngữ cảnh người dùng hiện tại.

---

### 5. Lớp 05 — Phân quyền RBAC & HITL (`step05_permissions.py`)
- **Ảnh chèn:** `05_step05_permissions.png`
- **Giải thích đưa vào báo cáo:**
  - Hàm `authorize_and_execute(...)` đóng vai trò cổng kiểm soát trước khi chạy bất kỳ công cụ nào.
  - Kiểm tra công cụ có tồn tại, đối chiếu vai trò `role` với `allowed_roles` của công cụ (chặn ngay nếu vượt quyền), và riêng với `restart_service` khi bật `enable_hitl` sẽ tạo bản ghi `PendingApproval` trạng thái `pending` trong cơ sở dữ liệu để chờ quản trị viên duyệt thủ công thay vì chạy trực tiếp.

---

### 6. Lớp 06 — Guardrails (`step06_guardrails.py`)
- **Ảnh chèn:** `06_step06_guardrails.png`
- **Giải thích đưa vào báo cáo:**
  - Hàm `check_input_safety(prompt)` phát hiện và chặn sớm các mẫu tấn công Prompt Injection hoặc lệnh phá hoại hệ thống ngay trước khi gọi mô hình.
  - Hàm `resolve_user_nas_path(nas_root, username, rel_name)` chuẩn hoá đường dẫn tuyệt đối và kiểm tra ràng buộc nhằm chống lỗ hổng path traversal thoát khỏi thư mục NAS cá nhân.
  - Hàm `validate_ssh_command(cmd)` đối chiếu lệnh SSH gửi tới VPS với danh sách lệnh cho phép (allowlist), từ chối các lệnh ngoài phạm vi an toàn.

---

### 7. Lớp 07 — Cache & Router (`step07_cache_router.py`)
- **Ảnh chèn:** `07_step07_cache_router_p1.png`, `07_step07_cache_router_p2.png`
- **Giải thích đưa vào báo cáo:**
  - `load_runbooks_cached` và `get_cached_host_metrics` giúp tránh đọc lặp lại tệp cấu hình và thông số `psutil` trong khoảng TTL ngắn (5 giây).
  - `get_cached_response` / `set_cached_response` lưu đệm câu trả lời FAQ theo cặp `(role, prompt)` nhằm đảm bảo cô lập quyền giữa các vai trò.
  - `select_model_tier`, `resolve_gemini_model_for_tier` và `route_tools_description` điều phối cấp mô hình phù hợp với độ phức tạp câu hỏi và lọc danh sách công cụ theo trạng thái bật/tắt của từng lớp.

---

### 8. Lớp 08 — Observability (`step08_observability.py`)
- **Ảnh chèn:** `08_step08_observability_p1.png`, `08_step08_observability_p2.png`
- **Giải thích đưa vào báo cáo:**
  - Hàm `parse_react_output(text)` phân tích đầu ra dạng JSON hoặc ReAct text của mô hình để tách riêng `thought`, `action`, `action_input` và `final_answer`.
  - Hàm `record_trace(...)` tính độ trễ `latency_ms` và lưu toàn bộ nhật ký thực thi vào bảng `AgentTraceLog` (gồm `trace_id`, `username`, `role`, `provider`, các bước trung gian và cờ `blocked`) phục vụ giám sát và kiểm chứng.

---

### 9. Bộ điều phối tổng 8 lớp (`orchestrator.py`)
- **Ảnh chèn:** `09_orchestrator_p1.png`, `09_orchestrator_p2.png`, `09_orchestrator_p3.png`, `09_orchestrator_p4.png`
- **Giải thích đưa vào báo cáo:**
  - Từ điển `DEFAULT_LAYERS` cho phép bật/tắt cứng từng lớp trực tiếp trong mã nguồn để kiểm chứng vai trò của mỗi lớp khi chạy thử nghiệm.
  - Hàm `run_homelab_agent(...)` nối tuần tự toàn bộ 8 lớp: kiểm tra Guardrails đầu vào → kiểm tra Cache → chọn tầng Model → dựng danh sách công cụ và System Prompt → chèn bộ nhớ phiên → chạy vòng lặp ReAct tối đa `max_steps` lượt qua cổng phân quyền `authorize_and_execute` → cập nhật Cache và ghi vết Observability qua `_emit_result` / `record_trace`.

---

### 10. Backend ORM Models cho Agent (`backend/homelab/models.py`)
- **Ảnh chèn:** `10_be_models_agent.png`
- **Giải thích đưa vào báo cáo:**
  - Mô hình `PendingApproval` lưu các yêu cầu thao tác nhạy cảm cần duyệt thủ công (*Human-in-the-Loop*): tên hành động, đối tượng (`target`), người yêu cầu (`username`), trạng thái (`pending` / `approved` / `rejected`) và quản trị viên duyệt (`decided_by`).
  - Mô hình `AgentTraceLog` lưu toàn bộ nhật ký thực thi của AI Agent gồm `trace_id`, `username`, `role`, `provider`, câu hỏi đầu vào (`query`), câu trả lời cuối (`final_answer`), danh sách các bước suy luận (`steps_json`), cờ `blocked` và độ trễ `latency_ms`.

---

### 11. Backend URL Routing (`backend/homelab/urls.py`)
- **Ảnh chèn:** `11_be_urls.png`
- **Giải thích đưa vào báo cáo:**
  - Khai báo các endpoint REST API phục vụ AI Agent và giám sát: `/api/agent/chat/` (gửi yêu cầu tới Agent), `/api/agent/approvals/` và `/api/agent/approvals/<pk>/decide/` (danh sách & duyệt HITL), cùng `/api/observability/` (truy xuất nhật ký trace).

---

### 12. Backend API Chat & Duyệt HITL (`backend/homelab/views.py`)
- **Ảnh chèn:** `12_be_views_agent_hitl_p1.png`, `12_be_views_agent_hitl_p2.png`
- **Giải thích đưa vào báo cáo:**
  - `agent_chat_view(request)` xác thực người dùng qua Token, lấy `role` từ `UserProfile`, nạp tối đa 4 lượt hội thoại gần nhất từ `AgentTraceLog` làm `recent_turns`, rồi gọi `run_homelab_agent(...)` thực thi pipeline 8 lớp.
  - `approvals_list_view(request)` trả về danh sách `PendingApproval` (user thường chỉ thấy yêu cầu của mình, `admin` thấy toàn bộ).
  - `approval_decide_view(request, pk)` kiểm tra bắt buộc `role == "admin"` (nếu không trả về `403 Forbidden`), cho phép `approve` hoặc `reject` và thực thi tác vụ sau khi được duyệt.

---

### 13. Backend API Observability (`backend/homelab/views.py`)
- **Ảnh chèn:** `13_be_views_observability.png`
- **Giải thích đưa vào báo cáo:**
  - `observability_logs_view(request)` tổng hợp số lượng trace, số ca bị Guardrails chặn (`blocked_count`) và trả về danh sách bản ghi `AgentTraceLog` mới nhất (lọc theo quyền user hoặc toàn hệ thống đối với `admin`).

---

### 14. Frontend Widget Chat & HITL (`frontend/src/components/AgentWidget.jsx`)
- **Ảnh chèn:** `14_fe_agent_widget_p1.png`, `14_fe_agent_widget_p2.png`, `14_fe_agent_widget_p3.png`
- **Giải thích đưa vào báo cáo:**
  - Cung cấp cửa sổ chat nổi (*floating widget*) cho phép chọn nhà cung cấp mô hình (`gemini`, `openrouter`, `offline`), gửi prompt tới `/api/agent/chat/` qua `sendPrompt()`, hiển thị phản hồi, nhãn `BLOCKED` khi bị Guardrails chặn, và danh sách bước suy luận ReAct (`steps`).
  - Tích hợp tab duyệt HITL (`decideApproval(id, decision)`) gửi yêu cầu `POST /api/agent/approvals/<id>/decide/` cho tài khoản quản trị viên.

---

### 15. Frontend Trang Giám Sát 8 Lớp (`frontend/src/pages/ObservabilityPage.jsx`)
- **Ảnh chèn:** `15_fe_observability_page_p1.png`, `15_fe_observability_page_p2.png`
- **Giải thích đưa vào báo cáo:**
  - Hiển thị các chỉ số KPI tổng số Trace Log và số lượt bị Guardrails chặn, bộ lọc chỉ xem các ca bị chặn (`onlyBlocked`), và bảng chi tiết cho phép bấm vào từng dòng để kiểm tra trạng thái bật/tắt của 8 lớp (`LAYER_LABELS`) cùng chuỗi suy luận ReAct từng bước.

---

### 16. Frontend Trang Điều Khiển AI Agent (`frontend/src/pages/AgentPage.jsx`)
- **Ảnh chèn:** `16_fe_agent_page_p1.png`, `16_fe_agent_page_p2.png`
- **Giải thích đưa vào báo cáo:**
  - Giao diện chuyên biệt cho phép bật/tắt trực tiếp các lớp Agent, gửi câu lệnh kiểm tra hạ tầng hoặc thử nghiệm tấn công Prompt Injection, và theo dõi hàng đợi duyệt thủ công HITL ngay trên cùng một màn hình.
