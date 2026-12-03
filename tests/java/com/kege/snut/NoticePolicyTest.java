package com.kege.snut;

import java.net.URI;
import java.nio.charset.StandardCharsets;

public final class NoticePolicyTest {
    private static void check(boolean cond, String msg) {
        if (!cond) throw new AssertionError(msg);
    }

    public static void main(String[] args) {
        URI noticeUri = NoticePolicy.deriveNoticeUri(
                URI.create("https://060131.xyz/static/updates/version.json"));
        check("https://060131.xyz/static/updates/notice.json".equals(noticeUri.toString()),
                "derived notice URI mismatch: " + noticeUri);

        NoticePolicy.Notice disabled = NoticePolicy.parse(
                "{\"id\":\"n1\",\"enabled\":false,\"title\":\"t\",\"body\":\"hello\"}".getBytes(StandardCharsets.UTF_8));
        check(disabled == null, "disabled notice must return null");

        NoticePolicy.Notice enabled = NoticePolicy.parse(
                "{\n  \"id\": \"notice-2026-12\",\n  \"enabled\": true,\n  \"title\": \"系统维护通知\",\n  \"body\": \"第一行\\n第二行\",\n  \"confirmText\": \"好的\"\n}".getBytes(StandardCharsets.UTF_8));
        check(enabled != null, "valid notice must parse");
        check("notice-2026-12".equals(enabled.id), "id mismatch");
        check("系统维护通知".equals(enabled.title), "title mismatch");
        check("第一行\n第二行".equals(enabled.body), "body mismatch");
        check("好的".equals(enabled.confirmText), "confirmText mismatch");

        check(NoticePolicy.parse("not json".getBytes(StandardCharsets.UTF_8)) == null, "invalid json rejected");
        check(NoticePolicy.parse("{\"id\":\"bad/id\",\"enabled\":true,\"body\":\"x\"}".getBytes(StandardCharsets.UTF_8)) == null,
                "invalid id rejected");
        check(NoticePolicy.parse("{\"id\":\"n1\",\"enabled\":true,\"body\":\"   \"}".getBytes(StandardCharsets.UTF_8)) == null,
                "blank body rejected");

        System.out.println("PASS NoticePolicyTest");
    }
}
