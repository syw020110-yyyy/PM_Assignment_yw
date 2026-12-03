"use strict";

const STORAGE_KEY = "exam-study-planner-v2";
const LEGACY_STORAGE_KEY = "exam-study-planner-v1";
const FILE_DB_NAME = "exam-study-planner-files";
const FILE_STORE_NAME = "source-files";

const elements = {
  todayLabel: document.getElementById("todayLabel"),
  statusMessage: document.getElementById("statusMessage"),
  courseForm: document.getElementById("courseForm"),
  courseName: document.getElementById("courseName"),
  examDate: document.getElementById("examDate"),
  courseFiles: document.getElementById("courseFiles"),
  roundCount: document.getElementById("roundCount"),
  analyzeButton: document.getElementById("analyzeButton"),
  analysisPreview: document.getElementById("analysisPreview"),
  previewSummary: document.getElementById("previewSummary"),
  previewItemCount: document.getElementById("previewItemCount"),
  previewList: document.getElementById("previewList"),
  previewFailureMessage: document.getElementById("previewFailureMessage"),
  previewFailureList: document.getElementById("previewFailureList"),
  formTitle: document.getElementById("formTitle"),
  saveCourseButton: document.getElementById("saveCourseButton"),
  cancelEditButton: document.getElementById("cancelEditButton"),
  courseCount: document.getElementById("courseCount"),
  courseList: document.getElementById("courseList"),
  generateButton: document.getElementById("generateButton"),
  generateButtonText: document.getElementById("generateButtonText"),
  scheduleContent: document.getElementById("scheduleContent")
};

let state = { courses: [], schedule: null };
let storageReady = false;
let editingCourseId = null;
let statusTimer = null;
let busy = false;
let pendingAnalysis = null;

function localDateString(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseLocalDate(value) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day, 12);
}

function dateOrdinal(value) {
  const [year, month, day] = value.split("-").map(Number);
  return Math.floor(Date.UTC(year, month - 1, day) / 86400000);
}

function todayString() {
  return localDateString(new Date());
}

function setDateMinimum() {
  elements.examDate.min = todayString();
}

function showStatus(message, isError) {
  window.clearTimeout(statusTimer);
  elements.statusMessage.textContent = message;
  elements.statusMessage.classList.toggle("error", Boolean(isError));
  elements.statusMessage.hidden = false;
  if (!isError) {
    statusTimer = window.setTimeout(() => {
      elements.statusMessage.hidden = true;
    }, 7000);
  }
}

function formatDate(value, options) {
  return new Intl.DateTimeFormat("ko-KR", options).format(parseLocalDate(value));
}

function makeId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

function validItem(item) {
  const validUnitCount = (value) => value === null ||
    (Number.isSafeInteger(value) && value > 0);
  const validSource = (source) => Boolean(
    source &&
    typeof source.fileId === "string" &&
    typeof source.fileName === "string" &&
    ["pdf", "pptx"].includes(source.sourceType) &&
    validUnitCount(source.unitCount)
  );
  const common = Boolean(
    item &&
    typeof item.id === "string" &&
    typeof item.title === "string"
  );
  if (!common) return false;
  if (Array.isArray(item.sources)) return item.sources.length > 0 && item.sources.every(validSource);
  return typeof item.fileId === "string" &&
    typeof item.fileName === "string" &&
    ["pdf", "pptx"].includes(item.sourceType) &&
    Number.isInteger(item.startPage) &&
    Number.isInteger(item.endPage) &&
    item.startPage > 0 &&
    item.endPage >= item.startPage;
}

function validCourse(course) {
  return Boolean(
    course &&
    typeof course.id === "string" &&
    typeof course.name === "string" &&
    typeof course.examDate === "string" &&
    Number.isSafeInteger(course.rounds) &&
    course.rounds > 0 &&
    Array.isArray(course.files) &&
    course.files.every((file) => file && typeof file.id === "string" && typeof file.name === "string") &&
    Array.isArray(course.items) &&
    course.items.every(validItem)
  );
}

function validSchedule(schedule) {
  if (schedule === null) return true;
  if (!schedule || typeof schedule !== "object" || !Array.isArray(schedule.entries)) return false;
  const validUnitCount = (value) => value === null ||
    (Number.isSafeInteger(value) && value > 0);
  return schedule.entries.every((entry) =>
    entry &&
    typeof entry.id === "string" &&
    typeof entry.courseId === "string" &&
    typeof entry.courseName === "string" &&
    typeof entry.itemTitle === "string" &&
    Number.isInteger(entry.round) &&
    typeof entry.date === "string" &&
    typeof entry.completed === "boolean" &&
    (Array.isArray(entry.sources)
      ? entry.sources.length > 0 && entry.sources.every((source) =>
        source &&
        typeof source.fileId === "string" &&
        typeof source.fileName === "string" &&
        ["pdf", "pptx"].includes(source.sourceType) &&
        validUnitCount(source.unitCount)
      )
      : typeof entry.fileName === "string" &&
        Number.isInteger(entry.startPage) &&
        Number.isInteger(entry.endPage))
  );
}

function loadState() {
  let raw;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch (error) {
    showStatus(`브라우저 저장 공간에 접근할 수 없습니다: ${error.message}`, true);
    return;
  }

  if (raw === null) {
    storageReady = true;
    try {
      if (window.localStorage.getItem(LEGACY_STORAGE_KEY) !== null) {
        showStatus("이전 수동 입력 자료는 그대로 보존되어 있습니다. 새 자료 분석 방식으로 자동 변환되지는 않습니다.", false);
      }
    } catch (error) {
      showStatus(`이전 저장 자료를 확인하지 못했습니다: ${error.message}`, true);
    }
    return;
  }

  let saved;
  try {
    saved = JSON.parse(raw);
  } catch (error) {
    showStatus(`저장된 정보를 읽을 수 없습니다. 기존 저장 내용을 보존했습니다: ${error.message}`, true);
    return;
  }

  const valid = saved && Array.isArray(saved.courses) &&
    saved.courses.every(validCourse) && validSchedule(saved.schedule);
  if (!valid) {
    showStatus("저장된 정보의 형식이 올바르지 않아 불러오지 못했습니다. 기존 저장 내용을 보존했습니다.", true);
    return;
  }

  state = { courses: saved.courses, schedule: saved.schedule };
  storageReady = true;
  const hasLegacyItems = state.courses.some((course) =>
    course.items.some((item) => !Array.isArray(item.sources))
  );
  if (hasLegacyItems) {
    showStatus(
      "기존 일정과 완료 상태는 유지했습니다. 새 파일 기준을 적용하려면 과목을 수정하고 자료를 다시 분석한 뒤 일정을 다시 생성해 주세요.",
      false
    );
  }
}

function saveState(nextState) {
  if (!storageReady) {
    showStatus("저장된 정보를 안전하게 불러오지 못해 변경을 저장할 수 없습니다.", true);
    return false;
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(nextState));
    state = nextState;
    return true;
  } catch (error) {
    showStatus(`변경 내용을 브라우저에 저장하지 못했습니다: ${error.message}`, true);
    return false;
  }
}

function openFileDatabase() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      reject(new Error("이 브라우저에서는 IndexedDB를 사용할 수 없습니다."));
      return;
    }
    const request = window.indexedDB.open(FILE_DB_NAME, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(FILE_STORE_NAME)) {
        database.createObjectStore(FILE_STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("IndexedDB를 열지 못했습니다."));
    request.onblocked = () => reject(new Error("다른 탭에서 저장 공간을 사용 중입니다. 해당 탭을 닫고 다시 시도해 주세요."));
  });
}

async function writeSourceFiles(files) {
  const database = await openFileDatabase();
  try {
    await new Promise((resolve, reject) => {
      const transaction = database.transaction(FILE_STORE_NAME, "readwrite");
      const store = transaction.objectStore(FILE_STORE_NAME);
      for (const file of files) {
        store.put({
          id: file.id,
          name: file.name,
          type: file.type,
          size: file.size,
          blob: file.blob
        });
      }
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error || new Error("원본 파일을 저장하지 못했습니다."));
      transaction.onabort = () => reject(transaction.error || new Error("원본 파일 저장이 취소되었습니다."));
    });
  } finally {
    database.close();
  }
}

async function readSourceFiles(ids) {
  const database = await openFileDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(FILE_STORE_NAME, "readonly");
      const store = transaction.objectStore(FILE_STORE_NAME);
      const requests = ids.map((id) => new Promise((res, rej) => {
        const request = store.get(id);
        request.onsuccess = () => request.result
          ? res({ record: request.result })
          : res({ error: new Error("저장된 원본 파일을 찾을 수 없습니다. 다시 업로드해 주세요.") });
        request.onerror = () => res({ error: request.error || new Error("원본 파일을 읽지 못했습니다.") });
      }));
      Promise.all(requests).then(resolve, reject);
      transaction.onerror = () => reject(transaction.error || new Error("IndexedDB에서 파일을 읽지 못했습니다."));
    });
  } finally {
    database.close();
  }
}

async function deleteSourceFiles(ids) {
  if (!ids.length || !window.indexedDB) return;
  const database = await openFileDatabase();
  try {
    await new Promise((resolve, reject) => {
      const transaction = database.transaction(FILE_STORE_NAME, "readwrite");
      const store = transaction.objectStore(FILE_STORE_NAME);
      ids.forEach((id) => store.delete(id));
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error || new Error("원본 파일을 삭제하지 못했습니다."));
      transaction.onabort = () => reject(transaction.error || new Error("원본 파일 삭제가 취소되었습니다."));
    });
  } finally {
    database.close();
  }
}

function setBusy(value) {
  busy = value;
  const analysisFailed = Boolean(pendingAnalysis && pendingAnalysis.failures.length);
  elements.courseForm.querySelectorAll("input, button").forEach((control) => {
    control.disabled = value || !storageReady;
  });
  elements.analyzeButton.disabled = value || !storageReady;
  elements.saveCourseButton.disabled = value || !storageReady || !pendingAnalysis ||
    pendingAnalysis.items.length === 0 || analysisFailed;
  elements.generateButton.disabled = value || state.courses.length === 0 || !storageReady || analysisFailed;
  elements.cancelEditButton.disabled = value;
}

function clearPreview() {
  pendingAnalysis = null;
  elements.analysisPreview.hidden = true;
  elements.saveCourseButton.disabled = true;
  elements.previewFailureMessage.hidden = true;
  elements.previewFailureList.hidden = true;
  elements.previewFailureList.replaceChildren();
}

function showPreview(data) {
  pendingAnalysis = data;
  elements.analysisPreview.hidden = false;
  elements.previewItemCount.textContent = String(data.items.length);
  const failedCount = data.failures.length;
  elements.previewSummary.textContent =
    `${data.items.length}개 학습 항목 · 목표 ${data.rounds}회독 · 총 ${data.items.length * data.rounds}개 회독 항목` +
    (failedCount ? ` · 분석 실패 ${failedCount}개 파일` : "");
  elements.previewList.replaceChildren();

  data.items.forEach((item) => {
    const row = document.createElement("li");
    const title = document.createElement("strong");
    title.textContent = item.title;
    const sources = document.createElement("ul");
    sources.className = "preview-sources";
    for (const source of item.sources) {
      const sourceRow = document.createElement("li");
      const amount = Number.isSafeInteger(source.unitCount) && source.unitCount > 0
        ? `${source.unitCount}${source.sourceType === "pdf" ? "쪽" : "슬라이드"}`
        : "분량 확인 불가";
      sourceRow.textContent = `${source.fileName} · ${amount}`;
      sources.append(sourceRow);
    }
    row.append(title, sources);
    elements.previewList.append(row);
  });

  elements.previewFailureList.replaceChildren();
  for (const failure of data.failures) {
    const row = document.createElement("li");
    const name = document.createElement("strong");
    name.textContent = failure.fileName;
    const reason = document.createElement("span");
    reason.textContent = failure.reason;
    row.append(name, reason);
    elements.previewFailureList.append(row);
  }
  elements.previewFailureMessage.hidden = failedCount === 0;
  elements.previewFailureList.hidden = failedCount === 0;
  elements.saveCourseButton.disabled = !storageReady || data.items.length === 0 || failedCount > 0;
  elements.generateButton.disabled = !storageReady || !state.courses.length || failedCount > 0;
}

function validateCourseFields() {
  const name = elements.courseName.value.trim();
  const examDate = elements.examDate.value;
  const rounds = Number(elements.roundCount.value);
  if (!name || !examDate) return "과목명과 시험 날짜를 입력해 주세요.";
  if (!Number.isSafeInteger(rounds) || rounds < 1) return "목표 회독 횟수는 1 이상의 정수로 입력해 주세요.";
  if (examDate <= todayString()) return "시험일이 오늘이거나 이미 지났습니다. 학습 가능한 날짜가 없으므로 오늘 이후를 선택해 주세요.";
  return null;
}

async function getFilesForAnalysis() {
  const selected = Array.from(elements.courseFiles.files);
  if (selected.length) {
    return selected.map((file) => ({
      id: makeId("file"),
      name: file.name,
      type: file.type,
      size: file.size,
      blob: file
    }));
  }
  if (!editingCourseId) return [];

  const course = state.courses.find((item) => item.id === editingCourseId);
  if (!course || !course.files.length) return [];
  let stored;
  try {
    stored = await readSourceFiles(course.files.map((file) => file.id));
  } catch (error) {
    return course.files.map((file) => ({
      id: file.id,
      name: file.name,
      analysisError: `IndexedDB에서 원본 파일을 읽지 못했습니다. ${error.message}`
    }));
  }
  return stored.map((result, index) => {
    if (result.error) {
      return {
        id: course.files[index].id,
        name: course.files[index].name,
        analysisError: result.error.message
      };
    }
    const record = result.record;
    return {
      id: record.id,
      name: record.name,
      type: record.type,
      size: record.size,
      blob: record.blob
    };
  });
}

async function analyzeSelectedFiles() {
  const fieldError = validateCourseFields();
  if (fieldError) {
    showStatus(fieldError, true);
    return;
  }

  clearPreview();
  setBusy(true);
  try {
    const files = await getFilesForAnalysis();
    if (!files.length) throw new Error("분석할 PDF 또는 PPTX 파일을 선택해 주세요.");
    const failures = [];
    for (let index = 0; index < files.length; index += 1) {
      showStatus(`${index + 1}/${files.length} 파일을 브라우저에서 분석하고 있습니다.`, false);
      try {
        if (files[index].analysisError) {
          throw new Error(files[index].analysisError);
        }
        const result = await globalThis.StudyDocumentAnalysis.analyzeFile(files[index].blob);
        files[index].sourceType = result.sourceType;
        files[index].unitCount = result.unitCount;
      } catch (error) {
        failures.push({
          fileName: files[index].name,
          reason: error.message
        });
      }
    }
    const items = globalThis.StudyDocumentAnalysis.groupFiles(
      files.filter((file) => file.sourceType && file.unitCount !== undefined)
    );

    const data = {
      name: elements.courseName.value.trim(),
      examDate: elements.examDate.value,
      rounds: Number(elements.roundCount.value),
      files,
      items,
      failures
    };
    showPreview(data);
    if (failures.length) {
      showStatus(
        `일부 파일을 분석하지 못했습니다. 실패 파일을 다시 업로드하거나 파일 선택을 바꾸세요. 실패 파일이 남아 있으면 저장하거나 일정을 생성할 수 없습니다.`,
        true
      );
    } else if (items.length) {
      showStatus("파일명에서 주차 정보를 묶고 파일별 분량을 확인했습니다. 학습 항목을 확인한 뒤 과목을 저장해 주세요.", false);
    } else {
      showStatus("업로드한 자료에서 학습 항목을 만들지 못했습니다.", true);
    }
  } catch (error) {
    showStatus(`자료 분석에 실패했습니다: ${error.message}`, true);
  } finally {
    setBusy(false);
  }
}

function courseFromPreview(data, id) {
  return {
    id,
    name: data.name,
    examDate: data.examDate,
    rounds: data.rounds,
    files: data.files.map(({ id: fileId, name, type, size, sourceType, unitCount }) =>
      ({ id: fileId, name, type, size, sourceType, unitCount })
    ),
    items: data.items
  };
}

async function saveCourse(event) {
  event.preventDefault();
  if (pendingAnalysis && pendingAnalysis.failures.length) {
    showStatus("분석에 실패한 파일이 있습니다. 실패 파일을 다시 업로드하거나 파일 선택을 바꾼 뒤 다시 분석해 주세요.", true);
    return;
  }
  if (!pendingAnalysis || !pendingAnalysis.items.length) {
    showStatus("먼저 학습 항목을 분석하고 미리보기해 주세요.", true);
    return;
  }
  if (pendingAnalysis.name !== elements.courseName.value.trim() ||
      pendingAnalysis.examDate !== elements.examDate.value ||
      pendingAnalysis.rounds !== Number(elements.roundCount.value)) {
    showStatus("입력 정보가 분석 결과와 달라졌습니다. 다시 분석해 주세요.", true);
    clearPreview();
    return;
  }

  const previous = state.courses.find((course) => course.id === editingCourseId);
  const id = editingCourseId || makeId("course");
  const nextCourse = courseFromPreview(pendingAnalysis, id);
  const nextState = {
    ...state,
    courses: editingCourseId
      ? state.courses.map((course) => course.id === editingCourseId ? nextCourse : course)
      : [...state.courses, nextCourse]
  };
  const oldFileIds = previous ? previous.files.map((file) => file.id) : [];
  const newFileIds = nextCourse.files.map((file) => file.id);
  const removedIds = oldFileIds.filter((fileId) => !newFileIds.includes(fileId));

  setBusy(true);
  try {
    await writeSourceFiles(pendingAnalysis.files);
    if (!saveState(nextState)) {
      await deleteSourceFiles(newFileIds.filter((fileId) => !oldFileIds.includes(fileId)));
      return;
    }
    try {
      await deleteSourceFiles(removedIds);
    } catch (error) {
      showStatus(`과목은 저장했지만 교체된 원본 파일 일부를 정리하지 못했습니다: ${error.message}`, true);
    }
    resetForm();
    render();
    showStatus(
      previous
        ? "과목 정보와 분석 결과를 수정했습니다. 새 항목을 일정에 반영하려면 일정을 다시 생성해 주세요."
        : "과목과 분석한 학습 항목을 저장했습니다.",
      false
    );
  } catch (error) {
    showStatus(`과목 또는 원본 파일을 저장하지 못했습니다: ${error.message}`, true);
  } finally {
    setBusy(false);
  }
}

function makeButton(label, className, action, id) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = label;
  button.dataset.action = action;
  button.dataset.id = id;
  return button;
}

function renderCourses() {
  elements.courseCount.textContent = String(state.courses.length);
  elements.courseList.replaceChildren();
  if (!state.courses.length) {
    const empty = document.createElement("p");
    empty.className = "empty-course";
    empty.textContent = "아직 등록한 과목이 없어요.";
    elements.courseList.append(empty);
    return;
  }

  const courses = [...state.courses].sort((a, b) => a.examDate.localeCompare(b.examDate));
  for (const course of courses) {
    const card = document.createElement("article");
    card.className = "course-card";
    const top = document.createElement("div");
    top.className = "course-card-top";
    const name = document.createElement("h3");
    name.className = "course-name";
    name.textContent = course.name;
    const exam = document.createElement("span");
    exam.className = "course-exam";
    exam.textContent = formatDate(course.examDate, { month: "numeric", day: "numeric" });
    top.append(name, exam);

    const details = document.createElement("p");
    details.className = "course-details";
    details.textContent = `${course.files.length}개 파일 · ${course.items.length}개 학습 항목 · ${course.rounds}회독`;
    const fileNames = document.createElement("p");
    fileNames.className = "course-files";
    fileNames.textContent = course.files.map((file) => file.name).join(" · ");

    const actions = document.createElement("div");
    actions.className = "course-actions";
    actions.append(
      makeButton("수정", "text-button", "edit", course.id),
      makeButton("삭제", "text-button danger", "delete", course.id)
    );
    card.append(top, details, fileNames, actions);
    elements.courseList.append(card);
  }
}

function progressCounts(entries) {
  const completed = entries.filter((entry) => entry.completed).length;
  const total = entries.length;
  return { completed, total, percent: total ? Math.round((completed / total) * 100) : 0 };
}

function makeProgressBar(percent, label) {
  const track = document.createElement("div");
  track.className = "progress-track";
  track.setAttribute("role", "progressbar");
  track.setAttribute("aria-label", label);
  track.setAttribute("aria-valuemin", "0");
  track.setAttribute("aria-valuemax", "100");
  track.setAttribute("aria-valuenow", String(percent));
  const fill = document.createElement("div");
  fill.className = "progress-fill";
  fill.style.width = `${percent}%`;
  track.append(fill);
  return track;
}

function appendProgressCard(container, titleText, entries, className) {
  const counts = progressCounts(entries);
  const card = document.createElement("div");
  card.className = className;
  const header = document.createElement("div");
  header.className = "subject-progress-header";
  const title = document.createElement("span");
  title.textContent = titleText;
  const percent = document.createElement("span");
  percent.textContent = `${counts.percent}% · ${counts.completed}/${counts.total}`;
  header.append(title, percent);
  card.append(header, makeProgressBar(counts.percent, `${titleText} 진행률`));
  container.append(card);
}

function renderEmptySchedule() {
  const empty = document.createElement("div");
  empty.className = "schedule-empty";
  const icon = document.createElement("span");
  icon.className = "empty-illustration";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = "▤";
  const title = document.createElement("strong");
  title.textContent = state.courses.length ? "아직 공부 일정이 없어요" : "먼저 과목과 자료를 등록해 주세요";
  const copy = document.createElement("p");
  copy.textContent = state.courses.length
    ? "미리보기한 학습 항목을 바탕으로 시험 전날까지의 일정을 만들어 보세요."
    : "과목명, 시험 날짜, PDF·PPTX 자료와 목표 회독 횟수를 입력해 주세요.";
  empty.append(icon, title, copy);
  elements.scheduleContent.append(empty);
}

function groupByDate(entries) {
  const groups = new Map();
  for (const entry of entries) {
    if (!groups.has(entry.date)) groups.set(entry.date, []);
    groups.get(entry.date).push(entry);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
}

function entrySources(entry) {
  if (Array.isArray(entry.sources)) return entry.sources;
  return [{
    fileId: entry.fileId,
    fileName: entry.fileName,
    sourceType: entry.sourceType,
    unitCount: entry.endPage
  }];
}

function sourceList(sources) {
  const list = document.createElement("ul");
  for (const source of sources) {
    const item = document.createElement("li");
    const amount = Number.isInteger(source.unitCount) && source.unitCount > 0
      ? `${source.unitCount}${source.sourceType === "pdf" ? "쪽" : "슬라이드"}`
      : "분량 확인 불가";
    item.textContent = `${source.fileName} · ${amount}`;
    list.append(item);
  }
  return list;
}

function renderSchedule() {
  elements.scheduleContent.replaceChildren();
  elements.generateButtonText.textContent = state.schedule ? "일정 다시 생성" : "공부 일정 생성";
  const analysisFailed = Boolean(pendingAnalysis && pendingAnalysis.failures.length);
  elements.generateButton.disabled = busy || !state.courses.length || !storageReady || analysisFailed;
  if (!state.schedule || !state.schedule.entries.length) {
    renderEmptySchedule();
    return;
  }

  const entries = state.schedule.entries;
  const overall = progressCounts(entries);
  const overview = document.createElement("section");
  overview.className = "progress-overview";
  overview.setAttribute("aria-label", "전체 학습 진행률");
  const overviewMain = document.createElement("div");
  const title = document.createElement("p");
  title.className = "progress-title";
  title.textContent = "전체 진행률";
  const description = document.createElement("p");
  description.className = "progress-title";
  description.textContent = `${overall.completed} / ${overall.total}개 완료`;
  overviewMain.append(title, description, makeProgressBar(overall.percent, "전체 학습 진행률"));
  const percentage = document.createElement("strong");
  percentage.className = "progress-percent";
  percentage.textContent = `${overall.percent}%`;
  overview.append(overviewMain, percentage);
  elements.scheduleContent.append(overview);

  const courseGroups = new Map();
  const roundGroups = new Map();
  for (const entry of entries) {
    if (!courseGroups.has(entry.courseId)) courseGroups.set(entry.courseId, []);
    courseGroups.get(entry.courseId).push(entry);
    const key = `${entry.courseId}:${entry.round}`;
    if (!roundGroups.has(key)) roundGroups.set(key, []);
    roundGroups.get(key).push(entry);
  }

  const courseProgress = document.createElement("section");
  courseProgress.className = "subject-progress";
  courseProgress.setAttribute("aria-label", "과목별 진행률");
  for (const courseEntries of courseGroups.values()) {
    appendProgressCard(courseProgress, courseEntries[0].courseName, courseEntries, "subject-progress-card");
  }
  elements.scheduleContent.append(courseProgress);

  const roundProgress = document.createElement("section");
  roundProgress.className = "subject-progress round-progress";
  roundProgress.setAttribute("aria-label", "회독별 진행률");
  for (const roundEntries of roundGroups.values()) {
    appendProgressCard(
      roundProgress,
      `${roundEntries[0].courseName} · ${roundEntries[0].round}회독`,
      roundEntries,
      "subject-progress-card"
    );
  }
  elements.scheduleContent.append(roundProgress);

  const list = document.createElement("div");
  list.className = "schedule-list";
  for (const [date, dayEntries] of groupByDate(entries)) {
    const day = document.createElement("section");
    day.className = "day-card";
    const heading = document.createElement("div");
    heading.className = "day-heading";
    const dateLabel = document.createElement("div");
    dateLabel.className = "day-date";
    const dateStrong = document.createElement("strong");
    dateStrong.textContent = formatDate(date, { month: "long", day: "numeric" });
    const weekday = document.createElement("span");
    weekday.textContent = formatDate(date, { weekday: "long" });
    dateLabel.append(dateStrong, weekday);
    const total = document.createElement("span");
    total.className = "day-total";
    total.textContent = `${dayEntries.length}개 항목`;
    heading.append(dateLabel, total);

    const taskList = document.createElement("div");
    taskList.className = "task-list";
    for (const entry of dayEntries) {
      const row = document.createElement("div");
      row.className = `task-row${entry.completed ? " is-complete" : ""}`;
      const checkbox = document.createElement("input");
      checkbox.className = "task-check";
      checkbox.type = "checkbox";
      checkbox.checked = entry.completed;
      checkbox.dataset.action = "toggle";
      checkbox.dataset.id = entry.id;
      checkbox.setAttribute("aria-label", `${entry.courseName} ${entry.round}회독 ${entry.itemTitle} 완료`);
      const copy = document.createElement("span");
      copy.className = "task-copy";
      const courseName = document.createElement("span");
      courseName.className = "task-course";
      courseName.textContent = `${entry.courseName} · ${entry.round}회독`;
      const detail = document.createElement("span");
      detail.className = "task-range";
      detail.textContent = entry.itemTitle;
      const sourceDetails = document.createElement("details");
      sourceDetails.className = "task-sources";
      const sourceSummary = document.createElement("summary");
      const sources = entrySources(entry);
      sourceSummary.textContent = `원본 파일 ${sources.length}개 보기`;
      sourceDetails.append(sourceSummary, sourceList(sources));
      copy.append(courseName, detail, sourceDetails);
      row.append(checkbox, copy);
      taskList.append(row);
    }
    day.append(heading, taskList);
    list.append(day);
  }
  elements.scheduleContent.append(list);
}

function render() {
  elements.todayLabel.textContent = formatDate(todayString(), {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long"
  });
  renderCourses();
  renderSchedule();
  const controls = elements.courseForm.querySelectorAll("input, button");
  controls.forEach((control) => { control.disabled = !storageReady || busy; });
  elements.analyzeButton.disabled = !storageReady || busy;
  const analysisFailed = Boolean(pendingAnalysis && pendingAnalysis.failures.length);
  elements.saveCourseButton.disabled = !storageReady || busy || !pendingAnalysis ||
    pendingAnalysis.items.length === 0 || analysisFailed;
  elements.cancelEditButton.hidden = !editingCourseId;
  elements.generateButton.disabled = !storageReady || busy || !state.courses.length || analysisFailed;
}

function resetForm() {
  elements.courseForm.reset();
  elements.roundCount.value = "1";
  elements.courseFiles.value = "";
  editingCourseId = null;
  clearPreview();
  elements.formTitle.textContent = "과목 정보 등록";
  elements.saveCourseButton.textContent = "과목 등록";
  elements.cancelEditButton.hidden = true;
  setDateMinimum();
  render();
}

async function startEditing(courseId) {
  const course = state.courses.find((item) => item.id === courseId);
  if (!course) return;
  editingCourseId = course.id;
  elements.courseName.value = course.name;
  elements.examDate.value = course.examDate;
  elements.roundCount.value = String(course.rounds);
  elements.courseFiles.value = "";
  elements.formTitle.textContent = "과목 정보 수정";
  elements.saveCourseButton.textContent = "수정 내용 저장";
  clearPreview();
  render();
  showStatus("자료를 바꾸지 않는 경우 파일 선택을 비워 두고 분석하면 저장된 자료를 다시 사용합니다.", false);
  elements.courseName.focus();
}

async function removeCourse(courseId) {
  const course = state.courses.find((item) => item.id === courseId);
  if (!course || !window.confirm(`'${course.name}' 과목 정보와 일정 항목을 삭제할까요?`)) return;
  const nextState = {
    courses: state.courses.filter((item) => item.id !== courseId),
    schedule: state.schedule
      ? { ...state.schedule, entries: state.schedule.entries.filter((entry) => entry.courseId !== courseId) }
      : null
  };
  if (!saveState(nextState)) return;
  render();
  try {
    await deleteSourceFiles(course.files.map((file) => file.id));
    showStatus("과목과 연결된 원본 파일을 삭제했습니다.", false);
  } catch (error) {
    showStatus(`과목은 삭제했지만 IndexedDB 원본 파일을 정리하지 못했습니다: ${error.message}`, true);
  }
}

function makeSchedule(courses) {
  const startDate = todayString();
  const entries = [];
  for (const course of courses) {
    if (course.examDate <= startDate) {
      throw new Error(`'${course.name}' 과목의 시험일이 오늘이거나 지났습니다. 학습 가능한 날짜가 없습니다.`);
    }
    if (!course.items.length) {
      throw new Error(`'${course.name}' 과목에서 학습 항목이 없습니다. 자료를 다시 분석해 주세요.`);
    }

    const availableDays = dateOrdinal(course.examDate) - dateOrdinal(startDate);
    const totalEntries = course.items.length * course.rounds;
    if (!Number.isSafeInteger(totalEntries)) {
      throw new Error(`'${course.name}' 과목의 회독 횟수가 너무 커서 일정을 생성할 수 없습니다.`);
    }
    for (let index = 0; index < totalEntries; index += 1) {
      const itemIndex = index % course.items.length;
      const round = Math.floor(index / course.items.length) + 1;
      const dayIndex = Math.floor(index * availableDays / totalEntries);
      const taskDate = parseLocalDate(startDate);
      taskDate.setDate(taskDate.getDate() + dayIndex);
      const item = course.items[itemIndex];
      const sources = Array.isArray(item.sources)
        ? item.sources.map((source) => ({ ...source }))
        : [{
          fileId: item.fileId,
          fileName: item.fileName,
          sourceType: item.sourceType,
          unitCount: item.endPage
        }];
      const firstSource = sources[0];
      entries.push({
        id: makeId("task"),
        courseId: course.id,
        courseName: course.name,
        itemId: item.id,
        itemTitle: item.title,
        sources,
        fileId: firstSource.fileId,
        fileName: firstSource.fileName,
        sourceType: firstSource.sourceType,
        startPage: 1,
        endPage: firstSource.unitCount,
        round,
        itemOrder: itemIndex,
        date: localDateString(taskDate),
        completed: false
      });
    }
  }
  entries.sort((a, b) =>
    a.date.localeCompare(b.date) ||
    a.courseName.localeCompare(b.courseName) ||
    a.round - b.round ||
    a.itemOrder - b.itemOrder
  );
  return { generatedAt: new Date().toISOString(), entries };
}

function generateSchedule() {
  if (pendingAnalysis && pendingAnalysis.failures.length) {
    showStatus("분석에 실패한 파일이 있습니다. 실패 파일을 해결한 뒤 일정을 생성해 주세요.", true);
    return;
  }
  if (!state.courses.length) {
    showStatus("일정을 만들 과목 정보를 먼저 등록해 주세요.", true);
    return;
  }
  try {
    const schedule = makeSchedule(state.courses);
    if (saveState({ ...state, schedule })) {
      render();
      showStatus("과목별 독립 일정이 생성됐습니다. 새 일정은 미완료 상태로 시작합니다.", false);
    }
  } catch (error) {
    showStatus(error.message, true);
  }
}

function toggleTask(taskId, completed) {
  if (!state.schedule) return;
  const schedule = {
    ...state.schedule,
    entries: state.schedule.entries.map((entry) =>
      entry.id === taskId ? { ...entry, completed } : entry
    )
  };
  saveState({ ...state, schedule });
  renderSchedule();
}

function handleCourseListClick(event) {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  if (button.dataset.action === "edit") startEditing(button.dataset.id);
  if (button.dataset.action === "delete") removeCourse(button.dataset.id);
}

function handleScheduleChange(event) {
  const checkbox = event.target.closest('input[data-action="toggle"]');
  if (checkbox) toggleTask(checkbox.dataset.id, checkbox.checked);
}

function handleFormChange(event) {
  if (event.target.matches("input")) clearPreview();
}

function initialize() {
  loadState();
  setDateMinimum();
  elements.courseForm.addEventListener("submit", saveCourse);
  elements.courseForm.addEventListener("input", handleFormChange);
  elements.courseForm.addEventListener("change", handleFormChange);
  elements.analyzeButton.addEventListener("click", analyzeSelectedFiles);
  elements.cancelEditButton.addEventListener("click", resetForm);
  elements.courseList.addEventListener("click", handleCourseListClick);
  elements.generateButton.addEventListener("click", generateSchedule);
  elements.scheduleContent.addEventListener("change", handleScheduleChange);
  elements.examDate.addEventListener("change", () => {
    if (elements.examDate.value && elements.examDate.value <= todayString()) {
      showStatus("시험일이 오늘이거나 이미 지났습니다. 학습 가능한 날짜가 없으므로 오늘 이후를 선택해 주세요.", true);
    }
  });
  render();
}

initialize();
