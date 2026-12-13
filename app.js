import { pipeline, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.1.2";

env.allowLocalModels = false;
env.useBrowserCache = true;

const STORAGE_KEY = "kaito_web_ai_session_v1";

const state = {
  file: null,
  videoUrl: "",
  segments: [], // [{ index, start, end, zh, vi }]
  transcriber: null,
  loadedModelName: "",
};

const els = {
  gpuBadge: document.getElementById("gpuBadge"),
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
  chunkSecSelect: document.getElementById("chunkSecSelect"),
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
};

if ("gpu" in navigator) {
  els.gpuBadge.textContent = "⚡ WebGPU Sẵn Sàng (Tăng tốc GPU)";
} else {
  els.gpuBadge.textContent = "💻 Chế độ WASM CPU Trình Duyệt";
}

function showAlert(msg) {
  els.alertBox.textContent = msg;
  els.alertBox.classList.remove("hidden");
}

function hideAlert() {
  els.alertBox.classList.add("hidden");
}

function setProgress(pct, stage, detail) {
  els.progressBox.classList.remove("hidden");
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  els.progressBar.style.width = `${clamped}%`;
  els.progressPercent.textContent = `${clamped.toFixed(0)}%`;
  if (stage) els.progressStage.textContent = stage;
  if (detail) els.progressDetail.textContent = detail;
}

function formatBytes(bytes) {
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  let val = bytes || 0;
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
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        segments: state.segments,
        glossary: els.glossaryInput.value,
      })
    );
  } catch (_) {}
}

function loadSession() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (Array.isArray(data.segments) && data.segments.length > 0) {
      state.segments = data.segments;
      if (data.glossary) els.glossaryInput.value = data.glossary;
      renderSubtitles();
      updateExportButtons();
    }
  } catch (_) {}
}

function validateAndLoadVideo(file) {
  hideAlert();
  if (!file) return;

  const allowedExt = [".mp4", ".mkv", ".mov", ".avi"];
  const lower = file.name.toLowerCase();
  const valid = allowedExt.some((ext) => lower.endsWith(ext)) || file.type.startsWith("video/");
  if (!valid) {
    showAlert("File không hợp lệ! Vui lòng chọn video MP4, MKV, MOV hoặc AVI.");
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
  els.metaType.textContent = file.type || lower.split(".").pop().toUpperCase();
  els.metaDuration.textContent = "Đang đọc...";
  els.startTranscribeBtn.disabled = false;

  els.videoPlayer.onloadedmetadata = () => {
    const d = els.videoPlayer.duration;
    if (isFinite(d) && d > 0) {
      els.metaDuration.textContent = `${Math.floor(d / 60)} phút ${Math.floor(d % 60)} giây`;
    } else {
      els.metaDuration.textContent = "Sẵn sàng xử lý";
    }
  };
}

async function extractMono16kAudio(file) {
  setProgress(8, "Đang trích xuất âm thanh từ video...", "Đọc dữ liệu âm thanh trực tiếp trên trình duyệt");
  const arrayBuffer = await file.arrayBuffer();
  const audioCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
  const decoded = await audioCtx.decodeAudioData(arrayBuffer);

  const length = decoded.length;
  const mono = new Float32Array(length);
  const numChannels = decoded.numberOfChannels;

  for (let ch = 0; ch < numChannels; ch++) {
    const channelData = decoded.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      mono[i] += channelData[i] / numChannels;
    }
  }
  await audioCtx.close();
  return mono;
}

async function getWhisperPipeline(modelName) {
  if (state.transcriber && state.loadedModelName === modelName) {
    return state.transcriber;
  }
  setProgress(18, "Đang tải mô hình Whisper AI...", `Mô hình: ${modelName} (Lần đầu sẽ tải về trình duyệt)`);

  const device = "gpu" in navigator ? "webgpu" : "wasm";
  state.transcriber = await pipeline("automatic-speech-recognition", modelName, {
    device,
    progress_callback: (info) => {
      if (info.status === "progress" && typeof info.progress === "number") {
        const pct = 18 + info.progress * 0.25;
        setProgress(pct, "Đang tải dữ liệu mô hình AI...", `${info.file || ""} (${info.progress.toFixed(0)}%)`);
      }
    },
  });
  state.loadedModelName = modelName;
  return state.transcriber;
}

async function startTranscribe() {
  if (!state.file) return;
  hideAlert();
  els.startTranscribeBtn.disabled = true;

  try {
    const audioData = await extractMono16kAudio(state.file);
    const sampleRate = 16000;
    const blockSeconds = 60;
    const blockSamples = blockSeconds * sampleRate;
    const totalBlocks = Math.ceil(audioData.length / blockSamples);

    const modelName = els.modelSelect.value;
    const chunkLen = Number(els.chunkSecSelect.value) || 25;
    const lang = els.languageSelect.value;

    const transcriber = await getWhisperPipeline(modelName);
    const allSegments = [];

    for (let b = 0; b < totalBlocks; b++) {
      const startSample = b * blockSamples;
      const endSample = Math.min(audioData.length, startSample + blockSamples);
      const sliceAudio = audioData.subarray(startSample, endSample);
      const offsetSec = startSample / sampleRate;

      const basePct = 45 + (b / totalBlocks) * 52;
      setProgress(
        basePct,
        `Đang nhận diện khúc ${b + 1}/${totalBlocks}...`,
        `Đã xử lý tới phút ${Math.floor(offsetSec / 60)}:${String(Math.floor(offsetSec % 60)).padStart(2, "0")}`
      );

      const options = {
        chunk_length_s: chunkLen,
        stride_length_s: 3,
        return_timestamps: true,
        task: "transcribe",
      };
      if (lang !== "auto") {
        options.language = lang;
      }

      const output = await transcriber(sliceAudio, options);
      const chunks = Array.isArray(output.chunks) ? output.chunks : [];

      if (!chunks.length && output.text) {
        chunks.push({
          text: output.text,
          timestamp: [0, (endSample - startSample) / sampleRate],
        });
      }

      chunks.forEach((ch, idx) => {
        const localStart = Array.isArray(ch.timestamp) && ch.timestamp[0] != null ? Number(ch.timestamp[0]) : idx * 4;
        const localEnd =
          Array.isArray(ch.timestamp) && ch.timestamp[1] != null
            ? Number(ch.timestamp[1])
            : localStart + 4;
        const absStart = offsetSec + localStart;
        const absEnd = Math.max(absStart + 0.5, offsetSec + localEnd);
        const text = (ch.text || "").trim();

        if (text) {
          allSegments.push({
            index: allSegments.length + 1,
            start: Number(absStart.toFixed(2)),
            end: Number(absEnd.toFixed(2)),
            zh: text,
            vi: "",
          });
        }
      });
    }

    state.segments = allSegments;
    saveSession();
    renderSubtitles();
    updateExportButtons();
    setProgress(100, "Hoàn tất tạo phụ đề tiếng Trung!", `Đã nhận diện ${state.segments.length} câu thoại.`);
  } catch (err) {
    console.error(err);
    showAlert(
      `Lỗi nhận diện trên trình duyệt: ${err.message || err}. Hãy chọn mô hình Whisper Base và nhấn Ctrl + F5 để giải phóng bộ nhớ rồi thử lại.`
    );
    setProgress(0, "Xử lý bị gián đoạn", "");
  } finally {
    els.startTranscribeBtn.disabled = false;
  }
}

function parseGlossary(raw) {
  const pairs = [];
  if (!raw) return pairs;
  raw.split(/[,;\n]+/).forEach((part) => {
    const idx = part.indexOf("=");
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k && v) pairs.push([k, v]);
    }
  });
  return pairs;
}

function applyGlossary(text, pairs) {
  let out = text;
  for (const [k, v] of pairs) {
    out = out.split(k).join(v);
  }
  return out;
}

async function translateLineFree(zhText) {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=zh-CN&tl=vi&dt=t&q=${encodeURIComponent(zhText)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (Array.isArray(data) && Array.isArray(data[0])) {
    return data[0].map((item) => item[0] || "").join("");
  }
  return zhText;
}

async function translateAllSubtitles() {
  if (!state.segments.length) return;
  hideAlert();
  els.translateAllBtn.disabled = true;

  const glossaryPairs = parseGlossary(els.glossaryInput.value);
  const total = state.segments.length;

  try {
    for (let i = 0; i < total; i++) {
      const seg = state.segments[i];
      const pct = ((i + 1) / total) * 100;
      setProgress(pct, `Đang dịch tiếng Việt (${i + 1}/${total})...`, seg.zh);

      if (!seg.zh.trim()) {
        seg.vi = "";
        continue;
      }
      const prepared = applyGlossary(seg.zh, glossaryPairs);
      try {
        const translated = await translateLineFree(prepared);
        seg.vi = applyGlossary(translated, glossaryPairs).trim();
      } catch (_) {
        seg.vi = seg.zh;
      }
    }

    saveSession();
    renderSubtitles();
    updateExportButtons();
    setProgress(100, "Dịch sang tiếng Việt hoàn tất!", "Bạn có thể sửa trực tiếp lời thoại tiếng Việt trước khi tải file SRT.");
  } catch (err) {
    showAlert(`Lỗi trong quá trình dịch: ${err.message}`);
  } finally {
    els.translateAllBtn.disabled = false;
  }
}

function reindexSegments() {
  state.segments = state.segments.map((s, idx) => ({ ...s, index: idx + 1 }));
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
  const midZh = Math.floor((seg.zh || "").length / 2);
  const zh1 = seg.zh.slice(0, midZh).trim();
  const zh2 = seg.zh.slice(midZh).trim();

  const wordsVi = (seg.vi || "").trim().split(/\s+/);
  let vi1 = seg.vi || "";
  let vi2 = "";
  if (wordsVi.length > 1) {
    const midVi = Math.floor(wordsVi.length / 2);
    vi1 = wordsVi.slice(0, midVi).join(" ");
    vi2 = wordsVi.slice(midVi).join(" ");
  }

  state.segments.splice(
    i,
    1,
    { ...seg, end: midTime, zh: zh1 || seg.zh, vi: vi1 },
    { index: 0, start: midTime, end: seg.end, zh: zh2 || seg.zh, vi: vi2 }
  );
  reindexSegments();
  saveSession();
  renderSubtitles();
}

function escapeHtml(str) {
  return String(str || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderSubtitles() {
  const q = (els.searchInput.value || "").trim().toLowerCase();
  const filtered = state.segments.filter((s) => {
    if (!q) return true;
    return (s.zh || "").toLowerCase().includes(q) || (s.vi || "").toLowerCase().includes(q);
  });

  if (!filtered.length) {
    els.subtitleList.innerHTML = `<div class="empty-state">Không có dòng phụ đề nào khớp từ khóa.</div>`;
    return;
  }

  els.subtitleList.innerHTML = "";
  filtered.forEach((seg) => {
    const realIdx = state.segments.findIndex((item) => item.index === seg.index);
    const row = document.createElement("div");
    row.className = "sub-row";
    row.dataset.index = String(realIdx);

    row.innerHTML = `
      <div class="time-box" title="Bấm để nhảy tới thời điểm này">
        <span class="idx-badge">#${seg.index}</span>
        <div>${formatShortTime(seg.start)} → ${formatShortTime(seg.end)}</div>
        <div class="time-inputs">
          <input type="number" step="0.1" class="start-input" value="${seg.start}" />
          <input type="number" step="0.1" class="end-input" value="${seg.end}" />
        </div>
      </div>
      <div><textarea class="sub-textarea zh-input">${escapeHtml(seg.zh)}</textarea></div>
      <div><textarea class="sub-textarea vi-input" placeholder="Chưa dịch...">${escapeHtml(seg.vi)}</textarea></div>
      <div class="row-actions">
        <button type="button" class="mini-btn seek-btn">▶ Phát</button>
        <button type="button" class="mini-btn split-btn">✂️ Tách</button>
        <button type="button" class="mini-btn merge-btn" ${realIdx >= state.segments.length - 1 ? "disabled" : ""}>🔗 Gộp</button>
      </div>
    `;

    const seek = () => {
      els.videoPlayer.currentTime = Number(state.segments[realIdx].start) || 0;
      els.videoPlayer.play().catch(() => {});
    };

    row.querySelector(".time-box").addEventListener("click", (e) => {
      if (e.target.tagName !== "INPUT") seek();
    });
    row.querySelector(".seek-btn").addEventListener("click", seek);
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

function downloadFile(content, filename) {
  const blob = new Blob(["\uFEFF" + content], { type: "text/plain;charset=utf-8" });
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

els.dlSrtZhBtn.addEventListener("click", () => downloadFile(buildSrt("zh"), "phude_tieng_trung.srt"));
els.dlSrtViBtn.addEventListener("click", () => downloadFile(buildSrt("vi"), "phude_tieng_viet.srt"));
els.dlTxtZhBtn.addEventListener("click", () => downloadFile(buildTxt("zh"), "loi_thoai_tieng_trung.txt"));
els.dlTxtViBtn.addEventListener("click", () => downloadFile(buildTxt("vi"), "loi_thoai_tieng_viet.txt"));

els.clearSessionBtn.addEventListener("click", () => {
  localStorage.removeItem(STORAGE_KEY);
  state.segments = [];
  renderSubtitles();
  updateExportButtons();
  els.progressBox.classList.add("hidden");
});

loadSession();
