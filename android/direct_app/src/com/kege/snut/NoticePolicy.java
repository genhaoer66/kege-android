package com.kege.snut;

import java.net.URI;
import java.net.URISyntaxException;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/**
 * Pure Java validation and decoder for optional sibling notice.json announcements.
 * Fails closed to null when disabled or malformed so offline/startup behavior is never disrupted.
 */
final class NoticePolicy {
    static final int MAX_BYTES = 16 * 1024;
    static final int MAX_ID_LENGTH = 64;
    static final int MAX_TITLE_LENGTH = 120;
    static final int MAX_BODY_LENGTH = 2000;
    static final int MAX_CONFIRM_LENGTH = 32;

    static final class Notice {
        final String id;
        final String title;
        final String body;
        final String confirmText;

        Notice(String id, String title, String body, String confirmText) {
            this.id = id;
            this.title = title;
            this.body = body;
            this.confirmText = confirmText;
        }
    }

    private NoticePolicy() {}

    static URI deriveNoticeUri(URI apkManifestUri) {
        if (apkManifestUri == null) throw new IllegalArgumentException("Invalid manifest URI");
        String path = apkManifestUri.getRawPath();
        if (path == null || !path.endsWith(".json")) {
            throw new IllegalArgumentException("Invalid manifest URI");
        }
        int slash = path.lastIndexOf('/');
        String noticePath = (slash >= 0 ? path.substring(0, slash + 1) : "/") + "notice.json";
        try {
            return new URI(
                    apkManifestUri.getScheme(),
                    apkManifestUri.getRawAuthority(),
                    noticePath,
                    null,
                    null
            );
        } catch (URISyntaxException e) {
            throw new IllegalArgumentException("Invalid notice manifest URI", e);
        }
    }

    static Notice parse(byte[] bytes) {
        if (bytes == null || bytes.length == 0 || bytes.length > MAX_BYTES) return null;
        String text;
        try {
            text = StandardCharsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                    .decode(ByteBuffer.wrap(bytes))
                    .toString();
        } catch (CharacterCodingException e) {
            return null;
        }
        Map<String, Object> fields;
        try {
            fields = new JsonObjectReader(text).readObject();
        } catch (IllegalArgumentException e) {
            return null;
        }
        if (!Boolean.TRUE.equals(fields.get("enabled"))) return null;
        String id = cleanSingleLine(fields.get("id"), MAX_ID_LENGTH);
        String body = cleanBody(fields.get("body"), MAX_BODY_LENGTH);
        if (id == null || !id.matches("[A-Za-z0-9._:-]{1,64}") || body == null) return null;
        String title = cleanSingleLine(fields.get("title"), MAX_TITLE_LENGTH);
        if (title == null) title = "公告通知";
        String confirmText = cleanSingleLine(fields.get("confirmText"), MAX_CONFIRM_LENGTH);
        if (confirmText == null) confirmText = "知道了";
        return new Notice(id, title, body, confirmText);
    }

    private static String cleanSingleLine(Object raw, int maxLen) {
        if (!(raw instanceof String)) return null;
        String value = ((String) raw).trim();
        if (value.isEmpty() || value.length() > maxLen) return null;
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (c < 0x20 || (c >= 0x7f && c <= 0x9f)) return null;
        }
        return value;
    }

    private static String cleanBody(Object raw, int maxLen) {
        if (!(raw instanceof String)) return null;
        String value = ((String) raw).replace("\r\n", "\n").replace('\r', '\n').trim();
        if (value.isEmpty() || value.length() > maxLen) return null;
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (c == '\n') continue;
            if (c < 0x20 || (c >= 0x7f && c <= 0x9f)) return null;
        }
        return value;
    }

    private static final class JsonObjectReader {
        private final String input;
        private int index;

        JsonObjectReader(String input) {
            this.input = input;
        }

        Map<String, Object> readObject() {
            Map<String, Object> fields = new HashMap<>();
            expect('{');
            whitespace();
            if (index < input.length() && input.charAt(index) == '}') {
                index++;
                whitespace();
                if (index != input.length()) throw invalid();
                return fields;
            }
            do {
                String key = readString();
                if (fields.containsKey(key)) throw invalid();
                expect(':');
                Object val = readValue();
                fields.put(key, val);
            } while (take(','));
            expect('}');
            whitespace();
            if (index != input.length()) throw invalid();
            return fields;
        }

        private Object readValue() {
            whitespace();
            if (index >= input.length()) throw invalid();
            char c = input.charAt(index);
            if (c == '"') return readString();
            if (c == 't' && input.startsWith("true", index)) {
                index += 4;
                return Boolean.TRUE;
            }
            if (c == 'f' && input.startsWith("false", index)) {
                index += 5;
                return Boolean.FALSE;
            }
            if (c == 'n' && input.startsWith("null", index)) {
                index += 4;
                return null;
            }
            throw invalid();
        }

        private String readString() {
            expect('"');
            StringBuilder value = new StringBuilder();
            while (index < input.length()) {
                char c = input.charAt(index++);
                if (c == '"') {
                    for (int i = 0; i < value.length(); i++) {
                        char unit = value.charAt(i);
                        if (Character.isHighSurrogate(unit)) {
                            if (++i == value.length() || !Character.isLowSurrogate(value.charAt(i))) throw invalid();
                        } else if (Character.isLowSurrogate(unit)) {
                            throw invalid();
                        }
                    }
                    return value.toString();
                }
                if (c < 0x20) throw invalid();
                value.append(c == '\\' ? readEscape() : c);
            }
            throw invalid();
        }

        private char readEscape() {
            if (index == input.length()) throw invalid();
            switch (input.charAt(index++)) {
                case '"': return '"';
                case '\\': return '\\';
                case '/': return '/';
                case 'b': return '\b';
                case 'f': return '\f';
                case 'n': return '\n';
                case 'r': return '\r';
                case 't': return '\t';
                case 'u':
                    if (input.length() - index < 4) throw invalid();
                    int code = 0;
                    for (int i = 0; i < 4; i++) {
                        char d = input.charAt(index++);
                        if (d >= '0' && d <= '9') code = code * 16 + d - '0';
                        else if (d >= 'a' && d <= 'f') code = code * 16 + d - 'a' + 10;
                        else if (d >= 'A' && d <= 'F') code = code * 16 + d - 'A' + 10;
                        else throw invalid();
                    }
                    return (char) code;
                default:
                    throw invalid();
            }
        }

        private void expect(char expected) {
            whitespace();
            if (index == input.length() || input.charAt(index) != expected) throw invalid();
            index++;
        }

        private boolean take(char expected) {
            whitespace();
            if (index < input.length() && input.charAt(index) == expected) {
                index++;
                return true;
            }
            return false;
        }

        private void whitespace() {
            while (index < input.length()) {
                char c = input.charAt(index);
                if (c == ' ' || c == '\t' || c == '\r' || c == '\n') index++;
                else break;
            }
        }

        private static IllegalArgumentException invalid() {
            return new IllegalArgumentException("Invalid notice JSON");
        }
    }
}
