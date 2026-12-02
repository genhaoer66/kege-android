(function () {
"use strict";
const $ = (id) => document.getElementById(id);
const native = globalThis.NativeBridge;
const storage = globalThis.NativeStorage;
const nativeRequest = KegeBridge.createNativeRequest();
const session = new KegeDirect.DirectSession({request: async (options) => {
  // 只读取既有阶段标签，不把请求参数、响应或诊断内容用作进度文案。
  const round = loginRound;
  if (round?.cancelled) throw new Error();
  if (round?.step === 1 && /^课表/.test(session.trace[session.trace.length - 1]?.stage || "")) progress(2, "正在读取课表");
  const response = await nativeRequest(options);
  if (round?.cancelled) throw new Error();
  return response;
},
  authBase: native.authBase(), eamsBase: native.eamsBase(),
  beginRound: () => native.beginRound(), endRound: () => native.endRound(),
  beginExamRound: () => native.beginExamRound(), beginGradeRound: () => native.beginGradeRound(), finishRound: () => native.finishRound()});
const api = KegeDirect.createExamApi(session, storage);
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
  if (terms.some(({id}) => id === selected)) examPicker.value = selected;
}
const examStatus = (message, diagnostic = "") => {
  $("exam-round-status").textContent = [message, diagnostic].filter(Boolean).join(" ");
};
const examView = KegeExams.createView($, node, () => api.exams(examPicker.value), () => null, true, {readOnly: true});
const gradePicker = $("grade-picker");
const gradeView = KegeGrades.createView($, node, () => gradeApi.grades(gradePicker.value), {direct: true});
function refreshGradeTerms(selected = gradePicker.value) {
  const terms = gradeApi.terms();
  gradePicker.replaceChildren(new Option("学校默认学期", "current"),
    ...terms.map(({id, label}) => new Option(label, id)));
  if (terms.some(({id}) => id === selected)) gradePicker.value = selected;
}
const gradeStatus = (message, diagnostic = "") => {
  $("grade-round-status").textContent = message;
  status("", diagnostic);
};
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
const status = (message, diagnostic = "", publishToSettings = true) => {
  if (message) {
    const line = $("sync-status");
    line.hidden = false;
    line.textContent = message;
    if (publishToSettings) $("app-sync-status").textContent = message;
  }
  const field = $("sync-diagnostic");
  field.value = diagnostic;
  field.hidden = $("login-diagnostic-slot").hidden = !diagnostic;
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
  $("credentials").disabled = busy;
  $("challenge").hidden = !pending || !$("captcha-image").hasAttribute("src");
  $("challenge").disabled = busy || !pending;
  $("submit").disabled = busy;
  examPicker.disabled = $("exam-terms").disabled = $("sync-exams").disabled = $("sync-grades").disabled = $("grade-terms").disabled = busy || session.active;
  gradePicker.disabled = busy;
  $("logout-button").disabled = $("relogin").disabled = $("menu-sync").disabled = busy;
  $("login-back").disabled = busy;
  $("cancel").hidden = !loginRound || loginRound.cancelled;
  $("direct-form").setAttribute("aria-busy", String(busy && !$("login").hidden));
  if (!pending) $("captcha-image").removeAttribute("src");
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
  session.stop();
  $("password").value = $("captcha").value = "";
  controls();
}
async function prefetch(refresh = false) {
  if (busy || (session.active && !refresh) || $("login").hidden) return;
  $("captcha").value = "";
  $("captcha-image").removeAttribute("src");
  const round = beginLogin(refresh ? "正在更换图片" : "正在准备登录");
  try {
    const next = await session.prefetch({refresh, requireCaptcha: refresh});
    if (!round.cancelled) showPreparation(next, refresh);
  } catch (reason) {
    if (!round.cancelled) status(reason instanceof KegeSession.SessionError ? reason.message : "无法预取学校登录页。", session.diagnostic());
  } finally {
    finishLogin();
    if (refresh && session.challenge) $("captcha").focus();
  }
}
$("risk-toggle").onclick = () => {
  const details = $("risk-details");
  details.hidden = !details.hidden;
  $("risk-toggle").setAttribute("aria-expanded", String(!details.hidden));
  $("risk-toggle").textContent = details.hidden ? "了解详情" : "收起详情";
};
$("refresh-captcha").onclick = () => prefetch(true);
function showLogin() {
  if (busy) return;
  ["boot", "fatal", "app"].forEach((id) => { $(id).hidden = true; });
  $("boot").setAttribute("aria-busy", "false");
  $("login").hidden = false;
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
  void prefetch();
}
window.KegeNetworkLogin = {show: showLogin};
window.KegeDirectSync = showLogin;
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
  const round = beginLogin("正在验证登录");
  try {
    if (!remember && !storage.clearCredentials()) throw new Error();
    const next = await session.start($("username").value.trim(), $("password").value, $("captcha").value);
    if (round.cancelled) return;
    if (!next.snapshot) {
      showPreparation(next);
      return;
    }
    const value = next.snapshot;
    const saved = storage.saveSnapshot(JSON.stringify(value), value.updatedAt, value.semesterId);
    const credentialsSaved = !remember || storage.saveCredentials($("username").value.trim(), $("password").value);
    $("password").value = $("captcha").value = "";
    $("direct-form").reset();
    if (saved) {
      hasCache = true;
      $("settings-diagnostic-slot").append($("sync-diagnostic"));
      const settings = KegeApi.handle("/api/settings", {selectedSemesterId: value.semesterId}, "POST");
      moveProgress(true);
      await window.KegeAppReload(settings.status === 200 ? undefined : value.semesterId);
      if (!$("app").hidden) $("course-entry").focus({preventScroll: true});
    }
    // 已保存的课表直接展示；后续同步失败或取消不回滚课表。
    if (round.cancelled) return;
    progress(3, "正在同步考试和成绩");
    if (await syncExams("current") !== "stop" && !round.cancelled) await syncGrades("current");
    if (round.cancelled) return;
    status(!saved ? "已读取课表，但未能写入本机缓存。" : !credentialsSaved ? "课表已保存，但未能记住登录信息。" : "课表同步完成；考试和成绩请查看各自的状态。");
  } catch (reason) {
    $("password").value = $("captcha").value = "";
    if (!round.cancelled) status(reason instanceof KegeSession.SessionError ? reason.message : "同步或本机存储失败，未用异常响应覆盖缓存。",
      session.diagnostic());
  } finally {
    finishLogin();
    if (session.challenge) $("captcha").focus();
  }
});
examPicker.onchange = () => { examStatus(""); examView.enter(); };
$("exam-terms").onclick = async () => {
  if (busy || session.active) return;
  busy = true;
  controls();
  examStatus("正在获取往期学期…");
  try {
    await api.refreshTerms();
    refreshExamTerms();
    await examView.enter();
    examStatus(api.terms().length ? "请选择往期学期。" : "学校未列出更早学期。");
  } catch (reason) {
    examStatus(reason instanceof KegeSession.SessionError ? reason.message : "无法获取往期学期，已保留本机已有的内容。", session.diagnostic());
  } finally {
    busy = false;
    controls();
  }
};
// Shared by the manual button and the post-login chain. Returns "ok", "stop" (rate limit / expired
// session: do not keep calling the school) or "failed" (the next step may still run).
const stopsChain = (reason) => ["RATE_LIMITED", "AUTH_REQUIRED"].includes(reason?.code);
// 会话失效或未授权时，统一引导用户到设置页重新登录；其他失败保留原提示。
const RELOGIN_HINT = "请在设置页面重新登陆账号并同步";
const failureText = (reason, fallback) => reason?.code === "AUTH_REQUIRED" ? RELOGIN_HINT :
  reason instanceof KegeSession.SessionError ? reason.message : fallback;
async function syncExams(value) {
  examStatus("正在同步，请稍候；为避免被学校限流，请求之间会间隔几秒。");
  try {
    await api.sync(value);
    examStatus("考试安排已同步并保存到本机。");
    return "ok";
  } catch (reason) {
    api.markCached();
    if (loginRound?.cancelled) { examStatus("本轮同步已取消。"); return "stop"; }
    examStatus(failureText(reason, "考试同步失败，已保留本机已有的考试安排。"), session.diagnostic());
    return stopsChain(reason) ? "stop" : "failed";
  } finally {
    if ($("exam-entry").open) await examView.enter();
  }
}
$("sync-exams").onclick = async () => {
  if (busy || session.active) return;
  busy = true;
  controls();
  try { await syncExams(examPicker.value); }
  finally { busy = false; controls(); }
};
gradePicker.onchange = () => {
  gradeStatus(gradeApi.isUnpublished(gradePicker.value) ? unpublishedMessage() : "");
  gradeView.enter();
};
$("grade-terms").onclick = async () => {
  if (busy || session.active) return;
  busy = true;
  controls();
  gradeStatus("正在获取往期学期…");
  try {
    await gradeApi.refreshTerms();
    refreshGradeTerms();
    await gradeView.enter();
    gradeStatus(gradeApi.isUnpublished(gradePicker.value) ? unpublishedMessage() :
      gradeApi.terms().length ? "请选择往期学期同步，也可查看本机已缓存学期。" : "学校未列出更早学期。");
  } catch (reason) {
    gradeStatus(reason instanceof KegeSession.SessionError ? reason.message : "无法获取往期学期，已保留本机已有的内容。", session.diagnostic());
  } finally {
    busy = false;
    controls();
  }
};
// A gated default term (evaluation required / not published) falls back to the newest earlier term.
async function syncGrades(value) {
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
    } else gradeStatus("成绩已同步并保存到本机。");
    return "ok";
  } catch (reason) {
    if (loginRound?.cancelled) { gradeStatus("本轮同步已取消。"); return "stop"; }
    gradeStatus(failureText(reason, "成绩同步失败，已保留本机已有的成绩。"), session.diagnostic());
    return stopsChain(reason) ? "stop" : "failed";
  } finally {
    if ($("grade-entry").open) await gradeView.enter();
  }
}
$("sync-grades").onclick = async () => {
  if (busy || session.active) return;
  busy = true;
  controls();
  try { await syncGrades(gradePicker.value); }
  finally { busy = false; controls(); }
};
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
  session.stop();
  const clearedCredentials = storage.clearCredentials();
  gradeApi.reset();
  const clearedSnapshots = api.clear();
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
  status("已清除当前同步状态。");
  controls();
  return clearedCredentials && clearedSnapshots ? {status: 200, body: {cleared: true}} :
    {status: 500, body: {error: "部分本机数据未能清除，请重试。"}};
};
controls();
})();
