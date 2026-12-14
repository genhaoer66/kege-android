(function () {
"use strict";
const $ = (id) => document.getElementById(id);
const native = globalThis.NativeBridge;
const storage = globalThis.NativeStorage;
const nativeRequest = KegeBridge.createNativeRequest();
const session = new KegeDirect.DirectSession({request: async (options) => {
  // 只读取既有阶段标签，不把请求参数、响应或诊断内容用作进度文案。
  const round = loginRound;
  const prefetchRound = backgroundPrefetch?.round;
  if (round?.cancelled || (!round && prefetchRound?.cancelled)) throw new Error();
  if (round?.step === 1 && /^课表/.test(session.trace[session.trace.length - 1]?.stage || "")) progress(2, "正在读取课表");
  const response = await nativeRequest(options);
  if (round?.cancelled || (!round && prefetchRound?.cancelled)) throw new Error();
  return response;
},
  authBase: native.authBase(), eamsBase: native.eamsBase(),
  beginRound: () => native.beginRound(), endRound: () => native.endRound(),
  beginExamRound: () => native.beginExamRound(), beginGradeRound: () => native.beginGradeRound(),
  beginProfileRound: () => native.beginProfileRound?.(), finishRound: () => native.finishRound(),
  beginResumeRound: typeof native.beginResumeRound === "function" ? () => native.beginResumeRound() : undefined,
  hasAuthSession: typeof native.hasAuthSession === "function" ? () => native.hasAuthSession() : undefined,
  hasEamsSession: typeof native.hasEamsSession === "function" ? () => native.hasEamsSession() : undefined,
  clearEamsCookies: typeof native.clearEamsCookies === "function" ? () => native.clearEamsCookies() : undefined,
  clearAuthCookies: typeof native.clearAuthCookies === "function" ? () => native.clearAuthCookies() : undefined,
  setPersistSession: typeof native.setPersistSession === "function" ? (flag) => native.setPersistSession(flag) : undefined,
  cachedSemesters: () => {
    try { return JSON.parse(storage.listSemesters?.() || "[]"); }
    catch (_) { return []; }
  }});
const api = KegeDirect.createExamApi(session, storage, globalThis.localStorage);
const gradeApi = KegeDirect.createGradeApi(session, storage);
const node = (tag, className, text) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text != null) element.textContent = text;
  return element;
};
const examPicker = $("exam-picker");
function refreshExamTerms(selected = examPicker.value) {
  const terms = api.terms();
  examPicker.replaceChildren(new Option("学校默认学期", "current"),
    ...terms.map(({id, label}) => new Option(label, id)));
  examPicker.value = terms.some(({id}) => id === selected) ? selected : "current";
  const historyBtn = $("exam-history-btn");
  if (historyBtn) historyBtn.hidden = terms.length > 0;
  globalThis.KegeSyncPickers?.();
}
const DIAGNOSTIC_MODE_KEY = "kege.direct.diagnosticMode";
let diagnosticMode = false;
try { diagnosticMode = globalThis.localStorage?.getItem(DIAGNOSTIC_MODE_KEY) === "1"; } catch (_) {}
let lastDiagnostic = "";
let lastExamMessage = "";
let lastExamDiagnostic = "";
function syncDiagnosticUI() {
  const item = $("settings-item-diagnostic");
  if (item) item.hidden = !diagnosticMode;
  const field = $("sync-diagnostic");
  if (field) {
    field.value = diagnosticMode ? lastDiagnostic : "";
    field.hidden = !diagnosticMode || !lastDiagnostic;
  }
  const loginSlot = $("login-diagnostic-slot");
  if (loginSlot) loginSlot.hidden = !diagnosticMode || !lastDiagnostic;
  const examLine = $("exam-round-status");
  if (examLine && (lastExamMessage || lastExamDiagnostic)) {
    examLine.textContent = diagnosticMode ? [lastExamMessage, lastExamDiagnostic].filter(Boolean).join(" ") : lastExamMessage;
  }
}
function applyDiagnosticMode(enabled) {
  diagnosticMode = Boolean(enabled);
  try {
    if (diagnosticMode) globalThis.localStorage?.setItem(DIAGNOSTIC_MODE_KEY, "1");
    else globalThis.localStorage?.removeItem(DIAGNOSTIC_MODE_KEY);
  } catch (_) {}
  syncDiagnosticUI();
}
const examStatus = (message, diagnostic = "") => {
  lastExamMessage = message || "";
  lastExamDiagnostic = diagnostic || "";
  if (diagnostic) lastDiagnostic = diagnostic;
  const examLine = $("exam-round-status");
  if (examLine) {
    examLine.textContent = diagnosticMode ? [lastExamMessage, lastExamDiagnostic].filter(Boolean).join(" ") : lastExamMessage;
  }
  syncDiagnosticUI();
};
const examView = KegeExams.createView($, node, () => api.exams(examPicker.value), () => null, true, {
  readOnly: true,
  onRetry: (trigger) => { void handleExamSync(trigger); }
});
const gradePicker = $("grade-picker");
const gradeView = KegeGrades.createView($, node, () => gradeApi.grades(gradePicker.value), {direct: true});
function refreshGradeTerms(selected = gradePicker.value) {
  const terms = typeof gradeApi.populatedTerms === "function" ? gradeApi.populatedTerms() : gradeApi.terms();
  const hasCurrent = typeof gradeApi.hasCurrentGrades === "function" ? gradeApi.hasCurrentGrades() : true;
  const options = [];
  if (hasCurrent || !terms.length) options.push(new Option("学校默认学期", "current"));
  for (const {id, label} of terms) options.push(new Option(label, id));
  gradePicker.replaceChildren(...options);
  if (options.some((opt) => opt.value === selected)) gradePicker.value = selected;
  else if (options.length) gradePicker.value = options[0].value;
  globalThis.KegeSyncPickers?.();
}
const gradeStatus = (message, diagnostic = "") => {
  $("grade-round-status").textContent = message;
  status("", diagnostic);
};
function readCachedProfile() {
  try { return JSON.parse(storage.loadProfile?.() || "null"); }
  catch (_) { return null; }
}
function hasCachedProfileFor(studentId) {
  if (!studentId) return false;
  const cached = readCachedProfile();
  return Boolean(
    cached &&
    cached.studentId === studentId &&
    (cached.college || cached.major || cached.className) &&
    cached.enrollDate &&
    cached.graduateDate
  );
}
function parseIsoDayUtc(iso) {
  const m = typeof iso === "string" && /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const ts = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isFinite(ts) ? ts : null;
}
function todayBeijingUtc() {
  const iso = globalThis.KegeDirectCalendar?.todayInBeijing
    ? globalThis.KegeDirectCalendar.todayInBeijing(new Date())
    : new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  return parseIsoDayUtc(iso);
}
function formatSnutJourney(name, enrollDate, graduateDate) {
  const start = parseIsoDayUtc(enrollDate);
  const end = parseIsoDayUtc(graduateDate);
  const today = todayBeijingUtc();
  if (start === null || end === null || today === null || end <= start) return null;
  const DAY = 86400000;
  const who = name || "同学";
  const elapsed = Math.floor((today - start) / DAY);
  const remaining = Math.floor((end - today) / DAY);
  const total = Math.max(1, Math.floor((end - start) / DAY));
  const percent = Math.max(0, Math.min(100, Math.round((elapsed / total) * 100)));
  let text;
  if (elapsed < 0) {
    text = `你好，${who}，距离入校还有 ${Math.abs(elapsed)} 天，距离毕业还有 ${remaining} 天`;
  } else if (remaining > 0) {
    text = `你好，${who}，这是你在陕理工的第 ${elapsed + 1} 天，距离毕业还有 ${remaining} 天`;
  } else if (remaining === 0) {
    text = `你好，${who}，这是你在陕理工的第 ${elapsed + 1} 天，今天是毕业日`;
  } else {
    text = `你好，${who}，你已从陕理工毕业 ${Math.abs(remaining)} 天`;
  }
  return {text, percent, span: `${enrollDate} ~ ${graduateDate}`};
}
function syncScreenSecurity() {
  const secure = !$("login").hidden || $("app").hidden;
  try { globalThis.KegeDirectUpdate?.setScreenSecure?.(secure); } catch (_) {}
}
function renderProfileCard() {
  const card = $("profile-card");
  if (!card) return;
  let profile = readCachedProfile();
  if (!profile) {
    try {
      const creds = JSON.parse(storage.loadCredentials?.() || "null");
      if (creds?.username) profile = {studentId: creds.username, name: null, role: "学生"};
    } catch (_) {}
  }
  card.hidden = false;
  const name = (profile?.name || "").trim();
  const studentId = (profile?.studentId || "").trim();
  const hasDetail = Boolean(profile?.college || profile?.major || profile?.className);
  const journey = formatSnutJourney(name, profile?.enrollDate, profile?.graduateDate);
  $("profile-avatar").textContent = name ? name.slice(0, 1) : "我";
  $("profile-name").textContent = name || (studentId ? "已登录同学" : "未同步个人信息");
  $("profile-student-id").textContent = studentId || "未同步";
  const roleBadge = $("profile-role");
  roleBadge.textContent = profile?.role || "学生";
  roleBadge.hidden = !(name || studentId);
  const statusBadge = $("profile-status");
  statusBadge.textContent = profile?.status || "";
  statusBadge.hidden = !profile?.status;
  if ($("profile-detail-name")) $("profile-detail-name").textContent = name || "—";
  if ($("profile-gender")) $("profile-gender").textContent = profile?.gender || "—";
  $("profile-college").textContent = profile?.college || "—";
  $("profile-major").textContent = profile?.major || "—";
  $("profile-class").textContent = profile?.className || "—";
  $("profile-grade").textContent = profile?.grade || "—";
  $("profile-campus").textContent = profile?.campus || "—";
  $("profile-education").textContent = profile?.education || "—";
  const journeyBox = $("profile-journey");
  if (journeyBox) {
    journeyBox.hidden = !journey;
    if (journey) {
      $("profile-journey-text").textContent = journey.text;
      $("profile-journey-progress").value = journey.percent;
      $("profile-journey-span").textContent = journey.span;
    }
  }
  $("profile-meta").hidden = !hasDetail;
  $("profile-sync-hint").hidden = hasDetail && Boolean(journey);
}
window.KegeRefreshProfileCard = renderProfileCard;
// Why the school showed no grades decides what the student should do next.
const unpublishedMessage = () => {
  if (gradeApi.unpublishedReason(gradePicker.value) === "GRADE_EVALUATION_REQUIRED") {
    return "请先完成评教，再查看这个学期的成绩。学校在评教完成前不显示成绩。请到教务系统的“评教”页面完成后，回到这里重新同步。已保留你本机已有的成绩。";
  }
  return gradePicker.value === "current"
    ? "这个学期的成绩还没有公布，通常是还没考试或成绩尚未录入。想看往期成绩，请点“获取往期学期”。"
    : "所选学期的成绩还没有公布，已保留你本机已有的成绩。";
};
let busy = false;
let hasCache = false;
let loginRound = null;
let backgroundPrefetch = null;
let challengeRevealed = false;
let precacheTask = null;
let expiredTrigger = null;
const status = (message, diagnostic = "", publishToSettings = true) => {
  if (message) {
    const line = $("sync-status");
    line.hidden = false;
    line.textContent = message;
    if (publishToSettings) $("app-sync-status").textContent = message;
  }
  lastDiagnostic = diagnostic || "";
  syncDiagnosticUI();
};
function progress(step, message) {
  loginRound.step = step;
  const bar = $("sync-progress");
  bar.dataset.step = String(step);
  bar.setAttribute("aria-valuenow", String(step));
  bar.hidden = false;
  status(`${message} ${step}/3`, "", false);
}
function moveProgress(inApp) {
  const slot = $(inApp ? "app-progress-slot" : "login-progress-slot");
  slot.append($("direct-progress"));
  $("app-progress-slot").hidden = !inApp;
}
function finishLogin() {
  if ($("login").hidden && session.active) clearLogin();
  loginRound = null;
  busy = false;
  $("sync-progress").hidden = true;
  moveProgress(false);
  controls();
}
function beginLogin(message) {
  busy = true;
  loginRound = {step: 0, cancelled: false};
  progress(1, message);
  controls();
  return loginRound;
}
function controls() {
  const pending = Boolean(session.challenge);
  const showChallenge = pending && challengeRevealed && $("captcha-image").hasAttribute("src");
  $("credentials").disabled = busy;
  $("challenge").hidden = !showChallenge;
  $("challenge").disabled = busy || !showChallenge;
  $("submit").disabled = busy;
  examPicker.disabled = gradePicker.disabled = busy;
  $("exam-terms").disabled = $("sync-exams").disabled = $("exam-refresh").disabled =
    $("sync-grades").disabled = $("grade-terms").disabled = $("grade-refresh").disabled = busy;
  if ($("exam-history-btn")) $("exam-history-btn").disabled = busy;
  $("logout-button").disabled = $("relogin").disabled = $("menu-sync").disabled = busy;
  $("login-back").disabled = busy;
  $("cancel").hidden = !loginRound || loginRound.cancelled;
  $("direct-form").setAttribute("aria-busy", String(busy && !$("login").hidden));
  if (!pending) $("captcha-image").removeAttribute("src");
  globalThis.KegeSyncPickers?.();
}
function showPreparation(next, refresh = false) {
  $("captcha").value = "";
  if (next.imageDataUrl) {
    $("captcha-image").src = next.imageDataUrl;
    $("challenge-label").textContent = `图形验证码 · 第 ${next.attempt} / 3 次`;
    if (next.refreshed || refresh) status("请重新输入验证码。", session.authResult ? session.diagnostic() : "");
    else $("sync-status").hidden = true;
  } else {
    $("sync-status").hidden = true;
  }
}
function clearLogin() {
  if (backgroundPrefetch) backgroundPrefetch.round.cancelled = true;
  backgroundPrefetch = null;
  if (precacheTask) precacheTask.cancelled = true;
  challengeRevealed = false;
  session.stop();
  $("password").value = $("captcha").value = "";
  controls();
}
function startBackgroundPrefetch() {
  if (busy || session.active || $("login").hidden || backgroundPrefetch) return;
  const round = {cancelled: false};
  const entry = {round, result: null, error: null, promise: null};
  backgroundPrefetch = entry;
  entry.promise = (async () => {
    try {
      const next = await session.prefetch({refresh: false, requireCaptcha: false});
      if (round.cancelled || backgroundPrefetch !== entry) return;
      entry.result = next;
      if (next.imageDataUrl) {
        $("captcha-image").src = next.imageDataUrl;
        $("challenge-label").textContent = `图形验证码 · 第 ${next.attempt} / 3 次`;
      }
    } catch (reason) {
      if (!round.cancelled && backgroundPrefetch === entry) entry.error = reason;
    } finally {
      if (backgroundPrefetch === entry) entry.promise = null;
      controls();
    }
  })();
}
async function prefetch(refresh = false) {
  if (busy || (session.active && !refresh) || $("login").hidden) return;
  if (backgroundPrefetch) backgroundPrefetch.round.cancelled = true;
  backgroundPrefetch = null;
  $("captcha").value = "";
  $("captcha-image").removeAttribute("src");
  const round = beginLogin(refresh ? "正在更换图片" : "正在准备登录");
  try {
    const next = await session.prefetch({refresh, requireCaptcha: refresh});
    if (!round.cancelled) {
      if (refresh) challengeRevealed = Boolean(session.challenge);
      showPreparation(next, refresh);
    }
  } catch (reason) {
    if (!round.cancelled) status(reason instanceof KegeSession.SessionError ? reason.message : "无法预取学校登录页。", session.diagnostic());
  } finally {
    finishLogin();
    if (refresh && session.challenge && challengeRevealed) $("captcha").focus();
  }
}
$("risk-toggle").onclick = () => {
  const details = $("risk-details");
  details.hidden = !details.hidden;
  $("risk-toggle").setAttribute("aria-expanded", String(!details.hidden));
  $("risk-toggle").textContent = details.hidden ? "了解详情" : "收起详情";
};
if ($("profile-sync-btn")) $("profile-sync-btn").onclick = () => { void syncWithResume(); };
$("refresh-captcha").onclick = () => prefetch(true);
function showLogin() {
  if (busy) return;
  clearLogin();
  ["boot", "fatal", "app"].forEach((id) => { $(id).hidden = true; });
  $("boot").setAttribute("aria-busy", "false");
  $("login").hidden = false;
  syncScreenSecurity();
  $("risk-details").hidden = true;
  $("risk-toggle").setAttribute("aria-expanded", "false");
  $("risk-toggle").textContent = "了解详情";
  $("login-diagnostic-slot").append($("sync-diagnostic"));
  $("login-back").hidden = !hasCache && KegeApi.handle("/api/timetable").status !== 200;
  try {
    const stored = JSON.parse(storage.loadCredentials() || "null");
    if (stored) {
      $("username").value = stored.username;
      $("password").value = stored.password;
      $("remember").checked = true;
    }
  } catch (_) { status("未能读取本机保存的登录信息。"); }
  $("direct-title").focus();
  startBackgroundPrefetch();
}
async function completeTimetableAndFollowup(round, value, profile, {saveCreds = false, remember = false, username = "", password = ""} = {}) {
  challengeRevealed = false;
  backgroundPrefetch = null;
  const saved = storage.saveSnapshot(JSON.stringify(value), value.updatedAt, value.semesterId);
  const credentialsSaved = !saveCreds || !remember || storage.saveCredentials(username, password);
  const cachedProfile = readCachedProfile();
  const currentStudentId = (profile?.studentId || username || cachedProfile?.studentId || "").trim();
  const reuseCachedProfile = hasCachedProfileFor(currentStudentId);
  if (!reuseCachedProfile && profile && typeof storage.saveProfile === "function") {
    storage.saveProfile(JSON.stringify(profile), profile.updatedAt || value.updatedAt);
  }
  renderProfileCard();
  if (saveCreds) {
    $("password").value = $("captcha").value = "";
    $("direct-form").reset();
  }
  if (saved) {
    hasCache = true;
    $("settings-diagnostic-slot").append($("sync-diagnostic"));
    const settings = KegeApi.handle("/api/settings", {selectedSemesterId: value.semesterId}, "POST");
    moveProgress(true);
    await window.KegeAppReload(settings.status === 200 ? undefined : value.semesterId);
    syncScreenSecurity();
    if (!$("app").hidden) $("course-entry").focus({preventScroll: true});
  }
  if (round.cancelled) return null;
  status(!saved ? "已读取课表，但未能写入本机缓存。" : !credentialsSaved ? "课表已保存，但未能记住登录信息。" : "课表已同步，正在后台更新考试与成绩…");
  return {saved, credentialsSaved, reuseCachedProfile};
}
async function syncWithResume() {
  if (busy) return;
  if (typeof native.hasSavedSession !== "function" || !native.hasSavedSession()) {
    showLogin();
    return;
  }
  await stopPrecache();
  if (busy || session.active) return;
  moveProgress(true);
  const round = beginLogin("正在恢复登录并同步课表");
  let followupArgs = null;
  try {
    const resumed = await session.resumeTimetable();
    if (round.cancelled) return;
    if (!resumed || !resumed.restored) {
      finishLogin();
      showLogin();
      status("登录状态已过期，请重新登录。");
      return;
    }
    followupArgs = await completeTimetableAndFollowup(round, resumed.snapshot, resumed.profile, {saveCreds: false});
  } catch (reason) {
    if (!round.cancelled) {
      status(failureText(reason, reason instanceof KegeSession.SessionError ? reason.message : "同步或本机存储失败，未用异常响应覆盖缓存。"),
        session.diagnostic());
    }
  } finally {
    finishLogin();
    if (followupArgs) void startPostLoginFollowup(followupArgs);
  }
}
window.KegeNetworkLogin = {show: showLogin};
window.KegeDirectSync = syncWithResume;
window.KegeDirectRelogin = showLogin;
window.KegeDirectViews = {
  exam: {enter() { refreshExamTerms(); examView.enter(); }, leave() { examView.leave(); }},
  grade: {enter() { refreshGradeTerms(); gradeView.enter(); }, leave() { gradeView.leave(); }}
};
$("login-back").onclick = () => {
  clearLogin();
  $("direct-form").reset();
  status("");
  $("settings-diagnostic-slot").append($("sync-diagnostic"));
  window.KegeAppReload();
};
$("direct-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (busy) return;
  const remember = $("remember").checked;
  const username = $("username").value.trim();
  const password = $("password").value;

  if (!challengeRevealed) {
    const stale = session.prepared && Date.now() - session.prepared.fetchedAt >= 120_000;
    if (backgroundPrefetch?.promise || !session.prepared || stale) {
      const round = beginLogin("正在加载验证码");
      try {
        if (backgroundPrefetch?.promise && !stale) {
          await backgroundPrefetch.promise;
          if (round.cancelled) return;
          if (backgroundPrefetch?.error || !session.prepared) {
            backgroundPrefetch = null;
            const next = await session.prefetch({refresh: false, requireCaptcha: false});
            if (!round.cancelled && next.imageDataUrl) showPreparation(next);
          }
        } else {
          backgroundPrefetch = null;
          const next = await session.prefetch({refresh: Boolean(stale), requireCaptcha: false});
          if (!round.cancelled && next.imageDataUrl) showPreparation(next);
        }
      } catch (reason) {
        if (!round.cancelled) {
          status(reason instanceof KegeSession.SessionError ? reason.message : "无法预取学校登录页。", session.diagnostic());
        }
        return;
      } finally {
        finishLogin();
      }
      if (round.cancelled) return;
    }
    if (session.challenge) {
      challengeRevealed = true;
      controls();
      status("请输入图形验证码，再点击登录。", "", false);
      $("captcha").focus();
      return;
    }
  }

  if (challengeRevealed && !$("captcha").value.trim()) {
    status("请输入图片中的验证码", "", false);
    $("captcha").focus();
    return;
  }
  const round = beginLogin("正在验证登录");
  let followupArgs = null;
  try {
    if (!remember && !storage.clearCredentials()) throw new Error();
    session.setPersist?.(remember);
    const next = await session.start(username, password, $("captcha").value);
    if (round.cancelled) return;
    if (!next.snapshot) {
      challengeRevealed = Boolean(session.challenge);
      showPreparation(next);
      return;
    }
    followupArgs = await completeTimetableAndFollowup(round, next.snapshot, next.profile, {
      saveCreds: true, remember, username, password
    });
  } catch (reason) {
    challengeRevealed = Boolean(session.challenge);
    backgroundPrefetch = null;
    $("password").value = $("captcha").value = "";
    if (!round.cancelled) status(reason instanceof KegeSession.SessionError ? reason.message : "同步或本机存储失败，未用异常响应覆盖缓存。",
      session.diagnostic());
  } finally {
    finishLogin();
    if (session.challenge && challengeRevealed) $("captcha").focus();
    if (followupArgs) void startPostLoginFollowup(followupArgs);
  }
});
function showSessionExpired(trigger) {
  expiredTrigger = trigger || null;
  $("session-expired-dialog").hidden = false;
  $("app").inert = true;
  $("expired-goto-settings").focus();
}
function closeSessionExpired(restoreFocus = true) {
  $("session-expired-dialog").hidden = true;
  $("app").inert = false;
  if (restoreFocus && expiredTrigger) expiredTrigger.focus();
  expiredTrigger = null;
}
$("expired-close").onclick = () => closeSessionExpired(true);
$("expired-goto-settings").onclick = () => {
  closeSessionExpired(false);
  $("settings-entry").click?.();
  $("settings-row-account").click?.();
};
$("session-expired-dialog").addEventListener("click", (event) => {
  if (event.target?.hasAttribute?.("data-close-expired")) closeSessionExpired(true);
});
async function stopPrecache() {
  if (!precacheTask) return;
  precacheTask.cancelled = true;
  try { await precacheTask.promise; } catch (_) {}
}
const EXAM_PRECACHE_LIMIT = 2;
function startPostLoginFollowup({saved = true, credentialsSaved = true, reuseCachedProfile = true} = {}) {
  if (precacheTask || busy || !$("login").hidden) return null;
  const task = {cancelled: false, promise: null};
  precacheTask = task;
  const aborted = () => task.cancelled || busy || !$("login").hidden;
  task.promise = (async () => {
    try {
      const examOutcome = await syncExams("current");
      if (aborted() || examOutcome === "stop") return;
      const gradeOutcome = await syncGrades("current");
      if (aborted() || gradeOutcome === "stop") return;
      if (!reuseCachedProfile && typeof session.studentDetail === "function") {
        try {
          const detailed = await session.studentDetail();
          if (aborted()) return;
          if (detailed && typeof storage.saveProfile === "function") {
            storage.saveProfile(JSON.stringify(detailed), detailed.updatedAt || new Date().toISOString());
            renderProfileCard();
          }
        } catch (_) {}
      }
      if (aborted()) return;
      if (saved && credentialsSaved) status("最新课表、考试和成绩已同步。");
      let historyDone = false;
      try {
        if (typeof gradeApi.syncHistory === "function") {
          historyDone = Boolean(await gradeApi.syncHistory());
          if (historyDone) {
            refreshGradeTerms(gradePicker.value);
            if (!$("grade-page").hidden) await gradeView.enter();
          }
        }
        if (!historyDone && !aborted()) {
          await gradeApi.refreshTerms();
          if (aborted()) return;
          const terms = gradeApi.terms();
          refreshGradeTerms(gradePicker.value);
          for (const term of terms) {
            if (aborted()) break;
            const cached = await gradeApi.grades(term.id);
            if (cached || gradeApi.isUnpublished(term.id)) continue;
            await gradeApi.sync(term.id);
            refreshGradeTerms(gradePicker.value);
            if (!$("grade-page").hidden && gradePicker.value === term.id) await gradeView.enter();
          }
        }
      } catch (reason) {
        if (stopsChain(reason)) return;
      }
      if (!aborted() && typeof api.refreshTerms === "function") {
        try {
          await api.refreshTerms();
          if (aborted()) return;
          refreshExamTerms(examPicker.value);
          const examTerms = api.terms().slice(0, EXAM_PRECACHE_LIMIT);
          for (const term of examTerms) {
            if (aborted()) break;
            const cached = await api.exams(term.id);
            if (cached?.status === 200) continue;
            if (aborted()) break;
            try {
              await api.sync(term.id);
              refreshExamTerms(examPicker.value);
              if (!$("exam-page").hidden && examPicker.value === term.id) await examView.enter();
            } catch (reason) {
              if (stopsChain(reason)) return;
            }
          }
        } catch (reason) {
          if (stopsChain(reason)) return;
        }
      }
    } catch (_) {
      // 后台补同步遇到限流或会话过期静默中止，保留已成功写入的本地缓存。
    } finally {
      if (precacheTask === task) precacheTask = null;
    }
  })();
  return task.promise;
}
async function handleExamTermChange() {
  const selected = examPicker.value;
  examStatus("");
  if (busy) return;
  const cached = await api.exams(selected);
  if (examPicker.value !== selected) return;
  if (cached?.status === 200) {
    await examView.enter();
    return;
  }
  const hasSession = typeof native.hasSavedSession === "function"
    ? Boolean(native.hasSavedSession())
    : typeof native.hasEamsSession === "function"
      ? Boolean(native.hasEamsSession())
      : true;
  if (!hasSession) {
    await examView.enter();
    return;
  }
  examView.leave();
  await handleExamSync(examPicker, {skipIfCached: true});
}
examPicker.onchange = () => { void handleExamTermChange(); };
async function runExamTerms(trigger) {
  if (busy) return;
  await stopPrecache();
  if (busy || session.active) return;
  busy = true;
  controls();
  examStatus("正在获取往期学期…");
  try {
    await api.refreshTerms();
    refreshExamTerms();
    await examView.enter();
    examStatus(api.terms().length ? "已加载往期学期，请选择要查看的学期。" : "学校未列出更早学期。");
  } catch (reason) {
    examStatus(failureText(reason, reason instanceof KegeSession.SessionError ? reason.message : "无法获取往期学期，已保留本机已有的内容。"), session.diagnostic());
    if (reason?.code === "AUTH_REQUIRED") showSessionExpired(trigger);
  } finally {
    busy = false;
    controls();
  }
}
$("exam-terms").onclick = function () { void runExamTerms(this); };
if ($("exam-history-btn")) $("exam-history-btn").onclick = function () { void runExamTerms(this); };
// Shared by the manual button and the post-login chain. Returns "ok", "stop" (rate limit / expired
// session: do not keep calling the school) or "failed" (the next step may still run).
const stopsChain = (reason) => ["RATE_LIMITED", "AUTH_REQUIRED", "SCHOOL_DB_ERROR"].includes(reason?.code);
// 会话失效或未授权时，统一引导用户到设置页重新登录；其他失败保留原提示。
const RELOGIN_HINT = "请到设置页面重新登录教务系统";
const failureText = (reason, fallback) => reason?.code === "AUTH_REQUIRED" ? RELOGIN_HINT :
  reason instanceof KegeSession.SessionError ? reason.message : fallback;
async function syncExams(value, trigger = null) {
  examStatus("正在同步，请稍候；为避免被学校限流，请求之间会间隔几秒。");
  try {
    await api.sync(value);
    examStatus("考试安排已同步并保存到本机。");
    return "ok";
  } catch (reason) {
    api.markCached();
    if (loginRound?.cancelled) { examStatus("本轮同步已取消。"); return "stop"; }
    examStatus(failureText(reason, "考试同步失败，已保留本机已有的考试安排。"), session.diagnostic());
    if (trigger && reason?.code === "AUTH_REQUIRED") showSessionExpired(trigger);
    return stopsChain(reason) ? "stop" : "failed";
  } finally {
    if (!$("exam-page").hidden) await examView.enter();
  }
}
async function handleExamSync(trigger, {skipIfCached = false} = {}) {
  if (busy) return;
  await stopPrecache();
  if (busy || session.active) return;
  const target = examPicker.value;
  if (skipIfCached) {
    const cached = await api.exams(target);
    if (examPicker.value !== target) return;
    if (cached?.status === 200) {
      if (!$("exam-page").hidden) await examView.enter();
      return;
    }
  }
  busy = true;
  controls();
  try { await syncExams(target, trigger); }
  finally { busy = false; controls(); }
}
$("sync-exams").onclick = function () { void handleExamSync(this); };
$("exam-refresh").onclick = function () { void handleExamSync(this); };
gradePicker.onchange = () => {
  gradeStatus(gradeApi.isUnpublished(gradePicker.value) ? unpublishedMessage() : "");
  gradeView.enter();
};
async function runGradeTerms(trigger) {
  if (busy) return;
  await stopPrecache();
  if (busy || session.active) return;
  busy = true;
  controls();
  gradeStatus("正在获取往期学期…");
  try {
    let syncedHistory = false;
    if (typeof gradeApi.syncHistory === "function") {
      syncedHistory = Boolean(await gradeApi.syncHistory());
    }
    if (!syncedHistory) await gradeApi.refreshTerms();
    refreshGradeTerms();
    await gradeView.enter();
    const listCount = (typeof gradeApi.populatedTerms === "function" ? gradeApi.populatedTerms() : gradeApi.terms()).length;
    gradeStatus(gradeApi.isUnpublished(gradePicker.value) ? unpublishedMessage() :
      listCount ? "请选择有成绩的学期查看，或同步当前学期。" : "暂无包含成绩的往期学期。");
  } catch (reason) {
    gradeStatus(failureText(reason, reason instanceof KegeSession.SessionError ? reason.message : "无法获取往期学期，已保留本机已有的内容。"), session.diagnostic());
    if (reason?.code === "AUTH_REQUIRED") showSessionExpired(trigger);
  } finally {
    busy = false;
    controls();
  }
}
$("grade-terms").onclick = function () { void runGradeTerms(this); };
// A gated default term (evaluation required / not published) falls back to the newest earlier term.
async function syncGrades(value, trigger = null) {
  gradeStatus("正在同步，请稍候；为避免被学校限流，请求之间会间隔几秒。");
  try {
    const result = await gradeApi.syncWithFallback(value);
    if (result.fellBack) {
      refreshGradeTerms(result.shown);
      gradePicker.value = result.shown;
      const why = result.reason === "GRADE_EVALUATION_REQUIRED"
        ? "学校要求先完成评教才显示默认学期的成绩，" : "默认学期的成绩还没有公布，";
      gradeStatus(why + "已为你显示最近一个学期（" + result.label + "）的成绩，并保存到本机。完成评教后可再次同步默认学期。");
    } else if (result.reason) {
      refreshGradeTerms(result.shown === "current" ? "current" : result.shown);
      gradeStatus(unpublishedMessage(), session.diagnostic());
    } else {
      refreshGradeTerms(gradePicker.value);
      gradeStatus("成绩已同步并保存到本机。");
    }
    return "ok";
  } catch (reason) {
    if (loginRound?.cancelled) { gradeStatus("本轮同步已取消。"); return "stop"; }
    gradeStatus(failureText(reason, "成绩同步失败，已保留本机已有的成绩。"), session.diagnostic());
    if (trigger && reason?.code === "AUTH_REQUIRED") showSessionExpired(trigger);
    return stopsChain(reason) ? "stop" : "failed";
  } finally {
    if (!$("grade-page").hidden) await gradeView.enter();
  }
}
async function handleGradeSync(trigger) {
  if (busy) return;
  await stopPrecache();
  if (busy || session.active) return;
  busy = true;
  controls();
  try { await syncGrades(gradePicker.value, trigger); }
  finally { busy = false; controls(); }
}
$("sync-grades").onclick = function () { void handleGradeSync(this); };
$("grade-refresh").onclick = function () { void handleGradeSync(this); };
$("cancel").onclick = () => {
  if (!loginRound || loginRound.cancelled) return;
  loginRound.cancelled = true;
  clearLogin();
  $("sync-progress").hidden = true;
  status("本轮同步已取消。");
  ($("login").hidden ? $("course-entry") : $("direct-title")).focus();
};
window.KegeDirectLogout = () => {
  if (busy) return {status: 409, body: {error: "请等待同步结束后再退出。"}};
  if (precacheTask) precacheTask.cancelled = true;
  session.stop();
  const clearedSession = typeof native.clearSession === "function" ? native.clearSession() : true;
  const clearedCredentials = storage.clearCredentials();
  gradeApi.reset();
  const clearedSnapshots = api.clear();
  try { globalThis.KegeTimetableData?.clearCustomCourses?.(globalThis.localStorage); } catch (_) {}
  refreshExamTerms("current");
  examStatus("");
  refreshGradeTerms("current");
  $("grade-round-status").textContent = "";
  gradeView.leave();
  $("grade-list").replaceChildren();
  $("grade-freshness").textContent = $("grade-status").textContent = "";
  examView.leave();
  $("exam-list").replaceChildren();
  $("direct-form").reset();
  hasCache = false;
  renderProfileCard();
  status("已清除当前同步状态。");
  controls();
  return clearedCredentials && clearedSnapshots && clearedSession ? {status: 200, body: {cleared: true}} :
    {status: 500, body: {error: "部分本机数据未能清除，请重试。"}};
};
(function initUpdater() {
  const updater = globalThis.KegeDirectUpdate || null;
  const local = globalThis.localStorage || null;
  const UPDATE_URL_KEY = "kege.direct.updateUrl";
  const DISMISSED_NOTICES_KEY = "kege.direct.dismissedNotices";
  const AUTO_RELOAD_KEY = "kege.bundleAutoReloaded";
  const versionLine = $("update-version");
  const urlBox = $("update-url-box");
  const urlInput = $("update-manifest-url");
  const checkBtn = $("check-update");
  const installBtn = $("install-update");
  const applyBundleBtn = $("apply-bundle");
  const updateStatus = $("update-status");
  const updateNotes = $("update-notes");
  const bundleToast = $("bundle-toast");
  const bundleToastText = $("bundle-toast-text");
  const bundleToastApply = $("bundle-toast-apply");
  const noticeDialog = $("notice-dialog");
  const noticeTitle = $("notice-title");
  const noticeBody = $("notice-body");
  const noticeConfirm = $("notice-confirm");
  renderProfileCard();
  syncScreenSecurity();
  if (typeof MutationObserver === "function") {
    try {
      const screenObserver = new MutationObserver(syncScreenSecurity);
      if ($("login")?.nodeType === 1) screenObserver.observe($("login"), {attributes: true, attributeFilter: ["hidden"]});
      if ($("app")?.nodeType === 1) screenObserver.observe($("app"), {attributes: true, attributeFilter: ["hidden"]});
    } catch (_) {}
  }
  if (!updater) {
    $("direct-update").hidden = true;
    return;
  }
  const readDismissedNotices = () => {
    try {
      const list = JSON.parse(local?.getItem(DISMISSED_NOTICES_KEY) || "[]");
      return Array.isArray(list) ? list : [];
    } catch (_) { return []; }
  };
  const markNoticeDismissed = (id) => {
    if (!id) return;
    try {
      const list = readDismissedNotices().filter((item) => item !== id);
      list.push(id);
      if (list.length > 30) list.splice(0, list.length - 30);
      local?.setItem(DISMISSED_NOTICES_KEY, JSON.stringify(list));
    } catch (_) {}
  };
  let activeNoticeId = null;
  let noticeTrigger = null;
  const closeNoticeDialog = () => {
    if (!noticeDialog || noticeDialog.hidden) return;
    markNoticeDismissed(activeNoticeId);
    activeNoticeId = null;
    noticeDialog.hidden = true;
    $("app").inert = false;
    if (noticeTrigger && document.documentElement.contains(noticeTrigger) && !noticeTrigger.closest("[hidden]")) {
      noticeTrigger.focus();
    }
    noticeTrigger = null;
  };
  if (noticeConfirm) noticeConfirm.onclick = closeNoticeDialog;
  if (noticeDialog) {
    noticeDialog.addEventListener("click", (event) => {
      if (event.target?.hasAttribute?.("data-close-notice")) closeNoticeDialog();
    });
  }
  const showNoticePopup = (payload) => {
    if (!noticeDialog || !payload?.id || !payload?.body) return;
    if (readDismissedNotices().includes(payload.id)) return;
    if (!$("boot").hidden) {
      setTimeout(() => showNoticePopup(payload), 250);
      return;
    }
    if (!$("logout-dialog").hidden || !$("session-expired-dialog").hidden) return;
    activeNoticeId = payload.id;
    noticeTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    noticeTitle.textContent = payload.title || "公告通知";
    const lines = String(payload.body).split(/\r?\n/).filter((line) => line.trim().length > 0);
    noticeBody.replaceChildren(...lines.map((line) => node("p", null, line)));
    noticeConfirm.textContent = payload.confirmText || "知道了";
    noticeDialog.hidden = false;
    $("app").inert = true;
    noticeConfirm.focus();
  };
  const canSilentAutoReload = () => {
    try {
      if (typeof updater.reloadForBundle !== "function") return false;
      if (busy || globalThis.sessionStorage?.getItem(AUTO_RELOAD_KEY)) return false;
      if (document.querySelector("dialog[open]")) return false;
      if ($("sheet")?.hidden === false || $("logout-dialog")?.hidden === false ||
          $("session-expired-dialog")?.hidden === false || noticeDialog?.hidden === false) return false;
      if (!$("login").hidden && ($("username").value || $("password").value || $("captcha").value)) return false;
      return true;
    } catch (_) { return false; }
  };
  const pinnedUrl = (updater.defaultManifestUrl() || "").trim();
  const vName = updater.currentVersionName();
  const rev = typeof updater.currentBundleRevision === "function" ? updater.currentBundleRevision() : 1;
  versionLine.textContent = `当前版本：v${vName || "?"}${rev > 1 ? `（资源 r${rev}）` : ""}`;
  let diagTapCount = 0;
  let diagLastTapAt = 0;
  versionLine?.addEventListener?.("click", () => {
    const now = Date.now();
    diagTapCount = now - diagLastTapAt <= 1500 ? diagTapCount + 1 : 1;
    diagLastTapAt = now;
    if (diagTapCount >= 5) {
      diagTapCount = 0;
      diagLastTapAt = 0;
      const enabled = !diagnosticMode;
      applyDiagnosticMode(enabled);
      updateStatus.textContent = enabled ? "已开启脱敏诊断（返回「我的」查看）" : "已隐藏脱敏诊断";
    }
  });
  if (pinnedUrl) {
    urlBox.hidden = true;
  } else {
    urlBox.hidden = false;
    try { urlInput.value = local?.getItem(UPDATE_URL_KEY) || ""; } catch (_) {}
  }
  const setBusy = (state) => {
    checkBtn.disabled = state;
    installBtn.disabled = state;
    applyBundleBtn.disabled = state;
    urlInput.disabled = state;
  };
  globalThis.__kegeUpdateEvent = (payload) => {
    const kind = payload?.status;
    if (kind === "notice") {
      showNoticePopup(payload);
      return;
    }
    setBusy(kind === "installing");
    let message = payload?.message || "";
    if (kind === "available" && payload?.version) {
      message = `发现新版本 v${payload.version}`;
    } else if (kind === "up_to_date" && payload?.version) {
      message = `当前已是最新版本（v${payload.version}）`;
    } else if (kind === "bundle_ready") {
      message = "已就绪界面资源更新，点击立即应用";
    }
    if (message) updateStatus.textContent = message;
    if (kind === "available") {
      installBtn.hidden = false;
      applyBundleBtn.hidden = true;
      const notes = (payload.notes || "").trim();
      updateNotes.hidden = !notes;
      updateNotes.textContent = notes ? `更新说明：${notes}` : "";
    } else if (kind === "bundle_ready") {
      installBtn.hidden = true;
      applyBundleBtn.hidden = false;
      const notes = (payload.notes || "").trim();
      updateNotes.hidden = !notes;
      updateNotes.textContent = notes ? `资源更新说明：${notes}` : "";
      if (bundleToast && bundleToastText) {
        bundleToastText.textContent = `已自动下载新版本界面（r${payload.rev || "?"}）`;
        bundleToast.hidden = false;
      }
      if (canSilentAutoReload()) {
        try { globalThis.sessionStorage?.setItem(AUTO_RELOAD_KEY, String(payload.rev || 1)); } catch (_) {}
        setTimeout(() => {
          if (canSilentAutoReload()) updater.reloadForBundle();
        }, 250);
      }
    } else if (kind === "up_to_date" || kind === "done") {
      installBtn.hidden = true;
      applyBundleBtn.hidden = true;
      updateNotes.hidden = true;
    }
  };
  checkBtn.onclick = () => {
    const target = pinnedUrl || urlInput.value.trim();
    if (!pinnedUrl) {
      try { local?.setItem(UPDATE_URL_KEY, target); } catch (_) {}
    }
    installBtn.hidden = true;
    applyBundleBtn.hidden = true;
    updateNotes.hidden = true;
    updateStatus.textContent = "正在检查更新…";
    setBusy(true);
    updater.checkUpdate(target);
  };
  installBtn.onclick = () => {
    updateStatus.textContent = "正在下载并校验安装包（SHA-256 与签名）…";
    setBusy(true);
    updater.installPending();
  };
  applyBundleBtn.onclick = () => {
    if (typeof updater.reloadForBundle === "function") {
      updater.reloadForBundle();
    }
  };
  if (bundleToastApply) {
    bundleToastApply.onclick = () => {
      if (typeof updater.reloadForBundle === "function") updater.reloadForBundle();
    };
  }
  if (typeof updater.checkNoticeInBackground === "function") {
    setTimeout(() => {
      try { updater.checkNoticeInBackground(); } catch (_) {}
    }, 150);
  }
  if (typeof updater.checkBundleInBackground === "function") {
    setTimeout(() => {
      try { updater.checkBundleInBackground(); } catch (_) {}
    }, 250);
  }
})();
refreshExamTerms();
syncDiagnosticUI();
controls();
})();
