package com.kege.snut;

import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URLDecoder;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Pattern;

/** Direct-only socket destination and read-only form policy. No Android dependencies. */
final class DirectPolicy {
    static final String AUTH = "https://authserver.snut.edu.cn/authserver";
    static final String EAMS = "http://jwgl.snut.edu.cn/eams";
    private static final Pattern BAD_PARAMETER = Pattern.compile("[/\\\\]|%2f|%5c|%25", Pattern.CASE_INSENSITIVE);

    static final String EXAM_ENTRY = "/eams/stdExamTable.action";
    static final String EXAM_BATCH = "/eams/stdExamTable!examTable.action";

    static final String GRADE_ENTRY = "/eams/teach/grade/course/person.action";
    static final String GRADE_RESULT = "/eams/teach/grade/course/person!search.action";
    static final String GRADE_HISTORY = "/eams/teach/grade/course/person!historyCourseGrade.action";

    static final String STD_DETAIL = "/eams/stdDetail.action";

    static final String DATA_QUERY = "/eams/dataQuery.action";

    static boolean permitsRound(String method, String route, String body, boolean examRound, boolean gradeRound) {
        if (examRound && gradeRound) return false;
        boolean exam = EXAM_ENTRY.equals(route) || EXAM_BATCH.equals(route);
        boolean grade = GRADE_ENTRY.equals(route) || GRADE_RESULT.equals(route) || GRADE_HISTORY.equals(route);
        if ("POST".equals(method) && DATA_QUERY.equals(route)) {
            boolean timetable = !body.startsWith("entityId=") && !body.contains("&value=") && !body.startsWith("value=");
            return timetable != (examRound || gradeRound);
        }
        if (examRound) return exam;
        if (gradeRound) return grade;
        return !grade && !("POST".equals(method) && EXAM_ENTRY.equals(route));
    }

    // Call after validation, with the validated route and no JS-supplied headers.
    static void applyGradeResultHeaders(HttpURLConnection connection, String method, String route) {
        if (("GET".equals(method) && (GRADE_RESULT.equals(route) || GRADE_HISTORY.equals(route))) ||
            ("POST".equals(method) && GRADE_ENTRY.equals(route))) {
            connection.setRequestProperty("X-Requested-With", "XMLHttpRequest");
            connection.setRequestProperty("Referer", "http://jwgl.snut.edu.cn/eams/teach/grade/course/person.action");
        }
    }

    enum Rule {
        auth_login_service, captcha_query, sso_ticket_format, sso_query, exam_query, grade_query,
        host_or_port, userinfo_or_fragment, bad_path_parameter, post_form, unexpected_query, method_or_route, bad_uri
    }

    enum TicketClass { has_other_ascii, has_non_ascii, has_whitespace_or_control, none }

    static final class Rejection extends IllegalArgumentException {
        final Rule rule;
        final int ticketLength;
        final java.util.EnumSet<TicketClass> ticketClasses;

        Rejection(Rule rule) { this(rule, null); }

        Rejection(Rule rule, String ticket) {
            super(rule.name());
            this.rule = rule;
            ticketClasses = java.util.EnumSet.noneOf(TicketClass.class);
            ticketLength = ticket == null ? -1 : ticket.codePointCount(0, ticket.length());
            if (ticket != null) {
                ticket.codePoints().forEach(cp -> {
                    if (Character.isWhitespace(cp) || Character.isSpaceChar(cp) || Character.isISOControl(cp)) {
                        ticketClasses.add(TicketClass.has_whitespace_or_control);
                    } else if (cp > 127) {
                        ticketClasses.add(TicketClass.has_non_ascii);
                    } else if (!((cp >= 'A' && cp <= 'Z') || (cp >= 'a' && cp <= 'z') ||
                            (cp >= '0' && cp <= '9') || "._~%-".indexOf(cp) >= 0)) {
                        ticketClasses.add(TicketClass.has_other_ascii);
                    }
                });
                if (ticketClasses.isEmpty()) ticketClasses.add(TicketClass.none);
            }
        }
    }

    static URI parseUri(String url) {
        try { return new URI(url); }
        catch (java.net.URISyntaxException ignored) { throw new Rejection(Rule.bad_uri); }
    }

    static String validate(String method, URI uri, String body) throws Exception {
        boolean auth = "https".equals(uri.getScheme()) && authority(uri, "authserver.snut.edu.cn", 443);
        boolean eams = "http".equals(uri.getScheme()) && authority(uri, "jwgl.snut.edu.cn", 80);
        require(Rule.userinfo_or_fragment, uri.getRawUserInfo() == null && uri.getRawFragment() == null);
        require(Rule.host_or_port, auth || eams);
        String[] parts = uri.getRawPath().split("(?i);|%3b", 2);
        String path = parts[0];
        require(Rule.bad_path_parameter, parts.length == 1 || !BAD_PARAMETER.matcher(parts[1]).find());
        String query = uri.getRawQuery();
        if (auth && path.equals("/authserver/login")) {
            Map<String, String> q = fields(query, Rule.auth_login_service);
            require(Rule.auth_login_service, q.size() == 1 && (EAMS + "/ssoLogin.action").equals(q.get("service")));
        } else if (auth && path.equals("/authserver/getCaptcha.htl")) {
            require(Rule.captcha_query, query != null && query.matches("_t=[0-9]+"));
        } else if (eams && path.equals("/eams/ssoLogin.action")) {
            if (query != null && !query.matches("ticket=[A-Za-z0-9._~%-]+")) {
                require(Rule.sso_query, query.startsWith("ticket=") && query.indexOf('&') < 0);
                throw new Rejection(Rule.sso_ticket_format, query.substring("ticket=".length()));
            }
        } else if (eams && path.equals(EXAM_BATCH)) {
            require(Rule.exam_query, query == null || query.isEmpty() || query.matches("examBatch\\.id=[0-9]{1,10}(&_=[0-9]+)?"));
        } else if (eams && path.equals(GRADE_RESULT)) {
            require(Rule.grade_query, query != null && query.matches("semesterId=[0-9]{1,10}&projectType=(&_=[0-9]+)?"));
        } else if (eams && path.equals(GRADE_HISTORY)) {
            require(Rule.grade_query, query != null && query.matches("projectType=MAJOR(&_=[0-9]+)?"));
        } else {
            require(Rule.unexpected_query, query == null);
        }
        if ("GET".equals(method)) {
            require(Rule.method_or_route, body.isEmpty() && (auth ? path.equals("/authserver/login") || path.equals("/authserver/getCaptcha.htl") :
                path.equals("/eams/ssoLogin.action") || path.equals("/eams/homeExt.action") || path.equals("/eams/courseTableForStd.action") ||
                path.equals(STD_DETAIL) || path.equals(EXAM_ENTRY) || path.equals(EXAM_BATCH) || path.equals(GRADE_ENTRY) || path.equals(GRADE_RESULT) || path.equals(GRADE_HISTORY)));
            return path;
        }
        require(Rule.method_or_route, "POST".equals(method));
        Map<String, String> f = fields(body, Rule.post_form);
        if (auth && path.equals("/authserver/login")) {
            require(Rule.post_form, parts.length == 1 && keys(f, f.containsKey("captcha") ?
                "username password _eventId cllt dllt lt execution _encoded captcha" :
                "username password _eventId cllt dllt lt execution _encoded"));
            require(Rule.post_form, !f.get("username").isEmpty() && !f.get("password").isEmpty() &&
                "submit".equals(f.get("_eventId")) && "userNameLogin".equals(f.get("cllt")) &&
                "generalLogin".equals(f.get("dllt")) && "false".equals(f.get("_encoded")) &&
                (!f.containsKey("captcha") || !f.get("captcha").trim().isEmpty()));
        } else if (eams && path.equals(GRADE_ENTRY)) {
            require(Rule.post_form, plainForm(body) && keys(f, "project.id semester.id") && f.get("project.id").matches("[0-9]{1,10}") &&
                f.get("semester.id").matches("[0-9]{1,10}"));
        } else if (eams && path.equals(EXAM_ENTRY)) {
            require(Rule.post_form, plainForm(body) && keys(f, "semester.id examBatch.id project.id") &&
                f.values().stream().allMatch(value -> value.matches("[0-9]{1,10}")));
        } else if (eams && path.equals(DATA_QUERY)) {
            boolean calendar = "semesterCalendar".equals(f.get("dataType")) &&
                f.getOrDefault("tagId", "").matches("semesterBar[0-9]+Semester");
            require(Rule.post_form, (calendar && keys(f, "tagId dataType empty") && "true".equals(f.get("empty"))) ||
                (plainForm(body) && ((keys(f, "entityId") && f.get("entityId").matches("[0-9]{0,10}")) ||
                    (calendar && keys(f, "tagId dataType value empty") && "false".equals(f.get("empty")) &&
                        f.get("value").matches("[0-9]{1,10}")))));
        } else if (eams && path.equals("/eams/courseTableForStd!courseTable.action")) {
            require(Rule.post_form, keys(f, "ignoreHead setting.kind startWeek semester.id ids") && "1".equals(f.get("ignoreHead")) &&
                "std".equals(f.get("setting.kind")) && f.get("startWeek").isEmpty() &&
                !f.get("semester.id").isEmpty() && f.get("ids").matches("[0-9]+"));
        } else {
            throw new Rejection(Rule.method_or_route);
        }
        return path;
    }

    private static boolean authority(URI uri, String host, int port) {
        String authority = uri.getRawAuthority();
        return host.equalsIgnoreCase(authority) || (host + ":" + port).equalsIgnoreCase(authority);
    }

    private static Map<String, String> fields(String encoded, Rule rule) throws Exception {
        require(rule, encoded != null && encoded.length() <= 8192 && encoded.matches("[!-~]+"));
        Map<String, String> result = new HashMap<>();
        for (String field : encoded.split("&", -1)) {
            int equal = field.indexOf('=');
            require(rule, equal > 0);
            try {
                String key = URLDecoder.decode(field.substring(0, equal), "UTF-8");
                String value = URLDecoder.decode(field.substring(equal + 1), "UTF-8");
                require(rule, result.put(key, value) == null);
            } catch (IllegalArgumentException ignored) { throw new Rejection(rule); }
        }
        return result;
    }

    private static boolean plainForm(String body) {
        return body.length() <= 256 && body.matches("[A-Za-z0-9.]+=[A-Za-z0-9]*(?:&[A-Za-z0-9.]+=[A-Za-z0-9]*)*");
    }

    private static boolean keys(Map<String, String> form, String names) {
        String[] expected = names.split(" ");
        if (form.size() != expected.length) return false;
        for (String key : expected) if (!form.containsKey(key)) return false;
        return true;
    }

    private static void require(Rule rule, boolean ok) {
        if (!ok) throw new Rejection(rule);
    }
}
