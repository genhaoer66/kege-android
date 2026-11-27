package com.kege.snut;

import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/** Decoder for the flat version.json schema; not a general-purpose JSON parser. */
final class UpdateManifestJson {
    static final int MAX_BYTES = 48 * 1024;
    private final String input;
    private int index;

    private UpdateManifestJson(String input) {
        this.input = input;
    }

    static Map<String, Object> decode(byte[] bytes) {
        if (bytes == null || bytes.length == 0 || bytes.length > MAX_BYTES) throw invalid();
        try {
            String text = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString();
            return new UpdateManifestJson(text).object();
        } catch (CharacterCodingException e) {
            throw invalid();
        }
    }

    private Map<String, Object> object() {
        Map<String, Object> fields = new HashMap<>();
        expect('{');
        do {
            String key = string();
            if (fields.containsKey(key)) throw invalid();
            expect(':');
            switch (key) {
                case "code": fields.put(key, code()); break;
                case "version": case "apk": case "sha256": case "notes":
                    fields.put(key, string()); break;
                default: throw invalid();
            }
        } while (take(','));
        expect('}');
        whitespace();
        if (index != input.length()) throw invalid();
        return fields;
    }

    private long code() {
        whitespace();
        int start = index;
        while (index < input.length() && input.charAt(index) >= '0' && input.charAt(index) <= '9') index++;
        int size = index - start;
        if (size == 0 || size > 10 || input.charAt(start) == '0') throw invalid();
        return Long.parseLong(input.substring(start, index));
    }

    private String string() {
        expect('"');
        StringBuilder value = new StringBuilder();
        while (index < input.length()) {
            char c = input.charAt(index++);
            if (c == '"') {
                // The UTF-8 decoder is strict but JSON escapes can still create lone surrogates.
                for (int i = 0; i < value.length(); i++) {
                    char unit = value.charAt(i);
                    if (Character.isHighSurrogate(unit)) {
                        if (++i == value.length() || !Character.isLowSurrogate(value.charAt(i))) throw invalid();
                    } else if (Character.isLowSurrogate(unit)) throw invalid();
                }
                return value.toString();
            }
            if (c < 0x20) throw invalid();
            value.append(c == '\\' ? escape() : c);
        }
        throw invalid();
    }

    private char escape() {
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
                int value = 0;
                for (int i = 0; i < 4; i++) {
                    char digit = input.charAt(index++);
                    if (digit >= '0' && digit <= '9') value = value * 16 + digit - '0';
                    else if (digit >= 'a' && digit <= 'f') value = value * 16 + digit - 'a' + 10;
                    else if (digit >= 'A' && digit <= 'F') value = value * 16 + digit - 'A' + 10;
                    else throw invalid();
                }
                return (char) value;
            default: throw invalid();
        }
    }

    private void whitespace() {
        while (index < input.length()) {
            char c = input.charAt(index);
            if (c != ' ' && c != '\t' && c != '\r' && c != '\n') return;
            index++;
        }
    }

    private boolean take(char token) {
        whitespace();
        if (index == input.length() || input.charAt(index) != token) return false;
        index++;
        return true;
    }

    private void expect(char token) {
        if (!take(token)) throw invalid();
    }

    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("Invalid update JSON");
    }
}
