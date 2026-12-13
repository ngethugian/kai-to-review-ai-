const STORAGE_KEY = "kaito_review_ai_session_v1";

const state = {
  backendUrl: localStorage.getItem("kaito_backend_url") || "http://localhost:8000",
  file: null,
  videoUrl: "",
  jobId: "",
  segments: [], // [{ index, start, end, zh, vi }]
  pollTimer: null,
};

const els = {
  backendUrlInput: document.getElementById("backendUrlInput"),
  checkBackendBtn: document.getElementById("checkBackendBtn"),
  backendStatus: document.getElementById("backendStatus"),
  dropZone: document.getElementById("dropZone"),
  videoFileInput: document.getElementById("videoFileInput"),
  browseBtn: document.getElementById("browseBtn"),
  videoMetaBox: document.getElementById("videoMetaBox"),
  metaName: document.getElementById("metaName"),
  metaSize: document.getElementById("metaSize"),
  metaDuration: document.getElementById("metaDuration"),
  metaType: document.getElementById("metaType"),
  alertBox: document.getElementById("alertBox"),
  languageSelect: document.getElementById("languageSelect"),
  modelSelect: document.getElementById("modelSelect"),
  deviceSelect: document.getElementById("deviceSelect"),
  vadCheckbox: document.getElementById("vadCheckbox"),
  startTranscribeBtn: document.getElementById("startTranscribeBtn"),
  translateAllBtn: document.getElementById("translateAllBtn"),
  clearSessionBtn: document.getElementById("clearSessionBtn"),
  progressBox: document.getElementById("progressBox"),
  progressStage: document.getElementById("progressStage"),
  progressPercent: document.getElementById("progressPercent"),
  progressBar: document.getElementById("progressBar"),
  progressDetail: document.getElementById("progressDetail"),
  searchInput: document.getElementById("searchInput"),
  glossaryInput: document.getElementById("glossaryInput"),
  videoPlayer: document.getElementById("videoPlayer"),
  liveZhText: document.getElementById("liveZhText"),
  liveViText: document.getElementById("liveViText"),
  subtitleList: document.getElementById("subtitleList"),
  dlSrtZhBtn: document.getElementById("dlSrtZhBtn"),
  dlSrtViBtn: document.getElementById("dlSrtViBtn"),
  dlTxtZhBtn: document.getElementById("dlTxtZhBtn"),
  dlTxtViBtn: document.getElementById("dlTxtViBtn"),
  renderBurnVideoBtn: document.getElementById("renderBurnVideoBtn"),
  burnResultBox: document.getElementById("burnResultBox"),
};

els.backendUrlInput.value = state.backendUrl;

function showAlert(msg) {
  els.alertBox.textContent = msg;
  els.alertBox.classList.remove("hidden");
}

function hideAlert() {
  els.alertBox.classList.add("hidden");
}

function formatBytes(bytes) {
  if (!bytes && bytes !== 0) return "-";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  let val = bytes;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val.toFixed(2)} ${units[i]}`;
}

function formatTimecode(sec) {
  const safe = Math.max(0, Number(sec) || 0);
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  const pad = (n, z = 2) => String(n).padStart(z, "0");
  return `${pad(hours)}:${pad(mins)}:${pad(secs)},${pad(ms, 3)}`;
}

function formatShortTime(sec) {
  const safe = Math.max(0, Number(sec) || 0);
  const mins = Math.floor(safe / 60);
  const secs = (safe % 60).toFixed(1).padStart(4, "0");
  return `${mins}:${secs}`;
}

function saveSession() {
  try {
    const payload = {
      jobId: state.jobId,
      segments: state.segments,
      glossary: els.glossaryInput.value,
      savedAt: Date.now(),
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch (e) {
    console.warn("Không thể lưu localStorage:", e);
  }
}

function loadSession() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (Array.isArray(data.segments) && data.segments.length > 0) {
      state.jobId = data.jobId || "";
      state.segments = data.segments;
      if (data.glossary) els.glossaryInput.value = data.glossary;
      renderSubtitles();
      updateExportButtons();
    }
  } catch (e) {
    console.warn("Lỗi đọc phiên lưu:", e);
  }
}

async function checkBackend() {
  const url = els.backendUrlInput.value.trim().replace(/\/+$/, "");
  state.backendUrl = url;
  localStorage.setItem("kaito_backend_url", url);
  els.backendStatus.textContent = "Đang kiểm tra...";
  els.backendStatus.className = "status-pill status-idle";

  try {
    const res = await fetch(`${url}/api/health`, { method: "GET" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const info = await res.json();
    const gpuText = info.cuda_available ? `GPU: ${info.gpu_name || "CUDA"}` : "CPU";
    els.backendStatus.textContent = `Online (${gpuText})`;
    els.backendStatus.className = "status-pill status-ok";
    return true;
  } catch (err) {
    els.backendStatus.textContent = "Offline / Không kết nối được";
    els.backendStatus.className = "status-pill status-err";
    return false;
  }
}

function validateAndLoadVideo(file) {
  hideAlert();
  if (!file) return;

  const allowedExt = [".mp4", ".mkv", ".mov", ".avi"];
  const lowerName = file.name.toLowerCase();
  const hasValidExt = allowedExt.some((ext) => lowerName.endsWith(ext));
  const hasValidMime = file.type.startsWith("video/") || hasValidExt;

  if (!hasValidExt || !hasValidMime) {
    showAlert("File không hợp lệ! Vui lòng chọn video định dạng MP4, MKV, MOV hoặc AVI.");
    els.startTranscribeBtn.disabled = true;
    return;
  }

  state.file = file;
  if (state.videoUrl) URL.revokeObjectURL(state.videoUrl);
  state.videoUrl = URL.createObjectURL(file);
  els.videoPlayer.src = state.videoUrl;

  els.videoMetaBox.classList.remove("hidden");
  els.metaName.textContent = file.name;
  els.metaSize.textContent = formatBytes(file.size);
  els.metaType.textContent = file.type || lowerName.split(".").pop().toUpperCase();
  els.metaDuration.textContent = "Đang đọc thời lượng...";
  els.startTranscribeBtn.disabled = false;

  els.videoPlayer.onloadedmetadata = () => {
    const dur = els.videoPlayer.duration;
    if (isFinite(dur) && dur > 0) {
      const m = Math.floor(dur / 60);
      const s = Math.floor(dur % 60);
      els.metaDuration.textContent = `${m} phút ${s} giây`;
    } else {
      els.metaDuration.textContent = "Sẽ xác định qua FFmpeg";
    }
  };
}

function setProgress(pct, stage, detail) {
  els.progressBox.classList.remove("hidden");
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  els.progressBar.style.width = `${clamped}%`;
  els.progressPercent.textContent = `${clamped.toFixed(0)}%`;
  if (stage) els.progressStage.textContent = stage;
  if (detail) els.progressDetail.textContent = detail;
}

async function startTranscribe() {
  if (!state.file) {
    showAlert("Vui lòng chọn video trước khi bắt đầu.");
    return;
  }
  hideAlert();
  const backendUrl = els.backendUrlInput.value.trim().replace(/\/+$/, "");
  state.backendUrl = backendUrl;
  localStorage.setItem("kaito_backend_url", backendUrl);

  els.startTranscribeBtn.disabled = true;
  setProgress(3, "Đang tải video lên Backend...", `File: ${state.file.name}`);

  try {
    const formData = new FormData();
    formData.append("file", state.file);
    formData.append("language", els.languageSelect.value);
    formData.append("model_size", els.modelSelect.value);
    formData.append("device", els.deviceSelect.value);
    formData.append("vad_filter", String(els.vadCheckbox.checked));

    const res = await fetch(`${backendUrl}/api/transcribe`, {
      method: "POST",
      body: formData,
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.detail || `Lỗi máy chủ (${res.status})`);
    }

    const created = await res.json();
    state.jobId = created.job_id;
    pollJobStatus(created.job_id);
  } catch (err) {
    showAlert(`Không thể bắt đầu nhận diện: ${err.message}`);
    els.startTranscribeBtn.disabled = false;
    setProgress(0, "Lỗi khởi tạo", err.message);
  }
}

function pollJobStatus(jobId) {
  if (state.pollTimer) clearInterval(state.pollTimer);

  state.pollTimer = setInterval(async () => {
    try {
      const res = await fetch(`${state.backendUrl}/api/jobs/${jobId}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const job = await res.json();

      setProgress(job.progress || 0, job.stage || "Đang xử lý...", job.detail || "");

      if (job.status === "completed") {
        clearInterval(state.pollTimer);
        state.pollTimer = null;
        els.startTranscribeBtn.disabled = false;

        state.segments = (job.segments || []).map((seg, idx) => ({
          index: idx + 1,
          start: Number(seg.start) || 0,
          end: Number(seg.end) || 0,
          zh: seg.text || seg.zh || "",
          vi: seg.vi || "",
        }));

        saveSession();
        renderSubtitles();
        updateExportButtons();
        setProgress(100, "Hoàn tất nhận diện WhisperX!", `Đã tạo ${state.segments.length} phân đoạn phụ đề.`);
      } else if (job.status === "failed") {
        clearInterval(state.pollTimer);
        state.pollTimer = null;
        els.startTranscribeBtn.disabled = false;
        showAlert(`Xử lý thất bại: ${job.error || job.detail || "Lỗi không xác định"}`);
      }
    } catch (err) {
      console.warn("Đang thử lại kiểm tra tiến trình:", err.message);
    }
  }, 1500);
}

async function translateAllSubtitles() {
  if (!state.segments.length) return;
  hideAlert();
  els.translateAllBtn.disabled = true;
  setProgress(10, "Đang dịch tiếng Trung sang tiếng Việt...", `Tổng ${state.segments.length} câu`);

  try {
    const res = await fetch(`${state.backendUrl}/api/translate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        segments: state.segments,
        glossary_raw: els.glossaryInput.value || "",
      }),
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.detail || `Lỗi dịch (${res.status})`);
    }

    const data = await res.json();
    state.segments = data.segments.map((seg, idx) => ({
      index: idx + 1,
      start: Number(seg.start) || 0,
      end: Number(seg.end) || 0,
      zh: seg.zh || "",
      vi: seg.vi || "",
    }));

    saveSession();
    renderSubtitles();
    updateExportButtons();
    setProgress(100, "Dịch tiếng Việt hoàn tất!", "Bạn có thể chỉnh sửa trực tiếp từng dòng trước khi tải SRT.");
  } catch (err) {
    showAlert(`Lỗi dịch phụ đề: ${err.message}`);
  } finally {
    els.translateAllBtn.disabled = false;
  }
}

function reindexSegments() {
  state.segments = state.segments.map((s, idx) => ({
    ...s,
    index: idx + 1,
  }));
}

function mergeWithNext(i) {
  if (i < 0 || i >= state.segments.length - 1) return;
  const curr = state.segments[i];
  const next = state.segments[i + 1];
  curr.end = Math.max(curr.end, next.end);
  curr.zh = `${curr.zh} ${next.zh}`.trim();
  curr.vi = `${curr.vi} ${next.vi}`.trim();
  state.segments.splice(i + 1, 1);
  reindexSegments();
  saveSession();
  renderSubtitles();
}

function splitSegment(i) {
  const seg = state.segments[i];
  if (!seg) return;
  const midTime = Number(((seg.start + seg.end) / 2).toFixed(2));
  const wordsZh = (seg.zh || "").trim().split(/\s+/);
  let zh1 = seg.zh;
  let zh2 = seg.zh;

  if (wordsZh.length > 1) {
    const midIdx = Math.floor(wordsZh.length / 2);
    zh1 = wordsZh.slice(0, midIdx).join(" ");
    zh2 = wordsZh.slice(midIdx).join(" ");
  } else if ((seg.zh || "").length > 1) {
    const midChar = Math.floor(seg.zh.length / 2);
    zh1 = seg.zh.slice(0, midChar);
    zh2 = seg.zh.slice(midChar);
  }

  const wordsVi = (seg.vi || "").trim().split(/\s+/);
  let vi1 = seg.vi || "";
  let vi2 = "";
  if (wordsVi.length > 1) {
    const midVi = Math.floor(wordsVi.length / 2);
    vi1 = wordsVi.slice(0, midVi).join(" ");
    vi2 = wordsVi.slice(midVi).join(" ");
  }

  const first = { ...seg, end: midTime, zh: zh1, vi: vi1 };
  const second = { index: 0, start: midTime, end: seg.end, zh: zh2, vi: vi2 };
  state.segments.splice(i, 1, first, second);
  reindexSegments();
  saveSession();
  renderSubtitles();
}

function renderSubtitles() {
  const q = (els.searchInput.value || "").trim().toLowerCase();
  const filtered = state.segments.filter((s) => {
    if (!q) return true;
    return (s.zh || "").toLowerCase().includes(q) || (s.vi || "").toLowerCase().includes(q);
  });

  if (!filtered.length) {
    els.subtitleList.innerHTML = `<div class="empty-state">Không tìm thấy dòng phụ đề phù hợp.</div>`;
    return;
  }

  els.subtitleList.innerHTML = "";
  filtered.forEach((seg) => {
    const realIdx = state.segments.findIndex((item) => item.index === seg.index);
    const row = document.createElement("div");
    row.className = "sub-row";
    row.dataset.index = String(realIdx);

    row.innerHTML = `
      <div class="time-box" title="Bấm để phát tại thời điểm này">
        <span class="idx-badge">#${seg.index}</span>
        <div>${formatShortTime(seg.start)} → ${formatShortTime(seg.end)}</div>
        <div class="time-inputs">
          <input type="number" step="0.1" class="start-input" value="${seg.start}" aria-label="Bắt đầu" />
          <input type="number" step="0.1" class="end-input" value="${seg.end}" aria-label="Kết thúc" />
        </div>
      </div>
      <div>
        <textarea class="sub-textarea zh-input" placeholder="Phụ đề tiếng Trung...">${escapeHtml(seg.zh)}</textarea>
      </div>
      <div>
        <textarea class="sub-textarea vi-input" placeholder="Bản dịch tiếng Việt...">${escapeHtml(seg.vi)}</textarea>
      </div>
      <div class="row-actions">
        <button type="button" class="mini-btn seek-btn">▶ Phát</button>
        <button type="button" class="mini-btn split-btn">✂️ Tách</button>
        <button type="button" class="mini-btn merge-btn" ${realIdx >= state.segments.length - 1 ? "disabled" : ""}>🔗 Gộp</button>
      </div>
    `;

    const seekAction = () => {
      els.videoPlayer.currentTime = Number(state.segments[realIdx].start) || 0;
      els.videoPlayer.play().catch(() => {});
    };

    row.querySelector(".time-box").addEventListener("click", (e) => {
      if (e.target.tagName !== "INPUT") seekAction();
    });
    row.querySelector(".seek-btn").addEventListener("click", seekAction);

    row.querySelector(".start-input").addEventListener("change", (e) => {
      state.segments[realIdx].start = Math.max(0, parseFloat(e.target.value) || 0);
      saveSession();
    });
    row.querySelector(".end-input").addEventListener("change", (e) => {
      state.segments[realIdx].end = Math.max(0, parseFloat(e.target.value) || 0);
      saveSession();
    });
    row.querySelector(".zh-input").addEventListener("input", (e) => {
      state.segments[realIdx].zh = e.target.value;
      saveSession();
    });
    row.querySelector(".vi-input").addEventListener("input", (e) => {
      state.segments[realIdx].vi = e.target.value;
      saveSession();
    });
    row.querySelector(".split-btn").addEventListener("click", () => splitSegment(realIdx));
    row.querySelector(".merge-btn").addEventListener("click", () => mergeWithNext(realIdx));

    els.subtitleList.appendChild(row);
  });
}

function escapeHtml(str) {
  return String(str || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function buildSrt(lang) {
  return state.segments
    .map((seg, idx) => {
      const text = lang === "zh" ? seg.zh : seg.vi;
      return `${idx + 1}\n${formatTimecode(seg.start)} --> ${formatTimecode(seg.end)}\n${(text || "").trim()}\n`;
    })
    .join("\n");
}

function buildTxt(lang) {
  return state.segments
    .map((seg) => (lang === "zh" ? seg.zh : seg.vi).trim())
    .filter(Boolean)
    .join("\n");
}

function downloadBlob(content, filename, mime = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function updateExportButtons() {
  const hasSegs = state.segments.length > 0;
  const hasVi = state.segments.some((s) => (s.vi || "").trim().length > 0);
  els.translateAllBtn.disabled = !hasSegs;
  els.dlSrtZhBtn.disabled = !hasSegs;
  els.dlTxtZhBtn.disabled = !hasSegs;
  els.dlSrtViBtn.disabled = !hasVi;
  els.dlTxtViBtn.disabled = !hasVi;
  els.renderBurnVideoBtn.disabled = !hasSegs || !state.jobId;
}

async function renderBurnedVideo() {
  if (!state.jobId || !state.segments.length) {
    showAlert("Cần có phiên xử lý video trên Backend và phụ đề để ghép vào video.");
    return;
  }
  const modeInput = document.querySelector('input[name="burnLang"]:checked');
  const mode = modeInput ? modeInput.value : "vi";
  els.renderBurnVideoBtn.disabled = true;
  els.burnResultBox.classList.remove("hidden");
  els.burnResultBox.textContent = "⏳ Đang ghép phụ đề vào video bằng FFmpeg...";

  try {
    const res = await fetch(`${state.backendUrl}/api/burn-subtitle`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        job_id: state.jobId,
        mode,
        segments: state.segments,
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || `HTTP ${res.status}`);
    }
    const data = await res.json();
    const downloadUrl = `${state.backendUrl}${data.download_url}`;
    els.burnResultBox.innerHTML = `✅ Ghép phụ đề thành công! <a href="${downloadUrl}" target="_blank" style="color:#93c5fd;font-weight:700;">Nhấn vào đây để tải video</a>`;
  } catch (err) {
    els.burnResultBox.textContent = `❌ Lỗi ghép video: ${err.message}`;
  } finally {
    els.renderBurnVideoBtn.disabled = false;
  }
}

els.videoPlayer.addEventListener("timeupdate", () => {
  const t = els.videoPlayer.currentTime;
  const activeIdx = state.segments.findIndex((s) => t >= s.start && t <= s.end);
  document.querySelectorAll(".sub-row").forEach((el) => el.classList.remove("active-row"));

  if (activeIdx >= 0) {
    const seg = state.segments[activeIdx];
    els.liveZhText.textContent = seg.zh || "(Trống)";
    els.liveViText.textContent = seg.vi || "(Chưa dịch)";
    const activeEl = els.subtitleList.querySelector(`.sub-row[data-index="${activeIdx}"]`);
    if (activeEl) activeEl.classList.add("active-row");
  }
});

els.checkBackendBtn.addEventListener("click", checkBackend);
els.browseBtn.addEventListener("click", () => els.videoFileInput.click());
els.dropZone.addEventListener("click", () => els.videoFileInput.click());
els.videoFileInput.addEventListener("change", (e) => validateAndLoadVideo(e.target.files[0]));

els.dropZone.addEventListener("dragover", (e) => {
  e.preventDefault();
  els.dropZone.classList.add("dragover");
});
els.dropZone.addEventListener("dragleave", () => els.dropZone.classList.remove("dragover"));
els.dropZone.addEventListener("drop", (e) => {
  e.preventDefault();
  els.dropZone.classList.remove("dragover");
  if (e.dataTransfer.files && e.dataTransfer.files[0]) {
    validateAndLoadVideo(e.dataTransfer.files[0]);
  }
});

els.startTranscribeBtn.addEventListener("click", startTranscribe);
els.translateAllBtn.addEventListener("click", translateAllSubtitles);
els.searchInput.addEventListener("input", renderSubtitles);
els.glossaryInput.addEventListener("change", saveSession);
els.renderBurnVideoBtn.addEventListener("click", renderBurnedVideo);

els.dlSrtZhBtn.addEventListener("click", () => downloadBlob(buildSrt("zh"), "phude_tieng_trung.srt"));
els.dlSrtViBtn.addEventListener("click", () => downloadBlob(buildSrt("vi"), "phude_tieng_viet.srt"));
els.dlTxtZhBtn.addEventListener("click", () => downloadBlob(buildTxt("zh"), "loi_thoai_tieng_trung.txt"));
els.dlTxtViBtn.addEventListener("click", () => downloadBlob(buildTxt("vi"), "loi_thoai_tieng_viet.txt"));

els.clearSessionBtn.addEventListener("click", () => {
  localStorage.removeItem(STORAGE_KEY);
  state.segments = [];
  state.jobId = "";
  renderSubtitles();
  updateExportButtons();
  els.progressBox.classList.add("hidden");
  els.burnResultBox.classList.add("hidden");
});

loadSession();
checkBackend();
