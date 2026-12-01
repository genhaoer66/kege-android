(function () {
"use strict";
const $ = (id) => document.getElementById(id);
const native = globalThis.NativeBridge;
const storage = globalThis.NativeStorage;
const session = new KegeDirect.DirectSession({request: KegeBridge.createNativeRequest(),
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
$("exam-entry").addEventListener("toggle", () => {
  if ($("exam-entry").open) { refreshExamTerms(); examView.enter(); }
  else examView.leave();
});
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
$("grade-entry").addEventListener("toggle", () => {
  if ($("grade-entry").open) {
    refreshGradeTerms();
    gradeView.enter();
  } else gradeView.leave();
});
let busy = false;
let snapshot = null;
const status = (message, diagnostic = "") => {
  $("sync-status").textContent = message;
  const field = $("sync-diagnostic");
  field.value = diagnostic;
  field.hidden = !diagnostic;
};
function render(value) {
  snapshot = value;
  $("result").hidden = !value;
  const courses = $("courses");
  courses.replaceChildren();
  if (!value) return;
  $("term-title").textContent = value.semesterLabel;
  $("freshness").textContent = value.stale ? "正在显示本机缓存" : "已从学校同步";
  const days = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
  days.forEach((day, index) => {
    const entries = value.courses.filter((item) => item.day === index).sort((a, b) => a.units[0] - b.units[0]);
    if (!entries.length) return;
    const heading = document.createElement("h3");
    heading.textContent = day;
    const list = document.createElement("ul");
    for (const item of entries) {
      const line = document.createElement("li");
      const title = document.createElement("strong");
      title.textContent = item.name;
      line.append(title, document.createElement("br"),
        `第 ${item.units.join("、")} 节 · 第 ${item.weeks.join("、")} 周` +
        [item.room, item.teachers].filter(Boolean).map((text) => " · " + text).join(""));
      list.append(line);
    }
    courses.append(heading, list);
  });
}
function cache(id) {
  const raw = id && storage.loadSnapshot(id);
  const value = raw ? JSON.parse(raw) : null;
  return value && value.semesterId === id && Array.isArray(value.courses) && value.courses.length ? value : null;
}
function refreshTerms(selected) {
  const terms = JSON.parse(storage.listSemesters()).reverse();
  const picker = $("cache-term");
  picker.replaceChildren(...terms.map(({id, label}) => new Option(label, id)));
  picker.hidden = !terms.length;
  picker.labels[0].hidden = picker.hidden;
  if (selected && terms.some(({id}) => id === selected)) picker.value = selected;
  return picker.value;
}
function controls() {
  const pending = Boolean(session.challenge);
  $("credentials").disabled = busy;
  $("challenge").hidden = !pending;
  $("challenge").disabled = busy || !pending;
  $("submit").disabled = busy;
  examPicker.disabled = $("exam-terms").disabled = $("sync-exams").disabled = $("sync-grades").disabled = $("grade-terms").disabled = busy || session.active;
  gradePicker.disabled = busy;
  $("clear").disabled = busy;
  $("cache-term").disabled = busy;
  $("cancel").hidden = busy || !session.active;
  $("submit").textContent = busy ? "正在请求学校…" : "登录并同步课表";
  if (!pending) $("captcha-image").removeAttribute("src");
}
function showPreparation(next, refresh = false) {
  $("captcha").value = "";
  if (next.imageDataUrl) {
    $("captcha-image").src = next.imageDataUrl;
    $("challenge-label").textContent = `图形验证码 · 第 ${next.attempt} / 3 次`;
    status(next.refreshed || refresh ? "请重新输入验证码。" : "请填写学号、密码和验证码。",
      session.authResult ? session.diagnostic() : "");
  } else {
    status(next.refreshed ? "登录页已更新，请再次点击登录。" : "请填写学号和密码。");
  }
}
function clearLogin() {
  session.stop();
  $("password").value = $("captcha").value = "";
  controls();
}
async function prefetch(refresh = false) {
  if (busy || (session.active && !refresh) || !$("sync").open) return;
  busy = true;
  controls();
  $("captcha").value = "";
  $("captcha-image").removeAttribute("src");
  status("正在预取学校登录页；不会发送学号或密码。");
  try { showPreparation(await session.prefetch({refresh, requireCaptcha: refresh}), refresh); }
  catch (reason) {
    status(reason instanceof KegeSession.SessionError ? reason.message : "无法预取学校登录页。", session.diagnostic());
  } finally {
    busy = false;
    if (!$("sync").open && session.active) clearLogin();
    controls();
    if (refresh && session.challenge) $("captcha").focus();
  }
}
$("refresh-captcha").onclick = () => prefetch(true);
$("sync").addEventListener("toggle", () => {
  if ($("sync").open) void prefetch();
  else if (!busy && session.active) clearLogin();
});
$("direct-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (busy) return;
  const cachedId = snapshot?.semesterId || $("cache-term").value;
  const remember = $("remember").checked;
  busy = true;
  controls();
  status("正在同步；请求之间至少间隔 3 秒。");
  try {
    if (!remember && !storage.clearCredentials()) throw new Error();
    const next = await session.start($("username").value.trim(), $("password").value, $("captcha").value);
    if (!next.snapshot) {
      showPreparation(next);
      return;
    }
    const value = next.snapshot;
    const saved = storage.saveSnapshot(JSON.stringify(value), value.updatedAt, value.semesterId);
    const credentialsSaved = !remember || storage.saveCredentials($("username").value.trim(), $("password").value);
    $("password").value = $("captcha").value = "";
    refreshTerms(value.semesterId);
    render(value);
    if (saved) $("sync").open = false;
    status(!saved ? "已读取课表，但未能写入本机缓存。" : !credentialsSaved ? "已同步课表，但未能记住凭据。" : "课表已同步并保存到本机。");
    // Chain the current-term exams and grades on the retained session. A failed step never undoes the
    // saved timetable; rate limits or an expired session stop the chain so the school is not hit again.
    status("课表已保存，正在继续同步考试和成绩…");
    if (await syncExams("current") !== "stop") await syncGrades("current");
    status(saved ? "课表、考试和成绩已处理完毕，详情见各自的区域。" : "已读取课表，但未能写入本机缓存。");
  } catch (reason) {
    $("password").value = $("captcha").value = "";
    const fallback = cache(cachedId) || cache(refreshTerms());
    render(fallback);
    if (fallback) refreshTerms(fallback.semesterId);
    status(reason instanceof KegeSession.SessionError ? reason.message : "同步或本机存储失败，未用异常响应覆盖缓存。",
      session.diagnostic());
  } finally {
    busy = false;
    if (!$("sync").open && session.active) clearLogin();
    controls();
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
async function syncExams(value) {
  examStatus("正在同步，请稍候；为避免被学校限流，请求之间会间隔几秒。");
  try {
    await api.sync(value);
    examStatus("考试安排已同步并保存到本机。");
    return "ok";
  } catch (reason) {
    api.markCached();
    examStatus(reason instanceof KegeSession.SessionError ? reason.message : "考试同步失败，已保留本机已有的考试安排。", session.diagnostic());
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
    gradeStatus(reason instanceof KegeSession.SessionError ? reason.message : "成绩同步失败，已保留本机已有的成绩。", session.diagnostic());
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
$("cancel").onclick = () => { clearLogin(); status("本轮同步已取消。"); };
$("cache-term").onchange = () => render(cache($("cache-term").value));
$("clear").onclick = () => {
  if (busy || !confirm("清除本机的账号密码、会话及全部课表、考试和成绩缓存？")) return;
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
  if ($("grade-entry").open) gradeView.enter();
  examView.leave();
  if ($("exam-entry").open) examView.enter();
  $("direct-form").reset();
  refreshTerms();
  render(null);
  $("sync").open = false;
  controls();
  status(clearedCredentials && clearedSnapshots ? "已退出并清除本机数据。" : "部分本机数据未能清除，请重试。");
};
try {
  const cached = cache(refreshTerms());
  render(cached);
  if (cached) $("sync").open = false;
  const stored = JSON.parse(storage.loadCredentials() || "null");
  if (stored) {
    $("username").value = stored.username;
    $("password").value = stored.password;
    $("remember").checked = true;
  }
} catch (_) { status("未能读取本机保存的数据。"); }
controls();
if ($("sync").open) void prefetch();
}());
