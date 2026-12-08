# AI Agent Giải Bài Tập (Study Solver Agent — Python Demo cho Đề tài 16)

Chương trình minh hoạ hoàn chỉnh bằng Python khớp trực tiếp **8 bước xây dựng AI Agent** trong báo cáo của nhóm (Dương Thị Thúy Ngân & Trương Trung Kiên), bao gồm cả ví dụ Bảng 5.1 (*"Tính 15% của 2.480.000 rồi lưu vào ghi chú"*), giải phương trình SymPy, **tự kiểm thử & tự sửa lỗi code Python trong sandbox** và bộ đánh giá đối chứng **Chatbot vs AI Workflow vs AI Agent**.

## Cấu trúc thư mục

- [`tools.py`](tools.py): 6 công cụ có JSON Schema (`calculator` dùng `ast.parse`, `solve_equation` dùng SymPy, `run_python_check` chạy sandbox có AST audit chặn `import`/`eval`, `search_formula` RAG tĩnh, `get_current_time`, `save_note` yêu cầu xác nhận HITL).
- [`agent.py`](agent.py): Lớp `StudyAgent` cài đặt vòng lặp ReAct, bộ nhớ hội thoại ngắn hạn, lớp chặn Prompt Injection, và 3 chế độ tiến hoá (`chatbot`, `workflow`, `agent`). Hỗ trợ cả `OfflineStudyLLM` lẫn Cloud API thật (`Gemini` / `OpenAI`).
- [`demo.py`](demo.py): Chạy 5 kịch bản trình diễn tự động (`--showcase`) hoặc chế độ hỏi đáp tương tác CLI.
- [`evaluate.py`](evaluate.py): Chạy thực nghiệm tự động trên 10 bài tập kiểm thử và xuất bảng số liệu so sánh để đưa thẳng vào Chương 6–7 của báo cáo.

## Cách chạy

```powershell
cd c:\Users\dangv\Desktop\SIC\study_agent_demo

# 1. Chạy 5 kịch bản demo tự động (offline, không cần API key)
python demo.py --showcase

# 2. Chạy bộ đánh giá thực nghiệm 10 bài tập (xuất bảng số liệu so sánh)
python evaluate.py

# 3. Chạy tương tác với Gemini/OpenAI thật (sau khi tạo .env từ .env.example)
python demo.py --provider gemini
```
