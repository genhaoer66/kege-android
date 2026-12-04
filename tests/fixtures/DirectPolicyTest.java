package com.kege.snut;
import java.net.URI;
import java.net.HttpURLConnection;

public class DirectPolicyTest {
    private static void check(boolean expected, String verb, String url, String body) throws Exception {
        boolean accepted;
        try { DirectPolicy.validate(verb, new URI(url), body); accepted = true; }
        catch (IllegalArgumentException exception) { accepted = false; }
        if (expected != accepted) throw new AssertionError("Direct policy matrix mismatch");
    }
    private static void equal(Object actual, Object expected) {
        if (!expected.equals(actual)) throw new AssertionError("Direct diagnostic matrix mismatch");
    }

    private static java.util.Map<String, Object> rejected(DirectPolicy.Rule code, String method, String url, String body) throws Exception {
        try { DirectPolicy.validate(method, DirectPolicy.parseUri(url), body); }
        catch (DirectPolicy.Rejection failure) {
            equal(failure.getMessage(), code.name());
            java.util.Map<String, Object> fields = DirectFailure.describe(failure);
            equal(fields.get("status"), 599);
            equal(fields.get("reason"), "policy_rejected");
            equal(fields.get("policyCode"), code.name());
            equal(fields.size(), code == DirectPolicy.Rule.sso_ticket_format ? 5 : 3);
            if (fields.toString().contains("PRIVATE_FIXTURE")) throw new AssertionError("Diagnostic leaked fixture");
            return fields;
        }
        throw new AssertionError("Expected rejection");
    }

    private static void headers(String method, String route, boolean expected) {
        HttpURLConnection connection = new HttpURLConnection(null) {
            public void connect() { throw new AssertionError("No network"); }
            public void disconnect() { }
            public boolean usingProxy() { return false; }
        };
        DirectPolicy.applyGradeResultHeaders(connection, method, route);
        if (expected) {
            equal(connection.getRequestProperties().size(), 2);
            equal(connection.getRequestProperty("X-Requested-With"), "XMLHttpRequest");
            equal(connection.getRequestProperty("Referer"), "http://jwgl.snut.edu.cn/eams/teach/grade/course/person.action");
        } else equal(connection.getRequestProperties().size(), 0);
    }

    private static void diagnostics(String auth, String eams) throws Exception {
        String secret = "PRIVATE_FIXTURE";
        String sso = eams + "/ssoLogin.action";
        rejected(DirectPolicy.Rule.host_or_port, "GET", sso.replace(".edu.cn/", ".edu.cn:81/"), "");
        rejected(DirectPolicy.Rule.userinfo_or_fragment, "GET", sso + "#" + secret, "");
        rejected(DirectPolicy.Rule.bad_uri, "GET", sso + "?ticket=" + secret + "%", "");
        rejected(DirectPolicy.Rule.bad_path_parameter, "GET", sso + ";" + secret + "%2F", "");
        rejected(DirectPolicy.Rule.auth_login_service, "GET", auth + "/login?service=" + secret, "");
        rejected(DirectPolicy.Rule.auth_login_service, "GET", auth + "/login?service=" + secret + "%FF&service=x", "");
        rejected(DirectPolicy.Rule.captcha_query, "GET", auth + "/getCaptcha.htl?_t=" + secret, "");
        rejected(DirectPolicy.Rule.sso_query, "GET", sso + "?ticket=" + secret + "&extra=x", "");
        rejected(DirectPolicy.Rule.exam_query, "GET", "http://jwgl.snut.edu.cn" + DirectPolicy.EXAM_BATCH + "?examBatch.id=" + secret, "");
        rejected(DirectPolicy.Rule.grade_query, "GET", "http://jwgl.snut.edu.cn" + DirectPolicy.GRADE_RESULT + "?semesterId=" + secret, "");
        rejected(DirectPolicy.Rule.unexpected_query, "GET", eams + "/homeExt.action?" + secret, "");
        rejected(DirectPolicy.Rule.method_or_route, "PUT", sso, "");
        rejected(DirectPolicy.Rule.post_form, "POST", eams + "/dataQuery.action", "tagId=" + secret + "%");
        java.util.Map<String, Object> ticket = rejected(DirectPolicy.Rule.sso_ticket_format, "GET",
            sso + "?ticket=" + secret + "+\u00e9\ud83d\ude00", "");
        equal(ticket.get("ticketLength"), secret.length() + 3);
        equal(ticket.get("ticketClasses"), java.util.Arrays.asList("has_other_ascii", "has_non_ascii"));
        ticket = rejected(DirectPolicy.Rule.sso_ticket_format, "GET", sso + "?ticket=", "");
        equal(ticket.get("ticketLength"), 0);
        equal(ticket.get("ticketClasses"), java.util.Collections.singletonList("none"));
        // URI rejects literal spaces/controls before query validation; test the statistic independently.
        equal(DirectFailure.describe(new DirectPolicy.Rejection(DirectPolicy.Rule.sso_ticket_format, " \t"))
            .get("ticketClasses"), java.util.Collections.singletonList("has_whitespace_or_control"));
        check(true, "GET", sso + "?ticket=Fixture%20._~-", "");
        check(true, "GET", sso.replace(".edu.cn/", ".edu.cn:80/") + "?ticket=Fixture%20._~-", "");
        check(true, "GET", sso.replace(".edu.cn/", ".edu.cn:80/"), "");
        Exception[] failures = {new DirectFailure.RoundState(), new DirectFailure.ConnectTimeout(),
            new java.net.SocketTimeoutException(secret), new java.net.UnknownHostException(secret),
            new java.net.ConnectException("ECONNREFUSED " + secret), new java.net.SocketException("Connection reset " + secret),
            new javax.net.ssl.SSLHandshakeException(secret), new DirectFailure.ResponseTooLarge(),
            new java.net.ConnectException("Network unreachable " + secret), new RuntimeException(secret)};
        String[] reasons = {"round_state", "timeout_connect", "timeout_read", "dns_failure", "connect_refused",
            "connection_reset", "tls_failure", "response_too_large", "io_other", "unexpected"};
        for (int i = 0; i < failures.length; i++) {
            java.util.Map<String, Object> fields = DirectFailure.describe(failures[i]);
            equal(fields.size(), 2);
            equal(fields.get("status"), 599);
            equal(fields.get("reason"), reasons[i]);
        }
    }

    public static void main(String[] args) throws Exception {
        String eams = DirectPolicy.EAMS;
        String auth = DirectPolicy.AUTH;
        diagnostics(auth, eams);
        String cal = "tagId=semesterBar42Semester&dataType=semesterCalendar&empty=true";
        String course = "ignoreHead=1&setting.kind=std&startWeek=&semester.id=7&ids=42";
        String service = "?service=http%3A%2F%2Fjwgl.snut.edu.cn%2Feams%2FssoLogin.action";
        String login = "username=fixture-user&password=fixture-pass&_eventId=submit&cllt=userNameLogin&dllt=generalLogin&lt=&execution=fixture-execution&_encoded=false";
        check(true, "GET", auth + "/login" + service, "");
        check(true, "POST", auth + "/login" + service, login + "&captcha=ABCD");
        check(true, "GET", eams + "/ssoLogin.action;jsessionid=FIXTURE?ticket=fiction", "");
        check(true, "GET", eams + "/homeExt.action%3Bjsessionid=FIXTURE", "");
        check(true, "GET", "http://jwgl.snut.edu.cn:80/eams/courseTableForStd.action", "");
        check(true, "POST", eams + "/dataQuery.action;jsessionid=FIXTURE", cal);
        check(true, "POST", eams + "/courseTableForStd!courseTable.action%3bjsessionid=FIXTURE", course);
        for (String url : new String[] {
            "https://jwgl.snut.edu.cn/eams/homeExt.action", "http://jwgl.snut.edu.cn:81/eams/homeExt.action",
            "http://jwgl.snut.edu.cn:080/eams/homeExt.action", "http://jwgl.snut.edu.cn.evil.invalid/eams/homeExt.action",
            "http://u" + "@jwgl.snut.edu.cn/eams/homeExt.action", "http://@jwgl.snut.edu.cn/eams/homeExt.action",
            "https://authserver.snut.edu.cn:444/authserver/login" + service, auth.replace("https", "http") + "/login" + service,
            auth + "/login?service=https%3A%2F%2Fexample.invalid%2F", eams + "/homeExt.action#fragment",
            eams + "/../eams/homeExt.action", eams + "/homeExt.action.extra", eams + "/homeExt.action;x=%2Fextra",
            eams + "/homeExt.action%3Bx=ok;next=/extra", eams + "/ssoLogin.action?extra=fiction",
            eams + "/not-allowed.action"
        }) check(false, "GET", url, "");
        for (String path : new String[] {"/ssoLogin.action", "/homeExt.action", "/courseTableForStd.action", "/dataQuery.action.extra", "/dataQuery.action;param=/extra"}) {
            check(false, "POST", eams + path, cal);
        }
        check(false, "POST", eams + "/dataQuery.action", cal + "&empty=true");
        check(false, "POST", eams + "/dataQuery.action", cal.replace("42", "x"));
        check(false, "POST", eams + "/dataQuery.action", cal.replace("empty=true", "empty=false"));
        check(false, "POST", eams + "/courseTableForStd!courseTable.action", course.replace("Week=&", "Week=1&"));
        check(false, "POST", eams + "/courseTableForStd!courseTable.action", course.replace("ids=42", "ids=4x"));
        check(false, "POST", eams + "/courseTableForStd!courseTable.action", course.replace("id=7", "id="));
        check(false, "POST", eams + "/courseTableForStd!courseTable.action", course + "&project.id=3");
        check(false, "POST", auth + "/login" + service, login + "&extra=x");
        check(false, "GET", eams + "/homeExt.action", cal);
        check(false, "PUT", eams + "/homeExt.action", "");

        String examEntry = eams + "/stdExamTable.action";
        String exam = eams + "/stdExamTable!examTable.action";
        check(true, "GET", examEntry, "");
        check(true, "GET", exam, "");
        check(true, "GET", exam + "?", "");
        check(true, "GET", exam + "?examBatch.id=0", "");
        check(true, "GET", exam + ";x=fixture?examBatch.id=1234567890&_=123", "");
        check(true, "GET", examEntry + "%3Bx=fixture", "");
        for (String suffix : new String[]{"?examBatch.id=x", "?examBatch.id=12345678901", "?examBatch.id=",
                "?_=1", "?examBatch.id=1&semester.id=2", "?examBatch.id=1&project.id=2", "?examBatch.id=1&_=x",
                "?examBatch.id=1&examBatch.id=2", "?examBatch.id=%31", "?examBatch.id=1&_=1&x=2",
                "?examBatch.id=1#test", "/extra", ";x=%2Fextra?examBatch.id=1", ".extra"}) {
            check(false, "GET", exam + suffix, "");
        }
        check(false, "GET", examEntry + "?", "");
        check(false, "GET", examEntry + "?examBatch.id=1", "");
        check(false, "GET", exam.replace("http:", "https:"), "");
        check(false, "GET", exam.replace(".edu.cn/", ".edu.cn:81/"), "");
        check(false, "GET", exam.replace("jwgl.", "other."), "");
        check(false, "GET", exam, "examBatch.id=1");
        check(false, "POST", exam, "examBatch.id=1");
        check(false, "POST", examEntry, "examBatch.id=1");
        check(false, "GET", eams + "/stdExamTable!other.action", "");

        String entry = eams + "/teach/grade/course/person.action";
        String result = eams + "/teach/grade/course/person!search.action";
        String query = "?semesterId=1234567890&projectType=";
        headers("GET", DirectPolicy.validate("GET", new URI(result + query + "&_=1700000000000"), ""), true);
        for (String route : new String[] {DirectPolicy.GRADE_ENTRY, DirectPolicy.EXAM_ENTRY,
            DirectPolicy.EXAM_BATCH, "/eams/courseTableForStd.action", "/eams/dataQuery.action",
            "/eams/ssoLogin.action", "/login", DirectPolicy.GRADE_RESULT + ".extra"}) {
            headers("GET", route, false);
            headers("POST", route, DirectPolicy.GRADE_ENTRY.equals(route));
        }
        headers("POST", DirectPolicy.GRADE_RESULT, false);
        check(true, "GET", entry, "");
        check(true, "GET", entry + "%3bs=fixture", "");
        check(true, "GET", result + query, "");
        check(true, "GET", result + ";s=fixture" + query + "&_=1", "");
        for (String suffix : new String[]{"", "?", "?semesterId=1", "?semesterId=x&projectType=",
                "?semesterId=12345678901&projectType=", "?semesterId=&projectType=", "?semesterId=%31&projectType=",
                "?projectType=&semesterId=1", "?semesterId=1&projectType=MAJOR", query + "&x=1",
                query + "&semesterId=2", query + "&_=NaN", query + "&_=1&_=2", query + "&",
                query + "#x", "/extra" + query, ";s=%2fextra" + query}) {
            check(false, "GET", result + suffix, "");
        }
        check(false, "GET", entry + "?", "");
        check(false, "GET", entry + query, "");
        check(false, "GET", result + query, "x=1");
        check(false, "GET", result.replace("http:", "https:") + query, "");
        check(false, "GET", result.replace(".edu.cn/", ".edu.cn:81/") + query, "");
        check(false, "GET", result.replace("jwgl.", "other.") + query, "");
        String switchForm = "project.id=122&semester.id=101";
        check(true, "POST", entry, switchForm);
        check(true, "POST", entry + ";s=fixture", switchForm);
        check(true, "POST", entry + "%3bs=fixture", switchForm);
        for (String invalid : new String[] {"", "project.id=122", "semester.id=101", switchForm + "&extra=1",
                switchForm + "&semester.id=102", "project.id=x&semester.id=101", "project.id=122&semester.id=abc",
                "project.id=122&semester.id=12345678901", "project.id=12345678901&semester.id=101",
                "project.id=122&semester.id=101%0A", "project.id=+122&semester.id=101"}) {
            check(false, "POST", entry, invalid);
        }
        check(false, "GET", entry, switchForm);
        check(false, "POST", entry + "?", switchForm);
        check(false, "POST", entry + "/extra", switchForm);
        check(false, "POST", entry + ";s=%2fextra", switchForm);
        check(false, "POST", result + query, switchForm);
        check(false, "POST", eams + "/dataQuery.action", switchForm);
        String dataForm = "tagId=semesterBar101Semester&dataType=semesterCalendar&empty=true";
        check(true, "POST", eams + "/dataQuery.action", dataForm);
        check(false, "POST", eams + "/dataQuery.action", dataForm + "&entityId=122");
        String data = eams + "/dataQuery.action";
        String calendar = "tagId=semesterBar101Semester&dataType=semesterCalendar&value=102&empty=false";
        String examForm = "semester.id=101&examBatch.id=4751&project.id=122";
        for (String valid : new String[]{calendar, "entityId=", "entityId=122"}) {
            check(true, "POST", data, valid);
            check(true, "POST", data + "%3Bfixture", valid);
            check(false, "POST", data + ".extra", valid);
            check(false, "POST", data + "?", valid);
            check(false, "GET", data, valid);
            equal(DirectPolicy.permitsRound("POST", DirectPolicy.DATA_QUERY, valid, false, true), true);
            equal(DirectPolicy.permitsRound("POST", DirectPolicy.DATA_QUERY, valid, true, false), true);
            equal(DirectPolicy.permitsRound("POST", DirectPolicy.DATA_QUERY, valid, false, false), false);
            equal(DirectPolicy.permitsRound("POST", DirectPolicy.DATA_QUERY, valid, true, true), false);
        }
        for (String invalid : new String[]{"entityId=x", "entityId=12345678901", "entityId=%31", "entityId=+",
                "entityId==", "entityId=1&entityId=2", "entityId=1&extra=2", "entityId", "%65ntityId=1",
                calendar + "&value=102", calendar + "&extra=1", calendar.replace("&value=102", ""),
                calendar.replace("value=102", "value=x"), calendar.replace("value=102", "value=12345678901"),
                calendar.replace("empty=false", "empty=true"), calendar.replace("empty=false", "empty=False"),
                calendar.replace("dataType=semesterCalendar", "dataType=other"), calendar.replace("Bar101", "Barx"),
                calendar.replace("101Semester", new String(new char[256]).replace('\0', '1') + "Semester")}) {
            check(false, "POST", data, invalid);
        }
        for (String valid : new String[]{examEntry, examEntry + ";fixture", examEntry + "%3bfixture"}) {
            check(true, "POST", valid, examForm);
        }
        for (String invalid : new String[]{examEntry + "/extra", examEntry + "?", examEntry + ";x=%2fextra", exam, data, entry}) {
            check(false, "POST", invalid, examForm);
        }
        for (String invalid : new String[]{examForm.replace("&project.id=122", ""), examForm + "&project.id=122",
                examForm + "&extra=1", examForm.replace("4751", "x"), examForm.replace("122", "%31"),
                examForm.replace("101", "12345678901"), examForm.replace("122", "")}) {
            check(false, "POST", examEntry, invalid);
        }
        equal(DirectPolicy.permitsRound("POST", DirectPolicy.EXAM_ENTRY, examForm, true, false), true);
        equal(DirectPolicy.permitsRound("POST", DirectPolicy.EXAM_ENTRY, examForm, false, true), false);
        equal(DirectPolicy.permitsRound("POST", DirectPolicy.EXAM_ENTRY, examForm, false, false), false);
        equal(DirectPolicy.permitsRound("POST", DirectPolicy.GRADE_ENTRY, switchForm, false, true), true);
        equal(DirectPolicy.permitsRound("POST", DirectPolicy.GRADE_ENTRY, switchForm, false, false), false);
        equal(DirectPolicy.permitsRound("POST", DirectPolicy.GRADE_ENTRY, switchForm, true, false), false);
        equal(DirectPolicy.permitsRound("GET", DirectPolicy.GRADE_RESULT, "", true, false), false);
        equal(DirectPolicy.permitsRound("GET", DirectPolicy.EXAM_BATCH, "", false, true), false);
        equal(DirectPolicy.permitsRound("POST", DirectPolicy.DATA_QUERY, dataForm, false, false), true);
        equal(DirectPolicy.permitsRound("POST", DirectPolicy.DATA_QUERY, dataForm, false, true), false);
        equal(DirectPolicy.permitsRound("POST", DirectPolicy.DATA_QUERY, dataForm, true, false), false);
        equal(DirectPolicy.permitsRound("POST", "/eams/courseTableForStd!courseTable.action", "", false, true), false);
        check(false, "POST", result + query, "x=1");
        String history = result.replace("!search", "!historyCourseGrade");
        check(true, "GET", history + "?projectType=MAJOR", "");
        check(true, "GET", history + ";s=fixture?projectType=MAJOR&_=1700000000000", "");
        headers("GET", DirectPolicy.validate("GET", new URI(history + "?projectType=MAJOR"), ""), true);
        headers("POST", DirectPolicy.GRADE_HISTORY, false);
        equal(DirectPolicy.permitsRound("GET", DirectPolicy.GRADE_HISTORY, "", false, true), true);
        equal(DirectPolicy.permitsRound("GET", DirectPolicy.GRADE_HISTORY, "", false, false), false);
        equal(DirectPolicy.permitsRound("GET", DirectPolicy.GRADE_HISTORY, "", true, false), false);
        check(false, "GET", history, "");
        check(false, "GET", history + "?projectType=OTHER", "");
        check(false, "GET", history + "?projectType=MAJOR&extra=1", "");
        check(false, "GET", history.replace("http:", "https:") + "?projectType=MAJOR", "");
        check(false, "POST", history, "");
        check(false, "POST", history + "?projectType=MAJOR", "");
        check(false, "GET", result.replace("!search", "!other") + query, "");
    }
}
