package com.kege.snut;

import java.io.IOException;
import java.net.ConnectException;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.security.cert.CertificateException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import javax.net.ssl.SSLException;

/** Fixed diagnostic metadata only. Never serialize an exception or its message. */
final class DirectFailure {
    enum Reason {
        policy_rejected, round_state, timeout_connect, timeout_read, dns_failure, connect_refused,
        connection_reset, tls_failure, response_too_large, io_other, unexpected
    }

    static final class RoundState extends IOException {}
    static final class ResponseTooLarge extends IOException {}
    static final class ConnectTimeout extends IOException {}

    static Map<String, Object> describe(Exception failure) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("status", 599);
        result.put("reason", classify(failure).name());
        if (failure instanceof DirectPolicy.Rejection) {
            DirectPolicy.Rejection rejection = (DirectPolicy.Rejection) failure;
            result.put("policyCode", rejection.rule.name());
            if (rejection.rule == DirectPolicy.Rule.sso_ticket_format && rejection.ticketLength >= 0) {
                List<String> tags = new ArrayList<>();
                for (DirectPolicy.TicketClass tag : rejection.ticketClasses) tags.add(tag.name());
                result.put("ticketLength", rejection.ticketLength);
                result.put("ticketClasses", tags);
            }
        }
        return result;
    }

    private static Reason classify(Exception failure) {
        if (failure instanceof DirectPolicy.Rejection) return Reason.policy_rejected;
        if (failure instanceof RoundState) return Reason.round_state;
        if (failure instanceof ResponseTooLarge) return Reason.response_too_large;
        if (failure instanceof ConnectTimeout) return Reason.timeout_connect;
        if (!(failure instanceof IOException)) return Reason.unexpected;
        // Inspect bounded cause chains; errno/message matching is internal only and conservative.
        Throwable cause = failure;
        for (int depth = 0; cause != null && depth < 8; depth++, cause = cause.getCause()) {
            if (cause instanceof UnknownHostException) return Reason.dns_failure;
            if (cause instanceof SSLException || cause instanceof CertificateException) return Reason.tls_failure;
            if (cause instanceof SocketTimeoutException) return Reason.timeout_read;
            if (cause instanceof SocketException) {
                String message = cause.getMessage();
                String text = message == null ? "" : message.toLowerCase(Locale.ROOT);
                if (cause instanceof ConnectException && (text.contains("econnrefused") || text.contains("connection refused"))) {
                    return Reason.connect_refused;
                }
                if (text.contains("econnreset") || text.contains("connection reset")) return Reason.connection_reset;
            }
        }
        return Reason.io_other;
    }
}
